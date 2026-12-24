// "TV'de aç": the one way every screen of this app sends something to the television (or, for a
// version change, to whichever screen it is on air). POST /api/play with this device as `from`,
// then the answer said as it is: delivered, the app being started, or the television asleep.
import { savedDeviceId } from '../../shared/device'
import { OfflineError } from '../../shared/http'
import { createStore, type ReadStore } from '../../shared/store'
import type { Channel, Device, Episode, Movie, PlayItem, PlayRequest, PlayResponse } from '../../shared/types'
import { session } from './runtime'
import { toast } from './toast'
import { itemTitle, words } from './words'

/** What to send. A channel plays its household version unless `variantId` names one. */
export type TvTarget =
  | { channel: Pick<Channel, 'id' | 'name' | 'variants' | 'preferred'>; variantId?: number; remember?: boolean }
  | { movie: Pick<Movie, 'id' | 'name' | 'year'>; position?: number }
  | { episode: Pick<Episode, 'id' | 'ext' | 'episode'>; series: { id: number; name: string }; season: number; position?: number }
  | { item: PlayItem }

export type TvOutcome =
  /** The screen confirmed the command: it is starting now. */
  | 'delivered'
  /** The television was on and the server started its app; the app picks the command up. */
  | 'launched'
  /** The television is off or cannot be started from here; the command waits up to 3 minutes. */
  | 'needsLaunch'
  /** Nothing will start: the request failed, or the app is gone from the television (`response` set, `error` null). */
  | 'failed'

export interface TvSendResult {
  outcome: TvOutcome
  /** The sentence that was shown. */
  message: string
  response: PlayResponse | null
  error: Error | null
}

export interface TvSendState {
  /** "live:trt-1", "movie:501", "episode:9001": what was sent last; null before anything was. */
  key: string | null
  /** Live: the version that was asked for, when one was named. */
  variantId: number | null
  /** "TRT 1 4K": how the last item is said. */
  what: string
  phase: 'idle' | 'sending' | 'sent' | 'waiting' | 'failed'
  /** When the phase began (ms). */
  at: number
  /** `waiting` and `sent`: until when the phase means something (ms). */
  until: number
}

const store = createStore<TvSendState>({ key: null, variantId: null, what: '', phase: 'idle', at: 0, until: 0 })

/** The last send and where it stands; the plate shows `waiting`, TV buttons show `sending`/`sent`. */
export const tvSendStore: ReadStore<TvSendState> = store

/** How long a command waits on the server for a screen that is not running (docs/api.md). */
const WAITS_MS = 3 * 60000

const two = (n: number) => (n < 10 ? `0${n}` : String(n))

/** The key a target is known by in TvSendState and in a device's state ("live:trt-1"). */
export function targetKey(target: TvTarget): string {
  if ('channel' in target) return `live:${target.channel.id}`
  if ('movie' in target) return `movie:${target.movie.id}`
  if ('episode' in target) return `episode:${target.episode.id}`
  return `${target.item.kind}:${target.item.id}`
}

/** Live: the version a target names, or null when it plays the household's choice. */
export function targetVariant(target: TvTarget): number | null {
  if ('channel' in target) return target.variantId === undefined ? null : target.variantId
  if ('item' in target && target.item.kind === 'live' && target.item.variantId !== undefined) return target.item.variantId
  return null
}

/** The same key for something a screen reports it plays. */
export function itemKey(item: Pick<PlayItem, 'kind' | 'id'> | null | undefined): string | null {
  return item ? `${item.kind}:${item.id}` : null
}

function titleOf(target: TvTarget): string {
  if ('channel' in target) {
    const variant = target.variantId === undefined ? null : target.channel.variants.filter((v) => v.id === target.variantId)[0]
    return itemTitle({ kind: 'live', name: target.channel.name, label: variant ? variant.label : undefined })
  }
  if ('movie' in target) return target.movie.name
  if ('episode' in target) return `${target.series.name} S${two(target.season)} B${two(target.episode.episode)}`
  return itemTitle(target.item)
}

function extOf(src: string): string {
  const match = /\.([a-z0-9]+)(?:\?|$)/i.exec(src)
  return match ? match[1] : 'mp4'
}

