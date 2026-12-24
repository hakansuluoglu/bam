// Puts the parts together into one running server. `main.ts` starts it from the
// environment; the demo and the end-to-end tests start it with their own settings.
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { Catalog } from './catalog/store.ts'
import { Hub } from './control/hub.ts'
import { createApp } from './http/app.ts'
import { ProviderHolder } from './provider/holder.ts'
import { USER_AGENT } from './provider/xtream.ts'
import type { LiveOptions } from './relay/live.ts'
import { Relay } from './relay/manager.ts'
import { probeStream } from './relay/probe.ts'
import type { VodOptions } from './relay/vod.ts'
import { State } from './state.ts'
import type { OutsideSource } from './today/sources.ts'
import { Today } from './today/today.ts'
import { WebosInstaller } from './tv/webos.ts'

export interface BamOptions {
  /** 0 picks a free port. */
  port: number
  host?: string
  /** Where the playlist link, catalog and cached pictures are kept. */
  dataDir: string
  /** Built web interface. */
  webDir: string
  /** Playlist link to use when none is saved yet. */
  source?: string
  appName?: string
  hlsDir?: string
  vodDir?: string
  /** Cached pictures; may be shared between servers. */
  imgDir?: string
  /** Never fetch pictures from outside (the demo server). */
  picturesFromCacheOnly?: boolean
  ffmpeg?: string
  /** How devices at home reach this server, e.g. `http://192.168.1.10:8780`; packed into the television app. */
  addresses?: string[]
  /** Extra host names this server may be asked for, besides addresses on the home network. */
  allowedHosts?: string[]
  /**
   * "open": every play token counts as a person's decision (tests that play the screens by hand). By
   * default only tokens that carry this server's key do; see State.tokenKey.
   */
  tokens?: 'open'
  /** The television app's files (default: tv/webos/shell of this repository). */
  shellDir?: string
  /** Folder with LG's `ares-*` tools when they are not on the PATH. */
  webosToolsDir?: string
  live?: LiveOptions
  vod?: Partial<VodOptions>
  /** The clock Bugün reads (tests set the day and hour they need). */
  now?: () => number
  /** Bugün's score and fixture service (today/sources.ts); none when not given. */
  scores?: OutsideSource
  log?: (message: string) => void
}

export interface Bam {
  port: number
  base: string
  server: Server
  state: State
  catalog: Catalog
  hub: Hub
  relay: Relay
  provider: ProviderHolder
  tv: WebosInstaller
  today: Today
  stop(): Promise<void>
}

