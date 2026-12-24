// Gate "cut-off": a start the television made while it could not reach the server may never have
// reached it, and the server cannot tell its play token from a new one (a person's decision, which
// takes the connection). Such a start comes back by itself only into a free connection:
//   1. alone, back 16 s after the press (before the start gives up): it plays with the same token and
//      never says "Bu kanal şu an açılmıyor" (the tries made while cut off say nothing about the channel);
//   2. a phone started another channel meanwhile and plays it, the television is back 9 s after the
//      press: the television says where the stream went and, for 15 s, the relay never holds its
//      channel; the phone plays on;
//   3. after the start gave up, a phone plays another channel and goes quiet (as a locked iPhone does:
//      page hidden, video paused, its stream requests held back, so nobody seems to watch it); the
//      television is back: while the phone's channel is still held the television waits instead of
//      taking it, and the phone plays on when it wakes;
//   4. the television plays a channel, its requests stop getting answers and a command starts another
//      one: the channel it let go of, still held by the server, is its own, so the new one plays at
//      the next try once the requests go through again, before the server would have let the old
//      one go (20 s after its last viewer), also when a closed screen's last report says it failed
//      on that channel; but when a phone started that very channel meanwhile and went quiet, the
//      television leaves it alone.
//
//   node scripts/e2e/g-cut-off.mjs --url http://localhost:8880
//
// In 1 to 3 only the television page loses the network (the browser is put offline); in 4 its
// requests to the server are aborted while its event stream stays up, so a command can still reach
// it. The server stays up. The outage lengths are the scenario's own times. Console lines for the
// requests this gate makes fail are left out of the check; any other console error still fails it.
import { api, expect, launch, openTv, press, run, waitFor } from './lib.mjs'
import { idleRelay, noConsoleErrors, openPhonePlayer, otherChannel, setHidden } from './gate-lib.mjs'
import { playerState, playOn, until } from './tv-player-lib.mjs'

/** The television's requests that a cut leaves unanswered (its event stream, reports and acks go through). */
const CUT = /\/(live|hls)\/|\/api\/(stream\/check|relay\/status|channels)|\/ping\.png/

const plateKind = (page) => page.evaluate(() => {
  const p = document.querySelector('[data-plate][data-shown="1"]:not([data-plate="row"])')
  return p ? p.getAttribute('data-plate') : null
})

function forgetOffline(opened) {
  const made = (line) => line.indexOf('ERR_INTERNET_DISCONNECTED') >= 0 || (line.indexOf('ERR_FAILED') >= 0 && CUT.test(line))
  const kept = opened.unexpected.filter((line) => !made(line))
  opened.unexpected.splice(0, opened.unexpected.length, ...kept)
}

/** Nothing held for anyone: a film counts as in use for 3 minutes after its last request, and a comeback stays away from it. */
async function nothingHeld(base) {
  const probe = `gate.${Math.random().toString(36).slice(2, 12)}`
  await waitFor(() => api(base, `/api/stream/check?s=${probe}`).then((r) => r.body.holding || []), (held) => held.length === 0, { what: 'nothing held', timeout: 240000, every: 2000 })
}

/** The television with a channel under the live screen's focus, then offline, then Tamam: the start never reaches the server. */
async function pressCutOff(browser, base, pages, name) {
  const tv = await openTv(browser, base, { name })
  pages.push(tv)
  const first = await waitFor(() => plateKind(tv.page), (k) => !!k, { what: 'the live screen and its plate', timeout: 20000 })
  if (first !== 'channel') {
    await press(tv.page, 'Enter')
    await waitFor(() => plateKind(tv.page), (k) => k === 'channel', { what: 'the focus on a channel', timeout: 10000 })
  }
  await tv.context.setOffline(true)
  await press(tv.page, 'Enter')
  const pressedAt = Date.now()
  const started = await until(() => playerState(tv.page), (s) => !!s && s.state === 'starting' && !!s.token, { what: 'the start', timeout: 10000, every: 100 })
  return { tv, pressedAt, token: started.value.token, item: started.value.item }
}

