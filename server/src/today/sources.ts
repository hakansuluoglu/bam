// The seam for a score and fixture service. None is on unless the household turns one on (SCORES,
// see main.ts): then `GET /api/today` answers a score on the events the service knows, and `scores`
// says which service and when it last answered. An adapter implements `OutsideSource` and nothing
// else in Bugün changes: its fixtures are joined to the guide's events by `joinOutside`, which adds
// the score to an event the guide already has and keeps a fixture the guide does not have as an
// event of its own (its channel then likely, from the rights table, or unknown).
import { type EventKind, words } from './competitions.ts'
import { type Sides, sameSide, sideMayBe, sidesShareWord } from './events.ts'
import { MINUTE } from './time.ts'

/**
 * A score as the screens draw it: a match's two numbers, a tennis match's games per set (the last
 * one the set in play), a race's first two and the gap. `state` is the short line beside it, in the
 * screens' own words: "65'", "Devre arası", "3. çeyrek 4:21", "Bitti".
 */
export type EventScore =
  | { kind: 'match'; state: string; home: number; away: number }
  | { kind: 'tennis'; state: string; home: number[]; away: number[] }
  | { kind: 'race'; state: string; first: string; second: string; gap: string }

export interface OutsideEvent {
  /** The service's own id, only letters, digits, dots and dashes. */
  ref: string
  kind: EventKind
  /** A key of competitions.ts. */
  competition: string
  /** The two sides as the screens would write them when the guide does not have the event. */
  sides: Sides | null
  /** Every spelling the service has for each side (long, short, city, nickname): a guide may use any. */
  names: { home: string[]; away: string[] } | null
  /** For a race: its name, as the guide would write it ("Abu Dabi GP"). */
  title: string | null
  start: number
  /** When it should be over: the start plus the usual length of such an event (no service says). */
  stop: number
  /** Not started, in play, over. */
  status: 'pre' | 'in' | 'post'
  /** Home and away as in `sides`; null before the start. */
  score: EventScore | null
}

export interface OutsideSource {
  /** Named in `scores.source`, and the first part of the id of an event only it knows: lower-case letters. */
  name: string
  /** The competitions it knows, as keys of competitions.ts. */
  competitions: string[]
  /**
   * The events that start between `from` and `to` (ms), with their scores as they stand. `only`
   * narrows the ask to some competitions (the ones in play). `failed` names the competitions it
   * could not answer for while others answered; when none answered it throws with a plain reason.
   */
  events(from: number, to: number, only?: string[]): Promise<{ events: OutsideEvent[]; failed: string[] }>
}

/** What a guide event must offer to be joined. */
export interface Joinable {
  id: string
  competition: { key: string } | null
  sides: Sides | null
  title: string | null
  start: number
  /** The season the guide puts it in ("2026-27"); with a competition, a fixture of another season is another match. */
  season?: string
}

/** A fixture and a guide event are the same when competition and sides agree and they start within this. */
export const JOIN_WINDOW = 15 * MINUTE

export interface Pair<G> {
  guide: G
  outside: OutsideEvent
  /** The guide writes the pair the other way round ("away – home"): the score's two numbers swap. */
  swapped: boolean
}

const anySame = (side: string, spellings: string[]) => spellings.some((name) => sameSide(side, name))
const anyMayBe = (side: string, spellings: string[]) => spellings.some((name) => sideMayBe(side, name))
const anyShared = (side: string, spellings: string[]) => spellings.some((name) => sidesShareWord(side, name))

/**
 * How a guide's pair and a fixture agree: 2 when both sides are the same teams; 1 when one side is
 * and the other's name says nothing against it ("M. City" beside "Manchester City"), or when each
 * side shares a word of its own with the fixture's ("Mavi Kuzeyspor – Güney FK" beside "Kuzey
 * Belediye – Güneyspor": a sponsor, a town's full name); 0 otherwise. A side that is clearly another
 * team makes it another match, such as an old match of the same club shown again while it plays.
 * `swapped` says the guide has home and away the other way round.
 */
function agree(guide: Sides, o: OutsideEvent): { sides: number; swapped: boolean } {
  const names = o.names ?? (o.sides ? { home: [o.sides.home], away: [o.sides.away] } : null)
  if (!names) return { sides: 0, swapped: false }
  const count = (home: string[], away: string[]) => {
    const h = anySame(guide.home, home)
    const a = anySame(guide.away, away)
    if (h && a) return 2
    const hNear = h || anyShared(guide.home, home)
    const aNear = a || anyShared(guide.away, away)
    if (hNear && aNear) return 1
    if (h) return anyMayBe(guide.away, away) ? 1 : 0
    if (a) return anyMayBe(guide.home, home) ? 1 : 0
    return 0
  }
  const straight = count(names.home, names.away)
  const crossed = count(names.away, names.home)
  return crossed > straight ? { sides: crossed, swapped: true } : { sides: straight, swapped: false }
}

