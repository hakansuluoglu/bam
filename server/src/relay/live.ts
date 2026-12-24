// One live channel being relayed: a single provider connection feeding a short
// rolling buffer, from which any number of local viewers are served.
//
// Why it exists: the provider allows one connection, its stream sometimes stops
// for seconds and then catches up, and players reconnect badly. Here one place
// owns the connection, reconnects on its own, glues the stream back together and
// lets a viewer start a few seconds back so it has something in hand.
import { EventEmitter } from 'node:events'
import type { Writable } from 'node:stream'
import { PACKET, TsAligner, TsInspector } from './ts.ts'

export interface RingEntry {
  seq: number
  data: Buffer
  /** True when this entry begins with a video keyframe: a viewer may start here. */
  key: boolean
  at: number
  pcr: number | null
  /**
   * True when the stream's clock jumps here: the provider connection was replaced and what it sent
   * could not be matched to what was already relayed. Players differ in how they take such a jump.
   */
  jump?: boolean
}

export interface LiveOptions {
  userAgent?: string
  /** How much history to keep, in milliseconds and bytes. */
  ringMs?: number
  ringBytes?: number
  /** A new viewer starts this far behind the newest data when that much exists. */
  joinBehindMs?: number
  /** No bytes for this long means the connection is dead: reconnect. */
  stallMs?: number
  /** Give up after failing to get data for this long. */
  giveUpMs?: number
  /**
   * Keep the provider connection this long after the last viewer left. Bytes arriving for this long
   * without a single place a viewer could start serve nobody either: the channel then fails.
   */
  lingerMs?: number
  /** First answer must arrive within this time. */
  connectTimeoutMs?: number
  now?: () => number
  fetch?: typeof fetch
}

export type LiveState = 'idle' | 'connecting' | 'live' | 'reconnecting' | 'failed' | 'closed'

export interface LiveStats {
  key: string
  state: LiveState
  viewers: number
  codec: string | null
  /** Megabits per second over the last few seconds. */
  mbps: number
  /** Seconds of stream held in the buffer. */
  bufferedSeconds: number
  reconnects: number
  /** Reconnects after which the stream could not be continued exactly (its clock jumped). */
  jumps: number
  /** Longest wait for data since the start, in seconds. */
  longestGapSeconds: number
  bytes: number
  sinceMs: number
  error: string | null
}

export class LiveError extends Error {
  /** HTTP status the provider answered with, if it answered. */
  status: number | null
  constructor(message: string, status: number | null = null) {
    super(message)
    this.status = status
  }
}

interface Viewer {
  out: Writable
  cursor: number
  waiting: boolean
  skips: number
  onDrain: () => void
  /** End this viewer's response at a clock jump instead of sending across it, so its player starts afresh. */
  endOnJump: boolean
  started: boolean
  /** The play token the request carried, if any. */
  token: string | null
  /** One of this server's own readers (the HLS packager, a probe): nobody watching. */
  reader: boolean
}

const DEFAULTS = {
  ringMs: 60_000,
  ringBytes: 256 * 1024 * 1024,
  joinBehindMs: 10_000,
  stallMs: 8_000,
  giveUpMs: 45_000,
  lingerMs: 20_000,
  connectTimeoutMs: 12_000,
}

/**
 * Receiving this long without recognising a keyframe, far longer than any channel's keyframe interval,
 * means the stream's keyframes cannot be recognised: any packet then has to serve as a starting point.
 */
const NO_KEYFRAME_MS = 20_000

export class LiveSession extends EventEmitter {
  readonly key: string
  state: LiveState = 'idle'
  error: LiveError | null = null
  private readonly resolveUrl: () => string | Promise<string>
  private readonly opt: Required<Omit<LiveOptions, 'userAgent' | 'now' | 'fetch'>>
  private readonly userAgent: string
  private readonly now: () => number
  private readonly fetchFn: typeof fetch

