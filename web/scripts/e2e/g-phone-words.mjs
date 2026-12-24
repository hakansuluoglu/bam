// Gate "phone-words": sentences about the phone and tablet page.
//   1. An iPad is a desktop to the server but calls itself "iPad" everywhere: with a film on the
//      television that this device cannot open (MKV), the Kumanda layer's plate (a tap on the strip)
//      says "Bu film iPad'de açılmıyor; …", a computer "bilgisayarda" and a phone "telefonda".
//   2. The setup page's last step: on a server that cannot install on the television (GET /api/tv
//      toolsAvailable false, nothing installed) the next step is the channels, not "Televizyona kur",
//      which could only say that it cannot.
//   3. A channel an iPad sends to the television: its banner says "iPad'den açıldı", not
//      "Bilgisayardan açıldı" (the iPad is a desktop record with the name it gave itself).
//
//   node scripts/e2e/g-phone-words.mjs --url http://localhost:8880
//
// In 1 the television is a record registered through the API, with its event stream held open, that
// reports the film as playing: nothing plays and no stream is touched. In 3 the television page plays
// the channel; the iPad is a record registered through the API the way an iPad's page registers.
import { api, deviceId, expect, guardPictures, launch, openPhone, openTv, run, waitFor, watchPage } from './lib.mjs'
import { idleRelay, noConsoleErrors, otherChannel, toKumanda } from './gate-lib.mjs'
import { playerState, until } from './tv-player-lib.mjs'

const IPAD = 'Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15'
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'

/** The Kumanda layer plate's note on a page of that kind. An iPad has a touch screen with several touch points. */
async function ruleOn(browser, base, { name, agent, viewport, touch }) {
  const context = await browser.newContext({ viewport, userAgent: agent, hasTouch: touch, isMobile: touch, deviceScaleFactor: 1 })
  if (touch) await context.addInitScript(() => Object.defineProperty(Navigator.prototype, 'maxTouchPoints', { configurable: true, get: () => 5 }))
  await guardPictures(context)
  const page = await context.newPage()
  watchPage(page, name)
  await page.goto(`${base}/`)
  await toKumanda(page)
  // The plate names the film's rule once the television's report has reached the page; another
  // line by then is read as it is, for the check to name it.
  await page.waitForFunction(() => {
    const r = document.querySelector('.ui-plate .ui-plate-note')
    return !!r && / açılmıyor; televizyonda izleniyor\.$/.test((r.textContent || '').trim())
  }, null, { timeout: 10000 }).catch(() => {})
  const rule = (await page.locator('.ui-plate .ui-plate-note').first().textContent()).trim()
  await context.close()
  return rule
}

