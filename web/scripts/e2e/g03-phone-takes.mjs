// Gate G3: the television plays; a phone page deliberately starts another channel for itself. The
// television shows the taken state and for 40 s never takes the connection back
// (GET /api/relay/status "holding" never names its channel again, and it makes no new attempt).
//
//   node scripts/e2e/g03-phone-takes.mjs --url http://localhost:8880
//
// The phone taps a channel in Kanallar; because the television has something on, the phone first
// asks over the page (the question of SPEC 4.8, "Telefonda aç" / "Televizyonda aç"), nothing
// starts meanwhile, and the person picks "Telefonda aç". Afterwards the
// same take-over is made while the television is back on its browse screen with the channel still
// playing under it: that screen has no player to say so, so one toast must say it.
import { deviceId, expect, launch, openTv, press, run } from './lib.mjs'
import { audited, noConsoleErrors, openPhonePlayer, otherChannel, relay } from './gate-lib.mjs'
import { pictureMoves, playerState, playOn, until, upstreams, watchRelay } from './tv-player-lib.mjs'

const WATCH_MS = 40000

/** The phone player's state from its root element. */
function phoneState(page) {
  return page.evaluate(() => {
    const e = document.querySelector('[data-player]')
    return e ? { state: e.getAttribute('data-player'), text: e.textContent.replace(/\s+/g, ' ').trim() } : null
  })
}

/** The one-connection question over the page, or null: its sentence and its choices. */
function askOf(page) {
  return page.evaluate(() => {
    const ask = document.querySelector('.ui-sheet-wrap--shown .ui-ask')
    return ask ? { text: ask.querySelector('.ui-sheet-say').textContent.replace(/\s+/g, ' ').trim(), choices: [...ask.querySelectorAll('.ui-pick-label')].map((l) => l.textContent) } : null
  })
}

async function phonePlays(page, timeout = 20000) {
  let first = null
  return until(
    () => page.evaluate(() => {
      const v = document.getElementById('video')
      return { t: v.currentTime, r: v.readyState, p: v.paused }
    }),
    (v) => {
      if (v.r < 2 || v.p) return false
      if (first === null) first = v.t
      return v.t - first >= 1
    },
    { what: 'the phone picture to move', timeout, every: 200 },
  )
}

