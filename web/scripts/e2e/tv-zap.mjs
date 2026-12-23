// Television player, quick zapping: ten channel changes in a row, as fast as a thumb goes. The last
// one wins, nothing is left open on the server, and the television never mistakes its own earlier
// channels for "taken by another screen".
//
//   node scripts/e2e/tv-zap.mjs --url http://localhost:8890
//
// 1. In the quick switcher (DESIGN.md 5.4: Aşağı opens it, Aşağı turns the drum, Tamam plays):
//    Aşağı + Tamam ten times, 60 ms between keys.
// 2. Ten `prev` commands sent back to back (POST /api/control), as a phone or a voice assistant would.
// 3. Ten channel-down keys (keyCode 34) with nothing open, 60 ms apart.
// 4. Tamam held in the switcher toggles the favourite (and plays nothing); digit 1 plays favourite one.
// Each: the final channel is the tenth step, the relay holds exactly that one afterwards, never more
// than one upstream connection meanwhile, and the player is never in the taken state.
import { api, deviceId, expect, launch, openTv, press, run } from './lib.mjs'
import { pictureMoves, playerState, playOn, until, upstreams, watchRelay } from './tv-player-lib.mjs'

const STEPS = 10

/** Samples the player state until stop(); reports whether it was ever in `state`. */
function watchState(page, state) {
  let running = true
  let seen = 0
  const loop = (async () => {
    while (running) {
      const s = await playerState(page).catch(() => null)
      if (s && s.state === state) seen += 1
      await new Promise((r) => setTimeout(r, 100))
    }
  })()
  return {
    async stop() {
      running = false
      await loop
      return seen
    },
  }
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

async function settled(page, base, expectedId) {
  const s = await until(() => playerState(page), (x) => !!x && x.item === expectedId && x.state === 'playing', { what: `playing ${expectedId}`, timeout: 20000 })
  await page.waitForTimeout(3000)
  const status = (await api(base, '/api/relay/status')).body
  return { state: s.value, status, ms: s.ms }
}

run('television player: ten quick channel changes, the last one wins and nothing is left open', async ({ base }) => {
  const browser = await launch()
  const tv = await openTv(browser, base, { floor: false })
  const id = await deviceId(tv.page, 'tv')
  await tv.page.waitForTimeout(1000)
  await playOn(base, id, { query: 'beinsport 1 raw' })
  expect((await pictureMoves(tv.page, { timeout: 10000 })) >= 0, 'the first channel plays')
  await tv.page.waitForTimeout(1500)

  // --- 1. the switcher ---
  await press(tv.page, 'ArrowDown')
  const opened = await until(() => playerState(tv.page), (s) => !!s && s.switcher === 'channels' && !!s.group, { what: 'the switcher' })
  const group = opened.value.group
  const list = await groupList(base, group)
  const start = list.findIndex((c) => c.id === opened.value.item)
  expect(start >= 0, `the switcher shows the channel's list "${group}" (${list.length} channels, on air at ${start})`)
  const steps = Math.min(STEPS, list.length - 1 - start)
  expect(steps === STEPS, `the list has ${STEPS} channels after the one on air`)
  const target = list[start + steps]

  let relay = watchRelay(base, { every: 150 })
  let taken = watchState(tv.page, 'taken')
  const keys = []
  for (let i = 0; i < steps; i++) keys.push('ArrowDown', 'Enter')
  const pressedAt = Date.now()
  await press(tv.page, keys, { delay: 60 })
  console.log(`  ..  ${keys.length} keys in ${Date.now() - pressedAt} ms`)
  let end = await settled(tv.page, base, target.id)
  let r = await relay.stop()
  let t = await taken.stop()
  console.log(`  ..  switcher: playing ${end.state.item} ${end.ms} ms after the last key; relay holds ${JSON.stringify(end.status.holding)}; most upstream ${r.maxUp}`)
  expect(end.state.item === target.id, `the switcher's tenth channel plays (${target.name})`)
  expect(end.status.holding.length === 1 && end.status.holding[0] === `live:${end.state.variant}`, 'the relay holds that channel and nothing else')
  expect(upstreams(end.status) === 1, 'one upstream connection afterwards')
  expect(r.maxUp <= 1, 'never more than one upstream connection while zapping')
  expect(t === 0, 'the television was never in the taken state')
  await press(tv.page, 'Back')
  await until(() => playerState(tv.page), (s) => !!s && !s.switcher, { what: 'the switcher closed', timeout: 3000 })

  // --- 2. ten commands back to back ---
  relay = watchRelay(base, { every: 150 })
  taken = watchState(tv.page, 'taken')
  const sentAt = Date.now()
  for (let i = 0; i < steps; i++) await api(base, '/api/control', { method: 'POST', body: { action: 'prev', device: id } })
  console.log(`  ..  ${steps} prev commands sent in ${Date.now() - sentAt} ms`)
  const back = list[start]
  end = await settled(tv.page, base, back.id)
  r = await relay.stop()
  t = await taken.stop()
  console.log(`  ..  commands: playing ${end.state.item} ${end.ms} ms after the last command; relay holds ${JSON.stringify(end.status.holding)}; most upstream ${r.maxUp}`)
  expect(end.state.item === back.id, `ten prev commands come back to ${back.name}`)
  expect(end.status.holding.length === 1 && end.status.holding[0] === `live:${end.state.variant}`, 'the relay holds that channel and nothing else')
  expect(r.maxUp <= 1, 'never more than one upstream connection')
  expect(t === 0, 'the television was never in the taken state')

  // --- 3. ten channel-down keys with nothing open ---
  relay = watchRelay(base, { every: 150 })
  taken = watchState(tv.page, 'taken')
  const keyed = Date.now()
  await press(tv.page, Array(steps).fill('ChannelDown'), { delay: 60 })
  console.log(`  ..  ${steps} channel-down keys in ${Date.now() - keyed} ms`)
  end = await settled(tv.page, base, target.id)
  r = await relay.stop()
  t = await taken.stop()
  console.log(`  ..  channel keys: playing ${end.state.item} ${end.ms} ms after the last key; relay holds ${JSON.stringify(end.status.holding)}; most upstream ${r.maxUp}`)
  expect(end.state.item === target.id, `ten channel-down keys reach ${target.name}`)
  expect(end.status.holding.length === 1 && end.status.holding[0] === `live:${end.state.variant}`, 'the relay holds that channel and nothing else')
  expect(r.maxUp <= 1, 'never more than one upstream connection')
  expect(t === 0, 'the television was never in the taken state')

  // --- 4. Tamam held in the switcher toggles the favourite; digit 1 plays favourite number one ---
  const favoritesBefore = (await api(base, '/api/channels?favorites=1')).body.items.map((c) => c.id)
  await press(tv.page, 'ArrowDown')
  await until(() => playerState(tv.page), (s) => !!s && s.switcher === 'channels', { what: 'the switcher' })
  await press(tv.page, 'ArrowUp')
  const focusedId = list[start + steps - 1].id
  await press(tv.page, 'Hold:Enter:800')
  const added = await until(() => playerState(tv.page), (s) => !!s && !!s.toast && / favorilere eklendi$| favorilerden çıkarıldı$/.test(s.toast), { what: 'the favourite toast', timeout: 4000 })
  const favoritesAfter = (await api(base, '/api/channels?favorites=1')).body.items.map((c) => c.id)
  const nowFavourite = favoritesAfter.indexOf(focusedId) >= 0
  expect(nowFavourite !== (favoritesBefore.indexOf(focusedId) >= 0), `Tamam held 800 ms toggled the favourite ("${added.value.toast}")`)
  expect((await playerState(tv.page)).item === target.id, 'holding Tamam did not play the channel')
  await press(tv.page, 'Back')
  if (nowFavourite) {
    const first = favoritesAfter[0]
    await press(tv.page, '1')
    const fav = await until(() => playerState(tv.page), (s) => !!s && s.item === first && s.state === 'playing', { what: 'favourite one', timeout: 15000 })
    expect(true, `digit 1 played favourite number one (${fav.value.item}) in ${fav.ms} ms`)
  }
  // Leave the household's favourites as they were.
  await api(base, '/api/favorites', { method: 'POST', body: { kind: 'live', id: focusedId, on: !nowFavourite } })
  expect(tv.exceptions.length === 0, `no page exceptions (${tv.exceptions.join(' | ')})`)
  await browser.close()
})
