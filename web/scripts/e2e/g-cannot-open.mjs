// Gate "cannot-open": a film or a channel that cannot open ends in a plain sentence on the
// television with what Tamam does, not in "Açılıyor" and a reload every 15 s for ever.
//
//   node scripts/e2e/g-cannot-open.mjs --url http://localhost:8880
//
// The demo provider serves every film and every working version, so the failures are made in the
// browser, at the page's own requests (the server itself is not changed):
//   1. A film the server refuses with 502, as it does when the provider has no working copy (dead
//      links are common). The <video> element cannot read that answer; the player must find out,
//      try a few times, and say "Bu film şu an açılmıyor" with "Tamam yeniden dene".
//   2. Tamam tries again; this time the server answers 507 with its own sentence (its disk is full):
//      no retry changes that, so the sentence shows at once.
//   3. Tamam again; now the server serves bytes that are no video: twice no picture although the
//      server served it, so "Bu film bu ekranda açılamıyor".
//   4. A channel the server delivers but of which this set shows no picture (here: bytes that are no
//      video, on every version): the player tries the channel's other version by its own address
//      (/live/e/<version>), then says "Bu yayın bu ekranda açılamıyor". The channel is one with two
//      versions (one when the catalogue has none with two), picked at run time.
// The page's console lines for the refusals this gate makes itself are left out of the check; any
// other console error still fails it.
import { api, deviceId, expect, launch, openTv, press, run } from './lib.mjs'
import { deviceOf, noConsoleErrors } from './gate-lib.mjs'
import { playerState, playOn, until } from './tv-player-lib.mjs'

const json = (status, error) => ({ status, contentType: 'application/json; charset=utf-8', body: JSON.stringify({ error }) })

/** Leaves out of a page's unexpected console lines the refusals this gate makes itself. */
function forgetDesigned(opened, path, statuses) {
  const designed = (line) => line.indexOf(path) >= 0 && statuses.some((s) => line.indexOf(`status of ${s}`) >= 0)
  const kept = opened.unexpected.filter((line) => !designed(line))
  opened.unexpected.splice(0, opened.unexpected.length, ...kept)
}

/** A channel with two versions (else one), all working (no "404" dead entries of the demo), none resting. */
async function smallChannel(base) {
  const groups = (await api(base, '/api/groups?kind=live')).body.groups.filter((g) => !g.hidden && !g.abroad)
  let single = null
  for (const g of groups) {
    const items = (await api(base, `/api/channels?group=${encodeURIComponent(g.id)}&limit=60`)).body.items
    const fine = items.filter((c) => c.variants.every((v) => !v.resting && !String(v.id).endsWith('404')))
    const two = fine.find((c) => c.variants.length === 2)
    if (two) return two
    if (!single) single = fine.find((c) => c.variants.length === 1) || null
  }
  return single
}

/** Bytes that are no video at all. */
function noise(size) {
  const bytes = Buffer.alloc(size)
  for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 7919) % 251
  return bytes
}

/** The states the player screen went through, until `done` or the timeout. */
async function watchStates(page, done, timeout) {
  const seen = []
  const started = Date.now()
  let last = null
  while (Date.now() - started < timeout) {
    last = await playerState(page)
    const key = last ? `${last.state}${last.row ? ` "${last.row}"` : ''}` : 'no player'
    if (seen[seen.length - 1] !== key) seen.push(key)
    if (last && done(last)) return { value: last, ms: Date.now() - started, seen }
    await page.waitForTimeout(250)
  }
  return { value: last, ms: -1, seen }
}

