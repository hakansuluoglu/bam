// Which engine plays live channels on this screen, keyed on the Chromium major in the user agent
// (docs/research/webos-playback.md, "Version gates"), never on canPlayType alone, which lies on
// webOS. Order fixed by the research: the television's own <video> with a declared video/mp2t
// source first, mpegts.js over MSE only when that cannot play, and on a television only from
// Chromium 68 (webOS 4 runs a major garbage collection every 5 s with a MediaSource attached).
import { env } from '../../shared/env'
import { nativeTransport } from '../../shared/playback-diagnostics'

export { mseAllowed } from '../../shared/playback-diagnostics'
import { localSettings } from '../../shared/settings'

export type LiveEngine = 'native' | 'mse'

/** `?engine=` wins, then this screen's setting, then the research order. */
export function engineRequest(): { engine: LiveEngine | 'auto'; reason: 'forced' | 'setting' | 'auto' } {
  const forced = env.forcedEngine()
  if (forced) return { engine: forced, reason: 'forced' }
  const saved = localSettings.get().engine
  if (saved === 'native' || saved === 'mse') return { engine: saved, reason: 'setting' }
  return { engine: 'auto', reason: 'auto' }
}

/** webOS 26 is Chromium 132; any later major is treated as "26 or later" (both open IPTV apps do). */
export function plexApplies(): boolean {
  return env.webos && env.chromium !== null && env.chromium >= 132 && nativeTransport() === 'plex'
}

/**
 * The `type` of the live <source>. Always declared: a source without a type is sniffed, and on
 * webOS 26 sniffing triggers the extra duration requests. The mediaOption JSON must be
 * URL-encoded with encodeURIComponent; raw JSON is ignored by the platform.
 */
export function nativeLiveType(): string {
  if (!plexApplies()) return 'video/mp2t'
  return `video/mp2t;mediaOption=${encodeURIComponent(JSON.stringify({ mediaTransportType: 'PLEX' }))}`
}