function requestOf(target: TvTarget): PlayRequest {
  if ('channel' in target) {
    const body: PlayRequest = { channelId: target.channel.id }
    if (target.variantId !== undefined) body.variantId = target.variantId
    if (target.remember) body.remember = true
    return body
  }
  if ('movie' in target) {
    const body: PlayRequest = { movieId: target.movie.id }
    if (target.position !== undefined) body.position = Math.floor(target.position)
    return body
  }
  if ('episode' in target) {
    // Without ext, name, label and seriesId the server would assume an mp4 called "Bölüm".
    const body: PlayRequest = {
      episodeId: target.episode.id,
      ext: target.episode.ext,
      name: target.series.name,
      label: `S${two(target.season)} B${two(target.episode.episode)}`,
      seriesId: target.series.id,
    }
    if (target.position !== undefined) body.position = Math.floor(target.position)
    return body
  }
  const item = target.item
  if (item.kind === 'live') return item.variantId !== undefined ? { channelId: item.id, variantId: item.variantId } : { channelId: item.id }
  const position = item.position !== undefined ? Math.floor(item.position) : undefined
  if (item.kind === 'movie') return position !== undefined ? { movieId: Number(item.id), position } : { movieId: Number(item.id) }
  const body: PlayRequest = { episodeId: item.id, ext: extOf(item.src), name: item.name, label: item.label || '' }
  if (item.seriesId !== undefined) body.seriesId = item.seriesId
  if (position !== undefined) body.position = position
  return body
}

/**
 * This device's id for `from`. Until the first registration has answered, the id saved by the last
 * visit is the same one; on a very first visit it waits (at most 4 s) for the registration, because
 * a command without `from` is announced on the television as a voice command.
 */
function senderId(): Promise<string | null> {
  const now = session.deviceId() ?? savedDeviceId(session.kind)
  if (now) return Promise.resolve(now)
  return new Promise((resolve) => {
    let done = false
    const finish = (id: string | null) => {
      if (done) return
      done = true
      clearTimeout(timer)
      unsubscribe()
      resolve(id)
    }
    const unsubscribe = session.state.subscribe(() => {
      const id = session.deviceId()
      if (id) finish(id)
    })
    const timer = setTimeout(() => finish(session.deviceId()), 4000)
  })
}

let inFlight: { key: string; promise: Promise<TvSendResult> } | null = null

/**
 * Sends `target` to the television (or `options.device`, a device id) and shows what the answer
 * says. One tap, one command: a second tap on the same thing while the first is under way returns
 * the same promise. The answer takes 1.5 s (the screen confirming) to 7 s (the server starting the
 * television's app), so TV buttons show `tvSendStore`'s `sending` phase meanwhile.
 *
 * `quiet` leaves the sentence to the caller.
 */
export function openOnTv(target: TvTarget, options: { device?: string; quiet?: boolean } = {}): Promise<TvSendResult> {
  const key = targetKey(target)
  const variantId = targetVariant(target)
  const flightKey = `${key}@${variantId === null ? '' : variantId}`
  if (inFlight && inFlight.key === flightKey) return inFlight.promise
  const what = titleOf(target)
  const started = Date.now()
  store.set({ key, variantId, what, phase: 'sending', at: started, until: 0 })
  const say = (text: string) => {
    if (!options.quiet) toast(text)
  }
  const promise = senderId()
    .then((from) => {
      const body: PlayRequest = Object.assign(requestOf(target), { device: options.device ?? 'tv' })
      if (from) body.from = from
      return session.play(body)
    })
    .then(
      (response): TvSendResult => {
        const said = itemTitle(response.playing) || what
        const device = response.device as Pick<Device, 'name' | 'kind'> | null
        const now = Date.now()
        if (response.delivered || response.launched) {
          const message = response.delivered ? words.tvDelivered(said, device) : words.tvLaunched(said)
          store.set({ key, variantId, what: said, phase: 'sent', at: now, until: now + (response.delivered ? 10000 : 25000) })
          say(message)
          return { outcome: response.delivered ? 'delivered' : 'launched', message, response, error: null }
        }
        if (!response.needsLaunch) {
          // Neither delivered nor startable: the app is no longer on the set, so nothing waits for it
          // and no button stays "Açılıyor".
          store.set({ key, variantId, what: said, phase: 'failed', at: now, until: 0 })
          say(words.tvGone)
          return { outcome: 'failed', message: words.tvGone, response, error: null }
        }
        store.set({ key, variantId, what: said, phase: 'waiting', at: now, until: started + WAITS_MS })
        say(words.tvAsleepShort)
        return { outcome: 'needsLaunch', message: words.tvAsleep, response, error: null }
      },
      (error: unknown): TvSendResult => {
        const failure = error instanceof Error ? error : new OfflineError()
        store.set({ key, variantId, what, phase: 'failed', at: Date.now(), until: 0 })
        say(failure.message)
        return { outcome: 'failed', message: failure.message, response: null, error: failure }
      },
    )
    .then((result) => {
      if (inFlight && inFlight.promise === promise) inFlight = null
      return result
    })
  inFlight = { key: flightKey, promise }
  return promise
}

/** Forgets a waiting command once the screen it waited for plays something (or its time is up). */
export function settleTvSend(): void {
  const state = store.get()
  if (state.phase === 'waiting' || state.phase === 'sent') store.set(Object.assign({}, state, { phase: 'idle' as const, at: Date.now(), until: 0 }))
}
