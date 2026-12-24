// The remote: what the household's screens are doing, read from the session, and the controls that
// act on whichever screen something is on air. Screens use these through '../../core'.
import { useEffect, useState } from 'react'
import { api } from '../../shared/api'
import type { OnAir } from '../../shared/session'
import { useStore } from '../../shared/react'
import type { PlayChannelOptions } from '../../shared/player'
import type { Channel, ChannelDetail, ControlAction, Device, Episode, Movie, PlayItem } from '../../shared/types'
import { player, router, session } from './runtime'
import { toast } from './toast'
import { itemKey, openOnTv, type TvSendResult } from './tv'
import { words } from './words'

const ACTIVE = ['loading', 'playing', 'buffering', 'paused']

/** The household's television as the server would pick it for "tv": the connected one, else the one seen last. */
export function tvDeviceOf(devices: Device[]): Device | null {
  let best: Device | null = null
  for (const device of devices) {
    if (device.kind !== 'tv') continue
    if (!best || (device.online && !best.online) || (device.online === best.online && device.seenAt > best.seenAt)) best = device
  }
  return best
}

/** The television (or null when none ever connected). Re-renders on every device change. */
export function useTv(): Device | null {
  return tvDeviceOf(useStore(session.state).devices)
}

/** "live:trt-1" while the television is connected and has that on (starting, playing or paused); else null. */
export function tvItemKeyOf(devices: Device[]): string | null {
  const tv = tvDeviceOf(devices)
  if (!tv || !tv.online || !tv.state || ACTIVE.indexOf(tv.state.status) < 0) return null
  return itemKey(tv.state.item)
}

/** What the television has on, as a key for comparing with rows: "live:trt-1". */
export function useTvItemKey(): string | null {
  return tvItemKeyOf(useStore(session.state).devices)
}

/** What the television has on (starting, playing or paused), or null. */
export function tvItemOf(devices: Device[]): PlayItem | null {
  const tv = tvDeviceOf(devices)
  if (!tv || !tv.online || !tv.state || ACTIVE.indexOf(tv.state.status) < 0) return null
  return tv.state.item
}

export function useTvItem(): PlayItem | null {
  return tvItemOf(useStore(session.state).devices)
}

/**
 * Where a film stands on the screen that plays it: the last reported position plus the time since
 * that report while it plays. Live has no position (0).
 */
export function positionNow(device: Device | null, at: number = Date.now()): number {
  const state = device && device.state
  if (!state || !state.item || state.item.kind === 'live') return 0
  const reported = state.position || 0
  const running = state.status === 'playing' ? Math.max(0, (at - state.at) / 1000) : 0
  const end = state.duration || Infinity
  return Math.min(end, reported + running)
}

/**
 * Sends a control key to the screen that has something on air: this device's own player when it is
 * here, otherwise the server relays it to that screen by id (a desktop showing the television stage
 * is not "tv"). Says so when the command reached nobody.
 */
export function controlOnAir(onAir: OnAir | null, action: ControlAction, value?: number): void {
  if (!onAir) return
  if (onAir.here) {
    if (action === 'stop') player.stop()
    else if (action === 'pause') player.pause()
    else if (action === 'resume') player.resume()
    else if (action === 'toggle') player.toggle()
    else if (action === 'next') player.zap(1)
    else if (action === 'prev') player.zap(-1)
    else if (action === 'reload') player.restart()
    else if (action === 'seek' && value !== undefined) player.seek(value)
    return
  }
  const device = onAir.device
  session.control(action, value === undefined ? { device: device.id } : { device: device.id, value }).then(
    (answer) => {
      if (!answer.delivered) toast(words.controlLost(device))
    },
    (error: Error) => toast(error.message),
  )
}

/**
 * "Telefona al": plays what is on air elsewhere on this device, from where a film stands now.
 * Starts synchronously, inside the tap, because an iPhone only lets a video start from a touch.
 */
export function takeHere(onAir: OnAir): void {
  const item: PlayItem = Object.assign({}, onAir.item)
  if (item.kind !== 'live') item.position = Math.floor(positionNow(onAir.device))
  player.playItem(item, { origin: 'here' })
  openPlayer()
}

/** Opens the player; from the Kumanda layer it takes the layer's place, so "Küçült" does not land on an empty layer. */
function openPlayer(): void {
  const name = router.current().name
  if (name === 'remote') router.replace('player')
  else if (name !== 'player') router.go('player')
}

/**
 * Plays a channel on this device and opens the player. Call it straight from the tap handler, with
 * nothing awaited before it: an iPhone only lets a video start inside the touch.
 */
export function playChannelHere(channel: Channel, options?: PlayChannelOptions): void {
  player.playChannel(channel, options)
  openPlayer()
}

/**
 * Plays a channel here unless that would end what another screen plays (docs/api.md, "Who gets the
 * connection"): then nothing is requested, the player holds the channel for a person to confirm
 * (`idle` with an item), the player is not opened, and false comes back so the caller can ask the
 * question of SPEC 4.8. A switch on this device never waits. Call it inside the tap.
 */
export function playChannelHereOrHold(channel: Channel): boolean {
  player.playChannel(channel)
  const now = player.getSnapshot()
  if (now.state === 'idle' && now.item) return false
  openPlayer()
  return true
}

/** "Telefonda aç" in that question: the held start goes ahead, taking the connection, and the player opens. Inside the tap. */
export function confirmHeldHere(): void {
  player.restart()
  openPlayer()
}

/** Plays a film on this device (from where the household stopped, unless `position`) and opens the player. Same rule: inside the tap. */
export function playMovieHere(movie: Movie, position?: number): void {
  player.playMovie(movie, position === undefined ? undefined : { position })
  openPlayer()
}

/** Plays an episode on this device and opens the player. Same rule: inside the tap. */
export function playEpisodeHere(episode: Episode, series: { id: number; name: string; poster?: string }, season: number, position?: number): void {
  player.playEpisode(episode, series, season, position === undefined ? undefined : { position })
  openPlayer()
}

/**
 * "TV'ye gönder": what this device plays goes to the television, from the same moment of a film.
 * It is a hand-over (./tv.ts): this device plays on until the television shows its first picture,
 * then stops; with the television off the question "Televizyon kapalı görünüyor" is asked.
 */
export function sendHereToTv(): Promise<TvSendResult | null> {
  const snapshot = player.getSnapshot()
  if (!snapshot.item) return Promise.resolve(null)
  const item: PlayItem = Object.assign({}, snapshot.item)
  if (item.kind !== 'live') item.position = Math.floor(player.getProgress().position)
  return openOnTv({ item })
}

const details: Record<string, { data: ChannelDetail; at: number }> = {}

/**
 * A channel with its versions' measured figures and the relay's live stats, for the plate. Read
 * again whenever `refresh` changes (the plate passes the on-air status and version, so figures
 * learned during the first play arrive) and every 20 s while shown.
 */
export function useChannelDetail(id: string | null, refresh: string): ChannelDetail | null {
  const cached = id ? details[id] : undefined
  const [data, setData] = useState<ChannelDetail | null>(cached ? cached.data : null)
  useEffect(() => {
    if (!id) {
      setData(null)
      return
    }
    let current = true
    const hit = details[id]
    setData(hit ? hit.data : null)
    const load = () =>
      api.channel(id).then(
        (detail) => {
          details[id] = { data: detail, at: Date.now() }
          if (current) setData(detail)
        },
        () => {},
      )
    void load()
    const timer = setInterval(load, 20000)
    return () => {
      current = false
      clearInterval(timer)
    }
  }, [id, refresh])
  return id ? data : null
}
