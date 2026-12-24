// The phone and desktop player: plays on THIS device, through the page's one <video> element.
//
// Engines (docs/research/SYNTHESIS.md 2.8, docs/api.md "Playing"):
//   * live, Safari and iPhone: the server's HLS in the plain <video> element (native);
//   * live, every other browser: the same HLS through hls.js (Media Source);
//   * films and episodes: the server's file address in the plain <video> element, only when the
//     container is one this browser can open (../../shared/playable.ts). Anything else never
//     reaches the element: the item is kept with state `idle` and the player screen offers the
//     television instead. No token is made and nothing is requested, so nothing is taken from
//     the television.
//   `?engine=native|hlsjs` in the page address forces a live engine (for tests; read once at load).
//
// Who gets the connection (docs/api.md): every play*, restart and play command is a deliberate start
// with a NEW token; reconnects, hls.js retries, reloads after a freeze and the return from the
// background reuse it, and ask `mayRetry` first. A 409 or a confirmed `taken` event stops everything
// at once and nothing retries until a person starts again. One exception: while what plays here is
// being handed to the television (`handOver`, SPEC 3.1), losing the connection to the stream the
// television opens is expected, and the picture plays out what it holds instead of going dark; it
// ends when the hand-over does (the television shows its picture) or when nothing is left to play.
//
// Two uses of the snapshot beyond the shared contract, read only by the player screen:
//   * `state: 'idle'` with an `item`: nothing plays, and the item waits for a person. Either it
//     cannot play here (a film in a container this browser cannot open), or another screen has
//     something else on air and this start came from a tap here: the screen says so in one line
//     and starts only on a second, confirming tap (`restart()`), or sends it to the television.
//   * `state: 'buffering'` with `error` set: the stream dropped and the player is reconnecting
//     ("Yayın koptu, yeniden bağlanıyor"); with `error` null it is only waiting for data.
//
// Nothing in this directory may import from '../core': the player is created while the shell is
// still loading. Use the arguments and web/src/shared.
import type Hls from 'hls.js'
import type { ErrorData } from 'hls.js'
import { api } from '../../shared/api'
import { copy } from '../../shared/copy'
import { env } from '../../shared/env'
import { OfflineError } from '../../shared/http'
import { playableHere } from '../../shared/playable'
import {
  IDLE_SNAPSHOT, ZERO_PROGRESS, originOfCommand, type PlayChannelOptions, type PlayEngine, type PlayerApi, type PlayerProgress,
  type PlayerSnapshot, type PlayOrigin,
} from '../../shared/player'
import { onAirOf, type Session } from '../../shared/session'
import { episodeItem, isSameStream, liveItem, mayRetry, movieItem, newPlayToken, streamUrl } from '../../shared/stream'
import type { Channel, PlayItem, StreamRef } from '../../shared/types'
import { HLS_CONFIG, answerOf, loadHls, mseAvailable, type HlsClass } from './hls'

/** The phone's player: the shared contract, and the hand-over that lets a lost stream play out. */
export interface PhonePlayerApi extends PlayerApi {
  /**
   * What plays here (`from`, an item key "live:trt-1") is being handed to another screen that will
   * play `to`. Until it is called with null, losing the connection to `to` does not stop the picture:
   * nothing more is fetched and the picture plays out its buffer. Null: no hand-over (a picture that
   * is playing out its buffer ends now).
   */
  handOver(handover: { from: string; to: string } | null): void
}

export interface PlayerDeps {
  /** The one <video> element of the page (index.html, `playsinline`). */
  video: HTMLVideoElement
  /** For `taken` events and for knowing who sent a command. */
  session: Session
}

/** One deliberate start and everything automatic that follows from it. */
interface Run {
  token: string
  item: PlayItem
  engine: PlayEngine
  url: string
  hls: Hls | null
  /** Torn down: its events and timers are ignored from now on. */
  over: boolean
  everPlayed: boolean
  firstPictureAt: number
  /** Automatic reloads since the last picture. */
  attempts: number
  reconnectTimer: ReturnType<typeof setTimeout> | null
  mediaRecoveries: number
  /** Watchdog: the playhead and when it last moved. */
  lastTime: number
  lastMoveAt: number
  /** A person paused (films), or the browser refused to start without a touch. */
  wantPaused: boolean
  /** When the element paused without anyone here asking (the lock screen, another app); 0 otherwise. */
  pausedAt: number
  /** Films: where to put the playhead once the file's length is known (start, resume, reload). */
  seekTo: number | null
  /** Lost to a hand-over: the picture plays out what it holds, and who took the connection. */
  draining: { by: StreamRef | null } | null
}

