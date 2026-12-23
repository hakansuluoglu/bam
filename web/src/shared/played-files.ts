// The file address of the films this device started, newest last. The home answer's
// continue-watching entries carry no file type, and a film is otherwise found again by its name
// through search, which lists one entry per name: when the catalogue has the same title in two
// groups, the other entry is never found. A film started here can always be played again.
import type { PlayItem } from './types'

const KEY = 'bam.films.started'
const KEEP = 60

/** [id, src] pairs, oldest first (an array: object keys that look like numbers lose their order). */
function read(): Array<[string, string]> {
  try {
    const raw = localStorage.getItem(KEY)
    const list = raw ? JSON.parse(raw) : []
    return Array.isArray(list) ? list : []
  } catch {
    return []
  }
}

/** Keeps the file address of a film as it starts here; anything else is ignored. */
export function rememberFile(item: PlayItem): void {
  if (item.kind !== 'movie' || !item.src) return
  const list = read().filter((pair) => pair[0] !== item.id)
  list.push([item.id, item.src])
  try {
    localStorage.setItem(KEY, JSON.stringify(list.slice(-KEEP)))
  } catch {
    // Storage full or refused: the film is then found by search only.
  }
}

/** The file type ("mkv", "mp4") of a film started on this device, or null. */
export function startedFileType(id: string | number): string | null {
  const key = String(id)
  const pair = read().filter((p) => p[0] === key)[0]
  const match = pair ? /\.([A-Za-z0-9]{2,5})(?:\?|$)/.exec(pair[1]) : null
  return match ? match[1] : null
}
