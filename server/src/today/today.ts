// Bugün: the day's sports events, read from the provider's own programme guide. The guide is fetched
// when a screen asks (at most every three hours, again after a catalogue sync, one fetch at a time),
// read into events (events.ts), and the events are kept in a file of their own so that a match that
// has scrolled out of the guide, and the channel the household picked for it, survive a restart.
// States (live, soon, later, tomorrow, done) are worked out from the clock at every request.
//
// A score service, when the household turned one on (sources.ts): asked when a screen asks, every
// half hour for the fixtures of today and tomorrow and every twenty seconds for a competition with a
// match in play. Its answers add the score to the guide's events, and a fixture the guide does not
// have becomes an event of its own with a likely channel. Nothing of it is written to the file.
import { mkdirSync, readFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { Catalog, Channel } from '../catalog/store.ts'
import { writeFileSafely } from '../state.ts'
import { type EventKind, competitionByKey, seasonOf } from './competitions.ts'
import { type Airing, type GuideEvent, type LiveMark, type Sides, type Sighting, coverageOf, covers, recognize } from './events.ts'
import { type Hole, findHoles, holeEnd, inHole } from './holes.ts'
import { RIGHTS_FILE, type RightsRow, loadRights, nameTokens, rightsHolders } from './rights.ts'
import { type EventScore, type OutsideEvent, type OutsideSource, type Pair, joinOutside, swapScore } from './sources.ts'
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
  /** From the score service, once the event started; null without one, and before the start. */
  score: EventScore | null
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
  /** The score service: null when none is on. `at` is its last answer, `error` why the last ask failed. */
  scores: { source: string; at: number | null; error: string | null } | null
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
  /** The score and fixture service (sources.ts); none when not given. */
  scores?: OutsideSource | null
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
/** The score service's fixtures of today and tomorrow are asked for again after this. */
export const FIXTURES_EVERY = 30 * MINUTE
/** While a match is in play, its competition is asked for again after this. */
export const LIVE_EVERY = 20_000
/** After a failed ask, the next one for the fixtures. */
export const SCORES_RETRY = 2 * MINUTE
/** A score in play read longer ago than this is not shown: it may no longer be the score. */
export const SCORE_STALE = 3 * MINUTE
/** The service is said to be down when its last ask failed and its last answer is older than this. */
export const SCORES_QUIET = MINUTE
/** A request waits at most this long for the service: the first fixtures, and a score in play. */
const FIRST_WAIT = 2500
const LIVE_WAIT = 1200
/** A match that should have started this long ago and is not said to be over may still be in play. */
const MAY_PLAY = 5 * HOUR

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
  private source: OutsideSource | null
  /** The competitions whose fixtures are listed although the guide lacks them: the ones of the rights table. */
  private readonly follow: Set<string>
  private outside: OutsideEvent[] = []
  /** Outside event ref -> when it was last read. */
  private readAt = new Map<string, number>()
  /** The service's last answer, and its last answer to the whole day (for which Bugün day). */
  private scoresAt: number | null = null
  private fixturesAt: number | null = null
  private fixturesDay = 0
  private scoresTried = 0
  private scoresError: string | null = null
  /** The competitions the last answer left out, as logged. */
  private scoresLost = ''
  private scoring: Promise<void> | null = null

  constructor(options: TodayOptions) {
    this.file = options.file
    this.catalog = options.catalog
    this.fetchGuide = options.fetchGuide
    this.now = options.now ?? Date.now
    this.log = options.log ?? (() => {})
    // A broken rights file is said in the log and costs only the likely channels.
    this.rights = options.rights ?? loadRights(options.rightsFile ?? RIGHTS_FILE, (message) => this.log(message))
    this.store = this.load()
    this.source = options.scores ?? null
    this.follow = new Set(this.rights.map((r) => r.competition))
  }

  /** The day as the screens show it. Fetches the guide first when none is in hand yet; otherwise refreshes it behind. */
  async view(onAir: string[] = []): Promise<TodayView> {
    if (this.due(this.now())) void this.refresh()
    // Before the first answer there is nothing to show: every screen asking waits for it.
    if (this.fetching && !this.attempt && !this.guide) await this.fetching
    const ask = this.scoresDue(this.now())
    if (ask) {
      const first = this.fixturesAt === null
      const run = this.readScores(ask)
      // The service is somebody else's and may be slow: the first fixtures and a score in play are
      // worth a moment (whichever ask brings it), anything else lands behind this answer and shows
      // with the next one.
      if (first || ask === 'live' || this.playing(this.now()).length) await Promise.race([run, pause(first ? FIRST_WAIT : LIVE_WAIT, run)])
    }
    return this.build(this.now(), new Set(onAir))
  }

  /** Remembers the channel the household picked for an event (null forgets it). */
  choose(id: string, channelId: string | null): ChooseResult {
    const event = this.store.events.find((e) => e.id === id)
    // A fixture only the score service knows has an id of its own; when the guide lists the match
    // later, the pick is read under it (see `build`).
    const fixture = event ? undefined : this.outside.find((o) => this.outsideId(o) === id)
    if (!event && !fixture) return { ok: false, reason: 'no-event' }
    if (channelId === null) {
      delete this.store.chosen[id]
      this.save()
      return { ok: true, chosen: null }
    }
    const channel = this.catalog.channel(channelId)
    if (!channel) return { ok: false, reason: 'no-channel' }
    this.store.chosen[id] = channel.id
    const competition = event ? (event.competition?.key ?? this.pairOf(event)?.outside.competition) : fixture!.competition
    if (competition) this.store.lastChosen[competition] = channel.id
    this.save()
    return { ok: true, chosen: { channelId: channel.id, name: channel.name } }
  }

  /** Turns the score service on, changes it, or (null) turns it off; what the old one said is dropped. */
  useScores(source: OutsideSource | null): void {
    this.source = source
    this.outside = []
    this.readAt.clear()
    this.scoresAt = null
    this.fixturesAt = null
    this.scoresTried = 0
    this.scoresError = null
    this.scoring = null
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
    while (this.fetching || this.scoring) await (this.fetching ?? this.scoring)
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
    // A pick for a fixture of the score service stays while the service still lists the fixture (and
    // until it has answered once after a restart).
    if (this.source) {
      const prefix = `${this.source.name}-`
      if (this.fixturesAt === null) for (const id of Object.keys(this.store.chosen)) if (id.startsWith(prefix)) ids.add(id)
      for (const o of this.outside) ids.add(this.outsideId(o))
    }
    for (const key of Object.keys(this.store.seen)) if (this.store.seen[key].start < before) delete this.store.seen[key]
    for (const id of Object.keys(this.store.chosen)) if (!ids.has(id)) delete this.store.chosen[id]
  }

  // --- the score service --------------------------------------------------------------------

  private outsideId(o: OutsideEvent): string {
    return `${this.source?.name ?? 'x'}-${o.ref}`
  }

  /** The guide's events the day can show, paired with the service's. */
  private joined(): { pairs: Map<GuideEvent, Pair<GuideEvent>>; alone: OutsideEvent[] } {
    const season = (o: OutsideEvent) => seasonOf(competitionByKey(o.competition) ?? null, localDate(o.start))
    const { pairs, alone } = joinOutside(this.store.events, this.outside, season)
    return { pairs: new Map(pairs.map((p) => [p.guide, p])), alone }
  }

  private pairOf(event: GuideEvent): Pair<GuideEvent> | undefined {
    return this.outside.length ? this.joined().pairs.get(event) : undefined
  }

  /** The competitions with a match in play, or one that should have started and is not said to be over. */
  private playing(now: number): string[] {
    const out = new Set<string>()
    for (const o of this.outside) {
      if (o.status === 'in' || (o.status === 'pre' && o.start - 2 * MINUTE <= now && now <= o.start + MAY_PLAY)) out.add(o.competition)
    }
    return [...out]
  }

  /** What to ask the service for now: the whole day, the competitions in play, or nothing. */
  private scoresDue(now: number): 'day' | 'live' | null {
    if (!this.source || this.scoring) return null
    const since = now - this.scoresTried
    const day = this.fixturesAt === null || now - this.fixturesAt >= FIXTURES_EVERY || bugunStart(now) !== this.fixturesDay
    if (day && since >= (this.scoresError ? SCORES_RETRY : 0)) return 'day'
    if (since >= LIVE_EVERY && this.playing(now).length) return 'live'
    return null
  }

  /**
   * Asks the service: for the day, every competition it knows that the household follows or the
   * guide names in these days, from six hours before the Bugün day (a match still on at 06:00) to the
   * end of tomorrow; for 'live', only the competitions in play, around now. A failed ask keeps what
   * is in hand; a score in play that grows old is then left out (see `build`).
   */
  private readScores(ask: 'day' | 'live'): Promise<void> {
    if (this.scoring) return this.scoring
    const source = this.source!
    const still = () => this.source === source
    const at = this.now()
    this.scoresTried = at
    const day = bugunStart(at)
    const from = ask === 'day' ? day - 6 * HOUR : at - MAY_PLAY
    const to = ask === 'day' ? day + 2 * DAY : at + 10 * MINUTE
    const named = new Set(this.store.events.filter((e) => e.competition && e.stop >= from && e.start <= to).map((e) => e.competition!.key))
    const only = ask === 'day' ? source.competitions.filter((key) => this.follow.has(key) || named.has(key)) : this.playing(at)
    const run = (async () => {
      try {
        const { events, failed } = only.length ? await source.events(from, to, only) : { events: [], failed: [] }
        if (!still()) return
        // A competition the service could not answer for keeps what was read before (its scores grow
        // old on their own); the others are replaced by this answer.
        const answered = (o: OutsideEvent) => only.includes(o.competition) && !failed.includes(o.competition) && (ask === 'day' || (o.start >= from && o.start <= to))
        const kept = this.outside.filter((o) => (ask === 'day' ? failed.includes(o.competition) : !answered(o)))
        const read = new Map<string, number>()
        for (const o of kept) read.set(o.ref, this.readAt.get(o.ref) ?? 0)
        for (const o of events) read.set(o.ref, at)
        this.readAt = read
        this.outside = [...kept, ...events]
        const lost = failed.join(', ')
        if (lost !== this.scoresLost) this.log(lost ? `scores: no answer for ${lost}` : 'scores: every competition answers again')
        this.scoresLost = lost
        this.scoresAt = at
        if (ask === 'day') {
          this.fixturesAt = at
          this.fixturesDay = day
        }
        if (this.scoresError) this.log('scores: answering again')
        this.scoresError = null
      } catch (e) {
        if (!still()) return
        const reason = (e instanceof Error ? e.message : String(e)) || 'The score service could not be asked'
        if (reason !== this.scoresError) this.log(`scores: ${reason}`)
        this.scoresError = reason
      }
    })().finally(() => {
      if (this.scoring === run) this.scoring = null
    })
    this.scoring = run
    return run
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

    // The rights table's channels for a competition, the ones whose own guide is busy then left out.
    const likely = (competition: string | null, season: string, start: number): { channels: TodayChannel[]; notInList: string[] } => {
      const holders = rightsHolders(this.catalog, competition, season, this.rights)
      if (!holders) return { channels: [], notInList: [] }
      return { channels: holders.channels.filter((c) => !busyAt(c, start + BUSY_AFTER)).map((c) => ({ channelId: c.id, name: c.name, certainty: 'likely' })), notInList: holders.missing }
    }
    // The channel picked last for the competition goes first.
    const lastFirst = (channels: TodayChannel[], competition: string | null | undefined) => {
      const lastAt = competition ? channels.findIndex((c) => c.channelId === this.store.lastChosen[competition]) : -1
      if (lastAt > 0) channels.unshift(...channels.splice(lastAt, 1))
    }
    const chosenOf = (...ids: string[]) => {
      for (const id of ids) {
        const picked = this.store.chosen[id] ? this.catalog.channel(this.store.chosen[id]) : undefined
        if (picked) return { channelId: picked.id, name: picked.name }
      }
      return null
    }
    // What the score service says of an event, when it was read recently enough to be said as now.
    const said = (o: OutsideEvent | undefined): { status: OutsideEvent['status'] | null; score: EventScore | null } => {
      if (!o) return { status: null, score: null }
      if (o.status === 'post') return { status: 'post', score: o.score }
      const fresh = now - (this.readAt.get(o.ref) ?? 0) <= SCORE_STALE
      if (o.status === 'in') return fresh ? { status: 'in', score: o.score } : { status: null, score: null }
      return { status: fresh ? 'pre' : null, score: null }
    }
    const { pairs, alone } = this.outside.length ? this.joined() : { pairs: new Map<GuideEvent, Pair<GuideEvent>>(), alone: [] }

    const events: TodayEvent[] = []
    for (const e of this.store.events) {
      if (e.start >= dayEnd + DAY) continue
      const pair = pairs.get(e)
      const outside = said(pair?.outside)
      // In play or over as the service says it (extra time runs past the guide's slot, and a match is
      // over before its slot is); otherwise by the guide's times.
      let state = stateOf(e, now, dayEnd)
      if (outside.status === 'in') state = 'live'
      else if (outside.status === 'post' && now >= e.start) state = 'done'
      // Another day's event that is over.
      if (e.start < dayStart && (state === 'done' || (e.stop <= now && outside.status !== 'in'))) continue
      const competition = e.competition ?? named(pair?.outside.competition)
      let channels: TodayChannel[] = channelsOf(e.channels).map((c) => ({ channelId: c.id, name: c.name, certainty: 'guide' }))
      let notInList: string[] = []
      // The guide names it on a channel the household does not have: the rights table may know another.
      if (channels.length === 0) ({ channels, notInList } = likely(competition?.key ?? null, e.season, e.start))
      // Neither the guide nor the rights table knows a channel in the list: still shown, with no
      // channels, and the screens say "Kanal belli değil" (the household can pick one).
      lastFirst(channels, competition?.key)
      events.push({
        id: e.id,
        kind: e.kind,
        competition,
        title: e.title,
        sides: e.sides,
        round: e.round,
        start: e.start,
        stop: e.stop,
        state,
        night: localHour(e.start) < 6,
        liveMark: e.liveMark,
        channels,
        notInList,
        // A pick made while only the score service knew the match is still the pick.
        chosen: pair ? chosenOf(e.id, this.outsideId(pair.outside)) : chosenOf(e.id),
        replay: this.replayOf(e.replays, now, channelsOf),
        score: pair?.swapped ? swapScore(outside.score) : outside.score,
      })
    }
    // A fixture of a followed competition that the guide does not have (its channel has no guide, or
    // the guide has a hole then): an event of its own, on a channel the rights table thinks likely.
    // One that may be a guide event it could not be paired with is not among them (`joinOutside`).
    for (const o of alone) {
      if (!this.follow.has(o.competition) || o.start >= dayEnd + DAY) continue
      const outside = said(o)
      const state: EventState = outside.status === 'in' ? 'live' : outside.status === 'post' ? 'done' : stateOf(o, now, dayEnd)
      if (o.start < dayStart && (state === 'done' || o.stop <= now)) continue
      const entry = competitionByKey(o.competition) ?? null
      const { channels, notInList } = likely(o.competition, seasonOf(entry, localDate(o.start)), o.start)
      lastFirst(channels, o.competition)
      events.push({
        id: this.outsideId(o),
        kind: o.kind,
        competition: named(o.competition),
        title: o.title,
        sides: o.sides,
        round: null,
        start: o.start,
        stop: o.stop,
        state,
        night: localHour(o.start) < 6,
        liveMark: 'none',
        channels,
        notInList,
        chosen: chosenOf(this.outsideId(o)),
        replay: null,
        score: outside.score,
      })
    }

    // On air in the house: on the guide's channel or the household's pick, never on a guess.
    const watched = (e: TodayEvent) => e.channels.some((c) => c.certainty === 'guide' && onAir.has(c.channelId)) || (!!e.chosen && onAir.has(e.chosen.channelId))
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
      // One ask gone wrong is not said: only a service that has not answered for a while.
      scores: this.source ? { source: this.source.name, at: this.scoresAt, error: this.scoresError && (this.scoresAt === null || now - this.scoresAt > SCORES_QUIET) ? this.scoresError : null } : null,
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
/** A competition key as the screens get it. */
function named(key: string | undefined): { key: string; name: string } | null {
  const entry = key ? competitionByKey(key) : undefined
  return entry ? { key: entry.key, name: entry.name } : null
}

/** Resolves after `ms`, or as soon as `run` is settled (so no timer outlives it). */
function pause(ms: number, run: Promise<void>): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms)
    void run.finally(() => clearTimeout(timer))
  })
}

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
