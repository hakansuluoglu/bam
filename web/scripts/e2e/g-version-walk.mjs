// Gate "version-walk": a phone watches a channel, the television is sent the same channel and
// cannot play the version the phone watches. The television's way out, asking for another version by
// that version's own address (/live/e/<version>), would move the channel and push the phone out; an
// automatic request never may. The phone keeps playing, the provider connection stays on the phone's
// version, and the television ends in a sentence with what Tamam does, not in "Açılıyor" or a reload
// every few seconds.
//
//   node scripts/e2e/g-version-walk.mjs --url http://localhost:8880
//
// The demo serves every version, so "cannot play" is made in the television's browser: its requests
// for the channel's address and for the phone's version still reach the server from Node, with the
// same address and token (so the server sees the television join the phone's version), while the
// browser gets bytes that are no video. A request for any other version goes to the server as it is.
// The channel (two or more working versions, near the top of its group) is picked at run time.
// Chrome plays MPEG-TS only through mpegts.js, which never runs on Chromium 53: no floor here.
import { api, deviceId, expect, launch, openTv, run } from './lib.mjs'
import { idleRelay, noConsoleErrors, openPhonePlayer, relay } from './gate-lib.mjs'
import { playerState, playOn, until, watchRelay } from './tv-player-lib.mjs'