  private ring: RingEntry[] = []
  private ringStart = 0
  private ringSize = 0
  private nextSeq = 0
  private inspector = new TsInspector()
  private aligner = new TsAligner()
  private viewers = new Set<Viewer>()
  private abort: AbortController | null = null
  private loop: Promise<void> | null = null
  private lingerTimer: NodeJS.Timeout | null = null
  private stallTimer: NodeJS.Timeout | null = null
  private started = false
  /** Where the relayed stream currently ends: last clock stamp, packets sent after it, and the last packet. */
  private tail: { base: number; after: number; packet: Buffer } | null = null
  /**
   * After a reconnect the provider replays the last seconds. The stream is rejoined at the exact packet
   * where it broke off (`skip` counts packets still to pass once the matching clock stamp is found).
   */
  private splice: {
    base: number; after: number; packet: Buffer; since: number; skip: number | null
    /** Last packet of the chunk before, while `skip` counts down: the one that must equal `packet` when skip reaches 0. */
    prev: Buffer | null
    /** The replay turned out not to be byte-identical: continue at a keyframe instead. */
    inexact: boolean
    recvMs: number
  } | null = null
  private waitingForKeyframe = true
  /** The stream has no pictures (a radio channel) or none whose start can be recognised: any packet is a starting point. */
  private keyless = false
  /** Ends the pause between two connection attempts early. */
  private wake: (() => void) | null = null
  private holdUntil = 0
  /** A viewer could start somewhere at least once: from then on there is no deadline for the first picture. */
  private pictured = false
  /** When the previous chunk arrived on this connection, 0 before its first: waiting for a connection is not receiving. */
  private chunkAt = 0
  /** Time spent receiving before the first picture. */
  private blindMs = 0
  /** Time spent receiving since a keyframe was last recognised, in any data including a replay. */
  private noKeyMs = 0
  /** Set while connected when the channel turns out not to work here: the run loop ends with it instead of reconnecting. */
  private verdict: LiveError | null = null
  private noKeyframeBytes = 0
  private lastDataAt = 0
  private startedAt = 0
  private reconnects = 0
  private jumps = 0
  private jumpNext = false
  private lastJumpSeq = -1
  private longestGap = 0
  private totalBytes = 0
  private recent: Array<{ at: number; bytes: number }> = []
  private readyWaiters: Array<{ resolve: () => void; reject: (e: Error) => void }> = []

  constructor(key: string, resolveUrl: () => string | Promise<string>, options: LiveOptions = {}) {
    super()
    this.key = key
    this.resolveUrl = resolveUrl
    this.opt = {
      ringMs: options.ringMs ?? DEFAULTS.ringMs,
      ringBytes: options.ringBytes ?? DEFAULTS.ringBytes,
      joinBehindMs: options.joinBehindMs ?? DEFAULTS.joinBehindMs,
      stallMs: options.stallMs ?? DEFAULTS.stallMs,
      giveUpMs: options.giveUpMs ?? DEFAULTS.giveUpMs,
      lingerMs: options.lingerMs ?? DEFAULTS.lingerMs,
      connectTimeoutMs: options.connectTimeoutMs ?? DEFAULTS.connectTimeoutMs,
    }
    this.userAgent = options.userAgent ?? 'VLC/3.0.20 LibVLC/3.0.20'
    this.now = options.now ?? Date.now
    this.fetchFn = options.fetch ?? fetch
  }

  get active(): boolean {
    return this.state === 'connecting' || this.state === 'live' || this.state === 'reconnecting'
  }

  start(): void {
    // A session closed before it started stays closed: nothing may reconnect or arm timers after close().
    if (this.started || this.state !== 'idle') return
    this.started = true
    this.startedAt = this.now()
    this.state = 'connecting'
    this.loop = this.run().catch((e) => this.fail(e instanceof LiveError ? e : new LiveError(String(e?.message ?? e))))
    // Nobody may ever attach (a request that was cancelled): do not hold the connection forever.
    this.armLinger()
  }

