// Gate "scores": Bugün with a score service on (docs/api.md, "The score service"). The demo's
// stand-in answers in the service's shape on the knobs' port, so the real adapter is what runs; the
// real service is never asked.
//   1. On, with a match of the made-up guide in play and a fixture the guide does not have: the
//      match is a band in Şimdi canlı with its two numbers and the minute where the start time
//      stood; the fixture is listed under its competition with the channel words of an event nobody
//      is sure about; the source line says scores come from the score service and when the last one
//      came; no band about scores.
//   2. The score changes: the band shows it within a refresh (30 s while something is live).
//   3. A channel picked for the fixture is stored under the fixture's own id.
//   4. The service stops answering: after a minute the band "Skorlar şu an gelmiyor" stands on top
//      and the day stays; it answers again and the band leaves.
//   5. The match ends: it moves to Bitenler as "{ev} 2–1 {konuk}".
//   6. Off again: no score anywhere, the source line alone, `scores: null`.
// Every state passes the phone audit. Teams are the made-up guide's and invented ones.
//
//   node scripts/e2e/g-scores.mjs --url http://localhost:8880
import { api, expect, launch, run, waitFor } from './lib.mjs'
import { audited, idleRelay, noConsoleErrors, openPhonePlayer, standalone } from './gate-lib.mjs'
import { knob } from './tv-player-lib.mjs'

const CUT_ALLOWED = '.today-comp, .today-side-name--2'
const SOURCE = 'Maç saatleri ve kanallar sağlayıcının yayın akışından gelir.'
const SOURCE_SCORES = /^Maç saatleri ve kanallar sağlayıcının yayın akışından, skorlar skor servisinden gelir\. Son skor \d\d:\d\d\.$/
const PATHS = { 'super-lig': 'soccer/tur.1', 'premier-league': 'soccer/eng.1', 'la-liga': 'soccer/esp.1', nba: 'basketball/nba' }

/** A name as the service writes it: without Turkish letters. */
const plain = (name) => name.replace(/[çÇ]/g, 'c').replace(/[ğĞ]/g, 'g').replace(/[ıİ]/g, 'i').replace(/[öÖ]/g, 'o').replace(/[şŞ]/g, 's').replace(/[üÜ]/g, 'u')
const iso = (ms) => `${new Date(ms).toISOString().slice(0, 16)}Z`

/** One event of a scoreboard, as the service sends it. */
function boardEvent({ id, start, home, away, state = 'pre', name = '', clock = "0'", period = 0, score = [0, 0] }) {
  const team = (n) => ({ displayName: n, shortDisplayName: n, name: n })
  return {
    id,
    date: iso(start),
    status: { displayClock: clock, period, type: { name: name || (state === 'pre' ? 'STATUS_SCHEDULED' : state === 'in' ? 'STATUS_IN_PROGRESS' : 'STATUS_FULL_TIME'), state, completed: state === 'post' } },
    competitions: [{ competitors: [{ homeAway: 'home', team: team(home), score: String(score[0]) }, { homeAway: 'away', team: team(away), score: String(score[1]) }] }],
  }
}

async function setBoards(base, boards) {
  const url = new URL(base)
  url.port = String(Number(url.port) + 1)
  const res = await fetch(`${url.origin}/scores/board`, { method: 'POST', body: JSON.stringify(boards) })
  if (!res.ok) throw new Error(`the stand-in score service refused the boards (${res.status})`)
}

const drawn = (page, id) =>
  page.evaluate((id) => {
    const el = document.querySelector(`[data-event="${id}"]`)
    const text = (q) => (el && el.querySelector(q) ? el.querySelector(q).textContent : '')
    const section = el ? el.closest('[data-section]') : null
    return {
      found: !!el,
      band: !!el && el.classList.contains('today-band'),
      section: section ? section.getAttribute('data-section') : '',
      state: text('.today-state'),
      scores: el ? [...el.querySelectorAll('.today-score')].map((s) => s.textContent) : [],
      name: text('.today-row-name'),
      sub: text('.today-row-sub'),
      say: [...document.querySelectorAll('.today-say')].map((s) => [...s.children].map((c) => c.textContent).join(' / ')),
      source: [...document.querySelectorAll('.today-source')].map((p) => p.textContent),
      allScores: document.querySelectorAll('.today-score').length,
    }
  }, id)

