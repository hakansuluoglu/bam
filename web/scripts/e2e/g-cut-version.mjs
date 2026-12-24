// Gate "cut-version": a start the television made while its requests got no answer, on a channel of
// which the server still holds a version. Such a start comes back like docs/api.md rule 6 says: a
// version of its channel counts only while another screen is on it.
//   1. the television plays a channel and, cut off, is switched to another version of it: the version
//      it let go of is its own, so the version asked for plays, not the old one;
//   2. a television alone cannot play the version the channel's address gives it, and the moment it
//      moves to another by its own address its requests get no answer: the version it walked away
//      from, still held for nobody, is no other screen's, so it plays the one it moved to instead of
//      saying "<channel> başka ekranda açıldı";
//   3. that television (it now knows it cannot play that version) plays another channel; another
//      screen opens the first channel on that version for a moment and leaves; cut off, the
//      television is told to play the first channel on the version it can play: a version another
//      screen left is nobody's, so it plays, and nothing says "başka ekranda açıldı"; but when the
//      other screen takes the channel from it onto that version and stays, the television, cut off and
//      told to play its version again, says so and leaves that screen alone (the version it let go of
//      itself is its own, the other screen's is not);
//   4. a phone plays the channel on one version while a start cut off asks for another: the television
//      joins the phone's version through the channel's address, and the phone plays on with the relay
//      never moving off its version;
//   5. a phone hands the channel over on the version this set cannot play and is closed, and the walk
//      that follows gets no answer: what is left on that version, the phone's packager unused since
//      (longer than the phone window) and the closed page's last report, is nobody, so the television
//      plays the version it walked to instead of saying the phone has the channel, then or later;
//   6. as 2, while a screen closed a moment ago still reports it plays the channel on the version this
//      set cannot play: an offline screen's report is nobody, so it plays the version it walked to;
//   7. as 1, while a screen that is online reports it plays the channel on a third version the server
//      does not hold: a report naming another version is nobody on the one let go of, so the version
//      asked for plays;
//   8. as 2, while the server's side of the television's own last request for the version it walked away
//      from is still open after the cut (its close lost with the network): a viewer there may be this
//      screen's own, so it plays the version it walked to, then and after that request is gone;
//   9. as 2, while another screen opens the channel on that version during the cut and stays: the relay
//      status cannot tell that viewer from 8's, `stream/check` can (it counts the viewers besides the
//      television's tokens), so another screen is surely on a version this set cannot play: the
//      television says "<channel> başka ekranda açıldı" without asking for a stream, sends nothing more,
//      and the other screen keeps the channel;
//  10. as 2, while the television is hidden a second into the cut, before any check of its went unanswered
//      (so the start is not known to be cut off), and shown 2 s after it: a version it cannot play that
//      nobody is on keeps no start away, so it plays the version it moved to, with the same token;
//  11. a phone that is online and paused reports the channel on the version it asked for, while the server
//      gave it another (its packager runs on that one, fetched once): cut off, the television is told
//      to play a third version, and joins the phone's through the channel's address instead of taking
//      the channel from it;
//  12. as 1, while another screen with neither a packager nor a report (VLC and the like) watches the
//      version let go of with the television: the server counts it besides the television's tokens, so
//      the television joins that version through the channel's address, and the other screen keeps
//      receiving;
//  13. as 1, while the server's side of the television's own request for the version let go of is still
//      open after the cut (its token of the play it let go of): that is nobody else, and the version
//      asked for plays, with the same token;
//  14. as 12 on another channel: the television plays another channel, which another screen's player (no
//      packager, no report) watches too, and, cut off, is told to play this one: the server counts that
//      player, so the television says "<other channel> başka ekranda açıldı" without asking for a stream,
//      and the other screen keeps receiving.
//
//   node scripts/e2e/g-cut-version.mjs --url http://localhost:8880
//
// The cut aborts the television's stream requests and checks for 8 s while its event stream stays up
// (as in gate cut-off, leg 4), so a command still reaches it. "Cannot play" is made in its browser as in
// gate version-join: the server sees the very request from Node, the browser gets bytes that are no
// video. The other screen of legs 3, 9, 12 and 14 is a request from here with a token of this server's key, read from
// the television's token (leg 13's uses the television's own token); the screens of legs 6, 7 and 11 are records registered from here with a report,
// those of legs 7 and 11 with their event stream held open; leg 11's phone fetches its playlist from here. The channel (three or more working versions, near the top of its group) is
// picked at run time. Chrome plays MPEG-TS only through mpegts.js, which never runs on Chromium 53: no
// floor here. Console lines for the requests this gate makes fail are left out of the check.
import { api, deviceId, expect, launch, openTv, run, waitFor } from './lib.mjs'
import { deviceOf, idleRelay, noConsoleErrors, openPhonePlayer, otherChannel, relay, setHidden } from './gate-lib.mjs'
import { playerState, playOn, until, watchRelay } from './tv-player-lib.mjs'

/** The television's requests that a cut leaves unanswered (its event stream, reports and acks go through). */
const CUT = /\/(live|hls)\/|\/api\/(stream\/check|relay\/status|channels)|\/ping\.png/
const CUT_MS = 8000

