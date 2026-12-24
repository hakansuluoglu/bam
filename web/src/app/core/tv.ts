// "TV'de aç": the one way every screen of this app sends something to the television (or, for a
// version change, to whichever screen it is on air). POST /api/play with this device as `from`,
// then the answer said as it is: delivered, the app being started, or the television asleep.
//
// While this device plays, a start sent to the television is a hand-over (SPEC 3.1): this device
// plays on until the television reports the new stream's first picture, and only then stops. With
// the television off, nothing is cut: the question "Televizyon kapalı görünüyor" asks whether to wait.
// With one connection, the television's start of ANOTHER stream ends this device's: the server is
// asked not to fetch it ahead (`warm: false`), so nothing is cut before the television asks for it,
// and the player plays out what it holds meanwhile (`player.handOver`).
import { savedDeviceId } from '../../shared/device'
import { OfflineError } from '../../shared/http'
import { createStore, type ReadStore } from '../../shared/store'
import type { Channel, Device, Episode, Movie, PlayItem, PlayRequest, PlayResponse } from '../../shared/types'
import { player, router, session } from './runtime'
import { toast } from './toast'
import { eventName, shownOnNow, todayStore } from './today'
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
/** How long this device plays on after the television confirmed, waiting for its first picture. */
const HANDOVER_MS = 30000

/** A hand-over under way: what this device plays (`from`) and what the television is to play (`to`), as item keys. */
export interface HandoverState {
  from: string | null
  to: string | null
}

const handover = createStore<HandoverState>({ from: null, to: null })

/** The strip reads it: "TV'ye geçiyor" while what plays here is being handed to the television. */
export const handoverStore: ReadStore<HandoverState> = handover

/** The question of SPEC 4.9: a start for the television that is off, while this device plays on. */
export interface TvOffState {
  open: boolean
  /** "Karadağ Spor – Liman Gücü", "TRT 1", "Ahlat Ağacı": what will open on the television. */
  what: string
  /** `what` is a match (the wait's toast says "maç", else "yayın"). */
  match: boolean
  from: string | null
  to: string | null
  /** When the server drops the waiting command (ms). */
  until: number
}

const tvOff = createStore<TvOffState>({ open: false, what: '', match: false, from: null, to: null, until: 0 })

export const tvOffStore: ReadStore<TvOffState> = tvOff

const two = (n: number) => (n < 10 ? `0${n}` : String(n))

const ACTIVE = ['starting', 'playing', 'buffering']

/** What this device plays now (starting, playing or buffering), as an item key; null when nothing. */
function playingHere(): string | null {
  const now = player.getSnapshot()
  return now.item && ACTIVE.indexOf(now.state) >= 0 ? itemKey(now.item) : null
}

/** Whether a connected television reports `key` with its picture there. */
function tvShows(devices: Device[], key: string): boolean {
  return devices.some((d) => d.kind === 'tv' && d.online && !!d.state && d.state.status === 'playing' && itemKey(d.state.item) === key)
}

let endHandover: (() => void) | null = null

/** The hand-over under way, for the strip, the TV buttons and the player (which plays out a lost stream meanwhile). */
function setHandover(from: string | null, to: string | null): void {
  handover.set({ from, to })
  player.handOver(from && to ? { from, to } : null)
}

/**
 * This device plays `from` on until the television shows `to`, then stops; so it does once it has
 * played out what it held of a stream the television's start took. A player left open on the way
 * (the wait for a television that was off) folds away then. When this device stops or turns to
 * something else first, or `ms` pass, it is left as it is.
 */
function watchHandover(from: string, to: string, ms: number): void {
  if (endHandover) endHandover()
  setHandover(from, to)
  let unsubscribePlayer = () => {}
  let unsubscribeSession = () => {}
  const end = () => {
    clearTimeout(timer)
    unsubscribePlayer()
    unsubscribeSession()
    if (endHandover !== end) return
    endHandover = null
    setHandover(null, null)
  }
  const check = () => {
    const now = player.getSnapshot()
    const by = now.takenBy
    const playedOut = now.state === 'taken' && itemKey(now.item) === from && (!by || `${by.kind}:${by.id}` === to)
    if (!playedOut && playingHere() !== from) return end()
    if (!playedOut && !tvShows(session.state.get().devices, to)) return
    clearTimeout(timer)
    unsubscribePlayer()
    unsubscribeSession()
    player.stop()
    if (endHandover === end) {
      endHandover = null
      setHandover(null, null)
    }
    if (router.current().name === 'player') router.back()
  }
  endHandover = end
  const timer = setTimeout(end, ms)
  unsubscribePlayer = player.subscribe(check)
  unsubscribeSession = session.state.subscribe(check)
  check()
}

