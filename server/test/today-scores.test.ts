// The score and fixture service of Bugün: the scoreboard adapter read from answers shaped like the
// service's (never the service itself), the pairing of its fixtures with the guide's events, and the
// day with scores: a score on a guide event, a fixture the guide lacks as an event of its own, how
// often the service is asked, and what stays when it stops answering. Teams, channels and rights
// holders are invented; the clock is injected.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Catalog } from '../src/catalog/store.ts'
import { espn, readEvent } from '../src/today/espn.ts'
import { type RightsRow, holderFamily, rightsHolders } from '../src/today/rights.ts'
import { type EventScore, type OutsideEvent, type OutsideSource, joinOutside, swapScore } from '../src/today/sources.ts'
import { istanbul } from '../src/today/time.ts'
import { FIXTURES_EVERY, LIVE_EVERY, SCORE_STALE, SCORES_QUIET, SCORES_RETRY, Today, type TodayView } from '../src/today/today.ts'

const HOUR = 3600_000
const MINUTE = 60_000
const D1 = '2026-12-24'
const D2 = '2026-12-25'
const at = (date: string, hour: number, minute = 0) => istanbul(date, hour, minute)

// --- answers shaped like the service's -----------------------------------------------------------

interface Row {
  id: string
  start: number
  home: string
  away: string
  state?: 'pre' | 'in' | 'post'
  name?: string
  clock?: string
  period?: number
  score?: [number, number]
  completed?: boolean
  short?: [string, string]
}

const iso = (ms: number) => new Date(ms).toISOString().slice(0, 16) + 'Z'
const team = (name: string, short?: string) => ({ displayName: name, shortDisplayName: short ?? name, name: short ?? name, location: name.split(' ')[0], abbreviation: name.slice(0, 3).toUpperCase() })
function boardEvent(r: Row) {
  const state = r.state ?? 'pre'
  return {
    id: r.id,
    date: iso(r.start),
    name: `${r.away} at ${r.home}`,
    status: { displayClock: r.clock ?? "0'", period: r.period ?? 0, type: { name: r.name ?? (state === 'pre' ? 'STATUS_SCHEDULED' : state === 'in' ? 'STATUS_IN_PROGRESS' : 'STATUS_FULL_TIME'), state, completed: r.completed ?? state === 'post' } },
    competitions: [{ competitors: [
      { homeAway: 'home', team: team(r.home, r.short?.[0]), score: String(r.score?.[0] ?? 0) },
      { homeAway: 'away', team: team(r.away, r.short?.[1]), score: String(r.score?.[1] ?? 0) },
    ] }],
  }
}

const FOOTBALL = { competition: 'super-lig', path: 'soccer/tur.1', sport: 'football' } as const
const BASKETBALL = { competition: 'nba', path: 'basketball/nba', sport: 'basketball' } as const
const START = at(D1, 20)

test('the adapter reads a match: sides and every spelling, the score once it started, the line beside it', () => {
  const read = (league: typeof FOOTBALL | typeof BASKETBALL, r: Partial<Row>) => readEvent(league, boardEvent({ id: '901', start: START, home: 'Kuzeyspor', away: 'Güney FK', ...r }))
  const before = read(FOOTBALL, { short: ['Kuzey', 'Güney'] })!
  assert.deepEqual(
    [before.ref, before.kind, before.competition, before.sides, before.names, before.start, before.stop - before.start, before.status, before.score],
    ['901', 'match', 'super-lig', { home: 'Kuzeyspor', away: 'Güney FK' }, { home: ['Kuzeyspor', 'Kuzey'], away: ['Güney FK', 'Güney'] }, START, 115 * MINUTE, 'pre', null],
  )
  const line = (league: typeof FOOTBALL | typeof BASKETBALL, r: Partial<Row>) => read(league, r)?.score ?? null
  assert.deepEqual(line(FOOTBALL, { state: 'in', name: 'STATUS_FIRST_HALF', clock: "38'", period: 1, score: [1, 0] }), { kind: 'match', state: "38'", home: 1, away: 0 })
  assert.deepEqual(line(FOOTBALL, { state: 'in', name: 'STATUS_HALFTIME', clock: "45'+2'", score: [1, 1] }), { kind: 'match', state: 'Devre arası', home: 1, away: 1 })
  assert.deepEqual(line(FOOTBALL, { state: 'in', name: 'STATUS_SECOND_HALF', clock: "90'+4'", score: [1, 2] }), { kind: 'match', state: "90'+4'", home: 1, away: 2 })
  assert.deepEqual(line(FOOTBALL, { state: 'in', name: 'STATUS_SHOOTOUT', clock: '', score: [1, 1] })?.state, 'Penaltılar')
  assert.deepEqual(line(FOOTBALL, { state: 'in', name: 'STATUS_IN_PROGRESS', clock: '', score: [0, 0] })?.state, 'Canlı')
  assert.deepEqual(line(FOOTBALL, { state: 'post', clock: "90'+6'", score: [3, 1] }), { kind: 'match', state: 'Bitti', home: 3, away: 1 })
  assert.equal(line(FOOTBALL, { state: 'post', name: 'STATUS_FINAL_PEN', score: [2, 2] })?.state, 'Penaltılarla bitti')
  assert.equal(line(FOOTBALL, { state: 'post', name: 'STATUS_FINAL_AET', score: [2, 1] })?.state, 'Uzatmada bitti')

  assert.equal(read(BASKETBALL, {})!.stop - START, 150 * MINUTE)
  assert.deepEqual(line(BASKETBALL, { state: 'in', period: 3, clock: '4:21', score: [71, 68] }), { kind: 'match', state: '3. çeyrek 4:21', home: 71, away: 68 })
  assert.equal(line(BASKETBALL, { state: 'in', name: 'STATUS_HALFTIME', period: 2, clock: '0.0', score: [50, 48] })?.state, 'Devre arası')
  assert.equal(line(BASKETBALL, { state: 'in', name: 'STATUS_END_PERIOD', period: 1, clock: '0.0', score: [25, 24] })?.state, '1. çeyrek sonu')
  assert.equal(line(BASKETBALL, { state: 'in', period: 5, clock: '2:10', score: [101, 101] })?.state, 'Uzatma 2:10')
  assert.equal(line(BASKETBALL, { state: 'in', period: 6, clock: '0:30', score: [110, 111] })?.state, '2. uzatma 0:30')
  assert.equal(line(BASKETBALL, { state: 'post', name: 'STATUS_FINAL', period: 4, clock: '0.0', score: [99, 104] })?.state, 'Bitti')
  assert.equal(line(BASKETBALL, { state: 'post', name: 'STATUS_FINAL', period: 5, clock: '0.0', score: [107, 104] })?.state, 'Uzatmada bitti')
})

