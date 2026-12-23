// Films screen: a server group on the category drum -> its second film -> Tamam, and the film the
// player was asked for is the one on the plate; then Geri lands on that film again.
//
//   node scripts/e2e/tv-films.mjs --url http://localhost:8840
//
// Everything it expects is read from the server at run time, so it works on any demo catalogue with
// a film group of two or more films. Posters are answered here with 404 and never reach the server:
// /img makes the server fetch the picture from the provider, and a demo catalogue may carry real
// picture addresses. A 404 poster shows the designed typographic poster, which is what is checked.
// Tamam starts the film on the demo's fake provider and leaves a resume position for it.
// Exit code 0 when it passes, 1 when it fails.
import { SIZES, api, deviceId, domCounts, expect, installFloor, launch, press, run, waitFor } from './lib.mjs'

/** The television page with the Chromium 53 floor, posters answered locally. */
async function openFilms(browser, base) {
  const context = await browser.newContext({ viewport: SIZES.tv, deviceScaleFactor: 1 })
  await installFloor(context)
  await context.route((url) => url.pathname === '/img', (route) => route.fulfill({ status: 404, body: '' }))
  const page = await context.newPage()
  const exceptions = []
  page.on('pageerror', (error) => exceptions.push(error.message))
  await page.goto(`${base}/tv?shell=test&screen=films`, { waitUntil: 'load' })
  await page.waitForSelector('.films-cats [data-drum="category"]', { state: 'attached', timeout: 30000 })
  return { page, exceptions }
}

/** What the films screen shows: the category drum, the group plate, the film plate, the counter. */
function screen(page) {
  return page.evaluate(() => {
    const text = (selector) => {
      const e = document.querySelector(selector)
      return e ? e.textContent.replace(/\s+/g, ' ').trim() : null
    }
    const drum = document.querySelector('.films-cats [data-drum="category"]')
    const film = document.querySelector('.films-plate[data-plate="film"]:not(.films-plate--off)')
    return {
      category: drum ? Number(drum.getAttribute('data-index')) : -1,
      categories: drum ? Number(drum.getAttribute('data-count')) : 0,
      group: text('.films-cats .plate--group:not(.plate--off) .plate-title'),
      film: film ? Number(film.getAttribute('data-id')) : null,
      counter: text('.films-counter'),
      tiles: document.querySelectorAll('.films-tile').length,
      wall: !!document.querySelector('.films-clip'),
      plateTitle: text('.films-plate:not(.films-plate--off) .films-art-title'),
    }
  })
}

const FIXED_ENTRIES = 3

run('films: group -> film -> Tamam plays that film', async ({ base }) => {
  const groups = (await api(base, '/api/groups?kind=movie')).body.groups.filter((g) => !g.hidden)
  const at = groups.findIndex((g) => g.count >= 2)
  expect(at >= 0, 'the demo has a film group with two or more films')
  const group = groups[at]
  const films = (await api(base, `/api/movies?group=${encodeURIComponent(group.id)}&offset=0&limit=2`)).body.items
  expect(films.length === 2, `the server lists two films in the group "${group.name}"`)

  const browser = await launch()
  const { page, exceptions } = await openFilms(browser, base)

  // Onto the category drum, then down (or up) to the group.
  await press(page, 'ArrowLeft')
  const target = FIXED_ENTRIES + at
  await waitFor(() => screen(page), (s) => s.categories > target, { what: 'the server groups on the drum' })
  for (let guard = 0; guard < 80; guard++) {
    const s = await screen(page)
    if (s.category === target) break
    await press(page, s.category < target ? 'ArrowDown' : 'ArrowUp', { delay: 60 })
  }
  const onGroup = await waitFor(() => screen(page), (s) => s.category === target && s.group === group.name, { what: 'the group plate on the band' })
  expect(onGroup.group === group.name, `the category plate reads "${group.name}"`)
  await waitFor(() => screen(page), (s) => s.tiles > 0 && !!s.counter, { what: 'the group\'s posters' })

  // Into the grid and one poster to the right.
  await press(page, 'ArrowRight')
  const first = await waitFor(() => screen(page), (s) => s.film !== null, { what: 'the film plate' })
  expect(first.film === films[0].id, 'the film plate opens on the group\'s first film')
  await press(page, 'ArrowRight')
  const second = await waitFor(() => screen(page), (s) => s.film === films[1].id, { what: 'the second film on the plate' })
  expect(second.counter && second.counter.indexOf('2 / ') === 0, `the counter reads "${second.counter}"`)
  const typographic = await waitFor(() => screen(page), (s) => s.plateTitle !== null, { what: 'the typographic poster on the plate' })
  expect(typographic.plateTitle === films[1].name.replace(/\s+/g, ' ').trim(), 'a poster that answers 404 shows the typographic poster with the film\'s title')

  const counts = await domCounts(page)
  expect(counts.elements < 400, `the wall keeps the page under 400 elements (${counts.elements})`)
  expect(counts.media === 1, 'one media element')

  // Tamam: the player is asked for this film, and the wall gives way to the player screen.
  await press(page, 'Enter')
  await waitFor(() => screen(page), (s) => !s.wall, { what: 'the player screen' })
  const me = await deviceId(page, 'tv')
  const device = await waitFor(
    async () => (await api(base, '/api/devices')).body.devices.find((d) => d.id === me),
    (d) => !!d && !!d.state && !!d.state.item && d.state.item.kind === 'movie',
    { what: 'this television playing a film', timeout: 15000 },
  )
  expect(device.state.item.id === String(films[1].id), `the player was asked for film ${films[1].id}`)

  // Geri: back on the wall, on the same film.
  await press(page, 'Back')
  const back = await waitFor(() => screen(page), (s) => s.film === films[1].id, { what: 'the wall on the same film after Geri' })
  expect(back.group === null || back.group === group.name, 'Geri returns to the same group')

  expect(exceptions.length === 0, `no page exceptions${exceptions.length ? `: ${exceptions.join(' | ')}` : ''}`)
  await browser.close()
})
