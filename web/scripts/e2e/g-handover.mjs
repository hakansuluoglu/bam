// Gate "handover": the phone hands a match to the television without going dark (SPEC 3.1, 4.9).
//   1. The phone plays one live match from Bugün and leaves the player: the strip shows the match's
//      two sides, not the channel. "TV'de aç" on ANOTHER match's band, on another channel: the one
//      connection goes to the television, yet the phone's picture keeps moving (it plays out what it
//      holds) and the strip says "TV'ye geçiyor" until the television reports its picture; only then
//      does the phone stop. The toast names the new match and the channel the phone had; no "...
//      başka ekranda açıldı" is said. The strip then shows the new match on the television.
//      (The television's report of its picture is held back 2.5 s, so the wait is long enough to see.)
//   2. The television is off. "TV'de aç" on the other match while the phone plays: the sheet
//      "Televizyon kapalı görünüyor" names that match, the phone plays on and the server holds only
//      the phone's channel (the television's channel is not opened ahead). "Vazgeç" leaves it so.
//   3. From the player, "TV'ye gönder" with the television still off, then "Televizyonu bekle": the
//      toast says "maç". When the television comes on it plays the match; the phone stops and leaves
//      the player for the page it came from, where the strip shows the television.
// The player, the strip and the sheet pass the phone audit (SPEC 12).
//
//   node scripts/e2e/g-handover.mjs --url http://localhost:8880
import { api, deviceId, expect, launch, openTv, run, waitFor } from './lib.mjs'
import { audited, idleRelay, noConsoleErrors, openPhonePlayer, relay, standalone, startHere, stripLines } from './gate-lib.mjs'
import { playerState, until } from './tv-player-lib.mjs'

const band = (id) => `.today-band[data-event="${id}"]`
const nameOf = (e) => (e.sides ? `${e.sides.home} – ${e.sides.away}` : e.title)
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const stateOf = async (base, id) => {
  const d = ((await api(base, '/api/devices')).body.devices || []).find((x) => x.id === id)
  return d && d.state ? { online: d.online, status: d.state.status, item: d.state.item ? String(d.state.item.id) : null } : { online: !!d && d.online, status: 'none', item: null }
}

/** Records, every frame, what the strip says, whether the phone has its stream, where its picture is, and the toast. */
function sample(page) {
  return page.evaluate(() => {
    const seen = []
    window.__seen = seen
    const look = () => {
      const v = document.getElementById('video')
      const where = document.querySelector('.strip-where-text')
      const toast = document.querySelector('.ui-toast-text')
      seen.push({ at: Date.now(), where: where ? where.textContent : null, src: !!v.getAttribute('src'), time: v.currentTime, toast: toast ? toast.textContent : null })
      if (seen.length < 4000) requestAnimationFrame(look)
    }
    requestAnimationFrame(look)
  })
}

/** A channel whose every version answers "not found" (the demo's ids ending in 404). */
async function deadChannel(base) {
  const groups = (await api(base, '/api/groups?kind=live')).body.groups
  for (const g of groups) {
    const items = (await api(base, `/api/channels?group=${encodeURIComponent(g.id)}&limit=200`)).body.items || []
    const channel = items.find((c) => c.variants.length && c.variants.every((v) => String(v.id).endsWith('404')))
    if (channel) return { group: g.id, channel }
  }
  return null
}

/** "Telefonda aç" on a band: the player opens on the match. */
async function playFromBand(page, event) {
  const open = page.locator(`${band(event.id)} .today-acts button:not([aria-busy="true"])`, { hasText: 'Telefonda aç' })
  await open.waitFor({ timeout: 15000 })
  await open.click()
  await page.waitForSelector('.player--stack', { timeout: 15000 })
  await page.waitForFunction(() => document.getElementById('video').currentTime > 1.5, null, { timeout: 30000 })
}

