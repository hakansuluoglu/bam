// Stream addresses and play tokens: the "Who gets the connection" rules of docs/api.md in one place.
//
// The provider allows one stream. The newest decision by a person wins; an automatic retry never does.
//   1. Every deliberate start (a press, a tap, a `play` command for this screen) gets a NEW token.
//   2. Everything automatic that follows from that start uses the SAME token: watchdog reloads,
//      reconnects, playlist polls, byte ranges, a change of version after a failure.
//   3. Before an automatic retry, ask `mayRetry(token)`. false means another screen took the
//      connection: stop, show "{name} başka ekranda açıldı" and offer "Burada devam et", which is a
//      deliberate start again (new token).
import { api } from './api'
import { readStored, writeStored } from './device'
import { serverUrl } from './http'
import type { Channel, Episode, Movie, PlayItem, StreamRef } from './types'

// The server counts a token as a person's decision only when it starts with the key it gives its own
// screens (at registration and in every `hello`). Without it a start still plays when the connection
// is free, but cannot take it from another screen. Remembered, so the first tap after opening the
// app does not have to wait for registration.
const KEY_STORE = 'bam.key'
let tokenKey = readStored(KEY_STORE) || ''

/** Called by the session with the key from the server's registration answer and `hello`. */
export function setTokenKey(key: string | null | undefined): void {
  if (!key || key === tokenKey || !/^[a-z0-9]{8,32}$/.test(key)) return
  tokenKey = key
  writeStored(KEY_STORE, key)
}

/** A new token for one deliberate start: the server's key, a dot, and 12 random characters of a-z and 0-9. */
export function newPlayToken(): string {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789'
  const bytes = new Uint8Array(12)
  // crypto.randomUUID is missing on Chromium 53 and on every plain-http page; getRandomValues is not.
  const source = typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function' ? crypto : null
  if (source) source.getRandomValues(bytes)
  let token = ''
  for (let i = 0; i < bytes.length; i++) {
    const n = source ? bytes[i] : Math.floor(Math.random() * 256)
    token += alphabet.charAt(n % alphabet.length)
  }
  return tokenKey ? `${tokenKey}.${token}` : token
}

function addQuery(path: string, pairs: Array<[string, string]>): string {
  let out = path
  for (const [key, value] of pairs) out += `${out.indexOf('?') < 0 ? '?' : '&'}${key}=${encodeURIComponent(value)}`
  return out
}

export type StreamForm =
  /** Live as endless MPEG-TS for a plain <video> element (the television's native player): the response ends at a clock jump and the watchdog reloads the same address. */
  | 'ts-native'
  /** Live as endless MPEG-TS for a software player (mpegts.js): the stream continues across a clock jump. */
  | 'ts'
  /** Live as HLS (Safari, iPhone, hls.js). */
  | 'hls'
  /** A film or an episode: a file with byte ranges. */
  | 'file'

/**
 * The address to load for `item` under `token`. Use the same token for every reload of the same start.
 * Throws when the item has no such form (HLS exists for live only).
 */
export function streamUrl(item: PlayItem, token: string, form: StreamForm): string {
  if (item.kind !== 'live') return serverUrl(addQuery(item.src, [['s', token]]))
  if (form === 'hls') {
    if (!item.hls) throw new Error('This item has no HLS address')
    return serverUrl(addQuery(item.hls, [['s', token]]))
  }
  return serverUrl(addQuery(item.src, form === 'ts-native' ? [['s', token], ['splice', 'close']] : [['s', token]]))
}

/** The form to ask `streamUrl` for when nothing else decides it. */
export function defaultForm(item: PlayItem, player: 'video' | 'mpegts' | 'hls'): StreamForm {
  if (item.kind !== 'live') return 'file'
  return player === 'video' ? 'ts-native' : player === 'hls' ? 'hls' : 'ts'
}

/**
 * Ask before every automatic retry. false: the connection was taken by another screen, do not retry.
 * `by` names what holds it now. A server that cannot be reached counts as "may retry": the watchdog
 * keeps trying until the server is back.
 */
export function mayRetry(token: string): Promise<{ retry: boolean; by: StreamRef | null }> {
  return api.streamCheck(token).then(
    (check) => ({ retry: !check.taken, by: check.taken ? check.holding[0] ?? null : null }),
    () => ({ retry: true, by: null }),
  )
}

/** Whether a `taken` event's `lost` stream is the item this screen plays. A stream the server could not name (null) is never ours. */
export function isSameStream(ref: StreamRef | null, item: PlayItem | null): boolean {
  return !!ref && !!item && ref.kind === item.kind && String(ref.id) === String(item.id)
}

/**
 * Exactly one version of a live channel, with no fallback to the channel's other versions
 * (`/live/e/<version>.ts`). For a player that walks the versions itself; `streamUrl` with a live
 * item lets the server fall back instead. Same token rules as `streamUrl`.
 */
export function versionStreamUrl(variantId: number, token: string, form: 'ts-native' | 'ts'): string {
  const pairs: Array<[string, string]> = form === 'ts-native' ? [['s', token], ['splice', 'close']] : [['s', token]]
  return serverUrl(addQuery(`/live/e/${variantId}.ts`, pairs))
}

/**
 * The channel's own address (`/live/c/`, `/hls/c/`) asking for `variantId` first instead of the version
 * the item names, with the same fallback to the channel's other versions: for a player that joins the
 * version another screen keeps running rather than move the channel to its own. Same token rules as `streamUrl`.
 */
export function channelStreamUrl(item: PlayItem, variantId: number, token: string, form: 'ts-native' | 'ts' | 'hls'): string {
  const id = encodeURIComponent(item.id)
  const asking = Object.assign({}, item, { src: `/live/c/${id}.ts?prefer=${variantId}`, hls: `/hls/c/${id}/index.m3u8?prefer=${variantId}` })
  return streamUrl(asking, token, form)
}

// --- play items from catalog objects (the same shapes POST /api/play answers with) -----------

/** A channel as something to play. `variantId` defaults to the household's choice. */
export function liveItem(channel: Channel, variantId?: number): PlayItem {
  const wanted = variantId ?? channel.preferred
  const variant = channel.variants.filter((v) => v.id === wanted)[0] ?? channel.variants[0]
  const id = encodeURIComponent(channel.id)
  return {
    kind: 'live',
    id: channel.id,
    variantId: variant ? variant.id : wanted,
    name: channel.name,
    label: variant ? variant.label : undefined,
    logo: channel.logo,
    src: `/live/c/${id}.ts?prefer=${variant ? variant.id : wanted}`,
    hls: `/hls/c/${id}/index.m3u8?prefer=${variant ? variant.id : wanted}`,
  }
}

/** A film as something to play. `position` defaults to where the household stopped. */
export function movieItem(movie: Movie, position?: number): PlayItem {
  return {
    kind: 'movie',
    id: String(movie.id),
    name: movie.name,
    label: movie.year,
    logo: movie.poster,
    src: `/vod/movie/${movie.id}.${movie.ext}`,
    position: position ?? movie.resume ?? 0,
  }
}

/** An episode as something to play: name is the series, label is "S02 B05". */
export function episodeItem(episode: Episode, series: { id: number; name: string; poster?: string }, season: number, position?: number): PlayItem {
  const two = (n: number) => (n < 10 ? `0${n}` : String(n))
  return {
    kind: 'episode',
    id: episode.id,
    name: series.name,
    label: `S${two(season)} B${two(episode.episode)}`,
    logo: series.poster,
    src: episode.src,
    position: position ?? episode.resume ?? 0,
    seriesId: series.id,
  }
}
