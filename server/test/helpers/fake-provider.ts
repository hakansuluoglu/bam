// A stand-in for an IPTV panel, for tests: it redirects as Xtream-family panels do, sends a
// burst and then the stream in real time, allows one connection, and can be told
// to stall, drop the line, or serve a film with byte ranges.
import { type ChildProcess, spawn } from 'node:child_process'
import { createServer, type Server, type ServerResponse } from 'node:http'
import { readFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { fakeGuide, fakeProgrammes } from './fake-guide.ts'

export interface FakeProvider {
  base: string
  stats: { connections: number; active: number; maxActive: number; rejected: number; rangeRequests: string[]; filmOpens: number; filmRefused: number }
  /** Stop sending for `ms`, then catch up, as panels can do. */
  stall(ms: number): void
  /** Cut every open connection. */
  drop(): void
  /** Refuse new live connections for `ms` (the panel is down). */
  refuse(ms: number): void
  close(): Promise<void>
  film: Buffer
  /**
   * The programme guide (xmltv.php, see fake-guide.ts): how often it was asked for. Set `fail` to a
   * status to refuse it (the panel is down), `xml` to send other text instead of the made-up guide.
   */
  guide: { requests: number; fail: number | null; xml: string | null }
}

export interface FakeOptions {
  clip?: string
  /** Seconds of stream sent at once when a connection opens. */
  burstSeconds?: number
  /** Playback speed of the feed; above 1 shortens tests. */
  speed?: number
  maxConnections?: number
  clipSeconds?: number
  /** After any connection closes, film requests are refused (502) for this long, as some panels do. */
  filmCooldownMs?: number
  /** Film download speed in bytes per second. */
  filmBytesPerSecond?: number
  filmSize?: number
  /** A real video file to serve as every film and episode (instead of made-up bytes). */
  filmFile?: string
  /** What the panel's JSON API lists (account `demo` / `demo`; any other name is refused). */
  catalog?: FakeCatalog
  /**
   * Live channels come from a running encoder instead of the repeating clip: an endless test
   * picture with a clock and a tone, with timestamps that never jump. For watching in a browser.
   */
  encoder?: { ffmpeg?: string; width?: number; height?: number; fps?: number }
  /** Port to listen on (default: any free one). */
  port?: number
  /**
   * The moment the made-up guide is laid out around (default: when the panel starts, laid out again
   * once that is 12 hours past, so a demo left running keeps a day to show).
   */
  guideAt?: number
}

/** The catalog's own shape (see catalog/store.ts), which the fake turns back into panel answers. */
export interface FakeCatalog {
  groups: Array<{ id: string; kind: string; name: string }>
  live: Array<{ id: number; name: string; groupId: string; logo: string; epgId: string | null }>
  movies: Array<{ id: number; name: string; year: string; poster: string; groupId: string; ext: string; rating: number; plot: string; genre: string; added: number }>
  series: Array<{ id: number; name: string; year: string; poster: string; backdrop: string; groupId: string; rating: number; plot: string; genre: string; added: number }>
}

const b64 = (text: string) => Buffer.from(text, 'utf8').toString('base64')

function panelAnswer(catalog: FakeCatalog, params: URLSearchParams, guideAt: number): unknown {
  const cats = (kind: string) => catalog.groups.filter((g) => g.kind === kind).map((g) => ({ category_id: g.id, category_name: g.name, parent_id: 0 }))
  switch (params.get('action')) {
    case null:
    case '':
      return {
        user_info: {
          auth: 1, status: 'Active', exp_date: String(Math.floor(Date.now() / 1000) + 200 * 86400), max_connections: '1', active_cons: '0',
          allowed_output_formats: ['m3u8', 'ts'],
        },
        server_info: { xui: true, version: '1.0.0', timezone: 'Europe/Istanbul' },
      }
    case 'get_live_categories': return cats('live')
    case 'get_vod_categories': return cats('movie')
    case 'get_series_categories': return cats('series')
    case 'get_live_streams':
      return catalog.live.map((e, i) => ({
        num: i + 1, name: e.name, stream_id: e.id, stream_icon: e.logo, epg_channel_id: e.epgId, category_id: e.groupId, tv_archive: 0, tv_archive_duration: 0,
      }))
    case 'get_vod_streams':
      return catalog.movies.map((m, i) => ({
        num: i + 1, name: m.year ? `${m.name} (${m.year})` : m.name, stream_id: m.id, stream_icon: m.poster, category_id: m.groupId,
        container_extension: m.ext, rating: m.rating, year: m.year || null, plot: m.plot, genre: m.genre, added: String(m.added),
      }))
    case 'get_series':
      return catalog.series.map((x, i) => ({
        num: i + 1, name: x.name, series_id: x.id, cover: x.poster, category_id: x.groupId, plot: x.plot, genre: x.genre, rating: x.rating,
        year: x.year || null, backdrop_path: x.backdrop ? [x.backdrop] : [], last_modified: String(x.added),
      }))
    case 'get_series_info': {
      const id = Number(params.get('series_id'))
      const episodes: Record<string, unknown[]> = {}
      for (let season = 1; season <= 1 + (id % 3); season++) {
        episodes[String(season)] = Array.from({ length: 6 + (id % 5) }, (_, i) => ({
          id: String(id * 1000 + season * 100 + i + 1), episode_num: i + 1, title: `${i + 1}. Bölüm`, container_extension: 'mp4', season,
          info: { duration_secs: 2400 + ((id + i) % 9) * 120, movie_image: '', plot: '' },
        }))
      }
      return { info: {}, episodes }
    }
    case 'get_short_epg': {
      const entry = catalog.live.find((e) => e.id === Number(params.get('stream_id')))
      if (!entry?.epgId) return { epg_listings: [] }
      // A channel of the made-up guide answers from it, so the two never disagree.
      const own = fakeProgrammes(guideAt).filter((p) => p.channel === entry.epgId && p.stop > Date.now())
      if (own.length > 0) {
        return {
          epg_listings: own.slice(0, Number(params.get('limit')) || 4).map((p) => ({
            title: b64(p.title), description: b64(p.desc), start_timestamp: p.start / 1000, stop_timestamp: p.stop / 1000,
          })),
        }
      }
      const hour = Math.floor(Date.now() / 3_600_000) * 3600
      const titles = ['Ana Haber', 'Maç Önü', 'Canlı Yayın', 'Maç Sonu', 'Gece Kuşağı', 'Belgesel']
      return {
        epg_listings: titles.map((title, i) => ({
          title: b64(title), description: b64(`${entry.name} yayın akışı`), start_timestamp: hour + i * 3600, stop_timestamp: hour + (i + 1) * 3600,
        })),
      }
    }
    default:
      return []
  }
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
  let refuseUntil = 0
  const open = new Set<ServerResponse>()
  const film = options.filmFile ? readFileSync(options.filmFile) : Buffer.alloc(options.filmSize ?? 3 * 1024 * 1024)
  let lastClose = 0
  if (!options.filmFile) for (let i = 0; i < film.length; i++) film[i] = (i * 31 + (i >> 8) * 7) & 0xff
  const encoders = new Set<ChildProcess>()
  const stats = { connections: 0, active: 0, maxActive: 0, rejected: 0, rangeRequests: [] as string[], filmOpens: 0, filmRefused: 0 }
  const guide = { requests: 0, fail: null as number | null, xml: null as string | null }
  let guideBuiltAt = options.guideAt ?? Date.now()
  const guideAt = () => {
    if (options.guideAt === undefined && Date.now() - guideBuiltAt > 12 * 3600_000) guideBuiltAt = Date.now()
    return guideBuiltAt
  }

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
    if (url.pathname === '/player_api.php' && options.catalog) {
      const ok = url.searchParams.get('username') === 'demo' && url.searchParams.get('password') === 'demo'
      res.writeHead(200, { 'content-type': 'application/json' })
      return void res.end(JSON.stringify(ok ? panelAnswer(options.catalog, url.searchParams, guideAt()) : { user_info: { auth: 0 } }))
    }
    if (url.pathname === '/xmltv.php' && options.catalog) {
      guide.requests++
      const ok = url.searchParams.get('username') === 'demo' && url.searchParams.get('password') === 'demo'
      if (!ok) return void res.writeHead(401).end()
      if (guide.fail) return void res.writeHead(guide.fail, { 'content-type': 'text/html' }).end('<html>down</html>')
      res.writeHead(200, { 'content-type': 'application/xml; charset=utf-8' })
      return void res.end(guide.xml ?? fakeGuide(guideAt()))
    }
    if (url.pathname.startsWith('/live/')) {
      // As panels of this family do: the public address only redirects to an edge server.
      const name = url.pathname.split('/').pop() ?? ''
      if (name.startsWith('dead') || /404\.\w+$/.test(name)) return void res.writeHead(404).end('not found')
      return void res.writeHead(302, { location: `/edge/${name}?token=${Date.now()}` }).end()
    }
    if (url.pathname.startsWith('/edge/')) {
      if (Date.now() < refuseUntil) return void res.writeHead(503).end('down')
      if (stats.active >= max) {
        stats.rejected++
        return void res.writeHead(403).end('max connections')
      }
      stats.connections++
      stats.active++
      stats.maxActive = Math.max(stats.maxActive, stats.active)
      open.add(res)
      res.writeHead(200, { 'content-type': 'video/mp2t' })
      if (options.encoder) {
        const { ffmpeg = 'ffmpeg', width = 1280, height = 720, fps = 25 } = options.encoder
        // Each channel gets its own tone, so a channel change can be heard as well as seen.
        const tone = 220 + (Number(/(\d+)/.exec(url.pathname)?.[1] ?? 0) % 12) * 40
        const child = spawn(ffmpeg, [
          '-hide_banner', '-loglevel', 'error', '-readrate', '1', '-readrate_initial_burst', String(burst),
          '-f', 'lavfi', '-i', `testsrc2=size=${width}x${height}:rate=${fps}`, '-f', 'lavfi', '-i', `sine=frequency=${tone}:sample_rate=48000`,
          '-c:v', 'libx264', '-preset', 'ultrafast', '-tune', 'zerolatency', '-pix_fmt', 'yuv420p', '-g', String(fps), '-b:v', '2500k',
          '-c:a', 'aac', '-b:a', '128k', '-ac', '2', '-f', 'mpegts', 'pipe:1',
        ], { stdio: ['ignore', 'pipe', 'ignore'] })
        encoders.add(child)
        child.stdout!.on('data', (chunk: Buffer) => {
          if (Date.now() >= stalledUntil) res.write(chunk)
        })
        child.once('exit', () => {
          encoders.delete(child)
          res.end()
        })
        res.on('close', () => {
          child.kill('SIGKILL')
          open.delete(res)
          stats.active--
          lastClose = Date.now()
        })
        return
      }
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
        lastClose = Date.now()
      })
      return
    }
    if (url.pathname.startsWith('/movie/') || url.pathname.startsWith('/series/')) {
      const range = req.headers.range
      stats.rangeRequests.push(range ?? '')
      if (stats.active >= max || Date.now() - lastClose < (options.filmCooldownMs ?? 0)) {
        stats.filmRefused++
        return void res.writeHead(502, { 'content-type': 'text/html' }).end('<html>502</html>')
      }
      const m = /bytes=(\d*)-(\d*)/.exec(range ?? '')
      const start = m && m[1] ? Number(m[1]) : 0
      const end = m && m[2] ? Math.min(Number(m[2]), film.length - 1) : film.length - 1
      if (start >= film.length) return void res.writeHead(416, { 'content-range': `bytes */${film.length}` }).end()
      stats.filmOpens++
      stats.active++
      stats.maxActive = Math.max(stats.maxActive, stats.active)
      open.add(res)
      res.writeHead(range ? 206 : 200, {
        'content-type': options.filmFile ? 'video/mp4' : 'video/x-matroska',
        'content-length': end - start + 1,
        ...(range ? { 'content-range': `bytes ${start}-${end}/${film.length}` } : {}),
        'accept-ranges': 'bytes',
      })
      // Sent in pieces at a bounded speed, so a test can cut the connection half-way.
      const perTick = Math.max(1024, Math.floor((options.filmBytesPerSecond ?? 50 * 1024 * 1024) / 100))
      let pos = start
      const timer = setInterval(() => {
        if (res.writableNeedDrain) return
        const to = Math.min(end + 1, pos + perTick)
        res.write(film.subarray(pos, to))
        pos = to
        if (pos > end) {
          clearInterval(timer)
          res.end()
        }
      }, 10)
      res.on('close', () => {
        clearInterval(timer)
        open.delete(res)
        stats.active--
        lastClose = Date.now()
      })
      return
    }
    res.writeHead(404).end()
  })
  await new Promise<void>((r) => server.listen(options.port ?? 0, '127.0.0.1', r))
  const port = (server.address() as AddressInfo).port
  return {
    base: `http://127.0.0.1:${port}`,
    stats,
    film,
    guide,
    stall: (ms) => { stalledUntil = Date.now() + ms },
    drop: () => { for (const res of open) res.destroy() },
    refuse: (ms) => { refuseUntil = Date.now() + ms },
    close: () => new Promise((r) => { for (const res of open) res.destroy(); server.close(() => r()); server.closeAllConnections() }),
  }
}