/** A channel with three or more versions, all working and none resting, among the first rows of a home group. */
async function channelWithVersions(base) {
  const groups = (await api(base, '/api/groups?kind=live')).body.groups.filter((g) => !g.hidden && !g.abroad)
  for (const g of groups) {
    const items = (await api(base, `/api/channels?group=${encodeURIComponent(g.id)}&limit=8`)).body.items
    const found = items.find((c) => c.variants.length >= 3 && c.variants.every((v) => !v.resting && !String(v.id).endsWith('404')))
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

const junk = noise(256 * 1024)
const shown = (url) => `${url.pathname}${url.search.replace(/s=[^&]*/, 's=..')}`

/**
 * What the television's browser gets. `cut`: nothing (aborted). `learning`: what the channel's address
 * opens is a version this set cannot play (`cannot`), and from then on that version, by either address,
 * gets bytes that are no video while the server still sees the request. `cutOnWalk`: the first request
 * for a version's own address starts a cut of CUT_MS. `linger` (ms): the server's side of the browser's
 * last such request stays open until that long after the cut, as when the browser's close of it is lost
 * with the network and reaches the server only later (an older one closes when the browser makes a newer one).
 */
async function control(tv) {
  const c = { cut: false, learning: false, cutOnWalk: false, linger: 0, walked: null, cutAt: 0, cannot: new Set(), unanswered: 0, asked: [] }
  const copies = []
  await tv.context.route((url) => CUT.test(url.pathname), (route) => {
    const url = new URL(route.request().url())
    const version = /^\/live\/e\/(\d+)\.ts$/.exec(url.pathname)
    if (version && c.cutOnWalk && c.walked === null) {
      c.walked = Number(version[1])
      c.learning = false
      c.cut = true
      c.cutAt = Date.now()
      setTimeout(() => { c.cut = false }, CUT_MS)
      const last = copies[copies.length - 1]
      if (c.linger && last) setTimeout(() => last.abort(), CUT_MS + c.linger)
    }
    if (c.cut) {
      if (url.pathname === '/api/stream/check') c.unanswered += 1
      if (/^\/live\//.test(url.pathname)) c.asked.push(`${shown(url)} (no answer)`)
      return route.abort()
    }
    const channelAddress = url.pathname.startsWith('/live/c/')
    const prefer = Number(url.searchParams.get('prefer'))
    if ((channelAddress && (c.learning || c.cannot.has(prefer))) || (version && c.cannot.has(Number(version[1])))) {
      // The server sees the very request; the browser gets no video.
      const stop = new AbortController()
      if (c.linger) for (const old of copies.splice(0)) old.abort()
      copies.push(stop)
      fetch(url.toString(), { signal: stop.signal }).then(async (res) => {
        const entry = Number(res.headers.get('x-bam-entry'))
        c.asked.push(`${shown(url)} ${res.status}${entry ? ` (${entry})` : ''}, no video here`)
        if (c.learning && res.status === 200 && entry) c.cannot.add(entry)
        if (!c.linger) {
          setTimeout(() => stop.abort(), 1500)
          return
        }
        // Read until stopped: a body nobody reads may be closed from here before that.
        try {
          for await (const _ of res.body) { /* read */ }
        } catch {
          // stopped
        }
      }, () => {})
      return route.fulfill({ status: 200, contentType: 'video/mp2t', body: junk })
    }
    return route.continue().then(() => {}, () => {})
  })
  tv.page.on('response', (res) => {
    const url = new URL(res.url())
    if (/^\/live\//.test(url.pathname)) c.asked.push(`${shown(url)} ${res.status()}${res.headers()['x-bam-entry'] ? ` (${res.headers()['x-bam-entry']})` : ''}`)
  })
  return c
}

/** Leaves out the console lines of the requests this gate aborted. */
function forgetCut(opened) {
  const made = (line) => line.indexOf('ERR_FAILED') >= 0 && CUT.test(line)
  const kept = opened.unexpected.filter((line) => !made(line))
  opened.unexpected.splice(0, opened.unexpected.length, ...kept)
}

/** The versions the relay feeds to somebody right now. */
async function fed(base) {
  return (await relay(base)).live.filter((s) => s.viewers > 0 && s.state !== 'closed').map((s) => s.key)
}

/** The television's state until it stops starting (or another passing state), with the states it went through. */
async function settle(page, what, passing = ['starting']) {
  const seen = []
  const end = await until(async () => {
    const s = await playerState(page)
    const k = s ? `${s.state}${s.row ? ` "${s.row}"` : ''}` : 'no player'
    if (seen[seen.length - 1] !== k) seen.push(k)
    return s
  }, (s) => !!s && passing.indexOf(s.state) < 0, { what, timeout: 40000, every: 250 })
  return { s: end.value, ms: end.ms, seen: seen.join(' > ') }
}

/** The television page's device id, once the server sees it online (so a command reaches it). */
async function tvOnline(base, page) {
  const id = await waitFor(() => deviceId(page, 'tv'), (x) => !!x, { what: 'the television id' })
  await waitFor(() => api(base, '/api/devices').then((r) => r.body.devices.some((d) => d.id === id && d.online)), (on) => on, { what: 'the television online' })
  return id
}

/** A phone plays `channel` of `group` through its own player and waits for the picture. */
async function phonePlays(browser, base, group, channel) {
  const phone = await openPhonePlayer(browser, base, `/kanallar?group=${encodeURIComponent(group.id)}`)
  const row = `.ui-row[data-key="live:${channel.id}"] .ui-row-main`
  await phone.page.waitForSelector(row, { timeout: 15000 })
  await phone.page.locator(row).first().click()
  const opened = await waitFor(() => phone.page.evaluate(() => {
    const p = document.querySelector('[data-player]')
    return p ? p.getAttribute('data-player') : null
  }), (s) => s === 'hold' || s === 'playing', { timeout: 30000, every: 200, what: 'the hold screen or the phone playing' })
  if (opened === 'hold') await phone.page.getByRole('button', { name: 'Telefonda aç' }).click()
  await phone.page.waitForFunction(() => { const v = document.getElementById('video'); return v && v.readyState >= 2 && !v.paused && v.currentTime > 1 }, null, { timeout: 30000 })
  return phone
}

/**
 * Another screen of the household that is no page here: a record registered through the API whose
 * report says it plays `item`, repeated as a screen repeats it. `online`: its event stream is held open,
 * as an open page holds it; otherwise it is a page closed (or a phone locked) a moment ago, whose last
 * report the server still lists. `end()` reports idle and lets the stream go.
 */
async function screenReporting(base, item, { online, status = 'playing', kind = 'desktop' }) {
  const registered = (await api(base, '/api/devices/register', { method: 'POST', body: { kind } })).body
  const device = registered.device
  const abort = new AbortController()
  if (online) {
    fetch(`${base}/api/events?device=${device.id}`, { signal: abort.signal }).then(async (res) => { for await (const _ of res.body) { /* held open */ } }).catch(() => {})
    await waitFor(() => api(base, '/api/devices').then((r) => r.body.devices.some((d) => d.id === device.id && d.online)), (on) => on, { what: 'the other screen online' })
  }
  const report = () => api(base, `/api/devices/${device.id}/state`, { method: 'POST', body: { status, item } })
  await report()
  const timer = online ? setInterval(() => { report().catch(() => {}) }, 5000) : null
  return {
    key: registered.key,
    listed: async () => ((await api(base, '/api/devices')).body.devices || []).find((d) => d.id === device.id) || null,
    end: async () => {
      if (timer) clearInterval(timer)
      await api(base, `/api/devices/${device.id}/state`, { method: 'POST', body: { status: 'idle', item: null } })
      abort.abort()
    },
  }
}

/** A screen's report as the server lists it, for a line of output. */
function said(d) {
  return d ? `${d.online ? 'online' : 'offline'}, ${d.state ? `${d.state.status} ${d.state.item ? `${d.state.item.id} on ${d.state.item.variantId}` : ''}` : 'no report'}` : 'not listed'
}

/** Leg 5: a phone hands the channel over on the version this set cannot play and is closed; the walk gets no answer. */
async function handOver(base, browser, pages, group, channel) {
  await idleRelay(base)
  const five = await openTv(browser, base, { floor: false, name: 'tv hand-over' })
  pages.push(five)
  const c5 = await control(five)
  const id5 = await tvOnline(base, five.page)
  // It learns which version it cannot play: the one the channel's address opens, the household's.
  c5.learning = true
  await playOn(base, id5, { channelId: channel.id, warm: false })
  const learned = await until(() => playerState(five.page),
    (s) => !!s && ((s.state === 'playing' && c5.cannot.size > 0 && !c5.cannot.has(Number(s.variant))) || s.state === 'failed' || s.state === 'taken'),
    { what: 'the television to play another version', timeout: 60000, every: 250 })
  c5.learning = false
  const bad = [...c5.cannot][0]
  expect(learned.value.state === 'playing' && c5.cannot.size === 1, `the television cannot play ${bad} and plays ${learned.value.variant} (${learned.value.state})`)
  await api(base, '/api/control', { method: 'POST', body: { action: 'stop', device: id5 } })
  await idleRelay(base)
  // A phone plays the channel (the household's version, the bad one), hands it over and is closed.
  const phone = await phonePlays(browser, base, group, channel)
  const phoneId = await deviceId(phone.page, 'phone')
  const phoneOn = await fed(base)
  expect(phoneOn.length === 1 && phoneOn[0] === String(bad), `a phone plays the channel on ${bad} (the relay feeds ${phoneOn.join(', ')})`)
  c5.cutOnWalk = true
  c5.unanswered = 0
  await playOn(base, id5, { channelId: channel.id, variantId: bad, warm: false })
  await phone.page.close()
  await waitFor(async () => c5.walked, (w) => w !== null, { what: 'the television to move to another version', timeout: 30000, every: 100 })
  const walked = c5.walked
  const token = (await playerState(five.page)).token
  await five.page.waitForTimeout(Math.max(0, c5.cutAt + CUT_MS - Date.now()))
  await waitFor(async () => c5.cut, (cut) => !cut, { what: 'the cut to end', timeout: 5000, every: 50 })
  const st = await relay(base)
  const packager = st.hls.filter((h) => h.entryId === bad)[0]
  const left = st.live.filter((s) => s.key === String(bad) && s.state !== 'closed')[0]
  const report = said(await deviceOf(base, phoneId))
  expect(c5.unanswered > 0 && walked !== bad && st.holding.indexOf(`live:${bad}`) >= 0 && !!packager && packager.idleSeconds >= 6 && !!left && left.viewers === 1,
    `handed ${bad} and moving to ${walked}, it got no answer for 8 s (${c5.unanswered} checks unanswered); the server still holds ${bad}, fed only to the phone's packager, unused for ${packager ? packager.idleSeconds : '-'} s (the closed phone: ${report})`)
  const from = c5.asked.length
  const end = await settle(five.page, 'the television after the cut')
  const on = await fed(base)
  console.log(`  ..  television: ${end.seen}; its stream requests since: ${c5.asked.slice(from).join(', ')}`)
  expect(end.s.state === 'playing' && end.s.token === token && on.length === 1 && on[0] === String(walked),
    `it plays ${walked} ${(end.ms / 1000).toFixed(1)} s after the cut with the same token, not "Yayın telefona alındı" (${end.s.state}${end.s.row ? ` "${end.s.row}"` : ''}; the relay feeds ${on.join(', ') || 'nothing'})`)
  await five.page.waitForTimeout(5000)
  const later = await playerState(five.page)
  const onLater = await fed(base)
  expect(!!later && later.state === 'playing' && onLater.length === 1 && onLater[0] === String(walked),
    `and 5 s later it still plays it (${later && later.state}; the relay feeds ${onLater.join(', ') || 'nothing'}, packager ${(await relay(base)).hls.map((h) => h.entryId).join(', ') || 'gone'})`)
  await api(base, '/api/control', { method: 'POST', body: { action: 'stop', device: id5 } })
  forgetCut(five)
  await five.context.close()
}

/** Leg 6: leg 2 while a closed screen's last report names the channel on the version this set cannot play. */
async function walkWithReport(base, browser, pages, channel) {
  await idleRelay(base)
  const six = await openTv(browser, base, { floor: false, name: 'tv walk report' })
  pages.push(six)
  const c6 = await control(six)
  const id6 = await tvOnline(base, six.page)
  c6.learning = true
  c6.cutOnWalk = true
  await playOn(base, id6, { channelId: channel.id, warm: false })
  await waitFor(async () => c6.walked, (w) => w !== null, { what: 'the television to move to another version', timeout: 60000, every: 100 })
  const bad = [...c6.cannot][0]
  const walked = c6.walked
  const token = (await playerState(six.page)).token
  const closed = await screenReporting(base, { kind: 'live', id: channel.id, name: channel.name, variantId: bad }, { online: false })
  try {
    await six.page.waitForTimeout(Math.max(0, c6.cutAt + CUT_MS - Date.now()))
    await waitFor(async () => c6.cut, (cut) => !cut, { what: 'the cut to end', timeout: 5000, every: 50 })
    const st = await relay(base)
    const left = st.live.filter((s) => s.key === String(bad) && s.state !== 'closed')[0]
    const d = await closed.listed()
    expect(bad !== undefined && walked !== bad && c6.unanswered > 0 && st.holding.indexOf(`live:${bad}`) >= 0 && !!left && left.viewers === 0 &&
      !!d && !d.online && !!d.state && d.state.status === 'playing' && !!d.state.item && d.state.item.variantId === bad,
    `it cannot play ${bad} and moves to ${walked}, which gets no answer for 8 s (${c6.unanswered} checks unanswered); the server holds ${bad} for nobody, and a closed screen's report says it plays it (${said(d)})`)
    const from = c6.asked.length
    const end = await settle(six.page, 'the television after the cut')
    const on = await fed(base)
    console.log(`  ..  television: ${end.seen}; its stream requests since: ${c6.asked.slice(from).join(', ')}`)
    expect(end.s.state === 'playing' && end.s.token === token && on.length === 1 && on[0] === String(walked),
      `it plays ${walked} ${(end.ms / 1000).toFixed(1)} s after the cut with the same token (${end.s.state}${end.s.row ? ` "${end.s.row}"` : ''}; the relay feeds ${on.join(', ') || 'nothing'})`)
    await six.page.waitForTimeout(5000)
    const later = await playerState(six.page)
    expect(!!later && later.state === 'playing', `and 5 s later it still plays (${later && later.state})`)
  } finally {
    await closed.end()
  }
  await api(base, '/api/control', { method: 'POST', body: { action: 'stop', device: id6 } })
  forgetCut(six)
  await six.context.close()
}

/** Leg 7: leg 1 while a screen that is online reports the channel on a third version the server does not hold. */
async function switchWithReport(base, browser, pages, channel, versions) {
  await idleRelay(base)
  const seven = await openTv(browser, base, { floor: false, name: 'tv switch report' })
  pages.push(seven)
  const c7 = await control(seven)
  const id7 = await tvOnline(base, seven.page)
  const [a, b, third] = versions
  await playOn(base, id7, { channelId: channel.id, variantId: a })
  const before = await until(() => playerState(seven.page), (s) => !!s && s.state === 'playing' && s.item === channel.id, { what: `version ${a} playing`, timeout: 40000, every: 200 })
  const elsewhere = await screenReporting(base, { kind: 'live', id: channel.id, name: channel.name, variantId: third }, { online: true })
  try {
    c7.cut = true
    const commandAt = Date.now()
    await playOn(base, id7, { channelId: channel.id, variantId: b, warm: false })
    const started = await until(() => playerState(seven.page), (s) => !!s && !!s.token && s.token !== before.value.token, { what: 'the new start', timeout: 10000, every: 100 })
    await seven.page.waitForTimeout(Math.max(0, commandAt + CUT_MS - Date.now()))
    c7.cut = false
    const st = await relay(base)
    const d = await elsewhere.listed()
    expect(c7.unanswered > 0 && st.holding.indexOf(`live:${a}`) >= 0 && st.holding.indexOf(`live:${third}`) < 0 &&
      !!d && d.online && !!d.state && d.state.status === 'playing' && !!d.state.item && d.state.item.variantId === third,
    `cut off, told to switch from ${a} to ${b}: ${c7.unanswered} checks unanswered; the server still holds ${a}, and a screen that is online says it plays the channel on ${third} (${said(d)})`)
    const from = c7.asked.length
    const end = await settle(seven.page, 'the television after the cut')
    const on = await fed(base)
    console.log(`  ..  television: ${end.seen}; its stream requests since: ${c7.asked.slice(from).join(', ')}`)
    expect(end.s.state === 'playing' && end.s.token === started.value.token && on.length === 1 && on[0] === String(b),
      `it plays ${b}, the one asked for, with the same token, not ${a}, the one let go of (${end.s.state}; the relay feeds ${on.join(', ') || 'nothing'})`)
  } finally {
    await elsewhere.end()
  }
  await api(base, '/api/control', { method: 'POST', body: { action: 'stop', device: id7 } })
  forgetCut(seven)
  await seven.context.close()
}

/** Leg 8: leg 2 while this screen's own last request for the version it walked away from is still open at the server. */
async function walkOwnRequest(base, browser, pages, channel) {
  await idleRelay(base)
  const eight = await openTv(browser, base, { floor: false, name: 'tv walk own request' })
  pages.push(eight)
  const c8 = await control(eight)
  const id8 = await tvOnline(base, eight.page)
  c8.learning = true
  c8.cutOnWalk = true
  c8.linger = 6000
  await playOn(base, id8, { channelId: channel.id, warm: false })
  await waitFor(async () => c8.walked, (w) => w !== null, { what: 'the television to move to another version', timeout: 60000, every: 100 })
  const bad = [...c8.cannot][0]
  const walked = c8.walked
  const token = (await playerState(eight.page)).token
  await eight.page.waitForTimeout(Math.max(0, c8.cutAt + CUT_MS - Date.now()))
  await waitFor(async () => c8.cut, (cut) => !cut, { what: 'the cut to end', timeout: 5000, every: 50 })
  const st = await relay(base)
  const left = st.live.filter((s) => s.key === String(bad) && s.state !== 'closed')[0]
  expect(bad !== undefined && walked !== bad && c8.unanswered > 0 && !!left && left.viewers === 1 && st.hls.length === 0,
    `it cannot play ${bad} and moves to ${walked}, which gets no answer for 8 s (${c8.unanswered} checks unanswered); the server still feeds ${bad} to one viewer, its own last request for it, still open (viewers ${left ? left.viewers : '-'}, no packager)`)
  const from = c8.asked.length
  const end = await settle(eight.page, 'the television after the cut')
  const on = await fed(base)
  console.log(`  ..  television: ${end.seen}; its stream requests since: ${c8.asked.slice(from).join(', ')}`)
  expect(end.s.state === 'playing' && end.s.token === token && on.length === 1 && on[0] === String(walked),
    `it plays ${walked} ${(end.ms / 1000).toFixed(1)} s after the cut with the same token, not "başka ekranda açıldı" (${end.s.state}${end.s.row ? ` "${end.s.row}"` : ''}; the relay feeds ${on.join(', ') || 'nothing'})`)
  await eight.page.waitForTimeout(Math.max(0, c8.cutAt + CUT_MS + c8.linger + 3000 - Date.now()))
  const later = await playerState(eight.page)
  expect(!!later && later.state === 'playing', `and once its old request is gone too it still plays (${later && later.state})`)
  await api(base, '/api/control', { method: 'POST', body: { action: 'stop', device: id8 } })
  forgetCut(eight)
  await eight.context.close()
}

/** Leg 9: leg 2 while another screen opens the channel on the version this set cannot play during the cut, and stays. */
async function walkOtherScreen(base, browser, pages, channel) {
  await idleRelay(base)
  const nine = await openTv(browser, base, { floor: false, name: 'tv walk other screen' })
  pages.push(nine)
  const c9 = await control(nine)
  const id9 = await tvOnline(base, nine.page)
  c9.learning = true
  c9.cutOnWalk = true
  await playOn(base, id9, { channelId: channel.id, warm: false })
  await waitFor(async () => c9.walked, (w) => w !== null, { what: 'the television to move to another version', timeout: 60000, every: 100 })
  const bad = [...c9.cannot][0]
  const walked = c9.walked
  const token = (await playerState(nine.page)).token
  const key = String(token || '').split('.')[0]
  const stays = new AbortController()
  const res = await fetch(`${base}/live/c/${encodeURIComponent(channel.id)}.ts?prefer=${bad}&s=${key}.gate${Date.now().toString(36)}`, { signal: stays.signal })
  let bytes = 0
  const reading = (async () => {
    try {
      for await (const chunk of res.body) bytes += chunk.length
    } catch {
      // stopped
    }
  })()
  try {
    await nine.page.waitForTimeout(Math.max(0, c9.cutAt + CUT_MS - Date.now()))
    await waitFor(async () => c9.cut, (cut) => !cut, { what: 'the cut to end', timeout: 5000, every: 50 })
    const st = await relay(base)
    const left = st.live.filter((s) => s.key === String(bad) && s.state !== 'closed')[0]
    expect(bad !== undefined && walked !== bad && c9.unanswered > 0 && res.status === 200 && res.headers.get('x-bam-entry') === String(bad) && !!left && left.viewers === 1,
      `it cannot play ${bad} and moves to ${walked}, which gets no answer for 8 s (${c9.unanswered} checks unanswered); meanwhile another screen opened the channel on ${bad} (${res.status}) and stays, one viewer the relay cannot tell from this screen's own request (viewers ${left ? left.viewers : '-'})`)
    const watch = watchRelay(base)
    const from = c9.asked.length
    const end = await settle(nine.page, 'the television after the cut')
    const since = c9.asked.slice(from)
    console.log(`  ..  television: ${end.seen}; its stream requests since: ${since.join(', ')}`)
    expect(end.s.state === 'taken' && /başka ekranda açıldı$/.test(end.s.row || '') && since.length === 0,
      `the server counts the other screen on ${bad} besides this screen's own requests, and the television, which cannot play ${bad}, says "${end.s.row}" without asking for anything (${end.s.state}; requests: ${since.join(', ') || 'none'})`)
    const requestsAtEnd = c9.asked.length
    const bytesAtEnd = bytes
    await nine.page.waitForTimeout(5000)
    const watched = await watch.stop()
    const moved = watched.samples.filter((x) => x.holding.length !== 1 || x.holding[0] !== `live:${bad}`)
    expect(c9.asked.length === requestsAtEnd && bytes > bytesAtEnd, `no further stream request in 5 s, and the other screen keeps receiving (${bytes - bytesAtEnd} bytes)`)
    expect(moved.length === 0 && watched.maxUp <= 1, `the relay held the other screen's version all along (other: ${moved.slice(0, 3).map((x) => x.holding.join('+') || 'none').join(', ') || 'none'}; most upstreams ${watched.maxUp})`)
  } finally {
    stays.abort()
    await reading
  }
  await api(base, '/api/control', { method: 'POST', body: { action: 'stop', device: id9 } })
  forgetCut(nine)
  await nine.context.close()
}

/** Leg 10: leg 2 while the television is hidden a second into the cut and shown 2 s after it. */
async function walkHidden(base, browser, pages, channel) {
  await idleRelay(base)
  const ten = await openTv(browser, base, { floor: false, name: 'tv walk hidden' })
  pages.push(ten)
  const c10 = await control(ten)
  const id10 = await tvOnline(base, ten.page)
  c10.learning = true
  c10.cutOnWalk = true
  await playOn(base, id10, { channelId: channel.id, warm: false })
  await waitFor(async () => c10.walked, (w) => w !== null, { what: 'the television to move to another version', timeout: 60000, every: 100 })
  const bad = [...c10.cannot][0]
  const walked = c10.walked
  const token = (await playerState(ten.page)).token
  await ten.page.waitForTimeout(Math.max(0, c10.cutAt + 1000 - Date.now()))
  await setHidden(ten.page, true)
  const unansweredAtHide = c10.unanswered
  await ten.page.waitForTimeout(Math.max(0, c10.cutAt + CUT_MS - Date.now()))
  await waitFor(async () => c10.cut, (cut) => !cut, { what: 'the cut to end', timeout: 5000, every: 50 })
  await ten.page.waitForTimeout(2000)
  const st = await relay(base)
  const left = st.live.filter((s) => s.key === String(bad) && s.state !== 'closed')[0]
  expect(bad !== undefined && walked !== bad && unansweredAtHide === 0 && st.holding.indexOf(`live:${bad}`) >= 0 && !!left && left.viewers === 0 && st.hls.length === 0,
    `it cannot play ${bad} and moves to ${walked}, which gets no answer for 8 s; it is hidden a second in, before any check went unanswered (${unansweredAtHide}), and shown 2 s after the cut, while the server holds ${bad} for nobody (viewers ${left ? left.viewers : '-'}, no packager)`)
  await setHidden(ten.page, false)
  const from = c10.asked.length
  // Hidden, it says idle; shown, it says starting until it plays or says something.
  const end = await settle(ten.page, 'the television after it was shown', ['starting', 'idle'])
  const on = await fed(base)
  console.log(`  ..  television: ${end.seen}; its stream requests since: ${c10.asked.slice(from).join(', ')}`)
  expect(end.s.state === 'playing' && end.s.token === token && on.length === 1 && on[0] === String(walked),
    `it plays ${walked} ${(end.ms / 1000).toFixed(1)} s after it was shown, with the same token, not "başka ekranda açıldı" (${end.s.state}${end.s.row ? ` "${end.s.row}"` : ''}; the relay feeds ${on.join(', ') || 'nothing'})`)
  await ten.page.waitForTimeout(5000)
  const later = await playerState(ten.page)
  expect(!!later && later.state === 'playing', `and 5 s later it still plays (${later && later.state})`)
  await api(base, '/api/control', { method: 'POST', body: { action: 'stop', device: id10 } })
  forgetCut(ten)
  await ten.context.close()
}

/** Leg 11: a paused phone reports the version it asked for while its packager runs on another; a cut-off start asks for a third. */
async function pausedFallback(base, browser, pages, channel, versions) {
  await idleRelay(base)
  const eleven = await openTv(browser, base, { floor: false, name: 'tv paused fallback' })
  pages.push(eleven)
  const c11 = await control(eleven)
  const id11 = await tvOnline(base, eleven.page)
  const [r, q, x] = versions
  const phone = await screenReporting(base, { kind: 'live', id: channel.id, name: channel.name, variantId: x }, { online: true, status: 'paused', kind: 'phone' })
  try {
    // The phone's player: its playlist on r (the version the server opened for it), one segment, then quiet.
    const phoneToken = `${phone.key}.gate${Date.now().toString(36)}`
    const playlistAt = `${base}/hls/c/${encodeURIComponent(channel.id)}/index.m3u8`
    const pl = await fetch(`${playlistAt}?prefer=${r}&s=${phoneToken}`)
    const text = await pl.text()
    const segment = text.split('\n').filter((l) => l && l[0] !== '#')[0]
    if (segment) await fetch(new URL(segment, playlistAt).toString()).then((res) => res.arrayBuffer()).catch(() => {})
    c11.cut = true
    c11.unanswered = 0
    const commandAt = Date.now()
    await playOn(base, id11, { channelId: channel.id, variantId: q, warm: false })
    const started = await until(() => playerState(eleven.page), (s) => !!s && s.item === channel.id && !!s.token, { what: 'the start', timeout: 10000, every: 100 })
    await eleven.page.waitForTimeout(Math.max(0, commandAt + CUT_MS - Date.now()))
    c11.cut = false
    const st = await relay(base)
    const packager = st.hls.filter((h) => h.entryId === r)[0]
    const d = await phone.listed()
    expect(pl.status === 200 && c11.unanswered > 0 && st.holding.indexOf(`live:${r}`) >= 0 && !!packager && !!d && d.online && !!d.state && d.state.status === 'paused' && !!d.state.item && d.state.item.variantId === x,
      `a phone that is online reports it paused the channel on ${x}, while its packager runs on ${r} (fetched ${packager ? packager.idleSeconds : '-'} s ago); cut off, the television is told to play ${q}: ${c11.unanswered} checks unanswered (${said(d)})`)
    const from = c11.asked.length
    const end = await settle(eleven.page, 'the television after the cut')
    const since = c11.asked.slice(from)
    console.log(`  ..  television: ${end.seen}; its stream requests since: ${since.join(', ')}`)
    const phoneCheck = (await api(base, `/api/stream/check?s=${encodeURIComponent(phoneToken)}`)).body
    expect(end.s.state === 'playing' && end.s.token === started.value.token && since.some((a) => a.indexOf(`prefer=${r}`) >= 0 && a.indexOf(`(${r})`) >= 0) && phoneCheck.taken === false,
      `it joins the phone's version ${r} through the channel's address, with the same token, and the phone's stream is not taken (${end.s.state}${end.s.row ? ` "${end.s.row}"` : ''}; the phone's check: taken ${phoneCheck.taken})`)
  } finally {
    await phone.end()
  }
  await api(base, '/api/control', { method: 'POST', body: { action: 'stop', device: id11 } })
  forgetCut(eleven)
  await eleven.context.close()
}

/**
 * Legs 12 and 13: leg 1 while a second viewer with neither a packager nor a report watches the version
 * let go of. `own`: it is the television's own request for that version, still open at the server after
 * the cut (made here with the token of the play it lets go of); otherwise another screen's (VLC and the like).
 */
async function mirrorLetGo(base, browser, pages, channel, versions, own) {
  await idleRelay(base)
  const tv = await openTv(browser, base, { floor: false, name: own ? 'tv let go own request' : 'tv let go other screen' })
  pages.push(tv)
  const c = await control(tv)
  const id = await tvOnline(base, tv.page)
  const [a, b] = versions
  await playOn(base, id, { channelId: channel.id, variantId: a })
  const before = await until(() => playerState(tv.page), (s) => !!s && s.state === 'playing' && s.item === channel.id, { what: `version ${a} playing`, timeout: 40000, every: 200 })
  const key = String(before.value.token || '').split('.')[0]
  const token = own ? before.value.token : `${key}.gate${Date.now().toString(36)}`
  const stays = new AbortController()
  const res = await fetch(`${base}/live/c/${encodeURIComponent(channel.id)}.ts?prefer=${a}&s=${encodeURIComponent(token)}`, { signal: stays.signal })
  let bytes = 0
  const reading = (async () => {
    try {
      for await (const chunk of res.body) bytes += chunk.length
    } catch {
      // stopped
    }
  })()
  try {
    await waitFor(async () => bytes, (n) => n > 0, { what: 'the second viewer to receive', timeout: 15000, every: 100 })
    c.cut = true
    const commandAt = Date.now()
    await playOn(base, id, { channelId: channel.id, variantId: b, warm: false })
    const started = await until(() => playerState(tv.page), (s) => !!s && !!s.token && s.token !== before.value.token, { what: 'the new start', timeout: 10000, every: 100 })
    await tv.page.waitForTimeout(Math.max(0, commandAt + CUT_MS - Date.now()))
    c.cut = false
    const st = await relay(base)
    const left = st.live.filter((x) => x.key === String(a) && x.state !== 'closed')[0]
    expect(c.unanswered > 0 && res.status === 200 && res.headers.get('x-bam-entry') === String(a) && st.holding.indexOf(`live:${a}`) >= 0 && !!left && left.viewers >= 1 && st.hls.length === 0,
      `cut off, told to switch from ${a} to ${b}: ${c.unanswered} checks unanswered; ${own ? 'the television\'s own request' : 'another screen'} still watches ${a}, with no packager and no report (${res.status}; viewers ${left ? left.viewers : '-'})`)
    const watch = watchRelay(base)
    const from = c.asked.length
    const bytesAtBack = bytes
    const end = await settle(tv.page, 'the television after the cut')
    const since = c.asked.slice(from)
    console.log(`  ..  television: ${end.seen}; its stream requests since: ${since.join(', ')}`)
    if (own) {
      const on = await fed(base)
      expect(end.s.state === 'playing' && end.s.token === started.value.token && on.length === 1 && on[0] === String(b),
        `its own request is nobody else: it plays ${b}, the one asked for, with the same token (${end.s.state}${end.s.row ? ` "${end.s.row}"` : ''}; the relay feeds ${on.join(', ') || 'nothing'})`)
      await watch.stop()
    } else {
      expect(end.s.state === 'playing' && end.s.token === started.value.token && String(end.s.variant) === String(a) && since.some((x) => x.indexOf(`prefer=${a}`) >= 0 && x.indexOf(`(${a})`) >= 0),
        `it joins ${a}, the other screen's version, through the channel's address, with the same token (${end.s.state}${end.s.row ? ` "${end.s.row}"` : ''} on ${end.s.variant})`)
      await tv.page.waitForTimeout(5000)
      const watched = await watch.stop()
      const moved = watched.samples.filter((x) => x.holding.length !== 1 || x.holding[0] !== `live:${a}`)
      expect(bytes > bytesAtBack && moved.length === 0 && watched.maxUp <= 1,
        `the other screen keeps receiving (${bytes - bytesAtBack} bytes since the cut ended) and the relay held ${a} all along (other: ${moved.slice(0, 3).map((x) => x.holding.join('+') || 'none').join(', ') || 'none'}; most upstreams ${watched.maxUp})`)
    }
  } finally {
    stays.abort()
    await reading
  }
  await api(base, '/api/control', { method: 'POST', body: { action: 'stop', device: id } })
  forgetCut(tv)
  await tv.context.close()
}

/**
 * Leg 14: as 12 for another channel: the television plays `other` with another screen's player (no packager,
 * no report) on it too, and, cut off, is told to play `channel`.
 */
async function mirrorOtherChannel(base, browser, pages, channel) {
  await idleRelay(base)
  const other = (await otherChannel(base, channel.id)).channel
  const tv = await openTv(browser, base, { floor: false, name: 'tv let go other channel' })
  pages.push(tv)
  const c = await control(tv)
  const id = await tvOnline(base, tv.page)
  await playOn(base, id, { channelId: other.id })
  const before = await until(() => playerState(tv.page), (s) => !!s && s.state === 'playing' && s.item === other.id, { what: `${other.id} playing`, timeout: 40000, every: 200 })
  const key = String(before.value.token || '').split('.')[0]
  const stays = new AbortController()
  const res = await fetch(`${base}/live/c/${encodeURIComponent(other.id)}.ts?s=${key}.gate${Date.now().toString(36)}`, { signal: stays.signal })
  const entry = res.headers.get('x-bam-entry')
  let bytes = 0
  const reading = (async () => {
    try {
      for await (const chunk of res.body) bytes += chunk.length
    } catch {
      // stopped
    }
  })()
  try {
    await waitFor(async () => bytes, (n) => n > 0, { what: 'the other screen to receive', timeout: 15000, every: 100 })
    c.cut = true
    const commandAt = Date.now()
    await playOn(base, id, { channelId: channel.id, warm: false })
    await until(() => playerState(tv.page), (s) => !!s && !!s.token && s.token !== before.value.token && s.item === channel.id, { what: 'the new start', timeout: 10000, every: 100 })
    await tv.page.waitForTimeout(Math.max(0, commandAt + CUT_MS - Date.now()))
    c.cut = false
    const st = await relay(base)
    expect(c.unanswered > 0 && res.status === 200 && !!entry && st.holding.length === 1 && st.holding[0] === `live:${entry}` && st.hls.length === 0,
      `cut off, told to play ${channel.id} instead of ${other.id}: ${c.unanswered} checks unanswered; another screen with no packager and no report still watches ${other.id} (${res.status}, version ${entry}; held ${st.holding.join(', ') || 'nothing'})`)
    const watch = watchRelay(base)
    const from = c.asked.length
    const end = await settle(tv.page, 'the television after the cut')
    const since = c.asked.slice(from)
    console.log(`  ..  television: ${end.seen}; its stream requests since: ${since.join(', ') || 'none'}`)
    expect(end.s.state === 'taken' && end.s.row === `${other.name} başka ekranda açıldı` && since.length === 0,
      `the server counts the other screen on ${other.id} besides this screen's requests: the television says "${end.s.row}" without asking for a stream (${end.s.state})`)
    const bytesAtEnd = bytes
    await tv.page.waitForTimeout(5000)
    const watched = await watch.stop()
    const moved = watched.samples.filter((x) => x.holding.length !== 1 || x.holding[0] !== `live:${entry}`)
    expect(c.asked.length === from && bytes > bytesAtEnd && moved.length === 0,
      `no stream request in 5 s more, the other screen keeps receiving (${bytes - bytesAtEnd} bytes) and the relay held its channel all along (other: ${moved.slice(0, 3).map((x) => x.holding.join('+') || 'none').join(', ') || 'none'})`)
  } finally {
    stays.abort()
    await reading
  }
  await api(base, '/api/control', { method: 'POST', body: { action: 'stop', device: id } })
  forgetCut(tv)
  await tv.context.close()
}

async function legs(base, browser, pages) {
  const { group, channel } = await channelWithVersions(base)
  expect(!!channel, `a channel with ${channel && channel.variants.length} working versions (group "${group && group.name}")`)
  const versions = channel.variants.map((v) => v.id)

  // 1. Cut off, switched to another version of the channel it plays.
  await idleRelay(base)
  const one = await openTv(browser, base, { floor: false, name: 'tv switch' })
  pages.push(one)
  const c1 = await control(one)
  const id1 = await tvOnline(base, one.page)
  const [a, b] = versions
  await playOn(base, id1, { channelId: channel.id, variantId: a })
  const before = await until(() => playerState(one.page), (s) => !!s && s.state === 'playing' && s.item === channel.id, { what: `version ${a} playing`, timeout: 40000, every: 200 })
  c1.cut = true
  const commandAt = Date.now()
  await playOn(base, id1, { channelId: channel.id, variantId: b, warm: false })
  const started = await until(() => playerState(one.page), (s) => !!s && !!s.token && s.token !== before.value.token, { what: 'the new start', timeout: 10000, every: 100 })
  await one.page.waitForTimeout(Math.max(0, commandAt + CUT_MS - Date.now()))
  c1.cut = false
  const held1 = (await relay(base)).holding
  expect(c1.unanswered > 0 && held1.indexOf(`live:${a}`) >= 0,
    `cut off, told to switch from version ${a} to ${b}: ${c1.unanswered} checks unanswered, and when the cut ends the server still holds ${a}, which the television let go of`)
  const from1 = c1.asked.length
  const end1 = await settle(one.page, 'the television after the cut')
  const on1 = await fed(base)
  console.log(`  ..  television: ${end1.seen}; its stream requests since: ${c1.asked.slice(from1).join(', ')}`)
  expect(end1.s.state === 'playing' && end1.s.token === started.value.token, `it plays ${(end1.ms / 1000).toFixed(1)} s later with the same token (${end1.s.state})`)
  expect(on1.length === 1 && on1[0] === String(b), `the relay feeds version ${b}, the one asked for, not ${a}, the one let go of (it feeds ${on1.join(', ') || 'nothing'})`)
  await api(base, '/api/control', { method: 'POST', body: { action: 'stop', device: id1 } })
  forgetCut(one)
  await one.context.close()

  // 2. Alone, it moves to another version, and that very request gets no answer.
  await idleRelay(base)
  const two = await openTv(browser, base, { floor: false, name: 'tv walk' })
  pages.push(two)
  const c2 = await control(two)
  const id2 = await tvOnline(base, two.page)
  c2.learning = true
  c2.cutOnWalk = true
  await playOn(base, id2, { channelId: channel.id, warm: false })
  await waitFor(async () => c2.walked, (w) => w !== null, { what: 'the television to move to another version', timeout: 60000, every: 100 })
  const bad = [...c2.cannot][0]
  const walked = c2.walked
  const token2 = (await playerState(two.page)).token
  await two.page.waitForTimeout(Math.max(0, c2.cutAt + CUT_MS - Date.now()))
  await waitFor(async () => c2.cut, (cut) => !cut, { what: 'the cut to end', timeout: 5000, every: 50 })
  const held2 = (await relay(base)).holding
  expect(bad !== undefined && walked !== bad && c2.unanswered > 0 && held2.indexOf(`live:${bad}`) >= 0,
    `it cannot play ${bad} and moves to ${walked}, which gets no answer for 8 s (${c2.unanswered} checks unanswered); the server still holds ${bad} for nobody`)
  const from2 = c2.asked.length
  const end2 = await settle(two.page, 'the television after the cut')
  const on2 = await fed(base)
  console.log(`  ..  television: ${end2.seen}; its stream requests since: ${c2.asked.slice(from2).join(', ')}`)
  expect(end2.s.state === 'playing' && end2.s.token === token2 && on2.length === 1 && on2[0] === String(walked),
    `alone, it plays ${walked} ${(end2.ms / 1000).toFixed(1)} s after the cut with the same token (${end2.s.state}${end2.s.row ? ` "${end2.s.row}"` : ''}; the relay feeds ${on2.join(', ') || 'nothing'})`)

  // 3. Another screen opens the channel on the version this set cannot play, and leaves.
  const other = (await otherChannel(base, channel.id)).channel
  await playOn(base, id2, { channelId: other.id })
  await until(() => playerState(two.page), (s) => !!s && s.state === 'playing' && s.item === other.id, { what: 'another channel playing', timeout: 40000, every: 200 })
  const key = String(token2 || '').split('.')[0]
  const stopOther = new AbortController()
  const res = await fetch(`${base}/live/c/${encodeURIComponent(channel.id)}.ts?prefer=${bad}&s=${key}.gate${Date.now().toString(36)}`, { signal: stopOther.signal })
  let bytes = 0
  const reading = (async () => {
    try {
      for await (const chunk of res.body) bytes += chunk.length
    } catch {
      // stopped
    }
  })()
  await until(() => playerState(two.page), (s) => !!s && s.state === 'taken', { what: 'the television to lose the connection', timeout: 15000, every: 200 })
  await waitFor(async () => bytes, (n) => n > 0, { what: 'the other screen to get its stream', timeout: 10000, every: 100 })
  stopOther.abort()
  await reading
  expect(res.status === 200 && res.headers.get('x-bam-entry') === String(bad), `another screen opened the channel on ${bad} (${res.status}) and left after ${bytes} bytes`)
  c2.cut = true
  c2.unanswered = 0
  const commandAt3 = Date.now()
  await playOn(base, id2, { channelId: channel.id, variantId: walked, warm: false })
  const started3 = await until(() => playerState(two.page), (s) => !!s && s.item === channel.id && !!s.token && s.token !== token2, { what: 'the start', timeout: 10000, every: 100 })
  await two.page.waitForTimeout(Math.max(0, commandAt3 + CUT_MS - Date.now()))
  c2.cut = false
  const st3 = await relay(base)
  const left = st3.live.filter((s) => s.key === String(bad) && s.state !== 'closed')[0]
  expect(c2.unanswered > 0 && st3.holding.indexOf(`live:${bad}`) >= 0 && !!left && left.viewers === 0,
    `cut off, told to play the channel on ${walked}: ${c2.unanswered} checks unanswered; the server still holds ${bad}, with nobody watching`)
  const from3 = c2.asked.length
  const end3 = await settle(two.page, 'the television after the cut')
  const on3 = await fed(base)
  console.log(`  ..  television: ${end3.seen}; its stream requests since: ${c2.asked.slice(from3).join(', ')}`)
  expect(end3.s.state === 'playing' && end3.s.token === started3.value.token && on3.length === 1 && on3[0] === String(walked),
    `it plays ${walked} with the same token, not "başka ekranda açıldı" (${end3.s.state}${end3.s.row ? ` "${end3.s.row}"` : ''}; the relay feeds ${on3.join(', ') || 'nothing'})`)

  // 3b. While it plays the channel on its version, another screen opens it on the version it cannot
  // play and stays: what the television let go of is that very channel, the other version is not.
  const tokenB = end3.s.token
  const stays = new AbortController()
  const resB = await fetch(`${base}/live/c/${encodeURIComponent(channel.id)}.ts?prefer=${bad}&s=${key}.gate${Date.now().toString(36)}`, { signal: stays.signal })
  let bytesB = 0
  const readingB = (async () => {
    try {
      for await (const chunk of resB.body) bytesB += chunk.length
    } catch {
      // stopped
    }
  })()
  await until(() => playerState(two.page), (s) => !!s && s.state === 'taken', { what: 'the television to lose the connection', timeout: 15000, every: 200 })
  expect(resB.status === 200 && resB.headers.get('x-bam-entry') === String(bad), `another screen opens the channel on ${bad} again (${resB.status}) and stays`)
  c2.cut = true
  c2.unanswered = 0
  const commandAtB = Date.now()
  await playOn(base, id2, { channelId: channel.id, variantId: walked, warm: false })
  await until(() => playerState(two.page), (s) => !!s && s.item === channel.id && !!s.token && s.token !== tokenB, { what: 'the start', timeout: 10000, every: 100 })
  await two.page.waitForTimeout(Math.max(0, commandAtB + CUT_MS - Date.now()))
  c2.cut = false
  expect(c2.unanswered > 0, `cut off, told to play the channel on ${walked}: ${c2.unanswered} checks unanswered`)
  const watchB = watchRelay(base)
  const fromB = c2.asked.length
  const endB = await settle(two.page, 'the television after the cut')
  console.log(`  ..  television: ${endB.seen}; its stream requests since: ${c2.asked.slice(fromB).join(', ')}`)
  expect(endB.s.state === 'taken' && /başka ekranda açıldı$/.test(endB.s.row || ''), `it says "${endB.s.row}" (${endB.s.state})`)
  const requestsAtEnd = c2.asked.length
  const bytesAtEnd = bytesB
  await two.page.waitForTimeout(5000)
  const watchedB = await watchB.stop()
  const movedB = watchedB.samples.filter((x) => x.holding.length !== 1 || x.holding[0] !== `live:${bad}`)
  expect(c2.asked.length === requestsAtEnd && bytesB > bytesAtEnd, `no further stream request in 5 s, and the other screen keeps receiving (${bytesB - bytesAtEnd} bytes)`)
  expect(movedB.length === 0 && watchedB.maxUp <= 1, `the relay held the other screen's version all along (other: ${movedB.slice(0, 3).map((x) => x.holding.join('+') || 'none').join(', ') || 'none'}; most upstreams ${watchedB.maxUp})`)
  stays.abort()
  await readingB
  await api(base, '/api/control', { method: 'POST', body: { action: 'stop', device: id2 } })
  forgetCut(two)
  await two.context.close()

  // 4. A phone plays the channel on one version; a start cut off asks for another.
  await idleRelay(base)
  const four = await openTv(browser, base, { floor: false, name: 'tv join' })
  pages.push(four)
  const c4 = await control(four)
  const id4 = await tvOnline(base, four.page)
  const phone = await phonePlays(browser, base, group, channel)
  const phoneOn = await fed(base)
  const p = phoneOn[0]
  const q = versions.map(String).filter((v) => v !== p)[0]
  expect(phoneOn.length === 1 && !!q, `a phone plays the channel on version ${p}`)
  c4.cut = true
  const commandAt4 = Date.now()
  await playOn(base, id4, { channelId: channel.id, variantId: Number(q), warm: false })
  const started4 = await until(() => playerState(four.page), (s) => !!s && s.item === channel.id && !!s.token, { what: 'the start', timeout: 10000, every: 100 })
  await four.page.waitForTimeout(Math.max(0, commandAt4 + CUT_MS - Date.now()))
  c4.cut = false
  expect(c4.unanswered > 0, `cut off, the television is told to play the channel on ${q}: ${c4.unanswered} checks unanswered`)
  const watch = watchRelay(base)
  const from4 = c4.asked.length
  const end4 = await settle(four.page, 'the television after the cut')
  console.log(`  ..  television: ${end4.seen}; its stream requests since: ${c4.asked.slice(from4).join(', ')}`)
  expect(end4.s.state === 'playing' && end4.s.token === started4.value.token && c4.asked.slice(from4).some((a) => a.indexOf(`prefer=${p}`) >= 0 && a.indexOf(`(${p})`) >= 0),
    `it joins the phone's version ${p} through the channel's address, with the same token (${end4.s.state}${end4.s.row ? ` "${end4.s.row}"` : ''})`)
  await four.page.waitForTimeout(5000)
  const phoneState = await phone.page.evaluate(() => {
    const v = document.getElementById('video')
    const e = document.querySelector('[data-player]')
    return { playing: !!v && !v.paused && v.readyState >= 2, player: e ? e.getAttribute('data-player') : null }
  })
  const { samples, maxUp } = await watch.stop()
  const moved = samples.filter((x) => x.holding.length !== 1 || x.holding[0] !== `live:${p}`)
  expect(phoneState.playing && phoneState.player === 'playing', `the phone plays on (${phoneState.player})`)
  expect(moved.length === 0 && maxUp <= 1, `the relay held the phone's version all along, on one upstream connection (other: ${moved.slice(0, 3).map((x) => x.holding.join('+') || 'none').join(', ') || 'none'}; most upstreams ${maxUp})`)
  await api(base, '/api/control', { method: 'POST', body: { action: 'stop', device: id4 } })
  await api(base, '/api/control', { method: 'POST', body: { action: 'stop', device: await deviceId(phone.page, 'phone') } })
  forgetCut(four)
  await four.context.close()

  // 5. to 7. What only may be somebody (a packager quiet for longer than the phone window, a closed
  // screen's report, a report naming another version) never keeps the start away.
  await handOver(base, browser, pages, group, channel)
  await walkWithReport(base, browser, pages, channel)
  await switchWithReport(base, browser, pages, channel, versions)
  // 8. and 9. A viewer on the version the start walked away from may be its own request: the server,
  // which knows the tokens there, counts the others.
  await walkOwnRequest(base, browser, pages, channel)
  await walkOtherScreen(base, browser, pages, channel)
  // 10. A start not yet known to be cut off, hidden and shown again: a version it cannot play that
  // nobody is on keeps it away no more than when it was known to be cut off.
  await walkHidden(base, browser, pages, channel)
  // 11. A phone the server gave another version than the one its report names is on that version.
  await pausedFallback(base, browser, pages, channel, versions)
  // 12. and 13. A viewer on the version let go of: another screen's is joined, this screen's own is nobody.
  await mirrorLetGo(base, browser, pages, channel, versions, false)
  await mirrorLetGo(base, browser, pages, channel, versions, true)
  // 14. Another screen's player on the other channel let go of keeps it.
  await mirrorOtherChannel(base, browser, pages, channel)
  noConsoleErrors()
}

run('cut-version: a start cut off from the server on a channel the server still holds counts a version only while another screen is on it', async ({ base }) => {
  const pages = []
  const browser = await launch()
  try {
    await legs(base, browser, pages)
  } finally {
    // A leg that fails leaves out the lines its cut made too: the console check of G10 judges the rest.
    for (const opened of pages) forgetCut(opened)
    await browser.close()
  }
})
