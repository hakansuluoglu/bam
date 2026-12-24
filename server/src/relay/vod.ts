// Films and episodes. Players open, seek and probe a file with many byte-range
// requests in quick succession. A single-connection account often refuses a new
// connection for a few seconds after the previous closed, so passing each request
// through would stall or fail. Instead one provider connection reads forward into
// a file on disk, players are served from that file, and the connection is moved
// only when a player really jumps somewhere that is not on disk yet.
//
// That copy only grows while a film plays, so it has a size limit: past it, what the
// players need soon is copied into a fresh file and the rest is given up (and fetched
// again if somebody seeks back).
import { closeSync, mkdirSync, openSync, readSync, rmSync, writeSync } from 'node:fs'
import { dirname } from 'node:path'
import type { Writable } from 'node:stream'

export interface VodOptions {
  userAgent: string
  /** Keep reading at most this far ahead of what players asked for. */
  readAheadBytes?: number
  /** A jump this close ahead of the reading position waits for it instead of reopening. */
  waitAheadBytes?: number
  /** How long to keep retrying while the provider refuses a new connection. */
  openPatienceMs?: number
  /** The copy on disk stays under this size: past it, what no player needs soon is given up. */
  cacheMaxBytes?: number
  /** Called before a provider connection is opened: the place to claim the provider's single slot. */
  beforeOpen?: (signal: AbortSignal) => Promise<void>
  /** Called when the provider connection has closed. */
  afterClose?: () => void
  fetch?: typeof fetch
  log?: (message: string) => void
}

/**
 * `status` is an HTTP status where one fits. Two are this module's own: 499, the request was
 * cancelled; 410, the film was closed under the request (another film replaced it, or the source changed).
 */
export class VodError extends Error {
  status: number
  constructor(message: string, status = 502) {
    super(message)
    this.status = status
  }
}

const TYPE_BY_EXT: Record<string, string> = {
  mkv: 'video/x-matroska', mp4: 'video/mp4', m4v: 'video/mp4', avi: 'video/x-msvideo', ts: 'video/mp2t',
  mov: 'video/quicktime', webm: 'video/webm', mpg: 'video/mpeg', mpeg: 'video/mpeg',
}

const MB = 1024 * 1024
/** Bytes copied per step while compacting: small enough that one step never holds up the event loop for long. */
const COPY_STEP = 512 * 1024

/** Sorted, non-overlapping [start, end). */
type Ranges = Array<[number, number]>

interface Reader {
  pos: number
  /** Order of arrival: the request that came last decides where the provider connection reads. */
  seq: number
}

interface Fetcher {
  from: number
  pos: number
  abort: AbortController
  done: Promise<void>
  owner: Reader | null
  /** Waiting because it is a full read-ahead in front of the players: the connection is not needed right now. */
  parked: boolean
}

export class VodFile {
  readonly key: string
  /** Total size in bytes, known after the first answer from the provider. */
  total = -1
  type: string
  bytesFetched = 0
  opens = 0
  private readonly url: string
  private readonly basePath: string
  private cacheFile: string
  private readonly opt: Required<Omit<VodOptions, 'fetch' | 'log' | 'beforeOpen' | 'afterClose'>>
  private readonly keepBehind: number
  private readonly beforeOpen: (signal: AbortSignal) => Promise<void>
  private readonly afterClose: () => void
  private readonly fetchFn: typeof fetch
  private readonly log: (message: string) => void
  private fd: number
  /** Parts of the file that are on disk. */
  private have: Ranges = []
  private readers = new Set<Reader>()
  private fetcher: Fetcher | null = null
  private readerSeq = 0
  private wake = new Set<() => void>()
  private failure: VodError | null = null
  private closed = false
  /**
   * The fresh file the copy is being compacted into, while that runs: `kept` is what it will copy over,
   * `written` what the connection has written into it besides.
   */
  private compaction: { fd: number; path: string; have: Ranges; kept: number; written: number } | null = null
  private generation = 0
  private compactFailed = false
  private overLimitLogged = false
  lastUsed = Date.now()

