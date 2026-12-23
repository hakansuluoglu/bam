// Television search: one field on the band, results turning below it (channels, then films, then
// series). Tamam opens the keyboard on the field, letters update the results as they arrive, Tamam
// closes the keyboard onto the first result, Tamam on a channel or a film plays it on this screen,
// Geri walks back result -> field -> nav row. A query nothing matches says so.
//
//   (cd server && PORT=8850 node dev/demo.ts)
//   node scripts/e2e/tv-search.mjs --url http://localhost:8850
//
// The queries are taken from the server's own catalogue when the script runs (a word of a channel
// name, a word of a film name), so nothing of the catalogue is written here. Pictures are refused in
// the browser: the demo would otherwise fetch them from the provider's picture hosts.
// Exit code 0 pass, 1 fail.
import { SIZES, api, deviceId, domCounts, expect, installFloor, launch, press, run, waitFor } from './lib.mjs'

/** The television page at 1920 x 1080 with the Chromium 53 floor and no pictures, on the search screen. */
async function openSearch(browser, base) {
  const context = await browser.newContext({ viewport: SIZES.tv, deviceScaleFactor: 1 })
  await installFloor(context)
  await context.route('**/img?**', (route) => route.abort())
  const page = await context.newPage()
  const exceptions = []
  page.on('pageerror', (error) => exceptions.push(error.message))
  await page.goto(`${base}/tv?shell=test&screen=search`)
  await page.waitForSelector('.search-input', { state: 'attached', timeout: 30000 })
  return { page, context, exceptions }
}

/** What the search screen shows. */
function screen(page) {
  return page.evaluate(() => {
    const drum = document.querySelector('[data-drum="channel"]')
    const field = document.querySelector('[data-plate="search"]')
    const plate = document.querySelector('[data-plate="channel"]')
    const name = plate ? plate.querySelector('.plate-body:not(.plate-body--out) .plate-name') : null
    const input = document.querySelector('.search-input')
    const text = (selector) => {
      const el = document.querySelector(selector)
      return el ? el.textContent : null
    }
    return {
      open: !!drum && !!input,
      index: drum ? Number(drum.getAttribute('data-index')) : -1,
      count: drum ? Number(drum.getAttribute('data-count')) : 0,
      fieldShown: !!field && field.getAttribute('data-shown') === '1',
      plateShown: !!plate && plate.getAttribute('data-shown') === '1',
      plateName: name ? name.textContent : null,
      typing: !!input && document.activeElement === input,
      query: input ? input.value : null,
      section: text('.search-section'),
      note: text('[data-search-note]'),
      results: text('.search-count'),
    }
  })
}

/** A word of at least four letters from one of `names` for which the server finds something of `kind`. */
async function pickQuery(base, names, kind) {
  for (const name of names) {
    const word = name.split(/\s+/).find((w) => /^[a-zçğıöşü]{4,}$/i.test(w))
    if (!word) continue
    const q = word.toLocaleLowerCase('tr')
    const found = (await api(base, `/api/search?q=${encodeURIComponent(q)}&limit=12`)).body
    if (found && found[kind] && found[kind].length) return { q, found }
  }
  throw new Error(`no ${kind} word found to search for`)
}

const total = (found) => found.channels.length + found.movies.length + found.series.length

