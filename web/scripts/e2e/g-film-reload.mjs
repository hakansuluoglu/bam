// Gate "film-reload": a film the television reloads by itself comes back where it was. Twice in one
// film something forces the watchdog's reload with the same token: the platform pauses the element
// twice (webOS does that), then the element reports an error (a Wi-Fi blip). Each time the film must
// go on within a few seconds of where it was, and the server must keep its "Kaldığın yerden" entry
// at that position (the home screen drops an entry at 30 s or less, so a reload that started the
// film again at 0:00 would erase it).
//
//   node scripts/e2e/g-film-reload.mjs --url http://localhost:8880
//
// The film is an mp4 nobody has started yet, picked at run time (Chrome plays MP4; the demo film
// lasts 120 s, so the seek goes to 40 s, above the home screen's 30). Opened with the Chromium 53
// floor simulated: the film path is the same on every set.
import { api, deviceId, expect, launch, openTv, run, videoState } from './lib.mjs'
import { noConsoleErrors } from './gate-lib.mjs'
import { pictureMoves, playerState, playOn, until } from './tv-player-lib.mjs'

async function freshFilm(base) {
  const started = new Set(((await api(base, '/api/home')).body.continueWatching || []).map((c) => `${c.kind}:${c.id}`))
  const total = (await api(base, '/api/movies?offset=0&limit=1')).body.total
  for (let tries = 0; tries < 20; tries++) {
    const offset = Math.floor(Math.random() * Math.max(1, total - 60))
    const items = (await api(base, `/api/movies?offset=${offset}&limit=60`)).body.items
    const found = items.find((m) => m.ext === 'mp4' && m.resume === 0 && !started.has(`movie:${m.id}`))
    if (found) return found
  }
  return null
}

/** The film's "Kaldığın yerden" entry on the server, or null. */
async function resumeEntry(base, id) {
  return ((await api(base, '/api/home')).body.continueWatching || []).find((c) => c.kind === 'movie' && c.id === String(id)) || null
}

run('Film reload: a film reloaded automatically comes back at the same position and keeps its resume entry', async ({ base }) => {
  const movie = await freshFilm(base)
  expect(!!movie, `a film nobody has started (${movie && movie.id})`)
  const browser = await launch()
  const tv = await openTv(browser, base)
  const id = await deviceId(tv.page, 'tv')
  await tv.page.waitForTimeout(1000)
  await playOn(base, id, { movieId: movie.id })
  expect((await pictureMoves(tv.page, { seconds: 1, timeout: 30000 })) >= 0, 'the film plays')
  await api(base, '/api/control', { method: 'POST', body: { action: 'seek', device: id, value: 40 } })
  await until(() => videoState(tv.page), (v) => Math.abs(v.currentTime - 40) < 3 && !v.paused && v.readyState >= 2, { what: 'the seek to 40 s', timeout: 15000 })
  const first = await until(() => resumeEntry(base, movie.id), (c) => !!c && c.position >= 38, { what: 'the resume entry near 40 s', timeout: 15000, every: 500 })
  expect(true, `the server keeps the film at ${first.value.position} s`)

  for (const hiccup of ['two platform pauses', 'an element error']) {
    const before = await videoState(tv.page)
    const s0 = await playerState(tv.page)
    if (hiccup === 'two platform pauses') {
      // The player resumes the first pause nobody asked for; the second one in the same film reloads.
      await tv.page.evaluate(() => document.getElementById('video').pause())
      await tv.page.waitForTimeout(3000)
      await tv.page.evaluate(() => document.getElementById('video').pause())
    } else {
      await tv.page.evaluate(() => document.getElementById('video').dispatchEvent(new Event('error')))
    }
    const reloaded = await until(() => playerState(tv.page), (s) => !!s && s.reloads > s0.reloads, { what: `a reload after ${hiccup}`, timeout: 10000 })
    expect(reloaded.value.token === s0.token, `${hiccup}: the player reloaded by itself with the same token (failure "${reloaded.value.failure}")`)
    await until(() => videoState(tv.page), (v) => v.readyState >= 2 && !v.paused && v.currentTime > 0.5, { what: 'the picture after the reload', timeout: 30000 })
    await tv.page.waitForTimeout(1500)
    const after = await videoState(tv.page)
    expect(
      after.currentTime >= before.currentTime - 2 && after.currentTime <= before.currentTime + 12,
      `${hiccup}: the film goes on at ${after.currentTime.toFixed(1)} s (it was at ${before.currentTime.toFixed(1)} s)`,
    )
    // The next regular report (every 10 s) carries the position after the reload.
    const kept = await until(() => resumeEntry(base, movie.id), (c) => !!c && c.position >= Math.floor(after.currentTime), { what: 'the resume entry after the reload', timeout: 15000, every: 500 })
    expect(true, `${hiccup}: "Kaldığın yerden" still has the film, at ${kept.value.position} s`)
  }
  const end = await playerState(tv.page)
  expect(end.state === 'playing' || end.state === 'buffering', `the player is still on the film (${end.state})`)
  noConsoleErrors()
  await browser.close()
})
