// A stand-in for an IPTV panel, for tests: it redirects like the real one, sends a
// burst and then the stream in real time, allows one connection, and can be told
// to stall, drop the line, or serve a film with byte ranges.
import { createServer, type Server, type ServerResponse } from 'node:http'
import { readFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'

export interface FakeProvider {
  base: string
  stats: { connections: number; active: number; maxActive: number; rejected: number; rangeRequests: string[] }
  /** Stop sending for `ms`, then catch up, as the real provider was seen to do. */
  stall(ms: number): void
  /** Cut every open connection. */
  drop(): void
  close(): Promise<void>
  film: Buffer
}

export interface FakeOptions {
  clip?: string
  /** Seconds of stream sent at once when a connection opens. */
  burstSeconds?: number
  /** Playback speed of the feed; above 1 shortens tests. */
  speed?: number
  maxConnections?: number
  clipSeconds?: number
}

export async function startFakeProvider(options: FakeOptions = {}): Promise<FakeProvider> {
  const clip = readFileSync(options.clip ?? new URL('../fixtures/clip-h264.ts', import.meta.url))
  const clipSeconds = options.clipSeconds ?? 30
  const bytesPerSecond = clip.length / clipSeconds
  const speed = options.speed ?? 1
  const burst = options.burstSeconds ?? 4
  const max = options.maxConnections ?? 1
  const t0 = Date.now()
  let stalledUntil = 0
  const open = new Set<ServerResponse>()
  const film = Buffer.alloc(3 * 1024 * 1024)
  for (let i = 0; i < film.length; i++) film[i] = (i * 31 + (i >> 8) * 7) & 0xff
  const stats = { connections: 0, active: 0, maxActive: 0, rejected: 0, rangeRequests: [] as string[] }

  /** Position of the live edge in the (endlessly repeating) clip, in bytes, packet aligned. */
  const edge = () => {
    const bytes = ((Date.now() - t0) / 1000) * speed * bytesPerSecond + burst * bytesPerSecond
    return Math.floor(bytes / 188) * 188
  }
  const slice = (from: number, to: number): Buffer => {
    const parts: Buffer[] = []
    for (let pos = from; pos < to; ) {
      const inClip = pos % clip.length
      const n = Math.min(to - pos, clip.length - inClip)
      parts.push(clip.subarray(inClip, inClip + n))
      pos += n
    }
    return Buffer.concat(parts)
  }

  const server: Server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x')
    if (url.pathname.startsWith('/live/')) {
      // Like the real panel: the public address only redirects to an edge server.
      const name = url.pathname.split('/').pop() ?? ''
      if (name.startsWith('dead')) return void res.writeHead(404).end('not found')
      return void res.writeHead(302, { location: `/edge/${name}?token=${Date.now()}` }).end()
    }
    if (url.pathname.startsWith('/edge/')) {
      if (stats.active >= max) {
        stats.rejected++
        return void res.writeHead(403).end('max connections')
      }
      stats.connections++
      stats.active++
      stats.maxActive = Math.max(stats.maxActive, stats.active)
      open.add(res)
      res.writeHead(200, { 'content-type': 'video/mp2t' })
      // Start at a packet boundary a burst behind the live edge, at the beginning of a clip second (a keyframe).
      const secondBytes = Math.floor(bytesPerSecond / 188) * 188
      let sent = Math.max(0, Math.floor((edge() - burst * bytesPerSecond) / secondBytes) * secondBytes)
      const timer = setInterval(() => {
        if (Date.now() < stalledUntil) return
        const to = edge()
        if (to > sent) {
          res.write(slice(sent, to))
          sent = to
        }
      }, 20)
      res.on('close', () => {
        clearInterval(timer)
        open.delete(res)
        stats.active--
      })
      return
    }
    if (url.pathname.startsWith('/movie/')) {
      const range = req.headers.range
      stats.rangeRequests.push(range ?? '')
      if (!range) return void res.writeHead(200, { 'content-type': 'video/x-matroska', 'content-length': film.length, 'accept-ranges': 'bytes' }).end(film)
      const m = /bytes=(\d*)-(\d*)/.exec(range)
      const start = m && m[1] ? Number(m[1]) : 0
      const end = m && m[2] ? Math.min(Number(m[2]), film.length - 1) : film.length - 1
      if (start >= film.length) return void res.writeHead(416, { 'content-range': `bytes */${film.length}` }).end()
      res.writeHead(206, {
        'content-type': 'video/x-matroska',
        'content-length': end - start + 1,
        'content-range': `bytes ${start}-${end}/${film.length}`,
        'accept-ranges': 'bytes',
      })
      return void res.end(film.subarray(start, end + 1))
    }
    res.writeHead(404).end()
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const port = (server.address() as AddressInfo).port
  return {
    base: `http://127.0.0.1:${port}`,
    stats,
    film,
    stall: (ms) => { stalledUntil = Date.now() + ms },
    drop: () => { for (const res of open) res.destroy() },
    close: () => new Promise((r) => { for (const res of open) res.destroy(); server.close(() => r()); server.closeAllConnections() }),
  }
}
