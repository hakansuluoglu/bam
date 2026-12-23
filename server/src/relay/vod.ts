// Films and episodes. Players open, seek and probe a file with many byte-range
// requests in quick succession. This provider allows one connection and refuses
// a new one for a few seconds after the previous closed, so passing each request
// through would stall or fail. Instead one provider connection reads forward into
// a file on disk, players are served from that file, and the connection is moved
// only when a player really jumps somewhere that is not on disk yet.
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
  /** Called before a provider connection is opened: the place to claim the provider's single slot. */
  beforeOpen?: () => Promise<void>
  /** Called when the provider connection has closed. */
  afterClose?: () => void
  fetch?: typeof fetch
  log?: (message: string) => void
}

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

interface Reader {
  pos: number
  /** Order of arrival: the request that came last decides where the provider connection reads. */
  seq: number
}

export class VodFile {
  readonly key: string
  /** Total size in bytes, known after the first answer from the provider. */
  total = -1
  type: string
  bytesFetched = 0
  opens = 0
  private readonly url: string
  private readonly cacheFile: string
  private readonly opt: Required<Omit<VodOptions, 'fetch' | 'log' | 'beforeOpen' | 'afterClose'>>
  private readonly beforeOpen: () => Promise<void>
  private readonly afterClose: () => void
  private readonly fetchFn: typeof fetch
  private readonly log: (message: string) => void
  private fd: number
  /** Parts of the file that are on disk: sorted, non-overlapping [start, end). */
  private have: Array<[number, number]> = []
  private readers = new Set<Reader>()
  private fetcher: { from: number; pos: number; abort: AbortController; done: Promise<void>; owner: Reader | null } | null = null
  private readerSeq = 0
  private wake = new Set<() => void>()
  private failure: VodError | null = null
  private closed = false
  lastUsed = Date.now()

  constructor(key: string, url: string, ext: string, cacheFile: string, options: VodOptions) {
    this.key = key
    this.url = url
    this.cacheFile = cacheFile
    this.type = TYPE_BY_EXT[ext.toLowerCase()] ?? 'application/octet-stream'
    this.opt = {
      userAgent: options.userAgent,
      readAheadBytes: options.readAheadBytes ?? 96 * 1024 * 1024,
      waitAheadBytes: options.waitAheadBytes ?? 48 * 1024 * 1024,
      openPatienceMs: options.openPatienceMs ?? 12_000,
    }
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
    await this.pause()
    this.notify()
    try {
      closeSync(this.fd)
    } catch {
      // already closed
    }
    rmSync(this.cacheFile, { force: true })
  }

  /** Learns the size of the file (opens the provider connection at the start if needed). */
  async size(signal: AbortSignal): Promise<number> {
    if (this.total >= 0) return this.total
    // An earlier failure is not final: a new request tries the provider again.
    if (this.failure && !this.fetcher) this.failure = null
    this.ensureFetching(0, null)
    while (this.total < 0) {
      if (this.failure) throw this.failure
      if (this.closed || signal.aborted) throw new VodError('The request was cancelled', 499)
      await this.progress(signal)
    }
    return this.total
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
        if (signal.aborted || this.closed) return
        const available = this.haveUntil(reader.pos)
        if (available > reader.pos) {
          const n = Math.min(buffer.length, available - reader.pos, end + 1 - reader.pos)
          const read = readSync(this.fd, buffer, 0, n, reader.pos)
          if (read <= 0) throw new VodError('The cached part of the film could not be read')
          reader.pos += read
          this.notify() // the reading position moved: the provider connection may read further
          if (!out.write(Buffer.from(buffer.subarray(0, read)))) {
            await new Promise<void>((resolve) => {
              const done = () => {
                out.off('drain', done)
                signal.removeEventListener('abort', done)
                resolve()
              }
              out.once('drain', done)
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

  private add(start: number, end: number): void {
    const merged: Array<[number, number]> = []
    let s = start
    let e = end
    for (const [a, b] of this.have) {
      if (b < s || a > e) merged.push([a, b])
      else {
        s = Math.min(s, a)
        e = Math.max(e, b)
      }
    }
    merged.push([s, e])
    this.have = merged.sort((x, y) => x[0] - y[0])
  }

  // --- the provider connection ------------------------------------------------------

  /** Makes sure the provider connection will deliver byte `pos` soon; moves it when it will not. */
  private ensureFetching(pos: number, reader: Reader | null): void {
    if (this.closed || this.failure) return
    const f = this.fetcher
    if (f && pos >= f.pos && pos - f.pos <= this.opt.waitAheadBytes) return
    if (f && pos >= f.from && pos < f.pos) return // being written right now
    if (f) {
      // There is one connection. Two requests that want different places would pull it back and forth
      // for ever, each move costing seconds at the provider; so the newest request keeps it until it is
      // done, and an older one waits its turn.
      if (!reader) return
      if (f.owner && f.owner !== reader && this.readers.has(f.owner) && f.owner.seq > reader.seq) return
    }
    const previous = f
    previous?.abort.abort()
    const abort = new AbortController()
    const fetcher = { from: pos, pos, abort, done: Promise.resolve(), owner: reader }
    this.fetcher = fetcher
    fetcher.done = (async () => {
      // The provider counts connections: the old one must be gone before the new one opens.
      await previous?.done.catch(() => {})
      try {
        if (abort.signal.aborted) return
        await this.beforeOpen()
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

  private async fetchFrom(fetcher: { from: number; pos: number; abort: AbortController }): Promise<void> {
    const signal = fetcher.abort.signal
    const res = await this.openAt(fetcher.pos, signal)
    this.opens++
    const range = /bytes\s+(\d+)-(\d+)\/(\d+)/.exec(res.headers.get('content-range') ?? '')
    if (res.status === 206 && range) {
      this.total = Number(range[3])
      if (Number(range[1]) !== fetcher.pos) throw new VodError('The provider answered with a different part of the file')
    } else if (res.status === 200) {
      // A provider without byte ranges always sends from the start.
      this.total = Number(res.headers.get('content-length') ?? -1)
      if (fetcher.pos !== 0) throw new VodError('The provider cannot jump inside this file', 416)
    } else {
      throw new VodError(`The provider answered ${res.status} for this file`)
    }
    const type = res.headers.get('content-type')
    if (type && this.type === 'application/octet-stream' && !type.startsWith('text/')) this.type = type
    this.notify()
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      if (signal.aborted) return
      writeSync(this.fd, chunk, 0, chunk.byteLength, fetcher.pos)
      this.add(fetcher.pos, fetcher.pos + chunk.byteLength)
      fetcher.pos += chunk.byteLength
      this.bytesFetched += chunk.byteLength
      this.notify()
      // Do not download the whole film at line speed: stay a bounded distance ahead of the players.
      while (!signal.aborted && fetcher.pos > this.demand(fetcher.from) + this.opt.readAheadBytes) {
        await this.progress(signal)
      }
      // What follows is on disk already and a long stretch of it: stop here, a later gap reopens on demand.
      if (this.haveUntil(fetcher.pos) - fetcher.pos > this.opt.waitAheadBytes) return
    }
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
      if (res.status === 200 || res.status === 206) return res
      await res.body?.cancel().catch(() => {})
      if (res.status === 404 || res.status === 401 || res.status === 416) throw new VodError(`The provider answered ${res.status} for this file`, res.status === 416 ? 416 : 404)
      // 502, 503, 403, 429: typically "still counting your previous connection".
      if (Date.now() - started > this.opt.openPatienceMs) throw new VodError(`The provider answered ${res.status} for this file`)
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
