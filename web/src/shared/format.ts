// How values are written on screen (DESIGN.md sections 3, 6 and 9). Everything here is hand-made:
// Intl output differs between a 2018 television and a current phone, and the copy must not.
import type { Measured, Variant } from './types'

/** A number with a decimal comma: 8.8 -> "8,8". */
export function decimal(value: number, digits = 1): string {
  return (Math.round(value * Math.pow(10, digits)) / Math.pow(10, digits)).toFixed(digits).replace('.', ',')
}

/** "8,8 Mbit/sn" */
/** A measured rate as a number: 0 when it was never measured (the server sends null then). */
export function measuredRate(measured: { mbps: number | null } | null | undefined): number {
  return measured && measured.mbps ? measured.mbps : 0
}

export function bitrate(mbps: number): string {
  return `${decimal(mbps)} Mbit/sn`
}

/** Picture height with frame rate: "1080p50", "2160p25". Without a known frame rate: "1080p". */
export function resolution(measured: Pick<Measured, 'height' | 'fps'>): string {
  const fps = Math.round(measured.fps)
  return `${measured.height}p${fps > 0 ? fps : ''}`
}

/** A codec as the provider acronyms are written: "h264" -> "H.264", "hevc" -> "HEVC". */
export function codecName(codec: string | null | undefined): string {
  const c = (codec || '').toLowerCase()
  if (c === 'h264' || c === 'avc' || c === 'avc1') return 'H.264'
  if (c === 'hevc' || c === 'h265' || c === 'hvc1' || c === 'hev1') return 'HEVC'
  if (c === 'mpeg2' || c === 'mpeg2video') return 'MPEG-2'
  return c.toUpperCase()
}

export type VersionFacts =
  /** Played before: the three figure columns (`bitrate` empty when no rate was seen). */
  | { kind: 'measured'; resolution: string; codec: string; bitrate: string }
  /** One sentence in place of the three columns. */
  | { kind: 'note'; text: string }

/** The figures of a version row: its measurements, "Henüz ölçülmedi" or "Şu an açılmıyor". */
export function versionFacts(variant: Pick<Variant, 'resting' | 'measured'>): VersionFacts {
  if (variant.resting) return { kind: 'note', text: 'Şu an açılmıyor' }
  if (!variant.measured) return { kind: 'note', text: 'Henüz ölçülmedi' }
  return {
    kind: 'measured',
    resolution: resolution(variant.measured),
    codec: codecName(variant.measured.codec),
    // A look too short to see a data rate leaves the rate out rather than claim 0,0 Mbit/sn.
    bitrate: measuredRate(variant.measured) > 0 ? bitrate(measuredRate(variant.measured)) : '',
  }
}

/** "3 sürüm" */
export function versionCount(n: number): string {
  return `${n} sürüm`
}

/** Phone result rows: "3 sürüm" or "Tek sürüm". */
export function versionCountOrSingle(n: number): string {
  return n > 1 ? versionCount(n) : 'Tek sürüm'
}

/** "2 / 12" */
export function counter(position: number, total: number): string {
  return `${position} / ${total}`
}

const two = (n: number) => (n < 10 ? `0${n}` : String(n))

/** The clock: "21:47". */
export function clock(date: Date = new Date()): string {
  return `${two(date.getHours())}:${two(date.getMinutes())}`
}

/** A programme time from a ms timestamp: "20:00". */
export function clockAt(ms: number): string {
  return clock(new Date(ms))
}

/** Running time of a film: "1 sa 52 dk", "47 dk". "" when unknown. */
export function runningTime(seconds: number): string {
  const minutes = Math.round(seconds / 60)
  if (!(minutes > 0)) return ''
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  if (!h) return `${m} dk`
  return m ? `${h} sa ${m} dk` : `${h} sa`
}

/** A position in a film: "12:07", "1:02:03". */
export function playhead(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  return h ? `${h}:${two(m)}:${two(s % 60)}` : `${m}:${two(s % 60)}`
}

/** Seconds for the provenance line, from ms: 640 -> "0,6", 12300 -> "12". */
export function openedSeconds(ms: number): string {
  const s = ms / 1000
  return s < 10 ? decimal(s) : String(Math.round(s))
}

/** "6 sn tampon" */
export function bufferText(seconds: number): string {
  return `${Math.max(0, Math.floor(seconds))} sn tampon`
}

/** "S02 B05" */
export function episodeLabel(season: number, episode: number): string {
  return `S${two(season)} B${two(episode)}`
}

/** A thousands-separated count for the setup sentences: 2169 -> "2.169". */
export function count(n: number): string {
  return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.')
}

export interface MarkParts {
  /** The small line above the figure; "" for a one-word name. */
  stem: string
  /** The large figure, already cut to 9 characters. */
  figure: string
  /** Which type step the figure takes (DESIGN.md 6.3): by its length. */
  step: 1 | 2 | 3 | 4
}

/**
 * The two lines of a channel mark (DESIGN.md 6.3). Figure: the last word when it is a number or a
 * single character, otherwise the first word. Stem: the rest of the name.
 */
export function markParts(name: string): MarkParts {
  const words = name.trim().split(/\s+/).filter(Boolean)
  if (!words.length) return { stem: '', figure: '', step: 1 }
  let figure = words[0]
  let stem = words.slice(1).join(' ')
  const last = words[words.length - 1]
  if (words.length > 1 && (/^\d+([.,]\d+)?$/.test(last) || last.length === 1)) {
    figure = last
    stem = words.slice(0, -1).join(' ')
  }
  const length = figure.length
  const step = length <= 2 ? 1 : length === 3 ? 2 : length <= 5 ? 3 : 4
  return { stem, figure: figure.slice(0, 9), step }
}

/**
 * A playlist link as it may be shown after a paste (DESIGN.md 6.12): the account parts become eight
 * bullets each. Covers both link shapes: /playlist/<user>/<password>/... and ?username=..&password=..
 */
export function maskPlaylistLink(link: string): string {
  const dots = '••••••••'
  let out = link.replace(/([?&](?:username|password|user|pass)=)[^&#]*/gi, `$1${dots}`)
  out = out.replace(/^([a-z]+:\/\/[^/]+\/(?:playlist|live|get)\/)([^/?#]+)\/([^/?#]+)/i, `$1${dots}/${dots}`)
  return out
}
