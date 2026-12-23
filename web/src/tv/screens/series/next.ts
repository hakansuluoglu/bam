// Which episode comes next, and noticing that an episode started from the series page has ended.
//
// The player has no "ended" state of its own: an episode is over when its position reaches its
// duration (or the player went idle right there). The series page is not mounted under the player,
// so the end is kept here; the page offers the next episode with a countdown when it shows again.
// If the player is still on top at that moment it is closed, so the offer is what the viewer sees.
import { createStore } from '../../../shared/store'
import type { Episode, Season } from '../../../shared/types'
import { nav, player } from '../../app'

export interface Ended {
  seriesId: number
  episodeId: string
  at: number
}

/** The last episode that ran to its end; null once the page has taken it. */
export const endedStore = createStore<Ended | null>(null)

/** An ended episode is offered only this long afterwards: coming back hours later starts nothing. */
const OFFER_FOR_MS = 3 * 60 * 1000
/** The last seconds count as the end: a stream seldom stops exactly on its last frame. */
const END_SLACK_S = 1.5
/**
 * The player closes a film by itself when the element ends within its last 3 s, and progress is
 * reported about once a second: going idle this close to the end means it ran out, not a stop.
 */
const IDLE_END_SLACK_S = 5

let stopWatching: (() => void) | null = null

/**
 * Episodes that ran to their end on this television. The server's position for them is kept, but
 * the length it lists comes from the catalogue and need not be the stream's own, so the end seen
 * here is what marks them watched.
 */
const endedHere: Record<string, boolean> = {}

export function hasEndedHere(episodeId: string): boolean {
  return !!endedHere[episodeId]
}

function nearEnd(p: { position: number; duration: number }, slack = END_SLACK_S): boolean {
  return p.duration > 0 && p.position >= p.duration - slack
}

/** Follows one episode until it ends, another start replaces it, or it is stopped. */
export function watchEpisode(episodeId: string, seriesId: number): void {
  if (stopWatching) stopWatching()
  delete endedHere[episodeId]
  let last = { position: 0, duration: 0 }
  let unsubscribe: Array<() => void> = []
  const stop = () => {
    for (const fn of unsubscribe) fn()
    unsubscribe = []
    if (stopWatching === stop) stopWatching = null
  }
  const finish = () => {
    stop()
    endedHere[episodeId] = true
    endedStore.set({ seriesId, episodeId, at: Date.now() })
    const snapshot = player.getSnapshot()
    if (snapshot.item && snapshot.item.kind === 'episode' && snapshot.item.id === episodeId) player.stop()
    if (nav.current().name === 'player') nav.back()
  }
  const check = () => {
    const snapshot = player.getSnapshot()
    const item = snapshot.item
    const mine = !!item && item.kind === 'episode' && item.id === episodeId
    if (!mine) {
      if (snapshot.state === 'idle' && nearEnd(last, IDLE_END_SLACK_S)) finish()
      else stop()
      return
    }
    // The start itself goes through `starting`; only a running picture can have ended.
    if (snapshot.state === 'starting') return
    const progress = player.getProgress()
    if (progress.duration > 0) last = { position: progress.position, duration: progress.duration }
    if (nearEnd(last) && snapshot.state !== 'taken' && snapshot.state !== 'failed') finish()
  }
  unsubscribe = [player.subscribe(check), player.subscribeProgress(check)]
  stopWatching = stop
}

/** The ended episode of this series, if it ended a moment ago; it is handed out once. */
export function takeEnded(seriesId: number): Ended | null {
  const ended = endedStore.get()
  if (!ended || ended.seriesId !== seriesId) return null
  endedStore.set(null)
  return Date.now() - ended.at < OFFER_FOR_MS ? ended : null
}

export interface Spot {
  /** Index into the seasons. */
  s: number
  /** Index into that season's episodes. */
  e: number
}

export interface EpisodeProgress {
  position: number
  /** Seconds; 0 when nobody knows. */
  duration: number
}

/** Watched: at the last minute and a half, or past 95 %. Unknown length: never counted as watched. */
export function isWatched(p: EpisodeProgress): boolean {
  return p.position > 0 && p.duration > 0 && (p.position >= p.duration * 0.95 || p.duration - p.position < 90)
}

/** Started and not finished: Tamam continues it. */
export function isStarted(p: EpisodeProgress): boolean {
  return p.position > 30 && !isWatched(p)
}

/** The episode after this one, across seasons; null after the last. */
export function after(seasons: Season[], spot: Spot): Spot | null {
  if (spot.e + 1 < seasons[spot.s].episodes.length) return { s: spot.s, e: spot.e + 1 }
  for (let s = spot.s + 1; s < seasons.length; s++) if (seasons[s].episodes.length) return { s, e: 0 }
  return null
}

export function find(seasons: Season[], episodeId: string): Spot | null {
  for (let s = 0; s < seasons.length; s++) {
    const list = seasons[s].episodes
    for (let e = 0; e < list.length; e++) if (list[e].id === episodeId) return { s, e }
  }
  return null
}

/**
 * The episode to put the plate on: the furthest one the household has started, when it is not
 * finished; otherwise the one after it; the very first when nothing was watched yet.
 */
export function nextUp(seasons: Season[], progressOf: (episode: Episode) => EpisodeProgress): Spot | null {
  let first: Spot | null = null
  let furthest: Spot | null = null
  for (let s = 0; s < seasons.length; s++) {
    const list = seasons[s].episodes
    for (let e = 0; e < list.length; e++) {
      if (!first) first = { s, e }
      if (progressOf(list[e]).position > 30) furthest = { s, e }
    }
  }
  if (!furthest) return first
  if (!isWatched(progressOf(seasons[furthest.s].episodes[furthest.e]))) return furthest
  return after(seasons, furthest) || furthest
}