  /** Resolves when a viewer can be served; rejects when the channel cannot be opened. */
  ready(): Promise<void> {
    if (this.hasJoinPoint()) return Promise.resolve()
    if (this.state === 'failed' || this.state === 'closed') {
      return Promise.reject(this.error ?? new LiveError('The channel is closed'))
    }
    return new Promise((resolve, reject) => this.readyWaiters.push({ resolve, reject }))
  }

  /** Closes the provider connection and ends every viewer. Resolves when the connection is gone. */
  async close(reason = 'closed'): Promise<void> {
    if (this.state === 'closed') return
    const failed = this.state === 'failed'
    if (!failed) this.state = 'closed'
    if (this.lingerTimer) clearTimeout(this.lingerTimer)
    if (this.stallTimer) clearTimeout(this.stallTimer)
    this.abort?.abort()
    this.wake?.()
    for (const viewer of [...this.viewers]) this.dropViewer(viewer, true)
    const error = this.error ?? new LiveError(reason)
    for (const w of this.readyWaiters.splice(0)) w.reject(error)
    try {
      await this.loop
    } catch {
      // already reported through fail()
    }
    this.ring = []
    this.ringStart = 0
    this.ringSize = 0
    if (!failed) this.emit('closed', reason)
  }

  /**
   * Starts sending the stream to `out`. The viewer begins at a keyframe some
   * seconds back, so it receives a burst first and plays with data in hand.
   * Returns a function that detaches it.
   */
  attach(out: Writable, joinBehindMs = this.opt.joinBehindMs, options: { endOnJump?: boolean; token?: string; reader?: boolean } = {}): () => void {
    if (this.lingerTimer) {
      clearTimeout(this.lingerTimer)
      this.lingerTimer = null
    }
    const viewer: Viewer = {
      out, cursor: this.joinPoint(joinBehindMs), waiting: false, skips: 0, onDrain: () => {}, endOnJump: options.endOnJump === true, started: false,
      token: options.token ?? null, reader: options.reader === true,
    }
    viewer.onDrain = () => {
      viewer.waiting = false
      this.pump(viewer)
    }
    out.on('drain', viewer.onDrain)
    this.viewers.add(viewer)
    const header = this.inspector.header()
    if (header.length) out.write(header)
    this.pump(viewer)
    this.emit('viewers', this.viewers.size)
    let detached = false
    return () => {
      if (detached) return
      detached = true
      this.dropViewer(viewer, false)
    }
  }

  /** Viewers attached now other than the requests of `tokens` (one or more) and this server's own readers. */
  viewersBesides(tokens: string | string[]): number {
    const mine = typeof tokens === 'string' ? [tokens] : tokens
    let count = 0
    for (const viewer of this.viewers) if (!viewer.reader && (viewer.token === null || mine.indexOf(viewer.token) < 0)) count++
    return count
  }

  stats(): LiveStats {
    const now = this.now()
    const windowStart = now - 5000
    const bytes = this.recent.filter((r) => r.at >= windowStart).reduce((n, r) => n + r.bytes, 0)
    const first = this.ring[this.ringStart]
    const last = this.ring[this.ring.length - 1]
    let buffered = 0
    if (first && last) {
      buffered = first.pcr !== null && last.pcr !== null && last.pcr >= first.pcr ? last.pcr - first.pcr : (last.at - first.at) / 1000
    }
    return {
      key: this.key,
      state: this.state,
      viewers: this.viewers.size,
      codec: this.inspector.videoCodec,
      mbps: Math.round((bytes * 8) / 5 / 1e4) / 100,
      bufferedSeconds: Math.round(buffered * 10) / 10,
      reconnects: this.reconnects,
      jumps: this.jumps,
      longestGapSeconds: Math.round(this.longestGap / 100) / 10,
      bytes: this.totalBytes,
      sinceMs: this.startedAt,
      error: this.error?.message ?? null,
    }
  }

  // --- provider side -------------------------------------------------------

