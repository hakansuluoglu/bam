// Series screen: a server group on the category drum -> its first series -> Tamam opens the series
// page -> one episode down -> Tamam, and the player was asked for that episode; then Geri comes
// back to the series page on that episode, and Geri again to the wall on that series.
//
//   node scripts/e2e/tv-series.mjs --url http://localhost:8840
//
// Everything it expects is read from the server at run time, so it works on any demo catalogue with
// a series group whose first series has two or more episodes in one season. Posters are answered
// here with 404 and never reach the server (see tv-films.mjs). Tamam starts the episode on the
// demo's fake provider and leaves a resume position for it.
// Exit code 0 when it passes, 1 when it fails.
import { SIZES, api, deviceId, domCounts, expect, installFloor, launch, press, run, waitFor } from './lib.mjs'

async function openSeries(browser, base) {
  const context = await browser.newContext({ viewport: SIZES.tv, deviceScaleFactor: 1 })
  await installFloor(context)
  await context.route((url) => url.pathname === '/img', (route) => route.fulfill({ status: 404, body: '' }))
  const page = await context.newPage()
  const exceptions = []
  page.on('pageerror', (error) => exceptions.push(error.message))
  await page.goto(`${base}/tv?shell=test&screen=series`, { waitUntil: 'load' })
  await page.waitForSelector('.films-cats [data-drum="category"]', { state: 'attached', timeout: 30000 })
  return { page, exceptions }
}

/** The wall (category drum, group plate, series plate) or the series page (season and episode drums). */
function screen(page) {
  return page.evaluate(() => {
    const text = (root, selector) => {
      const e = root ? root.querySelector(selector) : null
      return e ? e.textContent.replace(/\s+/g, ' ').trim() : null
    }
    const drum = (selector) => {
      const d = document.querySelector(selector)
      return d ? { index: Number(d.getAttribute('data-index')), count: Number(d.getAttribute('data-count')) } : null
    }
    const wall = document.querySelector('.films-clip')
    const plate = document.querySelector('.films-plate[data-plate="film"]:not(.films-plate--off)')
    const episodePlate = document.querySelector('[data-plate="channel"][data-shown="1"]')
    return {
      wall: !!wall,
      category: drum('.films-cats [data-drum="category"]'),
      group: text(document, '.films-cats .plate--group:not(.plate--off) .plate-title'),
      series: plate ? Number(plate.getAttribute('data-id')) : null,
      page: !!document.querySelector('.series-episodes'),
      season: document.querySelector('.series-episodes') ? drum('[data-drum="category"]') : null,
      episodes: drum('.series-episodes [data-drum="channel"]'),
      episodePlate: text(episodePlate, '.plate-counter'),
    }
  })
}

const FIXED_ENTRIES = 3

