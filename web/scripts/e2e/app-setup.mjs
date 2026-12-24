// Behaviour script: the first run on the phone. Paste the playlist link on /kurulum, wait for the
// download, and check that the numbers the page shows are the ones the server reports, and that
// the link's account parts never appear on the page.
//
//   node scripts/e2e/app-setup.mjs --url http://localhost:8870
//
// Precondition: a demo server started with FRESH=1 (no link yet). The demo's stand-in provider
// listens two ports above the server; --link overrides the link to paste.
//
// Exit code 0 when it passes, 1 when it fails.
import { api, arg, expect, launch, openPhone, run, waitFor } from './lib.mjs'

/** "1.250" -> 1250: the page groups thousands with dots (Turkish). */
const number = (text) => Number(String(text).replace(/\./g, ''))

/** The count before `word` in a sentence like "Hazır. 1.250 kanal, 3.400 film, 610 dizi."; a part the page leaves out is zero. */
const countBefore = (sentence, word) => {
  const match = new RegExp(`([\\d.]+) ${word}`).exec(sentence)
  return match ? number(match[1]) : 0
}

run('phone first run: pasted link, sync, the counts shown match the server', async ({ base }) => {
  const before = (await api(base, '/api/status')).body
  if (!before || before.configured !== false) {
    throw new Error('the server already has a playlist link; start the demo server with FRESH=1 and run this again')
  }
  const port = Number(new URL(base).port || 80)
  const link = arg('link') ?? `http://127.0.0.1:${port + 2}/get.php?username=demo&password=demo&type=m3u_plus&output=ts`
  const secret = new URL(link).searchParams

  const browser = await launch()
  const phone = await openPhone(browser, base, { path: '/kurulum' })
  const page = phone.page
  await page.waitForSelector('.setup-input')

  // The phone's own paste (long press, "Yapıştır") arrives as a paste event on the field.
  await page.evaluate((text) => {
    const field = document.querySelector('.setup-input')
    field.focus()
    const data = new DataTransfer()
    data.setData('text/plain', text)
    field.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
  }, link)
  const shown = await page.inputValue('.setup-input')
  expect(shown.startsWith(link.slice(0, link.indexOf('?'))), `the field shows the pasted link (${shown})`)
  expect(!shown.includes(`username=${secret.get('username')}`) && !shown.includes(`password=${secret.get('password')}`), 'its user name and password are bullets')

  await page.click('.setup-btn[type=submit]')
  const title = await waitFor(
    () => page.textContent('.setup-title'),
    (text) => /^Hazır/.test(text || ''),
    { timeout: 120000, every: 250, what: 'the page to say "Hazır" after the download' },
  )
  const body = await page.textContent('.setup-text')
  const status = (await api(base, '/api/status')).body
  expect(status.configured === true, 'the server now has the link')

  const counts = status.counts
  const onPage = {
    channels: countBefore(title, 'kanal'),
    movies: countBefore(title, 'film'),
    series: countBefore(title, 'dizi'),
    entries: countBefore(body, 'yayın'),
  }
  expect(onPage.channels === counts.channels, `channels shown ${onPage.channels} = GET /api/status ${counts.channels}`)
  expect(onPage.movies === counts.movies, `films shown ${onPage.movies} = GET /api/status ${counts.movies}`)
  expect(onPage.series === counts.series, `series shown ${onPage.series} = GET /api/status ${counts.series}`)
  expect(onPage.entries === counts.entries, `entries shown ${onPage.entries} = GET /api/status ${counts.entries}`)
  expect(counts.channels > 0, 'the demo list is not empty')

  // After entry only the host and the account name the server reports may be shown, never the link.
  const text = await page.evaluate(() => document.body.innerText + ' ' + [...document.querySelectorAll('input, textarea')].map((e) => e.value).join(' '))
  expect(!text.includes(link) && !text.includes(`password=${secret.get('password')}`), 'the page shows neither the link nor its password')
  const plate = await page.textContent('.setup-plate')
  expect(plate.includes(new URL(link).host), `the plate names the list by its host (${plate})`)

  const stored = await page.evaluate(() => JSON.stringify(Object.assign({}, localStorage)))
  expect(!stored.includes(link) && !stored.includes(`password=${secret.get('password')}`), 'the link is not kept in localStorage')
  expect(phone.exceptions.length === 0, `no page exceptions (${phone.exceptions.join(' | ') || 'none'})`)
  await browser.close()
})
