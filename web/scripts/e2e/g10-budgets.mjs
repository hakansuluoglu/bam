// Gate G10: every television screen, in its heaviest state, stays within 400 DOM elements and 60
// focusable elements; and no page of the other gates logged a console error that is not a designed
// answer (a picture 404, a stream 409 after a take-over).
//
//   node scripts/e2e/g10-budgets.mjs --url http://localhost:8880 [--shots <dir>]
//
// Browse screens run with the Chromium 53 floor simulated; the player states run without it, since
// a desktop browser plays through mpegts.js, which never runs on Chromium 53. Run alone, it checks
// only its own pages; run by gates.mjs (which sets BAM_E2E_LOG) it also reads what the other gates left.
// --shots writes a 1920 x 1080 picture of every state measured.
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { api, arg, deviceId, domCounts, expect, launch, openTv, press, run } from './lib.mjs'
import { noConsoleErrors } from './gate-lib.mjs'
import { pictureMoves, playerState, playOn, until } from './tv-player-lib.mjs'

const shots = arg('shots')
if (shots) mkdirSync(shots, { recursive: true })
const results = []

async function measure(page, name) {
  await page.waitForTimeout(700)
  const c = await domCounts(page)
  results.push({ name, ...c })
  if (shots) await page.screenshot({ path: join(shots, `${name}.png`) })
  console.log(`  ..  ${name.padEnd(26)} ${String(c.elements).padStart(3)} elements, ${String(c.focusable).padStart(2)} focusable, ${c.media} media`)
}

const q = (page, selector, attr) => page.evaluate(([s, a]) => {
  const e = document.querySelector(s)
  return e ? (a ? e.getAttribute(a) : e.textContent.replace(/\s+/g, ' ').trim()) : null
}, [selector, attr])

async function waitText(page, selector, test, what, timeout = 8000) {
  return until(() => q(page, selector), (t) => t !== null && test(t), { what, timeout })
}

