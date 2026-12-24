// Gate "take-words": what the television says when its channel goes to another screen, and when it
// says nothing.
//   1. A phone that plays the very channel the television plays presses Durdur in the Kumanda layer
//      (the plate aims at the television): the television stops and says nothing. Only a stop marked
//      as a take (docs/api.md, POST /api/control "take") is news. While the phone plays, its strip is
//      its own run (SPEC 2.2), so the layer is opened at its address, /kumanda, without a reload.
//   2. An idle phone taps the strip of what the television plays and presses "Telefona al" in the
//      layer: the phone plays it, the television stops and says "Yayın telefona alındı". Then the
//      television takes it back by itself while the phone plays it in the strip: the phone says
//      "Yayın televizyona geçti".
//   3. The television plays a channel under its browse screen (Geri left the player) and a computer
//      starts an episode, which takes the connection: the toast names the episode as the computer
//      reports it ("<dizi> S01 B03 başka ekranda açıldı"), never the server's bare "Bölüm".
//   4. A phone plays on its player and another phone presses "Telefona al" for it: the first phone
//      leaves the player it has nothing left in and says once "<kanal> başka ekranda açıldı".
//
//   node scripts/e2e/g-take-words.mjs --url http://localhost:8880
import { api, deviceId, expect, launch, openTv, press, run, waitFor } from './lib.mjs'
import { idleRelay, noConsoleErrors, openPhonePlayer, otherChannel, toKumanda, toTabs, startHere } from './gate-lib.mjs'
import { playerState, playOn, until } from './tv-player-lib.mjs'

const toastNow = (page) => page.evaluate(() => {
  const x = document.querySelector('[data-toast="1"]')
  return x ? x.textContent.trim() : null
})

/** The television's toast within `ms`, or null when none showed. */
async function tvToast(page, ms) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    const t = await toastNow(page)
    if (t) return t
    await page.waitForTimeout(100)
  }
  return null
}

const online = async (base, id) => !!((await api(base, '/api/devices')).body.devices || []).find((x) => x.id === id && x.online)

const stateOf = async (base, id) => {
  const d = ((await api(base, '/api/devices')).body.devices || []).find((x) => x.id === id)
  return d && d.state ? { status: d.state.status, item: d.state.item ? String(d.state.item.id) : null } : { status: 'none', item: null }
}

/** The Kumanda layer at its address, inside the running page (no reload: the phone's stream goes on). */
async function layerByAddress(page) {
  await page.evaluate(() => {
    history.pushState({}, '', '/kumanda')
    dispatchEvent(new PopStateEvent('popstate'))
  })
  await page.waitForSelector('.remote .ui-plate .ui-where', { timeout: 20000 })
}

