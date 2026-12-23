// Everything that touches the provider's streams goes through here, so that the
// single allowed connection is used by exactly one thing at a time.
import { type ChildProcess, spawn } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { Superseded, UpstreamGate } from './gate.ts'
import { LiveError, type LiveOptions, LiveSession, type LiveStats } from './live.ts'
import { VodError, VodFile, type VodOptions, parseRange } from './vod.ts'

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
  /** Where the copy of the film being watched is kept. */
  vodDir?: string
  vod?: Partial<VodOptions>
  log?: (message: string) => void
  /** Called when one stream loses the provider connection to another (`live:<entry>` or `vod:<kind>:<id>` keys). */
  onTaken?: (lost: string, by: string) => void
}

/**
 * Who is asking for a stream. `token` names one deliberate "play" on one screen: the screen
 * makes a new one each time a person (or a play command) starts something, and repeats it on
 * its own automatic retries. `force` is for the play command itself.
 */
export interface Who {
  token?: string
  force?: boolean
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

export class Relay {
  readonly gate: UpstreamGate
  private readonly deps: RelayDeps
  private sessions = new Map<number, LiveSession>()
  private opening = new Map<number, Promise<LiveSession>>()
  /** Entries that just failed, with the time they may be tried again. */
  private bad = new Map<number, { until: number; reason: string }>()
  private hls = new Map<number, Hls>()
  private vodFile: VodFile | null = null
  private vodTimer: NodeJS.Timeout | null = null
  /** The film lost the connection to something newer; only a deliberate request gets it back. */
  private vodBlocked = false
  /** Tokens watching each stream, tokens whose stream was taken over, and when each stream was taken. */
  private watching = new Map<string, Set<string>>()
  private stale = new Set<string>()
  private lost = new Map<string, { at: number; by: string }>()
  private readonly log: (message: string) => void
  /** Called when one stream loses the provider connection to another. */
  onTaken?: (lost: string, by: string) => void
  /** Called when a channel has started arriving. */
  onLive?: (entryId: number, session: LiveSession) => void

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
  }

  /** Entries to pass over for now because they failed moments ago. */
  avoid(): Set<number> {
    const now = Date.now()
    for (const [id, b] of this.bad) if (b.until < now) this.bad.delete(id)
    return new Set(this.bad.keys())
  }

  // --- who may take the connection ------------------------------------------------
  //
  // The newest deliberate request wins. What must never win is a screen's automatic retry:
  // a player whose stream was taken over by another screen retries on its own (a watchdog,
  // an HLS playlist poll, a byte-range request), and if that retry could take the connection
  // back the two screens would throw each other out for ever.

  /**
   * Throws TakenError when a request for `key` would push out another stream and has no right to.
   * A request that names no token never has that right: it may join what is running or use a free
   * connection. (Players' own retries often carry nothing, and so does a stream address opened by a
   * page of some other website.)
   */
  private admit(key: string, who: Who): void {
    if (who.force) {
      this.lost.delete(key)
    } else {
      const others = this.gate.claimed().filter((k) => k !== key)
      if (others.length >= this.gate.maxConnections) {
        const refused = who.token ? this.stale.has(who.token) : true
        if (refused) throw new TakenError(this.lost.get(key)?.by ?? others[0])
      }
    }
    this.note(key, who)
  }

  private note(key: string, who: Who): void {
    if (!who.token) return
    this.stale.delete(who.token)
    let set = this.watching.get(key)
    if (!set) this.watching.set(key, (set = new Set()))
    set.add(who.token)
  }

  private markTaken(key: string, by: string): void {
    for (const token of this.watching.get(key) ?? []) this.stale.add(token)
    this.watching.delete(key)
    // Old tokens are only ever needed for a few minutes.
    while (this.stale.size > 2000) this.stale.delete(this.stale.values().next().value as string)
    this.lost.set(key, { at: Date.now(), by })
    if (this.lost.size > 500) this.lost.delete(this.lost.keys().next().value as string)
    this.log(`${key} lost the connection to ${by}`)
    this.onTaken?.(key, by)
  }