/** A phone plays `channel` of `group` through its own player (asked first when the television plays it) and waits for the picture. */
async function phonePlays(browser, base, group, channel) {
  const phone = await openPhonePlayer(browser, base, `/kanallar?group=${encodeURIComponent(group.id)}`)
  const row = `.ui-row[data-key="live:${channel.id}"] .ui-row-main`
  await phone.page.waitForSelector(row, { timeout: 15000 })
  await phone.page.locator(row).first().click()
  const opened = await waitFor(() => phone.page.evaluate(() => {
    const p = document.querySelector('[data-player]')
    return p ? p.getAttribute('data-player') : null
  }), (s) => s === 'hold' || s === 'playing', { timeout: 30000, every: 200, what: 'the hold screen or the phone playing' })
  if (opened === 'hold') await phone.page.getByRole('button', { name: 'Telefonda aç' }).click()
  await phone.page.waitForFunction(() => { const v = document.getElementById('video'); return v && v.readyState >= 2 && !v.paused && v.currentTime > 1 }, null, { timeout: 30000 })
  return phone
}

const phonePlaying = (phone) => phone.page.evaluate(() => { const v = document.getElementById('video'); return !!v && !v.paused && v.readyState >= 2 })

/** The phone as a locked iPhone leaves it: hidden, video paused, its stream requests held back until `wake()`. */
async function goQuiet(phone) {
  let wake = null
  const woken = new Promise((resolve) => { wake = resolve })
  await phone.page.route(/\/hls\//, async (route) => {
    await woken
    await route.continue().catch(() => {})
  })
  await setHidden(phone.page, true)
  await phone.page.evaluate(() => document.getElementById('video').pause())
  return async () => {
    wake()
    await setHidden(phone.page, false)
    await phone.page.waitForFunction(() => { const v = document.getElementById('video'); return v && !v.paused && v.readyState >= 2 }, null, { timeout: 30000 })
  }
}

/**
 * The television plays `a`; then its requests are cut and a command starts `c` (not warmed by the
 * server, so `a` stays held). `during(tv)` runs while the cut lasts. Resolves the page, the start,
 * when the command was sent and how many of the start's checks got no answer.
 */
async function cutAfter(browser, base, name, a, c, during, pages) {
  const tv = await openTv(browser, base, { name })
  pages.push(tv)
  const id = await waitFor(() => deviceIdOf(tv.page, 'tv'), (x) => !!x, { what: 'the television id' })
  await playOn(base, id, { channelId: a.id })
  await until(() => playerState(tv.page), (s) => !!s && s.state === 'playing' && s.item === a.id, { what: 'the first channel playing', timeout: 40000, every: 200 })
  let cut = true
  let unanswered = 0
  await tv.page.route(CUT, (route) => {
    if (!cut) return route.continue()
    if (route.request().url().indexOf('/api/stream/check') >= 0) unanswered += 1
    return route.abort()
  })
  const commandAt = Date.now()
  await playOn(base, id, { channelId: c.id, warm: false })
  const started = await until(() => playerState(tv.page), (s) => !!s && s.item === c.id && !!s.token, { what: 'the second start', timeout: 10000, every: 100 })
  const cutAt = Date.now()
  await during(tv)
  await tv.page.waitForTimeout(Math.max(0, cutAt + 8000 - Date.now()))
  cut = false
  return { tv, id, token: started.value.token, commandAt, unanswered }
}

/** For `ms`, whether the relay ever held a channel other than the ones in `allowed`. */
async function heldOther(base, allowed, ms) {
  const end = Date.now() + ms
  let seen = null
  while (Date.now() < end) {
    const holding = (await api(base, '/api/relay/status')).body.holding || []
    const other = holding.filter((h) => allowed.indexOf(h) < 0)[0]
    if (other && !seen) seen = other
    await new Promise((r) => setTimeout(r, 500))
  }
  return seen
}

const deviceIdOf = (page, kind) => page.evaluate((k) => localStorage.getItem(`bam.device.${k}`), kind)

