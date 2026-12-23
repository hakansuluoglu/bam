// Gate G8: a film on the television. Right after a live channel (the demo started with STRICT=1
// refuses a film for 3.5 s after any connection, as the real provider does) the film starts without
// showing an error; it plays, seeks with Sağ, is left with Geri, and opened again from Filmler,
// "Kaldığın yerden", it goes on where it was left.
//
//   node scripts/e2e/g08-film.mjs --url http://localhost:8880
//
// The film is picked at random among the mp4 films nobody has started (Chrome plays MP4; the
// television plays the catalogue's MKV files natively, which a desktop browser cannot show), so the
// server has no copy on disk yet and really has to wait for the provider. A film that search does
// not return by its own title is preferred (search lists one entry per title and the catalogue
// repeats titles across groups): "Kaldığın yerden" must find it all the same.
import { api, deviceId, expect, launch, openTv, press, run, videoState } from './lib.mjs'
import { noConsoleErrors } from './gate-lib.mjs'
import { pictureMoves, playerState, playOn, until } from './tv-player-lib.mjs'

async function hiddenFromSearch(base, movie) {
  const found = (await api(base, `/api/search?q=${encodeURIComponent(movie.name)}&limit=40`)).body
  return !(found && found.movies || []).some((m) => m.id === movie.id)
}

async function freshFilm(base) {
  const started = new Set(((await api(base, '/api/home')).body.continueWatching || []).map((c) => `${c.kind}:${c.id}`))
  const total = (await api(base, '/api/movies?offset=0&limit=1')).body.total
  let plain = null
  for (let tries = 0; tries < 20; tries++) {
    const offset = Math.floor(Math.random() * Math.max(1, total - 60))
    const items = (await api(base, `/api/movies?offset=${offset}&limit=60`)).body.items
    for (const m of items) {
      if (m.ext !== 'mp4' || m.resume !== 0 || started.has(`movie:${m.id}`)) continue
      if (await hiddenFromSearch(base, m)) return { movie: m, hidden: true }
      if (!plain) plain = m
    }
  }
  return plain ? { movie: plain, hidden: false } : null
}

function filmsScreen(page) {
  return page.evaluate(() => {
    const text = (selector) => {
      const e = document.querySelector(selector)
      return e ? e.textContent.replace(/\s+/g, ' ').trim() : null
    }
    const drum = document.querySelector('.films-cats [data-drum="category"]')
    const film = document.querySelector('.films-plate[data-plate="film"]:not(.films-plate--off)')
    return {
      open: !!drum,
      category: drum ? Number(drum.getAttribute('data-index')) : -1,
      group: text('.films-cats .plate--group:not(.plate--off) .plate-title') || text('.films-cats .drum-on'),
      film: film ? Number(film.getAttribute('data-id')) : null,
      hint: text('.films-hints') || text('.hint'),
    }
  })
}