run('scores: a score service puts the score on a live band, lists a match the guide lacks, and says so when it is down', async ({ base }) => {
  await idleRelay(base)
  const before = (await api(base, '/api/today')).body
  expect(before.scores === null, `the demo starts without a score service (scores ${JSON.stringify(before.scores)})`)
  const now = before.now
  // A match of the made-up guide that has started, in a competition the service knows.
  const match = before.events.filter((e) => e.sides && e.competition && PATHS[e.competition.key] && e.start <= now).sort((a, b) => b.start - a.start)[0]
  expect(!!match, `the made-up guide has a match that started, in a competition the service knows (${match ? `${match.sides.home} – ${match.sides.away}, ${match.competition.name}, ${match.state}` : 'none'})`)
  const path = PATHS[match.competition.key]
  const sport = match.competition.key === 'nba' ? 'basketball' : 'football'
  // A fixture the guide does not have, three hours on (or tomorrow's first hours), in a competition of the rights table.
  const fixtureStart = Math.floor(now / 60000) * 60000 + 3 * 3600_000
  const fixture = { id: '900002', start: fixtureStart, home: 'Dere Ayilari', away: 'Orman Kartallari' }
  const live = (score, clock) => boardEvent({ id: '900001', start: match.start + 5 * 60000, home: plain(match.sides.home), away: plain(match.sides.away), state: 'in', name: sport === 'football' ? 'STATUS_FIRST_HALF' : 'STATUS_IN_PROGRESS', clock, period: 1, score })
  const boards = (first) => {
    const out = { [path]: [first] }
    out['basketball/nba'] = (out['basketball/nba'] || []).concat([boardEvent(fixture)])
    return out
  }
  const minute = sport === 'football' ? "38'" : '8:12'
  const minuteShown = sport === 'football' ? "38'" : '1. çeyrek 8:12'

  const browser = await launch()
  try {
    await knob(base, 'scores/fail?status=0')
    await setBoards(base, boards(live([1, 0], minute)))
    await knob(base, 'scores/on')

    // --- 1. on: the score on the band, the fixture listed ---
    const view = await waitFor(async () => (await api(base, '/api/today')).body, (v) => !!v.scores && v.scores.at !== null, { timeout: 15000, what: 'the score service answered' })
    expect(view.scores.source === 'espn' && view.scores.error === null, `/api/today names the service and no fault: ${JSON.stringify(view.scores)}`)
    const scored = view.events.find((e) => e.id === match.id)
    expect(!!scored && scored.state === 'live' && scored.score && scored.score.kind === 'match' && scored.score.home === 1 && scored.score.away === 0 && scored.score.state === minuteShown, `the guide's own event carries the score: ${scored ? `${scored.state} ${JSON.stringify(scored.score)}` : 'gone'}`)
    const listed = view.events.find((e) => e.id === 'espn-900002')
    expect(!!listed && listed.competition && listed.competition.key === 'nba' && listed.sides.home === 'Dere Ayilari' && listed.score === null && listed.channels.every((c) => c.certainty === 'likely'), `the fixture the guide lacks is an event of its own: ${listed ? `${listed.state}, ${listed.channels.map((c) => `${c.name}/${c.certainty}`).join(', ') || 'no channel'}, not in the list: ${listed.notInList.join(', ') || 'none'}` : 'missing'}`)
    expect(view.events.filter((e) => e.sides && e.sides.home === match.sides.home && e.start <= now).length === 1, 'the match is listed once, not once more from the service')

    const phone = await openPhonePlayer(browser, base, '/')
    const page = phone.page
    await page.waitForSelector('.today-band, .today-row, .today-say', { timeout: 30000 })
    await page.evaluate(() => document.fonts.ready)
    await standalone(page)
    const band = await waitFor(() => drawn(page, match.id), (d) => d.band && d.scores.length === 2, { timeout: 20000, what: 'the band with its score' })
    expect(band.section === 'today-live' && band.scores.join('–') === '1–0' && band.state === minuteShown, `the band in Şimdi canlı: ${band.scores.join('–')}, "${band.state}" (section ${band.section})`)
    expect(band.say.length === 0, `no band about scores while the service answers (${band.say.join(' | ') || 'none'})`)
    expect(band.source.length === 1 && SOURCE_SCORES.test(band.source[0]), `the source line says where scores come from, and when the last one came: "${band.source.join(' | ')}"`)
    const row = await drawn(page, 'espn-900002')
    const words = listed.channels.length ? 'muhtemelen ' : listed.notInList.length ? 'kanal listende yok' : 'kanal belli değil'
    expect(row.found && (row.band || (row.name === 'Dere Ayilari – Orman Kartallari' && row.sub.startsWith('NBA, ') && row.sub.indexOf(words) >= 0)), `the fixture on the page: "${row.name}", "${row.sub}" (section ${row.section})`)
    await audited(page, 'scores on, a match in play', { cutAllowed: CUT_ALLOWED })

    // --- 2. the score changes ---
    await setBoards(base, boards(live([2, 0], sport === 'football' ? "52'" : '2:40')))
    const changed = await waitFor(() => drawn(page, match.id), (d) => d.scores.join('–') === '2–0', { timeout: 60000, every: 500, what: 'the new score on the band' })
    expect(changed.scores.join('–') === '2–0' && changed.state !== band.state, `the band follows the score: ${changed.scores.join('–')}, "${changed.state}"`)

    // --- 3. a pick for the fixture ---
    const channel = (await api(base, '/api/channels?limit=1')).body.items[0]
    const picked = await api(base, '/api/today/espn-900002/channel', { method: 'POST', body: { channelId: channel.id } })
    const after = (await api(base, '/api/today')).body.events.find((e) => e.id === 'espn-900002')
    expect(picked.status === 200 && after.chosen && after.chosen.channelId === channel.id, `a channel picked for the fixture is kept under its id (${picked.status}, ${after.chosen ? after.chosen.name : 'none'})`)
    await api(base, '/api/today/espn-900002/channel', { method: 'POST', body: { channelId: null } })

    // --- 4. the service stops answering, and comes back ---
    await knob(base, 'scores/fail?status=503')
    const down = await waitFor(() => drawn(page, match.id), (d) => d.say.length > 0, { timeout: 150000, every: 1000, what: 'the band about scores' })
    expect(down.say.length === 1 && /^Skorlar şu an gelmiyor \/ Maçlar skorsuz görünüyor\. \/ Son skor: \d\d:\d\d\. Yeniden deneniyor\.$/.test(down.say[0]) && down.found, `the service is down: "${down.say.join(' | ')}", the match still listed (${down.found})`)
    const downView = (await api(base, '/api/today')).body
    expect(!!downView.scores.error && downView.events.some((e) => e.id === 'espn-900002'), `/api/today says why and keeps the fixture: "${downView.scores.error}"`)
    await audited(page, 'the score service is down', { cutAllowed: CUT_ALLOWED })
    await knob(base, 'scores/fail?status=0')
    const back = await waitFor(() => drawn(page, match.id), (d) => d.say.length === 0 && d.scores.length === 2, { timeout: 150000, every: 1000, what: 'the band about scores to leave' })
    expect(back.say.length === 0 && back.scores.join('–') === '2–0', `it answers again: no band, the score back (${back.scores.join('–')})`)

    // --- 5. the match ends ---
    await setBoards(base, boards(boardEvent({ id: '900001', start: match.start + 5 * 60000, home: plain(match.sides.home), away: plain(match.sides.away), state: 'post', clock: "90'+4'", period: 2, score: [2, 1] })))
    const ended = await waitFor(() => drawn(page, match.id), (d) => d.found && !d.band && d.section === 'today-done', { timeout: 60000, every: 500, what: 'the match in Bitenler' })
    expect(ended.name === `${match.sides.home} 2–1 ${match.sides.away}`, `Bitenler names it with its score: "${ended.name}", "${ended.sub}"`)
    await audited(page, 'the match is over, with its score', { cutAllowed: CUT_ALLOWED })

    // --- 6. off again ---
    await knob(base, 'scores/off')
    const off = (await api(base, '/api/today')).body
    expect(off.scores === null && off.events.every((e) => e.score === null) && !off.events.some((e) => e.id.indexOf('espn-') === 0), `off: scores ${JSON.stringify(off.scores)}, no score and no fixture of the service in the day`)
    await page.reload({ waitUntil: 'load' })
    await page.waitForSelector('.today-band, .today-row', { timeout: 30000 })
    const plainPage = await drawn(page, match.id)
    expect(plainPage.allScores === 0 && plainPage.say.length === 0 && plainPage.source.join(' | ') === SOURCE, `the page without the service: ${plainPage.allScores} scores, "${plainPage.source.join(' | ')}"`)
    noConsoleErrors()
  } finally {
    await knob(base, 'scores/off').catch(() => {})
    await knob(base, 'scores/fail?status=0').catch(() => {})
    await setBoards(base, {}).catch(() => {})
    await browser.close()
  }
})
