// Gate "version-handoff": a phone hands the channel it watches over to the television ("TV'de aç") and
// stops, as the phone's player does once the television has the command. The television already knows
// it cannot play the phone's version, so it asks for another version by that version's own address
// within a second or two, while the server still counts the phone as watching for a few seconds after
// its last request. Nobody watches any more: the television must end up playing another version by
// itself, never on "Bu yayın bu ekranda açılamıyor" or "... başka ekranda açıldı".
//   1. the phone's page closes at once;
//   2. the phone is stopped (its page stays open, idle) a moment after the television moved to another
//      version, and that very move gets no answer: the television's network is gone for 3 s, event
//      stream included. When it asks again, the phone's packager was fetched within the phone window
//      and nothing else is on that version: a phone that stopped a moment ago, so it waits that window
//      out and plays the version it moved to with the same token, and still plays it later;
//   3. as 2 with the phone not stopped: a phone that watches on is a screen surely on that version,
//      so the television says the phone has the channel, asks for nothing more, and the phone plays on;
//   4. no cut: the phone is stopped by a command a second after the hand-over (its page stays open), the
//      server refuses the television's move while it still counts the phone (409), and the television
//      is hidden a second later, before it asked again, and shown 5 s later: nobody is on the phone's
//      version any more, so it plays the version it moved to with the same token;
//   5. as 4, shown again after 1.5 s, while the phone's packager still counts: the server, which knows
//      the television's token, refuses its version once more and lets it in after the phone window.
//   6. the phone's own "TV'ye gönder": the phone plays on until the television shows a picture, so it
//      never stops by itself here. Handing over says the television may move the channel: its first
//      request for another version is answered, it plays that version, the phone's picture moved until
//      then and its strip then shows the television's.
//
//   node scripts/e2e/g-version-handoff.mjs --url http://localhost:8880
//
// The demo serves every version, so "cannot play" is made in the television's browser: its requests
// for the channel's address and for the versions it cannot play still reach the server from Node, with
// the same address and token, while the browser gets bytes that are no video. The channel (two or more
// working versions, near the top of its group) is picked at run time. Chrome plays MPEG-TS only through
// mpegts.js, which never runs on Chromium 53: no floor here. Console lines for the requests the network
// cut of 2 and 3 makes fail are left out of the check.
import { api, deviceId, expect, launch, openTv, run } from './lib.mjs'
import { idleRelay, noConsoleErrors, openPhonePlayer, relay, setHidden, startHere } from './gate-lib.mjs'
import { playerState, playOn, until, watchRelay } from './tv-player-lib.mjs'

/** The television's requests the network cut of legs 2 and 3 makes fail. */
const CUT = /\/(live|hls)\/|\/api\/(stream\/check|relay\/status|channels)|\/ping\.png/
const CUT_MS = 3000
/** How long after the television's move the phone of leg 2 is stopped: within the cut, so its packager is fresh when the television asks again. */
const STOP_AFTER_MOVE_MS = 2500
/** The server counts a phone this long after its last request (docs/api.md, rule 2). */
const PHONE_WINDOW_S = 6

/** A channel with two or more versions, all working and none resting, among the first rows of a home group. */
async function channelWithVersions(base) {
  const groups = (await api(base, '/api/groups?kind=live')).body.groups.filter((g) => !g.hidden && !g.abroad)
  for (const g of groups) {
    const items = (await api(base, `/api/channels?group=${encodeURIComponent(g.id)}&limit=8`)).body.items
    const found = items.find((c) => c.variants.length >= 2 && c.variants.every((v) => !v.resting && !String(v.id).endsWith('404')))
    if (found) return { group: g, channel: found }
  }
  return { group: null, channel: null }
}

/** Bytes that are no video at all. */
function noise(size) {
  const bytes = Buffer.alloc(size)
  for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 7919) % 251
  return bytes
}

function phoneState(page) {
  return page.evaluate(() => {
    const e = document.querySelector('[data-player]')
    return e ? { state: e.getAttribute('data-player'), text: e.textContent.replace(/\s+/g, ' ').trim() } : null
  })
}

/** Resolves once the phone's picture has moved by `seconds`. */
async function phonePlays(page, seconds = 1, timeout = 20000) {
  let first = null
  return until(
    () => page.evaluate(() => {
      const v = document.getElementById('video')
      return { t: v.currentTime, r: v.readyState, p: v.paused }
    }),
    (v) => {
      if (v.r < 2 || v.p) {
        first = null
        return false
      }
      if (first === null) first = v.t
      return v.t - first >= seconds
    },
    { what: 'the phone picture to move', timeout, every: 200 },
  )
}