  /** Whether the screen that plays with `token` has lost its stream to another one, and to which. */
  taken(token: string): { taken: boolean; holding: string[] } {
    return { taken: this.stale.has(token), holding: this.gate.claimed() }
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
        this.watching.delete(key)
      }
      this.log(`live ${entryId} ended: ${reason}`)
    }
    session.once('closed', (reason: string) => done(reason))
    session.once('failed', (error: LiveError) => {
      this.bad.set(entryId, { until: Date.now() + BAD_FOR_MS, reason: error.message })
      done(error.message)
    })
    const slot = await this.gate.acquire({
      key,
      // Someone stepping quickly through channels: only the last one asked for is worth opening.
      supersedable: true,
      preempt: (reason, by) => {
        // A session that had already ended, or one of the same channel, was not taken over by anybody.
        if (session.active && by !== key) {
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
      void session.close(`never opened: ${e.by} was asked for right after`)
      throw session.error
    })
    if (finished || session.state === 'closed' || session.state === 'failed') {
      slot()
      throw session.error ?? new TakenError(this.lost.get(key)?.by ?? '')
    }
    release = slot
    void session.ready().then(() => this.onLive?.(entryId, session), () => {})
    // A film that was only paused holds no slot, but its player would ask for more bytes later.
    if (this.vodFile && !this.vodBlocked) {
      this.vodBlocked = true
      this.markTaken(this.vodFile.key, key)
    }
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
    const order = [...entryIds.filter((id) => !avoid.has(id)), ...entryIds.filter((id) => avoid.has(id))]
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
        if (!this.bad.has(entryId)) this.bad.set(entryId, { until: Date.now() + BAD_FOR_MS, reason: message })
      }
    }
    throw new LiveError(tried.length ? tried[tried.length - 1].error : 'This channel has no versions', 502)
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
    await this.dropVod()
    this.bad.clear()
  }

  async closeAll(): Promise<void> {
    for (const id of [...this.hls.keys()]) this.stopHls(id)
    await Promise.all([...this.sessions.values()].map((s) => s.close('server is stopping')))
    if (this.vodTimer) clearInterval(this.vodTimer)
    await this.dropVod()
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
    const args = [
      '-hide_banner', '-loglevel', 'warning', '-fflags', '+genpts+discardcorrupt',
      '-f', 'mpegts', '-i', `${this.deps.selfBase()}/live/e/${entryId}.ts`,
      '-map', '0:v:0', '-map', '0:a:0?', '-c:v', 'copy', ...(hevc ? ['-tag:v', 'hvc1'] : []),
      '-c:a', 'aac', '-b:a', '160k', '-ac', '2',
      '-f', 'hls', '-hls_time', '2', '-hls_list_size', '10', '-hls_segment_type', 'fmp4',
      '-hls_flags', 'delete_segments+independent_segments+omit_endlist+temp_file',
      '-hls_fmp4_init_filename', 'init.mp4', '-hls_segment_filename', join(dir, 'seg%05d.m4s'),
      join(dir, 'index.m3u8'),
    ]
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
    const url = this.deps.vodUrl(kind, id, ext)
    const fail = (status: number, error: string, extra: object = {}) => {
      if (res.headersSent) return void res.destroy()
      res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ error, ...extra }))
    }
    const taken = (by: string) => fail(409, 'Bağlantı şu an başka bir ekranda', { code: 'taken', by })
    if (!url) return fail(404, 'Bu içerik katalogda yok')
    const key = `vod:${kind}:${id}`
    let file = this.vodFile
    let allowed = true
    try {
      this.admit(key, who)
    } catch (e) {
      if (!(e instanceof TakenError)) throw e
      allowed = false
    }
    if (!file || file.key !== key) {
      if (!allowed) return taken(this.lost.get(key)?.by ?? this.gate.claimed()[0] ?? '')
      await this.dropVod()
      // Another request for the same film may have made its copy while the old one was closing.
      const made: VodFile | null = this.vodFile
      file = made && made.key === key ? made : this.newVodFile(key, url, ext)
    } else if (this.vodBlocked && allowed) {
      // A deliberate request (a new token, or nothing else is playing any more) takes the film up again.
      this.vodBlocked = false
    }
    const abort = new AbortController()
    res.on('close', () => abort.abort())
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
      // Taken over by another screen: what is on disk still plays, the rest does not.
      if (this.vodBlocked && !file.has(range.start)) return taken(this.lost.get(key)?.by ?? '')
      headers['content-length'] = String(range.end - range.start + 1)
      if (range.partial) headers['content-range'] = `bytes ${range.start}-${range.end}/${total}`
      res.writeHead(range.partial ? 206 : 200, headers)
      if (req.method === 'HEAD') return void res.end()
      await file.serve(range.start, range.end, res, abort.signal)
      if (!abort.signal.aborted) res.end()
    } catch (e) {
      if (abort.signal.aborted) return void res.destroy()
      if (e instanceof VodError && e.status === 409) return taken(this.lost.get(key)?.by ?? '')
      fail(e instanceof VodError && e.status === 404 ? 404 : 502, 'Sağlayıcıdan içerik alınamadı')
    }
  }

  private newVodFile(key: string, url: string, ext: string): VodFile {
    const dir = this.deps.vodDir ?? join(tmpdir(), 'bam-vod')
    let release: (() => void) | null = null
    const file: VodFile = new VodFile(key, url, ext, join(dir, `${key.replace(/[^a-z0-9]+/gi, '-')}.part`), {
      userAgent: this.deps.userAgent,
      log: this.log,
      ...this.deps.vod,
      // The provider connection of a film takes the slot like a live channel does, and gives it back when it closes.
      beforeOpen: async () => {
        if (this.vodBlocked && this.vodFile === file) throw new VodError('Another screen is using the connection', 409)
        if (!release) {
          release = await this.gate.acquire({
            key,
            preempt: (_reason, by) => {
              if (this.vodFile === file && !this.vodBlocked) {
                this.vodBlocked = true
                this.markTaken(key, by)
              }
              return file.pause()
            },
          })
        }
      },
      afterClose: () => {
        release?.()
        release = null
      },
    })
    this.vodFile = file
    this.vodBlocked = false
    if (!this.vodTimer) {
      this.vodTimer = setInterval(() => {
        const f = this.vodFile
        if (!f || f.busy) return
        const idle = Date.now() - f.lastUsed
        if (idle > 30 * 60_000) void this.dropVod()
        else if (idle > 60_000 && f.connected) void f.pause()
      }, 15_000)
      this.vodTimer.unref?.()
    }
    return file
  }

  private async dropVod(): Promise<void> {
    const file = this.vodFile
    this.vodFile = null
    if (file) this.watching.delete(file.key)
    await file?.close()
  }
}