run('phone-words: an iPad is called "iPad", also on the television; setup on a server that cannot install goes to the channels', async ({ base }) => {
  const browser = await launch()

  // 1. A film on the television that a browser cannot open.
  const tv = (await api(base, '/api/devices/register', { method: 'POST', body: { kind: 'tv' } })).body.device
  const abort = new AbortController()
  fetch(`${base}/api/events?device=${tv.id}`, { signal: abort.signal }).then(async (res) => { for await (const _ of res.body) { /* held open */ } }).catch(() => {})
  const film = (await api(base, '/api/movies?limit=200')).body.items.find((m) => m.ext === 'mkv')
  expect(!!film, 'the catalogue has an MKV film')
  const played = (await api(base, '/api/play', { method: 'POST', body: { movieId: film.id, device: tv.id, launch: false, warm: false } })).body
  const report = () => api(base, `/api/devices/${tv.id}/state`, { method: 'POST', body: { status: 'playing', item: played.playing, position: 60, duration: 5400 } })
  await report()
  const timer = setInterval(report, 5000)
  try {
    const ipad = await ruleOn(browser, base, { name: 'ipad', agent: IPAD, viewport: { width: 820, height: 1180 }, touch: true })
    expect(ipad === "Bu film iPad'de açılmıyor; televizyonda izleniyor.", `an iPad: "${ipad}"`)
    const desktopClass = await ruleOn(browser, base, { name: 'ipad (desktop agent)', agent: MAC, viewport: { width: 820, height: 1180 }, touch: true })
    expect(desktopClass === ipad, `an iPad that announces itself as a Mac: "${desktopClass}"`)
    const mac = await ruleOn(browser, base, { name: 'computer', agent: MAC, viewport: { width: 1000, height: 800 }, touch: false })
    expect(mac === 'Bu film bilgisayarda açılmıyor; televizyonda izleniyor.', `a computer: "${mac}"`)
    const iphone = await ruleOn(browser, base, { name: 'iphone', agent: IPHONE, viewport: { width: 393, height: 852 }, touch: true })
    expect(iphone === 'Bu film telefonda açılmıyor; televizyonda izleniyor.', `a phone: "${iphone}"`)
  } finally {
    clearInterval(timer)
    await api(base, `/api/devices/${tv.id}/state`, { method: 'POST', body: { status: 'idle', item: null } })
    abort.abort()
  }

  // 2. The setup page once the list is in.
  const info = (await api(base, '/api/tv')).body
  const cannot = !info.toolsAvailable && !info.installed
  const phone = await openPhone(browser, base, { path: '/kurulum', name: 'phone /kurulum' })
  await phone.page.waitForFunction(() => /^Hazır/.test((document.querySelector('.setup-title') || {}).textContent || ''), null, { timeout: 20000 })
  await phone.page.waitForSelector('.setup-plate button', { timeout: 10000 })
  const next = (await phone.page.locator('.setup-plate button').first().textContent()).trim()
  const text = await phone.page.evaluate(() => document.querySelector('#app').innerText.replace(/\s+/g, ' '))
  if (cannot) {
    expect(next === 'Kanallara git', `this server cannot install (toolsAvailable false): the next step is "${next}"`)
    expect(text.indexOf('Kanallar telefonda ve bilgisayarda hazır.') >= 0 && text.indexOf('Televizyona kur') < 0, 'it says the channels are ready on phones and computers, and offers no install')
  } else {
    expect(next === 'Televizyona kur' || next === 'Kanallara git', `this server can install: the next step is "${next}"`)
  }
  await phone.context.close()

  // 3. An iPad sends a channel to the television.
  await idleRelay(base)
  const screen = await openTv(browser, base, { name: 'tv' })
  const screenId = await waitFor(() => deviceId(screen.page, 'tv'), (id) => !!id, { what: 'the television id' })
  const ipadRecord = (await api(base, '/api/devices/register', { method: 'POST', body: { kind: 'desktop', name: 'iPad' } })).body.device
  const held = new AbortController()
  fetch(`${base}/api/events?device=${ipadRecord.id}`, { signal: held.signal }).then(async (res) => { for await (const _ of res.body) { /* held open */ } }).catch(() => {})
  try {
    await waitFor(async () => ((await api(base, '/api/devices')).body.devices || []).some((d) => d.id === ipadRecord.id && d.online), (on) => on, { what: 'the iPad connected' })
    const { channel } = await otherChannel(base, null)
    await api(base, '/api/play', { method: 'POST', body: { channelId: channel.id, device: screenId, from: ipadRecord.id, launch: false } })
    const shown = await until(() => playerState(screen.page), (x) => !!x && x.state === 'playing' && !!x.how && x.how !== 'Açılıyor', { timeout: 30000, every: 200, what: 'the banner once the picture is there' })
    expect(/^iPad'den açıldı, /.test(shown.value.how), `the television's banner: "${shown.value.how}"`)
  } finally {
    await api(base, '/api/control', { method: 'POST', body: { action: 'stop', device: screenId } })
    held.abort()
  }
  noConsoleErrors()
  await browser.close()
})
