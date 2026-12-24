// Watching on the phone and on the computer, through hls.js (the path every browser but Safari takes).
//
//   node scripts/e2e/app-play.mjs --url http://localhost:8860 [--size phone|desktop|both] [--shots <dir>]
//
// For each size (393 x 852 as an iPhone, 1440 x 900 as a computer window showing the phone layout):
//   1. a channel opened from Kanallar plays here and its currentTime advances;
//   2. the television page is asked to open another channel: it plays it, this player shows the
//      taken state, and for 40 s it never takes the connection back (GET /api/relay/status) nor
//      makes a stream request; "Burada devam et" then takes it back on purpose. While the
//      television plays, a tap on a channel here first says so and offers "TV'de aç" (nothing is
//      requested until the person chooses);
//   3. a film whose file a browser can open (mp4 in the demo) plays, seeks, and after a pause and
//      Durdur its film page offers "Kaldığın yerden izle", which starts at that place;
//   4. a film whose ext is mkv shows the television-only page, both on its film page and when a row
//      asks the player to open it, and nothing requests its file.
//
// The page is told `engine=hlsjs`: the iPhone user agent would otherwise take the native HLS path,
// which only Safari has. Pictures are answered locally (404, so the designed stand-ins show) and
// every address that is not this server is refused, so the run never reaches a provider.
// Only ever point it at a demo server you started yourself.
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { SIZES, api, arg, deviceId, expect, installFloor, launch, run, videoState, waitFor } from './lib.mjs'

const WATCH_MS = 40000
const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'

const shots = arg('shots')
if (shots) mkdirSync(shots, { recursive: true })
const sizes = (arg('size') ?? 'both') === 'both' ? ['phone', 'desktop'] : [arg('size')]

/** A page of this server only: other hosts are refused, /img answers 404. Stream responses are recorded. */
async function openLocal(browser, base, path, { size, phone = false, floor = false }) {
  const context = await browser.newContext({ viewport: size, deviceScaleFactor: 1, userAgent: phone ? IPHONE : undefined, hasTouch: phone, isMobile: phone })
  if (floor) await installFloor(context)
  const local = new URL(base).host
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (url.host !== local) return route.abort()
    if (url.pathname === '/img') return route.fulfill({ status: 404, body: '' })
    return route.continue()
  })
  const page = await context.newPage()
  const exceptions = []
  const streams = []
  page.on('pageerror', (error) => exceptions.push(error.message))
  page.on('response', (response) => {
    const url = new URL(response.url())
    if (/^\/(hls|live|vod)\//.test(url.pathname)) streams.push({ path: url.pathname, status: response.status(), at: Date.now() })
  })
  await page.goto(`${base}${path}`, { waitUntil: 'load' })
  return { page, context, exceptions, streams }
}

async function shot(page, name) {
  if (!shots) return
  await page.screenshot({ path: join(shots, `${name}.png`) })
  console.log(`  ..  screenshot ${name}.png`)
}

/** The player screen's state from its root element: "starting", "playing", "taken", "tv-only", ... or null. */
function playerState(page) {
  return page.evaluate(() => {
    const e = document.querySelector('[data-player]')
    return e ? { state: e.getAttribute('data-player'), paused: e.getAttribute('data-paused') === '1', text: e.textContent.replace(/\s+/g, ' ').trim() } : null
  })
}

/** currentTime grows by `seconds` while the element is playing; resolves with the last state. */
async function advances(page, seconds, timeout = 20000) {
  let first = null
  return waitFor(
    () => videoState(page),
    (v) => {
      if (!v || v.readyState < 2 || v.paused) return false
      if (first === null) first = v.currentTime
      return v.currentTime - first >= seconds
    },
    { timeout, every: 250, what: `currentTime to advance ${seconds} s` },
  )
}

const engineOf = (page) => page.evaluate(() => document.getElementById('video').dataset.engine || '')
const holding = (base) => api(base, '/api/relay/status').then((r) => r.body.holding || [])

