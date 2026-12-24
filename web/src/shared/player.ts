// The player contract both shells share. The television's player (web/src/tv/player) and the phone
// and desktop player (web/src/app/player) implement it; screens only ever see this interface.
//
// Screens never see play tokens or stream addresses. Every `play*` call and `restart()` is a
// deliberate start (new token); everything the player does on its own reuses that token.
import { IPAD_NAME } from './device'
import type { Channel, Command, DeviceStatus, Episode, Movie, PlaybackState, PlayItem, StreamRef } from './types'

export type PlayState =
  /** Nothing is playing on this screen. */
  | 'idle'
  /** A start was asked for; no picture yet. The banner says "Açılıyor". */
  | 'starting'
  /** Picture and sound are running (or paused: see `paused`). */
  | 'playing'
  /** The picture stopped because data ran out; the player is waiting or reconnecting by itself. */
  | 'buffering'
  /** Another screen took the provider connection. Nothing retries. One action: `restart()` ("Burada devam et"). */
  | 'taken'
  /** It cannot be opened ("Bu kanal şu an açılmıyor"). One action: `restart()` ("Tamam yeniden dene"). */
  | 'failed'

/** Who asked for what is playing: this screen's own keys or touches, another screen, or the voice assistant. */
export type PlayOrigin = 'here' | 'phone' | 'desktop' | 'ipad' | 'voice'

export type PlayEngine =
  /** Plain <video> (television: MPEG-TS; anywhere: MP4 files; Safari: HLS). */
  | 'native'
  /** mpegts.js over Media Source Extensions. */
  | 'mse'
  /** hls.js over Media Source Extensions. */
  | 'hlsjs'

export interface PlayerSnapshot {
  state: PlayState
  /** What this screen plays or is trying to play; null when idle. Kept in `taken` and `failed`. */
  item: PlayItem | null
  /** Films and episodes can be paused; live cannot (stop instead). */
  paused: boolean
  origin: PlayOrigin
  /** The list the channel was started from (a group id, "favorites", "recent"); null when unknown. `zap` steps through it. */
  groupId: string | null
  engine: PlayEngine | null
  /** When the deliberate start happened (ms). */
  startedAt: number
  /** How long the start took until the first picture, in ms; null until then. For "{s} saniyede açıldı". */
  openedInMs: number | null
  /** Picture size measured from the <video> element; null until known. */
  video: { width: number; height: number } | null
  /** Set when the asked version was dead and another one opened: "{wanted} açılmadı, {opened} açıldı". */
  fallback: { wanted: string; opened: string } | null
  /** In `taken`: what has the connection now. */
  takenBy: StreamRef | null
  /** In `failed`: a Turkish sentence ready to show. */
  error: string | null
}

/** Changes about once a second while playing. Kept apart from the snapshot so the screen does not re-render with it. */
export interface PlayerProgress {
  /** Seconds. Live: seconds since the start. */
  position: number
  /** Seconds; 0 for live. */
  duration: number
  /** Seconds of picture buffered ahead of the playhead. */
  bufferSeconds: number
}

export interface PlayChannelOptions {
  /** The version to open; left out, the household's choice (`channel.preferred`). */
  variantId?: number
  /** Also make this version the household's choice (POST /api/preferred). */
  remember?: boolean
  /** The list this channel was picked from, for `zap` and the quick switcher. */
  groupId?: string
}

export interface PlayerApi {
  /** Starts a channel. A deliberate start: takes the provider connection from any other screen. */
  playChannel(channel: Channel, options?: PlayChannelOptions): void
  /** Starts a film, from `position` seconds or from where the household stopped. */
  playMovie(movie: Movie, options?: { position?: number }): void
  /** Starts an episode of `series`. */
  playEpisode(episode: Episode, series: { id: number; name: string; poster?: string }, season: number, options?: { position?: number }): void
  /** Starts exactly this item (a `play` command, a "continue watching" row). */
  playItem(item: PlayItem, options?: { origin?: PlayOrigin; groupId?: string }): void
  /** Stops and releases the stream. State becomes `idle`. */
  stop(): void
  pause(): void
  resume(): void
  toggle(): void
  /** Films and episodes: jump to `seconds`. */
  seek(seconds: number): void
  seekBy(deltaSeconds: number): void
  /** Live: the next (+1) or previous (-1) channel of the list in `groupId`. */
  zap(step: 1 | -1): void
  /** Starts the current item again as a new deliberate start. The one action in `taken` and `failed`. */
  restart(): void
  /** The shell hands every server command to the player here (already free of duplicates). */
  handleCommand(command: Command): void

  getSnapshot(): PlayerSnapshot
  subscribe(listener: () => void): () => void
  getProgress(): PlayerProgress
  subscribeProgress(listener: () => void): () => void
}

export const IDLE_SNAPSHOT: PlayerSnapshot = {
  state: 'idle', item: null, paused: false, origin: 'here', groupId: null, engine: null, startedAt: 0,
  openedInMs: null, video: null, fallback: null, takenBy: null, error: null,
}

export const ZERO_PROGRESS: PlayerProgress = { position: 0, duration: 0, bufferSeconds: 0 }

/** Who a command came from, for the provenance line. `from` is a device id or "voice". An iPad is a desktop that still has the name it gave itself. */
export function originOfCommand(command: Command, devices: Array<{ id: string; kind: string; name?: string }>, selfId: string | null): PlayOrigin {
  if (command.from === selfId) return 'here'
  const sender = devices.filter((d) => d.id === command.from)[0]
  if (!sender) return 'voice'
  if (sender.kind !== 'desktop') return 'phone'
  return sender.name === IPAD_NAME ? 'ipad' : 'desktop'
}

/** The player state as the server's device status. In `taken` the screen reports idle with no item: the other screen is on air now. */
export function deviceStatusOf(snapshot: PlayerSnapshot): DeviceStatus {
  switch (snapshot.state) {
    case 'starting': return 'loading'
    case 'playing': return snapshot.paused ? 'paused' : 'playing'
    case 'buffering': return 'buffering'
    case 'failed': return 'error'
    default: return 'idle'
  }
}

/** What this screen reports to POST /api/devices/<id>/state. */
export function playbackReport(snapshot: PlayerSnapshot, progress: PlayerProgress): PlaybackState {
  const status = deviceStatusOf(snapshot)
  const playing = status !== 'idle'
  return {
    status,
    item: playing ? snapshot.item : null,
    position: playing ? Math.round(progress.position) : 0,
    duration: playing ? Math.round(progress.duration) : 0,
    info: snapshot.video ? { width: snapshot.video.width, height: snapshot.video.height } : undefined,
    error: snapshot.state === 'failed' && snapshot.error ? snapshot.error : undefined,
  }
}

/**
 * Keeps the server informed of what this screen does: on every change of the snapshot, and every
 * 10 s while something is playing. The shells call this once; players do not report themselves.
 * Returns a function that stops it.
 */
export function reportPlayback(player: Pick<PlayerApi, 'getSnapshot' | 'subscribe' | 'getProgress'>, report: (state: PlaybackState) => void): () => void {
  let timer: ReturnType<typeof setInterval> | null = null
  const send = () => report(playbackReport(player.getSnapshot(), player.getProgress()))
  const onChange = () => {
    send()
    const active = deviceStatusOf(player.getSnapshot()) !== 'idle'
    if (active && !timer) timer = setInterval(send, 10000)
    if (!active && timer) {
      clearInterval(timer)
      timer = null
    }
  }
  const unsubscribe = player.subscribe(onChange)
  return () => {
    unsubscribe()
    if (timer) clearInterval(timer)
  }
}