test('the adapter leaves out what is not a match to show: called off, without two sides, without a time, a strange id', () => {
  const ok = boardEvent({ id: '901', start: START, home: 'Kuzeyspor', away: 'Güney FK' })
  assert.ok(readEvent(FOOTBALL, ok))
  // Postponed: said as over, never played.
  assert.equal(readEvent(FOOTBALL, boardEvent({ id: '902', start: START, home: 'Kuzeyspor', away: 'Güney FK', state: 'post', name: 'STATUS_POSTPONED', completed: false })), null)
  assert.equal(readEvent(FOOTBALL, { ...ok, date: 'soon' }), null)
  assert.equal(readEvent(FOOTBALL, { ...ok, id: '../state' }), null)
  assert.equal(readEvent(FOOTBALL, { ...ok, competitions: [{ competitors: [ok.competitions[0].competitors[0]] }] }), null)
  assert.equal(readEvent(FOOTBALL, { ...ok, status: { type: { state: 'odd' } } }), null)
  for (const junk of [null, 5, 'x', [], {}]) assert.equal(readEvent(FOOTBALL, junk), null)
  // Turkish clubs are shown with their letters; the spellings to pair by stay the service's.
  const club = readEvent(FOOTBALL, boardEvent({ id: '903', start: START, home: 'Besiktas', away: 'Kuzeyspor' }))!
  assert.deepEqual([club.sides, club.names?.home], [{ home: 'Beşiktaş', away: 'Kuzeyspor' }, ['Besiktas']])
})

/** A stand-in for the service: answers `boards[path]` filtered by the American date, and counts the asks. */
function standIn(boards: Record<string, Row[]>) {
  const asked: string[] = []
  const state = { fail: 0 as number | 'json' | 'hang', failPath: '' }
  const usDate = (ms: number) => new Date(ms - 5 * HOUR).toISOString().slice(0, 10).replace(/-/g, '')
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input))
    const path = url.pathname.replace(/^\/sports\//, '').replace(/\/scoreboard$/, '')
    const date = url.searchParams.get('dates') ?? ''
    asked.push(`${path} ${date}`)
    assert.match(date, /^\d{8}$/)
    assert.equal(new Headers(init?.headers).get('user-agent'), 'Mozilla/5.0 (compatible; scoreboard-client)')
    if (state.failPath === path) return new Response('no', { status: 400 })
    if (state.fail === 'hang') return new Promise<Response>((_, reject) => init?.signal?.addEventListener('abort', () => reject(Object.assign(new Error('timed out'), { name: 'TimeoutError' }))))
    if (state.fail === 'json') return new Response('<html>', { status: 200 })
    if (state.fail) return new Response('no', { status: state.fail })
    const events = (boards[path] ?? []).filter((r) => usDate(r.start) === date).map(boardEvent)
    return new Response(JSON.stringify({ events }), { status: 200, headers: { 'content-type': 'application/json' } })
  }) as typeof fetch
  return { asked, state, source: espn({ base: 'http://scores.invalid/sports/', fetch: fetcher, timeout: 50 }) }
}

test('the adapter asks one league and one date per call, every date the window can touch, and keeps what starts inside it', async () => {
  const night = at(D2, 4) // 01:00 UTC on the 25th: the service files it under the 24th
  const s = standIn({
    'soccer/tur.1': [{ id: '1', start: at(D1, 20), home: 'Kuzeyspor', away: 'Güney FK' }, { id: '2', start: at(D2, 20), home: 'Dere Spor', away: 'Orman FK' }],
    'basketball/nba': [{ id: '3', start: night, home: 'Kuzey Kartalları', away: 'Güney Boğaları' }],
  })
  const from = at(D1, 6)
  const to = at(D2, 6)
  const { events, failed } = await s.source.events(from, to, ['super-lig', 'nba'])
  assert.deepEqual([events.map((e) => [e.ref, e.competition]), failed], [[['1', 'super-lig'], ['3', 'nba']], []])
  // 23, 24 and 25 December by UTC, each league once per date, and no other league.
  assert.deepEqual([...s.asked].sort(), ['basketball/nba 20261223', 'basketball/nba 20261224', 'basketball/nba 20261225', 'soccer/tur.1 20261223', 'soccer/tur.1 20261224', 'soccer/tur.1 20261225'])
  assert.deepEqual(s.source.competitions.includes('premier-league') && s.source.competitions.includes('nba'), true)
  assert.equal(s.source.name, 'espn')
  // A competition it does not know asks nothing.
  s.asked.length = 0
  assert.deepEqual(await s.source.events(from, to, ['bsl']), { events: [], failed: [] })
  assert.equal(s.asked.length, 0)
  // One league the service refuses costs that league only, and is asked no further.
  s.state.failPath = 'soccer/tur.1'
  const partial = await s.source.events(from, to, ['super-lig', 'nba'])
  assert.deepEqual([partial.events.map((e) => e.ref), partial.failed], [['3'], ['super-lig']])
  assert.ok(s.asked.filter((a) => a.startsWith('soccer/tur.1')).length <= 3)
})