/** A channel with two or more versions, all working and none resting, among the first rows of a home group. */
async function channelWithVersions(base) {
  const groups = (await api(base, '/api/groups?kind=live')).body.groups.filter((g) => !g.hidden && !g.abroad)
  for (const g of groups) {
    const items = (await api(base, `/api/channels?group=${encodeURIComponent(g.id)}&limit=8`)).body.items
    const found = items.find((c) => c.variants.length >= 2 && c.variants.every((v) => !v.resting && !String(v.id).endsWith('404')))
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

function phoneState(page) {
  return page.evaluate(() => {
    const e = document.querySelector('[data-player]')
    return e ? { state: e.getAttribute('data-player'), text: e.textContent.replace(/\s+/g, ' ').trim() } : null
  })
}

/** Resolves once the phone's picture has moved by `seconds`. */
async function phonePlays(page, seconds = 1, timeout = 20000) {
  let first = null
  return until(
    () => page.evaluate(() => {
      const v = document.getElementById('video')
      return { t: v.currentTime, r: v.readyState, p: v.paused }
    }),
    (v) => {
      if (v.r < 2 || v.p) {
        first = null
        return false
      }
      if (first === null) first = v.t
      return v.t - first >= seconds
    },
    { what: 'the phone picture to move', timeout, every: 200 },
  )
}

run('Version walk: the television cannot play the version a phone watches; the phone keeps it', async ({ base }) => {
  await idleRelay(base)
  const { group, channel } = await channelWithVersions(base)
  expect(!!channel, `a channel with ${channel && channel.variants.length} working versions (group "${group && group.name}")`)
  const browser = await launch()

  // --- the phone watches the channel ---
  const phone = await openPhonePlayer(browser, base, `/kanallar?group=${encodeURIComponent(group.id)}`)
  const row = `.ui-row[data-key="live:${channel.id}"] .ui-row-main`
  await phone.page.waitForSelector(row, { timeout: 15000 })
  await phone.page.locator(row).first().click()
  const opened = await until(() => phoneState(phone.page), (s) => !!s && s.state !== 'empty' && s.state !== 'idle', { what: 'the phone player', timeout: 8000 })
  if (opened.value.state === 'hold') await phone.page.getByRole('button', { name: 'Telefonda aç' }).click()
  await phonePlays(phone.page)
  const held = (await relay(base)).holding
  expect(held.length === 1 && /^live:\d+$/.test(held[0]), `the phone plays ${channel.name}; the server holds ${held.join(', ')}`)
  const phoneKey = held[0]
  const phoneVersion = Number(phoneKey.slice(5))

  // --- the television is sent the same channel and shows no picture of the phone's version ---
  const tv = await openTv(browser, base, { floor: false, name: 'tv walk' })
  const junk = noise(256 * 1024)
  const copies = []
  const walks = []
  tv.page.on('response', (res) => {
    const path = new URL(res.url()).pathname
    if (path.startsWith('/live/e/') && path !== `/live/e/${phoneVersion}.ts`) walks.push({ path, status: res.status(), at: Date.now() })
  })
  const streamRequests = []
  await tv.context.route((url) => /^\/live\//.test(url.pathname), (route) => {
    const url = new URL(route.request().url())
    streamRequests.push(Date.now())
    if (url.pathname.startsWith('/live/c/') || url.pathname === `/live/e/${phoneVersion}.ts`) {
      // The server sees the very request (its token joins the version that runs); the browser gets no video.
      const stop = new AbortController()
      fetch(url.toString(), { signal: stop.signal }).then((res) => {
        copies.push({ path: url.pathname, status: res.status, entry: res.headers.get('x-bam-entry') })
        setTimeout(() => stop.abort(), 1500)
      }, () => {})
      return route.fulfill({ status: 200, contentType: 'video/mp2t', body: junk })
    }
    return route.continue()
  })
  const tvId = await deviceId(tv.page, 'tv')
  await tv.page.waitForTimeout(1000)
  const watch = watchRelay(base)
  const sentAt = Date.now()
  await playOn(base, tvId, { channelId: channel.id, variantId: phoneVersion })

  const seen = []
  const end = await until(
    async () => {
      const s = await playerState(tv.page)
      const key = s ? `${s.state}${s.row ? ` "${s.row}"` : ''}` : 'no player'
      if (seen[seen.length - 1] !== key) seen.push(key)
      return s
    },
    (s) => !!s && (s.state === 'failed' || s.state === 'taken' || s.state === 'playing'),
    { what: 'the television to end in a sentence', timeout: 90000, every: 250 },
  )
  console.log(`  ..  television: ${seen.join(' > ')}; its requests seen by the server: ${copies.map((c) => `${c.path} ${c.status} (${c.entry})`).join(', ')}; other versions: ${walks.map((w) => `${w.path} ${w.status}`).join(', ')}`)
  expect(copies.length > 0 && copies.every((c) => c.status === 200 && c.entry === String(phoneVersion)), `the television's requests joined the phone's version ${phoneVersion}`)
  expect(walks.length > 0, `it asked for another version by its own address (${walks.map((w) => w.path).join(', ')})`)
  expect(walks.every((w) => w.status === 409), `and the server refused it (${walks.map((w) => w.status).join(', ')})`)
  expect(walks.length <= 2, `at most twice (${walks.length})`)
  expect(end.value.state === 'failed' && end.value.row === 'Bu yayın bu ekranda açılamıyor', `the television says "${end.value.row}" (${Math.round((Date.now() - sentAt) / 1000)} s after the command)`)
  const hint = await tv.page.evaluate(() => (document.querySelector('.hint') || { textContent: '' }).textContent.replace(/\s+/g, ' ').trim())
  expect(/^Tamam\s*yeniden dene$/.test(hint), `with what Tamam does: "${hint}"`)

  // --- and stays there, while the phone keeps its picture ---
  const requestsAtEnd = streamRequests.length
  await tv.page.waitForTimeout(15000)
  expect(streamRequests.length === requestsAtEnd, `no further stream request from the television in 15 s (${streamRequests.length - requestsAtEnd} more)`)
  const after = await playerState(tv.page)
  expect(after && after.state === 'failed', `the television still shows the sentence (${after && after.state})`)
  await phonePlays(phone.page, 1, 10000)
  const ph = await phoneState(phone.page)
  expect(ph && ph.state === 'playing', `the phone still plays (${ph && ph.state})`)
  const { samples, maxUp } = await watch.stop()
  const moved = samples.filter((x) => x.holding.length !== 1 || x.holding[0] !== phoneKey)
  expect(samples.length > 50, `${samples.length} relay samples`)
  expect(moved.length === 0, `the server held the phone's version all along (${phoneKey}; other: ${moved.slice(0, 3).map((x) => x.holding.join('+') || 'none').join(', ') || 'none'})`)
  expect(maxUp <= 1, `never more than one upstream connection (most seen: ${maxUp})`)

  await api(base, '/api/control', { method: 'POST', body: { action: 'stop', device: tvId } })
  noConsoleErrors()
  await browser.close()
})
