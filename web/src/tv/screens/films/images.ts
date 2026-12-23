// Posters are asked for only once focus has rested, a few at a time, nearest first, so a held key
// never waits on a picture and the television decodes only what is on or next to the screen.
// What arrived and what failed is kept for the app's life: a 404 is not cached by the browser
// (the server sends no-store), and asking again on every visit would cost a request per tile.
import { serverUrl } from '../../../shared/http'

export type PosterState = 'ok' | 'failed' | 'loading'

const MAX_AT_ONCE = 4

const states: Record<string, PosterState> = {}
let queue: string[] = []
let running = 0
let version = 0
const listeners: Array<() => void> = []

function changed(): void {
  version += 1
  for (const listener of listeners.slice()) listener()
}

function start(path: string): void {
  states[path] = 'loading'
  running += 1
  const image = new Image()
  const done = (state: PosterState) => {
    image.onload = null
    image.onerror = null
    states[path] = state
    running -= 1
    changed()
    pump()
  }
  image.onload = () => done(image.naturalWidth > 0 ? 'ok' : 'failed')
  image.onerror = () => done('failed')
  image.src = serverUrl(path)
}

function pump(): void {
  while (running < MAX_AT_ONCE && queue.length) {
    const path = queue.shift() as string
    if (!states[path]) start(path)
  }
}

/**
 * The posters wanted now, nearest first. Replaces whatever was still waiting: pictures for rows
 * the viewer already left are not fetched. Requests already on their way finish.
 */
export function wantPosters(paths: string[]): void {
  queue = paths.filter((path, i) => !!path && !states[path] && paths.indexOf(path) === i)
  pump()
}

export function posterState(path: string): PosterState | undefined {
  return path ? states[path] : undefined
}

export const posterStore = {
  subscribe(listener: () => void): () => void {
    listeners.push(listener)
    return () => {
      const at = listeners.indexOf(listener)
      if (at >= 0) listeners.splice(at, 1)
    }
  },
  get: (): number => version,
}