test('the adapter says in plain words why it has no answer', async () => {
  const s = standIn({})
  const ask = () => s.source.events(at(D1, 6), at(D1, 7), ['nba'])
  s.state.fail = 503
  await assert.rejects(ask, /^Error: The score service answered 503$/)
  s.state.fail = 'json'
  await assert.rejects(ask, /^Error: The score service sent something that is not JSON$/)
  s.state.fail = 'hang'
  await assert.rejects(ask, /^Error: The score service did not answer in time$/)
})

// --- pairing ---------------------------------------------------------------------------------------

const outside = (ref: string, competition: string, home: string | string[], away: string | string[], start: number, more: Partial<OutsideEvent> = {}): OutsideEvent => {
  const h = Array.isArray(home) ? home : [home]
  const a = Array.isArray(away) ? away : [away]
  return { ref, kind: 'match', competition, sides: { home: h[0], away: a[0] }, names: { home: h, away: a }, title: null, start, stop: start + 115 * MINUTE, status: 'pre', score: null, ...more }
}
const guideEvent = (id: string, competition: string | null, home: string, away: string, start: number) => ({ id, competition: competition ? { key: competition } : null, sides: { home, away }, title: null, start })

test('pairing: any spelling of a side, the pair written the other way round, and a side the guide shortens', () => {
  const guide = [
    guideEvent('g1', 'nba', 'Boğalar', 'Kuzey Kartalları', START),
    guideEvent('g2', 'premier-league', 'K. City', 'Dere Rovers FC', START),
    guideEvent('g3', 'super-lig', 'Orman FK', 'Zenit Köy', START),
  ]
  const { pairs, alone } = joinOutside(guide, [
    // The guide writes the visitors first and by their nickname.
    outside('o1', 'nba', ['Kuzey Kartalları', 'Kartallar'], ['Güney Boğaları', 'Boğalar'], START + 5 * MINUTE),
    // "K. City" alone names no team, but the other side is the same and nothing speaks against it.
    outside('o2', 'premier-league', ['Kuzey City', 'Kuzey'], ['Dere Rovers'], START),
    outside('o3', 'super-lig', ['Orman'], ['Zenit Koy'], START - 10 * MINUTE),
  ])
  assert.deepEqual(pairs.map((p) => [p.outside.ref, p.guide.id, p.swapped]).sort(), [['o1', 'g1', true], ['o2', 'g2', false], ['o3', 'g3', false]])
  assert.deepEqual(alone, [])
  const score: EventScore = { kind: 'match', state: "12'", home: 2, away: 0 }
  assert.deepEqual(swapScore(score), { kind: 'match', state: "12'", home: 0, away: 2 })
  assert.equal(swapScore(null), null)
})

test('pairing never joins another match: another competition, another season, a pair without its competition half named, one too far off', () => {
  const guide = [
    // The same pair, named as another competition by the guide.
    guideEvent('cup', 'turkiye-kupasi', 'Dere Spor', 'Orman FK', START),
    // The club's match of last season shown again while it plays tonight.
    { ...guideEvent('old', 'super-lig', 'Kuzeyspor', 'Batıspor', START), season: '2025-26' },
    // No competition named, both sides the same: the same match.
    guideEvent('bare2', null, 'Öğlespor', 'Akşam FK', START),
    // The same pair too far off in time.
    guideEvent('late', 'super-lig', 'Sabah Spor', 'Gece FK', START + 20 * MINUTE),
  ]
  const { pairs, alone, doubtful } = joinOutside(
    guide,
    [
      outside('o1', 'super-lig', 'Kuzeyspor', 'Güney FK', START),
      outside('o2', 'super-lig', 'Dere Spor', 'Orman FK', START),
      outside('o4', 'super-lig', 'Oglespor', 'Aksam', START + 15 * MINUTE),
      outside('o5', 'super-lig', 'Sabah Spor', 'Gece FK', START),
    ],
    () => '2026-27',
  )
  assert.deepEqual(pairs.map((p) => [p.outside.ref, p.guide.id]), [['o4', 'bare2']])
  assert.deepEqual(alone.map((o) => o.ref).sort(), ['o1', 'o2', 'o5'])
  assert.deepEqual(doubtful, [])
})

test('a pairing that fails costs the score, never a second row: a fixture that may be an unpaired guide event is doubtful, not alone', () => {
  const guide = [
    // This season's match of the same club, shown again while it plays: one side the same, the other clearly another team.
    guideEvent('again', 'super-lig', 'Kuzeyspor', 'Batıspor', START),
    // No competition named and only one side readable.
    guideEvent('bare', null, 'Zenit Köy', 'K. City', START),
    // Both sides shortened to words too common to name a team.
    guideEvent('short', 'premier-league', 'D. United', 'O. Rovers', START),
    // A guide event that shares nothing with any fixture.
    guideEvent('else', 'super-lig', 'Yaylaspor', 'Kumsal FK', START),
  ]
  const { pairs, alone, doubtful } = joinOutside(guide, [
    outside('o1', 'super-lig', 'Kuzeyspor', 'Güney FK', START),
    outside('o2', 'premier-league', 'Zenit Köy', 'Kuzey City', START + 10 * MINUTE),
    outside('o3', 'premier-league', 'Dere United', 'Orman Rovers', START),
    // The guide has nothing like it: truly absent, an event of its own.
    outside('o4', 'super-lig', 'Öğlespor', 'Akşam FK', START),
    // A second fixture the shortened guide event could also be: it casts doubt on one only.
    outside('o5', 'premier-league', 'Sabah United', 'Gece Rovers', START),
  ])
  assert.deepEqual(pairs, [])
  assert.deepEqual(doubtful.map((o) => o.ref).sort(), ['o1', 'o2', 'o3'])
  assert.deepEqual(alone.map((o) => o.ref).sort(), ['o4', 'o5'])
})