/** The legs; every television page whose requests a leg cuts goes into `cutPages`. */
async function legs(base, cutPages) {
  await idleRelay(base)
  await nothingHeld(base)
  const browser = await launch()

  // 1. Alone, back before the start gives up.
  const one = await pressCutOff(browser, base, cutPages, 'tv 1')
  await one.tv.page.waitForTimeout(Math.max(0, one.pressedAt + 16000 - Date.now()))
  await one.tv.context.setOffline(false)
  const seen = []
  const back = await until(async () => {
    const s = await playerState(one.tv.page)
    if (s && seen[seen.length - 1] !== s.state) seen.push(s.state)
    return s
  }, (s) => !!s && (s.state === 'playing' || s.state === 'failed'), { what: 'the channel to come back', timeout: 30000, every: 250 })
  expect(back.value.state === 'playing' && back.value.token === one.token && back.value.item === one.item,
    `online 16 s after the press: the channel plays ${Math.round(back.ms / 1000)} s later with the same token (${seen.join(' > ')}${back.value.row ? `, "${back.value.row}"` : ''})`)
  await api(base, '/api/control', { method: 'POST', body: { action: 'stop', device: await deviceIdOf(one.tv.page, 'tv') } })
  forgetOffline(one.tv)
  await one.tv.context.close()
  await idleRelay(base)

  // 2. A phone starts another channel meanwhile; the television is back before its start gives up.
  const two = await pressCutOff(browser, base, cutPages, 'tv 2')
  const other = await otherChannel(base, two.item)
  const phone = await phonePlays(browser, base, other.group, other.channel)
  const phoneHolds = (await api(base, '/api/relay/status')).body.holding
  expect(true, `meanwhile a phone plays another channel (the relay holds ${phoneHolds.join(', ')})`)
  await two.tv.page.waitForTimeout(Math.max(0, two.pressedAt + 9000 - Date.now()))
  await two.tv.context.setOffline(false)
  const left = await until(() => playerState(two.tv.page), (s) => !!s && s.state !== 'starting', { what: 'the television to stop waiting', timeout: 30000, every: 250 })
  expect(left.value.state === 'taken', `online 9 s after the press: the television says "${left.value.row}" (state ${left.value.state}) and does not start`)
  const took = await heldOther(base, phoneHolds, 15000)
  expect(!took, `for 15 s the relay held nothing but the phone's channel${took ? ` (it held ${took})` : ''}`)
  expect(await phonePlaying(phone), 'the phone still plays')
  await api(base, '/api/control', { method: 'POST', body: { action: 'stop', device: await deviceIdOf(phone.page, 'phone') } })
  forgetOffline(two.tv)
  await phone.context.close()
  await two.tv.context.close()
  await idleRelay(base)

  // 3. After the give-up a phone plays another channel and goes quiet; then the television is back.
  const three = await pressCutOff(browser, base, cutPages, 'tv 3')
  const failed = await until(() => playerState(three.tv.page), (s) => !!s && s.state === 'failed', { what: 'the start to give up', timeout: 90000, every: 500 })
  expect(failed.value.row === 'Sunucuya ulaşılamıyor', `the start gave up after ${Math.round(failed.ms / 1000)} s ("${failed.value.row}")`)
  const another = await otherChannel(base, three.item)
  const quiet = await phonePlays(browser, base, another.group, another.channel)
  const quietHolds = (await api(base, '/api/relay/status')).body.holding
  let wake = null
  const woken = new Promise((resolve) => { wake = resolve })
  await quiet.page.route(/\/hls\//, async (route) => {
    await woken
    await route.continue().catch(() => {})
  })
  await setHidden(quiet.page, true)
  await quiet.page.evaluate(() => document.getElementById('video').pause())
  expect(true, `the phone plays another channel (${quietHolds.join(', ')}), then goes quiet: hidden, paused, its stream requests held back`)
  await three.tv.page.waitForTimeout(10000)
  await three.tv.context.setOffline(false)
  const grabbed = await heldOther(base, quietHolds, 12000)
  const tvNow = await playerState(three.tv.page)
  expect(!grabbed && tvNow.state !== 'playing' && tvNow.state !== 'starting',
    `online again: for 12 s the television left the phone's channel alone (state ${tvNow.state}${grabbed ? `; the relay held ${grabbed}` : ''})`)
  wake()
  await setHidden(quiet.page, false)
  await quiet.page.waitForFunction(() => { const v = document.getElementById('video'); return v && !v.paused && v.readyState >= 2 }, null, { timeout: 30000 })
  const tvAfter = await playerState(three.tv.page)
  expect(tvAfter.state !== 'playing', `the phone woke up and plays on; the television is ${tvAfter.state} ("${tvAfter.row}")`)
  await api(base, '/api/control', { method: 'POST', body: { action: 'stop', device: await deviceIdOf(quiet.page, 'phone') } })
  forgetOffline(three.tv)
  await quiet.context.close()
  await three.tv.context.close()
  await idleRelay(base)

  // 4. What the television let go of itself is its own, unless another screen came to it meanwhile.
  const first = (await otherChannel(base, null)).channel
  const second = (await otherChannel(base, first.id)).channel
  // A screen that failed on that very channel and was closed stays in the list with its last report:
  // it holds nothing, and the television does not wait for it.
  const gone = (await api(base, '/api/devices/register', { method: 'POST', body: { kind: 'desktop' } })).body.device
  await api(base, `/api/devices/${gone.id}/state`, { method: 'POST', body: { status: 'error', item: { kind: 'live', id: first.id, name: first.name } } })
  const four = await cutAfter(browser, base, 'tv 4', first, second, async () => {}, cutPages)
  // The server keeps a channel 20 s after its last viewer, and the television left the first one
  // when the command came: waiting for it to go would put the new channel on the relay only after
  // that. The new one comes at the next try of the back-off instead, whatever its timing.
  const leftHeld = (await api(base, '/api/relay/status')).body.holding || []
  expect(four.unanswered > 0 && leftHeld.length > 0,
    `the cut left ${four.unanswered} of the start's checks unanswered; when it ends the server still holds the channel the television left (${leftHeld.join(', ')}), and a closed screen's report says it failed on it`)
  let newHeldAt = null
  const own = await until(async () => {
    const [s, relay] = await Promise.all([playerState(four.tv.page), api(base, '/api/relay/status')])
    if (newHeldAt === null && (relay.body.holding || []).some((h) => leftHeld.indexOf(h) < 0)) newHeldAt = Date.now()
    return s
  }, (s) => !!s && s.state !== 'starting', { what: 'the second channel', timeout: 30000, every: 250 })
  expect(own.value.state === 'playing' && own.value.item === second.id && own.value.token === four.token,
    `its requests go through again: the new channel plays ${(own.ms / 1000).toFixed(1)} s later with the same token (${own.value.state})`)
  const after = newHeldAt === null ? null : newHeldAt - four.commandAt
  expect(after !== null && after < 20000,
    `the relay held it ${after === null ? 'never' : `${(after / 1000).toFixed(1)} s`} after the command, before the one left could have run out its 20 s: the television did not wait for what it let go of itself`)
  await api(base, '/api/control', { method: 'POST', body: { action: 'stop', device: four.id } })
  await api(base, `/api/devices/${gone.id}/state`, { method: 'POST', body: { status: 'idle', item: null } })
  forgetOffline(four.tv)
  await four.tv.context.close()
  await idleRelay(base)

  let onIt = null
  let wakeUp = null
  let firstHolds = []
  const five = await cutAfter(browser, base, 'tv 5', first, second, async () => {
    onIt = await phonePlays(browser, base, (await otherChannel(base, null)).group, first)
    wakeUp = await goQuiet(onIt)
    firstHolds = (await api(base, '/api/relay/status')).body.holding
  }, cutPages)
  expect(true, `a phone started the channel the television had left (${firstHolds.join(', ')}) and went quiet`)
  const pushed = await heldOther(base, firstHolds, 12000)
  const tvFive = await playerState(five.tv.page)
  expect(!pushed && tvFive.state !== 'playing', `its requests go through again: for 12 s the television left the phone's channel alone (state ${tvFive.state}${pushed ? `; the relay held ${pushed}` : ''})`)
  await wakeUp()
  const tvLater = await playerState(five.tv.page)
  expect(tvLater.state !== 'playing', `the phone woke up and plays on; the television is ${tvLater.state}`)
  await api(base, '/api/control', { method: 'POST', body: { action: 'stop', device: await deviceIdOf(onIt.page, 'phone') } })
  await api(base, '/api/control', { method: 'POST', body: { action: 'stop', device: five.id } })
  forgetOffline(five.tv)
  noConsoleErrors()
  await browser.close()
}

run('cut-off: a start that never reached the server comes back only into a free connection', async ({ base }) => {
  const cutPages = []
  try {
    await legs(base, cutPages)
  } finally {
    // A leg that fails leaves out the lines its cut made too: the console check of G10 judges the rest.
    for (const opened of cutPages) forgetOffline(opened)
  }
})