run('series: group -> series -> episode -> Tamam plays that episode', async ({ base }) => {
  const groups = (await api(base, '/api/groups?kind=series')).body.groups.filter((g) => !g.hidden)
  let at = -1
  let chosen = null
  let detail = null
  for (let i = 0; i < groups.length && !detail; i++) {
    if (groups[i].count < 1) continue
    const first = (await api(base, `/api/series?group=${encodeURIComponent(groups[i].id)}&offset=0&limit=1`)).body.items[0]
    if (!first) continue
    const answer = await api(base, `/api/series/${first.id}`)
    const seasons = answer.status === 200 ? answer.body.seasons.filter((s) => s.episodes.length > 0) : []
    if (seasons.some((s) => s.episodes.length >= 2)) {
      at = i
      chosen = first
      detail = { ...answer.body, seasons }
    }
  }
  expect(!!detail, 'the demo has a series group whose first series has a season of two or more episodes')
  const group = groups[at]

  const browser = await launch()
  const { page, exceptions } = await openSeries(browser, base)

  await press(page, 'ArrowLeft')
  const target = FIXED_ENTRIES + at
  await waitFor(() => screen(page), (s) => !!s.category && s.category.count > target, { what: 'the server groups on the drum' })
  for (let guard = 0; guard < 80; guard++) {
    const s = await screen(page)
    if (s.category.index === target) break
    await press(page, s.category.index < target ? 'ArrowDown' : 'ArrowUp', { delay: 60 })
  }
  await waitFor(() => screen(page), (s) => s.category.index === target && s.group === group.name, { what: 'the group plate on the band' })
  expect(true, `the category plate reads "${group.name}"`)

  await press(page, 'ArrowRight')
  await waitFor(() => screen(page), (s) => s.series === chosen.id, { what: 'the group\'s first series on the plate' })
  expect(true, `the plate is on series ${chosen.id}`)

  // Tamam: the series page, with its seasons and episodes.
  await press(page, 'Enter')
  const opened = await waitFor(() => screen(page), (s) => s.page && !!s.episodes && s.episodes.count > 0 && !!s.season, { what: 'the series page', timeout: 30000 })
  expect(opened.season.count === detail.seasons.length, `the season drum holds the series' ${detail.seasons.length} season(s)`)
  const counts = await domCounts(page)
  expect(counts.elements < 400, `the series page keeps the page under 400 elements (${counts.elements})`)

  // A season with room for one step down, then one episode down.
  let spot = opened
  if (detail.seasons[spot.season.index].episodes.length < 2 || spot.episodes.index + 1 >= spot.episodes.count) {
    const s = detail.seasons.findIndex((season) => season.episodes.length >= 2)
    await press(page, 'ArrowLeft')
    for (let guard = 0; guard < 40; guard++) {
      const now = await screen(page)
      if (now.season.index === s) break
      await press(page, now.season.index < s ? 'ArrowDown' : 'ArrowUp', { delay: 160 })
    }
    await press(page, 'ArrowRight')
    spot = await waitFor(() => screen(page), (now) => now.season.index === s && !!now.episodes, { what: 'the season with two episodes' })
    if (spot.episodes.index + 1 >= spot.episodes.count) {
      await press(page, 'ArrowUp')
      spot = await waitFor(() => screen(page), (now) => now.episodes.index === spot.episodes.index - 1, { what: 'room for one step down' })
    }
  }
  const season = detail.seasons[spot.season.index]
  const want = season.episodes[spot.episodes.index + 1]
  await press(page, 'ArrowDown')
  const onEpisode = await waitFor(
    () => screen(page),
    (now) => now.episodes.index === spot.episodes.index + 1 && now.episodePlate === `${spot.episodes.index + 2} / ${season.episodes.length}`,
    { what: 'the plate on the next episode' },
  )
  expect(!!onEpisode, `the episode plate reads "${onEpisode.episodePlate}"`)

  // Tamam: the player is asked for this episode.
  await press(page, 'Enter')
  await waitFor(() => screen(page), (now) => !now.page && !now.wall, { what: 'the player screen' })
  const me = await deviceId(page, 'tv')
  const device = await waitFor(
    async () => (await api(base, '/api/devices')).body.devices.find((d) => d.id === me),
    (d) => !!d && !!d.state && !!d.state.item && d.state.item.kind === 'episode',
    { what: 'this television playing an episode', timeout: 15000 },
  )
  expect(device.state.item.id === String(want.id), `the player was asked for episode ${want.id}`)

  // Geri: the series page on that episode; Geri again: the wall on that series.
  await press(page, 'Back')
  const back = await waitFor(() => screen(page), (now) => now.page && !!now.episodes && now.episodes.index === spot.episodes.index + 1, { what: 'the series page on the same episode' })
  expect(back.season.index === spot.season.index, 'Geri returns to the series page on the same season and episode')
  await press(page, 'Back')
  await waitFor(() => screen(page), (now) => now.wall && now.series === chosen.id, { what: 'the wall on the same series' })
  expect(true, 'Geri again returns to the wall on the same series')

  expect(exceptions.length === 0, `no page exceptions${exceptions.length ? `: ${exceptions.join(' | ')}` : ''}`)
  await browser.close()
})
