// Gate "version-join": a television that moved to another version of a channel (it could not play the
// one it got) loses its stream for a while; meanwhile its version closes and another screen opens the
// same channel on a third version. The television joins that one instead of moving the channel, but it
// cannot play that version either. It must not reload it for ever: it gives it up like any version
// that shows no picture, its way to another version is refused while the other screen watches, and it
// ends on "<channel> başka ekranda açıldı" with no further requests. The other screen keeps its picture.
//
//   node scripts/e2e/g-version-join.mjs --url http://localhost:8880
//
// The demo serves every version, so "cannot play" is made in the television's browser: its requests
// for the channel's address and for the versions it cannot play still reach the server from Node, with
// the same address and token, while the browser gets bytes that are no video. Its lost network is the
// same bytes without the request reaching the server. The other screen is a request from here with a
// token of this server's own key (read from the television's token): a deliberate start. The channel
// (three or more working versions, near the top of its group) is picked at run time. Chrome plays
// MPEG-TS only through mpegts.js, which never runs on Chromium 53: no floor here.
import { api, deviceId, expect, launch, openTv, run } from './lib.mjs'
import { idleRelay, noConsoleErrors, relay } from './gate-lib.mjs'
import { playerState, playOn, until, watchRelay } from './tv-player-lib.mjs'

/** A channel with three or more versions, all working and none resting, among the first rows of a home group. */
async function channelWithVersions(base) {
  const groups = (await api(base, '/api/groups?kind=live')).body.groups.filter((g) => !g.hidden && !g.abroad)
  for (const g of groups) {
    const items = (await api(base, `/api/channels?group=${encodeURIComponent(g.id)}&limit=8`)).body.items
    const found = items.find((c) => c.variants.length >= 3 && c.variants.every((v) => !v.resting && !String(v.id).endsWith('404')))
    if (found) return { group: g, channel: found }
  }
  return { group: null, channel: null }
}

/** Bytes that are no video at all. */
function noise(size) {
  const bytes = Buffer.alloc(size)
  for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 7919) % 251
  return bytes
}

