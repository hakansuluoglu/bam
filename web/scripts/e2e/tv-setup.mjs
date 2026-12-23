// Television setup: with no playlist link the television shows the setup screen (address on the
// band, QR code to the phone's setup page); a link entered elsewhere (here: posted by the script,
// as the phone page would) makes the television leave setup by itself and land on the live screen.
// The link, the user name and the password never appear on the television.
//
//   (cd server && FRESH=1 PORT=8850 node dev/demo.ts)
//   node scripts/e2e/tv-setup.mjs --url http://localhost:8850 [--link <playlist link>]
//
// Needs a demo server started with FRESH=1 (one run configures it; start it again for the next run).
// The default link is the demo's fake provider on the port after next. Pictures are refused in the
// browser: once the live screen is up the demo would fetch them from the provider's picture hosts.
// Exit code 0 pass, 1 fail.
import { SIZES, api, arg, expect, installFloor, launch, run, waitFor } from './lib.mjs'

/** The television page at 1920 x 1080 with the Chromium 53 floor and no pictures. */
async function openTv(browser, base) {
  const context = await browser.newContext({ viewport: SIZES.tv, deviceScaleFactor: 1 })
  await installFloor(context)
  await context.route('**/img?**', (route) => route.abort())
  const page = await context.newPage()
  const exceptions = []
  page.on('pageerror', (error) => exceptions.push(error.message))
  await page.goto(`${base}/tv`)
  return { page, context, exceptions }
}

/** What the television shows: setup state, the address on the band, the QR plate's link, or the live screen. */
function screen(page) {
  return page.evaluate(() => {
    const setup = document.querySelector('[data-setup]')
    const qr = document.querySelector('[data-plate="qr"]')
    const address = document.querySelector('.setup-address')
    return {
      setup: setup ? setup.getAttribute('data-setup') : null,
      address: address ? address.textContent : null,
      qrLink: qr ? qr.getAttribute('data-link') : null,
      qrPaths: qr ? qr.querySelectorAll('svg path').length : 0,
      live: !!document.querySelector('[data-drum="group"]'),
      text: document.body.innerText,
      elements: document.querySelectorAll('body *').length,
      focusable: document.querySelectorAll('[data-focusable]').length,
    }
  })
}

run('television setup leaves by itself once the catalogue is in', async ({ base }) => {
  const port = Number(new URL(base).port || 80)
  const link = arg('link') ?? `http://127.0.0.1:${port + 2}/get.php?username=demo&password=demo&type=m3u_plus&output=ts`
  const before = (await api(base, '/api/status')).body
  if (before.configured) throw new Error('the server already has a playlist link: start the demo with FRESH=1')

  const browser = await launch()
  const tv = await openTv(browser, base)
  const first = await waitFor(() => screen(tv.page), (s) => s.setup === 'waiting', { what: 'the setup screen', timeout: 15000 })
  console.log(`  ..  setup shows "${first.address}" on the band`)
  const host = new URL(base).host
  const listed = before.addresses && before.addresses[0] ? new URL(before.addresses[0]).host : host
  expect(first.address === listed, `the address on the band is the server's home address (${listed})`)
  expect(!!first.qrLink && first.qrLink.endsWith('/kurulum') && first.qrLink.indexOf(listed) >= 0, `the QR plate opens the phone setup page (${first.qrLink})`)
  expect(first.qrPaths === 1, 'the QR code is one SVG path, not an element per module')
  expect(first.elements <= 400 && first.focusable <= 60, `within the budgets (${first.elements} elements, ${first.focusable} focusable)`)

  // The phone page posts the link; the script does the same and watches the television meanwhile.
  const posting = api(base, '/api/source', { method: 'POST', body: { url: link } })
  let sawSyncing = false
  const seenTexts = []
  const landed = await waitFor(
    async () => {
      const s = await screen(tv.page)
      if (s.setup === 'syncing') sawSyncing = true
      seenTexts.push(s.text)
      return s
    },
    (s) => s.live && !s.setup,
    { what: 'the television to leave setup for the live screen', timeout: 60000, every: 150 },
  )
  const answer = await posting
  expect(answer.status === 200, `POST /api/source answered 200 (${answer.status})`)
  expect(landed.live, 'the television left setup by itself and shows the live screen')
  console.log(`  ..  the download state was ${sawSyncing ? 'seen' : 'too quick to be seen'} on the way`)

  const secret = /username|password|demo&|get\.php|127\.0\.0\.1:\d+\/get/i
  const leaked = seenTexts.filter((t) => secret.test(t))
  expect(leaked.length === 0, 'neither the link nor the account appeared on the television at any point')
  const after = (await api(base, '/api/status')).body
  expect(after.configured === true && after.counts.channels > 0, `the server is configured (${after.counts.channels} channels)`)
  expect(tv.exceptions.length === 0, `no page exceptions (${tv.exceptions.join(' | ') || 'none'})`)
  await browser.close()
})