test('pairing: a sponsor before the name and a town\'s full name pair when each side shares a word of its own; one such side alone only casts doubt', () => {
  const guide = [
    guideEvent('g1', 'super-lig', 'MAVI KUZEYKENT', 'DERESPOR FK', START),
    // Two clubs of one town: each has its own fixture.
    guideEvent('g2', 'la-liga', 'Real Ormanköy', 'Batıspor', START),
    // Shares the town's word with a fixture whose other side is another team, and has no fixture of its own.
    guideEvent('g3', 'super-lig', 'Atletik Yaylakent', 'Kumsal FK', START),
  ]
  const { pairs, alone, doubtful } = joinOutside(guide, [
    outside('o1', 'super-lig', ['Büyük Kuzeykent', 'Büyük KK'], ['Dere BB', 'Dere'], START + 5 * MINUTE),
    outside('o2', 'la-liga', ['Real Ormanköy'], ['Batıspor'], START),
    outside('o3', 'la-liga', ['Atletik Ormanköy'], ['Doğu FK'], START),
    outside('o4', 'super-lig', ['Real Yaylakent'], ['Zenit Köy'], START),
  ])
  assert.deepEqual(pairs.map((p) => [p.outside.ref, p.guide.id, p.swapped]).sort(), [['o1', 'g1', false], ['o2', 'g2', false]])
  // The other club of the town is listed on its own: the guide's event of that town has its fixture.
  assert.deepEqual(alone.map((o) => o.ref), ['o3'])
  // A guide event without a fixture that shares a town with one: maybe the same match, so no second row.
  assert.deepEqual(doubtful.map((o) => o.ref), ['o4'])
})

// --- the day with scores ---------------------------------------------------------------------------

function list(): Catalog {
  const catalog = new Catalog()
  const live: Array<[number, string, string | null]> = [
    [1, 'KUZEY SPOR 1 HD', 'k1'], [2, 'KUZEY SPOR 2 HD', 'k2'], [3, 'ATLAS AKIS HD', null],
    [4, 'ATLAS AKIS PLUS 2 HD', null], [5, 'ATLAS AKIS PLUS 1 HD', null], [6, 'ATLAS AKIS PLUS INFO', null], [7, 'ATLAS AKIS PLUS 10 FHD', null],
  ]
  catalog.load({ syncedAt: 1, live: live.map(([id, name, epgId]) => ({ id, name, group: 'SPOR', groupId: '1', logo: '', epgId })), movies: [], series: [], groups: [{ id: '1', kind: 'live', name: 'SPOR' }] })
  return catalog
}
const NAMES = { k1: 'KUZEY SPOR 1', k2: 'KUZEY SPOR 2' }
const RIGHTS: RightsRow[] = [
  { competition: 'nba', season: '2026-27', holders: ['Atlas Akış', 'Atlas Akış Plus', 'Güney Akış'], source: 'invented for the test', seen: '2026-12-01' },
  { competition: 'super-lig', season: '2026-27', holders: ['Kuzey Spor 1'], source: 'invented for the test', seen: '2026-12-01' },
]

function guideOf(rows: Array<[string, number, number, string, string?]>): string {
  const time = (ms: number) => {
    const d = new Date(ms + 3 * HOUR)
    const two = (n: number) => String(n).padStart(2, '0')
    return `${d.getUTCFullYear()}${two(d.getUTCMonth() + 1)}${two(d.getUTCDate())}${two(d.getUTCHours())}${two(d.getUTCMinutes())}00 +0300`
  }
  const lines = ['<tv>', ...Object.entries(NAMES).map(([id, name]) => `<channel id="${id}"><display-name>${name}</display-name></channel>`)]
  for (const [channel, start, minutes, title, desc] of rows) lines.push(`<programme start="${time(start)}" stop="${time(start + minutes * MINUTE)}" channel="${channel}"><title>${title}</title><desc>${desc ?? ''}</desc></programme>`)
  return [...lines, '</tv>'].join('\n')
}
const hourly = (channel: string, date: string, from: number, to: number): Array<[string, number, number, string]> => Array.from({ length: to - from }, (_, i) => [channel, at(date, from + i), 60, 'Spor Gündemi'])

/** A score service made of a list the test edits; counts what it was asked. */
function service(events: OutsideEvent[] = []) {
  const asks: Array<{ from: number; to: number; only: string[] }> = []
  const s = { events, fail: null as string | null, lost: [] as string[], asks, hold: null as Promise<void> | null }
  const source: OutsideSource = {
    name: 'espn',
    competitions: ['super-lig', 'premier-league', 'nba'],
    async events(from, to, only) {
      asks.push({ from, to, only: [...(only ?? [])] })
      if (s.hold) await s.hold
      if (s.fail) throw new Error(s.fail)
      const failed = (only ?? []).filter((key) => s.lost.includes(key))
      return { events: s.events.filter((e) => e.start >= from && e.start <= to && (only ?? []).includes(e.competition) && !failed.includes(e.competition)).map((e) => ({ ...e })), failed }
    },
  }
  return { ...s, source, set: (next: OutsideEvent[]) => void (s.events = next), state: s }
}