run('G3 a phone takes the stream; the television never takes it back by itself', async ({ base }) => {
  const browser = await launch()
  const tv = await openTv(browser, base, { floor: false })
  const tvId = await deviceId(tv.page, 'tv')
  await tv.page.waitForTimeout(1000)
  const first = await playOn(base, tvId, { query: 'beinsport 1 raw' })
  expect((await pictureMoves(tv.page, { timeout: 10000 })) >= 0, `the television plays ${first.playing.name} ${first.playing.label}`)
  const before = await playerState(tv.page)
  const tvKey = `live:${before.variant}`

  const { group, channel } = await otherChannel(base, first.playing.id)
  expect(!!channel, `another channel for the phone: ${channel && channel.name} (group "${group.name}")`)
  const phone = await openPhonePlayer(browser, base, `/kanallar?group=${encodeURIComponent(group.id)}`)
  const row = `.ui-row[data-key="live:${channel.id}"] .ui-row-main`
  await phone.page.waitForSelector(row, { timeout: 15000 })
  await phone.page.locator(row).first().click()
  const asks = await until(() => askOf(phone.page), (s) => !!s, { what: 'the phone to ask first', timeout: 8000 })
  const quiet = await phone.page.evaluate(() => ({ path: location.pathname, src: document.getElementById('video').getAttribute('src') }))
  expect(/Tek bağlantımız var/.test(asks.value.text) && asks.value.choices[0] === 'Telefonda aç', `the phone asks first over the page that the television has the one connection ("${asks.value.text.slice(0, 80)}"; ${asks.value.choices.join(', ')})`)
  expect(quiet.path === '/kanallar' && !quiet.src, `meanwhile nothing starts and the page stays (${quiet.path}, ${quiet.src ? 'a stream' : 'no stream'})`)
  const tookAt = Date.now()
  await phone.page.locator('.ui-sheet-wrap--shown .ui-ask .ui-pick').first().click()
  await phonePlays(phone.page)
  expect(true, `the phone plays ${channel.name} (${Date.now() - tookAt} ms after the tap)`)

  const taken = await until(() => playerState(tv.page), (s) => !!s && s.state === 'taken', { what: 'the television taken state', timeout: 15000, every: 100 })
  expect(/( başka ekranda açıldı|^Yayın telefona alındı)$/.test(taken.value.row || ''), `the television says "${taken.value.row}" (${Date.now() - tookAt} ms after the tap)`)
  const hint = await tv.page.evaluate(() => (document.querySelector('.hint') || { textContent: '' }).textContent.replace(/\s+/g, ' ').trim())
  expect(hint.replace(/^Tamam\s*/, '') === `${first.playing.name} ile burada devam et`, `with one action, naming what it opens again: "${hint}"`)

  const watch = watchRelay(base)
  const reloadsAtTaken = taken.value.reloads
  const start = Date.now()
  let left = null
  while (Date.now() - start < WATCH_MS) {
    const s = await playerState(tv.page)
    if (!s || s.state !== 'taken') left = left || (s ? s.state : 'player closed')
    await tv.page.waitForTimeout(500)
  }
  const { samples, maxUp } = await watch.stop()
  const back = samples.filter((x) => x.holding.indexOf(tvKey) >= 0)
  const phoneHeld = samples.filter((x) => x.holding.length === 1 && x.holding[0] !== tvKey).length
  expect(samples.length > 100, `${samples.length} relay samples over ${WATCH_MS / 1000} s`)
  expect(back.length === 0, `"holding" never named the television's channel again (${tvKey}: ${back.length} samples)`)
  expect(phoneHeld >= samples.length - 2, `the phone's channel held the connection meanwhile (${phoneHeld} of ${samples.length})`)
  expect(maxUp <= 1, `never more than one upstream connection (most seen: ${maxUp})`)
  expect(!left, `the television stayed in the taken state (${left || 'all along'})`)
  const after = await playerState(tv.page)
  expect(after.reloads === reloadsAtTaken, `the television made no further attempt (reloads ${after.reloads})`)
  expect((await phoneState(phone.page)).state === 'playing', 'the phone still plays')

  // Tamam on the television takes it back (a new deliberate start), then Geri: the channel keeps
  // playing under the live screen. The phone takes it again; the browse screen says so in a toast.
  await press(tv.page, 'Enter')
  expect((await pictureMoves(tv.page, { timeout: 10000 })) >= 0, '"Burada devam et" on the television plays its channel again')
  await until(() => phoneState(phone.page), (s) => !!s && s.state === 'taken', { what: 'the phone taken', timeout: 15000 })
  await audited(phone.page, 'the phone, taken')
  await press(tv.page, 'Back')
  await until(() => playerState(tv.page), (s) => !s, { what: 'the live screen', timeout: 5000 })
  expect((await pictureMoves(tv.page, { timeout: 5000 })) >= 0, 'Geri: the live screen shows and the channel keeps playing under it')
  await phone.page.getByRole('button', { name: 'Burada devam et' }).click()
  await phonePlays(phone.page)
  const toast = await until(
    () => tv.page.evaluate(() => {
      const t = document.querySelector('[data-toast="1"]')
      return t ? t.textContent.trim() : null
    }),
    (t) => !!t,
    { what: 'a toast on the television', timeout: 8000, every: 100 },
  )
  expect(toast.value === 'Yayın telefona alındı', `the live screen says "${toast.value}"`)
  const chip = await tv.page.evaluate(() => (document.querySelector('.hdr-onair') || { textContent: '' }).textContent.replace(/\s+/g, ' ').trim())
  expect(/telefonda açık$/.test(chip), `the on-air chip says "${chip}"`)
  await tv.page.waitForTimeout(3000)
  expect(upstreams(await relay(base)) === 1, 'one upstream connection')
  noConsoleErrors()
  await browser.close()
})