/** Two channels of the first home group that the demo can open. */
async function twoChannels(base) {
  const groups = (await api(base, '/api/groups?kind=live')).body.groups.filter((g) => !g.hidden && !g.abroad && g.count >= 2)
  const channels = (await api(base, `/api/channels?group=${encodeURIComponent(groups[0].id)}&limit=20`)).body.items.filter((c) =>
    c.variants.some((v) => !v.resting),
  )
  return { group: groups[0].id, one: channels[0], two: channels[1] }
}

/** The first film whose file has this extension (the catalogue is read at run time, never written down). */
async function filmWithExt(base, ext) {
  for (let offset = 0; offset < 20000; offset += 500) {
    const page = (await api(base, `/api/movies?offset=${offset}&limit=500`)).body
    const found = page.items.find((m) => m.ext === ext)
    if (found) return found
    if (offset + page.items.length >= page.total) return null
  }
  return null
}

async function tap(page, selector) {
  await page.locator(selector).first().click()
}

/** The full-window layout hides its controls while the picture plays; a mouse movement brings them back. */
async function reveal(page, size) {
  await page.mouse.move(size.width / 2 - 40, size.height / 2)
  await page.mouse.move(size.width / 2, size.height / 2 + 20)
  await page.waitForTimeout(250)
}

async function stopFilm(page, phone, size) {
  if (phone) return page.getByRole('button', { name: 'Durdur' }).click()
  await reveal(page, size)
  return page.locator('.player-controls').getByRole('button', { name: 'Durdur' }).click()
}

