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
//      never moving off its version.
//
//   node scripts/e2e/g-cut-version.mjs --url http://localhost:8880
//
// The cut aborts the television's stream requests and checks for 8 s while its event stream stays up
// (as in gate cut-off, leg 4), so a command still reaches it. "Cannot play" is made in its browser as in
// gate version-join: the server sees the very request from Node, the browser gets bytes that are no
// video. The other screen of leg 3 is a request from here with a token of this server's key, read from
// the television's token. The channel (three or more working versions, near the top of its group) is
// picked at run time. Chrome plays MPEG-TS only through mpegts.js, which never runs on Chromium 53: no
// floor here. Console lines for the requests this gate makes fail are left out of the check.
import { api, deviceId, expect, launch, openTv, run, waitFor } from './lib.mjs'
import { idleRelay, noConsoleErrors, openPhonePlayer, otherChannel, relay } from './gate-lib.mjs'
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
 * for a version's own address starts a cut of CUT_MS.
 */
async function control(tv) {
  const c = { cut: false, learning: false, cutOnWalk: false, walked: null, cutAt: 0, cannot: new Set(), unanswered: 0, asked: [] }
  await tv.context.route((url) => CUT.test(url.pathname), (route) => {
    const url = new URL(route.request().url())
    const version = /^\/live\/e\/(\d+)\.ts$/.exec(url.pathname)
    if (version && c.cutOnWalk && c.walked === null) {
      c.walked = Number(version[1])
      c.learning = false
      c.cut = true
      c.cutAt = Date.now()
      setTimeout(() => { c.cut = false }, CUT_MS)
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
      fetch(url.toString(), { signal: stop.signal }).then((res) => {
        const entry = Number(res.headers.get('x-bam-entry'))
        c.asked.push(`${shown(url)} ${res.status}${entry ? ` (${entry})` : ''}, no video here`)
        if (c.learning && res.status === 200 && entry) c.cannot.add(entry)
        setTimeout(() => stop.abort(), 1500)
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

/** The television's state until it stops starting, with the states it went through. */
async function settle(page, what) {
  const seen = []
  const end = await until(async () => {
    const s = await playerState(page)
    const k = s ? `${s.state}${s.row ? ` "${s.row}"` : ''}` : 'no player'
    if (seen[seen.length - 1] !== k) seen.push(k)
    return s
  }, (s) => !!s && s.state !== 'starting', { what, timeout: 40000, every: 250 })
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