run('handover: the phone hands a match to the television without going dark', async ({ base }) => {
  await idleRelay(base)
  const view = (await api(base, '/api/today')).body
  const sureOf = (e) => e.channels.find((c) => c.certainty === 'guide')
  const live = view.events.filter((e) => e.state === 'live' && e.sides && sureOf(e))
  const A = live[0]
  const B = A ? live.find((e) => e !== A && !e.channels.some((c) => c.channelId === sureOf(A).channelId)) : null
  expect(!!A && !!B, `two live matches on different channels the guide is sure of (${A && nameOf(A)}, ${B && nameOf(B)})`)
  const chA = sureOf(A)
  const chB = sureOf(B)
  const versionsOf = async (id) => (await api(base, `/api/channels/${encodeURIComponent(id)}`)).body.variants.map((v) => `live:${v.id}`)
  const versionsA = await versionsOf(chA.channelId)
  const versionsB = await versionsOf(chB.channelId)
  const browser = await launch()

  let tv = await openTv(browser, base, { floor: false, name: 'tv' })
  const tvId = await waitFor(() => deviceId(tv.page, 'tv'), (id) => !!id, { what: 'the television id' })
  // The television's report that it plays B is held back, so the hand-over lasts long enough to watch.
  let holdBack = true
  await tv.context.route(
    (url) => /^\/api\/devices\/[^/]+\/state$/.test(url.pathname),
    async (route) => {
      const body = route.request().postData() || ''
      if (holdBack && body.indexOf('"status":"playing"') >= 0 && body.indexOf(`"id":"${chB.channelId}"`) >= 0) await sleep(2500)
      await route.continue().catch(() => {})
    },
  )
  const phone = await openPhonePlayer(browser, base, '/')
  const page = phone.page
  await standalone(page)

  // --- 1. another match to the television while the phone plays ---
  await playFromBand(page, A)
  await audited(page, 'the player on a match')
  await page.locator('.ui-min').click()
  await page.waitForSelector('.strip.strip--here', { timeout: 8000 })
  const here = await stripLines(page, 'here')
  expect(!here.title && here.sides.join(' / ') === `${A.sides.home} / ${A.sides.away}`, `the strip shows the match the phone plays: ${here.sides.join(' / ') || here.title}`)
  await audited(page, 'Bugün with the strip on a match')
  await sample(page)
  await page.locator(`${band(B.id)} .today-acts .ui-tvbtn`).click()
  // While the report is held back: the television has taken the one connection for B.
  const taken = await waitFor(() => relay(base), (st) => (st.holding || []).length === 1 && versionsB.indexOf(st.holding[0]) >= 0, {
    timeout: 15000,
    every: 100,
    what: 'the television holding the connection',
  }).catch(() => null)
  const takenAt = Date.now()
  await waitFor(() => stateOf(base, tvId), (s) => s.status === 'playing' && s.item === chB.channelId, { timeout: 30000, every: 200, what: `the television reporting ${chB.name}` })
  await page.waitForSelector('.strip.strip--tv', { timeout: 15000 })
  const seen = await page.evaluate(() => window.__seen.slice())
  const handing = seen.filter((x) => x.where === "TV'ye geçiyor")
  // The phone's picture after the connection went to the television: it plays out what it holds.
  const lost = handing.filter((x) => x.at >= takenAt)
  const moved = lost.length ? lost[lost.length - 1].time - lost[0].time : 0
  const lasted = lost.length ? lost[lost.length - 1].at - lost[0].at : 0
  expect(!!taken, `the television took the one connection (the server holds ${taken ? taken.holding.join(', ') : 'something else'})`)
  expect(handing.length > 0 && handing.every((x) => x.src) && moved >= 1, `meanwhile the strip says "TV'ye geçiyor" and, the connection gone, the phone's picture keeps moving: ${moved.toFixed(1)} s in ${(lasted / 1000).toFixed(1)} s`)
  const toasts = [...new Set(seen.map((x) => x.toast).filter(Boolean))]
  const wantToast = `${nameOf(B)} televizyonda açılıyor. Görüntü gelince telefondaki ${chA.name} kapanır.`
  expect(toasts[0] === wantToast && !toasts.some((t) => / başka ekranda açıldı$/.test(t)), `the toast names the match and the phone's channel ("${toasts[0]}"), and nothing says "başka ekranda açıldı" (${toasts.length} toasts)`)
  const after = await page.evaluate(() => ({ src: document.getElementById('video').getAttribute('src'), path: location.pathname }))
  const onTv = await stripLines(page, 'tv')
  expect(after.src === null && onTv.sides.join(' / ') === `${B.sides.home} / ${B.sides.away}`, `once the television shows it the phone stops; the strip shows ${onTv.sides.join(' / ') || onTv.title} on the television`)
  await audited(page, 'Bugün with the television on a match')
  holdBack = false

  // --- 2. the television is off ---
  await api(base, '/api/control', { method: 'POST', body: { action: 'stop', device: tvId } })
  await tv.context.close()
  await waitFor(() => stateOf(base, tvId), (s) => !s.online, { timeout: 30000, every: 500, what: 'the television offline' })
  await page.waitForSelector('.strip', { state: 'detached', timeout: 15000 })
  await idleRelay(base)
  await playFromBand(page, A)
  await page.locator('.ui-min').click()
  await page.waitForSelector('.strip.strip--here', { timeout: 8000 })
  await page.locator(`${band(B.id)} .today-acts .ui-tvbtn`).click()
  await page.waitForSelector('.ui-sheet-wrap--shown .ui-sheet-acts', { timeout: 20000 })
  const sheet = await page.evaluate(() => {
    const box = document.querySelector('.ui-sheet-wrap--shown')
    return { title: (box.querySelector('.ui-sheet-title') || {}).textContent || '', what: (box.querySelector('.ui-sheet-say b') || {}).textContent || '' }
  })
  expect(sheet.title === 'Televizyon kapalı görünüyor' && sheet.what === nameOf(B), `"${sheet.title}", naming the match: "${sheet.what}"`)
  await audited(page, 'the TV-off sheet')
  const t0 = await page.evaluate(() => document.getElementById('video').currentTime)
  const held = []
  for (let i = 0; i < 8; i++) {
    held.push(((await relay(base)).holding || []).join('+'))
    await sleep(500)
  }
  const t1 = await page.evaluate(() => document.getElementById('video').currentTime)
  expect(t1 - t0 >= 3 && held.every((h) => versionsA.indexOf(h) >= 0), `the phone plays on (${(t1 - t0).toFixed(1)} s in 4 s) and the server holds only its channel (${[...new Set(held)].join(', ')})`)
  await page.locator('.ui-sheet-wrap--shown .ui-sheet-acts .ui-btn', { hasText: 'Vazgeç' }).click()
  await page.waitForFunction(() => !document.querySelector('.ui-sheet-wrap--shown'), null, { timeout: 5000 })
  const t2 = await page.evaluate(() => document.getElementById('video').currentTime)
  await sleep(1500)
  const t3 = await page.evaluate(() => document.getElementById('video').currentTime)
  expect(t3 > t2, `"Vazgeç": the phone plays on (${(t3 - t2).toFixed(1)} s)`)

  // --- 3. "Televizyonu bekle" from the player ---
  await page.locator('.strip--here .strip-body').click()
  await page.waitForSelector('.player--stack', { timeout: 8000 })
  await page.locator('.player-acts button', { hasText: "TV'ye gönder" }).click()
  await page.waitForSelector('.ui-sheet-wrap--shown .ui-sheet-acts', { timeout: 20000 })
  await page.locator('.ui-sheet-wrap--shown .ui-sheet-acts .ui-btn', { hasText: 'Televizyonu bekle' }).click()
  const wait = await waitFor(() => page.evaluate(() => (document.querySelector('.ui-toast-text') || {}).textContent || null), (t) => !!t, { timeout: 5000, what: 'the toast' })
  expect(wait === 'Televizyon açılınca maç oraya geçer.', `"Televizyonu bekle": "${wait}"`)
  tv = await openTv(browser, base, { floor: false, name: 'tv, back' })
  await until(() => playerState(tv.page), (s) => !!s && s.state === 'playing' && s.item === chA.channelId, { timeout: 40000, every: 200, what: `the television playing ${chA.name}` })
  await page.waitForFunction(() => !document.getElementById('video').getAttribute('src') && location.pathname !== '/izle', null, { timeout: 20000 })
  await page.waitForSelector('.strip.strip--tv', { timeout: 10000 })
  const back = await page.evaluate(() => location.pathname)
  expect(back === '/', `the television plays it; the phone stops and leaves the player for Bugün (${back}), where the strip shows the television`)

  await api(base, '/api/control', { method: 'POST', body: { action: 'stop', device: 'tv' } })
  await tv.context.close()

  // --- a channel that does not open: the player's failed page passes the audit too ---
  const dead = await deadChannel(base)
  if (dead) {
    await page.goto(`${base}/kanallar?group=${encodeURIComponent(dead.group)}&engine=hlsjs`, { waitUntil: 'load' })
    await standalone(page)
    await page.locator(`.ui-row[data-key="live:${dead.channel.id}"] .ui-row-main`).click()
    await startHere(page)
    await page.waitForSelector('[data-player="failed"]', { timeout: 60000 })
    await audited(page, `the player, ${dead.channel.name} failed`)
    // The server's refusals of that channel are the designed answer here, not a fault of the page.
    const refusal = (line) => [dead.channel.id].concat(dead.channel.variants.map((v) => String(v.id))).some((id) => line.indexOf(`/${encodeURIComponent(id)}/`) >= 0 || line.indexOf(`/${id}?`) >= 0 || line.indexOf(`prefer=${id}`) >= 0) && /status of (404|5\d\d)/.test(line)
    phone.unexpected.splice(0, phone.unexpected.length, ...phone.unexpected.filter((line) => !refusal(line)))
  } else expect(true, 'the demo has no channel that never opens: no failed page to audit')
  noConsoleErrors()
  await browser.close()
})