run('take-words: the television names who took its channel; a plain Durdur stays silent', async ({ base }) => {
  await idleRelay(base)
  const browser = await launch()
  const tv = await openTv(browser, base, { floor: false, name: 'tv' })
  const tvId = await waitFor(() => deviceId(tv.page, 'tv'), (id) => !!id, { what: 'the television id' })
  const phone = await openPhonePlayer(browser, base, '/')
  const phoneId = await waitFor(() => deviceId(phone.page, 'phone'), (id) => !!id, { what: 'the phone id' })
  await waitFor(() => online(base, phoneId), (on) => on, { what: 'the phone connected' })
  const { group, channel } = await otherChannel(base, null)
  const tvPlays = async () => {
    await playOn(base, tvId, { channelId: channel.id })
    await until(() => playerState(tv.page), (s) => !!s && s.state === 'playing', { timeout: 40000, every: 250, what: 'the television playing' })
    await waitFor(() => stateOf(base, tvId), (s) => s.status === 'playing', { timeout: 20000, every: 300, what: 'the television reporting it' })
  }

  // 1. The phone plays the same channel itself, then Durdur.
  await tvPlays()
  await phone.page.goto(`${base}/kanallar?group=${encodeURIComponent(group.id)}&engine=hlsjs`)
  const row = `.ui-row[data-key="live:${channel.id}"] .ui-row-main`
  await phone.page.waitForSelector(row, { timeout: 20000 })
  await phone.page.locator(row).first().click()
  // The phone asks first (the television plays something else) or plays at once.
  await startHere(phone.page)
  await waitFor(() => stateOf(base, phoneId), (s) => s.status === 'playing' && s.item === channel.id, { timeout: 40000, every: 500, what: 'the phone playing the same channel' })
  await layerByAddress(phone.page)
  const where = await waitFor(async () => (await phone.page.locator('.ui-plate .ui-where').first().textContent()).trim(), (w) => w === 'Televizyonda açık', { timeout: 10000, every: 250, what: 'the plate aiming at the television' })
  expect(where === 'Televizyonda açık', `both play it; the phone's plate aims at the television ("${where}")`)
  await phone.page.locator('.remote .ui-keys .ui-key', { hasText: 'Durdur' }).click()
  const plain = await tvToast(tv.page, 5000)
  await waitFor(() => stateOf(base, tvId), (s) => s.status !== 'playing', { timeout: 10000, what: 'the television stopped' })
  expect(plain === null, `Durdur stopped the television, which said nothing (${JSON.stringify(plain)})`)
  expect((await stateOf(base, phoneId)).status === 'playing', 'the phone still plays')
  await api(base, '/api/control', { method: 'POST', body: { action: 'stop', device: phoneId } })
  await waitFor(() => stateOf(base, phoneId), (s) => s.status === 'idle' || s.status === 'none', { timeout: 20000, every: 500, what: 'the phone idle' })
  await waitFor(() => toastNow(tv.page), (t) => t === null, { what: 'no toast on the television', timeout: 10000 })

  // 2. "Telefona al" from an idle phone.
  await tvPlays()
  await toKumanda(phone.page)
  await phone.page.waitForSelector('.remote .ui-plate .ui-where', { timeout: 20000 })
  await phone.page.getByRole('button', { name: 'Telefona al' }).click()
  const taken = await tvToast(tv.page, 30000)
  expect(taken === 'Yayın telefona alındı', `"Telefona al": the television says "${taken}"`)
  await waitFor(() => stateOf(base, phoneId), (s) => s.status === 'playing' && s.item === channel.id, { timeout: 20000, every: 500, what: 'the phone playing it' })

  // 2b. The television takes the stream itself (as a voice command does) while the phone plays it
  //     in the strip: the phone says it went to the television (SPEC 3.1), not "başka ekranda".
  await toTabs(phone.page)
  await phone.page.waitForSelector('.strip.strip--here', { timeout: 8000 })
  const heardTv = []
  await phone.page.exposeFunction('__heardTv', (t) => heardTv.push(t))
  await phone.page.evaluate(() => {
    let last = null
    new MutationObserver(() => {
      const t = document.querySelector('.ui-toast-text')
      const text = t ? t.textContent.trim() : null
      if (text && text !== last) window.__heardTv(text)
      last = text
    }).observe(document.body, { childList: true, subtree: true, characterData: true })
  })
  const next = await otherChannel(base, channel.id, { group: group.id })
  await playOn(base, tvId, { channelId: next.channel.id })
  await waitFor(() => heardTv.length, (n) => n > 0, { timeout: 20000, every: 250, what: 'a line on the phone' })
  await phone.page.waitForTimeout(1500)
  expect(heardTv[0] === 'Yayın televizyona geçti' && heardTv.length === 1, `the television took it while the phone played it in the strip: the phone says "${heardTv.join('", "')}"`)
  await api(base, '/api/control', { method: 'POST', body: { action: 'stop', device: phoneId } })
  await phone.context.close()

  // 3. A computer starts an episode while the channel plays under the television's browse screen.
  const desk = await openTv(browser, base, { shell: null, query: 'as=desktop', floor: false, name: 'computer' })
  const deskId = await waitFor(() => deviceId(desk.page, 'desktop'), (id) => !!id, { what: 'the computer id' })
  await tvPlays()
  await press(tv.page, 'Back')
  await waitFor(() => playerState(tv.page), (s) => s === null, { what: 'the browse screen', timeout: 5000 })
  await waitFor(() => online(base, deskId), (on) => on, { what: 'the computer connected' })
  // The line of step 2 may still be up: the next one must be told apart from it.
  await waitFor(() => toastNow(tv.page), (t) => t === null, { what: 'no toast on the television', timeout: 10000 })
  const shows = (await api(base, '/api/series?limit=60')).body.items
  const series = (await api(base, `/api/series/${shows[Math.floor(Math.random() * shows.length)].id}`)).body
  const episodes = series.seasons[0].episodes
  const episode = episodes[Math.floor(Math.random() * episodes.length)]
  const label = `S${String(series.seasons[0].season).padStart(2, '0')} B${String(episode.episode).padStart(2, '0')}`
  await api(base, '/api/play', { method: 'POST', body: { episodeId: episode.id, ext: episode.ext, name: series.name, label, seriesId: series.id, device: deskId, launch: false, warm: false } })
  const said = await tvToast(tv.page, 15000)
  // The series name is a catalogue name: only whether it was used is printed.
  const shown = said ? said.split(series.name).join('<dizi>') : said
  expect(said === `${series.name} ${label} başka ekranda açıldı`, `the toast names the episode as the computer reports it ("${shown}")`)

  await api(base, '/api/control', { method: 'POST', body: { action: 'stop', device: deskId } })
  await api(base, '/api/control', { method: 'POST', body: { action: 'stop', device: tvId } })
  await desk.context.close()
  await tv.context.close()

  // 4. "Telefona al" from one phone while another plays on its player: that one folds the player
  //    it has nothing left in, and says once where its channel went.
  await idleRelay(base)
  const holder = await openPhonePlayer(browser, base, `/kanallar?group=${encodeURIComponent(group.id)}`)
  await holder.page.waitForSelector(row, { timeout: 20000 })
  await holder.page.locator(row).first().click()
  await startHere(holder.page)
  await holder.page.waitForFunction(() => document.getElementById('video').currentTime > 1.5, null, { timeout: 30000 })
  const heard = []
  await holder.page.exposeFunction('__heard', (t) => heard.push(t))
  await holder.page.evaluate(() => {
    let last = null
    new MutationObserver(() => {
      const t = document.querySelector('.ui-toast-text')
      const text = t ? t.textContent.trim() : null
      if (text && text !== last) window.__heard(text)
      last = text
    }).observe(document.body, { childList: true, subtree: true, characterData: true })
  })
  const taker = await openPhonePlayer(browser, base, '/')
  await taker.page.waitForSelector('.strip[data-strip="elsewhere"]', { timeout: 15000 })
  await taker.page.locator('.strip[data-strip="elsewhere"] .strip-body').click()
  await taker.page.getByRole('button', { name: 'Telefona al' }).click()
  await taker.page.waitForSelector('.player--stack', { timeout: 20000 })
  const folded = await waitFor(
    () => holder.page.evaluate(() => ({ path: location.pathname, src: document.getElementById('video').getAttribute('src') })),
    (x) => x.path !== '/izle' && !x.src,
    { timeout: 15000, every: 250, what: 'the first phone folding its player' },
  ).catch(async () => holder.page.evaluate(() => ({ path: location.pathname, src: document.getElementById('video').getAttribute('src') })))
  await holder.page.waitForTimeout(1500)
  expect(folded.path !== '/izle' && !folded.src, `the first phone stops and leaves its empty player (${folded.path})`)
  const named = heard.filter((t) => / başka ekranda açıldı$/.test(t))
  expect(named.length === 1 && named[0].indexOf(channel.name) === 0, `and says once where its channel went ("${heard.join('", "')}")`)
  await api(base, '/api/control', { method: 'POST', body: { action: 'stop', device: await deviceId(taker.page, 'phone') } })
  noConsoleErrors()
  await browser.close()
})
