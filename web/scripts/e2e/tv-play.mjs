// Television player, starting: (a) the app is open and a play request arrives; (b) the request
// arrives first and the app is opened after it. Both must play with no key pressed.
//
//   node scripts/e2e/tv-play.mjs --url http://localhost:8890
//
// (a) /tv is open, POST /api/play {"query":"beinsport 1 raw"}: within 5 s currentTime advances and
//     the banner names the channel and its version.
// (b) the television page is closed, POST /api/play for that television, then /tv is opened in the
//     same browser profile (same device id): it plays the waiting command by itself.
// Runs in current Chrome without the Chromium 53 floor: Chrome has no MPEG-TS player of its own, so
// the player falls back to mpegts.js here, which the floor simulation cannot run. The television's
// own player path is not exercised by this script.
import { api, deviceId, expect, launch, openTv, press, run } from './lib.mjs'
import { pictureMoves, playerState, playOn, until } from './tv-player-lib.mjs'

run('television player: plays a request that arrives while open, and one that arrived before', async ({ base }) => {
  const browser = await launch()
  const tv = await openTv(browser, base, { floor: false })
  const id = await deviceId(tv.page, 'tv')
  expect(!!id, `the television registered (${id})`)
  // The event stream is open once the shell said hello; give it a moment.
  await tv.page.waitForTimeout(1000)

  // --- (a) ---
  const asked = Date.now()
  const answer = await playOn(base, id, { query: 'beinsport 1 raw' })
  expect(answer.delivered === true, `the command reached the television (answered in ${Date.now() - asked} ms)`)
  const moved = await pictureMoves(tv.page, { seconds: 0.5, timeout: 8000 })
  const firstPicture = moved < 0 ? -1 : Date.now() - asked - 500
  expect(moved >= 0 && Date.now() - asked <= 5000 + 500, `(a) the picture advanced 0.5 s within 5 s of the request (picture after about ${firstPicture} ms)`)
  const a = await until(() => playerState(tv.page), (s) => !!s && s.state === 'playing' && s.banner && !!s.name, { what: 'the banner', timeout: 3000 })
  const wanted = `${answer.playing.name}${answer.playing.label ? ` ${answer.playing.label}` : ''}`
  expect(a.value.name === wanted, `(a) the banner names "${a.value.name}" (asked: "${wanted}")`)
  expect(/^Sesli komutla açıldı, [\d,]+ saniyede$/.test(a.value.how || ''), `(a) the provenance line says "${a.value.how}"`)
  console.log(`  ..  engine ${a.value.engine}, token ${a.value.token}, reloads ${a.value.reloads}`)

  // The banner stays 4 s after the picture came; the switcher closes after 6 s without a key.
  // The provenance line gives the time from the command to the first picture.
  const firstFrameAt = asked + Math.round(parseFloat(a.value.how.replace(/^.*, /, '').replace(',', '.')) * 1000)
  await until(() => playerState(tv.page), (s) => !!s && !s.banner, { what: 'the banner gone', timeout: 8000, every: 50 })
  const shownFor = Date.now() - firstFrameAt
  expect(shownFor >= 3800 && shownFor <= 4800, `(a) the banner went away by itself ${shownFor} ms after the first picture`)
  await press(tv.page, 'ArrowDown')
  const sw = await until(() => playerState(tv.page), (s) => !!s && s.switcher === 'channels', { what: 'the switcher', timeout: 3000 })
  expect(sw.value.banner, 'the banner is up while the switcher is open')
  const swClosed = await until(() => playerState(tv.page), (s) => !!s && !s.switcher, { what: 'the switcher closed', timeout: 9000, every: 100 })
  expect(swClosed.ms >= 5800 && swClosed.ms <= 7000, `the switcher closed by itself ${swClosed.ms} ms after the last key`)

  // --- (b) ---
  await tv.page.close()
  await new Promise((r) => setTimeout(r, 1500))
  // A channel with a programme on now, so the banner's guide row can be checked too.
  const channels = (await api(base, '/api/channels?limit=60')).body.items
  let other = null
  let programme = null
  for (const c of channels) {
    if (c.id === answer.playing.id || c.variants.some((v) => String(v.id).endsWith('404'))) continue
    const list = (await api(base, `/api/epg/${c.preferred}`)).body.programmes || []
    const now = list.find((x) => x.start <= Date.now() && x.end > Date.now() + 60000)
    if (now) {
      other = c
      programme = now
      break
    }
  }
  expect(!!other, `a second channel to ask for, with a programme on now (${other && other.name})`)
  const waiting = await playOn(base, id, { channelId: other.id })
  expect(waiting.delivered === false, '(b) the command waits: the television is not connected')
  const opened = Date.now()
  const page = await tv.context.newPage()
  await page.goto(`${base}/tv?shell=test`)
  const moved2 = await pictureMoves(page, { seconds: 0.5, timeout: 15000 })
  expect(moved2 >= 0, `(b) the picture advanced without a key press, about ${Date.now() - opened - 500} ms after the page opened`)
  const b = await until(() => playerState(page), (s) => !!s && s.state === 'playing', { what: 'playing', timeout: 3000 })
  expect(b.value.item === other.id, `(b) it plays the waiting channel (${b.value.item})`)
  expect(/^Sesli komutla açıldı/.test(b.value.how || ''), `(b) the provenance line says "${b.value.how}"`)
  const guide = await page.evaluate(() => {
    const e = document.querySelector('.player-now')
    return e ? e.textContent.replace(/\s+/g, ' ').trim() : null
  })
  expect(!!guide && guide.indexOf(programme.title) >= 0, `(b) the banner's last row shows the programme on now ("${guide}")`)

  // webOSRelaunch (the app brought to the front again by the voice assistant) opens the event
  // stream anew, which is how a waiting command reaches an app whose stream only looked open.
  let streams = 0
  page.on('request', (r) => {
    if (/\/api\/events/.test(r.url())) streams += 1
  })
  await page.waitForTimeout(3500)
  await page.evaluate(() => document.dispatchEvent(new CustomEvent('webOSRelaunch', { detail: { from: 'test' } })))
  const reopened = await until(async () => streams, (n) => n >= 1, { what: 'a new event stream', timeout: 3000 })
  expect(true, `webOSRelaunch opened the event stream again (${reopened.ms} ms)`)
  await browser.close()
})
