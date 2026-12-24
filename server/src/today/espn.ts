// A score and fixture service: ESPN's public scoreboards (site.api.espn.com), the ones its own pages
// read. No key, no account; nothing about the household goes out, only "which matches does this
// league have on this date". It is not an official feed of any league, nobody promises it stays, and
// it is off unless SCORES=espn is set (main.ts). When it stops answering, Bugün shows the guide's
// events without scores and says so.
//
// One call is one league on one date: `<base>/<sport>/<league>/scoreboard?dates=YYYYMMDD` (a range of
// dates is refused). Its date is the American one, hours behind Istanbul, so a window of time is
// asked as every date it can touch and filtered by the start.
import type { OutsideEvent, OutsideSource } from './sources.ts'
import { DAY, MINUTE } from './time.ts'

export const ESPN_BASE = 'https://site.api.espn.com/apis/site/v2/sports'

interface League {
  /** A key of competitions.ts. */
  competition: string
  path: string
  sport: 'football' | 'basketball'
}

const LEAGUES: League[] = [
  { competition: 'super-lig', path: 'soccer/tur.1', sport: 'football' },
  { competition: 'premier-league', path: 'soccer/eng.1', sport: 'football' },
  { competition: 'la-liga', path: 'soccer/esp.1', sport: 'football' },
  { competition: 'serie-a', path: 'soccer/ita.1', sport: 'football' },
  { competition: 'bundesliga', path: 'soccer/ger.1', sport: 'football' },
  { competition: 'ligue-1', path: 'soccer/fra.1', sport: 'football' },
  { competition: 'champions-league', path: 'soccer/uefa.champions', sport: 'football' },
  { competition: 'europa-league', path: 'soccer/uefa.europa', sport: 'football' },
  { competition: 'conference-league', path: 'soccer/uefa.europa.conf', sport: 'football' },
  { competition: 'nba', path: 'basketball/nba', sport: 'basketball' },
]

/** From kick-off to the end, breaks and added time included: when a fixture the guide lacks is taken to be over. */
const LENGTH = { football: 115 * MINUTE, basketball: 150 * MINUTE }

/** The service writes Turkish clubs without Turkish letters; the screens show them as they are written here. */
const TURKISH: Record<string, string> = {
  besiktas: 'Beşiktaş',
  fenerbahce: 'Fenerbahçe',
  'istanbul basaksehir': 'Başakşehir',
  genclerbirligi: 'Gençlerbirliği',
  'caykur rizespor': 'Çaykur Rizespor',
  eyupspor: 'Eyüpspor',
  goztepe: 'Göztepe',
  kasimpasa: 'Kasımpaşa',
  'fatih karagumruk': 'Fatih Karagümrük',
}

export interface EspnOptions {
  /** Another address with the same answers (the demo's stand-in). */
  base?: string
  fetch?: typeof fetch
  /** One call may take this long, ms. */
  timeout?: number
}

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')
const object = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' ? (value as Record<string, unknown>) : {})
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])

/** "20261225" of a moment, by the UTC calendar. */
const dateOf = (ms: number): string => new Date(ms).toISOString().slice(0, 10).replace(/-/g, '')

/** The line beside a football score. */
function footballState(status: 'in' | 'post', name: string, clock: string): string {
  if (status === 'post') return name === 'STATUS_FINAL_PEN' ? 'Penaltılarla bitti' : name === 'STATUS_FINAL_AET' ? 'Uzatmada bitti' : 'Bitti'
  if (name === 'STATUS_HALFTIME') return 'Devre arası'
  if (name === 'STATUS_SHOOTOUT') return 'Penaltılar'
  if (name === 'STATUS_END_OF_REGULATION' || name === 'STATUS_END_OF_EXTRATIME') return 'Ara'
  return /^\d/.test(clock) ? clock : 'Canlı'
}

/** The line beside a basketball score. */
function basketballState(status: 'in' | 'post', name: string, period: number, clock: string): string {
  if (status === 'post') return period > 4 ? 'Uzatmada bitti' : 'Bitti'
  if (name === 'STATUS_HALFTIME') return 'Devre arası'
  const part = period > 5 ? `${period - 4}. uzatma` : period === 5 ? 'Uzatma' : `${Math.max(1, period)}. çeyrek`
  if (name === 'STATUS_END_PERIOD') return `${part} sonu`
  return clock ? `${part} ${clock}` : part
}

