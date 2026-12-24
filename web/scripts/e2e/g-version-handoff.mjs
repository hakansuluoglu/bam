// Gate "version-handoff": a phone hands the channel it watches over to the television ("TV'de aç") and
// stops at once, as the phone's player does once the television has the command. The television
// already knows it cannot play the phone's version, so it asks for another version by that version's
// own address within a second or two, while the server still counts the phone as watching for a few
// seconds after its last request. Nobody watches any more: the television must end up playing another
// version by itself, never on "Bu yayın bu ekranda açılamıyor".
//
//   node scripts/e2e/g-version-handoff.mjs --url http://localhost:8880
//
// The demo serves every version, so "cannot play" is made in the television's browser: its requests
// for the channel's address and for the versions it cannot play still reach the server from Node, with
// the same address and token, while the browser gets bytes that are no video. The channel (two or more
// working versions, near the top of its group) is picked at run time. Chrome plays MPEG-TS only through
// mpegts.js, which never runs on Chromium 53: no floor here.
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

run('Version hand-over: the phone hands its channel to a television that cannot play its version, and stops', async ({ base }) => {
  await idleRelay(base)
  const { group, channel } = await channelWithVersions(base)
  expect(!!channel, `a channel with ${channel && channel.variants.length} working versions (group "${group && group.name}")`)
  const browser = await launch()

  // --- the television, and what it cannot play ---
  const tv = await openTv(browser, base, { floor: false, name: 'tv hand-over' })
  const junk = noise(256 * 1024)
  const cannot = new Set()
  const walks = []
  tv.page.on('response', (res) => {
    const path = new URL(res.url()).pathname
    const version = /^\/live\/e\/(\d+)\.ts$/.exec(path)
    if (version && !cannot.has(Number(version[1]))) walks.push({ version: Number(version[1]), status: res.status(), at: Date.now() })
  })
  await tv.context.route((url) => /^\/live\//.test(url.pathname), (route) => {
    const url = new URL(route.request().url())
    const version = /^\/live\/e\/(\d+)\.ts$/.exec(url.pathname)
    if (url.pathname.startsWith('/live/c/') || (version && cannot.has(Number(version[1])))) {
      // The server sees the very request; the browser gets no video. What the channel's address opens
      // is a version this television cannot play.
      const stop = new AbortController()
      fetch(url.toString(), { signal: stop.signal }).then((res) => {
        const entry = Number(res.headers.get('x-bam-entry'))
        if (res.status === 200 && entry) cannot.add(entry)
        setTimeout(() => stop.abort(), 1500)
      }, () => {})
      return route.fulfill({ status: 200, contentType: 'video/mp2t', body: junk })
    }
    return route.continue()
  })
  const tvId = await deviceId(tv.page, 'tv')
  await tv.page.waitForTimeout(1000)

  // It learns that: started on the channel, it shows no picture of the version it got and plays another.
  await playOn(base, tvId, { channelId: channel.id })
  const learned = await until(
    () => playerState(tv.page),
    // The version on screen is named a moment after the picture shows.
    (s) => !!s && ((s.state === 'playing' && cannot.size > 0 && !cannot.has(Number(s.variant))) || s.state === 'failed' || s.state === 'taken'),
    { what: 'the television to play another version', timeout: 60000, every: 250 },
  )
  const bad = [...cannot]
  expect(learned.value.state === 'playing' && bad.length === 1 && Number(learned.value.variant) !== bad[0], `the television cannot play version ${bad.join(', ')} and plays ${learned.value.variant} (${learned.value.state})`)
  await api(base, '/api/control', { method: 'POST', body: { action: 'stop', device: tvId } })
  await idleRelay(base)

  // --- the phone watches the channel ---
  const phone = await openPhonePlayer(browser, base, `/kanallar?group=${encodeURIComponent(group.id)}`)
  let lastPhoneRequest = 0
  phone.page.on('request', (req) => {
    if (/^\/hls\//.test(new URL(req.url()).pathname)) lastPhoneRequest = Date.now()
  })
  const row = `.ui-row[data-key="live:${channel.id}"] .ui-row-main`
  await phone.page.waitForSelector(row, { timeout: 15000 })
  await phone.page.locator(row).first().click()
  const opened = await until(() => phoneState(phone.page), (s) => !!s && s.state !== 'empty' && s.state !== 'idle', { what: 'the phone player', timeout: 8000 })
  if (opened.value.state === 'hold') await phone.page.getByRole('button', { name: 'Telefonda aç' }).click()
  await phonePlays(phone.page, 2)
  const held = (await relay(base)).holding
  expect(held.length === 1 && held[0] === `live:${bad[0]}`, `the phone plays version ${bad[0]}, the one the television cannot play (the server holds ${held.join(', ')})`)

  // --- the hand-over: the television gets the phone's version, the phone stops once it has it ---
  const watch = watchRelay(base)
  walks.length = 0
  await playOn(base, tvId, { channelId: channel.id, variantId: bad[0] })
  await phone.page.close()
  const stoppedAt = Date.now()
  console.log(`  ..  the phone stopped ${Math.round((stoppedAt - lastPhoneRequest) / 100) / 10} s after its last request`)

  const seen = []
  const end = await until(
    async () => {
      const s = await playerState(tv.page)
      const key = s ? `${s.state}${s.row ? ` "${s.row}"` : ''}` : 'no player'
      if (seen[seen.length - 1] !== key) seen.push(key)
      return s
    },
    (s) => !!s && (s.state === 'failed' || s.state === 'taken' || (s.state === 'playing' && Number(s.variant) !== bad[0])),
    { what: 'the television to play or say something', timeout: 60000, every: 250 },
  )
  const asked = walks.map((w) => `${w.version} ${w.status} at +${Math.round((w.at - lastPhoneRequest) / 100) / 10} s`).join(', ')
  console.log(`  ..  television: ${seen.join(' > ')}; other versions asked (after the phone's last request): ${asked || 'none'}`)
  expect(end.value.state === 'playing' && Number(end.value.variant) !== bad[0], `alone, the television plays version ${end.value.variant} (${end.value.state}${end.value.row ? ` "${end.value.row}"` : ''}) ${Math.round((Date.now() - stoppedAt) / 1000)} s after the phone stopped`)
  expect(!seen.some((k) => k.startsWith('failed') || k.startsWith('taken')), `and never said it cannot (${seen.join(' > ')})`)
  const { maxUp } = await watch.stop()
  expect(maxUp <= 1, `never more than one upstream connection (most seen: ${maxUp})`)

  await api(base, '/api/control', { method: 'POST', body: { action: 'stop', device: tvId } })
  noConsoleErrors()
  await browser.close()
})