function day(guide: string, scores: OutsideSource | null, start: number) {
  const dir = mkdtempSync(join(tmpdir(), 'bam-scores-'))
  const clock = { now: start }
  const logs: string[] = []
  const today = new Today({ file: join(dir, 'today.json'), catalog: list(), fetchGuide: async () => guide, now: () => clock.now, rights: RIGHTS, scores, log: (m) => logs.push(m) })
  const view = async (): Promise<TodayView> => {
    const v = await today.view()
    await today.whenIdle()
    return v
  }
  return { today, clock, logs, view, dir, done: () => rmSync(dir, { recursive: true, force: true }) }
}
const row = (e: TodayView['events'][number]) => [e.sides ? `${e.sides.home} - ${e.sides.away}` : e.title, e.state, e.score ? `${e.score.kind === 'match' ? `${e.score.home}-${e.score.away}` : ''} ${e.score.state}` : null]
const MATCH = 'SUPER LIG (26-27) 17. HAFTA KUZEYSPOR - GUNEY FK / Canlı'
const guideWithMatch = () => guideOf([...hourly('k1', D1, 8, 20), ['k1', at(D1, 20), 120, MATCH, 'Kuzeyspor - Güney FK'], ...hourly('k1', D1, 22, 24), ...hourly('k2', D1, 8, 24)])

test('no score service: `scores` is null, no event has a score, nothing is asked', async () => {
  const d = day(guideWithMatch(), null, at(D1, 20, 30))
  const view = await d.view()
  assert.equal(view.scores, null)
  assert.deepEqual(view.events.map(row), [['Kuzeyspor - Güney FK', 'live', null]])
  d.done()
})

test('a guide event gets its score: none before the start, the running one in play, the final one after; the state follows the service', async () => {
  const s = service([outside('501', 'super-lig', ['Kuzeyspor'], ['Guney FK', 'Guney'], at(D1, 20))])
  const d = day(guideWithMatch(), s.source, at(D1, 19, 50))
  let view = await d.view()
  assert.deepEqual(view.scores, { source: 'espn', at: at(D1, 19, 50), error: null })
  assert.deepEqual(view.events.map(row), [['Kuzeyspor - Güney FK', 'soon', null]])
  // The event is the guide's own: its id, channel and names, never the service's.
  assert.deepEqual([view.events[0].id.startsWith('espn-'), view.events[0].channels], [false, [{ channelId: 'kuzey-spor-1', name: 'Kuzey Spor 1', certainty: 'guide' }]])

  d.clock.now = at(D1, 20, 40)
  s.set([outside('501', 'super-lig', ['Kuzeyspor'], ['Guney FK'], at(D1, 20), { status: 'in', score: { kind: 'match', state: "38'", home: 1, away: 0 } })])
  view = await d.view()
  assert.deepEqual(view.events.map(row), [['Kuzeyspor - Güney FK', 'live', "1-0 38'"]])

  // Added time runs past the guide's slot: still live, as the service says.
  d.clock.now = at(D1, 22, 5)
  s.set([outside('501', 'super-lig', ['Kuzeyspor'], ['Guney FK'], at(D1, 20), { status: 'in', score: { kind: 'match', state: "90'+9'", home: 1, away: 1 } })])
  view = await d.view()
  assert.deepEqual(view.events.map(row), [['Kuzeyspor - Güney FK', 'live', "1-1 90'+9'"]])

  // Over before the guide's slot is: done, with the final score.
  d.clock.now = at(D1, 21, 50)
  s.set([outside('501', 'super-lig', ['Kuzeyspor'], ['Guney FK'], at(D1, 20), { status: 'post', score: { kind: 'match', state: 'Bitti', home: 2, away: 1 } })])
  d.today.useScores(s.source)
  view = await d.view()
  assert.deepEqual(view.events.map(row), [['Kuzeyspor - Güney FK', 'done', '2-1 Bitti']])
  d.done()
})

test('a guide that writes the pair the other way round gets the score its own way round, and a pair without a competition takes the service\'s', async () => {
  const guide = guideOf([...hourly('k1', D1, 8, 20), ['k1', at(D1, 20), 150, 'Güney Boğaları - Kuzey Kartalları / Canlı', 'Basketbol maçında Güney Boğaları ile Kuzey Kartalları karşılaşıyor.'], ...hourly('k2', D1, 8, 24)])
  const s = service([outside('601', 'nba', ['Kuzey Kartalları', 'Kartallar'], ['Güney Boğaları', 'Boğalar'], at(D1, 20), { status: 'in', score: { kind: 'match', state: '2. çeyrek 3:10', home: 40, away: 31 } })])
  const d = day(guide, s.source, at(D1, 20, 45))
  const event = (await d.view()).events[0]
  assert.deepEqual([event.sides, event.score, event.competition], [{ home: 'Güney Boğaları', away: 'Kuzey Kartalları' }, { kind: 'match', state: '2. çeyrek 3:10', home: 31, away: 40 }, { key: 'nba', name: 'NBA' }])
  d.done()
})

