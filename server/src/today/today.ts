// Bugün: the day's sports events, read from the provider's own programme guide. The guide is fetched
// when a screen asks (at most every three hours, again after a catalogue sync, one fetch at a time),
// read into events (events.ts), and the events are kept in a file of their own so that a match that
// has scrolled out of the guide, and the channel the household picked for it, survive a restart.
// States (live, soon, later, tomorrow, done) are worked out from the clock at every request.
import { mkdirSync, readFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { Catalog, Channel } from '../catalog/store.ts'
import { writeFileSafely } from '../state.ts'
import type { EventKind } from './competitions.ts'
import { type Airing, type GuideEvent, type LiveMark, type Sides, type Sighting, coverageOf, covers, recognize } from './events.ts'
import { type Hole, findHoles, holeEnd, inHole } from './holes.ts'
import { RIGHTS_FILE, type RightsRow, loadRights, nameTokens, rightsHolders } from './rights.ts'
import { DAY, HOUR, MINUTE, bugunStart, localDate, localHour } from './time.ts'
import { type Guide, parseXmltv } from './xmltv.ts'

export type EventState = 'live' | 'soon' | 'later' | 'tomorrow' | 'done'

export interface TodayChannel {
  channelId: string
  name: string
  /** 'guide': the provider's guide names the event on this channel. 'likely': the rights table does. */
  certainty: 'guide' | 'likely'
}

export interface TodayEvent {
  id: string
  kind: EventKind
  competition: { key: string; name: string } | null
  title: string | null
  sides: Sides | null
  round: string | null
  /** ms */
  start: number
  stop: number
  state: EventState
  /** Starts between 00:00 and 06:00: the screens write "gece" under the time. */
  night: boolean
  liveMark: LiveMark
  channels: TodayChannel[]
  /** Rights holders of the competition that are not channels in the household's list (only with 'likely'). */
  notInList: string[]
  /** The channel someone in the house picked for this event. */
  chosen: { channelId: string; name: string } | null
  /** The next airing of it again, on a channel in the list. */
  replay: { start: number; channelId: string; name: string } | null
  /** Until a score service is chosen (see sources.ts). */
  score: null
}

export interface TodayHole {
  channelId: string
  name: string
  /** "20:00" */
  from: string
  /** "24:00" */
  to: string
}

export interface TodayView {
  /** The Bugün day: its 06:00 Istanbul start, as a date. */
  day: string
  now: number
  tomorrowDate: string
  events: TodayEvent[]
  guide: {
    /** False when the source has no guide (a plain playlist, or no source yet). */
    available: boolean
    fetchedAt: number | null
    /** Why the last fetch failed (the events shown are from the guide fetched before). */
    error: string | null
    /** The span of the guide in hand, ms. */
    from: number | null
    to: number | null
    holes: TodayHole[]
  }
  scores: null
}

export interface TodayOptions {
  /** Where events and choices are kept (today.json in the data folder). */
  file: string
  catalog: Catalog
  /** The provider's guide as XMLTV text; null when the source has none. Throws with a plain reason. */
  fetchGuide: () => Promise<string | null>
  now?: () => number
  /** The rights table; read from `rightsFile` (rights.json next to rights.ts) when not given. */
  rights?: RightsRow[]
  rightsFile?: string | URL
  log?: (message: string) => void
}

/** A guide in hand is fetched again after this. */
export const REFETCH_AFTER = 3 * HOUR
/** A failed fetch is tried again after this (the guide in hand, if any, stays). */
export const RETRY_AFTER = 10 * MINUTE
/** Events, sightings and choices are forgotten this long after they end. */
export const KEEP = 2 * DAY
/** Az sonra: starts within this. */
export const SOON = 30 * MINUTE
/** A guide row this long or longer says nothing is planned (a placeholder), as one titled with its channel's own name does. */
export const PLACEHOLDER = 6 * HOUR
/** A rights holder is busy, so not a likely channel, when its guide has a real programme on this long after the event starts. */
const BUSY_AFTER = 15 * MINUTE

/** The owner's order of sports, for live events that start together. */
const SPORT_ORDER = ['formula-1', 'super-lig', 'premier-league', 'la-liga', 'nba']
const STATE_ORDER: EventState[] = ['live', 'soon', 'later', 'tomorrow', 'done']

interface Stored {
  version: 1
  events: GuideEvent[]
  /** Airings seen in earlier guides (see `Sighting`), the earliest of each match: an unmarked pair seen before is a replay. */
  seen: Record<string, Sighting>
  /** Event id -> channel id the household picked. */
  chosen: Record<string, string>
  /** Competition key -> the channel picked last for one of its events: listed first the next time. */
  lastChosen: Record<string, string>
}

const empty = (): Stored => ({ version: 1, events: [], seen: Object.create(null), chosen: Object.create(null), lastChosen: Object.create(null) })

interface InHand {
  fetchedAt: number
  from: number | null
  to: number | null
  /**
   * Holes of the channels that carry events: the screens show them, and a row the guide runs on across
   * one (a replay stretched to midnight) says nothing about what is on then.
   */
  holes: Hole[]
  /** Guide channel id -> its real programmes (placeholders left out), for channels in the list. */
  busy: Map<string, Array<{ start: number; stop: number }>>
}

export type ChooseResult = { ok: true; chosen: { channelId: string; name: string } | null } | { ok: false; reason: 'no-event' | 'no-channel' }

export class Today {
  private readonly file: string
  private readonly catalog: Catalog
  private readonly fetchGuide: () => Promise<string | null>
  private readonly now: () => number
  private readonly rights: RightsRow[]
  private readonly log: (message: string) => void
  private store: Stored
  private guide: InHand | null = null
  /** False once the source answered that it has no guide. */
  private available = true
  private error: string | null = null
  private attempt: { at: number; syncedAt: number; ok: boolean } | null = null
  private fetching: Promise<void> | null = null
  /** Bumped when the source changes: a fetch started before belongs to the old one. */
  private generation = 0
  private timer: NodeJS.Timeout | null = null
  private dirty = false

  constructor(options: TodayOptions) {
    this.file = options.file
    this.catalog = options.catalog
    this.fetchGuide = options.fetchGuide
    this.now = options.now ?? Date.now
    this.log = options.log ?? (() => {})
    // A broken rights file is said in the log and costs only the likely channels.
    this.rights = options.rights ?? loadRights(options.rightsFile ?? RIGHTS_FILE, (message) => this.log(message))
    this.store = this.load()
  }

  /** The day as the screens show it. Fetches the guide first when none is in hand yet; otherwise refreshes it behind. */
  async view(onAir: string[] = []): Promise<TodayView> {
    if (this.due(this.now())) void this.refresh()
    // Before the first answer there is nothing to show: every screen asking waits for it.
    if (this.fetching && !this.attempt && !this.guide) await this.fetching
    return this.build(this.now(), new Set(onAir))
  }

  /** Remembers the channel the household picked for an event (null forgets it). */
  choose(id: string, channelId: string | null): ChooseResult {
    const event = this.store.events.find((e) => e.id === id)
    if (!event) return { ok: false, reason: 'no-event' }
    if (channelId === null) {
      delete this.store.chosen[id]
      this.save()
      return { ok: true, chosen: null }
    }
    const channel = this.catalog.channel(channelId)
    if (!channel) return { ok: false, reason: 'no-channel' }
    this.store.chosen[id] = channel.id
    if (event.competition) this.store.lastChosen[event.competition.key] = channel.id
    this.save()
    return { ok: true, chosen: { channelId: channel.id, name: channel.name } }
  }

  /** Another source: its guide and channels have nothing to do with the old one's. */
  reset(): void {
    this.generation++
    this.fetching = null
    this.guide = null
    this.available = true
    this.error = null
    this.attempt = null
    this.store = empty()
    this.save()
  }

  /** Resolves when no guide fetch is running (for tests and a clean stop). */
  async whenIdle(): Promise<void> {
    while (this.fetching) await this.fetching
  }

  /** Writes what changed, now. */
  flush(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    if (!this.dirty) return
    this.dirty = false
    try {
      mkdirSync(dirname(this.file), { recursive: true })
      writeFileSafely(this.file, JSON.stringify(this.store))
    } catch (e) {
      // A full disk costs only what the next fetch reads again, and the household's picks since.
      this.dirty = true
      this.log(`could not save today: ${e instanceof Error ? e.message : e}`)
    }
  }

  // --- the guide ----------------------------------------------------------------------------

  private due(now: number): boolean {
    if (this.fetching) return false
    const a = this.attempt
    if (!a) return true
    if (a.syncedAt !== this.catalog.data.syncedAt && now - a.at >= MINUTE) return true
    return now - a.at >= (a.ok ? REFETCH_AFTER : RETRY_AFTER)
  }

  private refresh(): Promise<void> {
    if (this.fetching) return this.fetching
    const generation = this.generation
    const at = this.now()
    const syncedAt = this.catalog.data.syncedAt
    const run = (async () => {
      try {
        const text = await this.fetchGuide()
        if (generation !== this.generation) return
        this.attempt = { at, syncedAt, ok: true }
        this.error = null
        if (text === null) {
          this.available = false
          this.guide = null
          return
        }
        this.available = true
        const guide = parseXmltv(text)
        // The relay shares this thread: let it move its bytes between reading the guide and taking it.
        await new Promise((resolve) => setImmediate(resolve))
        if (generation !== this.generation) return
        this.take(guide, at)
      } catch (e) {
        if (generation !== this.generation) return
        this.attempt = { at, syncedAt, ok: false }
        this.error = (e instanceof Error ? e.message : String(e)) || 'The guide could not be fetched'
        this.log(`guide: ${this.error}`)
      }
    })().finally(() => {
      if (this.fetching === run) this.fetching = null
    })
    this.fetching = run
    return run
  }

  /** Guide channel id -> catalogue entries carrying it. */
  private entriesByGuideId(): Map<string, number[]> {
    const out = new Map<string, number[]>()
    for (const e of this.catalog.data.live) {
      const id = e.epgId?.trim()
      if (!id) continue
      const list = out.get(id)
      if (list) list.push(e.id)
      else out.set(id, [e.id])
    }
    return out
  }

  private take(guide: Guide, at: number): void {
    const byGuideId = this.entriesByGuideId()
    // Names that tell a sports channel: the guide's own and the household list's.
    const names = new Map<string, string[]>()
    for (const [id, list] of guide.channels) names.set(id, [...list])
    for (const [id, entries] of byGuideId) {
      const list = names.get(id) ?? []
      for (const entryId of entries) {
        const entry = this.catalog.entry(entryId)
        if (entry) list.push(entry.name)
      }
      names.set(id, list)
    }
    // Only yesterday, today and tomorrow matter (a panel may send weeks): the rest is not read.
    const day = bugunStart(at)
    const programmes = guide.programmes.filter((p) => p.start >= day - DAY && p.start < day + 2 * DAY)
    const coverage = coverageOf(programmes)
    // What a channel's guide speaks for: the span it covers, and everything still to come before its
    // last programme ends. Only the past scrolls out of a guide; a time still ahead that the channel's
    // guide passes over without listing what an earlier guide had there was moved or dropped.
    const speaks = (channel: string, start: number) => covers(coverage, channel, start) || (start > at && start < (coverage.get(channel)?.to ?? -Infinity))
    const history = new Map(Object.entries(this.store.seen).filter(([, s]) => !speaks(s.channel, s.start)))
    const result = recognize(programmes, { channelNames: names, history })
    // A sighting at a time its channel's guide now speaks for is known from this guide alone: seen again
    // (and stored again below) or moved or dropped (and forgotten). One that scrolled out is kept.
    for (const [id, s] of Object.entries(this.store.seen)) if (speaks(s.channel, s.start)) delete this.store.seen[id]
    for (const [id, s] of result.seen) {
      const known = this.store.seen[id]
      if (!known || s.start < known.start) this.store.seen[id] = s
    }

    let from = Infinity
    let to = -Infinity
    for (const p of guide.programmes) {
      if (p.start < from) from = p.start
      if (p.stop > to) to = p.stop
    }
    const span = from <= to ? { from, to } : null
    // An event this guide reads under another id than the last one did (its description now names its
    // sport, or the other airing that set the two apart has scrolled out) is the same match: it keeps the
    // stored id, and with it the household's pick. Only an event that would be gone can lend its id, to
    // a new id that is the same match, nearest in time first; each lends and takes once.
    const stored = new Set(this.store.events.map((e) => e.id))
    const read = new Set(result.events.map((e) => e.id))
    const gone = this.store.events.filter((e) => !read.has(e.id) && e.channels.some((channel) => speaks(channel, e.start)))
    const pairs: Array<{ old: GuideEvent; e: GuideEvent; apart: number }> = []
    for (const e of result.events) {
      if (stored.has(e.id)) continue
      for (const old of gone) if (sameMatch(old, e)) pairs.push({ old, e, apart: Math.abs(old.start - e.start) })
    }
    const lent = new Set<GuideEvent>()
    const took = new Set<GuideEvent>()
    for (const { old, e } of pairs.sort((a, b) => a.apart - b.apart)) {
      if (lent.has(old) || took.has(e)) continue
      lent.add(old)
      took.add(e)
      e.id = old.id
    }
    // An event kept from an earlier guide stays while none of its own channels' guide speaks for its
    // start (it scrolled out); when one does and the event is not in it, the event is gone (moved or dropped).
    const fresh = new Set(result.events.map((e) => e.id))
    const kept = this.store.events.filter((e) => !fresh.has(e.id) && !e.channels.some((channel) => speaks(channel, e.start)))
    this.store.events = [...kept, ...result.events].sort((a, b) => a.start - b.start || a.id.localeCompare(b.id))
    // What each channel of the list really has on (to tell a rights holder that is busy at a time).
    const busy: InHand['busy'] = new Map()
    for (const p of programmes) {
      if (!byGuideId.has(p.channel) || isPlaceholder(p, names.get(p.channel) ?? [])) continue
      const list = busy.get(p.channel)
      if (list) list.push({ start: p.start, stop: p.stop })
      else busy.set(p.channel, [{ start: p.start, stop: p.stop }])
    }
    const holes = findHoles(programmes, result.eventChannels)
    this.guide = { fetchedAt: at, from: span?.from ?? null, to: span?.to ?? null, holes, busy }
    this.prune(at)
    this.save()
  }

  private prune(now: number): void {
    const before = now - KEEP
    this.store.events = this.store.events.filter((e) => e.stop >= before)
    const ids = new Set(this.store.events.map((e) => e.id))
    for (const key of Object.keys(this.store.seen)) if (this.store.seen[key].start < before) delete this.store.seen[key]
    for (const id of Object.keys(this.store.chosen)) if (!ids.has(id)) delete this.store.chosen[id]
  }

  // --- the day ------------------------------------------------------------------------------

  private build(now: number, onAir: Set<string>): TodayView {
    const dayStart = bugunStart(now)
    const dayEnd = dayStart + DAY
    const byGuideId = this.entriesByGuideId()
    const channelsOf = (guideIds: string[]): Channel[] => {
      const out: Channel[] = []
      for (const id of guideIds) {
        for (const entryId of byGuideId.get(id) ?? []) {
          const channel = this.catalog.channelOf(entryId)
          if (channel && !out.includes(channel)) out.push(channel)
        }
      }
      return out
    }
    const guideIdsOf = new Map<string, string[]>()
    for (const [id, entries] of byGuideId) {
      for (const entryId of entries) {
        const channel = this.catalog.channelOf(entryId)
        if (!channel) continue
        const ids = guideIdsOf.get(channel.id)
        if (!ids) guideIdsOf.set(channel.id, [id])
        else if (!ids.includes(id)) ids.push(id)
      }
    }
    // The holder's own guide shows a real programme then, or an event the guide names on it is on: it is
    // not the one showing this event. Only a row the guide runs on across a whole hole (a replay
    // stretched to midnight) says nothing about the hole's hours; a row that ends in the hole is on
    // until it ends.
    const guideHoles = this.guide?.holes ?? []
    const stretched = (id: string, p: { stop: number }, at: number) => guideHoles.some((h) => h.channel === id && inHole(h, at) && p.stop >= holeEnd(h, at))
    const busyAt = (channel: Channel, at: number) =>
      (guideIdsOf.get(channel.id) ?? []).some(
        (id) =>
          this.store.events.some((e) => e.start <= at && at < e.stop && e.channels.includes(id)) ||
          (this.guide?.busy.get(id) ?? []).some((p) => p.start <= at && at < p.stop && !stretched(id, p, at)),
      )

    const events: TodayEvent[] = []
    for (const e of this.store.events) {
      if (e.start >= dayEnd + DAY) continue
      // Another day's event that is over.
      if (e.start < dayStart && e.stop <= now) continue
      let channels: TodayChannel[] = channelsOf(e.channels).map((c) => ({ channelId: c.id, name: c.name, certainty: 'guide' }))
      let notInList: string[] = []
      if (channels.length === 0) {
        // The guide names it on a channel the household does not have: the rights table may know another.
        const holders = rightsHolders(this.catalog, e.competition?.key ?? null, e.season, this.rights)
        if (holders) {
          channels = holders.channels.filter((c) => !busyAt(c, e.start + BUSY_AFTER)).map((c) => ({ channelId: c.id, name: c.name, certainty: 'likely' }))
          notInList = holders.missing
        }
      }
      // Neither the guide nor the rights table knows a channel in the list: still shown, with no
      // channels, and the screens say "Kanal belli değil" (the household can pick one).
      const last = e.competition ? this.store.lastChosen[e.competition.key] : undefined
      const lastAt = channels.findIndex((c) => c.channelId === last)
      if (lastAt > 0) channels.unshift(...channels.splice(lastAt, 1))
      const pickedId = this.store.chosen[e.id]
      const picked = pickedId ? this.catalog.channel(pickedId) : undefined
      events.push({
        id: e.id,
        kind: e.kind,
        competition: e.competition,
        title: e.title,
        sides: e.sides,
        round: e.round,
        start: e.start,
        stop: e.stop,
        state: stateOf(e, now, dayEnd),
        night: localHour(e.start) < 6,
        liveMark: e.liveMark,
        channels,
        notInList,
        chosen: picked ? { channelId: picked.id, name: picked.name } : null,
        replay: this.replayOf(e.replays, now, channelsOf),
        score: null,
      })
    }

    const watched = (e: TodayEvent) => e.channels.some((c) => onAir.has(c.channelId)) || (!!e.chosen && onAir.has(e.chosen.channelId))
    events.sort((a, b) => {
      const s = STATE_ORDER.indexOf(a.state) - STATE_ORDER.indexOf(b.state)
      if (s) return s
      if (a.state === 'live') {
        const w = Number(watched(b)) - Number(watched(a))
        if (w) return w
      }
      return a.start - b.start || sportRank(a) - sportRank(b) || a.id.localeCompare(b.id)
    })

    const holes: TodayHole[] = []
    for (const h of this.guide?.holes ?? []) {
      for (const c of channelsOf([h.channel])) {
        if (!holes.some((x) => x.channelId === c.id && x.from === clock(h.from))) holes.push({ channelId: c.id, name: c.name, from: clock(h.from), to: clock(h.to) })
      }
    }

    return {
      day: localDate(dayStart),
      now,
      tomorrowDate: localDate(dayEnd),
      events,
      guide: {
        available: this.available,
        fetchedAt: this.guide?.fetchedAt ?? null,
        error: this.error,
        from: this.guide?.from ?? null,
        to: this.guide?.to ?? null,
        holes,
      },
      scores: null,
    }
  }

  private replayOf(replays: Airing[], now: number, channelsOf: (ids: string[]) => Channel[]): TodayEvent['replay'] {
    for (const r of replays) {
      if (r.stop <= now) continue
      const channel = channelsOf([r.channel])[0]
      if (channel) return { start: r.start, channelId: channel.id, name: channel.name }
    }
    return null
  }

  // --- the file -----------------------------------------------------------------------------

  private load(): Stored {
    let value: any
    try {
      value = JSON.parse(readFileSync(this.file, 'utf8'))
    } catch {
      return empty()
    }
    const out = empty()
    if (!value || typeof value !== 'object' || value.version !== 1) return out
    const record = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
    if (Array.isArray(value.events)) {
      // A hand-edited or damaged file: an event keeps only the channels and replays that are whole.
      const airing = (a: any): boolean => !!a && typeof a === 'object' && typeof a.channel === 'string' && Number.isFinite(a.start) && Number.isFinite(a.stop)
      out.events = value.events
        .filter((e: any) => e && typeof e === 'object' && typeof e.id === 'string' && Number.isFinite(e.start) && Number.isFinite(e.stop) && Array.isArray(e.channels) && Array.isArray(e.replays))
        .map((e: any) => ({ ...e, channels: e.channels.filter((c: unknown) => typeof c === 'string'), replays: e.replays.filter(airing) }))
    }
    // A sighting: a whole one, or a start alone from an older file (its channel and match not known).
    const text = (v: unknown): string | null => (typeof v === 'string' && v ? v : null)
    for (const [k, v] of Object.entries(record(value.seen))) {
      if (typeof v === 'number' && Number.isFinite(v)) out.seen[k] = { key: k, start: v, channel: '', competition: null, sport: null, season: null, round: null }
      else if (v && typeof v === 'object' && typeof (v as any).key === 'string' && Number.isFinite((v as any).start)) {
        const s = v as any
        out.seen[k] = { key: s.key, start: s.start, channel: typeof s.channel === 'string' ? s.channel : '', competition: text(s.competition), sport: text(s.sport) as Sighting['sport'], season: text(s.season), round: text(s.round) }
      }
    }
    for (const [k, v] of Object.entries(record(value.chosen))) if (typeof v === 'string') out.chosen[k] = v
    for (const [k, v] of Object.entries(record(value.lastChosen))) if (typeof v === 'string') out.lastChosen[k] = v
    return out
  }

  private save(): void {
    this.dirty = true
    if (this.timer) return
    this.timer = setTimeout(() => this.flush(), 300)
    this.timer.unref?.()
  }
}

/** A placeholder row: six hours or more, or titled with its channel's own name ("Kuzey TV Max" on Kuzey TV Max). */
function isPlaceholder(p: { start: number; stop: number; title: string }, names: string[]): boolean {
  if (p.stop - p.start >= PLACEHOLDER) return true
  const title = nameTokens(p.title)
  return !!title && names.some((name) => nameTokens(name) === title)
}

/**
 * Two readings of one match from two guides: the same pair or title on the same Istanbul day, on a
 * channel of both, under the same competition or sport where both name one (the id begins with it, or
 * with "x" when the guide names neither) and the same round where both have one.
 */
function sameMatch(a: GuideEvent, b: GuideEvent): boolean {
  const named = (e: GuideEvent) => e.id.slice(0, e.id.indexOf('.'))
  const [x, y] = [named(a), named(b)]
  return a.key === b.key && a.kind === b.kind && localDate(a.start) === localDate(b.start) &&
    a.channels.some((channel) => b.channels.includes(channel)) &&
    (x === y || x === 'x' || y === 'x') &&
    (!a.round || !b.round || a.round.toLocaleLowerCase('tr') === b.round.toLocaleLowerCase('tr'))
}

export function stateOf(e: { start: number; stop: number }, now: number, dayEnd: number): EventState {
  if (e.stop <= now) return 'done'
  if (e.start <= now) return 'live'
  if (e.start - now <= SOON) return 'soon'
  return e.start < dayEnd ? 'later' : 'tomorrow'
}

function sportRank(e: TodayEvent): number {
  const at = e.competition ? SPORT_ORDER.indexOf(e.competition.key) : -1
  if (at !== -1) return at
  return e.kind === 'tennis' ? SPORT_ORDER.length : SPORT_ORDER.length + 1
}

function clock(hour: number): string {
  return `${String(hour).padStart(2, '0')}:00`
}
