// Gate G1: the television page is open; POST /api/play {"query":"beinsport 1 raw"}, exactly as the
// voice assistant sends it (no device, so the household's television; no launch flag). Within 5 s
// the page's video.currentTime advances and the banner shows the channel and "RAW".
//
//   node scripts/e2e/g01-voice-play.mjs --url http://localhost:8880
//
// Chrome has no MPEG-TS player of its own, so the television page plays through its mpegts.js
// fallback here and opens without the Chromium 53 simulation (mpegts.js never runs on Chromium 53).
import { api, deviceId, expect, launch, openTv, run } from './lib.mjs'
import { noConsoleErrors } from './gate-lib.mjs'
import { pictureMoves, playerState, until } from './tv-player-lib.mjs'

run('G1 voice request plays on the open television within 5 s', async ({ base }) => {
  const browser = await launch()
  const tv = await openTv(browser, base, { floor: false })
  const id = await deviceId(tv.page, 'tv')
  expect(!!id, `the television page registered (${id})`)
  await tv.page.waitForTimeout(1000)

  const asked = Date.now()
  const res = await api(base, '/api/play', { method: 'POST', body: { query: 'beinsport 1 raw' } })
  expect(res.status === 200 && res.body.ok, `POST /api/play answered ${res.status} in ${Date.now() - asked} ms`)
  expect(res.body.device && res.body.device.id === id, `"tv" resolved to the open television page (${res.body.device && res.body.device.id})`)
  expect(res.body.delivered === true, 'the command was delivered')

  const moved = await pictureMoves(tv.page, { seconds: 0.5, timeout: 8000 })
  const advancedAt = Date.now() - asked
  expect(moved >= 0 && advancedAt <= 5000, `video.currentTime advanced 0.5 s, ${advancedAt} ms after the request (limit 5000)`)

  const shown = await until(() => playerState(tv.page), (s) => !!s && s.state === 'playing' && s.banner && !!s.name, { what: 'the banner', timeout: 3000 })
  const name = shown.value.name || ''
  expect(name.indexOf(res.body.playing.name) === 0, `the banner names the channel: "${name}"`)
  expect(/\bRAW\b/.test(name), 'the banner shows the version "RAW"')
  console.log(`  ..  engine ${shown.value.engine}; provenance line "${shown.value.how}"`)
  noConsoleErrors()
  await browser.close()
})
