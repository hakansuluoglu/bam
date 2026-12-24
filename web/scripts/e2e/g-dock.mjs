// Gate "dock": the picture moves into the strip and back without ever being a second player (SPEC
// 2.1, 2.3, 3.1, 3.2). The page has one media element, #video, from the first paint to the end; it
// is never re-created or moved in the tree, only the body's class places it.
//   1. A channel opened from Kanallar plays in the player; "Küçült" leaves it: the same element keeps
//      playing (currentTime grows) in the strip rectangle 8 above the tab bar, with no new stream
//      request, no reconnect check, and the relay still feeding the same single session.
//   2. Nothing that would clip, round, fade, move or frame the picture sits on it or its ancestors.
//   3. A toast while the strip shows sits 10 above the strip.
//   4. A touch on the picture opens the player again, same element, same stream. After the
//      browser's Forward back into the player, "Küçült" returns to Kanallar again.
//   5. × in the strip stops it: the toast "{kanal} kapatıldı", the strip and the picture go, no
//      stream request follows, and the provider connection is free again.
//   6. A film left with "Küçült" pauses in the strip ("Duraklatıldı"); Sürdür plays it on there; ×
//      says "{film} durdu, kaldığın yer saklandı".
//
//   node scripts/e2e/g-dock.mjs --url http://localhost:8880
import { api, expect, guardPictures, run, waitFor, watchPage, launch } from './lib.mjs'
import { idleRelay, noConsoleErrors, otherChannel, relay, toSearch } from './gate-lib.mjs'
import { upstreams } from './tv-player-lib.mjs'

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'

/**
 * Runs in the page before any of its scripts: remembers the first #video and watches the whole
 * document for any change in the number of media elements or in where #video sits.
 */
function watchMedia() {
  const w = { first: null, parent: null, min: Infinity, max: 0, moved: 0, replaced: 0, checks: 0 }
  Object.defineProperty(window, '__dock', { value: w })
  const look = () => {
    const n = document.querySelectorAll('video, audio').length
    w.checks += 1
    w.min = Math.min(w.min, n)
    w.max = Math.max(w.max, n)
    const v = document.getElementById('video')
    if (!w.first) {
      w.first = v
      w.parent = v && v.parentNode
      return
    }
    if (v !== w.first) w.replaced += 1
    if (w.first.parentNode !== w.parent) w.moved += 1
  }
  document.addEventListener('DOMContentLoaded', () => {
    look()
    new MutationObserver(look).observe(document, { childList: true, subtree: true })
  })
}

const media = (page) => page.evaluate(() => {
  const w = window.__dock
  return { min: w.min, max: w.max, moved: w.moved, replaced: w.replaced, checks: w.checks, same: document.getElementById('video') === w.first }
})

/** Where the picture, the strip and the tab bar are, and what the video is doing. */
const scene = (page) => page.evaluate(() => {
  const box = (s) => {
    const e = document.querySelector(s)
    if (!e) return null
    const r = e.getBoundingClientRect()
    return { left: Math.round(r.left), top: Math.round(r.top), right: Math.round(r.right), bottom: Math.round(r.bottom), width: Math.round(r.width), height: Math.round(r.height) }
  }
  const v = document.getElementById('video')
  return {
    path: location.pathname,
    body: ['player-on', 'player-on--full', 'video-dock'].filter((c) => document.body.classList.contains(c)),
    video: box('#video'),
    strip: box('.strip'),
    tabs: box('.app-tabs'),
    display: getComputedStyle(v).display,
    currentTime: v.currentTime,
    paused: v.paused,
    src: v.currentSrc || v.getAttribute('src'),
    attr: v.getAttribute('src'),
    where: (document.querySelector('.strip .strip-where-text') || {}).textContent || null,
  }
})

