// Gate "today": Bugün (SPEC 4).
//   1. The page lists the day's events of /api/today in the order of the page: Şimdi canlı and Az
//      sonra as bands, then Daha sonra, Yarın and Bitenler as time-led rows, each section holding the
//      events of its state in the server's order; then Favoriler and the source line. What is on air
//      in the house moves first in Şimdi canlı (checked in 4).
//   2. No score service is chosen (`scores: null`): SPEC 11 makes that the score-source-down state
//      of 4.5. The band "Skorlar şu an gelmiyor" with its sentence sits on top, before the first
//      section; no score is drawn anywhere, a live band says "Başlangıç {saat}" and a coming one its
//      time. A day with scores (invented, 7) has no such band.
//   3. One tap on "Telefonda aç" on a live band whose channel the guide is sure of plays that channel
//      here; after "Küçült" Bugün is back, the strip shows the channel and the band reads
//      "Telefonda açık" where its buttons stood. × stops it.
//   4. A guessed channel (the made-up guide is sure of every event, so the page's /api/today answer is
//      rewritten: one live match gets two guessed channels; the choice itself goes to the real
//      server): the band says "Muhtemelen A ya da B" with "Kanal seç" and no one-tap button; the sheet
//      lists the two; "Telefonda aç" on one plays it and stores it. The server has it, a second phone
//      on Bugün shows it at once ("Seçtiğin kanal"), and it is still there after a reload.
//   5. The question (SPEC 4.8): while the second phone plays one match, "Telefonda aç" on another asks
//      first, naming what would end; "Vazgeç" starts nothing and the second phone plays on; asked
//      again, its "Telefonda aç" plays here and the second phone stops.
//   6. 320 wide and a desktop window (the 480 column in the middle) hold the layout.
//   7. What the made-up guide cannot show, drawn from its answer rewritten with invented data (no
//      real team, player or driver): an event nobody knows the channel of (Kanal seç with the
//      channels whose guide is empty then, or none); a day with no matches, with favourites and
//      without them (then the sentence does not point to them); a busy evening with
//      scores as a score service would give them (a match, tennis by sets, a Formula 1 session);
//      a live race without a score service. These check the screen's code paths only: no score
//      service exists yet, and the score's shape is the phone's own assumption (core/today.ts).
//      An invented Az sonra band too: the run starts too late for the made-up guide's own.
//   8. The refresh (SPEC 11): with a live event Bugün asks for the day again within 30 s; nothing
//      while the page is hidden; shown again it asks at once, and a failed answer keeps the day.
// Every state passes the phone audit (SPEC 12); a band's competition may end in an ellipsis, as the
// SPEC asks.
//
//   node scripts/e2e/g-today.mjs --url http://localhost:8880
//
// The favourites it adds and the channel it picks are taken off again. Every name comes from the
// demo's made-up guide, read at run time.
import { api, expect, launch, openDesktop, openPhone, run, waitFor } from './lib.mjs'
import { audited, idleRelay, noConsoleErrors, openPhonePlayer, setHidden, standalone, startHere, stripLines } from './gate-lib.mjs'

const SECTIONS = [
  { state: 'live', id: 'today-live', head: 'Şimdi canlı', bands: true },
  { state: 'soon', id: 'today-soon', head: 'Az sonra', bands: true },
  { state: 'later', id: 'today-later', head: 'Daha sonra', bands: false },
  { state: 'tomorrow', id: 'today-tomorrow', head: 'Yarın', bands: false },
  { state: 'done', id: 'today-done', head: 'Bitenler', bands: false },
]
const SOURCE = 'Maç saatleri ve kanallar sağlayıcının yayın akışından gelir.'
/** The score-source-down band (SPEC 4.5), which SPEC 11 shows while no score service exists. */
const NO_SCORES = ['Skorlar şu an gelmiyor', 'Yayın akışındaki maçlar skorsuz görünüyor. Akışta olmayan maçlar skorlar gelince geri gelir.']
/** Ellipses the SPEC asks for: a band's competition, a side's name at the end of its ladder. */
const CUT_ALLOWED = '.today-comp, .today-side-name--2'

const clock = (ms) => {
  const d = new Date(ms)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}
const nameOf = (e) => `${e.sides.home} – ${e.sides.away}`

/** The page as drawn: the sections of the day with their events, then what follows them. */
const drawn = (page) =>
  page.evaluate(() => {
    const slot = document.querySelector('[data-slot="today-events"]')
    const fav = document.querySelector('#today-favorites')
    const source = [...document.querySelectorAll('.today-source')]
    const after = (a, b) => !!a && !!b && !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)
    return {
      sections: slot
        ? [...slot.querySelectorAll('[data-section]')].map((s) => ({
            id: s.getAttribute('data-section'),
            head: (s.querySelector('.ui-head') || {}).textContent || '',
            bands: [...s.querySelectorAll('.today-band')].map((b) => b.getAttribute('data-event')),
            rows: [...s.querySelectorAll('.today-row')].map((b) => b.getAttribute('data-event')),
          }))
        : null,
      favorites: !!fav && after(slot, fav),
      source: source.map((p) => p.textContent),
      sourceLast: source.length > 0 && after(fav || slot, source[0]),
      say: [...document.querySelectorAll('.today-say')].map((s) => [...s.children].map((c) => c.textContent).join(' / ')),
      sayFirst: !!slot && !!slot.firstElementChild && slot.firstElementChild.classList.contains('today-say'),
      scores: document.querySelectorAll('.today-score, .today-set, .today-pos').length,
      states: [...document.querySelectorAll('.today-band')].map((b) => ({ id: b.getAttribute('data-event'), state: b.getAttribute('data-state'), text: (b.querySelector('.today-state') || {}).textContent || '' })),
    }
  })

