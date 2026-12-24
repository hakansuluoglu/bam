// Everything that touches the provider's streams goes through here, so that the
// single allowed connection is used by exactly one thing at a time.
import { type ChildProcess, spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { writeFileSafely } from '../state.ts'
import { Superseded, UpstreamGate } from './gate.ts'
import { LiveError, type LiveOptions, LiveSession, type LiveStats } from './live.ts'
import { probeStream } from './probe.ts'
import { VodError, VodFile, type VodOptions, parseRange } from './vod.ts'

/**
 * The packager's command line. A progressive picture is passed through untouched. An interlaced one
 * (1080i from broadcast feeds) would show combed in every browser, because browsers do not
 * deinterlace: it is redrawn as full pictures and encoded again (see HLS_INTERLACED for the sizes chosen).
 */
export function hlsArgs(o: { input: string; dir: string; hevc: boolean; interlaced: boolean }): string[] {
  const video = o.interlaced
    ? HLS_INTERLACED
    : ['-c:v', 'copy', ...(o.hevc ? ['-tag:v', 'hvc1'] : [])]
  return [
    '-hide_banner', '-loglevel', 'warning', '-fflags', '+genpts+discardcorrupt',
    '-f', 'mpegts', '-i', o.input,
    '-map', '0:v:0', '-map', '0:a:0?', ...video,
    '-c:a', 'aac', '-b:a', '160k', '-ac', '2',
    '-f', 'hls', '-hls_time', '2', '-hls_list_size', '10', '-hls_segment_type', 'fmp4',
    '-hls_flags', 'delete_segments+independent_segments+omit_endlist+temp_file',
    '-hls_fmp4_init_filename', 'init.mp4', '-hls_segment_filename', join(o.dir, 'seg%05d.m4s'),
    join(o.dir, 'index.m3u8'),
  ]
}

/**
 * Video options for an interlaced source: full pictures at the frame rate, a key frame every segment.
 * On a Raspberry Pi 5 (four cores, no hardware encoder), timed on a 1080i50 feed at 15 Mbit/s:
 * this chain runs at about 1.5 times real time; one picture per field (50 a second) at 720p only
 * reaches 1.0, and full size does not keep up at all. Hence 720p at the frame rate.
 */
const HLS_INTERLACED = [
  '-filter_threads', '4',
  '-vf', 'yadif=mode=send_frame:deint=interlaced,scale=1280:720:flags=bilinear',
  '-c:v', 'libx264', '-preset', 'superfast', '-crf', '21', '-maxrate', '6M', '-bufsize', '12M',
  '-profile:v', 'high', '-pix_fmt', 'yuv420p', '-force_key_frames', 'expr:gte(t,n_forced*2)', '-sc_threshold', '0',
]

export interface RelayDeps {
  /** Provider link of a live entry. */
  liveUrl: (entryId: number) => string | undefined
  /** Provider link of a film or an episode. */
  vodUrl: (kind: 'movie' | 'episode', id: string, ext: string) => string | undefined
  userAgent: string
  maxConnections?: number
  live?: LiveOptions
  /** Where this server can reach itself, for the HLS packager. */
  selfBase: () => string
  ffmpeg?: string
  hlsDir?: string
  /** What is already known about an entry's picture: true interlaced, false progressive, undefined never looked at. */
  interlaced?: (entryId: number) => boolean | undefined
  /** Looks at a stream of this server and says whether its picture is interlaced (null: could not tell). Default: ffprobe. */
  fieldProbe?: (url: string) => Promise<boolean | null>
  /** Where the copy of the film being watched is kept. */
  vodDir?: string
  vod?: Partial<VodOptions>
  log?: (message: string) => void
  /** Called when one stream loses the provider connection to another (`live:<entry>` or `vod:<kind>:<id>` keys). */
  onTaken?: (lost: string, by: string) => void
  /** Where the tokens of streams that ended are kept, so that a restart does not make them new again. */
  tokensFile?: string
}

/**
 * Who is asking for a stream. `token` names one deliberate "play" on one screen: the screen
 * makes a new one each time a person (or a play command) starts something, and repeats it on
 * its own automatic retries. `force` is for the play command itself.
 */
export interface Who {
  token?: string
  force?: boolean
  /** One of this server's own readers of a stream (the HLS packager, a probe; see Relay.readerUrl): nobody watching. */
  reader?: boolean
}

/** The connection is in use by another screen and this request may not take it. */
export class TakenError extends LiveError {
  /** Key of the stream that has the connection. */
  readonly by: string
  constructor(by: string) {
    super('Another screen is using the connection', 409)
    this.by = by
  }
}

interface Hls {
  entryId: number
  dir: string
  child: ChildProcess
  lastHit: number
  timer: NodeJS.Timeout
}

const BAD_FOR_MS = 3 * 60_000
/** A film somebody watched this recently still counts as playing, though its connection may be idle. */
const FILM_IN_USE_MS = 3 * 60_000
/**
 * "Forbidden", "too many", "locked": what a panel may answer while it still counts a connection that
 * just closed, and also for a version the account does not include. Such a version rests only briefly:
 * long enough that the next plays try the other versions first, short enough that one refused only
 * for the moment is soon back at the top.
 */
const LIMIT_STATUS = new Set([403, 429, 423])
const LIMIT_REST_MS = 25_000
/** A packager nobody fetched from this long has no player behind it (a player asks every 2 s). */
const HLS_IDLE_MS = 6_000
/**
 * How long the token of a stream that ended is remembered after it was last used, and how many are. A
 * television left on another input for an evening comes back with the token it had; a day covers that.
 */
const ENDED_KEEP_MS = 24 * 3600_000
const ENDED_MAX = 2000

/** A token whose stream ended. `taken`: another stream took it over; otherwise it ended by itself ("retired"). */
interface Ended {
  key: string
  at: number
  taken: boolean
}

export class Relay {
  readonly gate: UpstreamGate
  private readonly deps: RelayDeps
  /** Entries whose picture this run has looked at: interlaced or not. */
  private readonly fields = new Map<number, boolean>()
  private sessions = new Map<number, LiveSession>()
  private opening = new Map<number, Promise<LiveSession>>()
  /** Entries that just failed, with the time they may be tried again. */
  private bad = new Map<number, { until: number; reason: string }>()
  private hls = new Map<number, Hls>()
  private vodFile: VodFile | null = null
  private vodTimer: NodeJS.Timeout | null = null
  /** The film lost the connection to something newer; only a deliberate request gets it back. */
  private vodBlocked = false
  /** Film switches run one after another, so that each sees what the one before it did. */
  private vodSwitch: Promise<unknown> = Promise.resolve()
  private vodCopies = 0
  private stopped = false
  /** Tokens watching each stream, tokens whose stream ended (oldest first), and when each stream was taken. */
  private watching = new Map<string, Set<string>>()
  private ended = new Map<string, Ended>()
  private lost = new Map<string, { at: number; by: string }>()
  private saveTimer: NodeJS.Timeout | null = null
  private saveFailing = false
  private readonly log: (message: string) => void
  /** Called when one stream loses the provider connection to another. */
  onTaken?: (lost: string, by: string) => void
  /** Called when a channel has started arriving. */
  onLive?: (entryId: number, session: LiveSession) => void
  /** What a stream key is, for the `by` of a film's refusal (docs/api.md); the bare key when not set. */
  describeKey?: (key: string) => unknown
  /** Marks the addresses this server reads its own streams from, so that they never count as somebody watching. */
  private readonly readerKey = randomBytes(8).toString('hex')
  /** HLS starts of an entry whose packager is not registered yet (the stream opening, the look at its picture): their tokens. */
  private hlsStarting = new Map<number, Array<string | undefined>>()
  /** The versions of a channel a screen handed over to another just now, and until when (see handOver). */
  private handed: { ids: number[]; until: number } | null = null

  constructor(deps: RelayDeps) {
    this.deps = deps
    this.onTaken = deps.onTaken
    this.gate = new UpstreamGate(deps.maxConnections ?? 1)
    this.log = deps.log ?? (() => {})
    // Copies of films left behind by a crash or a power cut are of no use to anybody.
    if (deps.vodDir) {
      try {
        for (const name of readdirSync(deps.vodDir)) if (name.endsWith('.part')) rmSync(join(deps.vodDir, name), { force: true })
      } catch {
        // no such folder yet
      }
    }
    this.loadTokens()
  }

  /** Entries to pass over for now because they failed moments ago. */
  avoid(): Set<number> {
    const now = Date.now()
    for (const [id, b] of this.bad) if (b.until < now) this.bad.delete(id)
    return new Set(this.bad.keys())
  }

  /** Puts a version that failed on the rest list. A longer rest it already has is kept. */
  private rest(entryId: number, error: unknown): void {
    const limit = error instanceof LiveError && LIMIT_STATUS.has(error.status ?? 0)
    const until = Date.now() + (limit ? LIMIT_REST_MS : BAD_FOR_MS)
    if ((this.bad.get(entryId)?.until ?? 0) >= until) return
    this.bad.set(entryId, { until, reason: error instanceof Error ? error.message : String(error) })
  }

  // --- who may take the connection ------------------------------------------------
  //
  // The newest deliberate request wins. What must never win is a screen's automatic retry:
  // a player whose stream was taken over by another screen retries on its own (a watchdog,
  // an HLS playlist poll, a byte-range request), and if that retry could take the connection
  // back the two screens would throw each other out for ever. Nor may the retry of a stream
  // that ended by itself (the provider stopped sending, or the screen left and the connection
  // was closed after it): somebody may have started something else meanwhile.

  /**
   * Throws TakenError when a request for `key` would push out another stream and has no right to.
   * A request that names no token never has that right, nor one whose stream ended: it may join what
   * is running or use a free connection. (Players' own retries often carry nothing, and so does a
   * stream address opened by a page of some other website.)
   */
  private admit(key: string, who: Who): void {
    if (who.force) {
      this.lost.delete(key)
    } else {
      const others = this.heldBesides(key)
      if (others.length >= this.gate.maxConnections) {
        const refused = who.token ? this.endedOf(who.token, true) !== undefined : true
        if (refused) throw new TakenError(others[0])
      }
    }
    this.note(key, who)
  }

  /** The streams other than `key` that hold the connection (or will want it back any moment). */
  private heldBesides(key: string): string[] {
    return this.occupants().filter((k) => k !== key)
  }

  /** What is known about a token whose stream ended, if it still counts. `used`: it is in use, so it is kept longer. */
  private endedOf(token: string, used = false): Ended | undefined {
    const e = this.ended.get(token)
    if (!e) return undefined
    if (Date.now() - e.at >= ENDED_KEEP_MS) {
      this.ended.delete(token)
      return undefined
    }
    if (used) {
      // Kept for as long as its screen still uses it (newest last, so the limit drops what nobody used for longest).
      e.at = Date.now()
      this.ended.delete(token)
      this.ended.set(token, e)
    }
    return e
  }

  /**
   * What has the connection, or will want it back any moment: a film that is being watched holds no
   * slot while the part its players need is on disk, and must not count as a free connection then.
   * (One the provider would not give is not being watched.)
   */
  private occupants(): string[] {
    const keys = this.gate.claimed()
    const f = this.vodFile
    const watched = f && (f.busy || (!f.failed && Date.now() - f.lastUsed < FILM_IN_USE_MS))
    if (f && watched && !this.vodBlocked && !keys.includes(f.key)) keys.push(f.key)
    return keys
  }

  /** What a refused request for `key` is told holds the connection: what holds it now, else what took `key` last. */
  private holderFor(key: string): string {
    return this.occupants().find((k) => k !== key) ?? this.lost.get(key)?.by ?? ''
  }

  private note(key: string, who: Who): void {
    if (!who.token) return
    let changed = this.ended.delete(who.token)
    let set = this.watching.get(key)
    if (!set) this.watching.set(key, (set = new Set()))
    if (!set.has(who.token)) {
      set.add(who.token)
      changed = true
    }
    // Every playlist poll and byte range comes through here: only a change is written.
    if (changed) this.saveTokens()
  }

  /** Records that the stream `key` of `token` ended, taken over by another stream or by itself. */
  private end(token: string, key: string, taken: boolean): void {
    this.ended.delete(token)
    this.ended.set(token, { key, at: Date.now(), taken })
    const now = Date.now()
    for (const [t, e] of this.ended) {
      if (this.ended.size <= ENDED_MAX && now - e.at < ENDED_KEEP_MS) break
      this.ended.delete(t)
    }
  }

  private markTaken(key: string, by: string): void {
    // A screen that moved itself on with the same token (docs/api.md, rule 2) has not lost anything.
    const moved = this.watching.get(by)
    for (const token of this.watching.get(key) ?? []) if (!moved?.has(token)) this.end(token, key, true)
    this.watching.delete(key)
    this.saveTokens()
    this.lost.set(key, { at: Date.now(), by })
    if (this.lost.size > 500) this.lost.delete(this.lost.keys().next().value as string)
    this.log(`${key} lost the connection to ${by}`)
    this.onTaken?.(key, by)
  }

  /** The stream `key` ended without anybody taking it over: its tokens may no longer push anything out. */
  private retire(key: string): void {
    const tokens = this.watching.get(key)
    this.watching.delete(key)
    if (!tokens) return
    for (const token of tokens) {
      // A screen that moved on to another stream with the same token is still watching that one.
      if (![...this.watching.values()].some((set) => set.has(token))) this.end(token, key, false)
    }
    this.saveTokens()
  }

  /**
   * Whether the screen that plays with `token` has lost its stream to another one, and to which. A
   * token whose stream ended by itself counts as taken only while another stream holds the connection:
   * with the connection free its retry is welcome, and so it is when the same channel runs on another
   * version (its retry through the channel's address joins that one, see openFirst).
   */
  taken(token: string): { taken: boolean; holding: string[] } {
    const holding = this.occupants()
    const e = this.endedOf(token, true)
    const taken = !!e && (e.taken || this.heldBesides(e.key).filter((k) => !this.sameItem(k, e.key)).length >= this.gate.maxConnections)
    return { taken, holding }
  }

  /** Whether two stream keys are one thing to watch: the same key, or two versions of one channel. */
  private sameItem(a: string, b: string): boolean {
    if (a === b) return true
    const channel = (key: string) => {
      const d = key.startsWith('live:') ? (this.describeKey?.(key) as { id?: unknown } | null | undefined) : null
      return d && d.id !== undefined ? `channel:${String(d.id)}` : key
    }
    return channel(a) === channel(b)
  }

  // The tokens file: one line of JSON, `{ "tokens": [[token, key, at, taken (1 or 0)], ...] }`, oldest
  // first. A token still watching is written as one that ended by itself: after a power cut it will have.

  private loadTokens(): void {
    const file = this.deps.tokensFile
    if (!file) return
    try {
      const saved = JSON.parse(readFileSync(file, 'utf8')) as { tokens?: unknown }
      const now = Date.now()
      for (const row of Array.isArray(saved?.tokens) ? saved.tokens : []) {
        if (!Array.isArray(row)) continue
        const [token, key, at, taken] = row as unknown[]
        if (typeof token !== 'string' || !token || token.length > 64 || typeof key !== 'string' || typeof at !== 'number' || !(now - at < ENDED_KEEP_MS)) continue
        this.ended.delete(token)
        this.ended.set(token, { key, at, taken: taken === 1 })
      }
      while (this.ended.size > ENDED_MAX) this.ended.delete(this.ended.keys().next().value as string)
    } catch {
      // none yet, or damaged: what it held only ever mattered for a day
    }
  }

  /** Writes the tokens file soon; several changes in a row become one write. */
  private saveTokens(): void {
    if (!this.deps.tokensFile || this.saveTimer) return
    this.saveTimer = setTimeout(() => this.flushTokens(), 1000)
    this.saveTimer.unref?.()
  }

  private flushTokens(): void {
    if (this.saveTimer) clearTimeout(this.saveTimer)
    this.saveTimer = null
    const file = this.deps.tokensFile
    if (!file) return
    const now = Date.now()
    const rows: Array<[string, string, number, number]> = []
    for (const [token, e] of this.ended) if (now - e.at < ENDED_KEEP_MS) rows.push([token, e.key, e.at, e.taken ? 1 : 0])
    for (const [key, set] of this.watching) for (const token of set) rows.push([token, key, now, 0])
    try {
      mkdirSync(dirname(file), { recursive: true })
      writeFileSafely(file, JSON.stringify({ tokens: rows }))
      this.saveFailing = false
    } catch (e) {
      // A full or read-only disk costs only this protection across a restart, not the stream.
      if (!this.saveFailing) this.log(`could not save the play tokens: ${e instanceof Error ? e.message : e}`)
      this.saveFailing = true
    }
  }

  // --- live -------------------------------------------------------------------

  /** The running session of an entry, started if needed. Other streams are closed first. */
  open(entryId: number, who: Who = {}): Promise<LiveSession> {
    const key = `live:${entryId}`
    const existing = this.sessions.get(entryId)
    if (existing?.active) {
      this.note(key, who)
      return Promise.resolve(existing)
    }
    // Two requests for the same channel at the same moment must end up on one connection.
    let opening = this.opening.get(entryId)
    if (!opening) {
      try {
        this.admit(key, who)
      } catch (e) {
        return Promise.reject(e)
      }
      opening = this.start(entryId).finally(() => this.opening.delete(entryId))
      this.opening.set(entryId, opening)
    } else {
      this.note(key, who)
    }
    return opening
  }

  private async start(entryId: number): Promise<LiveSession> {
    const url = this.deps.liveUrl(entryId)
    if (!url) throw new LiveError('This channel is not in the catalog', 404)
    const session = new LiveSession(String(entryId), () => url, { userAgent: this.deps.userAgent, ...this.deps.live })
    this.sessions.set(entryId, session)
    const key = `live:${entryId}`
    let release: (() => void) | null = null
    let finished = false
    const done = (reason: string) => {
      if (finished) return
      finished = true
      // Only this session's own slot and records: a newer session of the same channel may already be running.
      release?.()
      release = null
      if (this.sessions.get(entryId) === session) {
        this.sessions.delete(entryId)
        this.stopHls(entryId)
        // Whoever was still watching lost it to nobody (a takeover has emptied this list already).
        this.retire(key)
      }
      this.log(`live ${entryId} ended: ${reason}`)
    }
    session.once('closed', (reason: string) => done(reason))
    session.once('failed', (error: LiveError) => {
      this.rest(entryId, error)
      done(error.message)
    })
    // A film that holds no slot (paused, or the part its players need is on disk) would ask for more
    // bytes later. It gives way now, before the wait for the slot, so it cannot open the provider meanwhile.
    if (this.vodFile && !this.vodBlocked) {
      this.vodBlocked = true
      this.markTaken(this.vodFile.key, key)
    }
    const slot = await this.gate.acquire({
      key,
      // Someone stepping quickly through channels: only the last one asked for is worth opening.
      supersedable: true,
      preempt: (reason, by) => {
        // A session that had already ended, or one of the same channel, was not taken over by anybody.
        // One that has its slot but has not started yet ('idle') was: its screens must be told too.
        if (session.state !== 'closed' && session.state !== 'failed' && by !== key) {
          // Whoever was waiting for this channel learns that another screen took the connection,
          // not that the channel is broken (which would rest this version and try the next).
          session.error = new TakenError(by)
          this.markTaken(key, by)
        }
        return session.close(reason)
      },
    }).catch((e) => {
      if (!(e instanceof Superseded)) throw e
      session.error = new TakenError(e.by)
      // Overtaken while waiting is losing like any other: before close() forgets who was watching.
      this.markTaken(key, e.by)
      void session.close(`never opened: ${e.by} was asked for right after`)
      throw session.error
    })
    if (finished || session.state === 'closed' || session.state === 'failed') {
      slot()
      throw session.error ?? new TakenError(this.holderFor(key))
    }
    release = slot
    void session.ready().then(() => this.onLive?.(entryId, session), () => {})
    session.start()
    this.log(`live ${entryId} opening`)
    return session
  }

  /**
   * Opens the first of `entryIds` that works. Entries that failed moments ago go last.
   * This is what makes "play this channel" succeed when one version is dead.
   */
  async openFirst(entryIds: number[], who: Who = {}): Promise<{ session: LiveSession; entryId: number; tried: Array<{ entryId: number; error: string }> }> {
    const avoid = this.avoid()
    let order = [...entryIds.filter((id) => !avoid.has(id)), ...entryIds.filter((id) => avoid.has(id))]
    // An automatic request never moves a channel to another version while somebody else watches it:
    // that would push them out. The retry of a stream that ended by itself joins a version of the
    // channel that runs now, and so does the retry of a token watching a version another screen watches
    // too (another token on it, which may be reconnecting just now, or a player attached). A request
    // that cannot join (one version's own address) is refused instead while somebody watches.
    const token = who.force ? undefined : who.token
    if (token) {
      const e = this.endedOf(token)
      const running = (id: number) => this.opening.has(id) || !!this.sessions.get(id)?.active
      const shared = (id: number) => {
        const s = this.sessions.get(id)
        const tokens = this.watching.get(`live:${id}`)
        return !!s?.active && !!tokens?.has(token) && (tokens.size > 1 || s.stats().viewers > 0)
      }
      const first = e && !e.taken ? running : entryIds.some(shared) ? shared : null
      if (first) order = [...order.filter(first), ...order.filter((id) => !first(id))]
      if (!e && !entryIds.some(running)) this.refuseMove(entryIds, token)
    }
    const tried: Array<{ entryId: number; error: string }> = []
    for (const entryId of order) {
      try {
        const session = await this.open(entryId, who)
        await session.ready()
        return { session, entryId, tried }
      } catch (e) {
        // Not a fault of this version: the connection belongs to another screen right now.
        if (e instanceof TakenError) throw e
        const message = e instanceof Error ? e.message : String(e)
        tried.push({ entryId, error: message })
        this.rest(entryId, e)
      }
    }
    throw new LiveError(tried.length ? tried[tried.length - 1].error : 'This channel has no versions', 502)
  }

  /**
   * Throws TakenError when `token` watches a version of the same channel as `entryIds` that runs now and
   * that somebody else watches too: a request for another version of it (one version's own address,
   * after this screen could not play the one it got) would move the channel and push them out. That is
   * for a deliberate start (a new token) to do. Somebody else is a viewer attached now with another
   * token or none, or a phone fetching from the packager or waiting for it to start; a token that once
   * watched is nobody, nor are this server's own readers. A version handed over just now (handOver) is
   * not held: the screen on it asked for the other screen to have the channel.
   */
  private refuseMove(entryIds: number[], token: string): void {
    const handed = this.handed && Date.now() < this.handed.until ? this.handed.ids : []
    for (const [id, session] of this.sessions) {
      if (!session.active || !this.watching.get(`live:${id}`)?.has(token)) continue
      if (!entryIds.some((x) => this.sameItem(`live:${x}`, `live:${id}`))) continue
      if (handed.indexOf(id) >= 0) continue
      const packager = this.hls.get(id)
      const phone = (!!packager && Date.now() - packager.lastHit < HLS_IDLE_MS) || !!this.hlsStarting.get(id)?.some((t) => t !== token)
      if (phone || session.viewersBesides(token) > 0) throw new TakenError(`live:${id}`)
    }
  }

  /**
   * A screen that plays a channel sent it to another screen ("TV'ye gönder") and plays on until that
   * one shows a picture. For `ms` the other screen may move the channel to another of its versions
   * (`entryIds`: all of them) although the sender still watches: it cannot play the sender's version,
   * and the sender asked for it to have the channel. The sender's stream ends with that move.
   */
  handOver(entryIds: number[], ms = 60_000): void {
    this.handed = { ids: entryIds.slice(), until: Date.now() + ms }
  }

  /**
   * Viewers of the live stream `key` ("live:<entry>") attached now other than the requests of `tokens` and
   * this server's own readers (the packager): another screen's player, VLC and the like. null when that
   * stream does not run. A screen asks with its tokens, so its own requests still open here are left out.
   */
  viewersOf(key: string, tokens: string[]): number | null {
    if (!key.startsWith('live:')) return null
    const session = this.sessions.get(Number(key.slice(5)))
    return session && session.active ? session.viewersBesides(tokens.filter((t) => t !== '')) : null
  }

  /** The address this server reads entry `entryId` from itself (packager, probes): a viewer that is nobody watching. */
  readerUrl(entryId: number): string {
    return `${this.deps.selfBase()}/live/e/${entryId}.ts?reader=${this.readerKey}`
  }

  /** Whether a stream address's `reader` value marks one of this server's own readers (see readerUrl). */
  isReader(value: string | null): boolean {
    return value === this.readerKey
  }

  /** Starts fetching a channel before any screen asks for it, and keeps it for `holdMs`. */
  async warm(entryIds: number[], holdMs = 90_000): Promise<number | null> {
    try {
      const { entryId, session } = await this.openFirst(entryIds, { force: true })
      session.hold(holdMs)
      return entryId
    } catch {
      return null
    }
  }

  current(): LiveStats[] {
    return [...this.sessions.values()].map((s) => s.stats())
  }

  status() {
    return {
      holding: this.gate.holding(),
      live: this.current(),
      vod: this.vodFile ? { key: this.vodFile.key, connected: this.vodFile.connected, size: this.vodFile.total, fetched: this.vodFile.bytesFetched, opens: this.vodFile.opens } : null,
      hls: [...this.hls.values()].map((h) => ({ entryId: h.entryId, idleSeconds: Math.round((Date.now() - h.lastHit) / 1000) })),
      resting: [...this.bad].map(([entryId, b]) => ({ entryId, reason: b.reason, seconds: Math.max(0, Math.round((b.until - Date.now()) / 1000)) })),
    }
  }

  /** Ends every stream; the server keeps running (the source changed). */
  async reset(): Promise<void> {
    for (const id of [...this.hls.keys()]) this.stopHls(id)
    await Promise.all([...this.sessions.values()].map((s) => s.close('the source changed')))
    await this.vodTurn(() => this.dropVod())
    this.bad.clear()
  }

  async closeAll(): Promise<void> {
    this.stopped = true
    for (const id of [...this.hls.keys()]) this.stopHls(id)
    await Promise.all([...this.sessions.values()].map((s) => s.close('server is stopping')))
    if (this.vodTimer) clearInterval(this.vodTimer)
    this.vodTimer = null
    await this.vodTurn(() => this.dropVod())
    this.flushTokens()
  }

  // --- HLS for screens that cannot play a raw transport stream ----------------------

  /** Directory where the packager writes the playlist and segments of an entry. */
  async ensureHls(entryId: number, who: Who = {}): Promise<string> {
    const running = this.hls.get(entryId)
    if (running) {
      running.lastHit = Date.now()
      this.note(`live:${entryId}`, who)
      return running.dir
    }
    // Until its packager is registered (up to seconds), the player asking is watching all the same.
    const starting = this.hlsStarting.get(entryId) ?? []
    starting.push(who.token)
    this.hlsStarting.set(entryId, starting)
    try {
      return await this.startHls(entryId, who)
    } finally {
      starting.splice(starting.indexOf(who.token), 1)
      if (!starting.length && this.hlsStarting.get(entryId) === starting) this.hlsStarting.delete(entryId)
    }
  }

  private async startHls(entryId: number, who: Who): Promise<string> {
    // Start (or join) the relayed stream first: its codec decides how the segments are tagged.
    const session = await this.open(entryId, who)
    await session.ready()
    const hevc = session.stats().codec === 'hevc'
    const again = this.hls.get(entryId)
    if (again) return again.dir
    const dir = join(this.deps.hlsDir ?? join(tmpdir(), 'bam-hls'), String(entryId))
    rmSync(dir, { recursive: true, force: true })
    mkdirSync(dir, { recursive: true })
    // The packager is one more viewer of the relayed stream, so it costs no provider connection.
    const input = this.readerUrl(entryId)
    const interlaced = await this.isInterlaced(entryId, input)
    const late = this.hls.get(entryId)
    if (late) return late.dir
    if (interlaced) this.log(`hls ${entryId}: interlaced picture, redrawn for the browser`)
    const args = hlsArgs({ input, dir, hevc, interlaced })
    const child = spawn(this.deps.ffmpeg ?? 'ffmpeg', args, { stdio: ['ignore', 'ignore', 'pipe'] })
    child.stderr?.on('data', (d: Buffer) => this.log(`hls ${entryId}: ${String(d).trim().slice(0, 300)}`))
    const entry: Hls = {
      entryId, dir, child, lastHit: Date.now(),
      timer: setInterval(() => {
        if (Date.now() - entry.lastHit > 30_000) this.stopHls(entryId)
      }, 5_000),
    }
    entry.timer.unref?.()
    child.once('exit', () => {
      if (this.hls.get(entryId) === entry) this.stopHls(entryId)
    })
    // A packager that cannot be started must cost one request, not the server.
    child.once('error', (e) => {
      this.log(`hls ${entryId}: ${e.message}`)
      if (this.hls.get(entryId) === entry) this.stopHls(entryId)
    })
    this.hls.set(entryId, entry)
    return dir
  }

  /** Whether an entry's picture is interlaced: what is known, else one look at the running stream (kept for this run). */
  private async isInterlaced(entryId: number, url: string): Promise<boolean> {
    const known = this.deps.interlaced?.(entryId) ?? this.fields.get(entryId)
    if (known !== undefined) return known
    const probe = this.deps.fieldProbe ?? ((u: string) => {
      const ffprobe = (this.deps.ffmpeg ?? 'ffmpeg').replace(/ffmpeg(?!.*ffmpeg)/, 'ffprobe')
      return probeStream(u, ffprobe, 5000).then((seen) => (seen ? seen.interlaced === true : null))
    })
    const seen = await probe(url).catch(() => null)
    // Not being able to tell is not remembered: the next start looks again.
    if (seen !== null) this.fields.set(entryId, seen)
    return seen === true
  }

  /** Marks the packager of an entry as still in use. */
  hlsTouch(entryId: number): void {
    const h = this.hls.get(entryId)
    if (h) h.lastHit = Date.now()
  }

  /** Where the segments of an entry are, when its packager is running. Never starts anything. */
  hlsDirOf(entryId: number): string | null {
    return this.hls.get(entryId)?.dir ?? null
  }

  private stopHls(entryId: number): void {
    const h = this.hls.get(entryId)
    if (!h) return
    this.hls.delete(entryId)
    clearInterval(h.timer)
    try {
      h.child.kill('SIGKILL')
    } catch {
      // it never started
    }
    rmSync(h.dir, { recursive: true, force: true })
  }

  async waitForPlaylist(dir: string, timeoutMs = 15_000): Promise<boolean> {
    const until = Date.now() + timeoutMs
    while (Date.now() < until) {
      if (existsSync(join(dir, 'index.m3u8'))) return true
      await new Promise((r) => setTimeout(r, 150))
    }
    return false
  }

  // --- films and episodes -------------------------------------------------------

  /**
   * Serves a film or an episode with byte ranges from the on-disk copy that one provider
   * connection keeps filling (see vod.ts for why).
   */
  async serveVod(kind: 'movie' | 'episode', id: string, ext: string, req: IncomingMessage, res: ServerResponse, who: Who = {}): Promise<void> {
    // Listening before anything waits: a player that leaves early must be noticed, or its request
    // would wait on a response nobody reads and keep the film busy (and the connection held) for ever.
    const abort = new AbortController()
    res.on('close', () => abort.abort())
    const fail = (status: number, error: string, extra: object = {}) => {
      if (res.headersSent || res.destroyed) return void res.destroy()
      res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ error, ...extra }))
    }
    const taken = (by: string) => fail(409, 'Bağlantı şu an başka bir ekranda', { code: 'taken', by: this.describeKey ? this.describeKey(by) : by })
    if (!this.deps.vodUrl(kind, id, ext)) return fail(404, 'Bu içerik katalogda yok')
    const key = `vod:${kind}:${id}`
    let film: { file: VodFile; allowed: boolean }
    try {
      film = await this.vodTurn(() => this.switchVod(kind, id, ext, key, who, abort.signal))
    } catch (e) {
      if (abort.signal.aborted || (e instanceof VodError && e.status === 503)) return void res.destroy()
      if (e instanceof TakenError) return taken(e.by)
      if (e instanceof VodError && e.status === 404) return fail(404, 'Bu içerik katalogda yok')
      // Only making the copy on disk can fail otherwise; the film that was playing is still there.
      this.log(`vod ${key}: ${e instanceof Error ? e.message : String(e)}`)
      return fail(500, 'Film bu sunucunun diskine yazılamıyor')
    }
    if (abort.signal.aborted) return void res.destroy()
    const { file, allowed } = film
    try {
      const total = await file.size(abort.signal)
      const range = parseRange(req.headers.range ? String(req.headers.range) : undefined, total)
      const headers: Record<string, string> = {
        'accept-ranges': 'bytes', 'cache-control': 'no-store', 'content-type': file.type,
      }
      if (!range) {
        res.writeHead(416, { ...headers, 'content-range': `bytes */${total}` }).end()
        return
      }
      // What is on disk still plays; the rest needs the connection, which a refused request does not
      // get, nor any request for a film that another screen took over.
      if ((!allowed || (this.vodBlocked && this.vodFile === file)) && !file.has(range.start)) return taken(this.holderFor(key))
      headers['content-length'] = String(range.end - range.start + 1)
      if (range.partial) headers['content-range'] = `bytes ${range.start}-${range.end}/${total}`
      res.writeHead(range.partial ? 206 : 200, headers)
      if (req.method === 'HEAD') return void res.end()
      await file.serve(range.start, range.end, res, abort.signal)
      if (!abort.signal.aborted) res.end()
    } catch (e) {
      if (abort.signal.aborted) return void res.destroy()
      // Taken over, or closed because another film replaced it: the screen learns who has the connection.
      if (e instanceof VodError && (e.status === 409 || (e.status === 410 && this.vodFile !== null && this.vodFile !== file))) return taken(this.holderFor(key))
      if (e instanceof VodError && e.status === 507) return fail(507, 'Film bu sunucunun diskine yazılamıyor')
      fail(e instanceof VodError && e.status === 404 ? 404 : 502, 'Sağlayıcıdan içerik alınamadı')
    }
  }

  /** Runs `work` after every film switch before it, so that each sees what the ones before it did. */
  private vodTurn<T>(work: () => T | Promise<T>): Promise<T> {
    const turn = this.vodSwitch.then(work)
    this.vodSwitch = turn.catch(() => {})
    return turn
  }

  /**
   * One turn of the film switch: joins the film that is loaded, or replaces it when this request may.
   * `allowed: false` means the request may play what is on disk of the loaded film and nothing more.
   */
  private async switchVod(kind: 'movie' | 'episode', id: string, ext: string, key: string, who: Who, signal: AbortSignal): Promise<{ file: VodFile; allowed: boolean }> {
    // A player that left while waiting for its turn changes nothing.
    if (signal.aborted) throw new VodError('The request was cancelled', 499)
    if (this.stopped) throw new VodError('The server is stopping', 503)
    const cur = this.vodFile
    let allowed = true
    try {
      this.admit(key, who)
    } catch (e) {
      if (!(e instanceof TakenError) || cur?.key !== key) throw e
      allowed = false
    }
    if (cur?.key === key) {
      // A deliberate request (a new token, or nothing else is playing any more) takes the film up again.
      if (this.vodBlocked && allowed) this.vodBlocked = false
      cur.lastUsed = Date.now()
      return { file: cur, allowed }
    }
    const url = this.deps.vodUrl(kind, id, ext)
    if (!url) throw new VodError('This film is not in the catalog', 404)
    // Made before anything is dropped: when it cannot be made, the film that plays keeps playing.
    const file = this.newVodFile(key, url, ext)
    // Replacing a film is a takeover like any other: its screens are told and their automatic retries
    // refused, or the two screens would throw each other out for ever.
    if (cur && !this.vodBlocked) this.markTaken(cur.key, key)
    // Current before the old one is closed: a channel started meanwhile must take the connection from this one.
    this.vodFile = file
    this.vodBlocked = false
    if (cur) {
      this.watching.delete(cur.key)
      await cur.close()
    }
    return { file, allowed }
  }

  private newVodFile(key: string, url: string, ext: string): VodFile {
    const dir = this.deps.vodDir ?? join(tmpdir(), 'bam-vod')
    // A name of its own for every copy, so closing an old copy can never delete a newer one's file; and
    // a short one whatever the id, so an odd id cannot make a name the file system refuses.
    const name = `${++this.vodCopies}-${key.replace(/[^a-z0-9]+/gi, '-').slice(0, 60)}.part`
    let release: (() => void) | null = null
    const file: VodFile = new VodFile(key, url, ext, join(dir, name), {
      userAgent: this.deps.userAgent,
      log: this.log,
      ...this.deps.vod,
      // The provider connection of a film takes the slot like a live channel does, and gives it back when it closes.
      beforeOpen: async (signal) => {
        // A copy that is no longer the current one never opens the provider, nor does a film taken over.
        const refusal = () =>
          this.vodFile !== file ? new VodError('The film was closed', 410)
            : this.vodBlocked ? new VodError('Another screen is using the connection', 409) : null
        const before = refusal()
        if (before) throw before
        if (release) return
        const slot = await this.gate.acquire({
          key,
          signal,
          preempt: (_reason, by) => {
            if (this.vodFile === file && !this.vodBlocked) {
              this.vodBlocked = true
              this.markTaken(key, by)
            }
            return file.pause()
          },
        })
        // The wait for the slot can be long: what happened meanwhile decides.
        const after = refusal()
        if (after) {
          slot()
          throw after
        }
        release = slot
      },
      afterClose: () => {
        release?.()
        release = null
      },
    })
    if (!this.vodTimer && !this.stopped) {
      this.vodTimer = setInterval(() => {
        const f = this.vodFile
        if (!f || f.busy) return
        const idle = Date.now() - f.lastUsed
        // Dropped in turn with the switches, and only if still nobody has asked for it by then.
        if (idle > 30 * 60_000) void this.vodTurn(() => (this.vodFile === f && !f.busy && Date.now() - f.lastUsed > 30 * 60_000 ? this.dropVod() : undefined))
        else if (idle > 60_000 && f.connected) void f.pause()
      }, 15_000)
      this.vodTimer.unref?.()
    }
    return file
  }

  private async dropVod(): Promise<void> {
    const file = this.vodFile
    this.vodFile = null
    this.vodBlocked = false
    if (file) this.retire(file.key)
    await file?.close()
  }
}