test('a fixture the guide lacks is an event of its own: likely channels from the rights table, a numbered family whole, its state from the service', async () => {
  const catalog = list()
  // "Atlas Akış" is a channel; "Atlas Akış Plus" is not, so it stands for its numbered channels, in order; "Güney Akış" is not in the list.
  assert.deepEqual(holderFamily(catalog, 'Atlas Akış Plus').map((c) => c.id), ['atlas-akis-plus-1', 'atlas-akis-plus-2', 'atlas-akis-plus-10'])
  assert.deepEqual(holderFamily(catalog, 'Güney Akış'), [])
  const holders = rightsHolders(catalog, 'nba', '2026-27', RIGHTS)
  assert.deepEqual([holders?.channels.map((c) => c.id), holders?.missing], [['atlas-akis', 'atlas-akis-plus-1', 'atlas-akis-plus-2', 'atlas-akis-plus-10'], ['Güney Akış']])

  const tonight = outside('701', 'nba', ['Kuzey Kartalları', 'Kartallar'], ['Güney Boğaları', 'Boğalar'], at(D2, 3, 30), { stop: at(D2, 6) })
  const tomorrow = outside('702', 'nba', ['Dere Ayıları'], ['Orman Kurtları'], at(D2, 21), { stop: at(D2, 23, 30) })
  // A competition the household does not follow (no row in the rights table) is never listed from the service alone.
  const other = outside('703', 'premier-league', ['Kuzey City'], ['Dere Rovers'], at(D1, 22))
  const s = service([tonight, tomorrow, other])
  const d = day(guideWithMatch(), s.source, at(D1, 13))
  let view = await d.view()
  assert.deepEqual(view.events.map(row), [['Kuzeyspor - Güney FK', 'later', null], ['Kuzey Kartalları - Güney Boğaları', 'later', null], ['Dere Ayıları - Orman Kurtları', 'tomorrow', null]])
  const fixture = view.events[1]
  assert.deepEqual(
    [fixture.id, fixture.kind, fixture.competition, fixture.round, fixture.night, fixture.liveMark, fixture.replay, fixture.notInList, fixture.channels.map((c) => `${c.channelId}:${c.certainty}`)],
    ['espn-701', 'match', { key: 'nba', name: 'NBA' }, null, true, 'none', null, ['Güney Akış'], ['atlas-akis:likely', 'atlas-akis-plus-1:likely', 'atlas-akis-plus-2:likely', 'atlas-akis-plus-10:likely']],
  )
  // The competitions asked for: the followed ones the service knows, and none the guide does not name.
  assert.deepEqual(s.asks.map((a) => a.only), [['super-lig', 'nba']])

  // In play, by the service; then over.
  d.clock.now = at(D2, 4)
  s.set([{ ...tonight, status: 'in', score: { kind: 'match', state: '1. çeyrek 2:00', home: 20, away: 18 } }, tomorrow])
  d.today.useScores(s.source)
  view = await d.view()
  assert.deepEqual(row(view.events.find((e) => e.id === 'espn-701')!), ['Kuzey Kartalları - Güney Boğaları', 'live', '20-18 1. çeyrek 2:00'])
  // Not said to have started although its time has come: live by the clock, without a score.
  s.set([{ ...tonight, status: 'pre' }, tomorrow])
  d.today.useScores(s.source)
  view = await d.view()
  assert.deepEqual(row(view.events.find((e) => e.id === 'espn-701')!), ['Kuzey Kartalları - Güney Boğaları', 'live', null])
  d.done()
})

test('one match is one row: a guide event the service\'s fixture cannot be paired with for certain stays alone on the page, without a score', async () => {
  // The guide shortens both sides to words too common to name a team; the rights table follows the competition.
  const guide = guideOf([...hourly('k1', D1, 8, 20), ['k1', at(D1, 20), 120, 'SUPER LIG (26-27) 17. HAFTA D. UNITED - O. ROVERS / Canlı', 'D. United - O. Rovers'], ...hourly('k1', D1, 22, 24), ...hourly('k2', D1, 8, 24)])
  const s = service([
    outside('901', 'super-lig', ['Dere United'], ['Orman Rovers'], at(D1, 20), { status: 'in', score: { kind: 'match', state: "10'", home: 1, away: 0 } }),
    // Another match of the competition at the same hour, which the guide does not have: still listed.
    outside('902', 'super-lig', ['Öğlespor'], ['Akşam FK'], at(D1, 20), { status: 'in', score: { kind: 'match', state: "11'", home: 0, away: 0 } }),
  ])
  const d = day(guide, s.source, at(D1, 20, 10))
  const view = await d.view()
  assert.deepEqual(view.events.map((e) => [e.id.startsWith('espn-') ? e.id : 'guide', ...row(e)]), [['espn-902', 'Öğlespor - Akşam FK', 'live', "0-0 11'"], ['guide', 'D. United - O. Rovers', 'live', null]])
  d.done()
})

test('a club written with and without "-spor" is the same club for a pairing: with the other side sure, and with both sides written so', async () => {
  const guide = guideOf([
    ...hourly('k1', D1, 8, 18), ['k1', at(D1, 18), 120, 'SUPER LIG (26-27) 17. HAFTA KUZEYSPOR - GUNEY FK / Canlı', 'Kuzeyspor - Güney FK'],
    ['k1', at(D1, 20), 120, 'SUPER LIG (26-27) 17. HAFTA DERESPOR - ORMANSPOR / Canlı', 'Derespor - Ormanspor'], ...hourly('k1', D1, 22, 24), ...hourly('k2', D1, 8, 24),
  ])
  const s = service([
    outside('911', 'super-lig', ['Kuzey'], ['Güney FK'], at(D1, 18), { status: 'post', score: { kind: 'match', state: 'Bitti', home: 2, away: 2 } }),
    outside('912', 'super-lig', ['Dere'], ['Orman'], at(D1, 20), { status: 'in', score: { kind: 'match', state: "10'", home: 1, away: 0 } }),
  ])
  const d = day(guide, s.source, at(D1, 20, 10))
  const view = await d.view()
  assert.deepEqual(view.events.map((e) => [e.id.startsWith('espn-'), ...row(e)]), [[false, 'Derespor - Ormanspor', 'live', "1-0 10'"], [false, 'Kuzeyspor - Güney FK', 'done', '2-2 Bitti']])
  d.done()
})

