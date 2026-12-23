// Everything that touches the provider's streams goes through here, so that the
// single allowed connection is used by exactly one thing at a time.
import { type ChildProcess, spawn } from 'node:child_process'
import { mkdirSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { Readable } from 'node:stream'
import { UpstreamGate } from './gate.ts'
import { LiveError, type LiveOptions, LiveSession, type LiveStats } from './live.ts'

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
  log?: (message: string) => void
}

interface Hls {
  entryId: number
  dir: string
  child: ChildProcess
  lastHit: number
  timer: NodeJS.Timeout
}

interface Vod {
  key: string
  aborts: Set<AbortController>
  release: (() => void) | null
  idle: NodeJS.Timeout | null
  bytes: number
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
  private vod: Vod | null = null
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
      vod: this.vod ? { key: this.vod.key, requests: this.vod.aborts.size, bytes: this.vod.bytes } : null,
      hls: [...this.hls.values()].map((h) => ({ entryId: h.entryId, idleSeconds: Math.round((Date.now() - h.lastHit) / 1000) })),
      resting: [...this.bad].map(([entryId, b]) => ({ entryId, reason: b.reason, seconds: Math.max(0, Math.round((b.until - Date.now()) / 1000)) })),
    }
  }

  async closeAll(): Promise<void> {
    for (const id of [...this.hls.keys()]) this.stopHls(id)
    await Promise.all([...this.sessions.values()].map((s) => s.close('server is stopping')))
    this.stopVod('server is stopping')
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
   * Passes a film through with byte ranges, so players can seek. One provider request
   * is open at a time: a new range request from the player replaces the previous one.
   */
  async serveVod(kind: 'movie' | 'episode', id: string, ext: string, req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = this.deps.vodUrl(kind, id, ext)
    if (!url) {
      res.writeHead(404, { 'content-type': 'application/json' }).end(JSON.stringify({ error: 'Bu içerik katalogda yok' }))
      return
    }
    const key = `vod:${kind}:${id}`
    if (!this.vod || this.vod.key !== key) {
      this.stopVod('another film')
      const vod: Vod = { key, aborts: new Set(), release: null, idle: null, bytes: 0 }
      this.vod = vod
      vod.release = await this.gate.acquire({ key, preempt: () => this.stopVod('replaced', vod) })
    }
    const vod = this.vod
    if (!vod || vod.key !== key) {
      res.writeHead(409, { 'content-type': 'application/json' }).end(JSON.stringify({ error: 'Başka bir yayın açıldı' }))
      return
    }
    if (vod.idle) clearTimeout(vod.idle)
    vod.idle = null
    // The provider counts connections: end the previous range request before starting this one.
    for (const previous of vod.aborts) previous.abort()
    const abort = new AbortController()
    vod.aborts.add(abort)
    const finish = () => {
      vod.aborts.delete(abort)
      if (vod.aborts.size === 0 && this.vod === vod && !vod.idle) {
        vod.idle = setTimeout(() => this.stopVod('idle', vod), 45_000)
        vod.idle.unref?.()
      }
    }
    res.on('close', () => abort.abort())
    try {
      const headers: Record<string, string> = { 'user-agent': this.deps.userAgent, accept: '*/*' }
      if (req.headers.range) headers.range = String(req.headers.range)
      const upstream = await fetch(url, { headers, signal: abort.signal, redirect: 'follow' })
      const out: Record<string, string> = {
        'accept-ranges': 'bytes',
        'access-control-allow-origin': '*',
        'cache-control': 'no-store',
        'content-type': upstream.headers.get('content-type') ?? 'application/octet-stream',
      }
      for (const name of ['content-length', 'content-range']) {
        const value = upstream.headers.get(name)
        if (value) out[name] = value
      }
      res.writeHead(upstream.status, out)
      if (req.method === 'HEAD' || !upstream.body) {
        await upstream.body?.cancel().catch(() => {})
        res.end()
        return
      }
      const body = Readable.fromWeb(upstream.body as any)
      body.on('data', (chunk: Buffer) => { vod.bytes += chunk.length })
      body.on('error', () => res.destroy())
      body.pipe(res)
      await new Promise<void>((resolve) => {
        res.once('close', resolve)
        body.once('end', resolve)
        body.once('error', resolve)
      })
    } catch (e) {
      if (!res.headersSent) {
        res.writeHead(abort.signal.aborted ? 499 : 502, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ error: 'Sağlayıcıdan içerik alınamadı' }))
      } else {
        res.destroy()
      }
    } finally {
      finish()
    }
  }

  private stopVod(_reason: string, only?: Vod): void {
    const vod = this.vod
    if (!vod || (only && vod !== only)) return
    this.vod = null
    if (vod.idle) clearTimeout(vod.idle)
    for (const abort of vod.aborts) abort.abort()
    vod.release?.()
  }
}