/** Leaves out the console lines of the requests the network cut made fail. */
function forgetCut(opened) {
  const made = (line) => line.indexOf('ERR_INTERNET_DISCONNECTED') >= 0 || (line.indexOf('ERR_FAILED') >= 0 && CUT.test(line))
  const kept = opened.unexpected.filter((line) => !made(line))
  opened.unexpected.splice(0, opened.unexpected.length, ...kept)
}

/** The versions the relay feeds to somebody right now. */
async function fed(base) {
  return (await relay(base)).live.filter((s) => s.viewers > 0 && s.state !== 'closed').map((s) => s.key)
}

run('Version hand-over: the phone hands its channel to a television that cannot play its version, and stops', async ({ base }) => {
  await idleRelay(base)
  const { group, channel } = await channelWithVersions(base)
  expect(!!channel, `a channel with ${channel && channel.variants.length} working versions (group "${group && group.name}")`)
  const browser = await launch()

  // --- the television, and what it cannot play ---
  const tv = await openTv(browser, base, { floor: false, name: 'tv hand-over' })
  const junk = noise(256 * 1024)
  const cannot = new Set()
  const walks = []
  /**
   * `cutOnMove`: the television's first request for a version's own address (other than one it cannot
   * play) never reaches the server and its browser goes offline for CUT_MS from then (`onMove` runs).
   * `checks`: the packager's idle seconds on `bad` when the television's checks were answered after the cut.
   */
  const c = { cutOnMove: false, cut: false, moved: null, onMove: null, bad: null, checks: [], refused: null }
  tv.page.on('response', (res) => {
    const path = new URL(res.url()).pathname
    const version = /^\/live\/e\/(\d+)\.ts$/.exec(path)
    if (version && !cannot.has(Number(version[1]))) walks.push({ version: Number(version[1]), status: res.status(), at: Date.now() })
    if (version && !cannot.has(Number(version[1])) && res.status() === 409 && c.refused) {
      const refused = c.refused
      c.refused = null
      refused()
    }
  })
  await tv.context.route((url) => CUT.test(url.pathname), (route) => {
    const url = new URL(route.request().url())
    const version = /^\/live\/e\/(\d+)\.ts$/.exec(url.pathname)
    if (version && c.cutOnMove && c.moved === null && !cannot.has(Number(version[1]))) {
      c.moved = Number(version[1])
      c.cut = true
      tv.context.setOffline(true).catch(() => {})
      setTimeout(() => {
        c.cut = false
        tv.context.setOffline(false).catch(() => {})
      }, CUT_MS)
      if (c.onMove) c.onMove()
      return route.abort()
    }
    if (c.cut) return route.abort()
    if (url.pathname === '/api/stream/check' && c.moved !== null && c.bad !== null) {
      // What the television can read when this check is answered: how long ago a phone fetched the packager.
      return relay(base).then((st) => {
        const p = st.hls.filter((h) => h.entryId === c.bad)[0]
        c.checks.push(p ? p.idleSeconds : null)
      }, () => {}).then(() => route.continue()).then(() => {}, () => {})
    }
    if (!/^\/live\//.test(url.pathname)) return route.continue().then(() => {}, () => {})
    if (url.pathname.startsWith('/live/c/') || (version && cannot.has(Number(version[1])))) {
      // The server sees the very request; the browser gets no video. What the channel's address opens
      // is a version this television cannot play.
      const stop = new AbortController()
      fetch(url.toString(), { signal: stop.signal }).then((res) => {
        const entry = Number(res.headers.get('x-bam-entry'))
        if (res.status === 200 && entry) cannot.add(entry)
        setTimeout(() => stop.abort(), 1500)
      }, () => {})
      return route.fulfill({ status: 200, contentType: 'video/mp2t', body: junk })
    }
    return route.continue().then(() => {}, () => {})
  })
  const tvId = await deviceId(tv.page, 'tv')
  await tv.page.waitForTimeout(1000)

  // It learns that: started on the channel, it shows no picture of the version it got and plays another.
  await playOn(base, tvId, { channelId: channel.id })
  const learned = await until(
    () => playerState(tv.page),
    // The version on screen is named a moment after the picture shows.
    (s) => !!s && ((s.state === 'playing' && cannot.size > 0 && !cannot.has(Number(s.variant))) || s.state === 'failed' || s.state === 'taken'),
    { what: 'the television to play another version', timeout: 60000, every: 250 },
  )
  const bad = [...cannot]
  expect(learned.value.state === 'playing' && bad.length === 1 && Number(learned.value.variant) !== bad[0], `the television cannot play version ${bad.join(', ')} and plays ${learned.value.variant} (${learned.value.state})`)
  c.bad = bad[0]
  await api(base, '/api/control', { method: 'POST', body: { action: 'stop', device: tvId } })

  /** A phone watches the channel on the version the television cannot play; resolves its page and request clock. */
  async function phoneWatches() {
    await idleRelay(base)
    const phone = await openPhonePlayer(browser, base, `/kanallar?group=${encodeURIComponent(group.id)}`)
    const clock = { last: 0 }
    phone.page.on('request', (req) => {
      if (/^\/hls\//.test(new URL(req.url()).pathname)) clock.last = Date.now()
    })
    const row = `.ui-row[data-key="live:${channel.id}"] .ui-row-main`
    await phone.page.waitForSelector(row, { timeout: 15000 })
    await phone.page.locator(row).first().click()
    // With another screen on air the phone asks first (SPEC 4.8); its "Telefonda aç" goes ahead.
    await startHere(phone.page, { timeout: 8000 })
    await phonePlays(phone.page, 2)
    const held = (await relay(base)).holding
    expect(held.length === 1 && held[0] === `live:${bad[0]}`, `a phone plays version ${bad[0]}, the one the television cannot play (the server holds ${held.join(', ')})`)
    return { phone, clock, id: await deviceId(phone.page, 'phone') }
  }

  /** The television's state until it plays another version or says something, with the states it went through. */
  async function outcome(what, timeout = 60000) {
    const seen = []
    const end = await until(
      async () => {
        const s = await playerState(tv.page)
        const key = s ? `${s.state}${s.row ? ` "${s.row}"` : ''}` : 'no player'
        if (seen[seen.length - 1] !== key) seen.push(key)
        return s
      },
      (s) => !!s && (s.state === 'failed' || s.state === 'taken' || (s.state === 'playing' && Number(s.variant) !== bad[0])),
      { what, timeout, every: 250 },
    )
    return { s: end.value, seen }
  }

  // --- 1. the hand-over: the television gets the phone's version, the phone's page closes at once ---
  const one = await phoneWatches()
  const watch = watchRelay(base)
  walks.length = 0
  await playOn(base, tvId, { channelId: channel.id, variantId: bad[0] })
  await one.phone.page.close()
  const stoppedAt = Date.now()
  console.log(`  ..  the phone stopped ${Math.round((stoppedAt - one.clock.last) / 100) / 10} s after its last request`)
  const end1 = await outcome('the television to play or say something')
  const asked = walks.map((w) => `${w.version} ${w.status} at +${Math.round((w.at - one.clock.last) / 100) / 10} s`).join(', ')
  console.log(`  ..  television: ${end1.seen.join(' > ')}; other versions asked (after the phone's last request): ${asked || 'none'}`)
  expect(end1.s.state === 'playing' && Number(end1.s.variant) !== bad[0], `alone, the television plays version ${end1.s.variant} (${end1.s.state}${end1.s.row ? ` "${end1.s.row}"` : ''}) ${Math.round((Date.now() - stoppedAt) / 1000)} s after the phone stopped`)
  expect(!end1.seen.some((k) => k.startsWith('failed') || k.startsWith('taken')), `and never said it cannot (${end1.seen.join(' > ')})`)
  const { maxUp } = await watch.stop()
  expect(maxUp <= 1, `never more than one upstream connection (most seen: ${maxUp})`)
  await api(base, '/api/control', { method: 'POST', body: { action: 'stop', device: tvId } })

  // --- 2. and 3. the move gets no answer: the television's network is gone for 3 s ---
  for (const stops of [true, false]) {
    const leg = stops ? '2' : '3'
    const w = await phoneWatches()
    c.moved = null
    c.checks = []
    let stoppedAt2 = 0
    c.onMove = stops
      ? () => setTimeout(() => {
        api(base, '/api/control', { method: 'POST', body: { action: 'stop', device: w.id } }).then(() => { stoppedAt2 = Date.now() }, () => {})
      }, STOP_AFTER_MOVE_MS)
      : null
    c.cutOnMove = true
    await playOn(base, tvId, { channelId: channel.id, variantId: bad[0] })
    await until(async () => c.moved, (m) => m !== null, { what: 'the television to move to another version', timeout: 30000, every: 100 })
    c.cutOnMove = false
    const moved = c.moved
    const token = (await playerState(tv.page)).token
    await until(async () => c.cut, (cut) => !cut, { what: 'the network to come back', timeout: CUT_MS + 5000, every: 50 })
    const end = await outcome(`the television after the cut (leg ${leg})`)
    const lastFetch = Math.round((Date.now() - w.clock.last) / 100) / 10
    console.log(`  ..  ${leg}: television: ${end.seen.join(' > ')}; packager idle at its checks after the cut: ${c.checks.map((x) => (x === null ? 'gone' : `${x} s`)).join(', ') || 'none'}`)
    expect(moved !== bad[0] && c.checks.length > 0 && c.checks[0] !== null && c.checks[0] < PHONE_WINDOW_S,
      `${leg}: the television moved to ${moved}, which got no answer while its network was gone for ${CUT_MS / 1000} s; the phone ${stops ? `was stopped ${((stoppedAt2 - w.clock.last) / 1000).toFixed(1)} s after its last request` : 'watches on'}, and when the television asked again its packager had been fetched ${c.checks[0]} s before (within the phone window)`)
    if (stops) {
      expect(end.s.state === 'playing' && Number(end.s.variant) === moved && end.s.token === token,
        `2: it plays ${moved}, the version it moved to, with the same token, not "Yayın telefona alındı" (${end.s.state}${end.s.row ? ` "${end.s.row}"` : ''})`)
      await tv.page.waitForTimeout(5000)
      const later = await playerState(tv.page)
      const on = await fed(base)
      expect(!!later && later.state === 'playing' && on.length === 1 && on[0] === String(moved), `2: and 5 s later it still plays it (${later && later.state}; the relay feeds ${on.join(', ') || 'nothing'})`)
    } else {
      expect(end.s.state === 'taken', `3: it says "${end.s.row}" (${end.s.state}), at its first check after the cut (${c.checks.length} checks; the phone's last request ${lastFetch} s ago)`)
      const requests = walks.length
      await tv.page.waitForTimeout(5000)
      const moving = await phonePlays(w.phone.page, 3, 10000).then(() => true, () => false)
      const later = await playerState(tv.page)
      expect(moving && !!later && later.state === 'taken' && walks.length === requests, `3: and the phone plays on, while the television asks for nothing more (${later && later.state})`)
    }
    await api(base, '/api/control', { method: 'POST', body: { action: 'stop', device: tvId } })
    await w.phone.page.close()
    forgetCut(tv)
  }

  // --- 4. and 5. no cut: refused while the phone still counts, hidden before it asked again ---
  for (const hiddenFor of [5000, 1500]) {
    const leg = hiddenFor > 2000 ? '4' : '5'
    const h = await phoneWatches()
    walks.length = 0
    let shownAt = 0
    const shown = new Promise((resolve) => {
      c.refused = () => setTimeout(() => {
        setHidden(tv.page, true)
          .then(() => tv.page.waitForTimeout(hiddenFor))
          .then(() => relay(base))
          .then((st) => {
            const p = st.hls.filter((x) => x.entryId === bad[0])[0]
            return setHidden(tv.page, false).then(() => {
              shownAt = Date.now()
              resolve(p ? p.idleSeconds : null)
            })
          })
          .catch(() => resolve(undefined))
      }, 1000)
    })
    await playOn(base, tvId, { channelId: channel.id, variantId: bad[0] })
    await tv.page.waitForTimeout(1000)
    await api(base, '/api/control', { method: 'POST', body: { action: 'stop', device: h.id } })
    const idleAtShow = await Promise.race([shown, new Promise((resolve) => setTimeout(() => resolve('never refused'), 30000))])
    const refusal = walks.filter((x) => x.status === 409)[0]
    const token = (await playerState(tv.page)).token
    expect(!!refusal && idleAtShow !== 'never refused' && idleAtShow !== undefined,
      `${leg}: the phone stopped a second after the hand-over; the server refused the television's move to ${refusal && refusal.version} while it still counted the phone (409), and the television was hidden a second later for ${hiddenFor / 1000} s (shown with the packager fetched ${idleAtShow === null ? '(gone)' : idleAtShow} s before)`)
    const end = await outcome(`the television after it was shown again (leg ${leg})`)
    const asked5 = walks.map((x) => `${x.version} ${x.status} at +${((x.at - shownAt) / 1000).toFixed(1)} s`).join(', ')
    console.log(`  ..  ${leg}: television: ${end.seen.join(' > ')}; other versions asked after it was shown: ${asked5 || 'none'}`)
    expect(end.s.state === 'playing' && Number(end.s.variant) === refusal.version && end.s.token === token,
      `${leg}: it plays ${refusal.version}, the version it moved to, with the same token ${((Date.now() - shownAt) / 1000).toFixed(1)} s after it was shown, not "başka ekranda açıldı" (${end.s.state}${end.s.row ? ` "${end.s.row}"` : ''})`)
    expect(!end.seen.some((k) => k.startsWith('failed') || k.startsWith('taken')), `${leg}: and never said it cannot (${end.seen.join(' > ')})`)
    await api(base, '/api/control', { method: 'POST', body: { action: 'stop', device: tvId } })
    await h.phone.page.close()
  }

  // --- 6. the phone's own "TV'ye gönder": it plays on, and the television may move the channel ---
  const six = await phoneWatches()
  walks.length = 0
  const watch6 = watchRelay(base)
  // How far the phone's picture moves from the tap on.
  await six.phone.page.evaluate(() => {
    const v = document.getElementById('video')
    window.__handed = { from: v.currentTime, to: v.currentTime }
    setInterval(() => {
      const x = document.getElementById('video')
      if (x && x.currentTime > window.__handed.to) window.__handed.to = x.currentTime
    }, 100)
  })
  await six.phone.page.locator('.player-acts button', { hasText: "TV'ye gönder" }).click()
  const sentAt = Date.now()
  const end6 = await outcome('the television after the phone\'s own hand-over (leg 6)')
  const asked6 = walks.map((x) => `${x.version} ${x.status} at +${((x.at - sentAt) / 1000).toFixed(1)} s`).join(', ')
  console.log(`  ..  6: television: ${end6.seen.join(' > ')}; other versions asked: ${asked6 || 'none'}`)
  expect(walks.length > 0 && walks[0].status === 200 && !walks.some((x) => x.status === 409),
    `6: the phone sent the channel with its own "TV'ye gönder" and played on; the television's first request for another version was answered (${asked6 || 'none'})`)
  expect(end6.s.state === 'playing' && Number(end6.s.variant) !== bad[0] && !end6.seen.some((k) => k.startsWith('failed') || k.startsWith('taken')),
    `6: the television plays version ${end6.s.variant} ${((Date.now() - sentAt) / 1000).toFixed(1)} s after the tap and never said it cannot (${end6.seen.join(' > ')})`)
  const after6 = await until(
    () => six.phone.page.evaluate(() => {
      const strip = document.querySelector('.strip')
      const v = document.getElementById('video')
      return { tv: !!strip && strip.classList.contains('strip--tv'), here: !!document.querySelector('.strip--here'), where: strip ? (strip.querySelector('.strip-where-text') || {}).textContent || '' : '', src: v ? v.getAttribute('src') : null }
    }),
    (x) => x.tv && !x.here,
    { what: 'the phone\'s strip to show the television\'s stream', timeout: 15000, every: 250 },
  )
  const played6 = await six.phone.page.evaluate(() => window.__handed.to - window.__handed.from)
  expect(played6 >= 1 && after6.value.where.indexOf('Televizyonda') === 0,
    `6: the phone's picture moved ${played6.toFixed(1)} s more after the tap, and its strip then reads "${after6.value.where}"`)
  const on6 = await fed(base)
  expect(on6.length === 1 && on6[0] === String(end6.s.variant), `6: and the relay feeds only the television's version (${on6.join(', ') || 'nothing'})`)
  const up6 = await watch6.stop()
  expect(up6.maxUp <= 1, `6: never more than one upstream connection (most seen: ${up6.maxUp})`)
  await api(base, '/api/control', { method: 'POST', body: { action: 'stop', device: tvId } })
  await six.phone.page.close()

  noConsoleErrors()
  await browser.close()
})
