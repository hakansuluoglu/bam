// Everything that touches the provider's streams goes through here, so that the
// single allowed connection is used by exactly one thing at a time.
import { type ChildProcess, spawn } from 'node:child_process'
import { mkdirSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { UpstreamGate } from './gate.ts'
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
  private releases = new Map<number, () => void>()
  /** Entries that just failed, with the time they may be tried again. */
  private bad = new Map<number, { until: number; reason: string }>()
  private hls = new Map<number, Hls>()
  private vodFile: VodFile | null = null
  private vodTimer: NodeJS.Timeout | null = null
  private readonly log: (message: string) => void

  constructor(deps: RelayDeps) {
    this.deps = deps
    this.gate = new UpstreamGate(deps.maxConnections ?? 1)
    this.log = deps.log ?? (() => {})
  }

  /** Entries to pass over for now because they failed moments ago. */
  avoid(): Set<number> {
    const now = Date.now()
    for (const [id, b] of this.bad) if (b.until < now) this.bad.delete(id)
    return new Set(this.bad.keys())
  }

  // --- live -------------------------------------------------------------------

  /** The running session of an entry, started if needed. Other streams are closed first. */
  open(entryId: number): Promise<LiveSession> {
    const existing = this.sessions.get(entryId)
    if (existing?.active) return Promise.resolve(existing)
    // Two requests for the same channel at the same moment must end up on one connection.
    let opening = this.opening.get(entryId)
    if (!opening) {
      opening = this.start(entryId).finally(() => this.opening.delete(entryId))
      this.opening.set(entryId, opening)
    }
    return opening
  }

  private async start(entryId: number): Promise<LiveSession> {
    const url = this.deps.liveUrl(entryId)
    if (!url) throw new LiveError('This channel is not in the catalog', 404)
    const session = new LiveSession(String(entryId), () => url, { userAgent: this.deps.userAgent, ...this.deps.live })
    this.sessions.set(entryId, session)
    const done = (reason: string) => {
      if (this.sessions.get(entryId) === session) this.sessions.delete(entryId)
      this.releases.get(entryId)?.()
      this.releases.delete(entryId)
      this.stopHls(entryId)
      this.log(`live ${entryId} ended: ${reason}`)
    }
    session.once('closed', (reason: string) => done(reason))
    session.once('failed', (error: LiveError) => {
      this.bad.set(entryId, { until: Date.now() + BAD_FOR_MS, reason: error.message })
      done(error.message)
    })
    const release = await this.gate.acquire({ key: `live:${entryId}`, preempt: (reason) => session.close(reason) })
    if (session.state === 'closed' || session.state === 'failed') {
      release()
      throw session.error ?? new LiveError('Another stream took over')
    }
    this.releases.set(entryId, release)
    session.start()
    this.log(`live ${entryId} opening`)
    return session
  }

  /**
   * Opens the first of `entryIds` that works. Entries that failed moments ago go last.
   * This is what makes "play this channel" succeed when one version is dead.
   */
  async openFirst(entryIds: number[]): Promise<{ session: LiveSession; entryId: number; tried: Array<{ entryId: number; error: string }> }> {
    const avoid = this.avoid()
    const order = [...entryIds.filter((id) => !avoid.has(id)), ...entryIds.filter((id) => avoid.has(id))]
    const tried: Array<{ entryId: number; error: string }> = []
    for (const entryId of order) {
      try {
        const session = await this.open(entryId)
        await session.ready()
        return { session, entryId, tried }
      } catch (e) {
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
      const { entryId, session } = await this.openFirst(entryIds)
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

  async closeAll(): Promise<void> {
    for (const id of [...this.hls.keys()]) this.stopHls(id)
    await Promise.all([...this.sessions.values()].map((s) => s.close('server is stopping')))
    if (this.vodTimer) clearInterval(this.vodTimer)
    await this.dropVod()
  }

  // --- HLS for screens that cannot play a raw transport stream ----------------------

  /** Directory where the packager writes the playlist and segments of an entry. */
  async ensureHls(entryId: number): Promise<string> {
    const running = this.hls.get(entryId)
    if (running) {
      running.lastHit = Date.now()
      return running.dir
    }
    // Start (or join) the relayed stream first: its codec decides how the segments are tagged.
    const session = await this.open(entryId)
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
    this.hls.set(entryId, entry)
    return dir
  }

  /** Marks the packager of an entry as still in use. */
  hlsTouch(entryId: number): void {
    const h = this.hls.get(entryId)
    if (h) h.lastHit = Date.now()
  }

  private stopHls(entryId: number): void {
    const h = this.hls.get(entryId)
    if (!h) return
    this.hls.delete(entryId)
    clearInterval(h.timer)
    h.child.kill('SIGKILL')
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
  async serveVod(kind: 'movie' | 'episode', id: string, ext: string, req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = this.deps.vodUrl(kind, id, ext)
    const fail = (status: number, error: string) => {
      if (res.headersSent) return void res.destroy()
      res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'access-control-allow-origin': '*' })
      res.end(JSON.stringify({ error }))
    }
    if (!url) return fail(404, 'Bu içerik katalogda yok')
    const key = `vod:${kind}:${id}`
    let file = this.vodFile
    if (!file || file.key !== key) {
      await this.dropVod()
      file = this.newVodFile(key, url, ext)
    }
    const abort = new AbortController()
    res.on('close', () => abort.abort())
    try {
      const total = await file.size(abort.signal)
      const range = parseRange(req.headers.range ? String(req.headers.range) : undefined, total)
      const headers: Record<string, string> = {
        'accept-ranges': 'bytes', 'access-control-allow-origin': '*', 'cache-control': 'no-store', 'content-type': file.type,
      }
      if (!range) {
        res.writeHead(416, { ...headers, 'content-range': `bytes */${total}` }).end()
        return
      }
      headers['content-length'] = String(range.end - range.start + 1)
      if (range.partial) headers['content-range'] = `bytes ${range.start}-${range.end}/${total}`
      res.writeHead(range.partial ? 206 : 200, headers)
      if (req.method === 'HEAD') return void res.end()
      await file.serve(range.start, range.end, res, abort.signal)
      if (!abort.signal.aborted) res.end()
    } catch (e) {
      if (abort.signal.aborted) return void res.destroy()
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
        if (!release) release = await this.gate.acquire({ key, preempt: () => file.pause() })
      },
      afterClose: () => {
        release?.()
        release = null
      },
    })
    this.vodFile = file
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
    await file?.close()
  }
}
