// Television player, versions and engines: a version that does not open, a channel that does not
// open at all, the address switch for the engine and the diagnostics line.
//
//   node scripts/e2e/tv-versions.mjs --url http://localhost:8890
//
// 1. A channel asked for in a version that does not open (the demo's dead entries end in 404) plays
//    another one and says so once: "{istenen} açılmadı, {açılan} açıldı"; the banner names the
//    version that opened.
// 2. A channel whose versions all fail shows "Bu kanal şu an açılmıyor" with "Tamam yeniden dene".
// 3. /tv?engine=mse: the yellow key shows the diagnostics line, which names mpegts.js "adresle seçildi".
// 4. /tv?engine=native with the Chromium 53 floor: Chrome has no MPEG-TS player of its own, so the
//    forced native engine must end in the calm failed row, with no exception (and no fallback).
// The channels are found at run time; none is named here.
import { api, deviceId, domCounts, expect, launch, openTv, press, run } from './lib.mjs'
import { pictureMoves, playerState, playOn, until } from './tv-player-lib.mjs'

const dead = (v) => String(v.id).endsWith('404')

async function allChannels(base) {
  const out = []
  let total = Infinity
  while (out.length < total) {
    const page = (await api(base, `/api/channels?offset=${out.length}&limit=500`)).body
    total = page.total
    if (!page.items.length) break
    out.push(...page.items)
  }
  return out
}

run('television player: a version that does not open, a channel that does not open, engine switch', async ({ base }) => {
  const channels = await allChannels(base)
  const mixed = channels.find((c) => c.variants.some(dead) && c.variants.some((v) => !dead(v)))
  const gone = channels.find((c) => c.variants.length && c.variants.every(dead))
  expect(!!mixed, 'the catalogue has a channel with a version that does not open and one that does')
  expect(!!gone, 'the catalogue has a channel none of whose versions open')

  const browser = await launch()
  const tv = await openTv(browser, base, { floor: false })
  const id = await deviceId(tv.page, 'tv')
  await tv.page.waitForTimeout(1000)

  // --- 1. fallback version ---
  const wanted = mixed.variants.find(dead)
  await playOn(base, id, { channelId: mixed.id, variantId: wanted.id })
  expect((await pictureMoves(tv.page, { timeout: 15000 })) >= 0, 'the channel plays although the version asked for does not open')
  const told = await until(() => playerState(tv.page), (s) => !!s && !!s.toast && / açılmadı, .+ açıldı$/.test(s.toast), { what: 'the fallback line', timeout: 6000 })
  const opened = mixed.variants.find((v) => String(v.id) === told.value.variant)
  expect(!!opened && !dead(opened), `the player now names version ${told.value.variant} (${opened && opened.label})`)
  expect(told.value.toast === `${wanted.label} açılmadı, ${opened.label} açıldı`, `the line says "${told.value.toast}"`)
  expect(told.value.name === `${mixed.name} ${opened.label}`, `the banner names the version that opened ("${told.value.name}")`)

  // --- 2. dead channel ---
  await playOn(base, id, { channelId: gone.id })
  const failed = await until(() => playerState(tv.page), (s) => !!s && s.state === 'failed', { what: 'the failed row', timeout: 20000 })
  console.log(`  ..  the failed row came ${failed.ms} ms after the request`)
  expect(failed.value.row === 'Bu kanal şu an açılmıyor', `the row says "${failed.value.row}"`)
  const hint = await tv.page.evaluate(() => (document.querySelector('.hint') || { textContent: '' }).textContent.replace(/\s+/g, ''))
  expect(hint === 'Tamamyenidendene', 'the hint says "Tamam yeniden dene"')
  await browser.close()

  // --- 3. ?engine=mse and the yellow key ---
  const b2 = await launch()
  const mse = await openTv(b2, base, { floor: false, query: 'engine=mse' })
  const idMse = await deviceId(mse.page, 'tv')
  await mse.page.waitForTimeout(1000)
  await playOn(base, idMse, { query: 'beinsport 1 raw' })
  expect((await pictureMoves(mse.page, { timeout: 10000 })) >= 0, '?engine=mse plays')
  await press(mse.page, 'Yellow')
  const details = await until(() => mse.page.evaluate(() => {
    const e = document.querySelector('[data-details]')
    return e ? e.textContent : null
  }), (t) => !!t, { what: 'the diagnostics line', timeout: 3000 })
  expect(details.value === 'Bam’ın oynatıcısı, adresle seçildi', `the diagnostics line says "${details.value}"`)
  await press(mse.page, 'ArrowDown')
  await until(() => playerState(mse.page), (s) => !!s && s.switcher === 'channels', { what: 'the switcher' })
  await mse.page.waitForTimeout(600)
  const counts = await domCounts(mse.page)
  expect(counts.elements <= 400 && counts.media === 1, `with the switcher open: ${counts.elements} elements (max 400), ${counts.media} media element`)
  await b2.close()

  // --- 4. ?engine=native under the floor ---
  const b3 = await launch()
  const nat = await openTv(b3, base, { query: 'engine=native' })
  const idNat = await deviceId(nat.page, 'tv')
  await nat.page.waitForTimeout(1000)
  await playOn(base, idNat, { query: 'beinsport 1 raw' })
  const natFailed = await until(() => playerState(nat.page), (s) => !!s && s.state === 'failed', { what: 'the failed row', timeout: 10000 })
  expect(natFailed.value.engine === 'native' && natFailed.value.row === 'Bu yayın bu ekranda açılamıyor', `forced native in Chrome: "${natFailed.value.row}" (engine ${natFailed.value.engine})`)
  expect(nat.exceptions.length === 0, `no page exceptions under the floor (${nat.exceptions.join(' | ')})`)
  await b3.close()
})
