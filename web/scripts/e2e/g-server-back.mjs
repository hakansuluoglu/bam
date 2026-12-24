// Gate "server-back": the television starts a channel while it cannot reach the server (a restart of
// the server, the network gone for a while). It covers the screen with "Sunucuya ulaşılamıyor", and
// the start gives up after about 30 s without a picture. Once the server answers again:
//   1. nobody else has started anything meanwhile: the channel comes back by itself, with the same
//      play token (an automatic retry, not a new start), and the row is gone; also when its first
//      check after the return gets no answer (that one check is made to fail);
//   2. a phone started another channel meanwhile: the television leaves it alone and says where the
//      stream went ("Who gets the connection": an automatic retry never takes the connection), and
//      for 15 s the relay never holds the television's channel.
//
//   node scripts/e2e/g-server-back.mjs --url http://localhost:8880
//
// Only the television page loses the network (the browser is put offline); the server stays up, so
// the phone can play meanwhile. The page's console lines for the requests that fail while it is
// offline, and for the check this gate aborts, are left out of the check; any other console error
// still fails it. More ways back from such a start: g-cut-off.mjs.
import { api, expect, launch, openTv, press, run, waitFor } from './lib.mjs'
import { idleRelay, noConsoleErrors, openPhonePlayer, otherChannel } from './gate-lib.mjs'
import { playerState, until } from './tv-player-lib.mjs'

/** The rows on the stage: the player's own and the shell's cover. */
const rows = (page) => page.evaluate(() => Array.from(document.querySelectorAll('.tv-row')).map((r) => r.textContent.replace(/\s+/g, ' ').trim()))

/** Leaves out the requests this gate made fail: by putting the page offline, and the one check it aborts. */
function forgetOffline(opened) {
  const made = (line) => line.indexOf('ERR_INTERNET_DISCONNECTED') >= 0 || (line.indexOf('ERR_FAILED') >= 0 && line.indexOf('/api/stream/check') >= 0)
  const kept = opened.unexpected.filter((line) => !made(line))
  opened.unexpected.splice(0, opened.unexpected.length, ...kept)
}

/**
 * Waits until the server holds nothing for anyone. A film counts as in use for 3 minutes after its
 * last request (docs/api.md), and an automatic comeback stays away from it, as the server would.
 */
async function nothingHeld(base, timeout = 240000) {
  const started = Date.now()
  const probe = `gate.${Math.random().toString(36).slice(2, 12)}`
  await waitFor(() => api(base, `/api/stream/check?s=${probe}`).then((r) => r.body.holding || []), (held) => held.length === 0, { what: 'nothing held', timeout, every: 2000 })
  const waited = Date.now() - started
  if (waited > 2500) console.log(`  ..  waited ${Math.round(waited / 1000)} s until the server held nothing`)
}

/** The plate the live screen shows for its focus: "group", "channel", ... */
const plateKind = (page) => page.evaluate(() => {
  const p = document.querySelector('[data-plate][data-shown="1"]:not([data-plate="row"])')
  return p ? p.getAttribute('data-plate') : null
})

/** Opens the television, starts the channel under the live screen's focus while offline, and waits for the start to give up. */
async function startCutOff(browser, base, name) {
  const tv = await openTv(browser, base, { name })
  // Canlı opens on the group column; Tamam there moves to its channels.
  const first = await waitFor(() => plateKind(tv.page), (k) => !!k, { what: 'the live screen and its plate', timeout: 20000 })
  if (first !== 'channel') {
    await press(tv.page, 'Enter')
    await waitFor(() => plateKind(tv.page), (k) => k === 'channel', { what: 'the focus on a channel', timeout: 10000 })
  }
  await tv.context.setOffline(true)
  await press(tv.page, 'Enter')
  const covered = await waitFor(() => rows(tv.page), (r) => r.indexOf('Sunucuya ulaşılamıyor') >= 0, { what: 'the shell to say the server is out of reach', timeout: 20000, every: 250 })
  expect(true, `${name}: started cut off; the screen says "${covered[covered.length - 1]}"`)
  const failed = await until(() => playerState(tv.page), (s) => !!s && s.state === 'failed', { what: 'the start to give up', timeout: 90000, every: 500 })
  expect(failed.value.row === 'Sunucuya ulaşılamıyor', `${name}: the start gave up after ${Math.round(failed.ms / 1000)} s ("${failed.value.row}")`)
  return { tv, token: failed.value.token, item: failed.value.item }
}