  constructor(key: string, url: string, ext: string, cacheFile: string, options: VodOptions) {
    this.key = key
    this.url = url
    this.basePath = cacheFile
    this.cacheFile = cacheFile
    this.type = TYPE_BY_EXT[ext.toLowerCase()] ?? 'application/octet-stream'
    const cacheMaxBytes = Math.max(MB, options.cacheMaxBytes ?? 16 * 1024 * MB)
    // A small limit must still leave something to give up: the distances shrink with it.
    this.opt = {
      userAgent: options.userAgent,
      readAheadBytes: Math.min(options.readAheadBytes ?? 96 * MB, Math.floor(cacheMaxBytes / 16)),
      waitAheadBytes: Math.min(options.waitAheadBytes ?? 48 * MB, Math.floor(cacheMaxBytes / 32)),
      openPatienceMs: options.openPatienceMs ?? 12_000,
      cacheMaxBytes,
    }
    this.keepBehind = Math.min(4 * MB, Math.floor(cacheMaxBytes / 64))
    this.fetchFn = options.fetch ?? fetch
    this.log = options.log ?? (() => {})
    this.beforeOpen = options.beforeOpen ?? (async () => {})
    this.afterClose = options.afterClose ?? (() => {})
    mkdirSync(dirname(cacheFile), { recursive: true })
    this.fd = openSync(cacheFile, 'w+')
  }

  get busy(): boolean {
    return this.readers.size > 0
  }

  get connected(): boolean {
    return this.fetcher !== null
  }

  /** The last attempt to read from the provider failed (a new request tries again). */
  get failed(): boolean {
    return this.failure !== null
  }

  /** Bytes of the film on disk: the copy players read from, and the fresh file while a compaction fills it. */
  get onDisk(): number {
    return sum(this.have) + (this.compaction ? sum(this.compaction.have) : 0)
  }

  /** Ends the provider connection; the bytes already on disk stay usable. */
  async pause(): Promise<void> {
    const fetcher = this.fetcher
    if (!fetcher) return
    fetcher.abort.abort()
    await fetcher.done.catch(() => {})
  }

  async close(): Promise<void> {
    if (this.closed) return
    this.closed = true
    const compaction = this.compaction
    this.compaction = null
    await this.pause()
    this.notify()
    closeQuietly(this.fd)
    rmSync(this.cacheFile, { force: true })
    if (compaction) {
      closeQuietly(compaction.fd)
      rmSync(compaction.path, { force: true })
    }
  }

  /** Learns the size of the file (opens the provider connection at the start if needed). */
  async size(signal: AbortSignal): Promise<number> {
    // An earlier failure is not final: a new request tries the provider again.
    if (this.total < 0 && this.failure && !this.fetcher) this.failure = null
    for (;;) {
      if (this.closed) throw new VodError('The film was closed', 410)
      if (this.total >= 0) return this.total
      if (this.failure) throw this.failure
      if (signal.aborted) throw new VodError('The request was cancelled', 499)
      // Somebody is waiting for this film: the idle timer must not pause its connection.
      this.lastUsed = Date.now()
      // The connection can end before the first answer (pushed out, paused): then it is opened again,
      // and what stops that (the slot belongs to another screen) arrives as a failure.
      if (!this.fetcher) this.ensureFetching(0, null)
      await this.progress(signal)
    }
  }

