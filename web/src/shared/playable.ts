// Which films and episodes a phone or a computer can open by itself. The television plays every
// container the provider sends (MKV, AVI, MP4); a phone does not, and a film that cannot play must
// never reach the <video> element: the screen shows "TV'de aç" instead of a broken player.
//
// The decision is an allow-list of web containers first and the browser's own answer second. The
// server knows only a film's file extension, never what is inside it, so the browser is asked about
// the container alone. Matroska is deliberately not on the list: current Chrome answers "probably"
// for Matroska with H.264 and AAC, but real MKV films mostly carry AC-3, E-AC-3 or DTS sound that a
// phone or a browser cannot decode (silent or failing playback), and Safari and the iPhone cannot
// open Matroska at all (docs/research/SYNTHESIS.md 2.8). Those films belong to the television.

/** Containers a browser may play, each with the types to ask it about (the first non-empty answer counts). */
const WEB_CONTAINERS: Record<string, string[]> = {
  mp4: ['video/mp4'],
  m4v: ['video/mp4', 'video/x-m4v'],
  mov: ['video/quicktime', 'video/mp4'],
  webm: ['video/webm'],
}

/** "mkv" from "/vod/movie/501.mkv?s=..." or from "MKV"; "" when there is none. */
export function extOf(srcOrExt: string): string {
  const text = String(srcOrExt || '').toLowerCase()
  const match = /\.([a-z0-9]{2,5})(?:[?#]|$)/.exec(text)
  if (match) return match[1]
  return /^[a-z0-9]{2,5}$/.test(text) ? text : ''
}

let probe: HTMLVideoElement | null = null

function canPlay(types: string[], video?: HTMLVideoElement | null): boolean {
  const element = video || probe || (typeof document !== 'undefined' ? (probe = document.createElement('video')) : null)
  if (!element || typeof element.canPlayType !== 'function') return false
  for (const type of types) if (element.canPlayType(type) !== '') return true
  return false
}

/** Whether this browser can open a film or an episode with this extension (or source address) itself. */
export function playableHere(srcOrExt: string, video?: HTMLVideoElement | null): boolean {
  const types = WEB_CONTAINERS[extOf(srcOrExt)]
  return !!types && canPlay(types, video)
}

/** The container as people know it: "MKV", "AVI". */
export function containerName(srcOrExt: string): string {
  return extOf(srcOrExt).toUpperCase()
}