/** One event of a scoreboard answer; null for what is not a match of two sides, or one that was called off. */
export function readEvent(league: League, raw: unknown): OutsideEvent | null {
  const event = object(raw)
  const ref = text(event.id)
  const start = Date.parse(text(event.date))
  if (!/^[a-z0-9][a-z0-9.-]{0,60}$/i.test(ref) || !Number.isFinite(start)) return null
  const competition = object(list(event.competitions)[0])
  const status = object(event.status)
  const type = object(status.type)
  const stage = text(type.state)
  if (stage !== 'pre' && stage !== 'in' && stage !== 'post') return null
  // Postponed, cancelled, abandoned: said as over without having been played.
  if (stage === 'post' && type.completed !== true) return null
  const sides = list(competition.competitors).map(object)
  const home = sides.find((c) => c.homeAway === 'home')
  const away = sides.find((c) => c.homeAway === 'away')
  if (!home || !away) return null
  const spellings = (side: Record<string, unknown>): string[] => {
    const team = object(side.team)
    const names = [text(team.displayName), text(team.shortDisplayName), text(team.name)].filter(Boolean)
    return names.filter((n, i) => names.indexOf(n) === i)
  }
  const homeNames = spellings(home)
  const awayNames = spellings(away)
  if (!homeNames.length || !awayNames.length) return null
  const shown = (names: string[]) => (league.competition === 'super-lig' ? TURKISH[names[0].toLowerCase()] ?? names[0] : names[0])
  const points = (side: Record<string, unknown>) => Number(text(side.score) || side.score)
  let score: OutsideEvent['score'] = null
  if (stage !== 'pre' && Number.isFinite(points(home)) && Number.isFinite(points(away))) {
    const name = text(type.name)
    const clock = text(status.displayClock)
    const state = league.sport === 'football' ? footballState(stage, name, clock) : basketballState(stage, name, Number(status.period) || 0, clock)
    score = { kind: 'match', state, home: points(home), away: points(away) }
  }
  return {
    ref: ref.toLowerCase(),
    kind: 'match',
    competition: league.competition,
    sides: { home: shown(homeNames), away: shown(awayNames) },
    names: { home: homeNames, away: awayNames },
    title: null,
    start,
    stop: start + LENGTH[league.sport],
    status: stage,
    score,
  }
}

export function espn(options: EspnOptions = {}): OutsideSource {
  const base = (options.base ?? ESPN_BASE).replace(/\/+$/, '')
  const get = options.fetch ?? fetch
  const timeout = options.timeout ?? 6000

  async function board(league: League, date: string): Promise<OutsideEvent[]> {
    let res: Response
    try {
      // A plain client name: nothing here says whose server asks.
      res = await get(`${base}/${league.path}/scoreboard?dates=${date}`, { headers: { accept: 'application/json', 'user-agent': 'Mozilla/5.0 (compatible; scoreboard-client)' }, signal: AbortSignal.timeout(timeout) })
    } catch (e) {
      throw new Error(e instanceof Error && e.name === 'TimeoutError' ? 'The score service did not answer in time' : 'The score service could not be reached')
    }
    if (!res.ok) {
      await res.body?.cancel().catch(() => {})
      throw new Error(`The score service answered ${res.status}`)
    }
    let body: unknown
    try {
      body = await res.json()
    } catch {
      throw new Error('The score service sent something that is not JSON')
    }
    const out: OutsideEvent[] = []
    for (const raw of list(object(body).events)) {
      const event = readEvent(league, raw)
      if (event) out.push(event)
    }
    return out
  }

  return {
    name: 'espn',
    competitions: LEAGUES.map((l) => l.competition),
    async events(from, to, only) {
      const leagues = only ? LEAGUES.filter((l) => only.includes(l.competition)) : LEAGUES
      // The service's date starts hours after UTC's: the date before the window's first can hold its start.
      const dates: string[] = []
      for (let day = from - DAY; dateOf(day) <= dateOf(to); day += DAY) dates.push(dateOf(day))
      const asks: Array<{ league: League; date: string }> = []
      for (const league of leagues) for (const date of dates) asks.push({ league, date })
      // A few at a time: the service is somebody else's. A league that fails on one date is left out
      // whole (half a league's day would read as "no match"); the others still answer.
      const found = new Map<string, OutsideEvent>()
      const failed = new Map<string, string>()
      let next = 0
      const worker = async () => {
        while (next < asks.length) {
          const { league, date } = asks[next++]
          if (failed.has(league.competition)) continue
          try {
            for (const event of await board(league, date)) if (event.start >= from && event.start <= to) found.set(event.ref, event)
          } catch (e) {
            failed.set(league.competition, e instanceof Error ? e.message : String(e))
          }
        }
      }
      await Promise.all(Array.from({ length: Math.min(4, asks.length) }, worker))
      if (leagues.length > 0 && failed.size === leagues.length) throw new Error([...failed.values()][0])
      const events = [...found.values()].filter((e) => !failed.has(e.competition)).sort((a, b) => a.start - b.start || a.ref.localeCompare(b.ref))
      return { events, failed: [...failed.keys()] }
    },
  }
}
