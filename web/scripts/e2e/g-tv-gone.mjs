// Gate "tv-gone": Bam is no longer on the television (GET /api/tv says app "missing"), and the phone
// sends something there. POST /api/play then answers delivered, launched and needsLaunch all false
// (docs/api.md). The phone says so, and nothing looks as if it were on its way:
//   1. a "TV'de aç" in Kanallar comes back at once (not "Açılıyor" for good), and a second tap sends again;
//   2. the phone's question (the television has something on, SPEC 4.8): its "Televizyonda aç"
//      starts nothing here, leaves the phone on its page, and the row's "TV'de aç" works again.
//
//   node scripts/e2e/g-tv-gone.mjs --url http://localhost:8880
//
// The demo cannot make the app go missing, so the page's own /api/play requests are sent to a
// television record that never connects (so no screen starts anything, no app is launched and
// nothing is fetched ahead), and the three flags of the server's real answer are set the way the
// server sets them for app "missing".
import { api, deviceId, expect, launch, openTv, run, waitFor } from './lib.mjs'
import { noConsoleErrors, openPhonePlayer, otherChannel } from './gate-lib.mjs'
import { pictureMoves, playOn } from './tv-player-lib.mjs'

const GONE_SAY = 'Bam televizyondan silinmiş; telefondan yeniden kurmak gerekiyor.'

/** Answers the page's /api/play as the server does when Bam is gone from the television; counts the requests. */
async function answerGone(page, phantom) {
  const seen = { plays: 0 }
  await page.route('**/api/play', async (route) => {
    seen.plays++
    try {
      const body = Object.assign(JSON.parse(route.request().postData() || '{}'), { device: phantom, launch: false, warm: false })
      const res = await route.fetch({ postData: JSON.stringify(body) })
      const answer = await res.json()
      Object.assign(answer, { delivered: false, launched: false, needsLaunch: false, say: GONE_SAY })
      await route.fulfill({ response: res, json: answer })
    } catch {
      // The page was closed while its request was under way.
    }
  })
  return seen
}

const toast = (page) => page.evaluate(() => (document.querySelector('.ui-toast-text') || {}).textContent || null)

run('tv-gone: after "Bam is gone from the television" the phone\'s TV buttons work again', async ({ base }) => {
  const phantom = (await api(base, '/api/devices/register', { method: 'POST', body: { kind: 'tv' } })).body.device.id
  const browser = await launch()

  // 1. A row's "TV'de aç".
  const groups = (await api(base, '/api/groups?kind=live')).body.groups.filter((g) => !g.hidden && !g.abroad && g.count >= 3)
  const phone = await openPhonePlayer(browser, base, `/kanallar?group=${encodeURIComponent(groups[0].id)}`)
  const seen = await answerGone(phone.page, phantom)
  await phone.page.waitForSelector('.ui-row .ui-tvbtn', { timeout: 20000 })
  const key = await phone.page.$eval('.ui-row .ui-tvbtn', (b) => b.closest('.ui-row').getAttribute('data-key'))
  const button = phone.page.locator(`.ui-row[data-key="${key}"] .ui-tvbtn`).first()
  const look = async () => ({ text: (await button.innerText()).trim(), busy: await button.getAttribute('aria-busy') })
  await button.click()
  const said = await waitFor(() => toast(phone.page), (t) => !!t, { what: 'the toast', timeout: 10000 })
  expect(said === 'Bam televizyondan silinmiş; yeniden kur.', `the phone says the app is gone: "${said}"`)
  const back = await waitFor(look, (b) => b.text === "TV'de aç" && b.busy !== 'true', { what: 'the button back', timeout: 3000 })
  expect(true, `the button reads "${back.text}" again, not "Açılıyor"`)
  await phone.page.waitForTimeout(3000)
  const later = await look()
  expect(later.text === "TV'de aç" && later.busy !== 'true', `3 s later it still reads "${later.text}" (busy ${later.busy})`)
  const before = seen.plays
  await button.click()
  await waitFor(() => Promise.resolve(seen.plays), (n) => n > before, { what: 'a second request', timeout: 5000 })
  expect(true, `a second tap sends again (${seen.plays} requests)`)
  await waitFor(look, (b) => b.text === "TV'de aç" && b.busy !== 'true', { what: 'the second answer', timeout: 10000 })
  await phone.context.close()

  // 2. The "ask first" screen while the television has something on.
  const tv = await openTv(browser, base, { floor: false })
  const tvId = await deviceId(tv.page, 'tv')
  await tv.page.waitForTimeout(1000)
  const first = await otherChannel(base, null)
  await playOn(base, tvId, { channelId: first.channel.id })
  expect((await pictureMoves(tv.page, { timeout: 15000 })) >= 0, 'the television plays a channel')
  const { group, channel } = await otherChannel(base, first.channel.id)
  const asker = await openPhonePlayer(browser, base, `/kanallar?group=${encodeURIComponent(group.id)}`)
  await answerGone(asker.page, phantom)
  const row = `.ui-row[data-key="live:${channel.id}"] .ui-row-main`
  await asker.page.waitForSelector(row, { timeout: 15000 })
  await asker.page.locator(row).first().click()
  await asker.page.waitForSelector('.ui-sheet-wrap--shown .ui-ask', { timeout: 10000 })
  await asker.page.locator('.ui-sheet-wrap--shown .ui-ask .ui-pick', { hasText: 'Televizyonda aç' }).click()
  await waitFor(() => toast(asker.page), (t) => t === 'Bam televizyondan silinmiş; yeniden kur.', { what: 'the gone toast', timeout: 10000 })
  await asker.page.waitForTimeout(2500)
  const after = await asker.page.evaluate((selector) => {
    const tvButton = document.querySelector(`${selector} .ui-tvbtn`)
    return {
      path: location.pathname,
      sheet: !!document.querySelector('.ui-sheet-wrap--shown'),
      src: document.getElementById('video').getAttribute('src'),
      button: tvButton ? tvButton.textContent : null,
      busy: tvButton ? tvButton.getAttribute('aria-busy') : null,
    }
  }, `.ui-row[data-key="live:${channel.id}"]`)
  expect(after.path === '/kanallar' && !after.sheet && !after.src, `the phone stays on its page, the question closed, nothing started here (${after.path}, ${after.src ? 'a stream' : 'no stream'})`)
  expect(after.button === "TV'de aç" && after.busy !== 'true', `the row's "TV'de aç" reads "${after.button}" again`)
  const tvNow = (await api(base, '/api/devices')).body.devices.find((d) => d.id === tvId)
  expect(!!tvNow && !!tvNow.state && tvNow.state.item && tvNow.state.item.id === first.channel.id, 'the television kept its channel')

  await api(base, '/api/control', { method: 'POST', body: { action: 'stop', device: tvId } })
  await api(base, '/api/control', { method: 'POST', body: { action: 'stop', device: phantom } })
  noConsoleErrors()
  await browser.close()
})