run('server-back: a start cut off from the server comes back by itself, and never takes the connection back', async ({ base }) => {
  await idleRelay(base)
  await nothingHeld(base)
  const browser = await launch()

  // 1. Nobody else plays: back by itself, same token, although its first check after the return fails.
  const one = await startCutOff(browser, base, 'tv 1')
  let failedChecks = 0
  await one.tv.page.route(/\/api\/stream\/check/, (route) => {
    if (failedChecks) return route.continue()
    failedChecks += 1
    return route.abort()
  })
  await one.tv.context.setOffline(false)
  const back = await until(() => playerState(one.tv.page), (s) => !!s && s.state === 'playing', { what: 'the channel to come back', timeout: 30000, every: 250 })
  expect(failedChecks === 1, 'the first check after the return got no answer')
  expect(back.value.token === one.token && back.value.item === one.item, `online again: the channel plays ${Math.round(back.ms / 1000)} s later with the same token`)
  const left = await waitFor(() => rows(one.tv.page), (r) => r.length === 0, { what: 'no row on the stage', timeout: 10000 })
  expect(left.length === 0, 'neither the shell nor the player says the server is out of reach any more')
  await api(base, '/api/control', { method: 'POST', body: { action: 'stop', device: await one.tv.page.evaluate(() => localStorage.getItem('bam.device.tv')) } })
  forgetOffline(one.tv)
  await one.tv.context.close()
  await idleRelay(base)

  // 2. A phone plays another channel meanwhile: the television leaves it alone.
  const two = await startCutOff(browser, base, 'tv 2')
  const { group, channel } = await otherChannel(base, two.item)
  const phone = await openPhonePlayer(browser, base, `/kanallar?group=${encodeURIComponent(group.id)}`)
  const row = `.ui-row[data-key="live:${channel.id}"] .ui-row-main`
  await phone.page.waitForSelector(row, { timeout: 15000 })
  await phone.page.locator(row).first().click()
  await phone.page.waitForFunction(() => { const v = document.getElementById('video'); return v && v.readyState >= 2 && !v.paused && v.currentTime > 1 }, null, { timeout: 30000 })
  const before = (await api(base, '/api/relay/status')).body.holding
  expect(true, `meanwhile the phone plays another channel (the relay holds ${before.join(', ')})`)
  await two.tv.context.setOffline(false)
  const taken = await until(() => playerState(two.tv.page), (s) => !!s && s.state !== 'failed', { what: 'the television to leave the failed state', timeout: 30000, every: 250 })
  expect(taken.value.state === 'taken', `online again: the television shows "${taken.value.row}" (state ${taken.value.state}), it does not start again`)
  const tvKey = (holding) => holding.some((h) => h.indexOf('live:') === 0 && before.indexOf(h) < 0)
  const started = Date.now()
  let took = false
  while (Date.now() - started < 15000) {
    if (tvKey((await api(base, '/api/relay/status')).body.holding)) took = true
    await two.tv.page.waitForTimeout(500)
  }
  expect(!took, 'for 15 s the relay held nothing but the phone\'s channel')
  const still = await playerState(two.tv.page)
  expect(still.state === 'taken', `the television stays in that state (${still.state})`)
  const plays = await phone.page.evaluate(() => { const v = document.getElementById('video'); return !!v && !v.paused && v.readyState >= 2 })
  expect(plays, 'the phone still plays')

  await api(base, '/api/control', { method: 'POST', body: { action: 'stop', device: await phone.page.evaluate(() => localStorage.getItem('bam.device.phone')) } })
  forgetOffline(two.tv)
  noConsoleErrors()
  await browser.close()
})
