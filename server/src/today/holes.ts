// Holes in a guide: hours of the day in which a channel never has a programme starting although the
// other channels of the same guide do. Some guides leave the evening out of a whole family of sports
// channels (nothing starts between 20:00 and 23:59, every day), so an empty evening there does not
// mean nothing is on: the screens say "akşam 20:00 sonrası yayın akışında yok" instead.
import { DAY, HOUR, istanbul, localDate, localHour, localMidnight } from './time.ts'
import type { Programme } from './xmltv.ts'

export interface Hole {
  /** Guide channel id. */
  channel: string
  /** Istanbul hours: from `from`:00 up to `to`:00. `to` is 24 for midnight; `to` < `from` wraps past midnight. */
  from: number
  to: number
}

/** The moment lies in the hole's hours (Istanbul time). */
export function inHole(hole: Hole, at: number): boolean {
  const h = localHour(at)
  return hole.from < hole.to ? h >= hole.from && h < hole.to : h >= hole.from || h < hole.to
}

/** The end of the hole that holds `at` (which lies in its hours). */
export function holeEnd(hole: Hole, at: number): number {
  const midnight = localMidnight(at)
  return midnight + hole.to * HOUR + (hole.to < hole.from && localHour(at) >= hole.from ? DAY : 0)
}

/** A run shorter than this is an ordinary long programme, not a hole. */
const MIN_HOURS = 3
/** A run must also be this many times the channel's usual programme length (a channel of four-hour blocks has none). */
const OF_USUAL = 1.5

/**
 * Holes of the given channels (those that carry match programmes, replays included). An hour counts
 * as empty for a channel when no programme of it starts in that hour on any day of the guide, and on
 * at least one day the hour lies inside the channel's guide (it has programmes starting before and
 * after it) while another channel has a programme starting in it. Runs of three or more such hours
 * are holes (and at least half again as long as the channel's median programme, so that a channel
 * made of four-hour blocks shows none); a run may cross midnight.
 */
export function findHoles(programmes: Programme[], channels: Set<string>): Hole[] {
  // date -> hour -> channels with a programme starting then
  const starts = new Map<string, Array<Set<string>>>()
  const span = new Map<string, { first: number; last: number }>()
  const lengths = new Map<string, number[]>()
  for (const p of programmes) {
    if (channels.has(p.channel)) {
      const l = lengths.get(p.channel)
      if (l) l.push(p.stop - p.start)
      else lengths.set(p.channel, [p.stop - p.start])
    }
    const date = localDate(p.start)
    let day = starts.get(date)
    if (!day) starts.set(date, (day = Array.from({ length: 24 }, () => new Set<string>())))
    day[localHour(p.start)].add(p.channel)
    const s = span.get(p.channel)
    if (!s) span.set(p.channel, { first: p.start, last: p.start })
    else {
      s.first = Math.min(s.first, p.start)
      s.last = Math.max(s.last, p.start)
    }
  }
  const dates = [...starts.keys()].sort()
  const out: Hole[] = []
  for (const channel of channels) {
    const s = span.get(channel)
    if (!s) continue
    const empty: boolean[] = []
    for (let h = 0; h < 24; h++) {
      let mine = false
      let evidence = false
      for (const date of dates) {
        const there = starts.get(date)![h]
        if (there.has(channel)) mine = true
        const hourStart = istanbul(date, h)
        const inside = s.first < hourStart && s.last >= hourStart + HOUR
        if (inside && [...there].some((c) => c !== channel)) evidence = true
      }
      empty.push(!mine && evidence)
    }
    if (empty.every(Boolean)) continue // a channel with no programmes at all in the guide is not a hole
    const sorted = (lengths.get(channel) ?? []).sort((a, b) => a - b)
    const usual = sorted[Math.floor(sorted.length / 2)] ?? 0
    const shortest = Math.max(MIN_HOURS * HOUR, OF_USUAL * usual)
    // Runs of empty hours, starting after a full one so that a run across midnight is found whole.
    const startAt = empty.findIndex((e) => !e)
    let run: number[] = []
    const flush = () => {
      if (run.length * HOUR >= shortest) out.push({ channel, from: run[0], to: (run[run.length - 1] + 1) % 24 || 24 })
      run = []
    }
    for (let k = 1; k <= 24; k++) {
      const h = (startAt + k) % 24
      if (empty[h]) run.push(h)
      else flush()
    }
    flush()
  }
  return out.sort((a, b) => a.channel.localeCompare(b.channel) || a.from - b.from)
}