export async function startBam(options: BamOptions): Promise<Bam> {
  const log = options.log ?? (() => {})
  const version = (() => {
    try {
      return String(JSON.parse(readFileSync(join(import.meta.dirname, '..', 'package.json'), 'utf8')).version ?? '0')
    } catch {
      return '0'
    }
  })()
  let port = options.port

  const state = new State(join(options.dataDir, 'state.json'), options.log ?? (() => {}))
  const catalog = new Catalog()
  const hub = new Hub(state)
  if (options.tokens !== 'open') {
    if (!state.data.tokenKey) {
      state.data.tokenKey = randomBytes(8).toString('hex')
      state.save()
    }
    hub.key = state.data.tokenKey
  }
  const provider = new ProviderHolder(state, catalog, join(options.dataDir, 'catalog.json'), () => {
    log(`catalog: ${JSON.stringify(catalog.counts())}`)
    // Every screen reloads its lists, whoever caused the refresh (a new link, "refresh", the twice-daily one).
    hub.broadcast('catalog', catalog.counts())
    relay.gate.maxConnections = Math.max(1, provider.account?.maxConnections ?? 1)
  })
  const relay = new Relay({
    liveUrl: (id) => provider.liveUrl(id),
    vodUrl: (kind, id, ext) => provider.vodUrl(kind, id, ext),
    userAgent: USER_AGENT,
    selfBase: () => `http://127.0.0.1:${port}`,
    hlsDir: options.hlsDir,
    vodDir: options.vodDir ?? join(options.dataDir, 'vod'),
    tokensFile: join(options.dataDir, 'tokens.json'),
    ffmpeg: options.ffmpeg,
    interlaced: (entryId) => state.data.measured[String(entryId)]?.interlaced,
    live: options.live,
    vod: options.vod,
    log,
  })

  // The first time a version of a channel plays (and again when the numbers are a week old), look at
  // it once through our own relay and remember what it is.
  const measuring = new Set<number>()
  relay.onLive = (entryId, session) => {
    const known = state.data.measured[String(entryId)]
    // Known and recent is enough, unless the rate never got measured (the stream ended too soon).
    // Records from before the field order was kept are looked at again.
    if (measuring.has(entryId) || (known && known.mbps > 0 && known.interlaced !== undefined && Date.now() - known.at < 7 * 86400_000)) return
    measuring.add(entryId)
    const ffprobe = (options.ffmpeg ?? 'ffmpeg').replace(/ffmpeg(?!.*ffmpeg)/, 'ffprobe')
    setTimeout(async () => {
      try {
        if (!session.active) return
        const seen = await probeStream(relay.readerUrl(entryId), ffprobe)
        if (!seen) return
        // The bit rate settles after the opening burst.
        await new Promise((r) => setTimeout(r, 6000))
        const mbps = session.active ? session.stats().mbps : 0
        state.data.measured[String(entryId)] = { ...seen, mbps: mbps > 0 ? Math.round(mbps * 10) / 10 : (known?.mbps ?? 0), at: Date.now() }
        state.save()
        log(`measured ${entryId}: ${seen.width}x${seen.height} ${seen.fps} fps ${seen.codec}/${seen.audio} ${mbps} Mbit/s`)
      } finally {
        measuring.delete(entryId)
      }
    }, 2500).unref?.()
  }

  if (!state.data.source && options.source) {
    state.data.source = options.source
    state.flush()
  }
  provider.boot()

  const tv = new WebosInstaller({
    dataDir: options.dataDir,
    shellDir: options.shellDir ?? join(import.meta.dirname, '..', '..', 'tv', 'webos', 'shell'),
    toolsDir: options.webosToolsDir,
    log,
  })
  tv.start()
  // The television the app is installed on may stay off for weeks (a holiday): its record stays. The
  // install record names no screen, so that is the television seen last of those that are off (one
  // that is connected is never forgotten anyway).
  hub.keep = (devices) => (tv.view().installed ? devices.filter((d) => d.kind === 'tv' && !d.online).slice(0, 1).map((d) => d.id) : [])

  const today = new Today({ file: join(options.dataDir, 'today.json'), catalog, fetchGuide: () => provider.guide(), now: options.now, scores: options.scores, log })

  const server = createApp({
    state, catalog, hub, relay, provider, today, webDir: options.webDir, dataDir: options.dataDir, imgDir: options.imgDir, picturesFromCacheOnly: options.picturesFromCacheOnly,
    tv, addresses: (options.addresses ?? []).map((a) => a.trim().replace(/\/+$/, '')).filter(Boolean),
    allowedHosts: (options.allowedHosts ?? []).map((h) => h.trim().toLowerCase()).filter(Boolean),
    tokenKey: hub.key,
    appName: options.appName ?? 'Bam', version, log,
  })
  // A stream is one endless response: the default timeouts for ordinary requests must not cut it.
  server.requestTimeout = 0
  server.headersTimeout = 30_000
  server.keepAliveTimeout = 30_000
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(options.port, options.host ?? '0.0.0.0', resolve)
  })
  port = (server.address() as AddressInfo).port

  let stopping: Promise<void> | null = null
  const stop = () =>
    (stopping ??= (async () => {
      provider.stop()
      tv.stop()
      hub.close()
      await relay.closeAll()
      state.flush()
      today.flush()
      server.closeAllConnections()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    })())

  return { port, base: `http://127.0.0.1:${port}`, server, state, catalog, hub, relay, provider, tv, today, stop }
}
