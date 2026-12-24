// Gate "kumanda": the phone drives the television through the strip and the Kumanda layer (SPEC 2,
// 6.4), every remote function the old Kumanda screen had.
//   0. The phone plays a channel and leaves the player: the channel's row reads "Telefonda açık" where
//      its "TV'de aç" stood (SPEC 5). A tap on the strip opens the player again and its "TV'ye
//      gönder" hands it over (SPEC 3.1): back in Kanallar the strip says "TV'ye geçiyor" and the row
//      "Açılıyor" until the television plays it; then the phone stops and the row reads "TV'de açık".
//   1. A channel on the television: the strip shows it with the television's mark and the zap pair;
//      "Sonraki kanal" and "Önceki kanal" change the television's channel and back.
//   2. A tap on the strip opens the layer: its plate names the channel on the television; the keys
//      Sonraki and Önceki zap, Yenile opens the same version again (a new start on the television),
//      and the versions sheet ("Sürüm: …") moves the television to another version and its "Yenile"
//      row reopens it.
//   3. A film on the television: the strip's key pauses and resumes it; in the layer 10 sn ileri and
//      10 sn geri move it, Duraklat and Sürdür pause and resume it, and Durdur stops the television,
//      after which the layer folds away and no strip is left.
//
//   node scripts/e2e/g-kumanda.mjs --url http://localhost:8880
import { api, deviceId, expect, launch, openTv, run, videoState, waitFor } from './lib.mjs'
import { audited, idleRelay, noConsoleErrors, openPhonePlayer, stripLines, stripNameFor, toKumanda, toTabs } from './gate-lib.mjs'
import { playerState, playOn, until } from './tv-player-lib.mjs'

const stateOf = async (base, id) => {
  const d = ((await api(base, '/api/devices')).body.devices || []).find((x) => x.id === id)
  return d && d.state ? { status: d.state.status, item: d.state.item ? String(d.state.item.id) : null, position: d.state.position || 0 } : { status: 'none', item: null, position: 0 }
}

/** A channel with at least two versions that open, in a home group with neighbours to zap to. */
async function channelWithVersions(base) {
  const groups = (await api(base, '/api/groups?kind=live')).body.groups.filter((g) => !g.hidden && !g.abroad && g.count >= 3)
  for (const g of groups) {
    const items = (await api(base, `/api/channels?group=${encodeURIComponent(g.id)}&limit=30`)).body.items
    const found = items.find((c) => c.variants.filter((v) => !v.resting && !String(v.id).endsWith('404')).length >= 2)
    if (found) return { group: g, channel: found }
  }
  return { group: null, channel: null }
}

const text = (page, selector) => page.locator(selector).first().textContent().then((t) => (t || '').trim(), () => null)
// By the label under the face: the ten-second faces draw a "10" of their own.
const layerKey = (page, label) => page.locator('.remote .ui-keys .ui-key').filter({ has: page.locator('.ui-key-label', { hasText: new RegExp(`^${label}$`) }) })

/** The television plays `id` (or anything but `not`) and reports it. */
async function tvOn(tv, base, tvId, { id, not, timeout = 25000, what }) {
  const s = await until(() => playerState(tv.page), (x) => !!x && x.state === 'playing' && (id ? x.item === String(id) : x.item !== String(not)), { timeout, every: 150, what })
  await waitFor(() => stateOf(base, tvId), (d) => d.status === 'playing' && d.item === s.value.item, { timeout: 15000, every: 300, what: 'the television reporting it' })
  return s.value
}