run('G10 every television screen within 400 elements and 60 focusable; no console errors in the other gates', async ({ base }) => {
  const browser = await launch()
  const groups = (await api(base, '/api/groups?kind=live')).body.groups.filter((g) => !g.hidden && !g.abroad)

  // --- browse screens, Chromium 53 floor ---
  const tv = await openTv(browser, base)
  const page = tv.page
  await page.waitForTimeout(1200)
  await measure(page, 'live-favorites')
  for (let guard = 0; guard < 4; guard++) {
    if ((await q(page, '.plate--group:not(.plate--off) .plate-title')) === groups[0].name) break
    await press(page, 'ArrowDown', { delay: 250 })
  }
  await press(page, 'ArrowRight', { delay: 500 })
  await measure(page, 'live-channel')
  await press(page, 'ArrowRight', { delay: 400 })
  await measure(page, 'live-versions')
  await press(page, 'ArrowRight', { delay: 400 })
  await measure(page, 'live-star')
  await press(page, 'Back,Back,Back', { delay: 250 })
  await measure(page, 'live-nav-row')
  await press(page, 'ArrowDown,ArrowLeft', { delay: 300 })
  // Yurt dışı: down the group drum until its plate shows, then Tamam opens the countries.
  for (let guard = 0; guard < 40; guard++) {
    if ((await q(page, '.plate--group:not(.plate--off) .plate-title')) === 'Yurt dışı') break
    await press(page, 'ArrowDown', { delay: 90 })
  }
  if ((await q(page, '.plate--group:not(.plate--off) .plate-title')) === 'Yurt dışı') {
    await press(page, 'Enter', { delay: 600 })
    await measure(page, 'live-countries')
  }

  await page.goto(`${base}/tv?screen=films`, { waitUntil: 'load' })
  await page.waitForSelector('.films-tile', { timeout: 30000 })
  await page.waitForTimeout(1500)
  await measure(page, 'films-wall')
  await press(page, 'ArrowDown,ArrowDown', { delay: 400 })
  await measure(page, 'films-wall-row3')
  await press(page, 'ArrowLeft', { delay: 400 })
  await measure(page, 'films-categories')

  await page.goto(`${base}/tv?screen=series`, { waitUntil: 'load' })
  await page.waitForSelector('.films-tile', { timeout: 30000 })
  await page.waitForTimeout(1500)
  await measure(page, 'series-wall')
  await press(page, 'Enter')
  await page.waitForSelector('.series-episodes', { timeout: 15000 })
  await page.waitForTimeout(1200)
  await measure(page, 'series-page')

  await page.goto(`${base}/tv?screen=search`, { waitUntil: 'load' })
  await page.waitForSelector('[data-plate="search"]', { timeout: 15000 })
  await page.waitForTimeout(800)
  await press(page, 'Enter')
  await page.keyboard.type('trt', { delay: 90 })
  await until(() => q(page, '[data-drum="channel"]', 'data-count'), (n) => Number(n) > 5, { what: 'search results', timeout: 8000 })
  await measure(page, 'search-results')
  await press(page, 'Enter', { delay: 400 })
  await measure(page, 'search-first-result')

  await page.goto(`${base}/tv?screen=settings`, { waitUntil: 'load' })
  await page.waitForTimeout(1500)
  await measure(page, 'settings')
  // Kanal listesi, "Bağlantıyı değiştir": the setup screen of a configured television.
  for (let guard = 0; guard < 12; guard++) {
    if ((await q(page, '[data-plate="setting"]', 'data-row')) === 'link') break
    await press(page, 'ArrowDown', { delay: 200 })
  }
  await press(page, 'Enter', { delay: 800 })
  if (await page.$('[data-setup]')) await measure(page, 'setup-from-settings')
  await tv.context.close()

  // --- player states, mpegts.js (no floor) ---
  const pl = await openTv(browser, base, { floor: false, name: 'tv player states' })
  const id = await deviceId(pl.page, 'tv')
  await pl.page.waitForTimeout(1000)
  await playOn(base, id, { query: 'beinsport 1 raw' })
  await pictureMoves(pl.page, { timeout: 10000 })
  await until(() => playerState(pl.page), (s) => !!s && s.banner, { what: 'the banner', timeout: 5000 })
  await measure(pl.page, 'player-banner')
  await press(pl.page, 'ArrowDown', { delay: 300 })
  await until(() => playerState(pl.page), (s) => !!s && s.switcher === 'channels', { what: 'the switcher', timeout: 3000 })
  await measure(pl.page, 'player-switcher')
  // Tamam on the channel that is on air shows its versions in the same drum.
  await press(pl.page, 'Enter', { delay: 400 })
  await until(() => playerState(pl.page), (s) => !!s && s.switcher === 'versions', { what: 'the versions view', timeout: 3000 })
  await measure(pl.page, 'player-switcher-versions')
  await press(pl.page, 'Back,Back,Back', { delay: 300 })
  await until(() => playerState(pl.page), (s) => !s, { what: 'the live screen', timeout: 5000 })
  await pl.page.waitForTimeout(800)
  await measure(pl.page, 'live-on-air')
  const film = (await api(base, '/api/movies?offset=0&limit=500')).body.items.find((m) => m.ext === 'mp4')
  await playOn(base, id, { movieId: film.id })
  await pictureMoves(pl.page, { seconds: 1, timeout: 30000 })
  await press(pl.page, 'ArrowRight', { delay: 300 })
  await measure(pl.page, 'player-film')
  await press(pl.page, 'Back')
  await pl.context.close()

  const over = results.filter((r) => r.elements > 400 || r.focusable > 60)
  const most = results.reduce((m, r) => (r.elements > m.elements ? r : m), results[0])
  expect(results.length >= 15, `${results.length} screen states measured`)
  expect(over.length === 0, `every state within 400 elements and 60 focusable (largest: ${most.name}, ${most.elements} elements)${over.length ? `; over: ${over.map((r) => r.name).join(', ')}` : ''}`)
  expect(results.every((r) => r.media === 1), 'one media element in every state')

  // --- console errors left by the other gates ---
  const dir = process.env.BAM_E2E_LOG
  if (dir && existsSync(dir)) {
    const files = readdirSync(dir).filter((f) => f.endsWith('.json') && !/^G10/.test(f))
    const left = []
    for (const f of files) {
      const log = JSON.parse(readFileSync(join(dir, f), 'utf8'))
      for (const line of log.errors) left.push(`${log.script.slice(0, 3)}: ${line}`)
    }
    const ran = Number(process.env.BAM_E2E_GATES_RUN ?? files.length)
    expect(files.length >= ran, `${files.length} earlier gate logs read (${ran} gates ran before this one)`)
    expect(left.length === 0, `no console errors on any page during the earlier gates${left.length ? `: ${left.slice(0, 5).join(' | ')}` : ''}`)
  } else {
    console.log('  ..  run alone: the earlier gates\' console logs are not checked (run through gates.mjs for that)')
  }
  noConsoleErrors()
  await browser.close()
})