/**
 * A guide event that may be this fixture although the two could not be paired for certain: one side
 * is the same team or shares a word of its own with one of the fixture's sides (the other is
 * written as some other name), or each side's name says nothing against the fixture's ("M. United –
 * M. City").
 */
function mayBeSame(guide: Sides, o: OutsideEvent): boolean {
  const names = o.names ?? (o.sides ? { home: [o.sides.home], away: [o.sides.away] } : null)
  if (!names) return false
  const all = [...names.home, ...names.away]
  if (anySame(guide.home, all) || anySame(guide.away, all) || anyShared(guide.home, all) || anyShared(guide.away, all)) return true
  return (anyMayBe(guide.home, names.home) && anyMayBe(guide.away, names.away)) || (anyMayBe(guide.home, names.away) && anyMayBe(guide.away, names.home))
}

/**
 * Pairs each outside event with the guide event it is. They start at most 15 minutes apart, and:
 *   - the guide names the same competition, and either one side is the same team and the other's
 *     name says nothing against it (a team plays one match of a competition at a time, so "M. City"
 *     need not be read as Manchester City), or each side shares a word of its own with the
 *     fixture's (a sponsor before the name, a town's full name); or
 *   - the guide names no competition and both sides are the same teams.
 * A guide that names another competition, or another season of it (`seasonOf` gives the fixture's),
 * never pairs. Sides may be written the other way round. An event without sides pairs by its title,
 * word for word. A guide event is used once; of several candidates the one with both sides wins,
 * then the closest start.
 *
 * Outside events without a pair come back in `alone`, except the `doubtful` ones: a fixture that
 * starts within the same 15 minutes as a guide event left without a pair, which names no other
 * competition or season and may be the same match by its names (see `mayBeSame`). Listing such a
 * fixture beside the guide's event could show one match twice, so it gets no row and gives no
 * score: a pairing that fails costs the score, never a second row. A guide event casts doubt on one
 * fixture only.
 */
export function joinOutside<G extends Joinable>(
  guide: G[],
  outside: OutsideEvent[],
  seasonOf?: (o: OutsideEvent) => string,
): { pairs: Array<Pair<G>>; alone: OutsideEvent[]; doubtful: OutsideEvent[] } {
  const used = new Set<G>()
  const pairs: Array<Pair<G>> = []
  const single: OutsideEvent[] = []
  // A guide event that names this fixture's competition in another season, or another competition, is another match.
  const other = (g: G, o: OutsideEvent) => !!g.competition && (g.competition.key !== o.competition || (!!seasonOf && !!g.season && g.season !== seasonOf(o)))
  for (const o of [...outside].sort((a, b) => a.start - b.start)) {
    let best: { g: G; sides: number; swapped: boolean } | null = null
    for (const g of guide) {
      if (used.has(g) || other(g, o)) continue
      if (Math.abs(g.start - o.start) > JOIN_WINDOW) continue
      let found: { sides: number; swapped: boolean }
      if (g.sides && (o.sides || o.names)) {
        found = agree(g.sides, o)
        if (found.sides < (g.competition ? 1 : 2)) continue
      } else if (!g.sides && !o.sides && g.competition && !!g.title && !!o.title && words(g.title).join(' ') === words(o.title).join(' ')) {
        found = { sides: 2, swapped: false }
      } else continue
      if (!best || found.sides > best.sides || (found.sides === best.sides && Math.abs(g.start - o.start) < Math.abs(best.g.start - o.start))) best = { g, ...found }
    }
    if (best) {
      used.add(best.g)
      pairs.push({ guide: best.g, outside: o, swapped: best.swapped })
    } else {
      single.push(o)
    }
  }
  const alone: OutsideEvent[] = []
  const doubtful: OutsideEvent[] = []
  for (const o of single) {
    let shadow: G | null = null
    for (const g of guide) {
      if (used.has(g) || other(g, o) || !g.sides || Math.abs(g.start - o.start) > JOIN_WINDOW || !mayBeSame(g.sides, o)) continue
      if (!shadow || Math.abs(g.start - o.start) < Math.abs(shadow.start - o.start)) shadow = g
    }
    if (shadow) {
      used.add(shadow)
      doubtful.push(o)
    } else alone.push(o)
  }
  return { pairs, alone, doubtful }
}

/** A score seen from the other side: the guide writes the pair the other way round. */
export function swapScore(score: EventScore | null): EventScore | null {
  if (!score || score.kind === 'race') return score
  return { ...score, home: score.away, away: score.home } as EventScore
}