/** Styles that would make the picture something other than the plain element, on it and every ancestor. */
const banned = (page) => page.evaluate(() => {
  const found = []
  for (let e = document.getElementById('video'); e && e.nodeType === 1; e = e.parentElement) {
    const s = getComputedStyle(e)
    const name = e.id ? `#${e.id}` : e.tagName.toLowerCase()
    if (s.transform !== 'none') found.push(`${name} transform ${s.transform}`)
    if (s.borderRadius !== '0px') found.push(`${name} border-radius ${s.borderRadius}`)
    if (s.clipPath !== 'none') found.push(`${name} clip-path ${s.clipPath}`)
    if (s.clip && s.clip !== 'auto') found.push(`${name} clip ${s.clip}`)
    if (s.opacity !== '1') found.push(`${name} opacity ${s.opacity}`)
    if (['Top', 'Right', 'Bottom', 'Left'].some((side) => parseFloat(s[`border${side}Width`]) > 0 && s[`border${side}Style`] !== 'none')) found.push(`${name} border`)
    if (s.filter !== 'none') found.push(`${name} filter ${s.filter}`)
    const mask = s.maskImage || s.webkitMaskImage
    if (mask && mask !== 'none') found.push(`${name} mask ${mask}`)
  }
  return found
})

/** The one live session the relay feeds, as the checks compare it. */
function session(status) {
  const live = (status.live || []).filter((s) => s.state !== 'closed')
  return { count: live.length, key: live[0] && live[0].key, since: live[0] && live[0].sinceMs, reconnects: live[0] && live[0].reconnects, upstreams: upstreams(status), hls: (status.hls || []).length }
}

async function grows(page, seconds, timeout = 15000) {
  const first = (await scene(page)).currentTime
  const s = await waitFor(() => scene(page), (x) => x.currentTime - first >= seconds, { timeout, every: 250, what: `currentTime to grow by ${seconds} s` })
  return { from: first, to: s.currentTime }
}