test('a competition the service cannot answer for keeps what was read before; a guessed channel on air does not move its match first', async () => {
  const nba = outside('921', 'nba', ['Kuzey Kartalları'], ['Güney Boğaları'], at(D1, 20), { status: 'in', stop: at(D1, 22, 30), score: { kind: 'match', state: '1. çeyrek 5:00', home: 12, away: 9 } })
  const league = outside('922', 'super-lig', ['Kuzeyspor'], ['Guney FK'], at(D1, 20), { status: 'in', score: { kind: 'match', state: "10'", home: 1, away: 0 } })
  const s = service([nba, league])
  const d = day(guideWithMatch(), s.source, at(D1, 20, 10))
  let view = await d.view()
  // Both started together: football before basketball, in the owner's order of sports.
  assert.deepEqual(view.events.map(row), [['Kuzeyspor - Güney FK', 'live', "1-0 10'"], ['Kuzey Kartalları - Güney Boğaları', 'live', '12-9 1. çeyrek 5:00']])
  // The household plays one of the fixture's guessed channels: that says nothing about the fixture.
  assert.equal((await d.today.view(['atlas-akis-plus-1'])).events[0].sides?.home, 'Kuzeyspor')
  // Once that channel is the household's pick for it, the fixture is what is on air, and goes first.
  assert.equal(d.today.choose('espn-921', 'atlas-akis-plus-1').ok, true)
  assert.equal((await d.today.view(['atlas-akis-plus-1'])).events[0].id, 'espn-921')
  assert.equal(d.today.choose('espn-921', null).ok, true)

  // The service stops answering for the NBA only: the league's score moves on, the fixture stays listed.
  s.state.lost = ['nba']
  s.set([nba, { ...league, score: { kind: 'match', state: "11'", home: 2, away: 0 } }])
  d.clock.now += LIVE_EVERY
  view = await d.view()
  assert.deepEqual([view.events.map(row), view.scores?.error], [[['Kuzeyspor - Güney FK', 'live', "2-0 11'"], ['Kuzey Kartalları - Güney Boğaları', 'live', '12-9 1. çeyrek 5:00']], null])
  assert.deepEqual(d.logs.filter((m) => m.startsWith('scores:')), ['scores: no answer for nba'])
  // Its running score grows old and leaves; the fixture is live by the clock.
  d.clock.now = at(D1, 20, 10) + SCORE_STALE + 1000
  view = await d.view()
  assert.deepEqual(view.events.map(row), [['Kuzeyspor - Güney FK', 'live', "2-0 11'"], ['Kuzey Kartalları - Güney Boğaları', 'live', null]])
  s.state.lost = []
  d.clock.now += LIVE_EVERY
  view = await d.view()
  assert.deepEqual([row(view.events[1]), d.logs.at(-1)], [['Kuzey Kartalları - Güney Boğaları', 'live', '12-9 1. çeyrek 5:00'], 'scores: every competition answers again'])
  d.done()
})

test('a pick for a fixture is kept, goes first for the competition, and is still the pick when the guide lists the match', async () => {
  const fixture = outside('801', 'super-lig', ['Dere Spor'], ['Orman FK'], at(D1, 22))
  const s = service([fixture])
  // The guide has nothing on k1 at 22:00 yet.
  let guide = guideOf([...hourly('k1', D1, 8, 20), ...hourly('k2', D1, 8, 24)])
  const dir = mkdtempSync(join(tmpdir(), 'bam-scores-'))
  const clock = { now: at(D1, 13) }
  const make = () => new Today({ file: join(dir, 'today.json'), catalog: list(), fetchGuide: async () => guide, now: () => clock.now, rights: RIGHTS, scores: s.source })
  let today = make()
  let view = await today.view()
  await today.whenIdle()
  assert.deepEqual(view.events.map((e) => [e.id, e.channels.map((c) => c.channelId), e.chosen]), [['espn-801', ['kuzey-spor-1'], null]])
  assert.deepEqual(today.choose('espn-801', 'kuzey-spor-2'), { ok: true, chosen: { channelId: 'kuzey-spor-2', name: 'Kuzey Spor 2' } })
  assert.deepEqual(today.choose('espn-999', 'kuzey-spor-2'), { ok: false, reason: 'no-event' })
  assert.deepEqual(today.choose('espn-801', 'nowhere'), { ok: false, reason: 'no-channel' })
  assert.equal((await today.view()).events[0].chosen?.channelId, 'kuzey-spor-2')

  // After a restart the pick is in the file, and a guide fetched before the service answered does not drop it.
  today.flush()
  today = make()
  view = await today.view()
  await today.whenIdle()
  view = await today.view()
  assert.equal(view.events.find((e) => e.id === 'espn-801')?.chosen?.channelId, 'kuzey-spor-2')

  // Three hours on the guide lists the match on k1: one event, the guide's, with the pick made before.
  clock.now = at(D1, 16, 30)
  guide = guideOf([...hourly('k1', D1, 8, 22), ['k1', at(D1, 22), 120, 'SUPER LIG (26-27) 17. HAFTA DERE SPOR - ORMAN FK / Canlı', 'Dere Spor - Orman FK'], ...hourly('k2', D1, 8, 24)])
  await today.view()
  await today.whenIdle()
  view = await today.view()
  assert.equal(view.events.length, 1)
  assert.deepEqual([view.events[0].id.startsWith('espn-'), view.events[0].channels.map((c) => `${c.channelId}:${c.certainty}`), view.events[0].chosen?.channelId], [false, ['kuzey-spor-1:guide'], 'kuzey-spor-2'])
  today.flush()
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(join(dir, 'today.json'), 'utf8')).chosen), ['espn-801'])
  rmSync(dir, { recursive: true, force: true })
})