/** The page's order and the server's, read together until they agree (an event may change state meanwhile). */
async function sameOrder(base, page) {
  let last = null
  await waitFor(
    async () => {
      const view = (await api(base, '/api/today')).body
      const page_ = await drawn(page)
      const want = SECTIONS.map((s) => ({ s, ids: view.events.filter((e) => e.state === s.state).map((e) => e.id) })).filter((x) => x.ids.length)
      const got = page_.sections || []
      const ok =
        got.length === want.length &&
        want.every((w, i) => {
          const g = got[i]
          const ids = w.s.bands ? g.bands : g.rows
          return g.id === w.s.id && g.head === w.s.head && ids.join(',') === w.ids.join(',') && (w.s.bands ? g.rows.length === 0 : g.bands.length === 0)
        })
      last = { view, page: page_, want, ok }
      return last
    },
    (x) => x.ok,
    { timeout: 20000, what: "the page's sections to match /api/today" },
  ).catch((error) => {
    console.log(`  ..  page ${JSON.stringify(last && last.page.sections)}`)
    throw error
  })
  return last
}

/** A page's /api/today answer rewritten: the event's channels become two guesses, the rest as served. */
async function guessOn(context, id, a, b) {
  await context.route(
    (url) => url.pathname === '/api/today',
    async (route) => {
      const res = await route.fetch()
      const view = await res.json()
      for (const e of view.events) {
        if (e.id === id) e.channels = [{ channelId: a.channelId, name: a.name, certainty: 'likely' }, { channelId: b.channelId, name: b.name, certainty: 'likely' }]
      }
      await route.fulfill({ response: res, json: view })
    },
  )
}

const band = (id) => `.today-band[data-event="${id}"]`
const bandActs = (page, id) => page.evaluate((sel) => [...document.querySelectorAll(`${sel} .today-acts button`)].map((b) => b.textContent.trim()), band(id))
const playerState = (page) => page.evaluate(() => (document.querySelector('[data-player]') || { getAttribute: () => null }).getAttribute('data-player'))
const playing = (page) => page.waitForFunction(() => document.getElementById('video').currentTime > 1.5, null, { timeout: 30000 })
const holding = async (base) => (await api(base, '/api/relay/status')).body.holding || []
const versionsOf = async (base, channelId) => (await api(base, `/api/channels/${encodeURIComponent(channelId)}`)).body.variants.map((v) => `live:${v.id}`)

async function ready(page) {
  await page.waitForSelector('.today-band, .today-row, .today-say', { timeout: 30000 })
  await page.evaluate(() => document.fonts.ready)
}

// --- invented answers (7) ---------------------------------------------------------------------------

const MIN = 60000
const clone = (x) => JSON.parse(JSON.stringify(x))
const overlaps = (a, b) => a.start < b.stop && a.stop > b.start

/** The event's channels forgotten; `holes` channels of the list whose guide is empty from its start hour. */
function unknownDay(view, id, holes) {
  const v = clone(view)
  const ev = v.events.find((e) => e.id === id)
  ev.channels = []
  ev.notInList = []
  ev.chosen = null
  // Channels of the list that carry nothing sure while it is on: the phone offers those.
  const free = []
  for (const e of v.events) {
    for (const c of e.channels) {
      const busy = v.events.some((o) => o.id !== id && overlaps(o, ev) && o.channels.some((x) => x.certainty === 'guide' && x.channelId === c.channelId))
      if (!busy && !free.some((f) => f.channelId === c.channelId)) free.push({ channelId: c.channelId, name: c.name })
    }
  }
  const hour = `${String(new Date(ev.start).getHours()).padStart(2, '0')}:00`
  v.guide.holes = free.slice(0, holes).map((c) => ({ channelId: c.channelId, name: c.name, from: hour, to: '24:00' }))
  return v
}

/** Nothing today: tomorrow's events only. */
function quietDay(view) {
  const v = clone(view)
  v.events = v.events.filter((e) => e.state === 'tomorrow')
  return v
}

/** A busy evening with scores (invented players, drivers and competition): a match, tennis by sets, a Formula 1 session. */
function busyDay(view, matchId, channelOf) {
  const v = clone(view)
  const t = (m) => v.now + m * MIN
  const match = Object.assign(clone(v.events.find((e) => e.id === matchId)), { score: { kind: 'match', state: "10'", home: 0, away: 0 } })
  const base = { title: null, night: false, liveMark: 'live', notInList: [], chosen: null, replay: null, state: 'live' }
  const tennis = Object.assign({}, base, {
    id: 'invented.tennis', kind: 'tennis', competition: { key: 'invented-open', name: 'Tenis, Liman Açık' }, sides: { home: 'Ardıç', away: 'Bozkurt' }, round: 'Yarı final',
    start: t(-70), stop: t(110), channels: [], score: { kind: 'tennis', state: '2. set', home: [6, 3], away: [4, 5] },
  })
  const race = Object.assign({}, base, {
    id: 'invented.race', kind: 'race', competition: { key: 'formula-1', name: 'Formula 1' }, title: 'Kuzey Denizi Grand Prix', sides: null, round: 'Sıralama',
    start: t(-30), stop: t(30), channels: [{ channelId: channelOf.channelId, name: channelOf.name, certainty: 'guide' }], score: { kind: 'race', state: 'Q2', first: 'Kayalı', second: 'Ormanlı', gap: '+0,118' },
  })
  const soon = Object.assign({}, base, {
    id: 'invented.soon', kind: 'match', state: 'soon', competition: { key: 'invented-league', name: 'Kuzey Ligi' }, sides: { home: 'Dere Spor', away: 'Orman FK' }, round: '3. Hafta',
    start: t(20), stop: t(125), channels: [{ channelId: channelOf.channelId, name: channelOf.name, certainty: 'guide' }], score: null, liveMark: null,
  })
  v.events = [match, tennis, race, soon].concat(v.events.filter((e) => e.state === 'later'))
  return v
}

/** The made-up guide's race, live, with no score service. */
function raceLive(view, raceId) {
  const v = clone(view)
  const race = v.events.find((e) => e.id === raceId)
  Object.assign(race, { state: 'live', start: v.now - 20 * MIN, stop: v.now + 100 * MIN })
  v.events = [race].concat(v.events.filter((e) => e !== race))
  return v
}