run('kumanda: the strip and the Kumanda layer drive the television', async ({ base }) => {
  await idleRelay(base)
  const browser = await launch()
  const tv = await openTv(browser, base, { floor: false, name: 'tv' })
  const tvId = await waitFor(() => deviceId(tv.page, 'tv'), (id) => !!id, { what: 'the television id' })
  await tv.page.waitForTimeout(800)
  const { group, channel } = await channelWithVersions(base)
  expect(!!channel, `a channel with two versions that open (${channel && channel.name})`)
  const phone = await openPhonePlayer(browser, base, `/kanallar?group=${encodeURIComponent(group.id)}`)
  const page = phone.page
  await waitFor(() => deviceId(page, 'phone'), (id) => !!id, { what: 'the phone id' })

  // --- 0. the hand-over ---
  const row = `.ui-row[data-key="live:${channel.id}"]`
  await page.waitForSelector(`${row} .ui-row-main`, { timeout: 20000 })
  await page.locator(`${row} .ui-row-main`).first().click()
  await page.waitForSelector('.player--stack', { timeout: 20000 })
  await page.waitForFunction(() => document.getElementById('video').currentTime > 1.5, null, { timeout: 30000 })
  await page.locator('.ui-min').click()
  await page.waitForSelector('.strip.strip--here', { timeout: 5000 })
  await page.waitForSelector(`${row} .ui-onhere`, { timeout: 5000 })
  const hereRow = await page.$eval(row, (r) => ({ text: (r.querySelector('.ui-onhere') || {}).textContent || '', buttons: r.querySelectorAll('.ui-tvbtn').length }))
  expect(hereRow.text === 'Telefonda açık' && hereRow.buttons === 0, `while the phone plays it, the channel's row reads "Telefonda açık" where "TV'de aç" stood (${JSON.stringify(hereRow)})`)
  // Every frame from the tap on: what the strip says and what the row reads.
  await page.evaluate((selector) => {
    const seen = []
    window.__handover = seen
    const look = () => {
      const where = (document.querySelector('.strip--here .strip-where-text') || {}).textContent || null
      const r = document.querySelector(selector)
      const button = !r
        ? 'none'
        : r.querySelector('.ui-ontv')
          ? 'on'
          : r.querySelector('.ui-onhere')
            ? 'here'
            : r.querySelector('.ui-tvbtn--opening')
              ? 'opening'
              : 'button'
      const v = document.getElementById('video')
      const last = seen[seen.length - 1]
      const now = { where, button, playing: !!v.getAttribute('src') }
      if (!last || last.where !== now.where || last.button !== now.button || last.playing !== now.playing) seen.push(now)
      if (seen.length < 200) requestAnimationFrame(look)
    }
    requestAnimationFrame(look)
  }, row)
  await page.locator('.strip--here .strip-body').click()
  await page.waitForSelector('.player--stack', { timeout: 8000 })
  await page.locator('.player-acts button', { hasText: "TV'ye gönder" }).click()
  await page.waitForFunction(() => location.pathname === '/kanallar', null, { timeout: 15000 })
  await tvOn(tv, base, tvId, { id: channel.id, timeout: 40000, what: `the television playing ${channel.name}` })
  await page.waitForSelector('.strip.strip--tv', { timeout: 15000 })
  await page.waitForSelector(`${row} .ui-ontv`, { timeout: 8000 })
  const seen = await page.evaluate(() => window.__handover.slice())
  const sending = seen.filter((x) => x.where === "TV'ye geçiyor")
  const wrong = sending.filter((x) => x.button === 'on' || x.button === 'here')
  expect(sending.length > 0 && sending.every((x) => x.playing), `while it is handed over the strip says "TV'ye geçiyor" and the phone plays on (${sending.length} states)`)
  expect(wrong.length === 0 && sending.some((x) => x.button === 'opening'), `and the row reads "Açılıyor", never "TV'de açık" nor "Telefonda açık" before the hand-over ends (${JSON.stringify(seen.slice(0, 6))})`)
  const after = await page.evaluate(() => ({ src: document.getElementById('video').getAttribute('src'), body: document.body.className }))
  expect(after.src === null && after.body.indexOf('video-dock') < 0, 'once the television plays, the phone stops: the strip turns to the television, the row reads "TV\'de açık"')

  // --- 1. the strip ---
  await page.waitForSelector('.strip.strip--tv', { timeout: 15000 })
  // A channel that shows one of the day's matches is that match (SPEC 2.2); else the channel's name.
  const stripTitle = async () => {
    const lines = await stripLines(page, 'tv')
    return lines ? lines.title || lines.sides.join(' / ') : null
  }
  const named = await stripNameFor(base, channel.id, channel.name)
  const channelSaid = named.title || named.sides.join(' / ')
  await waitFor(stripTitle, (t) => t === channelSaid, { timeout: 8000, what: 'the strip naming the channel' })
  const marks = await page.evaluate(() => ({ mark: !!document.querySelector('.strip--tv .ui-mark'), zap: document.querySelectorAll('.strip--tv .strip-zap-key').length, close: document.querySelectorAll('.strip--tv .strip-key[aria-label="Durdur"]').length }))
  expect(marks.mark && marks.zap === 2 && marks.close === 0, `the strip shows ${channel.name} on the television with its mark and the zap pair, no × (${JSON.stringify(marks)})`)
  await page.locator('.strip-zap-key[aria-label="Sonraki kanal"]').click()
  const next = await tvOn(tv, base, tvId, { not: channel.id, what: 'the television on the next channel' })
  const nextName = await waitFor(stripTitle, (t) => !!t && t !== channelSaid, { timeout: 10000, what: 'the strip following the television' })
  expect(true, `"Sonraki kanal" in the strip: the television plays the next channel, the strip says "${nextName}"`)
  await page.locator('.strip-zap-key[aria-label="Önceki kanal"]').click()
  await tvOn(tv, base, tvId, { id: channel.id, what: `the television back on ${channel.name}` })
  await waitFor(stripTitle, (t) => t === channelSaid, { timeout: 10000, what: 'the strip back on the channel' })
  expect(true, `"Önceki kanal": back on ${channel.name}`)

  // --- 2. the layer ---
  await toKumanda(page)
  expect(new URL(page.url()).pathname === '/kumanda', 'a tap on the strip opens the Kumanda layer at /kumanda')
  const plateName = () => text(page, '.ui-plate-name')
  await waitFor(plateName, (t) => t === channel.name, { timeout: 8000, what: 'the plate naming the channel' })
  const where = await text(page, '.ui-plate .ui-where')
  expect(/televizyon/i.test(where), `its plate names ${channel.name} and where: "${where}"`)
  // The match line on the plate and "Diğer maçlar" under now and next (SPEC 6.4).
  const view = (await api(base, '/api/today')).body
  const shown = view.events.find((e) => e.state === 'live' && e.channels.some((c) => c.channelId === channel.id && c.certainty === 'guide')) || null
  const others = view.events.filter((e) => e.state === 'live' && (!shown || e.id !== shown.id)).slice(0, 3)
  const layer = await waitFor(
    () => page.evaluate(() => ({
      match: (document.querySelector('.ui-plate-match-name') || {}).textContent || null,
      others: [...document.querySelectorAll('.remote-other')].map((r) => ({ id: r.getAttribute('data-event'), act: (r.querySelector('button') || {}).textContent || null, h: Math.round(r.getBoundingClientRect().height) })),
    })),
    (x) => x.others.length === others.length,
    { timeout: 8000, what: '"Diğer maçlar"' },
  )
  const wantMatch = shown ? (shown.sides ? `${shown.sides.home} – ${shown.sides.away}` : shown.title) : null
  expect(layer.match === wantMatch, `the plate's match line: ${layer.match === null ? 'none, the channel shows no match' : `"${layer.match}"`}`)
  expect(
    layer.others.map((o) => o.id).join(',') === others.map((e) => e.id).join(',') && layer.others.every((o) => o.h >= 64 && (o.act === "TV'de aç" || o.act === 'Kanal seç')),
    `"Diğer maçlar": the other live events, each 64 high with "TV'de aç" or "Kanal seç" (${layer.others.map((o) => `${o.act} ${o.h}`).join(', ') || 'none'})`,
  )
  await audited(page, 'the Kumanda layer')
  await layerKey(page, 'Sonraki').click()
  const zapped = await tvOn(tv, base, tvId, { not: channel.id, what: 'the television on the next channel' })
  await waitFor(plateName, (t) => !!t && t !== channel.name, { timeout: 10000, what: 'the plate following the television' })
  expect(zapped.item === next.item, `Sonraki: the television plays the next channel (${zapped.item === next.item ? 'the same one the strip zapped to' : zapped.item})`)
  await layerKey(page, 'Önceki').click()
  await tvOn(tv, base, tvId, { id: channel.id, what: `the television back on ${channel.name}` })
  await waitFor(plateName, (t) => t === channel.name, { timeout: 10000, what: 'the plate back on the channel' })
  expect(true, `Önceki: back on ${channel.name}`)

  // Yenile: the same version, opened again (a new start makes a new token on the television).
  let before = await playerState(tv.page)
  await layerKey(page, 'Yenile').click()
  let again = await until(() => playerState(tv.page), (x) => !!x && x.state === 'playing' && x.token !== before.token, { timeout: 20000, every: 150, what: 'the television opening it again' })
  expect(again.value.item === channel.id && again.value.variant === before.variant, `Yenile: the television opens the same version again (${again.ms} ms)`)

  // The versions sheet: another version, then its "Yenile" row.
  const detail = (await api(base, `/api/channels/${encodeURIComponent(channel.id)}`)).body
  const playing = detail.variants.find((v) => String(v.id) === String(again.value.variant))
  const other = detail.variants.find((v) => String(v.id) !== String(again.value.variant) && !v.resting && !String(v.id).endsWith('404') && detail.variants.filter((x) => x.label === v.label).length === 1)
  expect(!!playing && !!other, `two versions to choose between (${playing && playing.label}, ${other && other.label})`)
  await page.locator('.ui-plate .ui-btn', { hasText: 'Sürüm' }).click()
  await page.waitForSelector('.ui-sheet .ui-pick', { timeout: 5000 })
  const rows = await page.locator('.ui-sheet .ui-pick .ui-pick-label').allTextContents()
  const open = await text(page, '.ui-sheet .ui-pick[aria-current] .ui-pick-label')
  expect(rows[0] === 'Yenile' && open === playing.label, `the sheet starts with "Yenile" and marks the open version (${rows.join(', ')}; open ${open})`)
  await page.locator('.ui-sheet .ui-pick:not(.ui-pick--reload)').filter({ has: page.locator('.ui-pick-label', { hasText: new RegExp(`^${other.label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) }) }).click()
  const moved = await until(() => playerState(tv.page), (x) => !!x && x.state === 'playing' && Number(x.variant) === other.id, { timeout: 20000, every: 150, what: `the television on ${other.label}` })
  expect(true, `a version picked in the sheet: the television plays ${other.label} (${moved.ms} ms)`)
  before = moved.value
  await page.locator('.ui-plate .ui-btn', { hasText: 'Sürüm' }).click()
  await page.locator('.ui-sheet .ui-pick--reload').click()
  again = await until(() => playerState(tv.page), (x) => !!x && x.state === 'playing' && x.token !== before.token, { timeout: 20000, every: 150, what: 'the television opening it again' })
  expect(Number(again.value.variant) === other.id, `the sheet's "Yenile" opens ${other.label} again (${again.ms} ms)`)
  // Picking a version is the household's choice: the one it played is chosen back.
  await page.locator('.ui-plate .ui-btn', { hasText: 'Sürüm' }).click()
  await page.locator('.ui-sheet .ui-pick:not(.ui-pick--reload)').filter({ has: page.locator('.ui-pick-label', { hasText: new RegExp(`^${playing.label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) }) }).click()
  await until(() => playerState(tv.page), (x) => !!x && x.state === 'playing' && Number(x.variant) === playing.id, { timeout: 20000, every: 150, what: `the television back on ${playing.label}` })

  // --- 3. a film on the television ---
  const film = (await api(base, '/api/movies?limit=200')).body.items.find((m) => /^(mp4|m4v|mov)$/i.test(m.ext || ''))
  expect(!!film, 'the catalogue has a film the television page opens')
  await api(base, '/api/control', { method: 'POST', body: { action: 'stop', device: tvId } })
  await waitFor(() => stateOf(base, tvId), (d) => d.status !== 'playing', { timeout: 10000, what: 'the television stopped' })
  await idleRelay(base)
  await playOn(base, tvId, { movieId: film.id })
  await tvOn(tv, base, tvId, { id: film.id, timeout: 40000, what: 'the television playing the film' })
  await toTabs(page)
  await page.waitForSelector('.strip.strip--tv-film', { timeout: 15000 })
  await page.locator('.strip-key[aria-label="Duraklat"]').click()
  await waitFor(() => stateOf(base, tvId), (d) => d.status === 'paused', { timeout: 10000, what: 'the television paused' })
  expect((await videoState(tv.page)).paused, 'the strip\'s Duraklat pauses the film on the television')
  await page.locator('.strip-key[aria-label="Sürdür"]').click({ timeout: 8000 })
  await waitFor(() => stateOf(base, tvId), (d) => d.status === 'playing', { timeout: 10000, what: 'the television playing again' })
  expect(!(await videoState(tv.page)).paused, 'its Sürdür plays it on')

  // A film started here while the television plays one asks first (SPEC 4.8), and nothing is
  // requested until the person chooses; "Vazgeç" leaves the television playing.
  const another = (await api(base, '/api/movies?limit=200')).body.items.find((m) => m.id !== film.id && /^(mp4|m4v|mov)$/i.test(m.ext || '')) || film
  await page.goto(`${base}/filmler?film=${another.id}&engine=hlsjs`, { waitUntil: 'load' })
  await page.waitForSelector('.film-acts .ui-btn', { timeout: 20000 })
  let filmAsks = 0
  const countVod = (req) => {
    if (/^\/vod\//.test(new URL(req.url()).pathname)) filmAsks++
  }
  page.on('request', countVod)
  await page.locator('.film-acts .ui-btn', { hasText: /izle/ }).first().click()
  await page.waitForSelector('.ui-sheet-wrap--shown .ui-ask', { timeout: 8000 })
  const filmQuestion = await page.evaluate(() => ({ say: document.querySelector('.ui-sheet-wrap--shown .ui-sheet-say').textContent }))
  await page.waitForTimeout(1000)
  expect(/^Tek bağlantımız var\./.test(filmQuestion.say) && filmAsks === 0, `a film started here while the television plays one asks first ("${filmQuestion.say.slice(0, 70)}…"), nothing requested (${filmAsks})`)
  await page.locator('.ui-sheet-wrap--shown .ui-sheet-close').click()
  page.off('request', countVod)
  await waitFor(() => stateOf(base, tvId), (d) => d.status === 'playing' && d.item === String(film.id), { timeout: 5000, what: 'the television still on its film' })
  expect(true, '"Vazgeç": the television plays its film on')
  await toKumanda(page)
  await page.waitForSelector('.remote[data-remote="film"]', { timeout: 8000 })
  const tvTime = async () => (await videoState(tv.page)).currentTime
  let t0 = await tvTime()
  let at = Date.now()
  await layerKey(page, '10 sn ileri').click()
  let t1 = await waitFor(tvTime, (t) => t - t0 - (Date.now() - at) / 1000 >= 6, { timeout: 10000, every: 200, what: 'the film 10 s further' })
  let jump = t1 - t0 - (Date.now() - at) / 1000
  expect(jump <= 14, `10 sn ileri: the television's film moved from ${t0.toFixed(1)} to ${t1.toFixed(1)} s (about ${Math.round(jump)} s beyond its own run)`)
  await tv.page.waitForTimeout(1500)
  t0 = await tvTime()
  at = Date.now()
  await layerKey(page, '10 sn geri').click()
  t1 = await waitFor(tvTime, (t) => t0 + (Date.now() - at) / 1000 - t >= 6, { timeout: 10000, every: 200, what: 'the film 10 s back' })
  jump = t0 + (Date.now() - at) / 1000 - t1
  // Right after a move, before the television has reported its new place: the second move starts
  // from where the first one sent it.
  expect(jump <= 14, `10 sn geri: from ${t0.toFixed(1)} back to ${t1.toFixed(1)} s (about ${Math.round(jump)} s back)`)
  await layerKey(page, 'Duraklat').click()
  await waitFor(() => stateOf(base, tvId), (d) => d.status === 'paused', { timeout: 10000, what: 'the television paused' })
  expect((await videoState(tv.page)).paused, 'Duraklat in the layer pauses it')
  await layerKey(page, 'Sürdür').click({ timeout: 8000 })
  await waitFor(() => stateOf(base, tvId), (d) => d.status === 'playing', { timeout: 10000, what: 'the television playing again' })
  expect(!(await videoState(tv.page)).paused, 'Sürdür plays it on')
  await layerKey(page, 'Durdur').click()
  await until(() => playerState(tv.page), (x) => !x, { what: 'the television player to close', timeout: 10000 })
  await waitFor(() => stateOf(base, tvId), (d) => d.status === 'idle' || d.status === 'none', { timeout: 10000, what: 'the television idle' })
  await page.waitForSelector('.app-tabs', { timeout: 8000 })
  await page.waitForSelector('.strip', { state: 'detached', timeout: 8000 })
  expect(true, 'Durdur stops the television; the layer folds away and no strip is left')

  noConsoleErrors()
  await browser.close()
})
