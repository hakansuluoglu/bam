// What the television's player is using right now, for a diagnostics line (the settings screen,
// the player screen). Written by web/src/tv/player only; anyone may read it. Also holds the one
// playback switch the research asks to keep changeable without reinstalling the app: the webOS 26
// transport for native MPEG-TS (docs/research/SYNTHESIS.md 2.2). The server has no setting for it
// yet, so it is kept on this screen, off unless switched on.
import { readStored, writeStored } from './device'
import { env } from './env'
import type { PlayEngine } from './player'
import { createStore, type Store } from './store'

/**
 * How native MPEG-TS is declared on webOS. "uri" is the platform default. "plex" adds
 * `mediaOption={"mediaTransportType":"PLEX"}` to the source type, which skips the duration probe
 * webOS 26 (Chromium 132) makes with extra connections. Undocumented by LG; only ever applied on
 * webOS with Chromium 132 or newer.
 */
export type NativeTransport = 'uri' | 'plex'

export interface PlaybackDiagnostics {
  /** The engine playing now, or the one the last start used; null before anything played. */
  engine: PlayEngine | null
  /** Why that engine: the address switch, this screen's setting, the research order, or a fallback. */
  reason: 'forced' | 'setting' | 'auto' | 'fallback' | null
  /** The `type` of the <source> element on the native path ("video/mp2t", with the mediaOption when on). */
  nativeType: string | null
  /** The transport preference, and whether this engine applies it (webOS, Chromium 132 or newer). */
  transport: NativeTransport
  transportApplied: boolean
  /** The engine's Chromium major and whether this is an LG television. */
  chromium: number | null
  webos: boolean
  /** mpegts.js may be used here (Chromium 68 or newer on a television, any MSE browser elsewhere). */
  mseAllowed: boolean
  /** Automatic reloads since the last deliberate start (same token). */
  reloads: number
  /** The last thing that made the player reload, in English, for logs. */
  lastFailure: string | null
  /** The picture was lost and the player is reconnecting (same token): the banner says so. */
  reconnecting: boolean
  /** The `s` of the current start: one deliberate play, kept across every automatic reload. */
  token: string | null
  /** The launch parameter the webOS shell passed (`launch=` in the address), raw; null when none. */
  launch: string | null
}

/**
 * Whether mpegts.js may run here. On a television: Chromium 68 or newer (never webOS 4, which runs a
 * major garbage collection every 5 s with a MediaSource attached). Elsewhere (the television stage
 * in a desktop browser) any engine with Media Source Extensions. The player and the settings screen
 * both follow this one rule.
 */
export function mseAllowed(): boolean {
  const w = window as unknown as { MediaSource?: { isTypeSupported?: (type: string) => boolean } }
  if (!w.MediaSource || typeof w.MediaSource.isTypeSupported !== 'function') return false
  if (!env.webos) return true
  return env.chromium !== null && env.chromium >= 68
}

const TRANSPORT_KEY = 'bam.tv.transport'

/** `?transport=plex|uri` in the address wins over the saved choice. */
export function nativeTransport(): NativeTransport {
  const forced = env.query('transport')
  if (forced === 'plex' || forced === 'uri') return forced
  return readStored(TRANSPORT_KEY) === 'plex' ? 'plex' : 'uri'
}

/** Changes the transport for the next start on this television. */
export function setNativeTransport(value: NativeTransport): void {
  writeStored(TRANSPORT_KEY, value)
  playbackDiagnostics.patch({ transport: value })
}

export const playbackDiagnostics: Store<PlaybackDiagnostics> = createStore<PlaybackDiagnostics>({
  engine: null,
  reason: null,
  nativeType: null,
  transport: nativeTransport(),
  transportApplied: false,
  chromium: env.chromium,
  webos: env.webos,
  mseAllowed: false,
  reloads: 0,
  lastFailure: null,
  reconnecting: false,
  token: null,
  launch: null,
})

/** One Turkish line for a diagnostics row: which player plays, and why. */
export function describeEngine(d: PlaybackDiagnostics): string {
  if (!d.engine) return 'Henüz bir şey açılmadı'
  // Named by whose player it is, as in Ayarlar: the family never sees the library names.
  const name = d.engine === 'native' ? 'Televizyonun kendi oynatıcısı' : 'Bam’ın oynatıcısı'
  const why =
    d.reason === 'forced' ? ', adresle seçildi'
      : d.reason === 'setting' ? ', ayarla seçildi'
        : d.reason === 'fallback' ? ', kendi oynatıcısı açamadığı için'
          : ''
  const transport = d.engine === 'native' && d.transportApplied ? ', kesinti önleme açık' : ''
  return `${name}${why}${transport}`
}
