// Television player, bad weather: the feed freezes and the provider connection is cut; the
// television comes back by itself, with the same token, and the server never opens a second
// upstream connection.
//
//   node scripts/e2e/tv-recover.mjs --url http://localhost:8890
//
// Phase 1: the feed freezes for 6 s, then the provider connection is cut (the task's case).
// Phase 2: the feed freezes for 20 s, longer than the buffer, so the watchdog has to reload.
// Each phase: the picture runs steadily (5 s without a break) again within a minute, the token is
// the one of the first start, the relay never shows more than one upstream connection. Uses the
// demo's knobs on port + 1.
import { deviceId, expect, launch, openTv, run, videoState } from './lib.mjs'
import { knob, pictureMoves, playerState, playOn, watchRelay } from './tv-player-lib.mjs'

/** Watches the picture: the longest time currentTime did not move, and when it last moved. */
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
  return {
    async stop() {
      running = false
      await loop
      return { longestFrozenMs: longest }
    },
  }
}

/**
 * Resolves the ms until the picture has advanced without a break for `seconds` (every 200 ms sample
 * later than the one before), or -1 after `timeout`.
 */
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

async function phase(name, page, base, token, steps) {
  const relay = watchRelay(base)
  const picture = watchPicture(page)
  const reloadsBefore = (await playerState(page)).reloads
  const began = Date.now()
  await steps()
  // Recovered: five seconds of picture without a break, within a minute of the knob.
  const steady = await steadyPicture(page, { seconds: 5, timeout: 60000 })
  const recoveredAt = steady < 0 ? -1 : Date.now() - began - 5000
  const { maxUp, samples } = await relay.stop()
  const { longestFrozenMs } = await picture.stop()
  const after = await playerState(page)
  console.log(`  ..  ${name}: longest frozen picture ${longestFrozenMs} ms, steady again from ${recoveredAt} ms after the first knob, reloads ${after.reloads - reloadsBefore}, last failure "${after.failure}", most upstream connections ${maxUp} (${samples.length} samples)`)
  expect(steady >= 0, `${name}: the picture runs steadily again by itself`)
  expect(after.state === 'playing', `${name}: the player says playing`)
  expect(after.token === token, `${name}: same token (${after.token})`)
  expect(maxUp <= 1, `${name}: never more than one upstream connection`)
  return { longestFrozenMs, reloads: after.reloads - reloadsBefore }
}

run('television player: freeze and cut, back by itself with the same token', async ({ base }) => {
  const browser = await launch()
  const tv = await openTv(browser, base, { floor: false })
  const id = await deviceId(tv.page, 'tv')
  await tv.page.waitForTimeout(1000)
  await playOn(base, id, { query: 'beinsport 1 raw' })
  expect((await pictureMoves(tv.page, { seconds: 1, timeout: 10000 })) >= 0, 'the channel plays')
  // Let the buffers fill as they would after a while of watching.
  await tv.page.waitForTimeout(5000)
  const start = await playerState(tv.page)
  console.log(`  ..  engine ${start.engine}, token ${start.token}`)

  await phase('freeze 6 s, then cut', tv.page, base, start.token, async () => {
    await knob(base, 'stall?ms=6000')
    await tv.page.waitForTimeout(6000)
    await knob(base, 'drop')
  })
  const long = await phase('freeze 20 s', tv.page, base, start.token, async () => {
    await knob(base, 'stall?ms=20000')
    await tv.page.waitForTimeout(20000)
  })
  expect(long.longestFrozenMs > 5000, `the 20 s freeze did reach the picture (${long.longestFrozenMs} ms), so the watchdog was exercised`)
  expect(tv.exceptions.length === 0, `no page exceptions (${tv.exceptions.join(' | ')})`)
  await browser.close()
})
