// Television player, hidden and shown: when the app goes to the background it lets go of the
// stream at once; when it is shown again it goes on with the same token, unless another screen
// took the connection meanwhile, which it must not take back.
//
//   node scripts/e2e/tv-hidden.mjs --url http://localhost:8890
//
// Headless Chrome cannot put a tab in the background, so `document.hidden` and
// `document.visibilityState` are overridden in the page and a `visibilitychange` event is sent:
// the same event webOS sends when the viewer presses Home or switches input.
import { api, deviceId, expect, launch, openTv, run } from './lib.mjs'
import { pictureMoves, playerState, playOn, until, upstreams } from './tv-player-lib.mjs'

function setHidden(page, hidden) {
  return page.evaluate((h) => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => h })
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (h ? 'hidden' : 'visible') })
    document.dispatchEvent(new Event('visibilitychange'))
  }, hidden)
}

const relay = async (base) => (await api(base, '/api/relay/status')).body
const viewers = (status) => (status.live || []).reduce((n, s) => n + (s.state === 'closed' ? 0 : s.viewers), 0)

run('television player: hidden lets go of the stream, shown goes on without stealing', async ({ base }) => {
  // A channel an earlier run asked for may still be held by the server (90 s after a voice request):
  // start from an idle relay, so what keeps the connection after hiding is this run's alone.
  const idleRelay = await until(() => relay(base), (st) => upstreams(st) === 0, { what: 'an idle relay before starting', timeout: 120000, every: 1000 })
  if (idleRelay.ms > 1000) console.log(`  ..  waited ${idleRelay.ms} ms for the relay to be idle`)
  const browser = await launch()
  const tv = await openTv(browser, base, { floor: false })
  const id = await deviceId(tv.page, 'tv')
  await tv.page.waitForTimeout(1000)
  // warm: false, so the server does not hold the channel for 90 s on its own (POST /api/play warms
  // by default): what keeps the provider connection open after hiding is then only the relay's linger.
  await playOn(base, id, { query: 'beinsport 1 raw', warm: false })
  expect((await pictureMoves(tv.page, { timeout: 10000 })) >= 0, 'the channel plays')
  const first = await playerState(tv.page)
  expect(viewers(await relay(base)) === 1, 'the relay serves one viewer')

  // --- hidden: the request ends at once, the upstream goes after the relay's linger ---
  const hiddenAt = Date.now()
  await setHidden(tv.page, true)
  const freed = await until(() => relay(base), (st) => viewers(st) === 0, { what: 'the viewer gone', timeout: 5000, every: 100 })
  console.log(`  ..  the television's request ended ${freed.ms} ms after it was hidden`)
  expect(freed.ms <= 2000, 'hidden: the television let go of its stream within 2 s')
  const reported = await until(
    async () => ((await api(base, '/api/devices')).body.devices || []).find((d) => d.id === id),
    (d) => !!d && (!d.playback || d.playback.status === 'idle'),
    { what: 'the television reported idle', timeout: 5000, every: 200 },
  )
  expect(!!reported.value, 'hidden: the television reports idle, so phones do not show it playing')
  const closed = await until(() => relay(base), (st) => upstreams(st) === 0, { what: 'the upstream closed', timeout: 40000, every: 250 })
  console.log(`  ..  the upstream connection closed ${Date.now() - hiddenAt} ms after hiding (the relay keeps it for its linger time)`)
  expect(upstreams(closed.value) === 0, 'hidden: the provider connection is free')

  // --- shown: same token, nobody else has it ---
  const shownAt = Date.now()
  await setHidden(tv.page, false)
  expect((await pictureMoves(tv.page, { seconds: 0.5, timeout: 15000 })) >= 0, `shown: it plays again, about ${Date.now() - shownAt - 500} ms after`)
  const back = await playerState(tv.page)
  expect(back.token === first.token && back.item === first.item, `shown: same channel, same token (${back.token})`)

  // --- hidden, another screen starts something, shown: no stealing ---
  const other = await openTv(browser, base, { floor: false })
  const otherId = await deviceId(other.page, 'tv')
  await other.page.waitForTimeout(1000)
  await setHidden(tv.page, true)
  await until(() => relay(base), (st) => viewers(st) === 0, { what: 'the viewer gone', timeout: 5000, every: 100 })
  const theirs = await playOn(base, otherId, { query: 'trt 1' })
  expect((await pictureMoves(other.page, { timeout: 10000 })) >= 0, `while the first is hidden another screen plays ${theirs.playing.name}`)
  const holdingBefore = (await relay(base)).holding.slice()
  await setHidden(tv.page, false)
  const taken = await until(() => playerState(tv.page), (s) => !!s && s.state === 'taken', { what: 'the taken state', timeout: 8000 })
  expect(true, `shown again: the first television shows "${taken.value.row}" instead of taking the stream back`)
  await tv.page.waitForTimeout(5000)
  const holdingAfter = (await relay(base)).holding
  expect(JSON.stringify(holdingAfter) === JSON.stringify(holdingBefore), `the relay still holds the other screen's channel (${holdingAfter.join(', ')})`)
  expect((await playerState(other.page)).state === 'playing', 'the other screen is still playing')
  expect(tv.exceptions.length === 0, `no page exceptions (${tv.exceptions.join(' | ')})`)
  await browser.close()
})
