// The HTTP face of the server: the JSON API the screens and the voice assistant use,
// the stream endpoints, and the web interface's files.
import { createHash } from 'node:crypto'
import { createReadStream, existsSync, mkdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { readdir, stat } from 'node:fs/promises'
import { type IncomingMessage, type Server, type ServerResponse, createServer } from 'node:http'
import { extname, join, normalize, sep } from 'node:path'
import { pipeline } from 'node:stream'
import type { Catalog, Channel, Movie, Series, Variant } from '../catalog/store.ts'
import { DEFAULT_VARIANT_ORDER, variantRank } from '../catalog/resolve.ts'
import { fold, numberWordsToDigits, tokenize } from '../catalog/text.ts'
import type { Hub, PlayItem, Target } from '../control/hub.ts'
import type { ProviderHolder } from '../provider/holder.ts'
import { USER_AGENT } from '../provider/xtream.ts'
import { LiveError } from '../relay/live.ts'
import { TakenError, type Who } from '../relay/manager.ts'
import type { WebosInstaller } from '../tv/webos.ts'
import type { Relay } from '../relay/manager.ts'
import type { State } from '../state.ts'
import { Today } from '../today/today.ts'

export interface AppDeps {
  state: State
  catalog: Catalog
  hub: Hub
  relay: Relay
  provider: ProviderHolder
  /** Built web interface, if present. */
  webDir: string
  dataDir: string
  /** Cached pictures (default: inside dataDir). */
  imgDir?: string
  /** Most bytes the cached pictures may take (default 300 MB). */
  imageCacheBytes?: number
  /** Never fetch a picture: serve what is kept, answer "missing" otherwise (the demo server, which holds real addresses). */
  picturesFromCacheOnly?: boolean
  /** Installs the app on an LG television. */
  tv: WebosInstaller
  /** Bugün, the day's sports events (made here, keeping today.json in dataDir, when not given). */
  today?: Today
  /** How devices at home reach this server (`http://192.168.1.10:8780`), when the operator set it. */
  addresses: string[]
  /** Extra host names this server may be asked for (a private domain in front of it). */
  allowedHosts?: string[]
  /** What a play token must start with to count as a person's decision (see State.tokenKey). Empty: every token counts. */
  tokenKey?: string
  /** Name of the TV app, as the voice assistant must say it to the TV. */
  appName: string
  version: string
  log: (message: string) => void
}

class HttpError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.map': 'application/json',
  '.m3u8': 'application/vnd.apple.mpegurl', '.m4s': 'video/iso.segment', '.mp4': 'video/mp4', '.ts': 'video/mp2t',
  '.webmanifest': 'application/manifest+json',
}

function send(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  const text = JSON.stringify(body)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    ...headers,
  })
  res.end(text)
}

/** Sends a file; the file is closed when the receiver goes away early (a plain pipe would leave it open). */
function sendFile(path: string, res: ServerResponse): void {
  pipeline(createReadStream(path), res, () => {})
}

const IMAGE_MAX = 8 * 1024 * 1024
/** The picture folder's limit: the memory card is shared with the films and with other services. */
const IMAGE_CACHE_MAX = 300 * 1024 * 1024

/**
 * The picture folder, kept under a size limit: past it, the pictures used longest ago are deleted (they
 * are fetched again when next needed). The folder is read once, in the background; after that an index
 * in memory knows each picture's size and when it was last used.
 */
class PictureCache {
  private readonly dir: string
  private readonly max: number
  /** Least recently used first. */
  private index = new Map<string, { size: number; touched: number }>()
  private total = 0
  private scan: Promise<void> | null = null
  private scanned = false
  private trimming = false
  /** The picture kept or asked for last: a trim never deletes it. */
  private last = ''

  constructor(dir: string, max: number) {
    this.dir = dir
    this.max = max
  }

  /** A kept picture and its type, marked as just used; null when there is none. */
  open(name: string): { file: string; type: string } | null {
    this.load()
    const file = join(this.dir, name)
    let type: string
    let size: number
    try {
      type = readFileSync(`${file}.type`, 'utf8')
      size = statSync(file).size
    } catch {
      // Half of it went missing (deleted by hand, or a deletion that failed halfway): fetched again.
      if (this.index.has(name)) this.drop(name)
      return null
    }
    if (!type.startsWith('image/')) return null
    const entry = this.index.get(name) ?? { size: size + type.length, touched: 0 }
    if (!this.index.has(name)) this.total += entry.size
    this.index.delete(name)
    this.index.set(name, entry)
    this.last = name
    // The file's time carries the order across a restart; once a day per picture is enough and spares the card.
    const now = Date.now()
    if (now - entry.touched > 86_400_000) {
      entry.touched = now
      try {
        utimesSync(file, now / 1000, now / 1000)
      } catch {
        // only the order after a restart suffers
      }
    }
    return { file, type }
  }

  /** Keeps a picture, then makes room. A full card only means the picture is fetched again next time. */
  put(name: string, data: Buffer, type: string): void {
    this.load()
    const file = join(this.dir, name)
    try {
      mkdirSync(this.dir, { recursive: true })
      writeFileSync(file, data)
      writeFileSync(`${file}.type`, type)
    } catch {
      this.drop(name)
      return
    }
    const old = this.index.get(name)
    if (old) this.total -= old.size
    this.index.delete(name)
    this.index.set(name, { size: data.length + type.length, touched: Date.now() })
    this.total += data.length + type.length
    this.last = name
    this.trim()
  }

  /**
   * Forgets a picture and deletes its files. Forgetting comes first and always happens, so that a file
   * that cannot be deleted now cannot stop a trim; the folder's next reading (after a restart) finds it
   * again and it is tried again then.
   */
  private drop(name: string): void {
    const entry = this.index.get(name)
    if (entry) this.total -= entry.size
    this.index.delete(name)
    const file = join(this.dir, name)
    try {
      rmSync(file, { force: true })
      rmSync(`${file}.type`, { force: true })
    } catch {
      // see above
    }
  }

  /**
   * Down to nine tenths of the limit, so that not every new picture costs a deletion. The streams run in
   * this same process and wait while a file is deleted, so a large backlog (a folder filled before there
   * was a limit, thousands of pictures) is deleted a few at a time with a pause between, never in one go.
   * Each picture is forgotten and deleted in one step, so one asked for or kept again meanwhile is safe.
   */
  private trim(): void {
    if (this.trimming || !this.scanned || this.total <= this.max) return
    this.trimming = true
    const step = () => {
      let more = false
      try {
        let deleted = 0
        for (const name of this.index.keys()) {
          if (deleted === 20 || this.total <= this.max * 0.9) break
          if (name === this.last) continue
          this.drop(name)
          deleted++
        }
        more = deleted === 20 && this.total > this.max * 0.9
      } finally {
        if (more) setImmediate(step)
        else this.trimming = false
      }
    }
    step()
  }

  /** Learns what the folder already holds, reading it a file at a time so that a large folder holds up nothing. */
  private load(): void {
    this.scan ??= (async () => {
      const found = new Map<string, { size: number; touched: number }>()
      try {
        for (const file of await readdir(this.dir)) {
          const name = file.endsWith('.type') ? file.slice(0, -5) : file
          if (!/^[0-9a-f]{40}$/.test(name)) continue
          try {
            const s = await stat(join(this.dir, file))
            const entry = found.get(name) ?? { size: 0, touched: 0 }
            entry.size += s.size
            if (file === name) entry.touched = s.mtimeMs
            found.set(name, entry)
          } catch {
            // deleted meanwhile
          }
        }
      } catch {
        // no folder yet
      }
      // Whatever was used or kept since the start is newer than anything found on disk.
      const merged = new Map([...found].filter(([name]) => !this.index.has(name)).sort((a, b) => a[1].touched - b[1].touched))
      for (const [name, entry] of this.index) merged.set(name, entry)
      this.index = merged
      this.total = 0
      for (const entry of merged.values()) this.total += entry.size
      this.scanned = true
      this.trim()
    })().catch(() => {})
  }
}

