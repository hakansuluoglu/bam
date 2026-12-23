// Television player, films: a film starts (calmly, with "Açılıyor" while the server waits), seeks
// with Sağ, pauses and goes on with Tamam, stops with Geri keeping its position, and starts from
// that position when it is opened again.
//
//   node scripts/e2e/tv-film.mjs --url http://localhost:8890 [--film 3]
//
// Against a demo started with STRICT=1 the provider refuses a film for 3.5 s after any connection
// closed; the starting state must then stay calm (no reload) until the picture comes. A film the
// server already copied to disk opens without the provider, so --film picks another one by
// position (0 is the newest) when the first was played before.
import { api, arg, deviceId, expect, launch, openTv, press, run, videoState } from './lib.mjs'
import { pictureMoves, playerState, playOn, until } from './tv-player-lib.mjs'

function setHidden(page, hidden) {
  return page.evaluate((h) => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => h })
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (h ? 'hidden' : 'visible') })
    document.dispatchEvent(new Event('visibilitychange'))
  }, hidden)
}

run('television player: a film starts, seeks, pauses, stops and resumes where it stopped', async ({ base }) => {
  const browser = await launch()
  const tv = await openTv(browser, base, { floor: false })
  const id = await deviceId(tv.page, 'tv')
  await tv.page.waitForTimeout(1000)
  const at = Math.max(0, Number(arg('film')) || 0)
  const movie = (await api(base, `/api/movies?offset=${at}&limit=1`)).body.items[0]
  expect(!!movie, `a film to play (${movie && movie.id})`)

  // A channel first, so the film has to wait for the provider like it does at home.
  await playOn(base, id, { query: 'beinsport 1 raw' })
  expect((await pictureMoves(tv.page, { timeout: 10000 })) >= 0, 'a channel plays first')

  const asked = Date.now()
  await playOn(base, id, { movieId: movie.id })
  const starting = await until(() => playerState(tv.page), (s) => !!s && s.item === String(movie.id), { what: 'the film starting', timeout: 5000, every: 50 })
  const calm = []
  let s = starting.value
  while (s && s.state === 'starting') {
    calm.push(s.how)
    await tv.page.waitForTimeout(100)
    s = await playerState(tv.page)
  }
  const moved = await pictureMoves(tv.page, { seconds: 1, timeout: 30000 })
  expect(moved >= 0, `the film plays, about ${Date.now() - asked - 1000} ms after the request`)
  expect(calm.every((how) => how === 'Açılıyor'), `while starting the banner said only "Açılıyor" (${calm.length} samples)`)
  const opened = await playerState(tv.page)
  expect(opened.reloads === 0, `no reload while it was starting (reloads ${opened.reloads})`)

  // Seek: three short presses of Sağ, 10 s each.
  const before = (await videoState(tv.page)).currentTime
  await press(tv.page, 'ArrowRight,ArrowRight,ArrowRight', { delay: 80 })
  await until(() => videoState(tv.page), (v) => v.currentTime >= before + 28 && v.readyState >= 2 && !v.paused, { what: 'the seek', timeout: 15000 })
  const seeked = (await videoState(tv.page)).currentTime
  expect(seeked >= before + 28 && seeked <= before + 40, `Sağ three times moved from ${before.toFixed(1)} s to ${seeked.toFixed(1)} s`)

  // Pause and go on.
  await press(tv.page, 'Enter')
  await until(() => videoState(tv.page), (v) => v.paused, { what: 'the pause', timeout: 3000 })
  const paused = await playerState(tv.page)
  expect(paused.how === 'Duraklatıldı' && paused.banner, `Tamam paused it and the banner says "${paused.how}"`)
  await tv.page.waitForTimeout(5000)
  const stillPaused = await videoState(tv.page)
  expect(stillPaused.paused && (await playerState(tv.page)).reloads === 0, 'five seconds paused: still paused, no reload (the watchdog leaves a pause the viewer asked for alone)')
  await press(tv.page, 'Enter')
  expect((await pictureMoves(tv.page, { seconds: 1, timeout: 8000 })) >= 0, 'Tamam again: it goes on')

  // The same through commands, as the phone sends them.
  const control = (action, value) => api(base, '/api/control', { method: 'POST', body: value === undefined ? { action, device: id } : { action, device: id, value } })
  await control('seek', 80)
  await until(() => videoState(tv.page), (v) => Math.abs(v.currentTime - 80) < 3 && !v.paused, { what: 'the seek command', timeout: 10000 })
  expect(true, 'the seek command moved the film to 80 s')
  await control('pause')
  await until(() => videoState(tv.page), (v) => v.paused, { what: 'the pause command', timeout: 5000 })
  await control('resume')
  expect((await pictureMoves(tv.page, { seconds: 1, timeout: 8000 })) >= 0, 'pause and resume commands pause and go on')
  const tokenBefore = (await playerState(tv.page)).token
  const atReload = (await videoState(tv.page)).currentTime
  await control('reload')
  await until(() => playerState(tv.page), (x) => !!x && x.token !== tokenBefore && x.state === 'playing', { what: 'the reload command', timeout: 15000 })
  const afterReload = (await videoState(tv.page)).currentTime
  expect(afterReload >= atReload - 3, `the reload command started the film again where it was (${atReload.toFixed(1)} s -> ${afterReload.toFixed(1)} s)`)

  // Geri: the film stops, keeping its position.
  const stoppedAt = (await videoState(tv.page)).currentTime
  await press(tv.page, 'Back')
  await until(() => playerState(tv.page), (x) => !x, { what: 'the player screen closed', timeout: 5000 })
  const kept = await until(
    async () => ((await api(base, '/api/home')).body.continueWatching || []).find((c) => c.kind === 'movie' && c.id === String(movie.id)),
    (c) => !!c && Math.abs(c.position - stoppedAt) <= 3,
    { what: 'the position on the server', timeout: 5000, every: 200 },
  )
  expect(true, `the server keeps the position: ${kept.value.position} s (stopped at ${stoppedAt.toFixed(1)} s)`)

  // Opened again (as the films screen or the phone does, with the kept position).
  const again = Date.now()
  await playOn(base, id, { movieId: movie.id, position: kept.value.position })
  expect((await pictureMoves(tv.page, { seconds: 1, timeout: 30000 })) >= 0, `it plays again, about ${Date.now() - again - 1000} ms after the request`)
  const resumed = (await videoState(tv.page)).currentTime
  expect(resumed >= kept.value.position - 2 && resumed <= kept.value.position + 8, `it went on from ${kept.value.position} s (now at ${resumed.toFixed(1)} s)`)

  // Hidden (Home, another input) and shown again: the film lets go and goes on where it was.
  await tv.page.waitForTimeout(2000)
  const hiddenAt = (await videoState(tv.page)).currentTime
  await setHidden(tv.page, true)
  const reported = await until(
    async () => ((await api(base, '/api/home')).body.continueWatching || []).find((c) => c.kind === 'movie' && c.id === String(movie.id)),
    (c) => !!c && Math.abs(c.position - hiddenAt) <= 3,
    { what: 'the position reported on hiding', timeout: 5000, every: 200 },
  )
  expect(true, `hidden: the position went to the server (${reported.value.position} s, hidden at ${hiddenAt.toFixed(1)} s)`)
  const idle = await until(() => videoState(tv.page), (v) => v.networkState === 0 && v.paused, { what: 'the element emptied', timeout: 3000 })
  expect(!!idle.value, 'hidden: the element let go of the film')
  await tv.page.waitForTimeout(1500)
  await setHidden(tv.page, false)
  expect((await pictureMoves(tv.page, { seconds: 1, timeout: 30000 })) >= 0, 'shown: the film plays again by itself')
  const after = (await videoState(tv.page)).currentTime
  expect(after >= hiddenAt - 2 && after <= hiddenAt + 8, `shown: it went on from ${hiddenAt.toFixed(1)} s (now ${after.toFixed(1)} s)`)
  expect(tv.exceptions.length === 0, `no page exceptions (${tv.exceptions.join(' | ')})`)
  await browser.close()
})