function clearHandover(from: string): void {
  if (handover.get().from !== from) return
  if (endHandover) endHandover()
  else setHandover(null, null)
}

/**
 * The answer to "Televizyon kapalı görünüyor". `wait`: the command keeps waiting on the server and
 * this device hands over once the television plays it. Otherwise "Vazgeç": a stop to the television
 * drops the waiting command (docs/api.md, POST /api/control), and this device plays on.
 */
export function answerTvOff(wait: boolean): void {
  const state = tvOff.get()
  if (!state.open) return
  tvOff.set(Object.assign({}, state, { open: false }))
  if (wait) {
    toast(words.tvWaitToast(state.match))
    if (state.from && state.to && state.until > Date.now()) watchHandover(state.from, state.to, state.until - Date.now())
    return
  }
  session.control('stop', { device: 'tv' }).catch(() => {})
  settleTvSend()
}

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

/** The match a channel sent to the television shows now ("Karadağ Spor – Liman Gücü"), or '' (SPEC 7, {maç}). */
function matchOf(target: TvTarget): string {
  const id = 'channel' in target ? target.channel.id : 'item' in target && target.item.kind === 'live' ? target.item.id : null
  if (!id) return ''
  const today = todayStore.get()
  const event = shownOnNow(today.view, today.at, String(id))
  return event ? eventName(event) : ''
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
  // A start for the television while this device plays: a hand-over, said as one.
  const here = options.device === undefined || options.device === 'tv' ? playingHere() : null
  // "telefondaki {kanal}": the channel as it is called, without its version; a film by its name.
  const hereName = here ? player.getSnapshot().item!.name : ''
  const match = matchOf(target)
  if (here) {
    if (endHandover) endHandover()
    setHandover(here, key)
  }
  const promise = senderId()
    .then((from) => {
      const body: PlayRequest = Object.assign(requestOf(target), { device: options.device ?? 'tv' })
      if (from) body.from = from
      // Another stream than the one playing here: fetched ahead, it would take the one connection
      // from this device at once, before the television shows anything (or at all, when it is off).
      if (here && here !== key) body.warm = false
      // The very stream playing here: this device plays on until the television shows it, so it would
      // keep the television from a version it can play when it cannot play this one. Handing over
      // says the television may move the channel (docs/api.md, rule 2); this device then plays out
      // what it holds.
      if (here && here === key && key.startsWith('live:')) body.handover = true
      return session.play(body)
    })
    .then(
      (response): TvSendResult => {
        const said = match || itemTitle(response.playing) || what
        const device = response.device as Pick<Device, 'name' | 'kind'> | null
        const now = Date.now()
        if (response.delivered || response.launched) {
          let message = response.delivered ? words.tvDelivered(said, device) : words.tvLaunched(said)
          store.set({ key, variantId, what: said, phase: 'sent', at: now, until: now + (response.delivered ? 10000 : 25000) })
          if (here) {
            message = here === key ? words.handoverSame(said, session.kind) : words.handoverOther(said, hereName, session.kind)
            watchHandover(here, key, HANDOVER_MS + (response.delivered ? 0 : 25000))
          }
          say(message)
          return { outcome: response.delivered ? 'delivered' : 'launched', message, response, error: null }
        }
        if (here) clearHandover(here)
        if (!response.needsLaunch) {
          // Neither delivered nor startable: the app is no longer on the set, so nothing waits for it
          // and no button stays "Açılıyor".
          store.set({ key, variantId, what: said, phase: 'failed', at: now, until: 0 })
          say(words.tvGone)
          return { outcome: 'failed', message: words.tvGone, response, error: null }
        }
        store.set({ key, variantId, what: said, phase: 'waiting', at: now, until: started + WAITS_MS })
        // This device plays on meanwhile; whether to wait for the television is asked, not toasted.
        if (here && playingHere() === here) tvOff.set({ open: true, what: said, match: !!match, from: here, to: key, until: started + WAITS_MS })
        else say(words.tvAsleepShort)
        return { outcome: 'needsLaunch', message: words.tvAsleep, response, error: null }
      },
      (error: unknown): TvSendResult => {
        const failure = error instanceof Error ? error : new OfflineError()
        if (here) clearHandover(here)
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