run('G8 a film after live starts calmly, seeks, and resumes from Kaldığın yerden', async ({ base }) => {
  const picked = await freshFilm(base)
  const movie = picked && picked.movie
  expect(!!movie, `a film nobody has started (${movie && movie.id}${picked && picked.hidden ? ', one search does not return by its title' : ''})`)
  const browser = await launch()
  const tv = await openTv(browser, base, { floor: false })
  const id = await deviceId(tv.page, 'tv')
  await tv.page.waitForTimeout(1000)

  await playOn(base, id, { query: 'beinsport 1 raw' })
  expect((await pictureMoves(tv.page, { timeout: 10000 })) >= 0, 'a live channel plays first')

  // --- right after live: calm start, no error ---
  const asked = Date.now()
  await playOn(base, id, { movieId: movie.id })
  const seen = { states: new Set(), lines: new Set(), rows: new Set() }
  let moved = -1
  while (Date.now() - asked < 30000) {
    const s = await playerState(tv.page)
    if (s && s.item === String(movie.id)) {
      seen.states.add(s.state)
      if (s.how) seen.lines.add(s.how)
      if (s.row) seen.rows.add(s.row)
      const v = await videoState(tv.page)
      if (s.state === 'playing' && v.readyState >= 2 && v.currentTime > 0.8) {
        moved = Date.now() - asked
        break
      }
    }
    await tv.page.waitForTimeout(100)
  }
  console.log(`  ..  states seen ${[...seen.states].join(' > ')}; banner lines ${[...seen.lines].map((l) => `"${l}"`).join(', ')}`)
  expect(moved >= 0, `the film plays, ${moved} ms after the request`)
  expect(!seen.states.has('failed') && !seen.states.has('taken') && seen.rows.size === 0, 'no error was shown while it waited for the provider')
  const opened = await playerState(tv.page)
  expect(opened.reloads === 0, `no reload while it was starting (reloads ${opened.reloads})`)

  // --- seek ---
  const before = (await videoState(tv.page)).currentTime
  await press(tv.page, 'ArrowRight,ArrowRight,ArrowRight', { delay: 80 })
  await until(() => videoState(tv.page), (v) => v.currentTime >= before + 28 && v.readyState >= 2 && !v.paused, { what: 'the seek', timeout: 15000 })
  const seeked = (await videoState(tv.page)).currentTime
  expect(seeked >= before + 28 && seeked <= before + 40, `Sağ three times: ${before.toFixed(1)} s -> ${seeked.toFixed(1)} s`)
  await tv.page.waitForTimeout(2000)

  // --- leave ---
  const leftAt = (await videoState(tv.page)).currentTime
  await press(tv.page, 'Back')
  await until(() => playerState(tv.page), (x) => !x, { what: 'the player screen closed', timeout: 5000 })
  const kept = await until(
    async () => ((await api(base, '/api/home')).body.continueWatching || []).find((c) => c.kind === 'movie' && c.id === String(movie.id)),
    (c) => !!c && Math.abs(c.position - leftAt) <= 3,
    { what: 'the position on the server', timeout: 6000, every: 200 },
  )
  expect(true, `Geri left the film; the server keeps ${kept.value.position} s (left at ${leftAt.toFixed(1)} s)`)

  // --- reopen from Filmler, Kaldığın yerden ---
  await press(tv.page, 'Back,ArrowRight,Enter')
  await until(() => filmsScreen(tv.page), (s) => s.open, { what: 'the films screen', timeout: 10000 })
  await press(tv.page, 'ArrowLeft')
  for (let guard = 0; guard < 6; guard++) {
    const s = await filmsScreen(tv.page)
    if (s.category === 0) break
    await press(tv.page, 'ArrowUp', { delay: 150 })
  }
  const cat = await until(() => filmsScreen(tv.page), (s) => s.category === 0 && s.group === 'Kaldığın yerden', { what: 'Kaldığın yerden on the band', timeout: 5000 })
  expect(true, `the category plate reads "${cat.value.group}"`)
  await tv.page.waitForTimeout(800)
  await press(tv.page, 'ArrowRight')
  const plate = await until(() => filmsScreen(tv.page), (s) => s.film !== null, { what: 'the film plate', timeout: 8000 })
  expect(plate.value.film === movie.id, `the first film there is the one just left (${plate.value.film})`)
  const hint = await tv.page.evaluate(() => Array.prototype.map.call(document.querySelectorAll('.hint'), (h) => h.textContent.replace(/\s+/g, ' ').trim()).join(' | '))
  expect(/devam et/.test(hint), `the hint offers to go on: "${hint}"`)
  const again = Date.now()
  await press(tv.page, 'Enter')
  expect((await pictureMoves(tv.page, { seconds: 1, timeout: 30000 })) >= 0, `Tamam plays it again (${Date.now() - again} ms)`)
  const resumed = (await videoState(tv.page)).currentTime
  expect(resumed >= kept.value.position - 2 && resumed <= kept.value.position + 8, `it went on from ${kept.value.position} s (now at ${resumed.toFixed(1)} s)`)
  await press(tv.page, 'Back')
  noConsoleErrors()
  await browser.close()
})
