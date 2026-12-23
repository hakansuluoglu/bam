// Gate G2: the television app is closed when the request comes. POST /api/play first, then /tv is
// opened: it plays the waiting command without a key press.
//
//   node scripts/e2e/g02-pending-play.mjs --url http://localhost:8880
//
// The television page is opened once so it has a device id, then closed (the browser profile, and
// so the saved id, stays), as a television keeps its id between launches. `launch: false`: the
// server must never try to start a real television app from a test.
import { api, deviceId, expect, launch, openTv, run, tvAddress, watchPage } from './lib.mjs'
import { deviceOf, noConsoleErrors } from './gate-lib.mjs'
import { pictureMoves, playerState, until } from './tv-player-lib.mjs'

run('G2 a request made while the app was closed plays when it opens', async ({ base }) => {
  const browser = await launch()
  const tv = await openTv(browser, base, { floor: false })
  const id = await deviceId(tv.page, 'tv')
  expect(!!id, `the television has a device id (${id})`)
  await tv.page.waitForTimeout(800)
  await tv.page.close()
  await until(() => deviceOf(base, id), (d) => !!d && !d.online, { what: 'the television to go offline', timeout: 15000 })
  expect(true, 'the television app is closed (offline on the server)')

  const res = await api(base, '/api/play', { method: 'POST', body: { query: 'trt 1', device: 'tv', launch: false } })
  expect(res.status === 200 && res.body.ok, `POST /api/play answered ${res.status}: "${res.body.say}"`)
  expect(res.body.device && res.body.device.id === id, `the household's television is this one (${res.body.device && res.body.device.id})`)
  expect(res.body.delivered === false, 'not delivered: the command waits for the app')

  const opened = Date.now()
  const page = await tv.context.newPage()
  watchPage(page, 'tv (opened again)')
  await page.goto(tvAddress(base), { waitUntil: 'load' })
  const moved = await pictureMoves(page, { seconds: 0.5, timeout: 15000 })
  expect(moved >= 0, `the picture advanced with no key pressed, ${Date.now() - opened} ms after the page opened`)
  const s = await until(() => playerState(page), (x) => !!x && x.state === 'playing', { what: 'playing', timeout: 5000 })
  expect(s.value.item === res.body.playing.id, `it plays the waiting channel (${s.value.name})`)
  noConsoleErrors()
  await browser.close()
})
