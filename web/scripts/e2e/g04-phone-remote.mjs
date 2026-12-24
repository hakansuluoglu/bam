// Gate G4: the phone is the remote. Search at the top of Kanallar, tap "TV'de aç": the television
// page plays it, the strip above the tabs shows it on the television, and a tap on the strip opens
// the Kumanda layer whose plate names it. Then the same channel's RAW version is sent from a search
// for "trt 1 raw" (a change of version while the television plays the channel: the television must
// end up playing RAW, not stopped). Last, Durdur in the layer's key row stops the television.
//
//   node scripts/e2e/g04-phone-remote.mjs --url http://localhost:8880
import { api, deviceId, expect, launch, openPhone, openTv, run, waitFor } from './lib.mjs'
import { deviceOf, noConsoleErrors, toKumanda, toSearch, stripLines, stripNameFor } from './gate-lib.mjs'
import { pictureMoves, playerState, until } from './tv-player-lib.mjs'

async function search(page, text) {
  await page.click('.ui-search-input')
  await page.fill('.ui-search-input', '')
  await page.keyboard.type(text, { delay: 40 })
  await page.waitForFunction(
    (q) => new URLSearchParams(location.search).get('q') === q && !!document.querySelector('.live-search:not([aria-busy]) .ui-row[data-key^="live:"]'),
    text,
    { timeout: 10000 },
  )
}

run('G4 the phone sends a search result to the television, switches its version and stops it', async ({ base }) => {
  const browser = await launch()
  const tv = await openTv(browser, base, { floor: false })
  const tvId = await waitFor(() => deviceId(tv.page, 'tv'), (id) => !!id, { what: 'the television page to register' })
  await tv.page.waitForTimeout(800)
  const phone = await openPhone(browser, base)
  const page = phone.page
  await waitFor(() => deviceId(page, 'phone'), (id) => !!id, { what: 'the phone page to register' })
  expect(new URL(page.url()).pathname === '/' && (await page.locator('.app-tab[aria-current="page"]').textContent()).trim() === 'Bugün', 'the phone opens on Bugün')
  await toSearch(page)

  // --- search, "TV'de aç" ---
  await search(page, 'trt 1')
  const place = await page.evaluate(() => ({
    path: location.pathname,
    tab: ((document.querySelector('.app-tab[aria-current="page"]') || {}).textContent || '').trim(),
    placeholder: document.querySelector('.ui-searchbar .ui-search-input').placeholder,
  }))
  expect(place.path === '/ara' && place.tab === 'Kanallar' && place.placeholder === 'Takım, kanal, film ya da dizi ara', `the search is Kanallar's own field: /ara under the Kanallar tab, "${place.placeholder}" (${place.path}, ${place.tab})`)
  const first = page.locator('.ui-row[data-key^="live:"]').first()
  const key = await first.getAttribute('data-key')
  const channelId = key.slice('live:'.length)
  const name = (await first.locator('.ui-row-name').textContent()).trim()
  const tapped = Date.now()
  await first.locator('.ui-tvbtn').click()
  expect((await pictureMoves(tv.page, { seconds: 0.5, timeout: 12000 })) >= 0, `the television plays "${name}" (${Date.now() - tapped} ms after the tap)`)
  const on = await until(() => playerState(tv.page), (s) => !!s && s.state === 'playing' && s.item === channelId, { what: 'the television playing it', timeout: 5000 })
  expect(/^Telefondan açıldı/.test(on.value.how || ''), `the provenance line says "${on.value.how}"`)
  await page.waitForSelector(`.ui-row[data-key="${key}"] .ui-ontv`, { timeout: 8000 })
  expect(true, 'the result row reads "TV\'de açık"')
  await page.waitForSelector('.strip.strip--tv', { timeout: 10000 })
  // A channel that shows one of the day's matches is that match (SPEC 2.2); else the channel's name.
  const want = await stripNameFor(base, channelId, name)
  const lines = await stripLines(page, 'tv')
  const said = lines.title || lines.sides.join(' / ')
  expect(said === (want.title || want.sides.join(' / ')), `the strip above the tabs shows it on the television: "${said}"`)
  await toKumanda(page)
  await page.waitForSelector('.ui-plate', { timeout: 10000 })
  const plateName = (await page.locator('.ui-plate-name').textContent()).trim()
  const where = (await page.locator('.ui-where').textContent()).trim()
  expect(plateName === name, `a tap on the strip opens the Kumanda layer, its plate shows "${plateName}"`)
  expect(/televizyon/i.test(where), `and where: "${where}"`)

  // --- the RAW version of the same channel, from a search that names it ---
  const detail = (await api(base, `/api/channels/${encodeURIComponent(channelId)}`)).body
  const raw = detail.variants.find((v) => v.tags.indexOf('raw') >= 0)
  if (raw && raw.id !== on.value.variant * 1) {
    await toSearch(page)
    await search(page, 'trt 1 raw')
    const button = `.ui-row[data-key="${key}"] .ui-tvbtn:not(.ui-tvbtn--opening)`
    await page.waitForSelector(button, { timeout: 15000 })
    await page.locator(button).click()
    const switched = await until(() => playerState(tv.page), (s) => !!s && s.state === 'playing' && Number(s.variant) === raw.id, { what: 'the television on the RAW version', timeout: 15000 })
    expect(true, `the television switched to ${switched.value.name} (${raw.label})`)
    await tv.page.waitForTimeout(4000)
    const still = await playerState(tv.page)
    expect(!!still && still.state === 'playing' && Number(still.variant) === raw.id, `four seconds later it still plays RAW (state ${still && still.state}): a change of version is not "taken"`)
    expect((await pictureMoves(tv.page, { timeout: 5000 })) >= 0, 'and the picture moves')
  } else {
    console.log('  ..  no RAW version on this channel: version step skipped')
  }

  // --- Durdur in the Kumanda layer ---
  await page.evaluate(() => document.activeElement && document.activeElement.blur && document.activeElement.blur())
  await toKumanda(page)
  await page.locator('.remote .ui-keys .ui-key', { hasText: 'Durdur' }).click()
  await until(() => playerState(tv.page), (s) => !s, { what: 'the television player to close', timeout: 8000 })
  const v = await tv.page.evaluate(() => {
    const e = document.querySelector('video')
    return { networkState: e.networkState, src: e.getAttribute('src'), children: e.children.length }
  })
  expect(v.src === null && v.children === 0, `Durdur on the phone stopped the television (its video is empty: ${JSON.stringify(v)})`)
  await until(() => deviceOf(base, tvId), (d) => !!d && (!d.state || d.state.status === 'idle'), { what: 'the television to report idle', timeout: 8000 })
  await page.waitForSelector('.ui-plate', { state: 'detached', timeout: 8000 })
  await page.waitForSelector('.strip', { state: 'detached', timeout: 8000 })
  expect(true, 'the phone shows nothing on air: the layer folded away and no strip is left')
  noConsoleErrors()
  await browser.close()
})
