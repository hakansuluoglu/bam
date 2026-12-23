// Gate G7: the first run. With no playlist link the television shows the setup screen (the address
// on the band, a QR code to the phone's setup page); the phone's setup page takes the demo link; the
// television leaves setup by itself and lands on the live screen with the real groups.
//
//   (demo server started with FRESH=1)  node scripts/e2e/g07-setup.mjs --url http://localhost:8880
//
// The phone page is opened on the address the script was given, never on the address the QR code
// carries: that one is the server's home-network address. The default link is the demo's stand-in
// provider two ports above the server. One run configures the server; it needs FRESH=1 again after.
import { api, arg, domCounts, expect, launch, openPhone, openTv, run, waitFor } from './lib.mjs'
import { noConsoleErrors } from './gate-lib.mjs'

/** What the television shows: the setup state and its parts, or the live screen's group drum. */
function screen(page) {
  return page.evaluate(() => {
    const setup = document.querySelector('[data-setup]')
    const qr = document.querySelector('[data-plate="qr"]')
    const address = document.querySelector('.setup-address')
    const groups = document.querySelector('[data-drum="group"]')
    return {
      setup: setup ? setup.getAttribute('data-setup') : null,
      address: address ? address.textContent : null,
      qrLink: qr ? qr.getAttribute('data-link') : null,
      qrPaths: qr ? qr.querySelectorAll('svg path').length : 0,
      groups: groups ? groups.innerText : null,
      groupCount: groups ? Number(groups.getAttribute('data-count')) : 0,
      text: document.body.innerText,
    }
  })
}

run('G7 first run: the television leaves setup by itself once the phone has set the link', async ({ base }) => {
  const port = Number(new URL(base).port || 80)
  const link = arg('link') ?? `http://127.0.0.1:${port + 2}/get.php?username=demo&password=demo&type=m3u_plus&output=ts`
  const before = (await api(base, '/api/status')).body
  if (!before || before.configured !== false) throw new Error('the server already has a playlist link: start the demo server with FRESH=1')

  const browser = await launch()
  const tv = await openTv(browser, base, { name: 'tv (setup)' })
  const first = await waitFor(() => screen(tv.page), (s) => s.setup === 'waiting', { what: 'the setup screen', timeout: 15000 })
  const home = before.addresses && before.addresses[0] ? new URL(before.addresses[0]).host : new URL(base).host
  expect(first.address === home, `the band shows the server's home address "${first.address}"`)
  expect(!!first.qrLink && first.qrLink.endsWith('/kurulum') && first.qrLink.indexOf(home) >= 0, `the QR plate carries the phone setup page (${first.qrLink})`)
  expect(first.qrPaths === 1, 'the QR code is one SVG path')
  const counts = await domCounts(tv.page)
  expect(counts.elements <= 400 && counts.focusable <= 60, `setup is within the budgets (${counts.elements} elements, ${counts.focusable} focusable)`)

  // The phone, on the setup page the QR code leads to (here on this machine's address).
  const phone = await openPhone(browser, base, { path: '/kurulum', name: 'phone /kurulum' })
  await phone.page.waitForSelector('.setup-input')
  await phone.page.evaluate((text) => {
    const field = document.querySelector('.setup-input')
    field.focus()
    const data = new DataTransfer()
    data.setData('text/plain', text)
    field.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
  }, link)
  const sent = Date.now()
  await phone.page.click('.setup-btn[type=submit]')

  // Watch the television meanwhile: no key is pressed on it from here on.
  let sawSyncing = false
  const seen = []
  await waitFor(
    async () => {
      const s = await screen(tv.page)
      if (s.setup === 'syncing') sawSyncing = true
      seen.push(s.text)
      return s
    },
    (s) => !s.setup && !!s.groups,
    { what: 'the television to leave setup for the live screen', timeout: 120000, every: 150 },
  )
  const left = Date.now()
  expect(true, `the television left setup by itself, ${left - sent} ms after the link was sent (download state ${sawSyncing ? 'seen' : 'too quick to see'})`)

  const groups = (await api(base, '/api/groups?kind=live')).body.groups.filter((g) => !g.hidden && !g.abroad)
  const named = groups.slice(0, 3).map((g) => g.name)
  expect(named.length > 0, `the server has home groups (${groups.length})`)
  // The group drum draws its pinned rows at once and the server's groups when their answer is in.
  const drawn = await waitFor(() => screen(tv.page), (s) => !!s.groups && named.every((name) => s.groups.indexOf(name) >= 0), {
    what: `the groups ${named.join(', ')} on the live screen`, timeout: 10000, every: 100,
  })
  expect(true, `the live screen shows the server's groups (${named.join(', ')}), ${Date.now() - left} ms after it appeared`)
  expect(drawn.groupCount >= groups.length, `the group drum holds every home group (${drawn.groupCount} rows, ${groups.length} groups)`)

  const title = await waitFor(() => phone.page.textContent('.setup-title'), (t) => /^Hazır/.test(t || ''), { what: 'the phone to say "Hazır"', timeout: 60000, every: 250 })
  expect(true, `the phone says "${title.trim()}"`)
  const status = (await api(base, '/api/status')).body
  expect(status.configured === true && status.counts.channels > 0, `the server is configured (${status.counts.channels} channels)`)

  const secret = new URL(link).searchParams
  const leaked = seen.filter((t) => t.indexOf(link) >= 0 || t.indexOf(`password=${secret.get('password')}`) >= 0 || /get\.php/.test(t))
  expect(leaked.length === 0, 'neither the link nor its account appeared on the television')
  noConsoleErrors()
  await browser.close()
})
