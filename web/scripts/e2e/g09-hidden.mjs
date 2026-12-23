// Gate G9: hiding the television page frees the provider connection; showing it again resumes.
//
//   node scripts/e2e/g09-hidden.mjs --url http://localhost:8880 [--warm]
//
// The channel is started the way a viewer does, with the remote on the live screen (Ulusal, first
// channel, Tamam). Hidden: the television's stream request ends at once and the server closes the
// provider connection after its linger (20 s; limit here 25 s). Shown: the same channel plays again with the same
// token. `--warm` also measures the other start, a request through POST /api/play (phone, voice),
// after which the server itself keeps the channel for its warm-up time; that is reported, not judged.
// Headless Chrome cannot hide a tab: the visibility is overridden and `visibilitychange` sent.
import { api, arg, deviceId, expect, launch, openTv, press, run } from './lib.mjs'
import { deviceOf, idleRelay, noConsoleErrors, relay, setHidden } from './gate-lib.mjs'
import { pictureMoves, playerState, playOn, until, upstreams } from './tv-player-lib.mjs'

const viewers = (status) => (status.live || []).reduce((n, s) => n + (s.state === 'closed' ? 0 : s.viewers), 0)

function live(page) {
  return page.evaluate(() => {
    const drum = document.querySelector('[data-drum="group"]')
    const plate = document.querySelector('.plate--group:not(.plate--off) .plate-title')
    return { up: !!drum, group: plate ? plate.textContent.trim() : null, playerUp: !!document.querySelector('[data-player]') }
  })
}

run('G9 hidden frees the provider connection; shown resumes', async ({ base }) => {
  await idleRelay(base)
  const browser = await launch()
  const tv = await openTv(browser, base, { floor: false })
  const id = await deviceId(tv.page, 'tv')
  await until(() => live(tv.page), (s) => s.up, { what: 'the live screen', timeout: 10000 })
  await tv.page.waitForTimeout(1200)

  // Down to the first provider group (past Favoriler and Son izlenenler), Sağ onto its first channel, Tamam.
  const groups = (await api(base, '/api/groups?kind=live')).body.groups.filter((g) => !g.hidden && !g.abroad)
  for (let guard = 0; guard < 4; guard++) {
    const s = await live(tv.page)
    if (s.group === groups[0].name) break
    await press(tv.page, 'ArrowDown', { delay: 250 })
  }
  const on = await until(() => live(tv.page), (s) => s.group === groups[0].name, { what: `${groups[0].name} on the band`, timeout: 5000 })
  expect(true, `the group plate reads "${on.value.group}"`)
  await tv.page.waitForTimeout(600)
  await press(tv.page, 'ArrowRight', { delay: 400 })
  await press(tv.page, 'Enter')
  expect((await pictureMoves(tv.page, { timeout: 10000 })) >= 0, 'Tamam on the first channel plays it')
  const first = await playerState(tv.page)
  console.log(`  ..  playing ${first.name}, token ${first.token}`)
  expect(viewers(await relay(base)) === 1 && upstreams(await relay(base)) === 1, 'the relay serves one viewer over one upstream connection')

  const hiddenAt = Date.now()
  await setHidden(tv.page, true)
  const freed = await until(() => relay(base), (st) => viewers(st) === 0, { what: 'the viewer gone', timeout: 5000, every: 100 })
  expect(freed.ms <= 2000, `hidden: the television's stream request ended ${freed.ms} ms after hiding`)
  await until(() => deviceOf(base, id), (d) => !!d && (!d.state || d.state.status === 'idle'), { what: 'an idle report', timeout: 5000 })
  expect(true, 'hidden: the television reports idle, so phones do not show it playing')
  const closed = await until(() => relay(base), (st) => upstreams(st) === 0, { what: 'the provider connection closed', timeout: 40000, every: 250 })
  const closedMs = Date.now() - hiddenAt
  // The server keeps a connection nobody watches for its linger (20 s in server/src/relay/live.ts),
  // so a television shown again within it starts at once.
  expect(upstreams(closed.value) === 0 && closedMs <= 25000, `hidden: the provider connection is free, ${closedMs} ms after hiding (server linger 20 s)`)

  await tv.page.waitForTimeout(1500)
  const shownAt = Date.now()
  await setHidden(tv.page, false)
  expect((await pictureMoves(tv.page, { seconds: 0.5, timeout: 15000 })) >= 0, `shown: it plays again, ${Date.now() - shownAt} ms after`)
  const back = await playerState(tv.page)
  expect(back.item === first.item && back.token === first.token, `shown: the same channel with the same token (${back.token})`)

  if (arg('warm') !== undefined || process.argv.indexOf('--warm') >= 0) {
    // Measured only: the same with a channel started through POST /api/play.
    await playOn(base, id, { query: 'trt 1' })
    await pictureMoves(tv.page, { timeout: 10000 })
    const at = Date.now()
    await setHidden(tv.page, true)
    await until(() => relay(base), (st) => viewers(st) === 0, { what: 'the viewer gone', timeout: 5000, every: 100 })
    const gone = await until(() => relay(base), (st) => upstreams(st) === 0, { what: 'the provider connection closed', timeout: 150000, every: 500 })
    console.log(`  ..  measured: after a start through POST /api/play the provider connection stayed ${Math.round((Date.now() - at) / 1000)} s after hiding (${JSON.stringify(gone.value.holding)} at the end)`)
    await setHidden(tv.page, false)
    await pictureMoves(tv.page, { timeout: 15000 })
  }
  noConsoleErrors()
  await browser.close()
})