run('Version join: the television cannot play the version another screen runs either; it says so and stops asking', async ({ base }) => {
  await idleRelay(base)
  const { group, channel } = await channelWithVersions(base)
  expect(!!channel, `a channel with ${channel && channel.variants.length} working versions (group "${group && group.name}")`)
  const browser = await launch()

  const tv = await openTv(browser, base, { floor: false, name: 'tv join' })
  const junk = noise(256 * 1024)
  const cannot = new Set()
  /** The television has shown a picture: what the channel's address opens from then on is not known to be unplayable. */
  let shown = false
  /** The version whose requests do not reach the server (the television's network is gone). */
  let lost = null
  const asked = []
  const streamRequests = []
  await tv.context.route((url) => /^\/live\//.test(url.pathname), (route) => {
    const url = new URL(route.request().url())
    streamRequests.push(Date.now())
    const version = /^\/live\/e\/(\d+)\.ts$/.exec(url.pathname)
    if (version && Number(version[1]) === lost) return route.fulfill({ status: 200, contentType: 'video/mp2t', body: junk })
    if (url.pathname.startsWith('/live/c/') || (version && cannot.has(Number(version[1])))) {
      // The server sees the very request; the browser gets no video.
      const stop = new AbortController()
      fetch(url.toString(), { signal: stop.signal }).then((res) => {
        const entry = Number(res.headers.get('x-bam-entry'))
        asked.push(`${url.pathname}${url.search.replace(/s=[^&]*/, 's=..')} ${res.status}${entry ? ` (${entry})` : ''}`)
        // What the channel's address opens before the television played anything is a version it cannot play.
        if (res.status === 200 && entry && !shown) cannot.add(entry)
        setTimeout(() => stop.abort(), 1500)
      }, () => {})
      return route.fulfill({ status: 200, contentType: 'video/mp2t', body: junk })
    }
    return route.continue().then(() => {}, () => {})
  })
  tv.page.on('response', (res) => {
    const url = new URL(res.url())
    if (/^\/live\/e\//.test(url.pathname)) asked.push(`${url.pathname} ${res.status()}`)
  })
  const tvId = await deviceId(tv.page, 'tv')
  await tv.page.waitForTimeout(1000)

  // --- the television moves to a version it can play ---
  await playOn(base, tvId, { channelId: channel.id })
  const walked = await until(
    () => playerState(tv.page),
    // The version on screen is named a moment after the picture shows.
    (s) => !!s && ((s.state === 'playing' && cannot.size > 0 && !cannot.has(Number(s.variant))) || s.state === 'failed' || s.state === 'taken'),
    { what: 'the television to play another version', timeout: 60000, every: 250 },
  )
  shown = true
  const first = [...cannot]
  const playing = Number(walked.value.variant)
  expect(walked.value.state === 'playing' && first.length === 1 && playing !== first[0], `the television cannot play version ${first.join(', ')} and plays ${playing} by its own address (${walked.value.state})`)
  const third = channel.variants.map((v) => v.id).find((id) => id !== first[0] && id !== playing)
  cannot.add(third)

  // --- its network goes: the stream stops, and its version closes on the server after a while ---
  lost = playing
  await tv.page.evaluate(() => document.getElementById('video').pause())
  await until(() => relay(base), (st) => !st.holding.includes(`live:${playing}`) && !st.live.some((s) => s.key === String(playing) && s.state !== 'closed'), { what: `version ${playing} to close`, timeout: 60000, every: 500 })

  // --- another screen opens the channel on a third version, then the network is back ---
  const key = String(walked.value.token || '').split('.')[0]
  expect(!!key, 'the server\'s key, from the television\'s token')
  const other = { bytes: 0, status: 0, entry: '' }
  const stopOther = new AbortController()
  const res = await fetch(`${base}/live/c/${encodeURIComponent(channel.id)}.ts?prefer=${third}&s=${key}.gate${Date.now().toString(36)}`, { signal: stopOther.signal })
  other.status = res.status
  other.entry = res.headers.get('x-bam-entry') || ''
  const reading = (async () => {
    try {
      for await (const chunk of res.body) other.bytes += chunk.length
    } catch {
      // stopped
    }
  })()
  expect(other.status === 200 && other.entry === String(third), `another screen plays version ${third} (${other.status}, ${other.entry})`)
  lost = null
  const watch = watchRelay(base)
  const from = asked.length

  // --- the television joins it, cannot play it, and is refused the way to another version ---
  const seen = []
  const end = await until(
    async () => {
      const s = await playerState(tv.page)
      const k = s ? `${s.state}${s.row ? ` "${s.row}"` : ''}` : 'no player'
      if (seen[seen.length - 1] !== k) seen.push(k)
      return s
    },
    (s) => !!s && (s.state === 'taken' || s.state === 'failed' || s.state === 'playing'),
    { what: 'the television to say something', timeout: 120000, every: 250 },
  ).catch((e) => {
    console.log(`  ..  television: ${seen.join(' > ')}; its stream requests: ${asked.slice(from).join(', ')}`)
    throw e
  })
  const since = asked.slice(from)
  console.log(`  ..  television: ${seen.join(' > ')}; its stream requests: ${since.join(', ')}`)
  expect(since.some((a) => a.indexOf(`prefer=${third}`) >= 0 && a.indexOf(`(${third})`) >= 0), `it joined version ${third} through the channel's address`)
  expect(end.value.state === 'taken' && /başka ekranda açıldı$/.test(end.value.row || ''), `it says "${end.value.row}" (${end.value.state})`)

  // --- and stays there, while the other screen keeps its picture ---
  const requestsAtEnd = streamRequests.length
  const bytesAtEnd = other.bytes
  await tv.page.waitForTimeout(15000)
  expect(streamRequests.length === requestsAtEnd, `no further stream request from the television in 15 s (${streamRequests.length - requestsAtEnd} more)`)
  expect(other.bytes > bytesAtEnd, `the other screen keeps receiving (${other.bytes - bytesAtEnd} bytes in 15 s)`)
  const { samples, maxUp } = await watch.stop()
  const moved = samples.filter((x) => x.holding.length !== 1 || x.holding[0] !== `live:${third}`)
  expect(moved.length === 0, `the server held the other screen's version all along (other: ${moved.slice(0, 3).map((x) => x.holding.join('+') || 'none').join(', ') || 'none'})`)
  expect(maxUp <= 1, `never more than one upstream connection (most seen: ${maxUp})`)

  stopOther.abort()
  await reading
  await api(base, '/api/control', { method: 'POST', body: { action: 'stop', device: tvId } })
  noConsoleErrors()
  await browser.close()
})
