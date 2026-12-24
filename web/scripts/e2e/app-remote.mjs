// Behaviour script: the phone is the remote. Search "trt 1" at the top of Kanallar, tap "TV'de aç" on
// the first result, and check that the server received the command for the television, that the
// television plays it, and that the strip and the Kumanda layer's plate show it. Then the television
// goes away and the same tap must say honestly that the command waits for it, in a toast and in the
// layer's band. Last, a version named in the search text ("trt 1 raw") must be asked for as exactly
// that version.
//
//   node scripts/e2e/app-remote.mjs --url http://localhost:8820
//
// /api/play warms the channel up, and the warm-up of one version replaces a still-held warm-up of
// another; the server announces that as `taken` with the same channel on both sides. The television
// player asks `mayRetry` with its own token before it stops on such an event, so a version change
// does not stop it (G4 checks that with "trt 1 raw"); this script plays only the household version.
//
// Exit code 0 when it passes, 1 when it fails.
import { api, deviceId, expect, launch, openPhone, openTv, run, waitFor } from './lib.mjs'
import { toKumanda, toSearch } from './gate-lib.mjs'

run('phone sends a search result to the television', async ({ base }) => {
  const browser = await launch()
  // The television page plays through mpegts.js in desktop Chrome (no native MPEG-TS here), which
  // never runs on Chromium 53, so it opens without the floor simulation.
  const tv = await openTv(browser, base, { floor: false })
  const tvId = await waitFor(() => deviceId(tv.page, 'tv'), (id) => !!id, { what: 'the television page to register' })
  await api(base, '/api/control', { method: 'POST', body: { action: 'stop', device: tvId } })

  const phone = await openPhone(browser, base)
  const page = phone.page
  const phoneId = await waitFor(() => deviceId(page, 'phone'), (id) => !!id, { what: 'the phone page to register' })

  // Every POST /api/play the phone makes, with its answer.
  const plays = []
  page.on('request', (request) => {
    if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/play') {
      const entry = { body: JSON.parse(request.postData() || '{}'), answer: null }
      plays.push(entry)
      request.response().then((response) => response && response.json()).then((json) => (entry.answer = json), () => {})
    }
  })

  // Search: the field is at the top of Kanallar; focusing it opens /ara, typing fills the results.
  await toSearch(page)
  await page.click('.ui-search-input')
  await page.keyboard.type('trt 1', { delay: 40 })
  // Results follow every keystroke: wait for the answer to the whole text before reading them.
  await page.waitForFunction(
    () => new URLSearchParams(location.search).get('q') === 'trt 1' && !!document.querySelector('.live-search:not([aria-busy]) .ui-row[data-key^="live:"]'),
    null,
    { timeout: 10000 },
  )
  expect(new URL(page.url()).pathname === '/ara', `the address is /ara while searching (got ${page.url()})`)
  const first = page.locator('.ui-row[data-key^="live:"]').first()
  const key = await first.getAttribute('data-key')
  const channelId = key.slice('live:'.length)
  const name = (await first.locator('.ui-row-name').textContent()).trim()
  expect(!!name, `the first result is a channel: "${name}" (${channelId})`)

  // One tap on "TV'de aç".
  await first.locator('.ui-tvbtn').click()
  const sent = await waitFor(() => plays.find((p) => p.answer), (p) => !!p, { timeout: 15000, what: 'the answer of POST /api/play' })
  expect(plays.length === 1, `exactly one POST /api/play was made (got ${plays.length})`)
  expect(sent.body.device === 'tv', `it was addressed to the television (device "${sent.body.device}")`)
  expect(sent.body.from === phoneId, `it names this phone as the sender (from "${sent.body.from}", phone "${phoneId}")`)
  expect(sent.body.channelId === channelId, `it asks for the tapped channel (${sent.body.channelId})`)
  expect(sent.body.variantId === undefined, 'the text named no version, so the household version plays (no variantId)')
  expect(sent.answer.ok && sent.answer.delivered === true, `the server says the television got it (delivered: ${sent.answer.delivered})`)
  expect(sent.answer.device && sent.answer.device.id === tvId, `the server picked the open television page (${sent.answer.device && sent.answer.device.id})`)

  // The television reports it, and the phone's row, strip and plate show it.
  const tvDevice = await waitFor(
    async () => (await api(base, '/api/devices')).body.devices.find((d) => d.id === tvId),
    (d) => !!d && !!d.state && !!d.state.item && d.state.item.id === channelId && d.state.status !== 'idle',
    { timeout: 15000, what: `the television to report ${channelId}` },
  )
  expect(true, `the television reports "${tvDevice.state.item.name}" (${tvDevice.state.status})`)
  await page.waitForSelector(`.ui-row[data-key="${key}"] .ui-ontv`, { timeout: 5000 })
  expect(true, 'the row now reads "TV\'de açık" instead of the button')
  await page.waitForSelector('.strip.strip--tv', { timeout: 10000 })
  expect(true, 'the strip above the tabs shows the television playing')
  await toKumanda(page)
  await page.waitForSelector('.ui-plate', { timeout: 10000 })
  const plateName = (await page.locator('.ui-plate-name').textContent()).trim()
  const where = (await page.locator('.ui-where').textContent()).trim()
  expect(plateName === name, `the plate shows the channel (${plateName})`)
  expect(/televizyonda/i.test(where), `the plate says where: "${where}"`)
  expect((await page.locator('.ui-keys--idle').count()) === 0 && (await page.locator('.remote .ui-key:not([disabled])').count()) >= 4, 'the layer\'s keys are active')
  await page.locator('.ui-min').click()
  await page.waitForSelector(`.ui-row[data-key="${key}"]`, { timeout: 8000 })

  // The television goes away: the same tap now waits for it, and the phone says so.
  await tv.context.close()
  await waitFor(
    async () => (await api(base, '/api/devices')).body.devices.find((d) => d.id === tvId),
    (d) => !!d && !d.online,
    { what: 'the television to go offline' },
  )
  const ready = `.ui-row[data-key="${key}"] .ui-tvbtn:not(.ui-tvbtn--opening)`
  await page.waitForSelector(ready, { timeout: 15000 })
  await page.locator(ready).click()
  const waiting = await waitFor(() => plays.filter((p) => p.answer)[1], (p) => !!p, { timeout: 15000, what: 'the answer while the television is away' })
  expect(waiting.answer.delivered === false && waiting.answer.needsLaunch === true, 'the server says the television has to be switched on (needsLaunch)')
  const toast = await waitFor(() => page.locator('.ui-toast:not(.ui-toast--out) .ui-toast-text').first().textContent().catch(() => ''), (t) => /kendiliğinden başlar/.test(t || ''), {
    timeout: 5000,
    what: 'a toast saying the command waits for the television',
  })
  expect(true, `a toast says: "${toast.trim()}"`)
  // The layer says it too, at length, while the command waits. Opened the way a person can: the
  // strip has gone with the television, so through the address the layer lives at.
  await page.evaluate(() => {
    history.pushState({}, '', '/kumanda')
    dispatchEvent(new PopStateEvent('popstate'))
  })
  const band = await waitFor(() => page.locator('.remote .ui-band-text').first().textContent().catch(() => ''), (t) => /kendiliğinden açılır/.test(t || ''), {
    timeout: 5000,
    what: 'the layer\'s band to say the command waits for the television',
  })
  expect(true, `the layer's band says: "${band.trim()}"`)
  await toSearch(page)

  // A version named in the text is sent as exactly that version: "trt 1 raw" asks for the RAW one.
  // Only the request is checked here, and it never reaches the server: its warm-up of another
  // version would hand the connection over, which the server announces as `taken`, and the
  // stand-in television player cannot tell that from losing its own stream.
  const detail = (await api(base, `/api/channels/${encodeURIComponent(channelId)}`)).body
  const raw = detail.variants.find((v) => v.tags.indexOf('raw') >= 0)
  if (raw) {
    const named = []
    await page.route('**/api/play', (route) => {
      named.push(JSON.parse(route.request().postData() || '{}'))
      return route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"test"}' })
    })
    await page.focus('.ui-search-input')
    await page.fill('.ui-search-input', '')
    await page.keyboard.type('trt 1 raw', { delay: 40 })
    await page.waitForFunction(
      (k) => new URLSearchParams(location.search).get('q') === 'trt 1 raw' && !!document.querySelector(`.live-search:not([aria-busy]) .ui-row[data-key="${k}"]`),
      key,
      { timeout: 10000 },
    )
    const rawButton = `.ui-row[data-key="${key}"] .ui-tvbtn:not(.ui-tvbtn--opening)`
    await page.waitForSelector(rawButton, { timeout: 15000 })
    await page.locator(rawButton).click()
    await waitFor(() => named[0], (b) => !!b, { timeout: 5000, what: 'the request for "trt 1 raw"' })
    expect(named[0].variantId === raw.id && named[0].device === 'tv', `"trt 1 raw" asks the television for the RAW version (variantId ${named[0].variantId}, RAW is ${raw.id})`)
    await page.unroute('**/api/play')
  }
  expect(phone.exceptions.length === 0, `no page exceptions on the phone (${phone.exceptions.join(' | ') || 'none'})`)
  expect(tv.exceptions.length === 0, `no page exceptions on the television (${tv.exceptions.join(' | ') || 'none'})`)
  await browser.close()
})