run('television search finds, plays and walks back', async ({ base }) => {
  const status = (await api(base, '/api/status')).body
  if (!status.configured) throw new Error('the server has no playlist yet: start the demo without FRESH=1')
  const channels = (await api(base, '/api/channels?limit=60')).body.items.map((c) => c.name)
  const films = (await api(base, '/api/movies?limit=60')).body.items.map((m) => m.name)
  const live = await pickQuery(base, channels, 'channels')
  const film = await pickQuery(base, films, 'movies')

  const browser = await launch()
  const tv = await openSearch(browser, base)
  const { page } = tv
  await page.waitForTimeout(800)

  // Empty: the field is the plate, the help sits under the band.
  const empty = await screen(page)
  expect(empty.fieldShown && empty.index === 0, 'the search screen opens with the plate on the field')
  expect(!!empty.note, `a sentence under the band says what to do ("${(empty.note || '').slice(0, 40)}...")`)
  const counts = await domCounts(page)
  expect(counts.elements <= 400 && counts.focusable <= 60, `within the budgets (${counts.elements} elements, ${counts.focusable} focusable)`)

  // Tamam opens the keyboard; letters update the results as they arrive.
  await press(page, 'Enter')
  const typing = await waitFor(() => screen(page), (s) => s.typing, { what: 'the field to take the keyboard' })
  expect(typing.typing, 'Tamam on the field gives the input the keyboard')
  await page.keyboard.type(live.q, { delay: 90 })
  const listed = await waitFor(() => screen(page), (s) => s.count === total(live.found) + 1, { what: `results for "${live.q}"`, timeout: 8000 })
  expect(listed.count - 1 === total(live.found), `"${live.q}" lists ${listed.count - 1} results below the field (${listed.results})`)
  expect(listed.index === 0 && listed.typing, 'the plate stays on the field while typing')

  // Tamam closes the keyboard onto the first result: a channel, named on the plate.
  await press(page, 'Enter')
  const first = await waitFor(() => screen(page), (s) => s.index === 1 && s.plateShown, { what: 'the first result on the band' })
  const channel = live.found.channels[0]
  expect(!first.typing, 'the keyboard is closed')
  expect(first.plateName === channel.name, `the first result is the channel the server ranked first (${channel.name})`)
  expect(first.section === 'Kanallar', `the band names its section (${first.section})`)

  // Tamam plays it on this screen, the version the query named.
  const me = await waitFor(() => deviceId(page, 'tv'), (id) => !!id, { what: 'the page to save its device id' })
  await press(page, 'Enter')
  const played = await waitFor(
    async () => ((await api(base, '/api/devices')).body.devices.find((d) => d.id === me) || {}).state,
    (s) => !!s && !!s.item && s.item.kind === 'live' && s.item.id === channel.id,
    { what: 'the television to report the channel', timeout: 15000 },
  )
  expect(played.item.variantId === channel.match, `Tamam plays ${channel.name} (version ${played.item.variantId}, state ${played.status})`)

  // Geri leaves the player back onto the same result, query kept.
  await page.waitForTimeout(1500)
  await press(page, 'Escape')
  const back = await waitFor(() => screen(page), (s) => s.open && s.index === 1, { what: 'search again, on the same result', timeout: 8000 })
  expect(back.query === live.q, `back from the player on the same result, "${back.query}" kept`)

  // Geri walks back: result -> field -> nav row.
  await press(page, 'Escape')
  const field = await waitFor(() => screen(page), (s) => s.index === 0 && s.fieldShown, { what: 'the field' })
  expect(field.fieldShown, 'Geri on a result goes back to the field')
  await press(page, 'Escape')
  const nav = await waitFor(() => screen(page), (s) => !s.fieldShown, { what: 'the nav row' })
  expect(!nav.fieldShown && !nav.typing, 'Geri on the field hands focus to the nav row and the plate steps aside')
  await press(page, 'ArrowDown')

  // A film: its section, its plate, and Tamam plays it.
  await press(page, 'Enter')
  await waitFor(() => screen(page), (s) => s.typing, { what: 'the keyboard again' })
  await page.keyboard.type(film.q, { delay: 90 })
  await waitFor(() => screen(page), (s) => s.count === total(film.found) + 1 && s.query === film.q, { what: `results for "${film.q}"`, timeout: 8000 })
  await press(page, 'Enter')
  const steps = film.found.channels.length
  if (steps) await press(page, Array(steps).fill('ArrowDown').join(','))
  const movie = film.found.movies[0]
  const onFilm = await waitFor(() => screen(page), (s) => s.index === steps + 1 && s.plateShown, { what: 'the first film on the band' })
  expect(onFilm.section === 'Filmler' && onFilm.plateName === movie.name, `the first film is on the band under "Filmler" (${movie.name})`)
  await press(page, 'Enter')
  const filmState = await waitFor(
    async () => ((await api(base, '/api/devices')).body.devices.find((d) => d.id === me) || {}).state,
    (s) => !!s && !!s.item && s.item.kind === 'movie',
    { what: 'the television to report the film', timeout: 15000 },
  )
  expect(filmState.item.id === String(movie.id), `Tamam plays the film (${filmState.item.id})`)
  await page.waitForTimeout(1000)
  await press(page, 'Escape')
  await waitFor(() => screen(page), (s) => s.open, { what: 'search again', timeout: 8000 })

  // Nothing found says so.
  await press(page, 'Escape')
  await waitFor(() => screen(page), (s) => s.index === 0, { what: 'the field' })
  await press(page, 'Enter')
  await waitFor(() => screen(page), (s) => s.typing, { what: 'the keyboard' })
  await page.keyboard.type('xqzw', { delay: 90 })
  const none = await waitFor(() => screen(page), (s) => !!s.note && /sonuç yok/.test(s.note), { what: 'the no-results sentence', timeout: 8000 })
  expect(none.count === 1, `"xqzw" finds nothing and says so ("${none.note.slice(0, 30)}...")`)

  expect(tv.exceptions.length === 0, `no page exceptions (${tv.exceptions.join(' | ') || 'none'})`)
  await browser.close()
})