test('how often the service is asked: the day every half hour, a competition in play every twenty seconds, nothing in between', async () => {
  const match = outside('501', 'super-lig', ['Kuzeyspor'], ['Guney FK'], at(D1, 20))
  const s = service([match])
  const d = day(guideWithMatch(), s.source, at(D1, 13))
  await d.view()
  assert.equal(s.asks.length, 1)
  // The whole day: from six hours before 06:00 to the end of tomorrow.
  assert.deepEqual([s.asks[0].from, s.asks[0].to], [at(D1, 0), at('2026-12-26', 6)])
  d.clock.now += FIXTURES_EVERY - 1000
  await d.view()
  assert.equal(s.asks.length, 1)
  d.clock.now += 1000
  await d.view()
  assert.equal(s.asks.length, 2)

  // Two minutes before the start the competition counts as in play: asked again every 20 s, only it, around now.
  d.clock.now = at(D1, 19, 58)
  await d.view()
  assert.equal(s.asks.length, 3) // the day again (half an hour passed)
  d.clock.now += LIVE_EVERY - 1
  await d.view()
  assert.equal(s.asks.length, 3)
  d.clock.now += 1
  await d.view()
  assert.equal(s.asks.length, 4)
  assert.deepEqual(s.asks[3].only, ['super-lig'])
  assert.ok(s.asks[3].to - s.asks[3].from < 6 * HOUR)

  // Over: no more asks until the day is due again.
  s.set([{ ...match, status: 'post', score: { kind: 'match', state: 'Bitti', home: 1, away: 0 } }])
  d.clock.now += LIVE_EVERY
  await d.view()
  const after = s.asks.length
  d.clock.now += 5 * MINUTE
  await d.view()
  assert.equal(s.asks.length, after)

  // A new Bugün day asks for the day at once.
  d.clock.now = at(D2, 6, 1)
  await d.view()
  assert.equal(s.asks.length, after + 1)
  d.done()
})

test('a service that stops answering: one failed ask is not said, a score in play grows old and leaves, a final score stays, and it comes back', async () => {
  const live = outside('501', 'super-lig', ['Kuzeyspor'], ['Guney FK'], at(D1, 20), { status: 'in', score: { kind: 'match', state: "10'", home: 1, away: 0 } })
  const over = outside('502', 'super-lig', ['Dere Spor'], ['Orman FK'], at(D1, 16), { status: 'post', stop: at(D1, 18), score: { kind: 'match', state: 'Bitti', home: 0, away: 3 } })
  const s = service([live, over])
  const d = day(guideWithMatch(), s.source, at(D1, 20, 10))
  let view = await d.view()
  assert.deepEqual(view.events.map(row), [['Kuzeyspor - Güney FK', 'live', "1-0 10'"], ['Dere Spor - Orman FK', 'done', '0-3 Bitti']])

  s.state.fail = 'The score service answered 503'
  d.clock.now += LIVE_EVERY
  view = await d.view()
  // The score read 20 seconds ago is still shown, and nothing is said yet.
  assert.deepEqual([view.scores?.error, view.events.map(row)[0]], [null, ['Kuzeyspor - Güney FK', 'live', "1-0 10'"]])
  d.clock.now = at(D1, 20, 10) + SCORES_QUIET + 1000
  view = await d.view()
  assert.deepEqual([view.scores?.error, view.scores?.at], ['The score service answered 503', at(D1, 20, 10)])
  assert.deepEqual(d.logs.filter((m) => m.startsWith('scores:')), ['scores: The score service answered 503'])

  // Three minutes without an answer: the running score is no longer the score; the event is live by the guide's times.
  d.clock.now = at(D1, 20, 10) + SCORE_STALE + 1000
  view = await d.view()
  assert.deepEqual(view.events.map(row), [['Kuzeyspor - Güney FK', 'live', null], ['Dere Spor - Orman FK', 'done', '0-3 Bitti']])

  // It answers again.
  s.state.fail = null
  s.set([{ ...live, score: { kind: 'match', state: "16'", home: 1, away: 1 } }, over])
  d.clock.now += SCORES_RETRY
  view = await d.view()
  assert.deepEqual([view.scores?.error, view.events.map(row)[0]], [null, ['Kuzeyspor - Güney FK', 'live', "1-1 16'"]])
  assert.equal(d.logs.at(-1), 'scores: answering again')
  d.done()
})

test('a slow service never holds a request for long, and a service that never answered leaves the guide\'s day whole', async () => {
  let release = () => {}
  const s = service([outside('501', 'super-lig', ['Kuzeyspor'], ['Guney FK'], at(D1, 20), { status: 'in', score: { kind: 'match', state: "10'", home: 1, away: 0 } })])
  s.state.hold = new Promise<void>((resolve) => (release = resolve))
  const d = day(guideWithMatch(), s.source, at(D1, 20, 10))
  const began = Date.now()
  const view = await d.today.view()
  const took = Date.now() - began
  assert.ok(took >= 2000 && took < 4000, `${took} ms`)
  assert.deepEqual([view.events.map(row), view.scores], [[['Kuzeyspor - Güney FK', 'live', null]], { source: 'espn', at: null, error: null }])
  release()
  await d.today.whenIdle()
  assert.deepEqual((await d.today.view()).events.map(row), [['Kuzeyspor - Güney FK', 'live', "1-0 10'"]])

  // Never an answer: said as down, the guide's event as it is.
  const dead = service([])
  dead.state.fail = 'The score service could not be reached'
  const e = day(guideWithMatch(), dead.source, at(D1, 20, 10))
  const quiet = await e.view()
  assert.deepEqual([quiet.events.map(row), quiet.scores], [[['Kuzeyspor - Güney FK', 'live', null]], { source: 'espn', at: null, error: 'The score service could not be reached' }])
  d.done()
  e.done()
})