  /** Sends bytes [start, end] to `out`, waiting for the provider where needed. */
  async serve(start: number, end: number, out: Writable, signal: AbortSignal): Promise<void> {
    const reader: Reader = { pos: start, seq: ++this.readerSeq }
    // An earlier failure is not final: a new request tries the provider again.
    if (this.failure && !this.fetcher) this.failure = null
    this.readers.add(reader)
    this.lastUsed = Date.now()
    const buffer = Buffer.allocUnsafe(256 * 1024)
    try {
      while (reader.pos <= end) {
        if (signal.aborted || out.destroyed) return
        // Not a normal end: the response must fail at once instead of stopping short of its length.
        if (this.closed) throw new VodError('The film was closed', 410)
        const available = this.haveUntil(reader.pos)
        if (available > reader.pos) {
          // Looking up what is on disk and reading it happen in one step, so a compaction can never come in between.
          const n = Math.min(buffer.length, available - reader.pos, end + 1 - reader.pos)
          const read = readSync(this.fd, buffer, 0, n, reader.pos)
          if (read <= 0) throw new VodError('The cached part of the film could not be read')
          reader.pos += read
          this.notify() // the reading position moved: the provider connection may read further
          if (!out.write(Buffer.from(buffer.subarray(0, read))) && !out.destroyed) {
            await new Promise<void>((resolve) => {
              const done = () => {
                out.off('drain', done)
                out.off('close', done)
                signal.removeEventListener('abort', done)
                resolve()
              }
              out.once('drain', done)
              out.once('close', done)
              signal.addEventListener('abort', done, { once: true })
            })
          }
          continue
        }
        if (this.failure) throw this.failure
        this.ensureFetching(reader.pos, reader)
        await this.progress(signal)
      }
    } finally {
      this.readers.delete(reader)
      this.lastUsed = Date.now()
      this.notify()
    }
  }

  // --- what is on disk ----------------------------------------------------------

  /** Whether byte `pos` can be sent without asking the provider. */
  has(pos: number): boolean {
    return this.haveUntil(pos) > pos
  }

  /** End of the part on disk that contains `pos`, or `pos` itself when that byte is missing. */
  private haveUntil(pos: number): number {
    for (const [a, b] of this.have) {
      if (pos < a) return pos
      if (pos < b) return b
    }
    return pos
  }

  private write(chunk: Uint8Array, pos: number): void {
    try {
      writeSync(this.fd, chunk, 0, chunk.byteLength, pos)
    } catch (e) {
      throw new VodError(`The film could not be written to disk: ${e instanceof Error ? e.message : String(e)}`, 507)
    }
    this.have = add(this.have, pos, pos + chunk.byteLength)
    const c = this.compaction
    if (!c) return
    // What arrives while the copy is compacted goes into both files: the fresh one must not miss it.
    try {
      writeSync(c.fd, chunk, 0, chunk.byteLength, pos)
      c.have = add(c.have, pos, pos + chunk.byteLength)
      c.written += chunk.byteLength
    } catch (e) {
      // The compacted copy failed, not the film: carry on without it.
      this.compaction = null
      closeQuietly(c.fd)
      rmSync(c.path, { force: true })
      this.giveUpCompacting(e)
    }
  }

  // --- the size limit ---------------------------------------------------------------

  /** What players will need soon: a little behind each of them, and the read-ahead in front. */
  private keepWindows(): Ranges {
    const { readAheadBytes, waitAheadBytes } = this.opt
    let windows: Ranges = []
    for (const r of this.readers) windows = add(windows, Math.max(0, r.pos - this.keepBehind), r.pos + readAheadBytes + waitAheadBytes)
    const f = this.fetcher
    if (f) windows = add(windows, Math.max(f.from, f.pos - readAheadBytes), f.pos + waitAheadBytes)
    return windows
  }

  /** Starts compacting once the copy and the part that would be kept no longer fit under the limit with some room to spare. */
  private maybeCompact(): void {
    if (this.compaction || this.compactFailed || this.closed) return
    const limit = this.opt.cacheMaxBytes
    const used = sum(this.have)
    // Left for the connection to write while the copy is made.
    const room = Math.min(this.opt.readAheadBytes, Math.floor(limit / 8))
    // The kept part is never more than what is on disk: below this nothing can be due yet.
    if (2 * used + room <= limit) return
    const keep = intersect(this.have, this.keepWindows())
    const kept = sum(keep)
    if (used + kept + room <= limit) return
    if (used - kept < limit / 8) {
      // Players need nearly everything on disk (a limit far too small for them): giving up a sliver would only churn.
      if (!this.overLimitLogged) this.log(`vod ${this.key}: the copy is over its size limit but the players need all of it`)
      this.overLimitLogged = true
      return
    }
    void this.compact(keep)
  }