run('dock: one media element moves between the player and the strip, same stream, × frees it', async ({ base }) => {
  await idleRelay(base)
  const browser = await launch()
  const context = await browser.newContext({ viewport: { width: 393, height: 852 }, deviceScaleFactor: 1, userAgent: IPHONE, hasTouch: true, isMobile: true })
  await guardPictures(context)
  await context.addInitScript(watchMedia)
  const page = await context.newPage()
  watchPage(page, 'phone (dock)')

  // Every stream request with its token, and every reconnect check.
  const streams = []
  const checks = []
  page.on('request', (request) => {
    const url = new URL(request.url())
    if (/^\/(hls|live|vod)\//.test(url.pathname)) streams.push({ at: Date.now(), path: url.pathname, token: url.searchParams.get('s') })
    if (url.pathname === '/api/stream/check') checks.push(Date.now())
  })
  // Playlists and files carry the stream's token; the segments a playlist names carry none.
  const tokens = (since = 0) => [...new Set(streams.filter((r) => r.at >= since && r.token).map((r) => r.token))]

  const { group, channel } = await otherChannel(base, null)
  await page.goto(`${base}/kanallar?group=${encodeURIComponent(group.id)}&engine=hlsjs`)
  const row = `.ui-row[data-key="live:${channel.id}"] .ui-row-main`
  await page.waitForSelector(row, { timeout: 20000 })
  let m = await media(page)
  expect(m.min === 1 && m.max === 1 && m.same, `the page has one media element from the first paint (${m.max}, #video ${m.same ? 'the first one' : 'replaced'})`)

  // --- 1. the player, then "Küçült" ---
  await page.locator(row).first().click()
  await page.waitForSelector('.player--stack', { timeout: 20000 })
  await grows(page, 1.5, 30000)
  let s = await scene(page)
  expect(s.path === '/izle' && s.body.join() === 'player-on' && s.display !== 'none', `${channel.name} plays in the player (/izle, body ${s.body.join() || 'none'})`)
  const handle = await page.evaluateHandle(() => document.getElementById('video'))
  const src = s.src
  const before = session(await relay(base))
  expect(before.count === 1 && before.upstreams === 1, `the relay feeds one session over one upstream (${before.key}, ${before.upstreams})`)
  const playToken = tokens()
  expect(playToken.length === 1, `one stream token so far (${playToken.length})`)

  const leftAt = Date.now()
  await page.locator('.ui-min').click()
  await page.waitForSelector('.strip.strip--here', { timeout: 5000 })
  s = await scene(page)
  expect(s.path === '/kanallar' && s.body.join() === 'video-dock', `"Küçült" goes back to Kanallar and docks the picture (${s.path}, body ${s.body.join() || 'none'})`)
  const t = s.tabs
  expect(s.strip.left === 8 && s.strip.right === t.right - 8 && s.strip.height === 88 && s.strip.bottom === t.top - 8,
    `the strip is 8 from each side, 88 high, 8 above the tab bar (${JSON.stringify(s.strip)}, tabs top ${t.top})`)
  expect(s.video.left === s.strip.left + 8 && s.video.top === s.strip.top + 8 && s.video.width === 128 && s.video.height === 72 && s.video.bottom === t.top - 16,
    `the picture is 128 x 72, 8 inside the strip (${JSON.stringify(s.video)})`)
  const played = await grows(page, 2)
  expect(true, `it keeps playing in the strip (currentTime ${played.from.toFixed(1)} -> ${played.to.toFixed(1)} s)`)
  const sameElement = await page.evaluate((v) => v === document.getElementById('video'), handle)
  s = await scene(page)
  expect(sameElement && s.src === src, 'the same element with the same source')
  m = await media(page)
  expect(m.min === 1 && m.max === 1 && m.moved === 0 && m.replaced === 0, `still one media element, never moved or replaced (${m.checks} changes watched)`)
  expect(tokens(leftAt).every((x) => x === playToken[0]) && tokens().length === 1, `no new stream: every request since carries the one token (${tokens().length})`)
  expect(checks.length === 0, `no reconnect check (${checks.length})`)
  const docked = session(await relay(base))
  expect(docked.count === 1 && docked.key === before.key && docked.since === before.since && docked.reconnects === before.reconnects && docked.upstreams === 1,
    `the relay feeds the same single session (${docked.key}, started ${docked.since === before.since ? 'at the same moment' : 'again'}, reconnects ${docked.reconnects})`)

  // --- 2. nothing on the picture or its ancestors ---
  const styles = await banned(page)
  expect(styles.length === 0, `no transform, radius, clip, opacity, border, filter or mask on #video or its ancestors (${styles.join(', ') || 'none'})`)

  // --- 3. a toast while the strip shows ---
  await page.locator('.strip-body').click()
  await page.waitForSelector('.player--stack', { timeout: 5000 })
  const starred = (await page.locator('.player-star').getAttribute('aria-pressed')) === 'true'
  await page.locator('.player-star').click()
  await page.locator('.ui-min').click()
  await page.waitForSelector('.strip.strip--here', { timeout: 5000 })
  const toastBox = () => page.evaluate(() => {
    const x = document.querySelector('.ui-toast:not(.ui-toast--out)')
    const strip = document.querySelector('.strip')
    if (!x || !strip) return null
    return { gap: Math.round(strip.getBoundingClientRect().top - x.getBoundingClientRect().bottom), text: x.textContent.trim() }
  })
  await waitFor(toastBox, (x) => !!x, { timeout: 5000, what: 'the favourite toast' })
  // Read once its entrance (it rises 12 px in 160 ms) is over.
  await page.waitForFunction(() => document.querySelector('.ui-toast').getAnimations().length === 0, null, { timeout: 3000 })
  const toast = await toastBox()
  expect(toast.gap === 10, `a toast while the strip shows sits 10 above it (gap ${toast.gap}: "${toast.text}")`)
  await api(base, '/api/favorites', { method: 'POST', body: { kind: 'live', id: channel.id, on: starred } })

  // --- 4. a touch on the picture opens the player ---
  s = await scene(page)
  const beforeTap = s.currentTime
  await page.touchscreen.tap(s.video.left + s.video.width / 2, s.video.top + s.video.height / 2)
  await page.waitForSelector('.player--stack', { timeout: 5000 })
  s = await scene(page)
  expect(s.path === '/izle' && s.body.join() === 'player-on', `a touch on the picture opens the player (${s.path}, body ${s.body.join()})`)
  await grows(page, 1)
  s = await scene(page)
  expect(s.currentTime > beforeTap && s.src === src && tokens().length === 1 && (await page.evaluate((v) => v === document.getElementById('video'), handle)),
    `same element, same stream, time went on (${beforeTap.toFixed(1)} -> ${s.currentTime.toFixed(1)} s)`)

  // --- 4b. the browser's Forward back into the player, then "Küçült": back where it came from ---
  await page.locator('.ui-min').click()
  await page.waitForSelector('.strip.strip--here', { timeout: 5000 })
  await page.goForward()
  await page.waitForSelector('.player--stack', { timeout: 5000 })
  await page.locator('.ui-min').click()
  await page.waitForSelector('.strip.strip--here', { timeout: 5000 })
  s = await scene(page)
  expect(s.path === '/kanallar' && s.src === src && tokens().length === 1, `after the browser's Forward into the player, "Küçült" returns to Kanallar again (${s.path}), same stream`)
  await page.locator('.strip-body').click()
  await page.waitForSelector('.player--stack', { timeout: 5000 })

  // --- 5. × in the strip ---
  await page.locator('.ui-min').click()
  await page.waitForSelector('.strip.strip--here', { timeout: 5000 })
  const closedAt = Date.now()
  await page.locator('.strip-key[aria-label="Durdur"]').click()
  const said = await waitFor(() => page.evaluate(() => (document.querySelector('.ui-toast:not(.ui-toast--out) .ui-toast-text') || {}).textContent || null), (x) => !!x && /kapatıldı$/.test(x), { timeout: 5000, what: 'the closing toast' })
  expect(said === `${channel.name} kapatıldı`, `× says "${said}"`)
  await page.waitForSelector('.strip', { state: 'detached', timeout: 5000 })
  s = await scene(page)
  expect(s.body.length === 0 && s.display === 'none' && s.attr === null, `the strip and the picture are gone (body ${s.body.join() || 'none'}, display ${s.display}, src attribute ${s.attr === null ? 'none' : s.attr})`)
  await page.waitForTimeout(3000)
  const late = streams.filter((r) => r.at > closedAt + 1500)
  expect(late.length === 0, `no stream request after × (${late.length})`)
  const freed = await waitFor(() => relay(base), (st) => upstreams(st) === 0, { timeout: 90000, every: 1000, what: 'the provider connection free' })
  expect(upstreams(freed) === 0, `the provider connection is free ${Math.round((Date.now() - closedAt) / 1000)} s after × (the packager's idle stop, then the relay's linger)`)
  m = await media(page)
  expect(m.min === 1 && m.max === 1 && m.moved === 0 && m.replaced === 0, 'one media element all along, never moved or replaced')

  // --- 6. a film ---
  const movies = (await api(base, '/api/movies?limit=200')).body.items
  const film = movies.find((x) => /^(mp4|m4v|mov)$/i.test(x.ext || ''))
  expect(!!film, 'the catalogue has a film a browser opens')
  await idleRelay(base)
  await toSearch(page)
  await page.click('.ui-search-input')
  await page.keyboard.type(film.name, { delay: 30 })
  const filmRow = `.live-search:not([aria-busy]) .ui-row[data-key="movie:${film.id}"] .ui-row-main`
  await page.waitForSelector(filmRow, { timeout: 15000 })
  await page.locator(filmRow).first().click()
  await page.waitForSelector('.player--stack', { timeout: 20000 })
  await grows(page, 1.5, 30000)
  await page.locator('.ui-min').click()
  await page.waitForSelector('.strip.strip--here', { timeout: 5000 })
  s = await waitFor(() => scene(page), (x) => x.paused && x.where === 'Duraklatıldı', { timeout: 5000, what: 'the film paused in the strip' })
  expect(s.body.join() === 'video-dock' && s.display !== 'none', `"Küçült" pauses the film in the strip: "${s.where}"`)
  await page.locator('.strip-key[aria-label="Sürdür"]').click()
  const on = await grows(page, 1.5)
  s = await scene(page)
  expect(!s.paused && s.body.join() === 'video-dock', `Sürdür plays it on in the strip (${on.from.toFixed(1)} -> ${on.to.toFixed(1)} s)`)
  await page.locator('.strip-key[aria-label="Durdur"]').click()
  const filmSaid = await waitFor(() => page.evaluate(() => (document.querySelector('.ui-toast:not(.ui-toast--out) .ui-toast-text') || {}).textContent || null), (x) => !!x && /saklandı$/.test(x), { timeout: 5000, what: 'the film closing toast' })
  // The film's name is a catalogue name: only whether it was used is printed.
  expect(filmSaid === `${film.name} durdu, kaldığın yer saklandı`, `× says "${filmSaid.split(film.name).join('<film>')}"`)
  await page.waitForSelector('.strip', { state: 'detached', timeout: 5000 })
  m = await media(page)
  expect(m.min === 1 && m.max === 1 && m.moved === 0 && m.replaced === 0, `one media element to the end (${m.checks} changes watched)`)

  noConsoleErrors()
  await browser.close()
})
