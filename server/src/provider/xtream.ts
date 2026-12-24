// Client for the Xtream-compatible JSON API (player_api.php) that most IPTV panels expose.
import { gunzipSync } from 'node:zlib'
import type { XtreamSource } from './source.ts'

// Panels often throttle or refuse unknown clients; a player-like agent is what they expect.
export const USER_AGENT = 'VLC/3.0.20 LibVLC/3.0.20'

/** The whole programme guide is a few megabytes; a panel that sends more is sending something else. */
export const GUIDE_MAX = 64 * 1024 * 1024

export interface XtreamAccount {
  status: string
  expiresAt: number | null
  maxConnections: number
  activeConnections: number
  outputFormats: string[]
  timezone: string
  panel: string
}

export interface XtreamCategory {
  category_id: string
  category_name: string
  parent_id: number
}

export interface XtreamLive {
  num: number
  name: string
  stream_id: number
  stream_icon: string
  epg_channel_id: string | null
  category_id: string
  tv_archive: number
  tv_archive_duration: number
}

export interface XtreamMovie {
  num: number
  name: string
  stream_id: number
  stream_icon: string
  category_id: string
  container_extension: string
  rating: string | number | null
  year: string | null
  plot: string | null
  genre: string | null
  added: string | null
}

export interface XtreamSeries {
  num: number
  name: string
  series_id: number
  cover: string
  category_id: string
  plot: string | null
  genre: string | null
  rating: string | number | null
  year: string | null
  backdrop_path: string[] | null
  last_modified: string | null
}

export interface XtreamEpisode {
  id: string
  episode_num: number
  title: string
  container_extension: string
  season: number
  info?: { duration_secs?: number; movie_image?: string; plot?: string }
}

export interface XtreamSeriesInfo {
  info: Record<string, unknown>
  episodes: Record<string, XtreamEpisode[]>
}

export interface XtreamEpgEntry {
  title: string
  description: string
  start: number
  end: number
}

function decodeBase64(text: string): string {
  try {
    return Buffer.from(text, 'base64').toString('utf8')
  } catch {
    return text
  }
}

export class XtreamClient {
  readonly source: XtreamSource
  private readonly timeoutMs: number

  constructor(source: XtreamSource, timeoutMs = 60_000) {
    this.source = source
    this.timeoutMs = timeoutMs
  }

  private async call<T>(params: Record<string, string | number> = {}): Promise<T> {
    const url = new URL(`${this.source.base}/player_api.php`)
    url.searchParams.set('username', this.source.username)
    url.searchParams.set('password', this.source.password)
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v))
    const res = await fetch(url, {
      headers: { 'user-agent': USER_AGENT },
      signal: AbortSignal.timeout(this.timeoutMs),
    })
    if (!res.ok) throw new Error(`The provider answered ${res.status} to ${params.action ?? 'the sign-in'}`)
    const body = await res.text()
    try {
      return JSON.parse(body) as T
    } catch {
      throw new Error(`The provider did not answer with JSON to ${params.action ?? 'the sign-in'}`)
    }
  }

  async account(): Promise<XtreamAccount> {
    const data = await this.call<{ user_info?: Record<string, any>; server_info?: Record<string, any> }>()
    const user = data && typeof data === 'object' ? data.user_info : undefined
    if (!user || user.auth === 0) throw new Error('The provider rejected the account name or password')
    const server = data?.server_info ?? {}
    return {
      status: String(user.status ?? 'unknown'),
      expiresAt: user.exp_date ? Number(user.exp_date) * 1000 : null,
      maxConnections: Number(user.max_connections ?? 1) || 1,
      activeConnections: Number(user.active_cons ?? 0) || 0,
      outputFormats: Array.isArray(user.allowed_output_formats) ? user.allowed_output_formats : [],
      timezone: String(server.timezone ?? ''),
      panel: server.xui ? `XUI ${server.version ?? ''}`.trim() : 'Xtream',
    }
  }

  liveCategories() { return this.call<XtreamCategory[]>({ action: 'get_live_categories' }) }
  liveStreams() { return this.call<XtreamLive[]>({ action: 'get_live_streams' }) }
  movieCategories() { return this.call<XtreamCategory[]>({ action: 'get_vod_categories' }) }
  movies() { return this.call<XtreamMovie[]>({ action: 'get_vod_streams' }) }
  seriesCategories() { return this.call<XtreamCategory[]>({ action: 'get_series_categories' }) }
  series() { return this.call<XtreamSeries[]>({ action: 'get_series' }) }
  seriesInfo(seriesId: number) { return this.call<XtreamSeriesInfo>({ action: 'get_series_info', series_id: seriesId }) }
  movieInfo(streamId: number) { return this.call<Record<string, any>>({ action: 'get_vod_info', vod_id: streamId }) }

  async shortEpg(streamId: number, limit = 6): Promise<XtreamEpgEntry[]> {
    const data = await this.call<{ epg_listings?: Array<Record<string, any>> }>({
      action: 'get_short_epg', stream_id: streamId, limit,
    })
    return (data.epg_listings ?? []).map((e) => ({
      title: decodeBase64(String(e.title ?? '')),
      description: decodeBase64(String(e.description ?? '')),
      start: Number(e.start_timestamp) * 1000,
      end: Number(e.stop_timestamp) * 1000,
    }))
  }

  /**
   * The panel's whole programme guide (xmltv.php), as XMLTV text. Read as it arrives and given up past
   * 64 MB; a guide sent as a gzip file is unpacked. A plain request of its own: it is not a stream, so
   * it never goes through the relay and does not take the account's connection.
   */
  async guide(timeoutMs = 120_000, max = GUIDE_MAX): Promise<string> {
    const url = new URL(`${this.source.base}/xmltv.php`)
    url.searchParams.set('username', this.source.username)
    url.searchParams.set('password', this.source.password)
    const res = await fetch(url, { headers: { 'user-agent': USER_AGENT }, signal: AbortSignal.timeout(timeoutMs) })
    if (!res.ok || !res.body) {
      await res.body?.cancel().catch(() => {})
      throw new Error(`The provider answered ${res.status} to the guide`)
    }
    const parts: Buffer[] = []
    let size = 0
    const reader = (res.body as unknown as AsyncIterable<Uint8Array>)[Symbol.asyncIterator]()
    try {
      for (;;) {
        const { value, done } = await reader.next()
        if (done) break
        size += value.length
        if (size > max) throw new Error('The guide is too large')
        parts.push(Buffer.from(value))
      }
    } finally {
      await reader.return?.().catch(() => {})
    }
    let data = Buffer.concat(parts)
    if (data[0] === 0x1f && data[1] === 0x8b) {
      try {
        data = gunzipSync(data, { maxOutputLength: max })
      } catch (e) {
        throw new Error(e instanceof RangeError ? 'The guide is too large' : 'The provider sent a damaged guide')
      }
    }
    return data.toString('utf8')
  }

  private path(kind: string, id: number | string, ext: string): string {
    const { base, username, password } = this.source
    return `${base}/${kind}/${encodeURIComponent(username)}/${encodeURIComponent(password)}/${id}.${ext}`
  }

  /** Endless MPEG-TS, or the panel's own HLS playlist. */
  liveUrl(streamId: number, format: 'ts' | 'm3u8' = 'ts'): string { return this.path('live', streamId, format) }
  movieUrl(streamId: number, ext: string): string { return this.path('movie', streamId, ext || 'mp4') }
  episodeUrl(episodeId: number | string, ext: string): string { return this.path('series', episodeId, ext || 'mp4') }
}