/** A phone on Bugün whose /api/today answer is rewritten by `rewrite` (and /api/home by `home`). */
async function inventedPhone(browser, base, rewrite, name, home = null) {
  const opened = await openPhone(browser, base, { path: '/', name })
  await opened.context.route(
    (url) => url.pathname === '/api/today',
    async (route) => {
      const res = await route.fetch()
      await route.fulfill({ response: res, json: rewrite(await res.json()) })
    },
  )
  if (home) {
    await opened.context.route(
      (url) => url.pathname === '/api/home',
      async (route) => {
        const res = await route.fetch()
        await route.fulfill({ response: res, json: home(await res.json()) })
      },
    )
  }
  await opened.page.reload({ waitUntil: 'load' })
  await ready(opened.page)
  await standalone(opened.page)
  return opened
}

/** A band as drawn: its top line, its sides (name and score parts), its channel words and actions. */
const bandOf = (page, id) =>
  page.evaluate((sel) => {
    const b = document.querySelector(sel)
    if (!b) return null
    const text = (q) => (b.querySelector(q) || {}).textContent || ''
    return {
      comp: text('.today-comp'),
      state: text('.today-state'),
      sides: [...b.querySelectorAll('.today-side')].map((s) => ({
        pos: (s.querySelector('.today-pos') || {}).textContent || '',
        name: [...(s.querySelector('.today-side-name') || { childNodes: [] }).childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join(''),
        score: (s.querySelector('.today-score') || {}).textContent || '',
        sets: [...s.querySelectorAll('.today-set')].map((x) => x.textContent + (x.classList.contains('today-set--now') ? '*' : '')),
      })),
      ch: text('.today-ch'),
      acts: [...b.querySelectorAll('.today-acts button')].map((x) => x.textContent.trim()),
    }
  }, band(id))

const sheetOf = (page) =>
  page.evaluate(() => {
    const box = document.querySelector('.ui-sheet-wrap--shown')
    if (!box) return null
    return {
      say: (box.querySelector('.ui-sheet-say') || {}).textContent || '',
      picks: [...box.querySelectorAll('.ui-chpick')].map((p) => ({ id: p.getAttribute('data-channel'), sub: p.querySelector('.ui-chpick-sub').textContent })),
      more: (box.querySelector('.ui-sheet-more') || {}).textContent || '',
    }
  })

run('today: Bugün lists the day in page order; one tap plays; a chosen channel is remembered for the house', async ({ base }) => {
  await idleRelay(base)
  const today = (await api(base, '/api/today')).body
  expect(today.scores === null && today.guide && today.guide.available, `/api/today has a guide and no score service (scores ${JSON.stringify(today.scores)})`)
  const lives = today.events.filter((e) => e.state === 'live' && e.sides && e.channels.some((c) => c.certainty === 'guide'))
  expect(lives.length >= 2, `the made-up guide has two live matches on sure channels (${lives.length})`)
  const match = lives[0]
  const sure = match.channels.find((c) => c.certainty === 'guide')
  // The event to guess on, and a second channel of the list to guess with.
  const target = lives[1]
  const own = target.channels.find((c) => c.certainty === 'guide')
  const elsewhere = today.events.map((e) => e.channels[0]).find((c) => c && c.channelId !== own.channelId && c.channelId !== sure.channelId)
  expect(!!elsewhere, `a second channel to guess with (${elsewhere ? elsewhere.name : 'none'})`)
  const choose = (channelId) => api(base, `/api/today/${encodeURIComponent(target.id)}/channel`, { method: 'POST', body: { channelId } })
  await choose(null)

  // Favourites: four channels of a home group and the match's channel, so Bugün has them to show.
  const before = (await api(base, '/api/home')).body.favoriteChannels.map((c) => c.id)
  const groups = (await api(base, '/api/groups?kind=live')).body.groups
  const pool = (await api(base, `/api/channels?group=${encodeURIComponent(groups.filter((g) => !g.hidden && !g.abroad)[0].id)}&limit=8`)).body.items
  const seed = pool.slice(0, 4).map((c) => c.id).concat([sure.channelId]).filter((id, i, all) => all.indexOf(id) === i)
  const added = seed.filter((id) => before.indexOf(id) < 0)
  for (const id of added) await api(base, '/api/favorites', { method: 'POST', body: { kind: 'live', id, on: true } })

  const browser = await launch()
  try {
    const phone = await openPhonePlayer(browser, base, '/')
    const page = phone.page
    await ready(page)
    await standalone(page)

    // --- 1. the order of the page ---
    const order = await sameOrder(base, page)
    const summary = order.want.map((w) => `${w.s.head} ${w.ids.length}`).join(', ')
    expect(order.ok, `the sections in page order, each with the events of its state in the server's order (${summary})`)
    expect(order.page.favorites && order.page.sourceLast && order.page.source[0] === SOURCE, `then Favoriler, then the source line: "${order.page.source[0]}"`)

    // --- 2. no score service: the 4.5 band on top, no score, the start time ---
    expect(
      order.page.say.join(' | ') === `${NO_SCORES[0]} / ${NO_SCORES[1]}` && order.page.sayFirst,
      `the score-source-down band on top: ${order.page.say.join(' | ') || 'none'}`,
    )
    expect(order.page.scores === 0, `no score drawn anywhere (${order.page.scores})`)
    const states = order.page.states.map((b) => {
      const e = order.view.events.find((x) => x.id === b.id)
      return { b, want: e.state === 'live' ? `Başlangıç ${clock(e.start)}` : clock(e.start) }
    })
    expect(states.length > 0 && states.every((x) => x.b.text === x.want), `a live band says when it began, a coming one its time (${states.map((x) => x.b.text).join(', ')})`)
    expect((await bandActs(page, match.id)).join(',') === "Telefonda aç,TV'de aç", `a live band on a sure channel has "Telefonda aç" and "TV'de aç" (${(await bandActs(page, match.id)).join(', ')})`)
    await audited(page, 'Bugün', { cutAllowed: CUT_ALLOWED })

    // --- 3. one tap ---
    const open = page.locator(`${band(match.id)} .today-acts button:not([aria-busy="true"])`, { hasText: 'Telefonda aç' })
    await open.waitFor({ timeout: 10000 })
    await open.click()
    await waitFor(() => playerState(page), (s) => !!s && s !== 'empty' && s !== 'idle', { timeout: 10000, what: 'the player' })
    await playing(page)
    // The player shows the match the band opened (SPEC 6.1): its top line and its two sides.
    const block = await waitFor(
      () => page.evaluate(() => {
        const m = document.querySelector('.player-match')
        return m ? { id: m.getAttribute('data-event'), comp: (m.querySelector('.player-match-comp') || {}).textContent || '', sides: [...m.querySelectorAll('.player-side-name')].map((s) => s.textContent) } : null
      }),
      (x) => !!x,
      { timeout: 8000, what: 'the match block' },
    )
    expect(block.id === match.id && block.sides.join(' / ') === `${match.sides.home} / ${match.sides.away}` && !!block.comp, `the player shows the match: "${block.comp}", ${block.sides.join(' / ')}`)
    await audited(page, 'the player on a match')
    const versions = await versionsOf(base, sure.channelId)
    let held = await holding(base)
    expect(held.length === 1 && versions.indexOf(held[0]) >= 0, `one tap plays the match's channel, ${sure.name} (the server holds ${held.length} stream, one of its versions: ${versions.indexOf(held[0]) >= 0})`)
    await page.locator('.ui-min').click()
    await page.waitForSelector('.strip.strip--here', { timeout: 8000 })
    await page.waitForFunction(() => location.pathname === '/', null, { timeout: 5000 })
    const strip = await stripLines(page, 'here')
    expect(!strip.title && strip.sides.join(' / ') === `${match.sides.home} / ${match.sides.away}`, `after "Küçült" Bugün is back and the strip shows the match, not the channel (${strip.sides.join(' / ') || strip.title})`)
    await page.waitForSelector(`${band(match.id)} .ui-onhere`, { timeout: 8000 })
    const onHere = await page.$eval(band(match.id), (b) => ({ here: (b.querySelector('.ui-onhere') || {}).textContent, buttons: [...b.querySelectorAll('.today-acts .ui-btn')].map((x) => x.textContent.trim()) }))
    expect(onHere.here === 'Telefonda açık', `the band reads "Telefonda açık" (${onHere.here}; ${onHere.buttons.join(', ') || 'no other button'})`)
    await audited(page, 'Bugün, the match on air here', { cutAllowed: CUT_ALLOWED })
    await page.locator('.strip-key[aria-label="Durdur"]').click()
    await page.waitForFunction(() => !document.querySelector('.strip'), null, { timeout: 8000 })
    await idleRelay(base)
    expect(true, '× stops it and frees the connection')

    // --- 4. a guessed channel, chosen ---
    await guessOn(phone.context, target.id, own, elsewhere)
    await page.reload({ waitUntil: 'load' })
    await ready(page)
    await standalone(page)
    const guessed = `Muhtemelen ${own.name} ya da ${elsewhere.name}`
    await page.waitForSelector(`${band(target.id)} .today-ch--soft`, { timeout: 10000 })
    const words = await page.$eval(`${band(target.id)} .today-ch`, (e) => e.textContent)
    expect(words === guessed, `a guessed channel: "${words}"`)
    expect((await bandActs(page, target.id)).join(',') === 'Kanal seç', `"Kanal seç", and no one-tap button (${(await bandActs(page, target.id)).join(', ')})`)

    const second = await openPhonePlayer(browser, base, '/')
    await guessOn(second.context, target.id, own, elsewhere)
    await second.page.reload({ waitUntil: 'load' })
    await ready(second.page)
    await second.page.waitForSelector(`${band(target.id)} .today-ch--soft`, { timeout: 10000 })

    await page.locator(`${band(target.id)} .today-acts button`, { hasText: 'Kanal seç' }).click()
    await page.waitForSelector(`.ui-sheet-wrap--shown [data-pick="${target.id}"] .ui-chpick`, { timeout: 5000 })
    await page.waitForTimeout(300)
    const sheet = await page.evaluate(() => {
      const box = document.querySelector('.ui-sheet-wrap--shown')
      return {
        title: (box.querySelector('.ui-sheet-title') || {}).textContent || '',
        say: (box.querySelector('.ui-sheet-say') || {}).textContent || '',
        picks: [...box.querySelectorAll('.ui-chpick')].map((p) => ({ id: p.getAttribute('data-channel'), sub: p.querySelector('.ui-chpick-sub').textContent, acts: [...p.querySelectorAll('button')].map((b) => b.textContent.trim()) })),
        end: (box.querySelector('.ui-sheet-end') || {}).textContent || '',
      }
    })
    expect(sheet.title === nameOf(target), `"Kanal seç" opens on the match (${sheet.title})`)
    expect(sheet.say.startsWith('Bu maç yayın akışında yok.') && sheet.say.endsWith('muhtemelen bu ikisinden birinde.'), `it says why: "${sheet.say}"`)
    expect(sheet.picks.map((p) => p.id).join(',') === `${own.channelId},${elsewhere.channelId}` && sheet.picks.every((p) => p.acts.join(',') === "Telefonda aç,TV'de aç"), `it lists the two guesses, each with "Telefonda aç" and "TV'de aç" (${sheet.picks.length})`)
    expect(sheet.end === 'Seçtiğin kanal bu maç için hatırlanır.', `and ends: "${sheet.end}"`)
    await audited(page, 'Kanal seç', { cutAllowed: CUT_ALLOWED })

    const pickHere = page.locator(`.ui-chpick[data-channel="${elsewhere.channelId}"] button:not([aria-busy="true"])`, { hasText: 'Telefonda aç' })
    await pickHere.waitFor({ timeout: 10000 })
    await pickHere.click()
    await waitFor(() => playerState(page), (s) => !!s && s !== 'empty' && s !== 'idle', { timeout: 10000, what: 'the player' })
    await playing(page)
    const otherVersions = await versionsOf(base, elsewhere.channelId)
    held = await holding(base)
    expect(held.length === 1 && otherVersions.indexOf(held[0]) >= 0, `"Telefonda aç" in the sheet plays ${elsewhere.name} here`)
    const stored = await waitFor(async () => (await api(base, '/api/today')).body.events.find((e) => e.id === target.id), (e) => !!e && !!e.chosen, { timeout: 5000, what: 'the choice on the server' })
    expect(stored.chosen.channelId === elsewhere.channelId, `the server keeps it for the household (${stored.chosen.name})`)
    const chosenOn = (p) => p.evaluate((sel) => {
      const b = document.querySelector(`${sel} .today-ch--chosen`)
      return b ? { name: (b.querySelector('.today-ch-name') || {}).textContent, small: (b.querySelector('small') || {}).textContent } : null
    }, band(target.id))
    const there = await waitFor(() => chosenOn(second.page), (x) => !!x, { timeout: 8000, what: 'the choice on the second phone' })
    expect(there.name === elsewhere.name && there.small === 'Seçtiğin kanal', `a second phone on Bugün shows it at once, without a reload: "${there.name}", "${there.small}"`)
    // While the first phone plays it, the band on the second phone says so as the strip would
    // (SPEC 4.3, on air in this house): the lamp and "{ad} ekranında açık", no buttons.
    const secondLamp = await waitFor(
      () => second.page.evaluate((sel) => {
        const b = document.querySelector(sel)
        return b ? { lamp: (b.querySelector('.ui-onthere') || {}).textContent || '', acts: b.querySelectorAll('.today-acts button').length } : null
      }, band(target.id)),
      (x) => !!x && !!x.lamp,
      { timeout: 8000, what: 'the lamp on the second phone' },
    )
    expect(/ ekranında açık$/.test(secondLamp.lamp) && secondLamp.acts === 0, `there, while the first phone plays it, the band reads "${secondLamp.lamp}", no buttons (${secondLamp.acts})`)

    await page.locator('.ui-min').click()
    await page.waitForSelector('.strip.strip--here', { timeout: 8000 })
    const firstLive = () => page.evaluate(() => [...document.querySelectorAll('[data-section="today-live"] .today-band')].map((b) => b.getAttribute('data-event')))
    const lit = await waitFor(firstLive, (ids) => ids[0] === target.id, { timeout: 8000, what: 'the band on air first' })
    expect(lit[0] === target.id && lit.indexOf(match.id) > 0, `what is on air in the house comes first in Şimdi canlı (${lit.length} bands)`)
    await page.locator('.strip-key[aria-label="Durdur"]').click()
    await page.waitForFunction(() => !document.querySelector('.strip'), null, { timeout: 8000 })
    const secondActs = await waitFor(() => bandActs(second.page, target.id), (a) => a.length > 0, { timeout: 8000, what: 'the buttons on the second phone' })
    expect(secondActs.join(',') === "Telefonda aç,TV'de aç", `once it stops, the chosen channel gives the band on the second phone its one-tap buttons (${secondActs.join(', ')})`)
    await page.reload({ waitUntil: 'load' })
    await ready(page)
    await standalone(page)
    const kept = await waitFor(() => chosenOn(page), (x) => !!x, { timeout: 10000, what: 'the choice after a reload' })
    expect(kept.name === elsewhere.name, `after a reload the band still shows the chosen channel (${kept.name})`)
    await audited(page, 'Bugün, a chosen channel', { cutAllowed: CUT_ALLOWED })
    await page.locator(`${band(target.id)} .today-ch--chosen`).click()
    await page.waitForSelector(`.ui-sheet-wrap--shown [data-pick="${target.id}"] .ui-chpick`, { timeout: 5000 })
    const firstPick = await page.$eval('.ui-sheet-wrap--shown .ui-chpick', (p) => ({ id: p.getAttribute('data-channel'), sub: p.querySelector('.ui-chpick-sub').textContent }))
    expect(firstPick.id === elsewhere.channelId && firstPick.sub === 'Seçtiğin kanal', `the chosen channel reopens the sheet, itself first: "${firstPick.sub}"`)
    await page.locator('.ui-sheet-wrap--shown .ui-sheet-close').click()
    await page.waitForFunction(() => !document.querySelector('.ui-sheet-wrap--shown'), null, { timeout: 5000 })
    await idleRelay(base)

    // --- 5. the question ---
    const busy = second.page.locator(`${band(match.id)} .today-acts button:not([aria-busy="true"])`, { hasText: 'Telefonda aç' })
    await busy.waitFor({ timeout: 10000 })
    await busy.click()
    await playing(second.page)
    await page.waitForSelector('.strip[data-strip="elsewhere"]', { timeout: 15000 })
    // The other phone is named one way everywhere (SPEC 6.4 "{ad} ekranında açık"): the strip, the
    // band of the match it plays (the lamp, no buttons) and the question.
    const stripWhere = await waitFor(
      () => page.evaluate(() => (document.querySelector('.strip[data-strip="elsewhere"] .strip-where-text') || {}).textContent || ''),
      (w) => / ekranında açık$/.test(w),
      { timeout: 8000, what: 'the strip naming the other phone' },
    )
    const otherLamp = await waitFor(
      () => page.evaluate((sel) => {
        const b = document.querySelector(sel)
        return b ? { lamp: (b.querySelector('.ui-onthere') || {}).textContent || '', buttons: b.querySelectorAll('.today-acts button').length } : null
      }, band(match.id)),
      (x) => !!x && !!x.lamp,
      { timeout: 8000, what: 'the band of the match the other phone plays' },
    )
    expect(otherLamp.lamp === stripWhere && otherLamp.buttons === 0, `the band of the match the other phone plays reads the lamp and "${otherLamp.lamp}" as the strip does ("${stripWhere}"), no buttons (${otherLamp.buttons})`)
    // Its channel was opened from a band, from no group: in its Kumanda layer Önceki and Sonraki rest.
    await page.locator('.strip[data-strip="elsewhere"] .strip-body').click()
    await page.waitForSelector('.remote .ui-keys', { timeout: 8000 })
    const zapKeys = await waitFor(
      () => page.$$eval('.remote .ui-key', (ks) => ks.filter((k) => /Önceki|Sonraki/.test(k.textContent)).map((k) => k.disabled)),
      (ks) => ks.length === 2 && ks.every(Boolean),
      { timeout: 5000, what: 'the zap pair at rest' },
    ).catch(async () => page.$$eval('.remote .ui-key', (ks) => ks.filter((k) => /Önceki|Sonraki/.test(k.textContent)).map((k) => k.disabled)))
    expect(zapKeys.length === 2 && zapKeys.every(Boolean), `the other phone's channel comes from no group: in the Kumanda layer Önceki and Sonraki rest (${zapKeys.join(', ')})`)
    await audited(page, 'the Kumanda layer for another phone')
    await page.locator('.ui-min').click()
    await page.waitForFunction(() => location.pathname === '/', null, { timeout: 5000 })
    const ask = page.locator(`${band(target.id)} .today-acts button:not([aria-busy="true"])`, { hasText: 'Telefonda aç' })
    await ask.waitFor({ timeout: 10000 })
    await ask.click()
    await page.waitForSelector('.ui-sheet-wrap--shown .ui-ask', { timeout: 5000 })
    await page.waitForTimeout(300)
    const question = await page.evaluate(() => {
      const box = document.querySelector('.ui-sheet-wrap--shown')
      return {
        title: (box.querySelector('.ui-sheet-title') || {}).textContent || '',
        say: (box.querySelector('.ui-sheet-say') || {}).textContent || '',
        what: (box.querySelector('.ui-sheet-say b') || {}).textContent || '',
        choices: [...box.querySelectorAll('.ui-ask .ui-pick-label')].map((l) => l.textContent),
        close: (box.querySelector('.ui-sheet-close') || {}).textContent || '',
        player: !!document.querySelector('[data-player]'),
      }
    })
    expect(question.title === nameOf(target) && question.what === nameOf(match), `"Telefonda aç" while another phone plays asks first, naming what would end: "${question.say}"`)
    expect(question.say.startsWith('Tek bağlantımız var.') && question.choices.join(',') === 'Telefonda aç,Televizyonda aç' && question.close === 'Vazgeç', `with "Telefonda aç", "Televizyonda aç" and "Vazgeç" (${question.choices.join(', ')})`)
    expect(!question.player, 'nothing has started meanwhile: the player is not open')
    const named = stripWhere.replace(/ açık$/, '')
    expect(question.say.indexOf(`${named}ki ${question.what}`) >= 0, `the question names the other phone as the strip does: "${named}ki ${question.what}"`)
    await audited(page, 'the question', { cutAllowed: CUT_ALLOWED })
    await page.locator('.ui-sheet-wrap--shown .ui-sheet-close').click()
    await page.waitForFunction(() => !document.querySelector('.ui-sheet-wrap--shown'), null, { timeout: 5000 })
    const t0 = await second.page.evaluate(() => document.getElementById('video').currentTime)
    await page.waitForTimeout(1500)
    const t1 = await second.page.evaluate(() => document.getElementById('video').currentTime)
    held = await holding(base)
    expect(held.length === 1 && versions.indexOf(held[0]) >= 0 && t1 > t0 && (await page.evaluate(() => location.pathname)) === '/', `"Vazgeç" starts nothing here; the other phone plays on (${held.length} stream, ${(t1 - t0).toFixed(1)} s on)`)
    // Asked again, "Telefonda aç" takes the connection: the chosen channel plays here, the other phone stops.
    await ask.click()
    await page.waitForSelector('.ui-sheet-wrap--shown .ui-ask', { timeout: 5000 })
    await page.locator('.ui-sheet-wrap--shown .ui-ask .ui-pick', { hasText: 'Telefonda aç' }).click()
    await waitFor(() => playerState(page), (s) => !!s && s !== 'empty' && s !== 'idle', { timeout: 10000, what: 'the player' })
    await playing(page)
    held = await waitFor(() => holding(base), (h) => h.length === 1 && otherVersions.indexOf(h[0]) >= 0, { timeout: 10000, what: 'the chosen channel held' })
    const stopped = await waitFor(
      async () => {
        const a = await second.page.evaluate(() => document.getElementById('video').currentTime)
        await second.page.waitForTimeout(1200)
        return { a, b: await second.page.evaluate(() => document.getElementById('video').currentTime) }
      },
      (x) => x.b === x.a,
      { timeout: 15000, what: 'the other phone to stop' },
    )
    expect(otherVersions.indexOf(held[0]) >= 0 && stopped.b === stopped.a, `asked again, "Telefonda aç" takes the connection: ${elsewhere.name} plays here, the other phone stops`)
    await second.context.close()
    await phone.context.close()

    // --- 6. 320 wide, and a desktop window ---
    const narrow = await openPhone(browser, base, { path: '/?engine=hlsjs', size: { width: 320, height: 640 }, name: 'phone 320 wide' })
    await ready(narrow.page)
    await standalone(narrow.page)
    await audited(narrow.page, 'Bugün at 320', { cutAllowed: CUT_ALLOWED })
    const tight = await narrow.page.evaluate(() => Math.round(Math.max(...[...document.querySelectorAll('.today-acts button')].map((b) => b.getBoundingClientRect().right))))
    expect(tight <= 320, `at 320 a band's buttons stay inside the screen (right edge ${tight})`)
    // A band's foot trades its buttons for the lamp and back: its channel name fits again each time,
    // never clipped mid-word (the name ladder follows its box).
    await idleRelay(base)
    const clipped = () =>
      narrow.page.evaluate(() => [...document.querySelectorAll('.today-ch-name')].filter((n) => n.scrollWidth > n.clientWidth + 1).map((n) => `${n.textContent} ${n.scrollWidth}>${n.clientWidth}`))
    await narrow.page.locator(`${band(match.id)} .today-acts button:not([aria-busy="true"])`, { hasText: 'Telefonda aç' }).click()
    await startHere(narrow.page)
    await narrow.page.waitForFunction(() => document.getElementById('video').currentTime > 1, null, { timeout: 30000 })
    await narrow.page.locator('.ui-min').click()
    await narrow.page.waitForSelector('.strip.strip--here', { timeout: 8000 })
    const playingCut = await clipped()
    await narrow.page.locator('.strip-key[aria-label="Durdur"]').click()
    await narrow.page.waitForSelector('.strip', { state: 'detached', timeout: 8000 })
    await narrow.page.waitForTimeout(500)
    const stoppedCut = await clipped()
    expect(playingCut.length === 0 && stoppedCut.length === 0, `at 320 every band's channel name fits with the lamp and again after × (${playingCut.concat(stoppedCut).join(', ') || 'none clipped'})`)
    await narrow.context.close()

    const desk = await openDesktop(browser, base, { path: '/', size: { width: 1000, height: 800 }, name: 'desktop 1000 wide' })
    await ready(desk.page)
    const column = await desk.page.evaluate(() => {
      const tabs = document.querySelector('.app-tabs').getBoundingClientRect()
      const b = document.querySelector('.today-band').getBoundingClientRect()
      return { width: Math.round(tabs.width), left: Math.round(tabs.left), bandLeft: Math.round(b.left), bandWidth: Math.round(b.width), inner: innerWidth }
    })
    expect(column.width === 480 && column.left === (column.inner - 480) / 2 && column.bandLeft === column.left && column.bandWidth === 480, `at ${column.inner} wide the column is 480 and centred, the bands in it (left ${column.left}, band ${column.bandLeft} + ${column.bandWidth})`)
    await audited(desk.page, 'Bugün on a desktop', { cutAllowed: CUT_ALLOWED })
    await desk.context.close()

    // --- 7. what the made-up guide cannot show (invented answers) ---
    const UNKNOWN = 'Bu maçın kanalı belli değil: yayın akışında yok, yayın hakkı da listedeki bir kanalda görünmüyor.'
    let inv = await inventedPhone(browser, base, (v) => unknownDay(v, target.id, 2), 'phone, an unknown channel')
    const holes = unknownDay((await api(base, '/api/today')).body, target.id, 2).guide.holes
    let b = await bandOf(inv.page, target.id)
    expect(b.ch === 'Kanal belli değil' && b.acts.join(',') === 'Kanal seç', `invented: nobody knows the channel: "${b.ch}", ${b.acts.join(', ')}`)
    await inv.page.locator(`${band(target.id)} .today-acts button`, { hasText: 'Kanal seç' }).click()
    await inv.page.waitForSelector(`.ui-sheet-wrap--shown [data-pick="${target.id}"]`, { timeout: 5000 })
    await inv.page.waitForTimeout(300)
    let sh = await sheetOf(inv.page)
    expect(holes.length === 2 && sh.say === `${UNKNOWN} Yayın akışı şu an boş olan spor kanalları:` && sh.picks.map((p) => p.id).join(',') === holes.map((h) => h.channelId).join(',') && sh.picks.every((p) => p.sub === 'Yayın akışı boş'), `Kanal seç offers the channels whose guide is empty then (${sh.picks.length}): "${sh.say}"`)
    expect(sh.more === 'Spor gruplarına bak', `and "${sh.more}"`)
    await audited(inv.page, 'invented: Kanal seç, channel unknown', { cutAllowed: CUT_ALLOWED })
    await inv.context.close()
    inv = await inventedPhone(browser, base, (v) => unknownDay(v, target.id, 0), 'phone, an unknown channel, no empty guide')
    await inv.page.locator(`${band(target.id)} .today-acts button`, { hasText: 'Kanal seç' }).click()
    await inv.page.waitForSelector(`.ui-sheet-wrap--shown [data-pick="${target.id}"]`, { timeout: 5000 })
    sh = await sheetOf(inv.page)
    expect(sh.say === `${UNKNOWN} Bir spor grubuna bakabilirsin.` && sh.picks.length === 0, `with no empty guide it says: "${sh.say}"`)
    await inv.page.locator('.ui-sheet-wrap--shown .ui-sheet-more').click()
    await inv.page.waitForFunction(() => location.pathname === '/kanallar' && !document.querySelector('.ui-sheet-wrap--shown'), null, { timeout: 5000 })
    expect(true, '"Spor gruplarına bak" opens Kanallar')
    await inv.context.close()

    inv = await inventedPhone(browser, base, quietDay, 'phone, a day with no matches')
    const tomorrow = today.events.filter((e) => e.state === 'tomorrow')
    const quiet = await inv.page.evaluate(() => {
      const say = document.querySelector('.today-say')
      const fav = document.querySelector('#today-favorites')
      const yarin = document.querySelector('[data-section="today-tomorrow"]')
      return {
        big: (document.querySelector('.today-say-big') || {}).textContent || '',
        small: (document.querySelector('.today-say-small') || {}).textContent || '',
        order: !!say && !!fav && !!yarin && !!(say.compareDocumentPosition(fav) & Node.DOCUMENT_POSITION_FOLLOWING) && !!(fav.compareDocumentPosition(yarin) & Node.DOCUMENT_POSITION_FOLLOWING),
        aside: yarin ? (yarin.querySelector('.ui-head-aside') || {}).textContent || '' : '',
        rows: yarin ? [...yarin.querySelectorAll('.today-row')].map((r) => r.getAttribute('data-event')) : [],
        bands: document.querySelectorAll('.today-band').length,
      }
    })
    const firstAt = tomorrow.length ? `İlk maç yarın${tomorrow[0].night ? ' gece' : ''}, saat ${clock(tomorrow[0].start)}. ` : ''
    const [, mm, dd] = today.tomorrowDate.split('-').map(Number)
    const months = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık']
    expect(quiet.big === 'Bugün maç yok' && quiet.small === `${firstAt}Favorilerin aşağıda.` && quiet.bands === 0, `invented: a day with no matches says "${quiet.big}" / "${quiet.small}"`)
    expect(quiet.order && quiet.aside === `${dd} ${months[mm - 1]}` && quiet.rows.join(',') === tomorrow.map((e) => e.id).join(','), `then Favoriler, then Yarın with its date, "${quiet.aside}" (${quiet.rows.length} rows)`)
    await audited(inv.page, 'invented: a day with no matches', { cutAllowed: CUT_ALLOWED })
    await inv.context.close()

    // The same day for a household with no favourites: the sentence does not point below.
    inv = await inventedPhone(browser, base, quietDay, 'phone, a day with no matches and no favourites', (home) => Object.assign(home, { favoriteChannels: [] }))
    const bare = await inv.page.evaluate(() => ({
      small: (document.querySelector('.today-say-small') || {}).textContent || '',
      fav: !!document.querySelector('#today-favorites'),
    }))
    expect(bare.small === firstAt.trim() && !bare.fav, `with no favourites it says only "${bare.small}" and no Favoriler`)
    await inv.context.close()

    inv = await inventedPhone(browser, base, (v) => busyDay(v, match.id, own), 'phone, a busy evening')
    const busySay = await inv.page.evaluate(() => document.querySelectorAll('.today-say').length)
    expect(busySay === 0, `with scores there is no score-source-down band (${busySay})`)
    const m = await bandOf(inv.page, match.id)
    expect(m.state === "10'" && m.sides.map((x) => x.score).join(',') === '0,0', `invented: a match with its score: ${m.state}, ${m.sides.map((x) => `${x.name} ${x.score}`).join(' / ')}`)
    const tn = await bandOf(inv.page, 'invented.tennis')
    expect(tn.comp === 'Tenis, Liman Açık, yarı final' && tn.state === '2. set' && tn.sides.map((x) => x.sets.join(' ')).join(' / ') === '6 3* / 4 5*', `tennis by sets: "${tn.comp}", ${tn.state}, ${tn.sides.map((x) => `${x.name} ${x.sets.join(' ')}`).join(' / ')}`)
    expect(tn.ch === 'Kanal belli değil' && tn.acts.join(',') === 'Kanal seç', `its channel unknown: "${tn.ch}", ${tn.acts.join(', ')}`)
    const f1 = await bandOf(inv.page, 'invented.race')
    expect(f1.comp === 'Formula 1, Kuzey Denizi Grand Prix' && f1.state === 'Q2' && f1.sides.map((x) => `${x.pos} ${x.name}`).join(' / ') === '1 Kayalı / 2 Ormanlı' && f1.sides[1].score === '+0,118', `a Formula 1 session names its Grand Prix: "${f1.comp}", ${f1.state}, ${f1.sides.map((x) => `${x.pos} ${x.name} ${x.score}`.trim()).join(' / ')}`)
    const sn = await bandOf(inv.page, 'invented.soon')
    const soonAt = await inv.page.evaluate(() => (document.querySelector('[data-section="today-soon"] .ui-head') || {}).textContent || '')
    expect(soonAt === 'Az sonra' && sn.comp === 'Kuzey Ligi, 3. hafta' && /^\d\d:\d\d$/.test(sn.state) && sn.sides.every((x) => !x.score) && sn.acts.join(',') === "TV'de aç", `Az sonra: "${sn.comp}", ${sn.state}, no score, "TV'de aç" only (${sn.acts.join(', ')})`)
    await audited(inv.page, 'invented: a busy evening', { cutAllowed: CUT_ALLOWED })
    await inv.context.close()

    const race = today.events.find((e) => e.kind === 'race')
    if (race) {
      inv = await inventedPhone(browser, base, (v) => raceLive(v, race.id), 'phone, a live race without scores')
      const r = await bandOf(inv.page, race.id)
      const want = [race.title, race.round ? race.round.toLocaleLowerCase('tr') : ''].filter(Boolean).join(', ')
      expect(r.state.startsWith('Başlangıç ') && r.sides.length === 1 && r.sides[0].name === want && !r.sides[0].score && r.comp === `${race.competition.name}, ${race.title}`, `invented: a live race without scores: "${r.comp}", ${r.state}, one line "${r.sides[0].name}"`)
      await audited(inv.page, 'invented: a live race without scores', { cutAllowed: CUT_ALLOWED })
      await inv.context.close()
    }

    // --- 8. the refresh: 30 s with a live event, nothing while hidden, a failure keeps the day ---
    const fresh = await openPhone(browser, base, { path: '/', name: 'phone, the refresh' })
    const asks = []
    fresh.page.on('request', (r) => {
      if (new URL(r.url()).pathname === '/api/today') asks.push(Date.now())
    })
    await ready(fresh.page)
    const firstAsk = Date.now()
    await waitFor(() => asks.filter((t) => t >= firstAsk).length, (n) => n >= 1, { timeout: 45000, every: 500, what: 'the next ask for the day' })
    const gap = (asks[asks.length - 1] - firstAsk) / 1000
    expect(gap >= 15 && gap <= 40, `with a live event Bugün asks for the day again within 30 s (${gap.toFixed(0)} s after the page settled)`)
    await setHidden(fresh.page, true)
    const hiddenAt = Date.now()
    await fresh.page.waitForTimeout(36000)
    const whileHidden = asks.filter((t) => t > hiddenAt + 500).length
    expect(whileHidden === 0, `while the page is hidden it asks nothing (${whileHidden} asks in 36 s)`)
    const bandsBefore = await fresh.page.evaluate(() => [...document.querySelectorAll('.today-band, .today-row')].map((b) => b.getAttribute('data-event')).join(','))
    await fresh.context.route((url) => url.pathname === '/api/today', (route) => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'invented outage' }) }))
    const shownAt = Date.now()
    await setHidden(fresh.page, false)
    await waitFor(() => asks.filter((t) => t > shownAt).length, (n) => n >= 1, { timeout: 8000, every: 250, what: 'an ask when the page shows again' })
    await fresh.page.waitForTimeout(800)
    const stayed = await fresh.page.evaluate(() => ({
      bands: [...document.querySelectorAll('.today-band, .today-row')].map((b) => b.getAttribute('data-event')).join(','),
      foot: [...document.querySelectorAll('.today-source')].map((p) => p.textContent),
    }))
    expect(stayed.bands === bandsBefore && bandsBefore.length > 0 && stayed.foot.join(' | ') === SOURCE, `shown again it asks at once; the answer fails and the day stays as it was (${stayed.foot.join(' | ')})`)
    // The refused answer is this check's own doing, not a fault of the page.
    const refused = (line) => line.includes('status of 503') || line.includes('/api/today')
    fresh.unexpected.splice(0, fresh.unexpected.length, ...fresh.unexpected.filter((line) => !refused(line)))
    await fresh.context.close()
  } finally {
    await choose(null).catch(() => {})
    for (const id of added) await api(base, '/api/favorites', { method: 'POST', body: { kind: 'live', id, on: false } }).catch(() => {})
    await browser.close()
  }
  const after = (await api(base, '/api/today')).body.events.find((e) => e.id === target.id)
  expect(!after || after.chosen === null, 'the channel it picked is forgotten again')
  const favorites = (await api(base, '/api/home')).body.favoriteChannels.map((c) => c.id)
  expect(favorites.join(',') === before.join(','), `the favourites are as they were (${favorites.length})`)
  noConsoleErrors()
})