const filmDead = (item: PlayItem) => (item.kind === 'episode' ? 'Bu bölüm şu an açılmıyor' : 'Bu film şu an açılmıyor')

/**
 * A channel paused longer than this asks for a fresh playlist when it plays again (same token): the
 * server stops a channel's packager 30 s after its last playlist request and starts it again from
 * the first segment, which the old playlist session does not follow.
 */
const STALE_PAUSE_MS = 20000

/**
 * mayRetry (docs/api.md "Who gets the connection", rule 4), also saying whether the server answered
 * at all: a check that cannot reach it means the server is out of reach, not that the channel is broken.
 */
function askServer(token: string): Promise<{ retry: boolean; by: StreamRef | null; reachable: boolean }> {
  return api.streamCheck(token).then(
    (check) => ({ retry: !check.taken, by: check.taken ? check.holding[0] ?? null : null, reachable: true }),
    (error: unknown) => ({ retry: true, by: null, reachable: !(error instanceof OfflineError) }),
  )
}

/** The live engine for this browser, or null when it has none. */
function liveEngineFor(video: HTMLVideoElement): PlayEngine | null {
  const forced = env.query('engine')
  if (forced === 'native') return 'native'
  if (forced === 'hlsjs' || forced === 'mse') return 'hlsjs'
  const nativeHls = video.canPlayType('application/vnd.apple.mpegurl') !== ''
  if (env.appleHls && nativeHls) return 'native'
  if (mseAvailable()) return 'hlsjs'
  return nativeHls ? 'native' : null
}

/** Seconds of picture buffered ahead of the playhead. */
function bufferedAhead(video: HTMLVideoElement): number {
  const ranges = video.buffered
  const t = video.currentTime
  for (let i = 0; i < ranges.length; i++) {
    if (ranges.start(i) <= t + 0.3 && ranges.end(i) >= t) return Math.max(0, ranges.end(i) - t)
  }
  return 0
}

