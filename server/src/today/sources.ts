// The seam for a score and fixture service. None is chosen yet, so `GET /api/today` answers
// `score: null` on every event and `scores: null` for the whole day. When one is chosen, an adapter
// implements `OutsideSource` (and nothing else in Bugün changes): its fixtures are joined to the
// guide's events by `joinOutside`, which adds the score to an event the guide already has and keeps
// a fixture the guide does not have as an event of its own (its channel then likely, from the rights
// table, or unknown).
import { type EventKind, words } from './competitions.ts'
import { type Sides, sameSides } from './events.ts'
import { MINUTE } from './time.ts'

export interface OutsideEvent {
  /** The service's own id. */
  ref: string
  kind: EventKind
  /** A key of competitions.ts. */
  competition: string
  sides: Sides | null
  /** For a race: its name, as the guide would write it ("Abu Dabi GP"). */
  title: string | null
  start: number
  /** Running score, sets or gap, as the screens show it; null before the start. */
  score: unknown | null
}

export interface OutsideSource {
  /** Fixtures of one Bugün day ("2026-12-24": 06:00 that day to 06:00 the next). */
  fixtures(day: string): Promise<OutsideEvent[]>
  /** The events in play now, with their scores. */
  live(): Promise<OutsideEvent[]>
}

/** What a guide event must offer to be joined. */
export interface Joinable {
  id: string
  competition: { key: string } | null
  sides: Sides | null
  title: string | null
  start: number
}

/** A fixture and a guide event are the same when competition and sides agree and they start within this. */
export const JOIN_WINDOW = 15 * MINUTE

/**
 * Pairs each outside event with the guide event it is: the same competition, the same sides (folded,
 * one name inside the other or most words shared), starts at most 15 minutes apart. A guide event is
 * used once; of several candidates the closest start wins. Outside events without a pair come back
 * in `alone`.
 */
export function joinOutside<G extends Joinable>(guide: G[], outside: OutsideEvent[]): { pairs: Array<{ guide: G; outside: OutsideEvent }>; alone: OutsideEvent[] } {
  const used = new Set<G>()
  const pairs: Array<{ guide: G; outside: OutsideEvent }> = []
  const alone: OutsideEvent[] = []
  for (const o of [...outside].sort((a, b) => a.start - b.start)) {
    let best: G | null = null
    for (const g of guide) {
      if (used.has(g) || g.competition?.key !== o.competition) continue
      if (Math.abs(g.start - o.start) > JOIN_WINDOW) continue
      const same = g.sides && o.sides ? sameSides(g.sides, o.sides) : !g.sides && !o.sides && !!g.title && !!o.title && words(g.title).join(' ') === words(o.title).join(' ')
      if (!same) continue
      if (!best || Math.abs(g.start - o.start) < Math.abs(best.start - o.start)) best = g
    }
    if (best) {
      used.add(best)
      pairs.push({ guide: best, outside: o })
    } else {
      alone.push(o)
    }
  }
  return { pairs, alone }
}