  private async run(): Promise<void> {
    let failingSince: number | null = null
    let attempt = 0
    while (this.active) {
      const connectedAt = this.now()
      const seqBefore = this.nextSeq
      try {
        await this.readOnce()
      } catch (e) {
        if (!this.active) return
        // An answer such as 404 before any data ever arrived is final: retrying will not help. "Forbidden"
        // and "too many" are also what a panel says while it still counts the connection that was just
        // closed, so those get a few tries first.
        if (e instanceof LiveError && e.status !== null && this.totalBytes === 0 && e.status >= 400 && e.status < 500) {
          const limit = e.status === 403 || e.status === 429 || e.status === 423
          if (!limit || attempt >= 3) throw e
        }
        this.emit('upstream-error', e)
      }
      if (!this.active) return
      if (this.verdict) throw this.verdict
      // Counted from what reached the viewers, not from how the connection ended: a line that is cut with
      // an error after an hour of playing delivered as much as one that ended cleanly, and bytes that never
      // made it into the buffer (junk, a replay of what was already sent) are no sign of recovery.
      const gotData = this.nextSeq > seqBefore
      // A connection that lasted counts as recovered only once the channel has shown a picture: one that
      // answers slowly with a few useless bytes would otherwise keep this loop going for ever.
      if (gotData && this.pictured && this.now() - connectedAt > 10_000) {
        failingSince = null
        attempt = 0
      } else {
        failingSince ??= connectedAt
        if (this.now() - failingSince > this.opt.giveUpMs) {
          throw new LiveError('The provider stopped sending this channel', null)
        }
      }
      this.state = 'reconnecting'
      this.reconnects++
      if (this.tail) this.splice = { ...this.tail, since: this.now(), skip: null, prev: null, inexact: false, recvMs: this.splice?.recvMs ?? 0 }
      this.waitingForKeyframe = true
      this.noKeyframeBytes = 0
      this.aligner = new TsAligner()
      const delay = Math.min(4000, 250 * 2 ** attempt++)
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, delay)
        // close() must not wait this pause out: the next channel is waiting for the connection.
        this.wake = () => {
          clearTimeout(timer)
          resolve()
        }
      })
      this.wake = null
    }
  }

  /** One provider connection, from open to end. */
  private async readOnce(): Promise<void> {
    const abort = new AbortController()
    this.abort = abort
    this.chunkAt = 0
    const url = await this.resolveUrl()
    const connectTimer = setTimeout(() => abort.abort(new LiveError('The provider did not answer in time')), this.opt.connectTimeoutMs)
    try {
      const res = await this.fetchFn(url, {
        headers: { 'user-agent': this.userAgent, accept: '*/*' },
        signal: abort.signal,
        redirect: 'follow',
      })
      clearTimeout(connectTimer)
      if (!res.ok || !res.body) {
        await res.body?.cancel().catch(() => {})
        throw new LiveError(`The provider answered ${res.status} for this channel`, res.status)
      }
      this.armStall(abort)
      for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
        if (abort.signal.aborted) break
        this.armStall(abort)
        this.ingest(Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength))
      }
    } catch (e) {
      if (abort.signal.reason instanceof LiveError) throw abort.signal.reason
      if (!abort.signal.aborted) throw e
    } finally {
      clearTimeout(connectTimer)
      if (this.stallTimer) clearTimeout(this.stallTimer)
      if (!abort.signal.aborted) abort.abort()
    }
  }

  private armStall(abort: AbortController): void {
    if (this.stallTimer) clearTimeout(this.stallTimer)
    this.stallTimer = setTimeout(() => abort.abort(), this.opt.stallMs)
  }

  private ingest(chunk: Buffer): void {
    const now = this.now()
    if (this.lastDataAt && now - this.lastDataAt > this.longestGap) this.longestGap = now - this.lastDataAt
    this.lastDataAt = now
    this.totalBytes += chunk.length
    this.recent.push({ at: now, bytes: chunk.length })
    if (this.recent.length > 2000) this.recent.splice(0, 1000)

    const received = this.chunkAt ? now - this.chunkAt : 0
    this.chunkAt = now
    this.noKeyMs += received
    if (this.splice) this.splice.recvMs += received
    if (!this.pictured) {
      // A connection that keeps delivering stops run() from giving up, so this is what ends one whose
      // bytes never show a picture (a radio stream behind a .ts link, filler without tables). Only time
      // spent receiving counts: connecting and retrying have their own limits in run().
      this.blindMs += received
      if (this.blindMs > this.opt.lingerMs) {
        this.verdict = new LiveError('The provider did not send a picture in time')
        this.abort?.abort()
        return
      }
    }

    const data = this.aligner.push(chunk)
    if (data.length === 0) return
    const scan = this.inspector.scan(data)
    // The no-keyframe fallback lasts only until a keyframe is recognised after all.
    if (this.keyless && scan.keyframes.length > 0 && !(this.inspector.pmt && this.inspector.videoPid === -1)) this.keyless = false
    if (scan.keyframes.length > 0) this.noKeyMs = 0
    // It returns when a channel that has shown a picture goes on without a recognisable keyframe until
    // the buffer holds none: a viewer would have nowhere to start, and a request waiting for one no answer.
    else if (this.pictured && !this.keyless && this.noKeyMs > NO_KEYFRAME_MS && !this.hasJoinPoint()) this.keyless = true
    let from = 0
    let exactRejoin = false

    if (this.splice) {
      const start = this.rejoin(data, scan, now)
      if (start === null) return
      from = start.from
      if (start.exact) exactRejoin = true
      else this.jumpNext = true
      this.splice = null
      this.waitingForKeyframe = false
    } else if (this.waitingForKeyframe) {
      if (scan.keyframes.length === 0) {
        this.noKeyframeBytes += data.length
        // A radio channel has no pictures at all and may start anywhere, at once. A stream whose
        // keyframes cannot be recognised still has to play: after a while it starts at a table instead.
        const soundOnly = this.inspector.pmt && this.inspector.videoPid === -1
        if (!soundOnly && (this.noKeyframeBytes < 4 * 1024 * 1024 || !this.inspector.pmt)) return
        this.keyless = true
      } else {
        from = scan.keyframes[0]
      }
      this.waitingForKeyframe = false
    }

    // Split at keyframes so that every keyframe starts an entry of its own.
    this.rememberTail(data, scan, from)
    const cuts = scan.keyframes.filter((k) => k >= from)
    const firstCut = cuts.length ? cuts[0] : data.length
    // Data before the first keyframe continues the previous entry; in an empty buffer it can only be
    // the no-keyframe fallback above, where it has to serve as a starting point.
    if (firstCut > from) this.append(data.subarray(from, firstCut), this.keyless || (!exactRejoin && this.ringCount() === 0), scan.pcr, now)
    for (let i = 0; i < cuts.length; i++) this.append(data.subarray(cuts[i], cuts[i + 1] ?? data.length), true, scan.pcr, now)

    if (this.hasJoinPoint()) {
      this.pictured = true
      if (this.state !== 'live') {
        this.state = 'live'
        this.emit('live')
      }
      for (const w of this.readyWaiters.splice(0)) w.resolve()
    }
    this.evict(now)
    for (const viewer of this.viewers) if (!viewer.waiting) this.pump(viewer)
  }

  /**
   * Decides where the stream continues after a reconnect. Returns null while the data is still a replay
   * of what was already relayed. An exact rejoin continues mid-picture with no loss; when the replay is
   * not byte-identical the stream continues at the first keyframe that is not older than the break, or
   * anywhere when its keyframes cannot be recognised.
   */
  private rejoin(data: Buffer, scan: ReturnType<TsInspector['scan']>, now: number): { from: number; exact: boolean } | null {
    const splice = this.splice!
    const last = () => Buffer.from(data.subarray(data.length - PACKET))
    if (splice.skip !== null) {
      const packets = data.length / PACKET
      if (splice.skip >= packets) {
        splice.skip -= packets
        splice.prev = last()
        return null
      }
      // The packet just before the resume point must be the last one that was relayed.
      const before = splice.skip > 0 ? data.subarray((splice.skip - 1) * PACKET, splice.skip * PACKET) : splice.prev
      if (before && before.equals(splice.packet)) return { from: splice.skip * PACKET, exact: true }
      splice.skip = null
      splice.inexact = true
    }
    const breakClock = splice.base / 90000
    const match = splice.inexact ? undefined : scan.clocks.find((c) => c.base === splice.base)
    if (match) {
      const resume = match.off + PACKET * (1 + splice.after)
      if (resume > data.length) {
        // The resume point lies in a later chunk: count down to it and compare the packet there.
        splice.skip = (resume - data.length) / PACKET
        splice.prev = last()
        return null
      }
      if (data.subarray(resume - PACKET, resume).equals(splice.packet)) return { from: resume, exact: true }
      splice.inexact = true
    }
    const newest = scan.pcr
    const expired = now - splice.since > 20_000
    // A chunk without a clock stamp says nothing about where in the replay it is: wait for the next one.
    if (newest === null && !expired) return null
    const sameTimeline = newest !== null && newest > breakClock - 180 && newest < breakClock + 600
    if (sameTimeline && !expired) {
      if (newest! <= breakClock) return null
      if (this.keyless) return { from: 0, exact: false }
      const i = scan.keyframeClock.findIndex((clock) => clock !== null && clock >= breakClock)
      if (i !== -1) return { from: scan.keyframes[i], exact: false }
    } else {
      // A different clock (the source restarted) or nothing usable for too long: take the next keyframe.
      if (this.keyless) return { from: 0, exact: false }
      if (scan.keyframes.length) return { from: scan.keyframes[0], exact: false }
    }
    // New data and no keyframe to continue at. When none has been recognised for long, none will be:
    // waiting on would leave the viewers frozen for good while the connection keeps delivering.
    if (Math.min(this.noKeyMs, splice.recvMs) <= NO_KEYFRAME_MS) return null
    this.keyless = true
    return { from: 0, exact: false }
  }

  private rememberTail(data: Buffer, scan: ReturnType<TsInspector['scan']>, from: number): void {
    if (data.length <= from) return
    const packet = Buffer.from(data.subarray(data.length - PACKET))
    let last: { off: number; base: number } | undefined
    for (let i = scan.clocks.length - 1; i >= 0; i--) {
      if (scan.clocks[i].off >= from) {
        last = scan.clocks[i]
        break
      }
    }
    if (last) this.tail = { base: last.base, after: (data.length - last.off) / PACKET - 1, packet }
    else if (this.tail) this.tail = { base: this.tail.base, after: this.tail.after + (data.length - from) / PACKET, packet }
  }

  // --- buffer ---------------------------------------------------------------

  private ringCount(): number {
    return this.ring.length - this.ringStart
  }

  private append(data: Buffer, key: boolean, pcr: number | null, at: number): void {
    if (data.length === 0 || data.length % PACKET !== 0) return
    const entry: RingEntry = { seq: this.nextSeq++, data, key, at, pcr }
    if (this.jumpNext && key) {
      // Only when something was relayed before: the first data of a session is no jump.
      if (this.ringCount() > 0) {
        entry.jump = true
        this.lastJumpSeq = entry.seq
        this.jumps++
      }
      this.jumpNext = false
    }
    this.ring.push(entry)
    this.ringSize += data.length
  }

  private evict(now: number): void {
    while (this.ringCount() > 1) {
      const first = this.ring[this.ringStart]
      if (now - first.at <= this.opt.ringMs && this.ringSize <= this.opt.ringBytes) break
      this.ringSize -= first.data.length
      this.ringStart++
    }
    // Dropped entries are let go of soon: their data would otherwise stay in memory far past the limit.
    if (this.ringStart > 64 && this.ringStart * 2 > this.ring.length) {
      this.ring = this.ring.slice(this.ringStart)
      this.ringStart = 0
    }
  }

  private entry(seq: number): RingEntry | undefined {
    const first = this.ring[this.ringStart]
    if (!first) return undefined
    return this.ring[this.ringStart + (seq - first.seq)]
  }

  private hasJoinPoint(): boolean {
    for (let i = this.ringStart; i < this.ring.length; i++) if (this.ring[i].key) return true
    return false
  }

  /** The keyframe closest to `behindMs` before the newest data (the oldest one if there is less). */
  private joinPoint(behindMs: number): number {
    const newest = this.ring[this.ring.length - 1]
    if (!newest) return this.nextSeq
    const target = newest.at - behindMs
    let chosen = -1
    for (let i = this.ring.length - 1; i >= this.ringStart; i--) {
      const e = this.ring[i]
      if (!e.key) continue
      chosen = e.seq
      // Never start a viewer before a clock jump: it would only run into it.
      if (e.at <= target || e.seq <= this.lastJumpSeq) break
    }
    return chosen === -1 ? this.nextSeq : chosen
  }

  // --- viewer side ------------------------------------------------------------

  private pump(viewer: Viewer): void {
    if (viewer.waiting || !this.viewers.has(viewer)) return
    const first = this.ring[this.ringStart]
    if (first && viewer.cursor < first.seq) {
      // Too slow or paused for too long: the data it wanted is gone. Continue at the next keyframe.
      viewer.skips++
      let i = this.ringStart
      while (i < this.ring.length && !this.ring[i].key) i++
      viewer.cursor = i < this.ring.length ? this.ring[i].seq : this.nextSeq
    }
    while (viewer.cursor < this.nextSeq) {
      const e = this.entry(viewer.cursor)
      if (!e) break
      if (e.jump && viewer.endOnJump && viewer.started) {
        this.dropViewer(viewer, true)
        return
      }
      viewer.started = true
      viewer.cursor++
      if (!viewer.out.write(e.data)) {
        viewer.waiting = true
        return
      }
    }
  }

  private dropViewer(viewer: Viewer, end: boolean): void {
    if (!this.viewers.delete(viewer)) return
    viewer.out.off('drain', viewer.onDrain)
    if (end) viewer.out.end()
    this.emit('viewers', this.viewers.size)
    if (this.viewers.size === 0 && this.active) this.armLinger(Math.max(this.opt.lingerMs, this.holdUntil - this.now()))
  }

  /** The screen the hold was for has arrived: when it leaves, the ordinary linger applies again. */
  endHold(): void {
    this.holdUntil = 0
  }

  /** Keeps the provider connection for `ms` even with no viewer, for a screen that is about to start. */
  hold(ms: number): void {
    if (!this.active) return
    this.holdUntil = Math.max(this.holdUntil, this.now() + ms)
    if (this.viewers.size === 0) this.armLinger(ms)
  }

  private armLinger(ms = this.opt.lingerMs): void {
    if (this.lingerTimer) clearTimeout(this.lingerTimer)
    this.lingerTimer = setTimeout(() => {
      if (this.viewers.size > 0) return
      // A request still waiting for a place to start is a viewer in the making: the connection is kept
      // for it. That wait ends on its own: run() gives up when the provider sends nothing, and ingest()
      // fails a channel that never shows a picture and gives one that did a place to start again.
      if (this.readyWaiters.length > 0 && this.active) return this.armLinger()
      void this.close('nobody is watching')
    }, ms)
    this.lingerTimer.unref?.()
  }

  private fail(error: LiveError): void {
    if (this.state === 'closed' || this.state === 'failed') return
    this.state = 'failed'
    this.error = error
    for (const w of this.readyWaiters.splice(0)) w.reject(error)
    for (const viewer of [...this.viewers]) this.dropViewer(viewer, true)
    if (this.lingerTimer) clearTimeout(this.lingerTimer)
    this.abort?.abort()
    this.wake?.()
    this.emit('failed', error)
  }
}