  /**
   * While the copy is being compacted, waits rather than let the two files together pass the limit.
   * The fresh file counts with everything it will hold once copied, not with what it holds so far: the
   * connection can write faster than the copy runs, and the copy still comes on top of what it wrote.
   */
  private async room(bytes: number, signal: AbortSignal): Promise<void> {
    for (let c = this.compaction; c && !signal.aborted; c = this.compaction) {
      if (sum(this.have) + c.kept + c.written + bytes <= this.opt.cacheMaxBytes) return
      await this.progress(signal)
    }
  }

  /** Copies `keep` into a fresh file in small steps, then reads and writes go to that file and the old one is deleted. */
  private async compact(keep: Ranges): Promise<void> {
    const path = this.basePath.replace(/(\.part)?$/, `.${++this.generation}$1`)
    let fd: number
    try {
      fd = openSync(path, 'w+')
    } catch (e) {
      this.giveUpCompacting(e)
      return
    }
    const c = { fd, path, have: [] as Ranges, kept: sum(keep), written: 0 }
    this.compaction = c
    const buffer = Buffer.allocUnsafe(COPY_STEP)
    try {
      for (const [a, b] of keep) {
        for (let pos = a; pos < b; ) {
          // A turn of the event loop between steps: players and the connection carry on meanwhile.
          await new Promise((resolve) => setImmediate(resolve))
          if (this.compaction !== c) return // closed, or the fresh file failed
          const n = readSync(this.fd, buffer, 0, Math.min(COPY_STEP, b - pos), pos)
          if (n <= 0) throw new Error('the copy ended early')
          writeSync(c.fd, buffer, 0, n, pos)
          c.have = add(c.have, pos, pos + n)
          pos += n
        }
      }
      if (this.compaction !== c) return
      // One synchronous step: a reader reads either the old file or the fresh one, never a mix.
      const old = { fd: this.fd, path: this.cacheFile }
      this.fd = c.fd
      this.cacheFile = c.path
      this.have = c.have
      this.compaction = null
      // The connection's stretch now starts where its unbroken part on disk starts; what it wrote
      // before that was given up, and a reader that wants it back must move the connection.
      const f = this.fetcher
      if (f) f.from = Math.max(f.from, this.stretchStart(f.pos))
      closeQuietly(old.fd)
      rmSync(old.path, { force: true })
      this.log(`vod ${this.key}: copy compacted to ${(sum(this.have) / MB).toFixed(1)} MB`)
    } catch (e) {
      if (this.compaction === c) {
        this.compaction = null
        closeQuietly(c.fd)
        rmSync(c.path, { force: true })
      }
      this.giveUpCompacting(e)
    } finally {
      this.notify()
    }
  }

  private giveUpCompacting(e: unknown): void {
    // Without compaction the copy grows as it did before the limit existed; better than failing the film.
    this.compactFailed = true
    this.log(`vod ${this.key}: the copy cannot be compacted: ${e instanceof Error ? e.message : String(e)}`)
  }

  /** Start of the part on disk that ends at or runs through `pos`. */
  private stretchStart(pos: number): number {
    for (const [a, b] of this.have) if (a < pos && pos <= b) return a
    return pos
  }

  // --- the provider connection ------------------------------------------------------

