// Gate G6: the provider feed freezes for 6 s, then the provider connection is cut. Playback
// recovers with no key pressed, with the same token, and the server never holds two upstream
// connections.
//
//   node scripts/e2e/g06-recover.mjs --url http://localhost:8880
//
// Uses the demo's knobs on port + 1 (stall, drop). Recovered means: five seconds of picture without
// a break (every 200 ms sample later than the one before), within a minute of the first knob.
import { deviceId, expect, launch, openTv, run, videoState } from './lib.mjs'
import { noConsoleErrors } from './gate-lib.mjs'
import { knob, pictureMoves, playerState, playOn, watchRelay } from './tv-player-lib.mjs'

async function steadyPicture(page, { seconds = 5, timeout = 60000 } = {}) {
  const started = Date.now()
  let runSince = 0
  let last = -1
  while (Date.now() - started < timeout) {
    const v = await videoState(page).catch(() => null)
    const now = Date.now()
    if (v && v.readyState >= 2 && !v.paused && v.currentTime > last && last >= 0) {
      if (!runSince) runSince = now
      if (now - runSince >= seconds * 1000) return now - started
    } else {
      runSince = 0
    }
    last = v ? v.currentTime : -1
    await new Promise((r) => setTimeout(r, 200))
  }
  return -1
}

/** The longest time the picture stood still while `steps` and the recovery ran. */
function watchPicture(page) {
  let running = true
  let lastTime = -1
  let lastMove = Date.now()
  let longest = 0
  const loop = (async () => {
    while (running) {
      const v = await videoState(page).catch(() => null)
      const now = Date.now()
      if (v && v.currentTime !== lastTime && v.readyState >= 2 && !v.paused) {
        lastTime = v.currentTime
        lastMove = now
      }
      if (now - lastMove > longest) longest = now - lastMove
      await new Promise((r) => setTimeout(r, 200))
    }
  })()
  return { async stop() { running = false; await loop; return longest } }
}

run('G6 frozen feed then a cut: back by itself, same token, one upstream connection', async ({ base }) => {
  const browser = await launch()
  const tv = await openTv(browser, base, { floor: false })
  const id = await deviceId(tv.page, 'tv')
  await tv.page.waitForTimeout(1000)
  await playOn(base, id, { query: 'beinsport 1 raw' })
  expect((await pictureMoves(tv.page, { seconds: 1, timeout: 10000 })) >= 0, 'the channel plays')
  await tv.page.waitForTimeout(5000)
  const start = await playerState(tv.page)
  console.log(`  ..  engine ${start.engine}, token ${start.token}`)

  const relay = watchRelay(base)
  const picture = watchPicture(tv.page)
  const began = Date.now()
  await knob(base, 'stall?ms=6000')
  await tv.page.waitForTimeout(6000)
  await knob(base, 'drop')
  const steady = await steadyPicture(tv.page)
  const { maxUp, samples } = await relay.stop()
  const frozen = await picture.stop()
  const after = await playerState(tv.page)
  console.log(`  ..  longest still picture ${frozen} ms; steady again ${steady < 0 ? 'never' : `${Date.now() - began - 5000} ms after the freeze began`}; reloads ${after.reloads - start.reloads}; ${samples.length} relay samples`)
  expect(steady >= 0, 'the picture runs steadily again with no key pressed')
  expect(after.state === 'playing', `the player says playing (${after.state})`)
  expect(after.token === start.token, `the same token (${after.token})`)
  expect(maxUp <= 1, `never more than one upstream connection (most seen: ${maxUp})`)
  noConsoleErrors()
  await browser.close()
})