async function readJson(req: IncomingMessage): Promise<Record<string, any>> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > 64 * 1024) throw new HttpError(413, 'İstek çok büyük')
    chunks.push(chunk as Buffer)
  }
  if (chunks.length === 0) return {}
  const text = Buffer.concat(chunks).toString('utf8')
  // A form post (the plain setup page) is accepted as well as JSON.
  if ((req.headers['content-type'] ?? '').includes('application/x-www-form-urlencoded')) {
    return Object.fromEntries(new URLSearchParams(text))
  }
  try {
    const value = JSON.parse(text)
    return value && typeof value === 'object' ? value : {}
  } catch {
    throw new HttpError(400, 'İstek anlaşılamadı')
  }
}

export function createApp(deps: AppDeps): Server {
  const { state, catalog, hub, relay, provider, log } = deps
  const today = deps.today ?? new Today({ file: join(deps.dataDir, 'today.json'), catalog, fetchGuide: () => provider.guide(), log })
  const imgDir = deps.imgDir ?? join(deps.dataDir, 'img')
  const seriesCache = new Map<number, { at: number; info: any; failed?: string }>()
  const epgCache = new Map<number, { at: number; value: unknown }>()

  // Guide and episode lookups are calls to the provider with the household's account. However many
  // screens ask, at most two run at a time and one lookup serves everyone asking for the same thing:
  // accounts get suspended for hammering the panel.
  const lookups = new Map<string, Promise<unknown>>()
  let lookupsRunning = 0
  const lookupWaiters: Array<() => void> = []
  const lookup = <T>(key: string, job: () => Promise<T>): Promise<T> => {
    const running = lookups.get(key)
    if (running) return running as Promise<T>
    const run = (async () => {
      if (lookupsRunning >= 2) await new Promise<void>((resolve) => lookupWaiters.push(resolve))
      lookupsRunning++
      try {
        return await job()
      } finally {
        lookupsRunning--
        lookups.delete(key)
        lookupWaiters.shift()?.()
      }
    })()
    lookups.set(key, run)
    return run
  }
  const imageMisses = new Map<string, number>()
  const pictureCache = new PictureCache(imgDir, deps.imageCacheBytes ?? IMAGE_CACHE_MAX)

  /** The picture addresses the catalogue names, and the hosts they are on; rebuilt when the catalogue changes. */
  let pictures: { urls: Set<string>; hosts: Set<string>; for: number } | null = null
  const catalogPictures = () => {
    if (pictures && pictures.for === catalog.data.syncedAt) return pictures
    const urls = new Set<string>()
    const hosts = new Set<string>()
    const add = (u: string) => {
      if (!u) return
      try {
        hosts.add(new URL(u).host)
        urls.add(u)
      } catch {
        // not a link
      }
    }
    for (const e of catalog.data.live) add(e.logo)
    for (const m of catalog.data.movies) add(m.poster)
    for (const s of catalog.data.series) { add(s.poster); add(s.backdrop) }
    return (pictures = { urls, hosts, for: catalog.data.syncedAt })
  }
  /** Pictures handed to a screen that the catalogue does not name (episode stills), the newest last. */
  const handedOut = new Set<string>()

  // --- views: what the screens receive -----------------------------------------------

  const img = (url: string): string => {
    if (!url || !/^https?:\/\//.test(url)) return ''
    if (!catalogPictures().urls.has(url)) {
      handedOut.delete(url)
      handedOut.add(url)
      if (handedOut.size > 5000) handedOut.delete(handedOut.values().next().value as string)
    }
    return `/img?u=${encodeURIComponent(url)}`
  }
  const order = () => state.data.settings.variantOrder ?? DEFAULT_VARIANT_ORDER

  /** Versions of a channel, the one to play by default first. */
  const ranked = (channel: Channel): Variant[] =>
    [...channel.variants].sort((a, b) => variantRank(a.tags, order()) - variantRank(b.tags, order()))

  const preferredOf = (channel: Channel): number => {
    const sticky = state.data.preferred[channel.id]
    if (sticky && channel.variants.some((v) => v.id === sticky)) return sticky
    const avoid = relay.avoid()
    const list = ranked(channel)
    return (list.find((v) => !avoid.has(v.id)) ?? list[0]).id
  }

  const channelView = (channel: Channel) => {
    const resting = relay.avoid()
    return {
      id: channel.id,
      name: channel.name,
      remark: channel.remark,
      country: channel.country,
      logo: img(channel.logo),
      groups: channel.groups,
      favorite: state.data.favorites.live.includes(channel.id),
      preferred: preferredOf(channel),
      variants: ranked(channel).map((v) => ({
        id: v.id, label: v.label, tags: v.tags, resting: resting.has(v.id), measured: measuredView(v.id),
      })),
    }
  }

  /** What a version turned out to be. A rate of 0 was never a measurement: it says "not known yet". */
  const measuredView = (entryId: number) => {
    const m = state.data.measured[String(entryId)]
    return m ? { ...m, mbps: m.mbps > 0 ? m.mbps : null } : null
  }

  const movieView = (m: Movie) => ({
    id: m.id, name: m.name, year: m.year, poster: img(m.poster), group: m.groupId, ext: m.ext, rating: m.rating,
    plot: m.plot, genre: m.genre, favorite: state.data.favorites.movie.includes(m.id),
    resume: state.data.recents.find((r) => r.kind === 'movie' && r.id === String(m.id))?.position ?? 0,
  })

  const seriesView = (s: Series) => ({
    id: s.id, name: s.name, year: s.year, poster: img(s.poster), backdrop: img(s.backdrop), group: s.groupId,
    rating: s.rating, plot: s.plot, genre: s.genre, favorite: state.data.favorites.series.includes(s.id),
  })

  const liveItem = (channel: Channel, variantId: number): PlayItem => {
    const variant = channel.variants.find((v) => v.id === variantId) ?? channel.variants[0]
    return {
      kind: 'live', id: channel.id, variantId: variant.id, name: channel.name, label: variant.label, logo: img(channel.logo),
      src: `/live/c/${encodeURIComponent(channel.id)}.ts?prefer=${variant.id}`,
      hls: `/hls/c/${encodeURIComponent(channel.id)}/index.m3u8?prefer=${variant.id}`,
    }
  }

  const movieItem = (m: Movie): PlayItem => ({
    kind: 'movie', id: String(m.id), name: m.name, label: m.year, logo: img(m.poster),
    src: `/vod/movie/${m.id}.${m.ext}`,
    position: state.data.recents.find((r) => r.kind === 'movie' && r.id === String(m.id))?.position ?? 0,
  })

  const includeHidden = () => state.data.showHidden

  // --- routes ------------------------------------------------------------------------

  /**
   * A page of some other website, open in a browser at home, must not be able to change things here
   * (replace the playlist, start an install) or take the single provider connection by asking for a
   * stream. Browsers name the page a request comes from; our own pages come from this server, and
   * programs such as the voice assistant or a media player name no page at all.
   */
  const foreignPage = (req: IncomingMessage): boolean => {
    const host = String(req.headers.host ?? '')
    const ours = (value: string): boolean => {
      try {
        const from = new URL(value)
        // A page served from this very computer (a development server) is the owner's own.
        return /^(localhost|127\.0\.0\.1|\[::1\])$/.test(from.hostname) || from.host === host
      } catch {
        return false // "null": a sandboxed frame or a local file, which could be anybody's
      }
    }
    if (req.headers.origin !== undefined) return !ours(String(req.headers.origin))
    if (req.headers['sec-fetch-site'] === 'cross-site') return true
    if (req.headers.referer) return !ours(String(req.headers.referer))
    return false
  }

  /**
   * The name this server was asked for must be one a home device would use. A hostile site can point
   * its own name at this server's address to make a browser treat the two as one site; such a request
   * arrives with that site's name.
   */
  const allowedHosts = new Set<string>(deps.allowedHosts ?? [])
  for (const a of deps.addresses) {
    try {
      allowedHosts.add(new URL(a).hostname.toLowerCase())
    } catch {
      // not an address
    }
  }
  const knownHost = (req: IncomingMessage): boolean => {
    const raw = String(req.headers.host ?? '').toLowerCase()
    if (!raw) return true
    const name = raw.startsWith('[') ? raw.slice(0, raw.indexOf(']') + 1) : raw.replace(/:\d+$/, '')
    if (name.startsWith('[') || /^\d{1,3}(\.\d{1,3}){3}$/.test(name)) return true
    if (!name.includes('.')) return true // a bare machine name on the home network
    return /\.(local|lan|home|home\.arpa|internal|ts\.net)$/.test(name) || allowedHosts.has(name)
  }

  type Handler = (req: IncomingMessage, res: ServerResponse, url: URL, params: string[]) => Promise<void> | void
  const routes: Array<{ method: string; pattern: RegExp; handler: Handler }> = []
  const on = (method: string, pattern: RegExp, handler: Handler) => routes.push({ method, pattern, handler })

  /**
   * Addresses a television or a phone at home can use for this server, best first. The ones the
   * operator set come first; the address this very request used is added unless it is this machine itself.
   */
  const addressesFor = (req: IncomingMessage): string[] => {
    const host = String(req.headers.host ?? '')
    const own = host && !/^(localhost|127\.|\[::1\])/.test(host) ? [`http://${host}`] : []
    return [...new Set([...deps.addresses, ...own])]
  }

  on('GET', /^\/api\/status$/, (req, res) => {
    send(res, 200, {
      app: deps.appName,
      addresses: addressesFor(req),
      version: deps.version,
      configured: !!provider.source,
      source: provider.describe(),
      account: provider.account,
      sync: { ...provider.sync, error: provider.sync.error ? turkish(provider.sync.error) : null },
      counts: catalog.counts(),
      settings: { showHidden: state.data.showHidden, cushionSeconds: state.data.settings.cushionSeconds },
    })
  })

  on('POST', /^\/api\/source$/, async (req, res) => {
    const body = await readJson(req)
    const link = String(body.url ?? '').trim()
    if (!link) throw new HttpError(400, 'Liste bağlantısını yapıştır')
    const before = provider.identity()
    try {
      await provider.configure(link)
    } catch (e) {
      throw new HttpError(422, turkish(e))
    }
    if (provider.identity() !== before) {
      // Another provider numbers its channels and films its own way: nothing keyed by the old numbers may survive.
      seriesCache.clear()
      epgCache.clear()
      state.data.measured = {}
      state.data.preferred = {}
      state.save()
      today.reset()
      await relay.reset()
    }
    hub.broadcast('catalog', catalog.counts())
    send(res, 200, { ok: true, source: provider.describe(), account: provider.account, counts: catalog.counts() })
  })

  on('POST', /^\/api\/sync$/, async (_req, res) => {
    try {
      await provider.refresh()
    } catch (e) {
      throw new HttpError(502, turkish(e))
    }
    send(res, 200, { ok: true, counts: catalog.counts(), sync: provider.sync })
  })

  on('POST', /^\/api\/settings$/, async (req, res) => {
    const body = await readJson(req)
    const shown = state.data.showHidden
    if (typeof body.showHidden === 'boolean') state.data.showHidden = body.showHidden
    if (Number.isFinite(body.cushionSeconds)) state.data.settings.cushionSeconds = Math.min(30, Math.max(0, Number(body.cushionSeconds)))
    state.save()
    // What the lists hold just changed for every screen.
    if (state.data.showHidden !== shown) hub.broadcast('catalog', catalog.counts())
    send(res, 200, { ok: true, settings: { showHidden: state.data.showHidden, cushionSeconds: state.data.settings.cushionSeconds } })
  })

  on('GET', /^\/api\/groups$/, (_req, res, url) => {
    const kind = url.searchParams.get('kind') === 'movie' ? 'movie' : url.searchParams.get('kind') === 'series' ? 'series' : 'live'
    send(res, 200, { groups: catalog.groups(kind, includeHidden()) })
  })

  on('GET', /^\/api\/channels$/, (_req, res, url) => {
    const p = url.searchParams
    if (p.get('favorites')) {
      const items = state.data.favorites.live.map((id) => catalog.channel(id)).filter((c): c is Channel => !!c)
      return send(res, 200, { total: items.length, items: items.map(channelView) })
    }
    const page = catalog.listChannels({
      group: p.get('group') || undefined, offset: Number(p.get('offset')), limit: Number(p.get('limit')), includeHidden: includeHidden(),
    })
    send(res, 200, { total: page.total, items: page.items.map(channelView) })
  })

  on('GET', /^\/api\/channels\/([^/]+)$/, (_req, res, _url, [id]) => {
    const channel = catalog.channel(id)
    if (!channel) throw new HttpError(404, 'Bu kanal listede yok')
    const playing = relay.current().find((s) => channel.variants.some((v) => String(v.id) === s.key))
    send(res, 200, { ...channelView(channel), playing: playing ?? null })
  })

  on('GET', /^\/api\/movies$/, (_req, res, url) => {
    const p = url.searchParams
    if (p.get('favorites')) {
      const items = state.data.favorites.movie.map((id) => catalog.movie(id)).filter((m): m is Movie => !!m)
      return send(res, 200, { total: items.length, items: items.map(movieView) })
    }
    const page = catalog.listMovies({
      group: p.get('group') || undefined, offset: Number(p.get('offset')), limit: Number(p.get('limit')),
      sort: p.get('sort') === 'name' ? 'name' : p.get('sort') === 'added' ? 'added' : undefined, includeHidden: includeHidden(),
    })
    send(res, 200, { total: page.total, items: page.items.map(movieView) })
  })

  on('GET', /^\/api\/series$/, (_req, res, url) => {
    const p = url.searchParams
    if (p.get('favorites')) {
      const items = state.data.favorites.series.map((id) => catalog.seriesOne(id)).filter((s): s is Series => !!s)
      return send(res, 200, { total: items.length, items: items.map(seriesView) })
    }
    const page = catalog.listSeries({
      group: p.get('group') || undefined, offset: Number(p.get('offset')), limit: Number(p.get('limit')),
      sort: p.get('sort') === 'name' ? 'name' : p.get('sort') === 'added' ? 'added' : undefined, includeHidden: includeHidden(),
    })
    send(res, 200, { total: page.total, items: page.items.map(seriesView) })
  })

  on('GET', /^\/api\/series\/(\d+)$/, async (_req, res, _url, [id]) => {
    const series = catalog.seriesOne(Number(id))
    if (!series) throw new HttpError(404, 'Bu dizi listede yok')
    if (!provider.client) throw new HttpError(404, 'Bu kaynakta bölüm bilgisi yok')
    const client = provider.client
    let cached = seriesCache.get(series.id)
    if (cached && Date.now() - cached.at > (cached.failed ? 2 * 60_000 : 3600_000)) cached = undefined
    if (!cached) {
      cached = await lookup(`series:${series.id}`, async () => {
        let entry: { at: number; info: any; failed?: string }
        try {
          entry = { at: Date.now(), info: await client.seriesInfo(series.id) }
        } catch (e) {
          // A failure is remembered for a short while too, so a screen that keeps asking does not keep calling.
          entry = { at: Date.now(), info: null, failed: turkish(e) }
        }
        if (seriesCache.size > 500) seriesCache.clear()
        seriesCache.set(series.id, entry)
        return entry
      })
    }
    if (cached.failed) throw new HttpError(502, cached.failed)
    const info = cached.info ?? {}
    const resume = (episodeId: string) => state.data.recents.find((r) => r.kind === 'episode' && r.id === episodeId)
    const seasons = Object.entries(info.episodes ?? {})
      .map(([season, episodes]) => ({
        season: Number(season),
        episodes: (Array.isArray(episodes) ? episodes : []).map((e) => ({
          id: String(e.id),
          episode: Number(e.episode_num),
          title: String(e.title ?? ''),
          ext: String(e.container_extension || 'mp4').toLowerCase(),
          duration: Number(e.info?.duration_secs ?? 0),
          image: img(String(e.info?.movie_image ?? '')),
          plot: String(e.info?.plot ?? ''),
          src: `/vod/episode/${e.id}.${String(e.container_extension || 'mp4').toLowerCase()}`,
          resume: resume(String(e.id))?.position ?? 0,
        })),
      }))
      .sort((a, b) => a.season - b.season)
    send(res, 200, { ...seriesView(series), seasons })
  })

  on('GET', /^\/api\/search$/, (_req, res, url) => {
    const q = (url.searchParams.get('q') ?? '').trim()
    const limit = Math.min(40, Number(url.searchParams.get('limit')) || 12)
    if (q.length < 2) return send(res, 200, { query: q, channels: [], movies: [], series: [] })
    const found = catalog.findChannel(q, { limit, avoid: relay.avoid(), includeHidden: includeHidden() })
    const channels = [found.best, ...found.alternatives].filter((m) => m && m.score >= 0.5).map((m) => ({ ...channelView(m!.channel), match: m!.variant.id, score: m!.score }))
    send(res, 200, {
      query: q,
      channels,
      movies: catalog.searchMovies(q, limit, includeHidden()).map(movieView),
      series: catalog.searchSeries(q, limit, includeHidden()).map(seriesView),
    })
  })

  const movieSrc = (id: number): string | null => {
    const m = catalog.movie(id)
    return m ? `/vod/movie/${m.id}.${m.ext}` : null
  }

  /** One film by its id: for a screen that knows the id (a resume entry, a saved place) but not the rest. */
  on('GET', /^\/api\/movies\/(\d{1,12})$/, (_req, res, _url, [id]) => {
    const m = catalog.movie(Number(id))
    if (!m) throw new HttpError(404, 'Bu film listede yok')
    send(res, 200, movieView(m))
  })

  on('GET', /^\/api\/home$/, (_req, res) => {
    const recents = state.data.recents
    const live = recents.filter((r) => r.kind === 'live').map((r) => catalog.channel(r.id)).filter((c): c is Channel => !!c).slice(0, 20)
    const resume = recents
      .filter((r) => r.kind !== 'live' && (r.position ?? 0) > 30 && (!r.duration || r.position! < r.duration * 0.95))
      .slice(0, 20)
      .map((r) => ({ kind: r.kind, id: r.id, name: r.name, position: r.position, duration: r.duration ?? 0, seriesId: r.seriesId ?? null,
        // Where to play it from: a film's file as the catalogue has it now, else what the screen that played it reported.
        src: (r.kind === 'movie' ? movieSrc(Number(r.id)) : null) ?? r.src ?? null,
        poster: r.kind === 'movie' ? img(catalog.movie(Number(r.id))?.poster ?? '') : img(catalog.seriesOne(r.seriesId ?? 0)?.poster ?? '') }))
    send(res, 200, {
      recentChannels: live.map(channelView),
      favoriteChannels: state.data.favorites.live.map((id) => catalog.channel(id)).filter((c): c is Channel => !!c).map(channelView),
      continueWatching: resume,
      newMovies: catalog.listMovies({ sort: 'added', limit: 24, includeHidden: includeHidden() }).items.map(movieView),
    })
  })

  on('POST', /^\/api\/favorites$/, async (req, res) => {
    const body = await readJson(req)
    const kind = body.kind === 'movie' ? 'movie' : body.kind === 'series' ? 'series' : 'live'
    const id = kind === 'live' ? String(body.id ?? '') : Number(body.id)
    if (kind === 'live' ? !catalog.channel(id as string) : !Number.isFinite(id)) throw new HttpError(404, 'Bu içerik listede yok')
    const now = state.toggleFavorite(kind, id, typeof body.on === 'boolean' ? body.on : undefined)
    hub.broadcast('favorites', { kind, id, on: now })
    send(res, 200, { ok: true, on: now })
  })

  on('POST', /^\/api\/preferred$/, async (req, res) => {
    const body = await readJson(req)
    const channel = catalog.channel(String(body.channelId ?? ''))
    if (!channel) throw new HttpError(404, 'Bu kanal listede yok')
    const variantId = Number(body.variantId)
    if (!channel.variants.some((v) => v.id === variantId)) throw new HttpError(404, 'Bu sürüm listede yok')
    state.data.preferred[channel.id] = variantId
    state.save()
    send(res, 200, { ok: true, channel: channelView(channel) })
  })

  on('GET', /^\/api\/epg\/(\d+)$/, async (_req, res, _url, [id]) => {
    const entry = catalog.entry(Number(id))
    if (!entry || !entry.epgId || !provider.client) return send(res, 200, { programmes: [] })
    const cached = epgCache.get(entry.id)
    if (cached && Date.now() - cached.at < 5 * 60_000) return send(res, 200, cached.value)
    const client = provider.client
    const value = await lookup(`epg:${entry.id}`, async () => {
      let programmes: unknown[] = []
      try {
        programmes = await client.shortEpg(entry.id, 4)
      } catch {
        // guide data is a bonus; a failure here must never show as an error
      }
      const fresh = { programmes }
      if (epgCache.size > 3000) epgCache.clear()
      epgCache.set(entry.id, { at: Date.now(), value: fresh })
      return fresh
    })
    send(res, 200, value)
  })

  // --- Bugün ------------------------------------------------------------------------

  on('GET', /^\/api\/today$/, async (_req, res) => {
    // What is on air in this house goes first among live events.
    const onAir = relay.current().map((s) => catalog.channelOf(Number(s.key))?.id).filter((id): id is string => !!id)
    const view = await today.view(onAir)
    // A reason the screens have no Turkish words for is left out rather than shown in English.
    const reason = view.guide.error ? turkish(new Error(view.guide.error)) : ''
    const error = view.guide.error ? (reason === view.guide.error ? 'Yayın akışı alınamadı.' : `Yayın akışı alınamadı. ${reason}`) : null
    send(res, 200, { ...view, guide: { ...view.guide, error } })
  })

  on('POST', /^\/api\/today\/([a-z0-9][a-z0-9.-]{0,199})\/channel$/, async (req, res, _url, [id]) => {
    const body = await readJson(req)
    const channelId = body.channelId === null ? null : typeof body.channelId === 'string' ? body.channelId : ''
    if (channelId === '') throw new HttpError(400, 'Bir kanal seç')
    const result = today.choose(id, channelId)
    if (!result.ok) throw new HttpError(404, result.reason === 'no-event' ? 'Bu maç artık listede yok' : 'Bu kanal listede yok')
    hub.broadcast('today', { id, chosen: result.chosen })
    send(res, 200, { ok: true, id, chosen: result.chosen })
  })

  // --- screens and commands ---------------------------------------------------------

  on('POST', /^\/api\/devices\/register$/, async (req, res) => {
    const body = await readJson(req)
    send(res, 200, { device: hub.register({ id: body.id, name: body.name, kind: body.kind }), devices: hub.devices(), key: deps.tokenKey || undefined })
  })

  on('GET', /^\/api\/devices$/, (_req, res) => send(res, 200, { devices: hub.devices() }))

  on('GET', /^\/api\/events$/, (req, res, url) => {
    const id = url.searchParams.get('device') ?? ''
    if (!hub.device(id)) throw new HttpError(404, 'Önce cihaz kaydı gerekli')
    req.socket.setNoDelay(true)
    hub.connect(id, res)
  })

  on('POST', /^\/api\/devices\/([^/]+)\/ack$/, async (req, res, _url, [id]) => {
    if (!hub.device(id)) throw new HttpError(404, 'Bu cihaz kayıtlı değil')
    const body = await readJson(req)
    hub.confirm(id, String(body.command ?? ''))
    send(res, 200, { ok: true })
  })

  on('POST', /^\/api\/devices\/([^/]+)\/state$/, async (req, res, _url, [id]) => {
    if (!hub.device(id)) throw new HttpError(404, 'Bu cihaz kayıtlı değil')
    const body = await readJson(req)
    const status = ['idle', 'loading', 'playing', 'buffering', 'paused', 'error'].includes(body.status) ? body.status : 'idle'
    const item: PlayItem | null = body.item && typeof body.item === 'object' ? body.item : null
    hub.report(id, { status, item, position: Number(body.position) || 0, duration: Number(body.duration) || 0, info: body.info, error: body.error ? String(body.error).slice(0, 200) : undefined })
    if (item && (status === 'playing' || status === 'paused')) {
      if (item.kind === 'live') {
        if (state.data.recents[0]?.id !== item.id) state.remember({ kind: 'live', id: item.id, name: item.name, at: Date.now() })
      } else {
        const src = typeof item.src === 'string' && /^\/vod\/(movie|episode)\/\d{1,12}\.[A-Za-z0-9]{2,5}$/.test(item.src) ? item.src : undefined
        state.remember({ kind: item.kind, id: item.id, name: item.name, at: Date.now(), position: Number(body.position) || 0, duration: Number(body.duration) || 0, seriesId: item.seriesId, src })
      }
    }
    send(res, 200, { ok: true })
  })

  /**
   * The screen a command is for (`device`: an id, a kind, a name; nothing means the television). When it
   * names no screen, answers 404 itself, before anything is sent or any stream is started for it.
   */
  const targetOf = (body: Record<string, any>, res: ServerResponse): Target | undefined => {
    const name = String(body.device ?? '').trim()
    const target = hub.target(name)
    if (!target) send(res, 404, { ok: false, code: 'unknown-device', error: 'Böyle bir ekran yok', say: `"${name.slice(0, 40)}" adında bir ekran bulamadım.` })
    return target
  }

  /** Film and episode ids are numbers of at most 12 digits, as in the stream addresses. */
  const numericId = (value: unknown): boolean => /^\d{1,12}$/.test(String(value))

  /**
   * "Play this on that screen." The body names what (free text, a channel, a film, an episode)
   * and where (a device id, "tv", or nothing for the television).
   */
  on('POST', /^\/api\/play$/, async (req, res) => {
    const body = await readJson(req)
    const target = targetOf(body, res)
    if (!target) return
    let item: PlayItem | null = null
    let alternatives: string[] = []
    let ambiguous = false
    let warm: number[] = []

    if (body.channelId) {
      const channel = catalog.channel(String(body.channelId))
      if (!channel) throw new HttpError(404, 'Bu kanal listede yok')
      const chosen = Number(body.variantId)
      const variantId = channel.variants.some((v) => v.id === chosen) ? chosen : preferredOf(channel)
      if (body.remember && channel.variants.some((v) => v.id === chosen)) {
        state.data.preferred[channel.id] = chosen
        state.save()
      }
      item = liveItem(channel, variantId)
      warm = [variantId, ...ranked(channel).map((v) => v.id).filter((id) => id !== variantId)]
    } else if (body.movieId) {
      const movie = numericId(body.movieId) ? catalog.movie(Number(body.movieId)) : undefined
      if (!movie) throw new HttpError(404, 'Bu film listede yok')
      item = movieItem(movie)
      if (Number.isFinite(body.position)) item.position = Number(body.position)
    } else if (body.episodeId) {
      // Episodes are not in the catalogue: at least the address the screen will ask for must be one the server answers.
      if (!numericId(body.episodeId)) throw new HttpError(404, 'Bu bölüm bulunamadı')
      const ext = String(body.ext || 'mp4').replace(/[^a-z0-9]/gi, '').toLowerCase() || 'mp4'
      item = {
        kind: 'episode', id: String(body.episodeId), name: String(body.name ?? 'Bölüm').slice(0, 120), label: String(body.label ?? '').slice(0, 40),
        src: `/vod/episode/${encodeURIComponent(String(body.episodeId))}.${ext}`, seriesId: Number(body.seriesId) || undefined,
        position: Number(body.position) || state.data.recents.find((r) => r.kind === 'episode' && r.id === String(body.episodeId))?.position || 0,
      }
    } else if (typeof body.query === 'string' && body.query.trim()) {
      const found = catalog.findChannel(body.query, {
        // More than are shown, so that every channel tying with the best one is seen.
        limit: 10, avoid: relay.avoid(), includeHidden: includeHidden(), variantOrder: order(), preferred: (c) => state.data.preferred[c.id],
      })
      alternatives = found.alternatives.slice(0, 4).map((a) => a.channel.name)
      if (!found.best || found.best.score < 0.6) {
        return send(res, 404, {
          ok: false,
          error: 'Bu ada uyan bir kanal bulamadım',
          say: `"${body.query.trim().slice(0, 80)}" diye bir kanal bulamadım.`,
          alternatives: found.best ? [found.best.channel.name, ...alternatives] : alternatives,
        })
      }
      // Channels the text fits exactly as well as the best one. Names are compared as they are said
      // ("TV8" and "tv 8", "TRT Bir" and "TRT 1" sound alike): channels of the same name are not a choice
      // anybody can make by naming one, so they behave as before (the first one plays).
      const words = (text: string) => numberWordsToDigits(tokenize(text))
      // A name of no Latin letters or digits at all (Cyrillic) is kept as written: two such are not one name.
      const said = (text: string) => words(text).join(' ') || fold(text)
      const best = found.best
      const tied: typeof found.alternatives = []
      for (const m of [best, ...found.alternatives]) {
        if (Math.abs(m.score - best.score) < 1e-9 && !tied.some((t) => said(t.channel.name) === said(m.channel.name))) tied.push(m)
      }
      // The text is one of them's very name: that one is meant ("UK TV" fits the British "UK: Baby TV" just
      // as well, but asking the person to say the full name again would never end). Words in none of their
      // names ("aç", "lütfen") say nothing about which one.
      const inNames = new Set(tied.flatMap((m) => words(m.channel.name)))
      const asked = words(body.query).filter((w) => inNames.has(w)).join(' ')
      const named = asked ? tied.find((m) => said(m.channel.name) === asked) : undefined
      // Otherwise picking one would be a coin toss (provider order): nothing is sent and the person is asked.
      if (!named && tied.length > 1) {
        const label = (c: Channel) => (c.country ? `${c.name} (${c.country})` : c.name)
        const names = tied.map((m) => label(m.channel))
        const shown = names.slice(0, 3)
        return send(res, 409, {
          ok: false,
          code: 'ambiguous',
          error: 'Birden çok kanal aynı ölçüde uyuyor',
          say: names.length <= 3
            ? `Hangisini açayım: ${shown.slice(0, -1).join(', ')} ya da ${shown.at(-1)}?`
            : `"${body.query.trim()}" birçok kanala uyuyor: ${shown.join(', ')} ve diğerleri. Kanalın tam adını söyler misin?`,
          alternatives: names,
          choices: tied.map((m) => ({ channelId: m.channel.id, name: label(m.channel) })),
        })
      }
      const pick = named ?? best
      if (pick !== best) alternatives = [best, ...found.alternatives].filter((m) => m !== pick).slice(0, 4).map((a) => a.channel.name)
      ambiguous = found.ambiguous
      item = liveItem(pick.channel, pick.variant.id)
      warm = [pick.variant.id, ...ranked(pick.channel).map((v) => v.id).filter((id) => id !== pick.variant.id)]
    } else {
      throw new HttpError(400, 'Ne açılacağını söyle: query, channelId, movieId ya da episodeId')
    }

    const sent = hub.send(target, { type: 'play', item, from: String(body.from ?? 'voice') })
    // Start fetching now: by the time the screen asks, the picture is already in hand.
    if (warm.length && body.warm !== false) void relay.warm(warm)
    // The sender plays this channel itself and hands it over: its watching does not hold the target's
    // move to another version back (rule 2).
    if (warm.length && body.handover === true) relay.handOver(warm)
    // An open connection is not proof that the screen is there (a television switched off at the wall
    // looks connected for minutes): the screen has to say it got the command.
    if (sent.delivered) sent.delivered = await hub.confirmed(sent.command.id, 1500)
    // The television's app is closed: when the television itself is on, start the app from here.
    let launched = false
    const forTv = target.kind === 'tv' || sent.device?.kind === 'tv'
    if (!sent.delivered && body.launch !== false && forTv) {
      launched = await Promise.race([deps.tv.launch(), new Promise<boolean>((r) => setTimeout(() => r(false), 7000))])
    }
    // The app is no longer on the television (Developer Mode went off): starting it is no use, so nothing is promised.
    const gone = !sent.delivered && !launched && forTv && deps.tv.app === 'missing'
    const where = sent.device?.name ?? 'Televizyon'
    const what = item.label && item.label !== 'Standart' && item.label !== 'Yedek' && item.kind === 'live' ? `${item.name} ${item.label}` : item.name
    send(res, 200, {
      ok: true,
      playing: item,
      device: sent.device ? { id: sent.device.id, name: sent.device.name, kind: sent.device.kind, online: sent.device.online } : null,
      delivered: sent.delivered,
      // When the screen is not connected the app has to be started; it picks the command up on its own.
      needsLaunch: !sent.delivered && !launched && !gone,
      launched,
      app: deps.appName,
      alternatives,
      ambiguous,
      say: sent.delivered || launched
        ? `${what}, ${where} ekranında açılıyor.`
        : gone
          ? `${deps.appName} televizyondan silinmiş; telefondan yeniden kurmak gerekiyor.`
          : `${what} hazır. ${deps.appName} uygulaması açılınca başlayacak.`,
    })
  })

  on('POST', /^\/api\/control$/, async (req, res) => {
    const body = await readJson(req)
    const action = String(body.action ?? '')
    if (!['stop', 'pause', 'resume', 'toggle', 'seek', 'next', 'prev', 'reload'].includes(action)) throw new HttpError(400, 'Bilinmeyen komut')
    const target = targetOf(body, res)
    if (!target) return
    // 0 is a real position ("from the start"); null, "" and the like are no position at all.
    const value = typeof body.value === 'string' && body.value.trim() ? Number(body.value) : body.value
    // A stop marked as a take ("Telefona al": the sender plays it now) lets the screen say where its item went.
    const take = action === 'stop' && body.take === true ? true : undefined
    const sent = hub.send(target, { type: action as any, value: Number.isFinite(value) ? value : undefined, take, from: String(body.from ?? 'voice') })
    send(res, 200, { ok: true, delivered: sent.delivered, device: sent.device ? { id: sent.device.id, name: sent.device.name } : null })
  })

  // --- the television app ------------------------------------------------------------

  on('GET', /^\/api\/tv$/, (req, res) => send(res, 200, { ...deps.tv.view(), addresses: addressesFor(req) }))

  on('POST', /^\/api\/tv\/scan$/, async (req, res) => {
    const first = addressesFor(req).map((a) => new URL(a).hostname).find((h) => /^\d+\.\d+\.\d+\.\d+$/.test(h) && !h.startsWith('100.'))
    send(res, 200, { found: first ? await deps.tv.scan(first) : [] })
  })

  on('POST', /^\/api\/tv\/install$/, async (req, res) => {
    const body = await readJson(req)
    const host = String(body.host ?? '').trim()
    const passphrase = String(body.passphrase ?? '').trim()
    if (!host) throw new HttpError(400, 'Televizyonun adresini yaz')
    // Once a television is installed it may be left out: the key the server holds is tried first, also at
    // another address (the same set after a router change); the job asks for it when that key does not open the set.
    if (!passphrase && !deps.tv.record) throw new HttpError(400, 'Televizyonda yazan şifreyi gir')
    // A television cannot reach addresses of the private overlay network (100.x), only the home network.
    const addresses = addressesFor(req).filter((a) => !/^http:\/\/100\./.test(a))
    if (!addresses.length) throw new HttpError(409, 'Sunucunun ev ağındaki adresi bilinmiyor. Bu sayfayı evdeki ağ adresiyle aç (örnek: http://192.168.1.10:8780).')
    send(res, 202, { job: deps.tv.install(host, passphrase, addresses) })
  })

  on('POST', /^\/api\/tv\/renew$/, async (req, res) => {
    await deps.tv.renew()
    send(res, 200, { ...deps.tv.view(), addresses: addressesFor(req) })
  })

  // "Was my stream taken over by another screen?" A screen asks this before any automatic retry. Each live
  // stream held says how many viewers it has besides the requests of `s` and of `also` (an earlier token of
  // the same screen, whose request may still be open here after a cut) and this server's own readers.
  on('GET', /^\/api\/stream\/check$/, (_req, res, url) => {
    const token = (url.searchParams.get('s') ?? '').slice(0, 64)
    const mine = [token, (url.searchParams.get('also') ?? '').slice(0, 64)]
    const state = relay.taken(token)
    const holding = state.holding.map((key) => {
      const described = describeKey(key)
      if (!described) return null
      const others = relay.viewersOf(key, mine)
      return others === null ? described : { ...described, others }
    }).filter(Boolean)
    send(res, 200, { taken: state.taken, holding })
  })

  on('GET', /^\/api\/relay\/status$/, (_req, res) => {
    const status = relay.status()
    const label = (key: string) => {
      const entry = catalog.entry(Number(key))
      return entry ? entry.name : key
    }
    send(res, 200, { ...status, live: status.live.map((s) => ({ ...s, name: label(s.key) })), account: provider.account })
  })

  // --- streams ---------------------------------------------------------------------

  const cushionMs = () => state.data.settings.cushionSeconds * 1000

  /** The `s` of a stream address: one deliberate "play" on one screen (see docs/api.md, "Who gets the connection"). */
  const who = (url: URL): Who => {
    if (relay.isReader(url.searchParams.get('reader'))) return { reader: true }
    const token = (url.searchParams.get('s') ?? '').slice(0, 64)
    // Only this server's own screens know the key (they get it in answers no other website can read). A
    // token without it, from a program or from a page elsewhere that made one up, counts as no token:
    // it may join what plays or use a free connection, never push a screen out.
    if (deps.tokenKey && !token.startsWith(`${deps.tokenKey}.`)) return {}
    return token ? { token } : {}
  }
  /** What a stream key (`live:<entry>`, `vod:movie:<id>`) is, for a screen to show. */
  const describeKey = (key: string): { kind: string; id: string; entryId?: number; name: string } | null => {
    const [kind, a, b] = key.split(':')
    if (kind === 'live') {
      const entry = catalog.entry(Number(a))
      const channel = catalog.channelOf(Number(a))
      return { kind: 'live', id: channel?.id ?? a, entryId: Number(a), name: channel?.name ?? entry?.name ?? a }
    }
    if (kind === 'vod') return { kind: a, id: b, name: a === 'movie' ? catalog.movie(Number(b))?.name ?? 'Film' : 'Bölüm' }
    return null
  }
  // Tell every screen at once, so the one that lost its stream says so instead of retrying.
  relay.onTaken = (lost, by) => hub.broadcast('taken', { lost: describeKey(lost), by: describeKey(by) })
  // Films are refused inside the relay: give it the same words for what holds the connection.
  relay.describeKey = describeKey
  const taken = (res: ServerResponse, e: TakenError) =>
    send(res, 409, { error: 'Bağlantı şu an başka bir ekranda', code: 'taken', by: describeKey(e.by) })

  const streamLive = async (req: IncomingMessage, res: ServerResponse, entryIds: number[], by: Who, endOnJump = false) => {
    const headers = { 'content-type': 'video/mp2t', 'cache-control': 'no-store', 'access-control-expose-headers': 'x-bam-entry' }
    if (req.method === 'HEAD') return void res.writeHead(200, headers).end()
    let closed = false
    req.on('close', () => { closed = true })
    let opened
    try {
      opened = await relay.openFirst(entryIds, by)
    } catch (e) {
      if (e instanceof TakenError) return taken(res, e)
      const status = e instanceof LiveError && e.status === 404 ? 404 : 502
      return send(res, status, { error: 'Bu kanal şu an açılmıyor', detail: turkish(e) })
    }
    if (closed) return
    res.writeHead(200, { ...headers, 'x-bam-entry': String(opened.entryId) })
    req.socket.setNoDelay(true)
    const detach = opened.session.attach(res, cushionMs(), { endOnJump, token: by.token, reader: by.reader })
    // A channel started ahead for a screen (POST /api/play) is kept until that screen comes for it.
    // It has: when it leaves again (another input, the app closed), the account is free soon after.
    if (by.token) opened.session.endHold()
    res.on('close', detach)
  }

  on('GET', /^\/live\/e\/(\d+)\.ts$/, (req, res, url, [id]) => streamLive(req, res, [Number(id)], who(url), url.searchParams.get('splice') === 'close'))
  on('HEAD', /^\/live\/e\/(\d+)\.ts$/, (req, res, url, [id]) => streamLive(req, res, [Number(id)], who(url), url.searchParams.get('splice') === 'close'))

  const channelEntries = (channelId: string, prefer: string | null): number[] => {
    const channel = catalog.channel(channelId)
    if (!channel) throw new HttpError(404, 'Bu kanal listede yok')
    const first = Number(prefer)
    const rest = ranked(channel).map((v) => v.id)
    return channel.variants.some((v) => v.id === first) ? [first, ...rest.filter((id) => id !== first)] : [preferredOf(channel), ...rest.filter((id) => id !== preferredOf(channel))]
  }

  on('GET', /^\/live\/c\/([^/]+)\.ts$/, (req, res, url, [id]) => streamLive(req, res, channelEntries(id, url.searchParams.get('prefer')), who(url), url.searchParams.get('splice') === 'close'))
  on('HEAD', /^\/live\/c\/([^/]+)\.ts$/, (req, res, url, [id]) => streamLive(req, res, channelEntries(id, url.searchParams.get('prefer')), who(url), url.searchParams.get('splice') === 'close'))

  on('GET', /^\/hls\/c\/([^/]+)\/index\.m3u8$/, async (_req, res, url, [id]) => {
    let opened
    try {
      opened = await relay.openFirst(channelEntries(id, url.searchParams.get('prefer')), who(url))
    } catch (e) {
      if (e instanceof TakenError) return taken(res, e)
      return send(res, 502, { error: 'Bu kanal şu an açılmıyor', detail: turkish(e) })
    }
    const s = who(url).token
    res.writeHead(302, {
      location: `/hls/e/${opened.entryId}/index.m3u8${s ? `?s=${encodeURIComponent(s)}` : ''}`,
      'cache-control': 'no-store',
    }).end()
  })

  on('GET', /^\/hls\/e\/(\d+)\/([A-Za-z0-9_.-]+)$/, async (_req, res, url, [id, file]) => {
    const entryId = Number(id)
    let dir: string | null
    if (file !== 'index.m3u8') {
      // Only the playlist may start a stream; a stray request for a segment never does.
      dir = relay.hlsDirOf(entryId)
      if (!dir) return send(res, 404, { error: 'Parça bulunamadı' })
    } else {
      try {
        dir = await relay.ensureHls(entryId, who(url))
      } catch (e) {
        if (e instanceof TakenError) return taken(res, e)
        return send(res, 502, { error: 'Bu kanal şu an açılmıyor', detail: turkish(e) })
      }
    }
    relay.hlsTouch(entryId)
    if (file === 'index.m3u8' && !(await relay.waitForPlaylist(dir))) return send(res, 504, { error: 'Yayın hazırlanamadı' })
    const path = join(dir, file)
    if (!existsSync(path)) return send(res, 404, { error: 'Parça bulunamadı' })
    res.writeHead(200, {
      'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
      'cache-control': file === 'index.m3u8' ? 'no-store' : 'public, max-age=60',
    })
    sendFile(path, res)
  })

  const vod: Handler = (req, res, url, [kind, id, ext]) => relay.serveVod(kind === 'movie' ? 'movie' : 'episode', id, ext.toLowerCase(), req, res, who(url))
  // An id no provider uses (a hundred digits) would only end in an error deep inside the film relay.
  on('GET', /^\/vod\/(movie|episode)\/(\d{1,12})\.([A-Za-z0-9]{2,5})$/, vod)
  on('HEAD', /^\/vod\/(movie|episode)\/(\d{1,12})\.([A-Za-z0-9]{2,5})$/, vod)

  // The television app asks for this picture to find out whether the server is reachable
  // (an installed TV app may load pictures from anywhere, but not much else).
  const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64')
  on('GET', /^\/ping\.png$/, (_req, res) => {
    res.writeHead(200, { 'content-type': 'image/png', 'content-length': PIXEL.length, 'cache-control': 'no-store' })
    res.end(PIXEL)
  })

  // --- pictures --------------------------------------------------------------------

  on('GET', /^\/img$/, async (_req, res, url) => {
    const target = url.searchParams.get('u') ?? ''
    let parsed: URL
    try {
      parsed = new URL(target)
    } catch {
      throw new HttpError(400, 'Resim adresi geçersiz')
    }
    const name = createHash('sha1').update(target).digest('hex')
    const headers = { 'cache-control': 'public, max-age=2592000' }
    // A picture that could not be fetched is tried again after a while, and the miss is never kept by browsers.
    const missing = () => void res.writeHead(404, { 'cache-control': 'no-store' }).end()
    // A picture already kept is served as it is: that asks nothing of anybody and takes no more room.
    // (An episode still named before a restart is one the server has not handed out again yet.)
    const kept = pictureCache.open(name)
    if (kept) {
      res.writeHead(200, { ...headers, 'content-type': kept.type, 'x-content-type-options': 'nosniff' })
      return void sendFile(kept.file, res)
    }
    // Only the very pictures the catalog points to are fetched, not other addresses on their hosts: this
    // is not an open proxy, and every address fetched becomes a file.
    const known = catalogPictures()
    if (!/^https?:$/.test(parsed.protocol) || !(known.urls.has(target) || handedOut.has(target))) throw new HttpError(403, 'Bu resim listede yok')
    const failedAt = imageMisses.get(name)
    if (deps.picturesFromCacheOnly || (failedAt && Date.now() - failedAt < 5 * 60_000)) return missing()
    try {
      const signal = AbortSignal.timeout(15_000)
      let address = target
      let upstream: Response
      // Redirects are followed by hand, a few at most and each checked: a picture host's redirect must not
      // make this server fetch an address it would refuse to fetch when asked directly.
      for (let hop = 0; ; hop++) {
        upstream = await fetch(address, { headers: { 'user-agent': USER_AGENT }, redirect: 'manual', signal })
        const location = upstream.headers.get('location')
        if (upstream.status < 300 || upstream.status > 399 || !location) break
        await upstream.body?.cancel().catch(() => {})
        const next = new URL(location, address)
        // Same host (http to https) or another of the catalogue's picture hosts (a CDN).
        if (hop >= 3 || !/^https?:$/.test(next.protocol) || !(next.host === parsed.host || known.hosts.has(next.host))) throw new Error('redirected elsewhere')
        address = next.href
      }
      const type = (upstream.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase()
      // Only real picture types are stored and served back; SVG can carry script.
      if (!upstream.ok || !/^image\/(png|jpeg|webp|gif|avif|x-icon|vnd\.microsoft\.icon)$/.test(type)) {
        await upstream.body?.cancel().catch(() => {})
        throw new Error('not an image')
      }
      if (Number(upstream.headers.get('content-length') ?? 0) > IMAGE_MAX) {
        await upstream.body?.cancel().catch(() => {})
        throw new Error('too large')
      }
      const parts: Buffer[] = []
      let size = 0
      for await (const chunk of upstream.body as unknown as AsyncIterable<Uint8Array>) {
        size += chunk.length
        if (size > IMAGE_MAX) throw new Error('too large')
        parts.push(Buffer.from(chunk))
      }
      const data = Buffer.concat(parts)
      pictureCache.put(name, data, type)
      imageMisses.delete(name)
      res.writeHead(200, { ...headers, 'content-type': type, 'x-content-type-options': 'nosniff' })
      res.end(data)
    } catch {
      imageMisses.set(name, Date.now())
      if (imageMisses.size > 5000) imageMisses.clear()
      missing()
    }
  })

  // --- the web interface ---------------------------------------------------------------

  const serveFile = (res: ServerResponse, path: string, immutable: boolean): boolean => {
    try {
      const stat = statSync(path)
      if (!stat.isFile()) return false
      res.writeHead(200, {
        'content-type': TYPES[extname(path)] ?? 'application/octet-stream',
        'content-length': stat.size,
        'cache-control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
      })
      sendFile(path, res)
      return true
    } catch {
      return false
    }
  }

  const serveWeb = (res: ServerResponse, pathname: string): void => {
    const root = deps.webDir
    let decoded: string
    try {
      decoded = decodeURIComponent(pathname)
    } catch {
      throw new HttpError(400, 'İstek anlaşılamadı')
    }
    if (decoded.includes('\0')) throw new HttpError(400, 'İstek anlaşılamadı')
    const clean = normalize(decoded).replace(/^([/\\])+/, '')
    const path = join(root, clean)
    if (path !== root && !path.startsWith(root + sep)) throw new HttpError(403, 'Yasak')
    if (clean && serveFile(res, path, /\/assets\//.test(pathname))) return
    // Routes without a file: /tv is the television interface, everything else the phone and desktop one.
    const page = /^tv(\/|$)/.test(clean) ? 'tv.html' : 'index.html'
    if (serveFile(res, join(root, page), false)) return
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
    res.end(plainPage(deps.appName, !!provider.source, provider.describe(), catalog.counts()))
  }

  return createServer(async (req, res) => {
    const method = req.method ?? 'GET'
    let path = req.url ?? '/'
    try {
      // Parsed in here: a request line such as "//" is not an address and must only cost its sender an error.
      let url: URL
      try {
        url = new URL(path.replace(/^\/+/, '/'), 'http://bam')
      } catch {
        throw new HttpError(400, 'İstek anlaşılamadı')
      }
      path = url.pathname
      // The television app's reachability check comes from the app's own local page.
      const open = method === 'GET' && path === '/ping.png'
      if (!open && !knownHost(req)) throw new HttpError(403, 'Bu sunucu bu adla tanınmıyor')
      const origin = String(req.headers.origin ?? '')
      if (/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(origin)) {
        res.setHeader('access-control-allow-origin', origin)
        res.setHeader('vary', 'origin')
      }
      if (method === 'OPTIONS') {
        return void res.writeHead(204, {
          'access-control-allow-methods': 'GET,POST,HEAD,OPTIONS', 'access-control-allow-headers': 'content-type', 'access-control-max-age': '86400',
        }).end()
      }
      // Pages and their files may be opened from anywhere (a link, the QR code, the television app);
      // everything that reads the household's data or touches a stream only from our own pages.
      const guarded = method === 'POST' || /^\/(api|live|hls|vod|img)(\/|$)/.test(path)
      if (guarded && foreignPage(req)) throw new HttpError(403, 'Bu istek başka bir sitenin sayfasından geliyor')
      for (const route of routes) {
        if (route.method !== method) continue
        const m = route.pattern.exec(path)
        if (!m) continue
        let params: string[]
        try {
          params = m.slice(1).map(decodeURIComponent)
        } catch {
          throw new HttpError(400, 'İstek anlaşılamadı')
        }
        await route.handler(req, res, url, params)
        return
      }
      if (/^\/(api|live|hls|vod|img)(\/|$)/.test(path)) throw new HttpError(404, 'Böyle bir adres yok')
      if (method !== 'GET' && method !== 'HEAD') throw new HttpError(405, 'Bu adres yalnızca okunur')
      serveWeb(res, path)
    } catch (e) {
      const status = e instanceof HttpError ? e.status : 500
      if (status === 500) log(`error ${method} ${path.split('?')[0]}: ${e instanceof Error ? e.stack ?? e.message : e}`)
      if (res.headersSent) return void res.destroy()
      try {
        send(res, status, { error: e instanceof HttpError ? e.message : 'Beklenmeyen bir hata oldu' })
      } catch {
        res.destroy()
      }
    }
  })
}

/** Messages from the provider layer are English; the screens speak Turkish. */
function turkish(e: unknown): string {
  const text = e instanceof Error ? e.message : String(e)
  const map: Array<[RegExp, string]> = [
    [/settings could not be saved/, 'Ayarlar kaydedilemedi: sunucunun diski dolu ya da yazılamıyor. Bağlantı değiştirilmedi.'],
    [/does not look like a link/, 'Bu bir bağlantıya benzemiyor. http:// ya da https:// ile başlamalı.'],
    [/Only http/, 'Yalnızca http:// ve https:// bağlantıları kullanılabilir.'],
    [/rejected the account/, 'Sağlayıcı kullanıcı adını ya da şifreyi kabul etmedi.'],
    [/not active/, 'Bu hesap etkin değil.'],
    [/empty list/, 'Sağlayıcı boş bir liste döndürdü.'],
    [/answered (\d+)/, 'Sağlayıcı isteği reddetti ($1).'],
    [/did not answer|timeout|aborted/i, 'Sağlayıcı zamanında cevap vermedi.'],
    [/fetch failed|ENOTFOUND|ECONNREFUSED/, 'Sağlayıcıya ulaşılamadı.'],
    [/stopped sending/, 'Sağlayıcı bu kanalı göndermeyi bıraktı.'],
    [/Another stream took over/, 'Başka bir yayın açıldı.'],
    [/user name in front of the host/, 'Bu bağlantı biçimi desteklenmiyor: adresin başında kullanıcı adı olmamalı.'],
    [/not a playlist/, 'Bu bağlantı bir oynatma listesi değil. Sağlayıcının verdiği liste bağlantısını yapıştır.'],
    [/guide is too large/, 'Yayın akışı çok büyük.'],
    [/damaged guide/, 'Sağlayıcı bozuk bir yayın akışı gönderdi.'],
    [/too large/, 'Bu liste çok büyük.'],
    [/unexpected answer/, 'Sağlayıcı beklenmeyen bir cevap verdi. Biraz sonra yeniden dene.'],
    [/did not answer with JSON/, 'Sağlayıcı beklenmeyen bir cevap verdi. Biraz sonra yeniden dene.'],
    [/not send a picture|nobody is watching/, 'Sağlayıcı bu kanalı zamanında göndermedi.'],
    [/Another screen is using/, 'Bağlantı şu an başka bir ekranda.'],
  ]
  for (const [pattern, message] of map) {
    const m = pattern.exec(text)
    if (m) return message.replace('$1', m[1] ?? '')
  }
  return text
}

/** Shown only when the web interface has not been built: enough to enter the link and see that it worked. */
function plainPage(app: string, configured: boolean, source: string, counts: { channels: number; movies: number; series: number }): string {
  const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
  return `<!doctype html><html lang="tr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(app)}</title>
<body style="font:18px/1.5 system-ui;max-width:40rem;margin:3rem auto;padding:0 1rem">
<h1>${esc(app)}</h1>
<p>${configured ? `Kaynak: ${esc(source)}. ${counts.channels} kanal, ${counts.movies} film, ${counts.series} dizi.` : 'Henüz liste bağlantısı girilmedi.'}</p>
<form id="f"><input name="url" placeholder="Liste bağlantısı" style="font:inherit;width:100%;padding:.6rem" required>
<button style="font:inherit;margin-top:.8rem;padding:.6rem 1.2rem">Kaydet ve listeyi getir</button></form>
<p id="out"></p>
<script>
document.getElementById('f').onsubmit = function (e) {
  e.preventDefault();
  var out = document.getElementById('out'); out.textContent = 'Liste getiriliyor…';
  fetch('/api/source', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url: this.url.value }) })
    .then(function (r) { return r.json(); })
    .then(function (d) { out.textContent = d.ok ? 'Tamam: ' + d.counts.channels + ' kanal, ' + d.counts.movies + ' film, ' + d.counts.series + ' dizi.' : d.error; });
};
</script></body></html>`
}