  /** Makes sure the provider connection will deliver byte `pos` soon; moves it when it will not. */
  private ensureFetching(pos: number, reader: Reader | null): void {
    if (this.closed || this.failure) return
    const f = this.fetcher
    if (f && pos >= f.from && pos - f.pos <= this.opt.waitAheadBytes) return // being written, or soon will be
    if (f) {
      // There is one connection. Two requests that want different places would pull it back and forth
      // for ever, each move costing seconds at the provider; so the newest request keeps it while it is
      // reading for it. An older one gets it when the connection only waits for the newest anyway (a full
      // read-ahead on disk in front of it), and must not starve meanwhile.
      if (!reader) return
      const owner = f.owner
      if (owner && owner !== reader && this.readers.has(owner) && owner.seq > reader.seq && !f.parked) return
    }
    const previous = f
    previous?.abort.abort()
    const abort = new AbortController()
    const fetcher: Fetcher = { from: pos, pos, abort, done: Promise.resolve(), owner: reader, parked: false }
    this.fetcher = fetcher
    fetcher.done = (async () => {
      // The provider counts connections: the old one must be gone before the new one opens.
      await previous?.done.catch(() => {})
      try {
        if (abort.signal.aborted) return
        await this.beforeOpen(abort.signal)
        if (abort.signal.aborted) return
        await this.fetchFrom(fetcher)
      } catch (e) {
        if (!abort.signal.aborted) {
          this.failure = e instanceof VodError ? e : new VodError(e instanceof Error ? e.message : String(e))
          this.log(`vod ${this.key}: ${this.failure.message}`)
        }
      } finally {
        if (this.fetcher === fetcher) {
          this.fetcher = null
          this.afterClose()
        }
        this.notify()
      }
    })()
  }

  private async fetchFrom(fetcher: Fetcher): Promise<void> {
    const signal = fetcher.abort.signal
    for (;;) {
      const at = fetcher.pos
      const res = await this.openAt(at, signal)
      this.opens++
      const wrong = this.check(res, at)
      if (wrong) {
        await res.body?.cancel().catch(() => {})
        throw wrong
      }
      const type = res.headers.get('content-type')
      if (type && this.type === 'application/octet-stream') this.type = type
      this.notify()
      try {
        for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
          if (signal.aborted) return
          await this.room(chunk.byteLength, signal)
          if (signal.aborted) return
          this.write(chunk, fetcher.pos)
          fetcher.pos += chunk.byteLength
          this.bytesFetched += chunk.byteLength
          this.notify()
          this.maybeCompact()
          // Do not download the whole film at line speed: stay a bounded distance ahead of the players.
          while (!signal.aborted && fetcher.pos > this.demand(fetcher.from) + this.opt.readAheadBytes) {
            fetcher.parked = true
            await this.progress(signal)
          }
          fetcher.parked = false
          // What follows is on disk already and a long stretch of it: stop here, a later gap reopens on demand.
          if (this.haveUntil(fetcher.pos) - fetcher.pos > this.opt.waitAheadBytes) return
        }
        return
      } catch (e) {
        // The line dropped in the middle of the film: pick it up at the same byte before calling it a
        // failure. Only after it had delivered something since it opened, so this can never go round for ever.
        if (signal.aborted || e instanceof VodError || fetcher.pos === at) throw e
        this.log(`vod ${this.key}: the provider connection dropped at byte ${fetcher.pos} (${e instanceof Error ? e.message : String(e)}), reopening`)
      }
    }
  }

  /** Why an answer from the provider is not this film from byte `at`, or null when it is. */
  private check(res: Response, at: number): VodError | null {
    let size: number
    const range = /bytes\s+(\d+)-(\d+)\/(\d+)/.exec(res.headers.get('content-range') ?? '')
    if (res.status === 206 && range) {
      if (Number(range[1]) !== at) return new VodError('The provider answered with a different part of the file')
      size = Number(range[3])
    } else if (res.status === 200) {
      // A provider without byte ranges always sends from the start, and must say how long the file is.
      if (at !== 0) return new VodError('The provider cannot jump inside this file', 416)
      const length = res.headers.get('content-length')
      if (!length || !/^\d+$/.test(length)) return new VodError('The provider did not say how long the file is')
      size = Number(length)
    } else {
      return new VodError(`The provider answered ${res.status} for this file`)
    }
    // A film does not change its size: an answer that disagrees is some other page, and must not become the film's size.
    if (this.total >= 0 && size !== this.total) return new VodError('The provider answered with a different file')
    this.total = size
    return null
  }

  /** The furthest position a player has reached within the stretch this connection is reading. */
  private demand(from: number): number {
    let furthest = from
    for (const r of this.readers) if (r.pos >= from && r.pos > furthest) furthest = r.pos
    return furthest
  }

  /** Opens the provider at `pos`, waiting out the seconds in which it refuses a new connection. */
  private async openAt(pos: number, signal: AbortSignal): Promise<Response> {
    const started = Date.now()
    let delay = 400
    for (;;) {
      let res: Response
      try {
        res = await this.fetchFn(this.url, {
          headers: { 'user-agent': this.opt.userAgent, accept: '*/*', range: `bytes=${pos}-` },
          signal,
          redirect: 'follow',
        })
      } catch (e) {
        if (signal.aborted) throw e
        if (Date.now() - started > this.opt.openPatienceMs) throw new VodError('The provider could not be reached')
        await sleep(delay, signal)
        continue
      }
      // A page of text with a success status is an error page or a "too many connections" notice, not the film.
      const text = (res.headers.get('content-type') ?? '').startsWith('text/')
      if ((res.status === 200 || res.status === 206) && !text) return res
      await res.body?.cancel().catch(() => {})
      if (res.status === 404 || res.status === 401 || res.status === 416) throw new VodError(`The provider answered ${res.status} for this file`, res.status === 416 ? 416 : 404)
      // 502, 503, 403, 429, or such a page: typically "still counting your previous connection".
      if (Date.now() - started > this.opt.openPatienceMs) throw new VodError(`The provider answered ${res.status}${text ? ' with a page of text' : ''} for this file`)
      await sleep(delay, signal)
      delay = Math.min(1000, delay + 200)
    }
  }

  // --- waiting ----------------------------------------------------------------------

  private notify(): void {
    for (const w of [...this.wake]) w()
  }

  /** Resolves at the next change (new bytes, a failure, a cancelled request), or after a second. */
  private progress(signal: AbortSignal): Promise<void> {
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer)
        this.wake.delete(done)
        signal.removeEventListener('abort', done)
        resolve()
      }
      const timer = setTimeout(done, 1000)
      this.wake.add(done)
      signal.addEventListener('abort', done, { once: true })
    })
  }
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      reject(new VodError('The request was cancelled', 499))
    }
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