run('Cannot open: a film or channel that cannot open ends in a message, not endless Açılıyor', async ({ base }) => {
  const browser = await launch()

  // --- 1. a film the server refuses (502) ---
  const tv = await openTv(browser, base, { name: 'tv film' })
  let refusal = json(502, 'Sağlayıcıdan içerik alınamadı')
  await tv.context.route((url) => url.pathname.startsWith('/vod/'), (route) => route.fulfill(refusal))
  const requests = []
  tv.page.on('request', (r) => {
    if (new URL(r.url()).pathname.startsWith('/vod/')) requests.push(Date.now())
  })
  const id = await deviceId(tv.page, 'tv')
  await tv.page.waitForTimeout(1000)
  const movie = (await api(base, '/api/movies?offset=0&limit=1')).body.items[0]
  await playOn(base, id, { movieId: movie.id })
  const film = await watchStates(tv.page, (s) => s.state === 'failed', 60000)
  console.log(`  ..  film: ${film.seen.join(' > ')}`)
  expect(film.ms >= 0, `the film ends in the failed state (${film.ms} ms after the request), not in "Açılıyor"`)
  expect(film.value.row === 'Bu film şu an açılmıyor', `the row says "${film.value.row}"`)
  const hint = await tv.page.evaluate(() => (document.querySelector('.hint') || { textContent: '' }).textContent.replace(/\s+/g, ' ').trim())
  expect(/^Tamam\s*yeniden dene$/.test(hint), `with what Tamam does: "${hint}"`)
  expect(requests.length <= 4, `a few attempts, then none (${requests.length} requests for the film)`)
  const count = requests.length
  // Longer than the next step of the back-off (8 s): a retry left running would ask again.
  await tv.page.waitForTimeout(20000)
  expect(requests.length === count, `no further attempt in 20 s while the sentence shows (${requests.length - count} more)`)
  const reported = await deviceOf(base, id)
  expect(!!reported && !!reported.state && reported.state.status === 'error', `phones see the television's error, not "Açılıyor" (${reported && reported.state && reported.state.status})`)

  // --- 2. Tamam tries again; the server answers with its own sentence ---
  refusal = json(507, 'Film bu sunucunun diskine yazılamıyor')
  await press(tv.page, 'Enter')
  const again = await watchStates(tv.page, (s) => s.state === 'failed' && s.row !== 'Bu film şu an açılmıyor', 30000)
  console.log(`  ..  after Tamam: ${again.seen.join(' > ')}`)
  expect(again.ms >= 0 && again.value.row === 'Film bu sunucunun diskine yazılamıyor', `Tamam tried again and the server's sentence shows (${again.ms} ms): "${again.value && again.value.row}"`)

  // --- 3. Tamam again; the server serves bytes this set cannot play ---
  refusal = { status: 200, contentType: 'video/mp4', body: noise(64 * 1024) }
  await press(tv.page, 'Enter')
  const garbled = await watchStates(tv.page, (s) => s.state === 'failed' && s.row !== 'Film bu sunucunun diskine yazılamıyor', 60000)
  console.log(`  ..  served but not playable: ${garbled.seen.join(' > ')}`)
  expect(garbled.ms >= 0 && garbled.value.row === 'Bu film bu ekranda açılamıyor', `served twice without a picture: "${garbled.value && garbled.value.row}" (${garbled.ms} ms)`)
  forgetDesigned(tv, '/vod/', [502, 507])
  await tv.context.close()

  // --- 4. a channel of which this set shows no picture ---
  const channel = await smallChannel(base)
  expect(!!channel, `a channel with ${channel && channel.variants.length} version(s), all working`)
  // A desktop browser plays live through mpegts.js, which never runs on Chromium 53: no floor here.
  const tv2 = await openTv(browser, base, { floor: false, name: 'tv channel' })
  const asked = []
  const junk = noise(256 * 1024)
  await tv2.context.route((url) => /^\/live\//.test(url.pathname), (route) => {
    asked.push(new URL(route.request().url()).pathname)
    route.fulfill({ status: 200, contentType: 'video/mp2t', body: junk })
  })
  const id2 = await deviceId(tv2.page, 'tv')
  await tv2.page.waitForTimeout(1000)
  const started = await playOn(base, id2, { channelId: channel.id })
  const live = await watchStates(tv2.page, (s) => s.state === 'failed', 90000)
  console.log(`  ..  channel: ${live.seen.join(' > ')}; stream requests ${asked.join(', ')}`)
  expect(live.ms >= 0, `the channel ends in the failed state (${live.ms} ms after the request), not in "Açılıyor"`)
  expect(live.value.row === 'Bu yayın bu ekranda açılamıyor', `the row says "${live.value.row}" (reloads ${live.value.reloads})`)
  if (channel.variants.length === 2) {
    // The server opened the version asked for; the player then moves on to the other one.
    const other = channel.variants.find((v) => v.id !== started.playing.variantId)
    expect(asked.some((path) => path === `/live/e/${other.id}.ts`), `the other version was tried by its own address (/live/e/${other.id}.ts)`)
  }
  const hint2 = await tv2.page.evaluate(() => (document.querySelector('.hint') || { textContent: '' }).textContent.replace(/\s+/g, ' ').trim())
  expect(/^Tamam\s*yeniden dene$/.test(hint2), `with what Tamam does: "${hint2}"`)
  await api(base, '/api/control', { method: 'POST', body: { action: 'stop', device: id2 } })
  noConsoleErrors()
  await browser.close()
})
