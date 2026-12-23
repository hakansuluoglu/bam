// Gate G5: ten quick Up/Down channel changes on the television: the last channel plays, and there
// is never more than one upstream connection.
//
//   node scripts/e2e/g05-zapping.mjs --url http://localhost:8880
//
// DESIGN.md 5.4 has no direct Up/Down zap in the player: Aşağı (or Yukarı) opens the quick switcher,
// Aşağı turns its drum, Tamam plays. So one step is Aşağı + Tamam, ten times, 60 ms between keys,
// as fast as a thumb goes. Then the optional accelerator: ten channel-down keys (keyCode 34) with
// nothing open. Each run: the tenth channel plays, the relay holds exactly that one afterwards, never
// more than one upstream connection meanwhile, and the television never thinks it was taken.
import { api, deviceId, expect, launch, openTv, press, run } from './lib.mjs'
import { noConsoleErrors } from './gate-lib.mjs'
import { pictureMoves, playerState, playOn, until, upstreams, watchRelay } from './tv-player-lib.mjs'

const STEPS = 10

function watchTaken(page) {
  let running = true
  let seen = 0
  const loop = (async () => {
    while (running) {
      const s = await playerState(page).catch(() => null)
      if (s && s.state === 'taken') seen += 1
      await new Promise((r) => setTimeout(r, 100))
    }
  })()
  return { async stop() { running = false; await loop; return seen } }
}

async function groupList(base, group) {
  const out = []
  let total = Infinity
  while (out.length < total) {
    const page = (await api(base, `/api/channels?group=${encodeURIComponent(group)}&offset=${out.length}&limit=100`)).body
    total = page.total
    if (!page.items.length) break
    out.push(...page.items)
  }
  return out
}

async function zap(name, tv, base, keys, target) {
  const relay = watchRelay(base, { every: 150 })
  const taken = watchTaken(tv.page)
  const at = Date.now()
  await press(tv.page, keys, { delay: 60 })
  const pressedMs = Date.now() - at
  const end = await until(() => playerState(tv.page), (x) => !!x && x.item === target.id && x.state === 'playing', { what: `playing ${target.name}`, timeout: 20000 })
  const moved = await pictureMoves(tv.page, { seconds: 0.5, timeout: 8000 })
  await tv.page.waitForTimeout(3000)
  const status = (await api(base, '/api/relay/status')).body
  const { maxUp } = await relay.stop()
  const sawTaken = await taken.stop()
  console.log(`  ..  ${name}: ${keys.length} keys in ${pressedMs} ms; the last channel played ${end.ms} ms after the last key; relay holds ${JSON.stringify(status.holding)}; most upstream ${maxUp}`)
  expect(end.value.item === target.id && moved >= 0, `${name}: the tenth channel plays (${target.name}) and its picture moves`)
  expect(status.holding.length === 1 && status.holding[0] === `live:${end.value.variant}`, `${name}: the relay holds that channel and nothing else`)
  expect(upstreams(status) === 1, `${name}: one upstream connection afterwards`)
  expect(maxUp <= 1, `${name}: never more than one upstream connection while zapping`)
  expect(sawTaken === 0, `${name}: the television never showed the taken state`)
}

run('G5 ten quick channel changes: the last one plays, one upstream connection', async ({ base }) => {
  const browser = await launch()
  const tv = await openTv(browser, base, { floor: false })
  const id = await deviceId(tv.page, 'tv')
  await tv.page.waitForTimeout(1000)
  await playOn(base, id, { query: 'beinsport 1 raw' })
  expect((await pictureMoves(tv.page, { timeout: 10000 })) >= 0, 'the first channel plays')
  await tv.page.waitForTimeout(1500)

  await press(tv.page, 'ArrowDown')
  const opened = await until(() => playerState(tv.page), (s) => !!s && s.switcher === 'channels' && !!s.group, { what: 'the switcher' })
  const list = await groupList(base, opened.value.group)
  const start = list.findIndex((c) => c.id === opened.value.item)
  expect(start >= 0 && list.length - 1 - start >= STEPS, `the switcher shows "${opened.value.group}" (${list.length} channels, on air at ${start + 1})`)
  const keys = []
  for (let i = 0; i < STEPS; i++) keys.push('ArrowDown', 'Enter')
  await zap('Aşağı + Tamam', tv, base, keys, list[start + STEPS])
  await press(tv.page, 'Back')
  await until(() => playerState(tv.page), (s) => !!s && !s.switcher, { what: 'the switcher closed', timeout: 3000 })

  // Back up with Yukarı + Tamam, then the channel-down accelerator from there.
  const upKeys = []
  for (let i = 0; i < STEPS; i++) upKeys.push('ArrowUp', 'Enter')
  await press(tv.page, 'ArrowUp')
  await until(() => playerState(tv.page), (s) => !!s && s.switcher === 'channels', { what: 'the switcher' })
  await zap('Yukarı + Tamam', tv, base, upKeys, list[start])
  await press(tv.page, 'Back')
  await until(() => playerState(tv.page), (s) => !!s && !s.switcher, { what: 'the switcher closed', timeout: 3000 })
  await zap('channel-down key', tv, base, Array(STEPS).fill('ChannelDown'), list[start + STEPS])
  noConsoleErrors()
  await browser.close()
})