function closeQuietly(fd: number): void {
  try {
    closeSync(fd)
  } catch {
    // already closed
  }
}

function sum(ranges: Ranges): number {
  let n = 0
  for (const [a, b] of ranges) n += b - a
  return n
}

/** `ranges` with [start, end) added. */
function add(ranges: Ranges, start: number, end: number): Ranges {
  const merged: Ranges = []
  let s = start
  let e = end
  for (const [a, b] of ranges) {
    if (b < s || a > e) merged.push([a, b])
    else {
      s = Math.min(s, a)
      e = Math.max(e, b)
    }
  }
  merged.push([s, e])
  return merged.sort((x, y) => x[0] - y[0])
}

/** The parts of `a` that are also in `b`. */
function intersect(a: Ranges, b: Ranges): Ranges {
  const out: Ranges = []
  let i = 0
  let j = 0
  while (i < a.length && j < b.length) {
    const s = Math.max(a[i][0], b[j][0])
    const e = Math.min(a[i][1], b[j][1])
    if (s < e) out.push([s, e])
    if (a[i][1] < b[j][1]) i++
    else j++
  }
  return out
}

/** Parses a Range header against a known size. Returns null when it cannot be satisfied. */
export function parseRange(header: string | undefined, total: number): { start: number; end: number; partial: boolean } | null {
  if (!header) return { start: 0, end: total - 1, partial: false }
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim())
  if (!m || (m[1] === '' && m[2] === '')) return { start: 0, end: total - 1, partial: false }
  let start: number
  let end: number
  if (m[1] === '') {
    start = Math.max(0, total - Number(m[2]))
    end = total - 1
  } else {
    start = Number(m[1])
    end = m[2] === '' ? total - 1 : Math.min(Number(m[2]), total - 1)
  }
  if (start >= total || start > end) return null
  return { start, end, partial: true }
}