async function checkSize(browser, base, kind) {
  const phone = kind === 'phone'
  const size = phone ? SIZES.phone : SIZES.desktop
  // A computer window this wide shows the television stage unless asked for the phone layout.
  const query = phone ? 'engine=hlsjs' : 'layout=phone&engine=hlsjs'
  const name = (n) => `${kind}-${n}`
  console.log(`-- ${kind} ${size.width} x ${size.height}`)

  // --- 1. a channel plays here -------------------------------------------------------------------
  const { group, one, two } = await twoChannels(base)
  const app = await openLocal(browser, base, `/kanallar?group=${encodeURIComponent(group)}&${query}`, { size, phone })
  const { page } = app
  await page.waitForSelector(`.ui-row[data-key="live:${one.id}"] .ui-row-main`, { timeout: 15000 })
  await tap(page, `.ui-row[data-key="live:${one.id}"] .ui-row-main`)
  await page.waitForSelector('[data-player]', { timeout: 10000 })
  await page.waitForTimeout(250)
  await shot(page, name('live-starting'))
  const playing = await advances(page, 3)
  expect((await engineOf(page)) === 'hlsjs' && playing.src.indexOf('blob:') === 0, `${one.name} plays through hls.js (currentTime ${playing.currentTime.toFixed(1)} s)`)
  await waitFor(() => playerState(page), (s) => !!s && s.state === 'playing', { timeout: 5000, what: 'the playing state' })
  await shot(page, name('live-playing'))
  const mine = await waitFor(() => holding(base), (h) => h.length === 1, { timeout: 5000, what: 'the relay to hold one channel' })
  const myKey = mine[0]
  expect(/^live:/.test(myKey), `the relay holds this player's channel (${myKey})`)

  // --- 2. the television takes it; this player never takes it back by itself ----------------------
  const tv = await openLocal(browser, base, '/tv?shell=test', { size: SIZES.tv })
  await tv.page.waitForFunction(() => document.querySelectorAll('#stage *').length > 2, null, { timeout: 30000 })
  const tvId = await deviceId(tv.page, 'tv')
  await tv.page.waitForTimeout(800)
  const beforeAsk = await playerState(page)
  expect(!!beforeAsk && beforeAsk.state === 'playing', `this player still plays while the television page is open and idle (${beforeAsk && beforeAsk.state})`)
  // launch:false: the server must never try to wake a real television from a test.
  const askedAt = Date.now()
  const asked = await api(base, '/api/play', { method: 'POST', body: { channelId: two.id, device: tvId || 'tv', launch: false } })
  expect(asked.status === 200, `the television is asked to open ${two.name} (${asked.status})`)
  const taken = await waitFor(() => playerState(page), (s) => !!s && s.state === 'taken', { timeout: 15000, every: 100, what: 'the taken state' })
  console.log(`  ..  the taken state showed ${Date.now() - askedAt} ms after the television was asked`)
  expect(/Yayın televizyona geçti|başka ekranda açıldı/.test(taken.text), `the player says calmly where the stream went ("${taken.text.slice(0, 80)}")`)
  expect(/Burada devam et/.test(taken.text) && /Küçült/.test(taken.text), 'it offers "Burada devam et" and "Küçült"')
  const element = await page.evaluate(() => {
    const v = document.getElementById('video')
    return { src: v.getAttribute('src'), networkState: v.networkState, display: getComputedStyle(v).display }
  })
  expect(element.src === null && element.display === 'none', `this player let go of the stream (${JSON.stringify(element)})`)
  await shot(page, name('taken'))
  // The television page itself plays the channel (not only the server's warm-up for it).
  const tvPlays = await advances(tv.page, 2, 20000)
  expect(tvPlays.currentTime > 0, `the television page plays ${two.name} (currentTime ${tvPlays.currentTime.toFixed(1)} s)`)

  const takenAt = Date.now()
  let samples = 0
  const back = []
  let tvHeld = 0
  while (Date.now() - takenAt < WATCH_MS) {
    const h = await holding(base)
    samples += 1
    if (h.indexOf(myKey) >= 0 && h.length) back.push(h.join(','))
    if (h.length && h.indexOf(myKey) < 0) tvHeld += 1
    const s = await playerState(page)
    if (!s || s.state !== 'taken') back.push(`player left the taken state: ${s && s.state}`)
    await page.waitForTimeout(1000)
  }
  // Any answer counts, a 409 too: an automatic retry is a request this player must not make.
  const after = app.streams.filter((r) => r.at > takenAt + 1500)
  expect(samples >= 30, `${samples} relay samples over ${WATCH_MS / 1000} s`)
  expect(back.length === 0, `for ${WATCH_MS / 1000} s the relay never held ${myKey} again and the player stayed taken (${back.slice(0, 3).join(' | ') || 'clean'})`)
  expect(tvHeld >= samples - 2, `the television's channel held the connection meanwhile (${tvHeld} of ${samples} samples)`)
  expect(after.length === 0, `this player made no stream request after it was taken (${after.length})`)

  // "Burada devam et" is a new deliberate start: it takes the stream back.
  await page.getByRole('button', { name: 'Burada devam et' }).click()
  await advances(page, 2)
  await waitFor(() => holding(base), (h) => h.indexOf(myKey) >= 0, { timeout: 10000, what: "the relay to hold this player's channel again" })
  expect(true, '"Burada devam et" takes the stream back and the picture moves')

  // While the television plays something else, a tap here first asks over the page (SPEC 4.8).
  await api(base, '/api/play', { method: 'POST', body: { channelId: two.id, device: tvId || 'tv', launch: false } })
  await waitFor(() => playerState(page), (s) => !!s && s.state === 'taken', { timeout: 15000, what: 'the taken state again' })
  await waitFor(() => api(base, '/api/devices').then((r) => r.body.devices.find((d) => d.id === tvId)), (d) => !!d && d.online && !!d.state && !!d.state.item && d.state.status !== 'idle' && d.state.status !== 'error', {
    timeout: 15000,
    what: 'the television to report what it has on',
  })
  await page.goto(`${base}/kanallar?group=${encodeURIComponent(group)}&${query}`, { waitUntil: 'load' })
  await page.waitForSelector(`.ui-row[data-key="live:${one.id}"] .ui-row-main`, { timeout: 15000 })
  const heldAt = Date.now()
  await tap(page, `.ui-row[data-key="live:${one.id}"] .ui-row-main`)
  const held = await waitFor(
    () => page.evaluate(() => {
      const ask = document.querySelector('.ui-sheet-wrap--shown .ui-ask')
      return ask ? { text: ask.textContent.replace(/\s+/g, ' ').trim(), choices: [...ask.querySelectorAll('.ui-pick-label')].map((l) => l.textContent), player: !!document.querySelector('[data-player]') } : null
    }),
    (s) => !!s,
    { timeout: 8000, what: 'the question' },
  )
  const openHere = phone ? 'Telefonda aç' : 'Bilgisayarda aç'
  expect(/Tek bağlantımız var/.test(held.text) && !held.player, `a tap while the television plays asks first, over the page ("${held.text.slice(0, 90)}")`)
  expect(held.choices.join('|') === `${openHere}|Televizyonda aç`, `and offers "${openHere}" or "Televizyonda aç" (${held.choices.join(', ')})`)
  await page.waitForTimeout(1500)
  expect(app.streams.filter((r) => r.at > heldAt).length === 0, 'nothing was requested before the person chose')
  await shot(page, name('hold'))
  await page.locator('.ui-sheet-wrap--shown .ui-ask .ui-pick', { hasText: openHere }).click()
  await page.waitForSelector('[data-player]', { timeout: 10000 })
  await advances(page, 2)
  await waitFor(() => holding(base), (h) => h.indexOf(myKey) >= 0, { timeout: 10000, what: "the relay to hold this player's channel" })
  expect(true, `"${openHere}" starts it here`)
  await tv.context.close()

  // --- 3. a film plays, seeks and resumes ----------------------------------------------------------
  const mp4 = await filmWithExt(base, 'mp4')
  expect(!!mp4, `the demo lists an mp4 film (${mp4 && mp4.id})`)
  await page.goto(`${base}/filmler?film=${mp4.id}&${query}`, { waitUntil: 'load' })
  await page.waitForSelector('.film-acts .ui-btn', { timeout: 30000 })
  await shot(page, name('film-page'))
  // Read before playing: starting from the top replaces the kept place within a second.
  const earlier = (await api(base, '/api/home')).body.continueWatching.find((c) => c.kind === 'movie' && String(c.id) === String(mp4.id))
  const fromTop = page.locator('.film-acts .ui-btn', { hasText: /Baştan izle|Bu telefonda izle|Bu bilgisayarda izle/ })
  await fromTop.first().click()
  await page.waitForSelector('[data-player]', { timeout: 10000 })
  const filmPlaying = await advances(page, 2)
  expect(filmPlaying.src.indexOf(`/vod/movie/${mp4.id}.mp4`) >= 0, `the film plays from its file (${filmPlaying.currentTime.toFixed(1)} s of ${Math.round(filmPlaying.duration)} s)`)
  await shot(page, name('film-playing'))
  // The place must land well away from one an earlier run left, so the check sees a new report.
  const room = Math.floor((filmPlaying.duration * 0.9 - filmPlaying.currentTime) / 10)
  const choices = [5, 8, 3, 7, 4].filter((n) => n <= room)
  const steps = choices.find((n) => !earlier || Math.abs(filmPlaying.currentTime + n * 10 - earlier.position) > 15) ?? choices[0]
  if (earlier) console.log(`  ..  an earlier run left this film at ${earlier.position} s; seeking ${steps * 10} s`)
  for (let i = 0; i < steps; i += 1) {
    if (phone) await page.getByRole('button', { name: '10 sn ileri' }).click()
    else await page.keyboard.press('ArrowRight')
    await page.waitForTimeout(120)
  }
  const sought = await waitFor(() => videoState(page), (v) => v.currentTime >= filmPlaying.currentTime + steps * 10 - 4 && v.readyState >= 2, {
    timeout: 15000,
    what: 'the seek',
  })
  expect(true, `ten-second steps move the film from ${filmPlaying.currentTime.toFixed(0)} s to ${sought.currentTime.toFixed(0)} s`)
  await advances(page, 1)
  if (phone) await page.getByRole('button', { name: 'Duraklat' }).click()
  else await page.keyboard.press('Space')
  const paused = await waitFor(() => playerState(page), (s) => !!s && s.paused, { timeout: 5000, what: 'the paused state' })
  expect(paused.paused, 'the film pauses')
  const place = (await videoState(page)).currentTime
  if (!phone) await reveal(page, size)
  await shot(page, name('film-paused'))
  const saved = await waitFor(
    () => api(base, '/api/home').then((r) => r.body.continueWatching.find((c) => c.kind === 'movie' && String(c.id) === String(mp4.id))),
    (c) => !!c && Math.abs(c.position - place) <= 6 && (!earlier || Math.abs(c.position - earlier.position) > 10),
    { timeout: 15000, what: 'the server to keep the place' },
  )
  expect(true, `the server keeps the place (${saved.position} s, the player was at ${place.toFixed(0)} s)`)
  await stopFilm(page, phone, size)
  await page.waitForTimeout(500)

  await page.goto(`${base}/filmler?film=${mp4.id}&${query}`, { waitUntil: 'load' })
  const resumeButton = page.locator('.film-acts .ui-btn', { hasText: 'Kaldığın yerden izle' })
  await resumeButton.waitFor({ timeout: 30000 })
  const where = await page.locator('.film-where').first().textContent()
  expect(/Kaldığın yer \d/.test(where || ''), `the film page says "${where}" and offers "Kaldığın yerden izle"`)
  await shot(page, name('film-resume-page'))
  await resumeButton.click()
  const resumed = await advances(page, 1)
  expect(resumed.currentTime >= saved.position - 3, `the film starts again at ${resumed.currentTime.toFixed(0)} s (kept: ${saved.position} s)`)
  await shot(page, name('film-resumed'))
  await stopFilm(page, phone, size)
  await page.waitForTimeout(500)

  // --- 4. an mkv film belongs to the television ---------------------------------------------------
  const mkv = await filmWithExt(base, 'mkv')
  expect(!!mkv, `the demo lists an mkv film (${mkv && mkv.id})`)
  const before = app.streams.length
  await page.goto(`${base}/filmler?film=${mkv.id}&${query}`, { waitUntil: 'load' })
  await page.waitForSelector('.film-acts', { timeout: 30000 })
  const line = (await page.locator('.film-line').first().textContent()) || ''
  const offers = await page.locator('.film-acts .ui-btn').allTextContents()
  expect(/yalnızca televizyonda açılır/.test(line), `the film page says "${line}"`)
  expect(offers.length === 1 && /TV'de a/.test(offers[0]), `its one action is "TV'de aç" (${offers.join(', ')})`)
  await shot(page, name('mkv-page'))

  // A row that plays on a tap (search) hands the player an mkv: it shows the same page, never a broken player.
  await page.goto(`${base}/ara?${query}`, { waitUntil: 'load' })
  await page.waitForSelector('.ui-search-input', { timeout: 15000 })
  await page.fill('.ui-search-input', mkv.name)
  const row = page.locator(`.ui-row[data-key="movie:${mkv.id}"] .ui-row-main`)
  await row.waitFor({ timeout: 15000 })
  await row.click()
  const tvOnly = await waitFor(() => playerState(page), (s) => !!s && s.state !== 'empty', { timeout: 8000, what: 'the player screen' })
  expect(tvOnly.state === 'tv-only' && /yalnızca televizyonda açılır/.test(tvOnly.text), `the player shows the television-only page ("${tvOnly.text.slice(0, 70)}")`)
  await shot(page, name('mkv-player'))
  const mkvRequests = app.streams.slice(before).filter((r) => r.path.indexOf(`/vod/movie/${mkv.id}.`) === 0)
  expect(mkvRequests.length === 0, 'nothing requested the mkv file')

  expect(app.exceptions.length === 0, `no page exceptions (${app.exceptions.join(' | ') || 'none'})`)
  await app.context.close()
}

run('phone and computer: live through hls.js, taken by the television, films that play here and films for the television', async ({ base }) => {
  const browser = await launch()
  for (const kind of sizes) await checkSize(browser, base, kind)
  await browser.close()
})