export function createPlayer(deps: PlayerDeps): PhonePlayerApi {
  const { video, session } = deps
  // AirPlay and picture in picture stay with the system's own controls.
  video.setAttribute('x-webkit-airplay', 'allow')

  let snapshot: PlayerSnapshot = IDLE_SNAPSHOT
  let progress: PlayerProgress = ZERO_PROGRESS
  const listeners: Array<() => void> = []
  const progressListeners: Array<() => void> = []
  let run: Run | null = null
  let ticker: ReturnType<typeof setInterval> | null = null
  /** The hand-over under way (see `handOver`), as item keys. */
  let handing: { from: string; to: string } | null = null

  const emit = () => {
    for (const listener of listeners.slice()) listener()
  }
  const emitProgress = () => {
    for (const listener of progressListeners.slice()) listener()
  }
  const set = (part: Partial<PlayerSnapshot>) => {
    snapshot = Object.assign({}, snapshot, part)
    emit()
  }
  const setProgress = (next: PlayerProgress) => {
    if (next.position === progress.position && next.duration === progress.duration && next.bufferSeconds === progress.bufferSeconds) return
    progress = next
    emitProgress()
  }
  const live = (r: Run) => r.item.kind === 'live'
  const current = (r: Run | null): r is Run => !!r && r === run && !r.over
  /** The device says it has no network, or the event stream to the server is down. */
  const serverGone = () => (typeof navigator !== 'undefined' && navigator.onLine === false) || !session.state.get().online

  const readProgress = () => {
    const r = run
    if (!r || r.over) return
    if (live(r)) {
      setProgress({ position: r.everPlayed ? Math.floor((Date.now() - r.firstPictureAt) / 1000) : 0, duration: 0, bufferSeconds: bufferedAhead(video) })
    } else {
      const duration = isFinite(video.duration) && video.duration > 0 ? video.duration : progress.duration
      const position = video.readyState >= 1 ? video.currentTime : r.seekTo ?? progress.position
      setProgress({ position, duration, bufferSeconds: bufferedAhead(video) })
    }
  }

  // --- tearing down --------------------------------------------------------------------------

  const stopTicker = () => {
    if (ticker) clearInterval(ticker)
    ticker = null
  }

  const teardown = (r: Run | null) => {
    if (!r || r.over) return
    r.over = true
    if (r.reconnectTimer) clearTimeout(r.reconnectTimer)
    r.reconnectTimer = null
    if (r.hls) {
      try {
        r.hls.destroy()
      } catch {
        // already gone
      }
      r.hls = null
    }
    video.pause()
    video.removeAttribute('src')
    try {
      video.load()
    } catch {
      // an element without a source has nothing to reset
    }
    delete video.dataset.engine
    stopTicker()
  }

  /** Another screen has the connection: stop now, say so, retry nothing. */
  const toTaken = (r: Run, by: StreamRef | null) => {
    if (!current(r)) return
    readProgress()
    teardown(r)
    set({ state: 'taken', takenBy: by, paused: false, error: null })
  }

  /**
   * The connection is gone to `by`. While this stream is being handed over to the screen that took
   * it, the picture plays out what it holds (nothing more is fetched, nothing retried); otherwise
   * this is `toTaken`.
   */
  const lose = (r: Run, by: StreamRef | null) => {
    if (!current(r)) return
    const handover = handing
    const mine = !!handover && handover.from === `${r.item.kind}:${r.item.id}` && (!by || `${by.kind}:${by.id}` === handover.to)
    if (!mine) return toTaken(r, by)
    if (r.draining) return
    r.draining = { by }
    if (r.reconnectTimer) clearTimeout(r.reconnectTimer)
    r.reconnectTimer = null
    if (r.hls) {
      try {
        r.hls.stopLoad()
      } catch {
        // nothing to stop
      }
    }
  }

  const fail = (r: Run, message: string) => {
    if (!current(r)) return
    readProgress()
    teardown(r)
    set({ state: 'failed', error: message, paused: false })
  }

  // --- starting the picture ------------------------------------------------------------------

  const playVideo = (r: Run) => {
    if (r.wantPaused) return
    let promise: Promise<void> | undefined
    try {
      promise = video.play()
    } catch {
      promise = undefined
    }
    if (promise && typeof promise.catch === 'function') {
      promise.catch((error: { name?: string }) => {
        // The browser wants a touch first (a command from another screen, a return from the
        // background): the screen shows a start button, which calls resume() inside the touch.
        if (current(r) && error && error.name === 'NotAllowedError') {
          r.wantPaused = true
          set({ paused: true })
        }
      })
    }
  }

  const startHlsJs = (r: Run) => {
    loadHls().then(
      (HlsCtor: HlsClass) => {
        if (!current(r)) return
        const hls = new HlsCtor(HLS_CONFIG)
        r.hls = hls
        hls.on(HlsCtor.Events.ERROR, (_event, data) => onHlsError(r, hls, HlsCtor, data))
        hls.attachMedia(video)
        hls.loadSource(r.url)
        playVideo(r)
      },
      () => fail(r, 'Oynatıcı yüklenemedi. Sayfayı yenileyip yeniden dene.'),
    )
  }

  const load = (r: Run) => {
    video.dataset.engine = r.engine
    if (r.engine === 'hlsjs') return startHlsJs(r)
    video.src = r.url
    playVideo(r)
  }

  /** Same token, same address: after a drop, a freeze or an error. Asks the server first. */
  const reconnect = (r: Run) => {
    if (!current(r) || r.reconnectTimer || r.draining) return
    // Nothing has played yet and the server is out of reach: say that now, not "this channel does
    // not open" after three more tries. A picture that was there keeps reconnecting instead.
    if (!r.everPlayed && serverGone()) return fail(r, copy.serverUnreachable)
    r.attempts += 1
    if (!r.everPlayed && r.attempts > 3) return fail(r, live(r) ? copy.channelDead : filmDead(r.item))
    if (live(r) && r.everPlayed) set({ state: 'buffering', error: copy.dropped })
    else if (snapshot.state === 'playing') set({ state: 'buffering', error: null })
    const delay = Math.min(15000, 2000 * Math.pow(2, r.attempts - 1))
    r.reconnectTimer = setTimeout(() => {
      r.reconnectTimer = null
      askServer(r.token).then(({ retry, by, reachable }) => {
        if (!current(r)) return
        if (!reachable && !r.everPlayed) return fail(r, copy.serverUnreachable)
        if (!retry) return lose(r, by)
        if (r.hls) {
          try {
            r.hls.destroy()
          } catch {
            // already gone
          }
          r.hls = null
        }
        if (!live(r)) r.seekTo = video.readyState >= 1 && video.currentTime > 0 ? video.currentTime : r.seekTo
        r.lastMoveAt = Date.now()
        load(r)
      })
    }, delay)
  }

  const onHlsError = (r: Run, hls: Hls, HlsCtor: HlsClass, data: ErrorData) => {
    if (!current(r) || r.hls !== hls || !data.fatal || r.draining) return
    const answer = answerOf(data)
    if (answer.status === 409) {
      const by = answer.body && answer.body.by && typeof answer.body.by === 'object' ? (answer.body.by as StreamRef) : null
      return lose(r, by)
    }
    if (data.type === HlsCtor.ErrorTypes.MEDIA_ERROR && r.mediaRecoveries < 2) {
      r.mediaRecoveries += 1
      hls.recoverMediaError()
      return
    }
    // A channel whose every version failed: the server's own sentence, no loop.
    if (!r.everPlayed && (answer.status === 502 || answer.status === 404) && data.details === HlsCtor.ErrorDetails.MANIFEST_LOAD_ERROR) {
      return fail(r, (answer.body && answer.body.error) || copy.channelDead)
    }
    reconnect(r)
  }

  /** The picture moves: first picture, or back from a stall. */
  const pictureMoves = (r: Run) => {
    if (!current(r)) return
    r.attempts = 0
    r.lastMoveAt = Date.now()
    r.lastTime = video.currentTime
    if (!r.everPlayed) {
      r.everPlayed = true
      r.firstPictureAt = Date.now()
      set({
        state: 'playing',
        error: null,
        openedInMs: Date.now() - snapshot.startedAt,
        video: video.videoWidth ? { width: video.videoWidth, height: video.videoHeight } : snapshot.video,
      })
      if (live(r)) noteFallback(r)
      return
    }
    if (snapshot.state !== 'playing' || snapshot.error) set({ state: 'playing', error: null })
  }

  /** The server falls back to another version when the asked one is dead: say which one opened. */
  const noteFallback = (r: Run) => {
    const item = r.item
    api.channel(item.id).then(
      (detail) => {
        if (!current(r) || !detail.playing) return
        const held = Number(detail.playing.key)
        if (!held || held === item.variantId) return
        const wanted = detail.variants.filter((v) => v.id === item.variantId)[0]
        const opened = detail.variants.filter((v) => v.id === held)[0]
        if (wanted && opened) set({ fallback: { wanted: wanted.label, opened: opened.label } })
      },
      () => {},
    )
  }

  // --- the watchdog (SYNTHESIS 2.1: currentTime, not `stalled` or `waiting`) ------------------

  const watch = () => {
    const r = run
    if (!r || r.over) return
    readProgress()
    if (typeof document !== 'undefined' && document.hidden) {
      r.lastMoveAt = Date.now()
      return
    }
    const now = Date.now()
    const t = video.currentTime
    const moved = t - r.lastTime
    if (moved !== 0) {
      r.lastTime = t
      // hls.js nudges the position by a tenth of a second at a time while it waits at a hole in
      // the buffer, the last part of a second still plays out after `waiting`, and it may jump
      // back to its live point: none of that is a moving picture. A playing one moves forward
      // about a second per tick and has data ahead of it.
      if (!video.paused && moved >= 0.25 && video.readyState >= 3) {
        pictureMoves(r)
        return
      }
    }
    // Playing out a lost stream: over once the picture stops (the hand-over keeps it until then).
    if (r.draining) {
      if (video.ended || video.paused || now - r.lastMoveAt > 1500) toTaken(r, r.draining.by)
      return
    }
    if (video.paused || r.wantPaused || r.reconnectTimer) {
      r.lastMoveAt = now
      return
    }
    const frozen = now - r.lastMoveAt
    if (r.everPlayed && frozen > 3000 && snapshot.state === 'playing') set({ state: 'buffering', error: null })
    if (live(r)) {
      const limit = r.everPlayed ? (video.readyState < 3 ? 10000 : 20000) : 25000
      if (frozen > limit) reconnect(r)
    } else if (frozen > (r.everPlayed ? 30000 : 40000) && video.readyState < 3) {
      reconnect(r)
    }
  }

  // --- the element's events (attached once; each belongs to the current run) ------------------

  // The first picture is announced at once; after that only the watchdog decides that the picture
  // moves again, because the element also says "playing" after each nudge across a hole.
  video.addEventListener('playing', () => {
    if (run && !run.everPlayed) pictureMoves(run)
  })
  video.addEventListener('waiting', () => {
    const r = run
    // A lost stream that played out what it held: nothing more comes.
    if (current(r) && r.draining) return toTaken(r, r.draining.by)
    if (current(r) && r.everPlayed && snapshot.state === 'playing') set({ state: 'buffering', error: null })
  })
  video.addEventListener('loadedmetadata', () => {
    const r = run
    if (!current(r)) return
    if (!live(r) && r.seekTo !== null) {
      const target = r.seekTo
      r.seekTo = null
      // A position in the last seconds means the film was finished: start again from the top.
      if (target > 3 && (!isFinite(video.duration) || target < video.duration - 15)) video.currentTime = target
    }
    if (video.videoWidth) set({ video: { width: video.videoWidth, height: video.videoHeight } })
    readProgress()
  })
  video.addEventListener('resize', () => {
    const r = run
    if (current(r) && video.videoWidth && (!snapshot.video || snapshot.video.width !== video.videoWidth || snapshot.video.height !== video.videoHeight)) {
      set({ video: { width: video.videoWidth, height: video.videoHeight } })
    }
  })
  video.addEventListener('pause', () => {
    const r = run
    // A pause nobody here asked for: the system (lock screen, headphones out, the end of picture in
    // picture). Shown as paused, so the start button or the play key brings it back.
    if (!current(r) || video.ended || snapshot.paused || !video.paused) return
    if (snapshot.state !== 'playing' && snapshot.state !== 'buffering' && snapshot.state !== 'starting') return
    r.wantPaused = true
    if (live(r)) r.pausedAt = Date.now()
    readProgress()
    set({ paused: true })
  })
  video.addEventListener('play', () => {
    const r = run
    if (!current(r)) return
    r.wantPaused = false
    r.pausedAt = 0
    r.lastMoveAt = Date.now()
    if (snapshot.paused) set({ paused: false })
  })
  video.addEventListener('ended', () => {
    const r = run
    if (!current(r)) return
    if (r.draining) return toTaken(r, r.draining.by)
    if (live(r)) return reconnect(r)
    readProgress()
    r.wantPaused = true
    set({ paused: true })
  })
  video.addEventListener('error', () => {
    const r = run
    // hls.js reports its own media errors; an element without a source has none to report. A lost
    // stream playing out its buffer ends when the picture stops (the watchdog), not on an error.
    if (!current(r) || r.engine === 'hlsjs' || !video.error || r.draining) return
    if (live(r)) {
      if (r.everPlayed || r.attempts > 0 || r.reconnectTimer) return reconnect(r)
      // The first error before any picture. The element cannot read the server's 502, so the
      // versions' resting marks tell whether the whole channel is dead (as on the television):
      // then say so at once instead of asking the server to walk every version three more times.
      api.channel(r.item.id).then(
        (channel) => {
          if (!current(r)) return
          if (channel.variants.length && channel.variants.every((v) => v.resting)) return fail(r, copy.channelDead)
          reconnect(r)
        },
        (error: unknown) => {
          if (!current(r)) return
          if (error instanceof OfflineError) return fail(r, copy.serverUnreachable)
          reconnect(r)
        },
      )
      return
    }
    // A film: first ask whether another screen took it (its parts answer 409, which the element cannot read).
    mayRetry(r.token).then(({ retry, by }) => {
      if (!current(r)) return
      if (!retry) return lose(r, by)
      if (!r.everPlayed && r.attempts >= 1) return fail(r, filmDead(r.item))
      reconnect(r)
    })
  })

  /**
   * Live after a pause nobody here asked for (live has no pause of its own here). A short pause just
   * plays on; after a long one the old playlist session is stale, so the same address (same token)
   * is loaded again. Inside a tap the new source is set and played at once (an iPhone starts video
   * only within a touch) and the server is asked alongside; otherwise it is asked first. The pause
   * stays on record until the picture really plays (the `play` event), so a start the browser
   * refuses now still reloads when the start key is tapped later.
   */
  const wakeLive = (r: Run, inTap: boolean) => {
    const stale = r.pausedAt > 0 && Date.now() - r.pausedAt > STALE_PAUSE_MS
    r.wantPaused = false
    r.lastMoveAt = Date.now()
    if (!stale) return playVideo(r)
    const reload = () => {
      if (r.hls) {
        try {
          r.hls.destroy()
        } catch {
          // already gone
        }
        r.hls = null
      }
      r.lastMoveAt = Date.now()
      load(r)
    }
    if (inTap) reload()
    mayRetry(r.token).then(({ retry, by }) => {
      if (!current(r)) return
      if (!retry) return lose(r, by)
      if (!inTap) reload()
    })
  }

  // Back from the background: no freeze is counted for the time away, and live comes back by itself,
  // also when the system paused it meanwhile (an iPhone does on the lock screen and in another app).
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      const r = run
      if (!current(r) || document.hidden) return
      r.lastMoveAt = Date.now()
      if (!live(r) || !video.paused) return
      if (r.pausedAt) wakeLive(r, false)
      else if (!snapshot.paused) playVideo(r)
    })
  }

  // --- the one connection ---------------------------------------------------------------------

  session.on('taken', (event) => {
    const r = run
    if (!current(r) || !isSameStream(event.lost, r.item)) return
    const by = event.by
    // Another channel or a film took it: certain. The same channel on both sides is usually this
    // screen switching versions, so only the server can say whether this token lost.
    const sameChannel = !!by && by.kind === r.item.kind && String(by.id) === String(r.item.id)
    if (by && !sameChannel) return lose(r, by)
    mayRetry(r.token).then((answer) => {
      if (current(r) && !answer.retry) lose(r, answer.by || by)
    })
  })

  /** What another screen has on air, when it is something else than `item` (starting here would end it). */
  const otherOnAir = (item: PlayItem) => {
    const state = session.state.get()
    const onAir = onAirOf(state.devices, state.device ? state.device.id : null)
    if (!onAir || onAir.here) return null
    const other = onAir.item
    const same = other.kind === item.kind && String(other.id) === String(item.id) && (item.kind !== 'live' || other.variantId === item.variantId)
    return same ? null : onAir
  }

  const setMediaSession = (item: PlayItem) => {
    const nav = navigator as unknown as { mediaSession?: { metadata: unknown } }
    const Metadata = (window as unknown as { MediaMetadata?: new (init: object) => unknown }).MediaMetadata
    if (!nav.mediaSession || !Metadata) return
    try {
      nav.mediaSession.metadata = new Metadata({ title: item.label && item.kind === 'live' ? `${item.name} ${item.label}` : item.name, artist: 'Bam' })
    } catch {
      // not essential
    }
  }

  // --- starting -------------------------------------------------------------------------------

  /**
   * One deliberate start. Runs synchronously inside the tap that asked for it: an iPhone starts
   * video only within a touch. `confirmed` skips the one-connection question (a second tap, a
   * command from another screen, "Burada devam et").
   */
  const start = (item: PlayItem, origin: PlayOrigin, groupId: string | null, confirmed: boolean) => {
    teardown(run)
    run = null
    const base: PlayerSnapshot = Object.assign({}, IDLE_SNAPSHOT, { item, origin, groupId })
    const waiting = item.kind !== 'live' && !playableHere(item.src, video) ? true : !confirmed && origin === 'here' && !!otherOnAir(item)
    if (waiting) {
      // Nothing is requested: the television's film, or a person still has to confirm.
      progress = Object.assign({}, ZERO_PROGRESS, { position: item.position || 0 })
      snapshot = base
      emit()
      emitProgress()
      return
    }
    const engine: PlayEngine | null = item.kind === 'live' ? liveEngineFor(video) : 'native'
    if (!engine) {
      snapshot = Object.assign({}, base, { state: 'failed' as const, error: 'Bu tarayıcı canlı yayını açamıyor.' })
      emit()
      return
    }
    const token = newPlayToken()
    const r: Run = {
      token, item, engine, url: streamUrl(item, token, item.kind === 'live' ? 'hls' : 'file'), hls: null, over: false, everPlayed: false,
      firstPictureAt: 0, attempts: 0, reconnectTimer: null, mediaRecoveries: 0, lastTime: 0, lastMoveAt: Date.now(), wantPaused: false, pausedAt: 0,
      seekTo: item.kind === 'live' ? null : item.position || 0, draining: null,
    }
    run = r
    progress = Object.assign({}, ZERO_PROGRESS, { position: item.kind === 'live' ? 0 : item.position || 0 })
    snapshot = Object.assign({}, base, { state: 'starting' as const, engine, startedAt: Date.now() })
    emit()
    emitProgress()
    setMediaSession(item)
    load(r)
    ticker = setInterval(watch, 1000)
  }

  /**
   * A tap on what already plays here (the same channel and version, the same film or episode) only
   * goes back to it, as Tamam on the version already playing does on the television: no new start,
   * no new token, no reload. A film asked from another place ("Baştan izle") moves there; a paused
   * one plays on. Returns false when it is not the same, so the caller starts it.
   */
  const continueSame = (item: PlayItem, position: number | undefined): boolean => {
    const r = run
    if (!current(r) || (snapshot.state !== 'starting' && snapshot.state !== 'playing' && snapshot.state !== 'buffering')) return false
    const same = r.item.kind === item.kind && String(r.item.id) === String(item.id) && (item.kind !== 'live' || r.item.variantId === item.variantId)
    // The asked version did not open and another one plays instead: asking for it again tries again.
    if (!same || (live(r) && snapshot.fallback)) return false
    if (!live(r) && position !== undefined && Math.abs(position - progress.position) > 10) player.seek(position)
    if (snapshot.paused) player.resume()
    return true
  }

  // --- next and previous channel of the list the channel came from ---------------------------

  const lists: Record<string, { at: number; channels: Channel[] }> = {}
  const listOf = (groupId: string): Promise<Channel[]> => {
    const kept = lists[groupId]
    if (kept && Date.now() - kept.at < 5 * 60000) return Promise.resolve(kept.channels)
    const loading =
      groupId === 'favorites' ? api.channels({ favorites: true, limit: 500 }).then((page) => page.items)
        : groupId === 'recent' ? api.home().then((home) => home.recentChannels)
          : api.channels({ group: groupId, limit: 500 }).then((page) => page.items)
    return loading.then((channels) => {
      lists[groupId] = { at: Date.now(), channels }
      return channels
    })
  }
  const zapTarget = (channels: Channel[], id: string, step: 1 | -1): Channel | null => {
    let at = -1
    for (let i = 0; i < channels.length; i++) if (channels[i].id === id) at = i
    return at < 0 ? null : channels[at + step] || null
  }

  const player: PhonePlayerApi = {
    playChannel(channel, options: PlayChannelOptions = {}) {
      if (options.remember && options.variantId !== undefined) api.setPreferred(channel.id, options.variantId).catch(() => {})
      const groupId = options.groupId ?? null
      const item = liveItem(channel, options.variantId)
      if (continueSame(item, undefined)) return
      // A version picked while this screen already plays the channel needs no question.
      const switching = !!run && !run.over && run.item.kind === 'live' && run.item.id === channel.id
      start(item, 'here', groupId, switching)
      if (groupId) listOf(groupId).catch(() => {})
    },
    playMovie(movie, options) {
      const item = movieItem(movie, options?.position)
      if (continueSame(item, options?.position)) return
      start(item, 'here', null, false)
    },
    playEpisode(episode, series, season, options) {
      const item = episodeItem(episode, series, season, options?.position)
      if (continueSame(item, options?.position)) return
      start(item, 'here', null, false)
    },
    playItem(item, options) {
      if (continueSame(item, item.position)) return
      start(item, options?.origin ?? 'here', options?.groupId ?? null, false)
    },
    stop() {
      const r = run
      // The last position of a film goes to the server before the player falls silent: the shell
      // reports every change of the snapshot, and resume is read from that report.
      // A film already paused may have been moved since its last report, so this one is sent too.
      if (current(r) && !live(r) && r.everPlayed) {
        readProgress()
        set({ paused: true })
      }
      teardown(r)
      run = null
      snapshot = IDLE_SNAPSHOT
      progress = ZERO_PROGRESS
      emit()
      emitProgress()
    },
    pause() {
      const r = run
      if (!current(r) || live(r) || snapshot.paused) return
      r.wantPaused = true
      video.pause()
      readProgress()
      set({ paused: true })
    },
    resume() {
      const r = run
      if (!current(r) || (snapshot.state !== 'playing' && snapshot.state !== 'buffering' && snapshot.state !== 'starting')) return
      if (live(r)) {
        wakeLive(r, true)
        if (snapshot.paused) set({ paused: false })
        return
      }
      r.wantPaused = false
      r.lastMoveAt = Date.now()
      if (!live(r) && video.ended) video.currentTime = 0
      playVideo(r)
      if (snapshot.paused) set({ paused: false })
    },
    toggle() {
      if (snapshot.paused) player.resume()
      else player.pause()
    },
    seek(seconds) {
      const r = run
      if (!current(r) || live(r)) return
      const end = isFinite(video.duration) && video.duration > 0 ? video.duration : progress.duration || Infinity
      const target = Math.max(0, Math.min(end - 0.5, seconds))
      if (video.readyState >= 1) video.currentTime = target
      else r.seekTo = target
      setProgress({ position: target, duration: progress.duration, bufferSeconds: progress.bufferSeconds })
    },
    seekBy(delta) {
      player.seek(progress.position + delta)
    },
    zap(step) {
      const item = snapshot.item
      const groupId = snapshot.groupId
      if (!item || item.kind !== 'live' || !groupId) return
      const kept = lists[groupId]
      const go = (channels: Channel[]) => {
        const next = zapTarget(channels, item.id, step)
        if (next && snapshot.item === item) start(liveItem(next), 'here', groupId, true)
      }
      // From the kept list the start stays inside the tap (an iPhone needs that); otherwise after the answer.
      if (kept) go(kept.channels)
      else listOf(groupId).then(go, () => {})
    },
    restart() {
      const item = snapshot.item
      if (!item) return
      const again: PlayItem = Object.assign({}, item)
      if (item.kind !== 'live') again.position = Math.floor(progress.position || item.position || 0)
      start(again, 'here', snapshot.groupId, true)
    },
    handleCommand(command) {
      const state = session.state.get()
      switch (command.type) {
        case 'play':
          if (command.item) start(command.item, originOfCommand(command, state.devices, state.device ? state.device.id : null), null, true)
          break
        case 'stop': player.stop(); break
        case 'pause': player.pause(); break
        case 'resume': player.resume(); break
        case 'toggle': player.toggle(); break
        case 'seek': if (typeof command.value === 'number') player.seek(command.value); break
        case 'next': player.zap(1); break
        case 'prev': player.zap(-1); break
        case 'reload': player.restart(); break
      }
    },
    handOver(handover) {
      handing = handover
      const r = run
      // Given up (timed out, or turned to something else): a picture playing out its buffer ends now.
      if (!handover && current(r) && r.draining) toTaken(r, r.draining.by)
    },
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.push(listener)
      return () => {
        const at = listeners.indexOf(listener)
        if (at >= 0) listeners.splice(at, 1)
      }
    },
    getProgress: () => progress,
    subscribeProgress(listener) {
      progressListeners.push(listener)
      return () => {
        const at = progressListeners.indexOf(listener)
        if (at >= 0) progressListeners.splice(at, 1)
      }
    },
  }

  // hls.js is fetched while the page is idle, so the first tap on a channel does not wait for it.
  if (!env.appleHls && mseAvailable()) setTimeout(() => void loadHls().catch(() => {}), 1500)

  return player
}
