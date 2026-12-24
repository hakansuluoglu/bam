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
export function resolution(measured: Pick<Measured, 'height' | 'fps'> & { interlaced?: boolean }): string {
  const fps = Math.round(measured.fps)
  // An interlaced picture is named by its fields, as broadcasters do: 1080i50, not 1080p25.
  if (measured.interlaced) return `${measured.height}i${fps > 0 ? fps * 2 : ''}`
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

/** "6 sn buffer" */
export function bufferText(seconds: number): string {
  return `${Math.max(0, Math.floor(seconds))} sn buffer`
}

/** "S02 B05" */
export function episodeLabel(season: number, episode: number): string {
  return `S${two(season)} B${two(episode)}`
}

/** A thousands-separated count for the setup sentences: 1250 -> "1.250". */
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

/** What stands for a hidden user name or password. */
export const DOTS = '••••••••'
/** Scheme and host of a link, or a host without its scheme ("host.tld:8080", "host:8080"). */
const ORIGIN = '(?:[a-z][a-z0-9+.-]*:\\/\\/[^/?#\\s]+|[a-z0-9-]+(?:\\.[a-z0-9-]+)+(?::\\d+)?|[a-z0-9-]+:\\d+)'
const LINK_START = new RegExp(`^${ORIGIN}(?:[/?#]|$)`, 'i')
/** A link cut into its origin, its path and the rest (query, fragment). */
const LINK_PARTS = new RegExp(`^(${ORIGIN})(\\/[^?#]*)?(.*)$`, 'i')
/** A link's scheme anywhere in a word, as in a link glued to its label ("M3U:http://…"). */
const SCHEME = /[a-z][a-z0-9+.-]*:\/\//i
/** First path parts that carry the account after them: /live/<user>/<password>/..., /playlist/... */
const NAMED = /^(?:playlist|live|movie|series|timeshift|get)$/i
/** A plain list file, with no digit in its name (/tr/kanallar.m3u): a stream number has one. */
const PLAIN_LIST = /^[^\d.][^\d]*\.(?:m3u8?|php|txt|xml|json|pls|xspf)$/i
/**
 * Account values in a query: ?username=..&password=.. (also after "&amp;" copied out of a web page),
 * up to the next "&" ("#" included: in a password pasted unencoded it is part of it).
 */
const QUERY_PAIR = /((?:^|[?&;])(?:username|password|user|pass)=)[^&\s]*/gi
/**
 * Words that announce a user name or a password in a provider's message ("Kullanıcı adı:",
 * "Şifreniz:", "Username="): group 1 is the colon, group 2 what follows it in the same word. Longer
 * words come first, so "username:" is not read as "user" and a stray "name:".
 */
const LABEL = /^(?:kullan[ıiİ]c[ıiİ]|ad[ıiİ]?|[şs][ıiİ]fre|parola|username|user|name|login|password|passwd|pass|pwd)(?:n[ıiİ]z|n)?([:=])?(.*)$/i
/** Quotes, brackets and sentence marks around a link in a message. */
const LEAD = /^[("'<«“‘*]+/
const TRAIL = /[.,;:!?)\]}>'"»”’*]+$/

/**
 * Which path parts of a link hold an account, by position: the two after /playlist, /live, /movie,
 * /series, /timeshift or /get; otherwise the first two of any path of two or more parts, unless its
 * last part is a plain list file (PLAIN_LIST: /tr/kanallar.m3u, /iptv/ulkeler/tr.m3u stay readable)
 * and its third part, if any, does not start with a digit. The server reads /<user>/<password>/123.ts,
 * and /<user>/<password>/1.m3u too, as an account; a bare /<user>/<password> is one step from that,
 * and so is anything typed after the stream number (/<user>/<password>/123.ts/a.m3u). Empty parts
 * ("//") do not count, as on the server. Returns the path cut at "/" and the indexes to hide.
 */
function accountParts(path: string): { pieces: string[]; hide: number[] } {
  const pieces = path.split('/')
  const parts: number[] = []
  for (let i = 0; i < pieces.length; i += 1) if (pieces[i]) parts.push(i)
  let hide: number[] = []
  if (parts.length && NAMED.test(pieces[parts[0]])) hide = parts.slice(1, 3)
  else if (parts.length >= 2 && ((parts.length >= 3 && /^\d/.test(pieces[parts[2]])) || !PLAIN_LIST.test(pieces[parts[parts.length - 1]]))) {
    hide = parts.slice(0, 2)
  }
  return { pieces, hide }
}

function maskLink(link: string): string {
  let out = link.replace(QUERY_PAIR, `$1${DOTS}`)
  // http://user:password@host/... (up to the last "@" before the path, as a browser reads it)
  out = out.replace(/^([a-z][a-z0-9+.-]*:\/\/)([^/?#\s]*)@/i, (_all, scheme: string, info: string) => `${scheme}${info.indexOf(':') >= 0 ? `${DOTS}:${DOTS}` : DOTS}@`)
  const cut = LINK_PARTS.exec(out)
  if (!cut || !cut[2]) return out
  const { pieces, hide } = accountParts(cut[2])
  for (let i = 0; i < hide.length; i += 1) pieces[hide[i]] = DOTS
  return cut[1] + pieces.join('/') + cut[3]
}

/** One word of pasted text with the quotes and marks around it set aside: [before, word, after]. */
function unwrap(word: string): [string, string, string] {
  const lead = LEAD.exec(word)
  const head = lead ? lead[0] : ''
  const rest = word.slice(head.length)
  const trail = TRAIL.exec(rest)
  const tail = trail ? trail[0] : ''
  return [head, rest.slice(0, rest.length - tail.length), tail]
}

/**
 * A playlist link, or whatever was pasted into the link field, as it may be shown (DESIGN.md 6.12
 * and 11.15): every user name and password becomes eight bullets. In a link: ?username=..&password=..
 * (get.php, player_api.php), the path parts accountParts names (/live/<user>/<password>/...,
 * /<user>/<password>/123.ts, a bare /<user>/<password>), and user:password@host. In a longer text (a
 * provider's message), every link in it, also one glued to its label ("M3U:http://…"), the word
 * after "Kullanıcı adı:", "Şifre:" and the like, and the word after any other "Label:" that is not a
 * link ("Hesap: …", "PIN: …").
 */
export function maskPlaylistLink(text: string): string {
  const parts = text.split(/(\s+)/)
  let hideNext = false
  let valueNext = false
  let label = false
  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i]
    if (!part || /^\s/.test(part)) continue
    const afterLabel = hideNext
    const afterColon = valueNext
    const wasLabel = label
    hideNext = false
    valueNext = false
    label = false
    if (afterLabel || (afterColon && part.indexOf('://') < 0)) {
      // The value after "Şifre:", whatever it looks like ("abc.def" would pass for a host name).
      parts[i] = DOTS
      continue
    }
    if (wasLabel && /^[:=\-–—]+$/.test(part)) {
      hideNext = true // "Şifre : abc", "Şifre - abc"
      continue
    }
    const [head, word, tail] = unwrap(part)
    if (LINK_START.test(word)) {
      parts[i] = head + maskLink(word) + tail
      continue
    }
    const glued = word.search(SCHEME)
    if (glued > 0) {
      parts[i] = head + word.slice(0, glued) + maskLink(word.slice(glued)) + tail // "M3U:http://…"
      continue
    }
    const named = LABEL.exec(part)
    if (named && named[1] && named[2]) parts[i] = part.slice(0, part.length - named[2].length) + DOTS // "Şifre:abc"
    else if (named && named[1]) hideNext = true // "Şifre:", the value follows
    else if (named && !named[2]) label = true // "Kullanıcı" of "Kullanıcı adı: ...", or "Şifre" before " : "
    else if (/[:=]$/.test(part)) valueNext = true // "Hesap:", "PIN:", the "kodu:" of "Kullanıcı kodu:", a lone ":"
    else if (wasLabel) parts[i] = DOTS // "Şifre abc": the value right after the label words
    else parts[i] = part.replace(QUERY_PAIR, `$1${DOTS}`)
  }
  return parts.join('')
}

/** How surely a link is the playlist: 3 an account link, 2 a playlist file, 1 any other link. */
function linkWeight(link: string): number {
  if (/[?&;]username=[^&#]/i.test(link) && /[?&;]password=[^&#]/i.test(link)) return 3
  const parts = LINK_PARTS.exec(link)
  const path = parts && parts[2] ? parts[2].split('/').filter(Boolean) : []
  if ((path.length >= 3 && NAMED.test(path[0])) || (path.length === 3 && /^\d+(\.[a-z0-9]+)?$/i.test(path[2]))) return 3
  if (/\/get\.php(?:[?#]|$)|\.m3u8?(?:[?#]|$)|\/playlist\//i.test(link)) return 2
  return 1
}

/**
 * The playlist link in a longer pasted text, such as a provider's whole message ("Kullanıcı adı: …
 * Şifre: … M3U: http://…"): the http(s) link that most looks like an account or a playlist (the
 * first of equals), without the label glued before it ("M3U:http://…") or the marks after it. null
 * when the text holds no http(s) link.
 */
export function playlistLinkIn(text: string): string | null {
  let best: string | null = null
  let weight = 0
  const words = text.split(/\s+/)
  for (let i = 0; i < words.length; i += 1) {
    const at = words[i].search(/https?:\/\//i)
    if (at < 0) continue
    const link = unwrap(words[i].slice(at))[1]
    if (!/^https?:\/\/[^/?#\s]/i.test(link)) continue
    const w = linkWeight(link)
    if (w > weight) {
      best = link
      weight = w
    }
  }
  return best
}
