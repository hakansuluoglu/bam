// Television player, taken: another screen starts something, the television shows that the stream
// went there and never takes it back by itself.
//
//   node scripts/e2e/tv-taken.mjs --url http://localhost:8890
//
// Two television pages with their own device ids (two browser profiles). The first plays a channel;
// the second is asked to play another one. The first must show "{name} başka ekranda açıldı" with
// "Tamam burada devam et", and for 40 s the relay must never hold the first one's channel again.
// Then Tamam on the first takes it back (and the second shows the same state).
import { deviceId, expect, launch, openTv, press, run } from './lib.mjs'
import { pictureMoves, playerState, playOn, until, watchRelay } from './tv-player-lib.mjs'

const WATCH_MS = 40000

run('television player: another screen takes the stream; the television never takes it back by itself', async ({ base }) => {
  const browser = await launch()
  const one = await openTv(browser, base, { floor: false })
  const two = await openTv(browser, base, { floor: false })
  const idOne = await deviceId(one.page, 'tv')
  const idTwo = await deviceId(two.page, 'tv')
  expect(!!idOne && !!idTwo && idOne !== idTwo, `two televisions (${idOne}, ${idTwo})`)
  await one.page.waitForTimeout(1000)

  const first = await playOn(base, idOne, { query: 'beinsport 1 raw' })
  expect((await pictureMoves(one.page, { timeout: 8000 })) >= 0, `the first television plays ${first.playing.name} ${first.playing.label}`)
  const before = await playerState(one.page)
  const lostKey = `live:${before.variant}`

  const second = await playOn(base, idTwo, { query: 'trt 1' })
  const took = Date.now()
  expect((await pictureMoves(two.page, { timeout: 10000 })) >= 0, `the second television plays ${second.playing.name}`)
  const taken = await until(() => playerState(one.page), (s) => !!s && s.state === 'taken', { what: 'the taken state', timeout: 15000, every: 100 })
  console.log(`  ..  the first television showed the taken state ${Date.now() - took} ms after the second was asked`)
  expect(/ başka ekranda açıldı$/.test(taken.value.row || ''), `the row says "${taken.value.row}"`)
  const hint = await one.page.evaluate(() => (document.querySelector('.hint') || { textContent: '' }).textContent.replace(/\s+/g, ' ').trim())
  expect(hint.replace(/^Tamam\s*/, '') === `${first.playing.name} ile burada devam et`, `the hint names what Tamam opens again: "${hint}"`)
  // Chrome keeps `currentSrc` after the source is removed; an empty element has no src attribute,
  // no <source> child and networkState NETWORK_EMPTY (0).
  const video = await one.page.evaluate(() => {
    const v = document.querySelector('video')
    return { src: v.getAttribute('src'), children: v.children.length, networkState: v.networkState }
  })
  expect(video.src === null && video.children === 0 && video.networkState === 0, `the first television let go of its media element (${JSON.stringify(video)})`)

  const watch = watchRelay(base)
  const reloadsAtTaken = taken.value.reloads
  const start = Date.now()
  let leftTaken = null
  while (Date.now() - start < WATCH_MS) {
    const s = await playerState(one.page)
    if (!s || s.state !== 'taken') leftTaken = leftTaken || s
    await one.page.waitForTimeout(500)
  }
  const { samples, maxUp } = await watch.stop()
  const back = samples.filter((x) => x.holding.indexOf(lostKey) >= 0)
  expect(samples.length > 100, `${samples.length} relay samples over ${WATCH_MS / 1000} s`)
  expect(back.length === 0, `the relay never held the first television's channel again (${lostKey}: ${back.length} samples)`)
  expect(maxUp <= 1, `never more than one upstream connection (most seen: ${maxUp})`)
  expect(!leftTaken, 'the first television stayed in the taken state for the whole time')
  const after = await playerState(one.page)
  expect(after.reloads === reloadsAtTaken, `the first television made no further attempts (reloads ${after.reloads})`)
  expect((await playerState(two.page)).state === 'playing', 'the second television is still playing')

  // Tamam: "burada devam et" takes it back, deliberately, with a new token.
  await press(one.page, 'Enter')
  expect((await pictureMoves(one.page, { timeout: 10000 })) >= 0, 'Tamam on the first television plays its channel again')
  const resumed = await playerState(one.page)
  expect(resumed.token !== before.token, `with a new token (${before.token} -> ${resumed.token})`)
  await until(() => playerState(two.page), (s) => !!s && s.state === 'taken', { what: 'the second television taken', timeout: 15000 })
  expect(true, 'the second television now shows the taken state')
  await browser.close()
})
