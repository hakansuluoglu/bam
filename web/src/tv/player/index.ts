// The television's player: one <video> element for the app's whole life, the engines that feed it,
// the watchdog that keeps a live channel going without anyone pressing a key, and the rules of
// docs/api.md "Who gets the connection".
//
//   * Live: the television's own player with a declared `video/mp2t` source first (with
//     `splice=close`, so the server ends the response where the stream had to jump); mpegts.js over
//     MSE only when that cannot play, and on a television only from Chromium 68.
//   * Watchdog (docs/research/webos-playback.md, with its verification): `currentTime` polled every
//     2 s; frozen 10 s with readyState < 3, or 20 s otherwise, means reload; `ended`, `error` and a
//     pause nobody asked for mean reload; `stalled` and `waiting` are ignored. Back-off 2 s to 15 s,
//     unlimited, refilled after 10 s of forward playback. Every reload uses the same token; only a
//     deliberate start makes a new one.
//   * Taken: a `taken` event about this channel, or a check before a retry, that says this token
//     lost the connection stops everything; nothing retries until the viewer asks (`restart`).
//
// Nothing in this directory may import from '../app': the player is created while the shell is
// still loading. It gets the element and the session as arguments and the rest from web/src/shared.
import { attachStageLive, stageCannotOpen, type StageAttachment } from '../../app/player/stage'
import { api } from '../../shared/api'
import { env } from '../../shared/env'
import { post } from '../../shared/http'
import {
  IDLE_SNAPSHOT, ZERO_PROGRESS, originOfCommand, type PlayChannelOptions, type PlayerApi, type PlayerProgress,
  type PlayerSnapshot, type PlayOrigin,
} from '../../shared/player'
import { nativeTransport, playbackDiagnostics, type PlaybackDiagnostics } from '../../shared/playback-diagnostics'
import { rememberFile } from '../../shared/played-files'
import type { Session } from '../../shared/session'
import { episodeItem, isSameStream, liveItem, mayRetry, movieItem, newPlayToken, streamUrl } from '../../shared/stream'
import type { Channel, Command, PlayItem, StreamRef } from '../../shared/types'
import { engineRequest, mseAllowed, nativeLiveType, plexApplies, type LiveEngine } from './caps'
import { attachFile, attachMse, attachNativeLive, loadMpegts, preloadMpegts, type Attachment } from './engines'
import { installLaunchPull } from './launch'
import { FAVORITES, RECENT, dropLists, listFor, loadGroups, staleLists, updateChannelEverywhere } from './lists'

export interface PlayerDeps {
  /** The one <video> element of the app (tv.html). Never re-create, transform, clip or fade it. */
  video: HTMLVideoElement
  /** For `taken` events and for knowing who sent a command. */
  session: Session
}

const WATCHDOG_MS = 2000
const PROGRESS_MS = 1000
/** No picture this long after asking means the attempt failed (the provider can take 4 s for a film after live). */
const STARTUP_LIVE_MS = 15000
const STARTUP_FILE_MS = 30000
/** Watchdog ticks of a frozen `currentTime`: 5 x 2 s while readyState < 3, twice that when the element claims to have data. */
const FROZEN_TICKS_EMPTY = 5
const FROZEN_TICKS_FULL = 10
const BACKOFF_MS = [2000, 4000, 8000, 15000]
const STABLE_MS = 10000
/** Two native failures this soon after the first picture move the channel to mpegts.js (where it may run). */
const NATIVE_EARLY_MS = 10000
/** Starts closer together than RAPID_MS (stepping through channels) wait ZAP_SETTLE_MS before asking for the stream. */
const RAPID_MS = 1000
const ZAP_SETTLE_MS = 350
/** A replaced source gets this long to let go before the next one is attached. */
const SWAP_MS = 60
const SEEK_SETTLE_MS = 500
const SEEK_STUCK_MS = 20000
/** After coming back to the front, a command that brought the app back has this long to arrive first. */
const RESUME_AFTER_VISIBLE_MS = 800
/** The element's own pause events right after we paused or emptied it are ours, not the platform's. */
const OWN_PAUSE_MS = 600
/** How long a film's last position may take to reach the server before the player reports idle. */
const REPORT_WAIT_MS = 1500

const UNPLAYABLE = 'Bu yayın bu ekranda açılamıyor'
const DEAD = 'Bu kanal şu an açılmıyor'

interface Play {
  item: PlayItem
  token: string
  origin: PlayOrigin
  groupId: string | null
  live: boolean
  /** The catalogue channel when known: versions for the fallback line, groups for `zap`. */
  channel: Channel | null
  engine: LiveEngine
  reason: 'forced' | 'setting' | 'auto' | 'fallback'
  /** Failures in a row, for the back-off. */
  retries: number
  reloads: number
  /** The first picture of this start has been seen. */
  everPlayed: boolean
  /** When the current attach showed its first picture; 0 before. */
  firstFrameAt: number
  earlyNativeFails: number
  /** Native attempts of this start that ended before any picture although the server said go on. */
  coldNativeFails: number
  /** A reload is scheduled; further failures of the same attach are the same failure. */
  failing: boolean
  /** mpegts.js reported the end of the response; the reload waits until the buffer has run out. */
  streamEnded: boolean
  /** Films: where to start when the next attach shows its first metadata. */
  resumeAt: number
  lastPosition: number
  duration: number
  userPaused: boolean
  /** The platform paused a film once; the next unasked pause reloads. */
  pauseKicked: boolean
  /** A deliberate start that has not been attached yet (the app was hidden): it may take the connection. */
  deliberate: boolean
}

export function createPlayer(deps: PlayerDeps): PlayerApi {
  const { video, session } = deps
  /** A desktop browser showing the television stage, not a set: it plays what the browser can (../../app/player/stage.ts). */
  const onStage = session.kind !== 'tv'

  // --- state for screens ----------------------------------------------------------------------

  let snapshot: PlayerSnapshot = IDLE_SNAPSHOT
  let progress: PlayerProgress = ZERO_PROGRESS
  const listeners: Array<() => void> = []
  const progressListeners: Array<() => void> = []

  const notify = () => {
    for (const listener of listeners.slice()) listener()
  }
  const set = (part: Partial<PlayerSnapshot>) => {
    snapshot = Object.assign({}, snapshot, part)
    notify()
  }
  const setProgress = (next: PlayerProgress, force = false) => {
    if (!force && next.position === progress.position && next.duration === progress.duration && next.bufferSeconds === progress.bufferSeconds) return
    progress = next
    for (const listener of progressListeners.slice()) listener()
  }
  const diag = (part: Partial<PlaybackDiagnostics>) => playbackDiagnostics.patch(part)
  const goIdle = () => {
    snapshot = IDLE_SNAPSHOT
    notify()
    setProgress(ZERO_PROGRESS)
    diag({ reconnecting: false })
  }

  // --- what is playing ------------------------------------------------------------------------

  let play: Play | null = null
  /** Released while the app was hidden; started again (same token) when it is visible. */
  let suspended: Play | null = null
  let attachment: Attachment | StageAttachment | null = null
  /** Bumps on every attach and every teardown: events, callbacks and timers of an older one are ignored. */
  let attachId = 0
  let lastStartAt = 0
  /** This browser does not even try a video/mp2t source (a desktop browser): mpegts.js from the first start. */
  let nativeUnsupported = false
  /** Channels whose native playback failed twice right after the first picture: mpegts.js for the rest of the session. */
  const mseChannels: Record<string, boolean> = {}

  let attachTimer: ReturnType<typeof setTimeout> | null = null
  let retryTimer: ReturnType<typeof setTimeout> | null = null
  let startupTimer: ReturnType<typeof setTimeout> | null = null
  let seekTimer: ReturnType<typeof setTimeout> | null = null
  let resumeTimer: ReturnType<typeof setTimeout> | null = null
  let seekTarget: number | null = null
  let seekingSince = 0
  let frozenTicks = 0
  let lastWatchTime = -1
  let stillTicks = 0
  let lastProgressTime = -1
  let ownPauseUntil = 0
  let mutedByPolicy = false
  /** Bumps on every start, stop and hide: a deferred "now idle" of an older one does nothing. */
  let epoch = 0
  let zapChain: Promise<void> = Promise.resolve()

  const clear = (timer: ReturnType<typeof setTimeout> | null) => {
    if (timer) clearTimeout(timer)
  }
  const clearTimers = () => {
    clear(attachTimer)
    clear(retryTimer)
    clear(startupTimer)
    clear(seekTimer)
    attachTimer = retryTimer = startupTimer = seekTimer = null
    seekTarget = null
  }

  /** Releases the stream now: the server sees the request end before anything new is asked for. */
  const teardown = () => {
    attachId += 1
    clear(startupTimer)
    startupTimer = null
    ownPauseUntil = Date.now() + OWN_PAUSE_MS
    const old = attachment
    attachment = null
    if (old) old.destroy()
  }

  const currentPosition = (p: Play): number => {
    if (seekTarget !== null) return seekTarget
    if (attachment && p.firstFrameAt) return video.currentTime
    return p.lastPosition
  }

  /** Seconds of picture buffered ahead of the playhead. */
  const bufferAhead = (): number => {
    const t = video.currentTime
    const ranges = video.buffered
    for (let i = 0; i < ranges.length; i++) {
      if (ranges.start(i) <= t + 0.25 && ranges.end(i) >= t) return Math.max(0, ranges.end(i) - t)
    }
    return 0
  }

  const pictureSize = (): { width: number; height: number } | null =>
    video.videoWidth > 0 && video.videoHeight > 0 ? { width: video.videoWidth, height: video.videoHeight } : null

  /**
   * A film's position, told to the server before the player lets go of it: the shell's own report
   * after a stop says idle with no item, and the regular one may be 10 s old.
   */
  const reportFilmPosition = (p: Play): Promise<void> => {
    const id = session.deviceId()
    if (!id || p.live || !p.everPlayed) return Promise.resolve()
    const position = Math.max(0, Math.round(currentPosition(p)))
    p.lastPosition = position
    return api
      .reportState(id, { status: 'paused', item: p.item, position, duration: Math.round(p.duration) })
      .then(() => undefined, () => undefined)
  }

  /**
   * Runs `then` once a film's position has reached the server (or after REPORT_WAIT_MS), unless
   * something newer started meanwhile. The report must land before the shell's "idle", or the
   * phone would keep showing the film paused on the television.
   */
  const afterFilmReport = (p: Play, then: () => void) => {
    if (p.live || !p.everPlayed) {
      then()
      return
    }
    const mine = epoch
    let done = false
    const finish = () => {
      if (done) return
      done = true
      if (epoch === mine) then()
    }
    reportFilmPosition(p).then(finish)
    setTimeout(finish, REPORT_WAIT_MS)
  }

  // --- starting -------------------------------------------------------------------------------

  const chooseEngine = (item: PlayItem): { engine: LiveEngine; reason: Play['reason'] } => {
    const asked = engineRequest()
    if (asked.engine !== 'auto') return { engine: asked.engine, reason: asked.reason }
    if ((nativeUnsupported || mseChannels[item.id]) && mseAllowed()) return { engine: 'mse', reason: 'fallback' }
    return { engine: 'native', reason: 'auto' }
  }

  /** A deliberate start: a person pressed, tapped, spoke, or a `play` command arrived. New token. */
  const start = (item: PlayItem, origin: PlayOrigin, groupId: string | null, channel: Channel | null) => {
    const now = Date.now()
    const rapid = now - lastStartAt < RAPID_MS
    lastStartAt = now
    epoch += 1
    if (play && !play.live && play.everPlayed) void reportFilmPosition(play)
    const hadSource = !!attachment
    clearTimers()
    clear(resumeTimer)
    resumeTimer = null
    teardown()
    suspended = null

    const live = item.kind === 'live'
    if (!live) rememberFile(item)
    const choice = live ? chooseEngine(item) : { engine: 'native' as LiveEngine, reason: 'auto' as Play['reason'] }
    const p: Play = {
      item, token: newPlayToken(), origin, groupId, live, channel,
      engine: choice.engine, reason: choice.reason, retries: 0, reloads: 0, everPlayed: false, firstFrameAt: 0,
      earlyNativeFails: 0, coldNativeFails: 0, failing: false, streamEnded: false,
      resumeAt: live ? 0 : item.position || 0, lastPosition: live ? 0 : item.position || 0, duration: 0,
      userPaused: false, pauseKicked: false, deliberate: true,
    }
    play = p
    set({
      state: 'starting', item, paused: false, origin, groupId, engine: choice.engine, startedAt: now, openedInMs: null,
      video: null, fallback: null, takenBy: null, error: null,
    })
    setProgress({ position: live ? 0 : p.resumeAt, duration: 0, bufferSeconds: 0 }, true)
    diag({
      engine: choice.engine, reason: choice.reason, transport: nativeTransport(),
      transportApplied: live && choice.engine === 'native' && plexApplies(), mseAllowed: mseAllowed(), reloads: 0, lastFailure: null,
      nativeType: live && choice.engine === 'native' ? nativeLiveType() : null, reconnecting: false, token: p.token,
    })
    if (live) {
      if (choice.engine === 'mse') preloadMpegts()
      // The server writes this channel into Son izlenenler once it plays.
      staleLists([RECENT])
      if (!channel || !groupId) resolveChannel(p)
    }
    if (document.hidden) {
      // A television runs no script while hidden; a desktop browser does. Either way the stream is
      // asked for only when the screen is seen.
      suspended = p
      play = null
      return
    }
    attachTimer = setTimeout(() => {
      attachTimer = null
      attach(p)
    }, rapid ? ZAP_SETTLE_MS : hadSource ? SWAP_MS : 0)
  }

  /** The channel's catalogue entry: its versions (for the fallback line) and, when unknown, the list to step through. */
  const resolveChannel = (p: Play) => {
    const id = p.item.id
    Promise.all([p.channel ? Promise.resolve(p.channel) : api.channel(id), loadGroups().catch(() => [])]).then(
      ([channel, groups]) => {
        if (play !== p && suspended !== p) return
        p.channel = channel
        if (!p.groupId) {
          const listed = channel.groups.filter((g) => groups.some((x) => x.id === g))[0]
          p.groupId = listed || channel.groups[0] || FAVORITES
          if (play === p) set({ groupId: p.groupId })
        }
      },
      () => {},
    )
  }

  const attach = (p: Play) => {
    if (play !== p) return
    teardown()
    const id = attachId
    p.firstFrameAt = 0
    p.failing = false
    p.streamEnded = false
    p.pauseKicked = false
    p.deliberate = false
    frozenTicks = 0
    stillTicks = 0
    lastWatchTime = -1
    lastProgressTime = -1
    startupTimer = setTimeout(() => {
      startupTimer = null
      if (id === attachId && !p.firstFrameAt) failure(id, 'startup timeout')
    }, p.live ? STARTUP_LIVE_MS : STARTUP_FILE_MS)

    if (!p.live) {
      const refused = onStage ? stageCannotOpen(p.item, video) : null
      if (refused) {
        enterFailed(p, refused)
        return
      }
      attachment = attachFile(video, streamUrl(p.item, p.token, 'file'))
      playVideo(id)
      return
    }
    if (onStage && p.reason === 'auto') {
      const stage = attachStageLive(video, streamUrl(p.item, p.token, 'hls'), {
        play: () => playVideo(id),
        fail: (reason, status) => failure(id, reason, status),
      })
      if (stage) {
        attachment = stage
        return
      }
    }
    if (p.engine === 'native') {
      const type = nativeLiveType()
      diag({ nativeType: type, transportApplied: plexApplies() })
      attachment = attachNativeLive(video, streamUrl(p.item, p.token, 'ts-native'), type, () => {
        // A source child fails on its <source>; the element's own `error` stays null. A desktop
        // browser skips a type its canPlayType rejects, so there an empty answer means "cannot
        // play here" rather than a broken stream. On webOS canPlayType is not believed (the
        // research found it wrong): a source error there is an ordinary failure, retried after
        // the taken and resting checks, and only repeated failures move a channel to mpegts.js.
        failure(id, !env.webos && video.canPlayType('video/mp2t') === '' ? 'unsupported' : 'source error')
      })
      playVideo(id)
      return
    }
    if (!mseAllowed()) {
      enterFailed(p, UNPLAYABLE)
      return
    }
    loadMpegts().then(
      (lib) => {
        if (id !== attachId || play !== p) return
        attachment = attachMse(lib, video, streamUrl(p.item, p.token, 'ts'), {
          onError: (kind, detail, status) => failure(id, `mse ${kind} ${detail}${status ? ` ${status}` : ''}`, status),
          onEnd: () => {
            if (id !== attachId) return
            if (!p.firstFrameAt) failure(id, 'stream ended before the picture')
            else p.streamEnded = true
          },
        })
        playVideo(id)
      },
      () => {
        if (id === attachId && play === p) failure(id, 'mpegts.js did not load')
      },
    )
  }

  const unmute = () => {
    window.removeEventListener('keydown', unmute, true)
    document.removeEventListener('click', unmute, true)
    if (mutedByPolicy) {
      mutedByPolicy = false
      video.muted = false
    }
  }

  const playVideo = (id: number) => {
    let started: Promise<void> | undefined
    try {
      started = video.play()
    } catch {
      return
    }
    if (!started || typeof started.catch !== 'function') return
    started.catch((error: { name?: string }) => {
      if (id !== attachId || !error) return
      // A desktop browser may refuse sound without a key press first: play muted rather than not at
      // all, and give the sound back at the next key. A refused play is not a stall.
      if (error.name === 'NotAllowedError' && !video.muted) {
        video.muted = true
        mutedByPolicy = true
        // On the window's capturing phase: the key module stops every key it uses right there.
        window.addEventListener('keydown', unmute, true)
        document.addEventListener('click', unmute, true)
        try {
          const again = video.play()
          if (again && typeof again.catch === 'function') again.catch(() => {})
        } catch {
          // Nothing more to try; the startup timer decides.
        }
      }
    })
  }

  // --- the picture arrived --------------------------------------------------------------------

  const onFrame = () => {
    const p = play
    if (!p || !attachment || p.firstFrameAt || p.failing) return
    if (video.paused || video.readyState < 2) return
    const now = Date.now()
    p.firstFrameAt = now
    clear(startupTimer)
    startupTimer = null
    lastWatchTime = video.currentTime
    lastProgressTime = video.currentTime
    const engine = attachment.kind
    if (!p.everPlayed) {
      p.everPlayed = true
      set({ state: 'playing', engine, openedInMs: now - snapshot.startedAt, video: pictureSize() })
      if (p.live) checkVersion(p)
    } else {
      set({ state: 'playing', engine, video: pictureSize() || snapshot.video })
    }
    diag({ engine, reconnecting: false })
  }

  /** The server opens the version asked for, or the next that works: say which one is on. */
  const checkVersion = (p: Play) => {
    api.streamCheck(p.token).then(
      (check) => {
        if (play !== p) return
        const mine = check.holding.filter((h) => h.kind === 'live' && String(h.id) === p.item.id)[0]
        if (!mine || typeof mine.entryId !== 'number' || mine.entryId === p.item.variantId) return
        const opened = mine.entryId
        const labelIn = (channel: Channel | null) => {
          const v = channel ? channel.variants.filter((x) => x.id === opened)[0] : undefined
          return v ? v.label : ''
        }
        const apply = (label: string) => {
          if (play !== p || !label) return
          const wanted = p.item.label || ''
          p.item = Object.assign({}, p.item, { variantId: opened, label })
          set({ item: p.item, fallback: wanted && wanted !== label ? { wanted, opened: label } : null })
        }
        const known = labelIn(p.channel)
        if (known) apply(known)
        else {
          api.channel(p.item.id).then((channel) => {
            p.channel = channel
            apply(labelIn(channel))
          }, () => {})
        }
      },
      () => {},
    )
  }

  // --- failures and the way back --------------------------------------------------------------

  /** Something made this attach unusable. Releases it now and schedules the reload (same token). */
  const failure = (id: number, reason: string, status = 0) => {
    const p = play
    if (!p || id !== attachId || p.failing) return
    if (snapshot.state === 'taken' || snapshot.state === 'failed' || snapshot.state === 'idle') return
    p.failing = true
    const shownAt = p.firstFrameAt
    if (!p.live && shownAt) p.lastPosition = video.currentTime
    teardown()

    if (p.live && p.engine === 'native') {
      if (reason === 'unsupported') {
        nativeUnsupported = true
        if (p.reason === 'auto' && mseAllowed()) {
          // Not a broken stream: this browser has no MPEG-TS player. Same token, no back-off, not a reload.
          p.engine = 'mse'
          p.reason = 'fallback'
          set({ engine: 'mse' })
          diag({ engine: 'mse', reason: 'fallback', nativeType: null, transportApplied: false, lastFailure: reason })
          preloadMpegts()
          retryTimer = setTimeout(() => {
            retryTimer = null
            attach(p)
          }, SWAP_MS)
          return
        }
        enterFailed(p, UNPLAYABLE)
        return
      }
    }
    p.reloads += 1
    diag({ reloads: p.reloads, lastFailure: reason, reconnecting: p.everPlayed })
    if (p.live && p.engine === 'native') {
      if (shownAt && Date.now() - shownAt <= NATIVE_EARLY_MS) p.earlyNativeFails += 1
      if (!shownAt) p.coldNativeFails += 1
      if (p.earlyNativeFails >= 2) toMse(p, true)
    }
    if (snapshot.state === 'playing') set({ state: 'buffering' })
    const delay = BACKOFF_MS[Math.min(p.retries, BACKOFF_MS.length - 1)]
    p.retries += 1
    retryTimer = setTimeout(() => {
      retryTimer = null
      retry(p, status)
    }, delay)
  }

  /**
   * The television's own player could not play this channel: mpegts.js from the next attempt (same
   * token), when it is allowed here and no engine was chosen by hand. `remember`: for the rest of the session.
   */
  const toMse = (p: Play, remember: boolean) => {
    if (p.engine !== 'native' || p.reason !== 'auto' || !mseAllowed()) return
    if (remember) mseChannels[p.item.id] = true
    p.engine = 'mse'
    p.reason = 'fallback'
    diag({ engine: 'mse', reason: 'fallback', nativeType: null, transportApplied: false })
  }

  /** Before any automatic retry: has another screen taken the connection, is the channel dead? */
  const retry = (p: Play, status: number) => {
    if (play !== p) return
    mayRetry(p.token).then((check) => {
      if (play !== p) return
      if (!check.retry) {
        enterTaken(p, check.by)
        return
      }
      if (p.live && !p.everPlayed) {
        // Never showed a picture. The server answers 502/404 only after every version failed; a
        // <video> cannot read that status, so the versions' resting marks tell instead.
        if (status === 502 || status === 404) {
          enterFailed(p, DEAD)
          return
        }
        api.channel(p.item.id).then(
          (channel) => {
            if (play !== p) return
            p.channel = channel
            if (channel.variants.length && channel.variants.every((v) => v.resting)) {
              enterFailed(p, DEAD)
              return
            }
            // Twice no picture while the server holds the channel for us and a version works:
            // this set's own player cannot play it.
            if (p.coldNativeFails >= 2) toMse(p, false)
            attach(p)
          },
          () => {
            if (play === p) attach(p)
          },
        )
        return
      }
      attach(p)
    })
  }

  const enterTaken = (p: Play, by: StreamRef | null) => {
    if (play !== p) return
    if (!p.live && p.firstFrameAt) p.lastPosition = currentPosition(p)
    clearTimers()
    teardown()
    epoch += 1
    diag({ reconnecting: false })
    afterFilmReport(p, () => {
      if (play === p) set({ state: 'taken', takenBy: by, paused: false })
    })
  }

  const enterFailed = (p: Play, message: string) => {
    if (play !== p) return
    clearTimers()
    teardown()
    diag({ reconnecting: false })
    set({ state: 'failed', error: message, paused: false })
  }

  /** A film reached its end: its position goes to the server, then the player is idle. */
  const finished = (p: Play) => {
    p.lastPosition = p.duration || video.currentTime
    clearTimers()
    teardown()
    epoch += 1
    afterFilmReport(p, () => {
      if (play !== p) return
      play = null
      goIdle()
    })
  }

  // --- the element's events -------------------------------------------------------------------

  /** The play an element event belongs to: the one attached now (between teardown and attach, none). */
  const ours = (): Play | null => (play && attachment ? play : null)

  video.addEventListener('playing', onFrame)
  video.addEventListener('timeupdate', () => {
    const p = ours()
    if (p && !p.firstFrameAt) onFrame()
  })
  video.addEventListener('loadedmetadata', () => {
    const p = ours()
    if (!p) return
    if (!p.live) {
      if (isFinite(video.duration) && video.duration > 0) p.duration = video.duration
      // Resume where the household stopped, unless that is the very end.
      if (p.resumeAt > 1 && (!p.duration || p.resumeAt < p.duration - 5)) {
        try {
          video.currentTime = p.resumeAt
        } catch {
          // An old engine refusing to seek before data: the film starts from the beginning.
        }
      }
      p.resumeAt = 0
    }
  })
  video.addEventListener('resize', () => {
    const p = ours()
    const size = pictureSize()
    if (!p || !size || !p.firstFrameAt) return
    if (!snapshot.video || snapshot.video.width !== size.width || snapshot.video.height !== size.height) set({ video: size })
  })
  video.addEventListener('pause', () => {
    const p = ours()
    if (!p || !p.firstFrameAt || p.failing || p.userPaused || Date.now() < ownPauseUntil || video.ended) return
    if (p.live || p.pauseKicked) {
      failure(attachId, 'paused by the platform')
      return
    }
    // A film: try once to go on; the next unasked pause reloads.
    p.pauseKicked = true
    playVideo(attachId)
  })
  video.addEventListener('ended', () => {
    const p = ours()
    if (!p) return
    if (p.live) {
      failure(attachId, 'ended')
      return
    }
    const duration = isFinite(video.duration) ? video.duration : p.duration
    if (duration && video.currentTime >= duration - 3) finished(p)
    else failure(attachId, 'ended early')
  })
  video.addEventListener('error', () => {
    if (!ours()) return
    failure(attachId, `element error ${video.error ? video.error.code : 0}`)
  })
  video.addEventListener('seeking', () => {
    seekingSince = Date.now()
  })
  video.addEventListener('seeked', () => {
    seekingSince = 0
    frozenTicks = 0
    stillTicks = 0
  })

  // --- the watchdog and the progress clock ------------------------------------------------------

  setInterval(() => {
    const p = ours()
    if (!p || !p.firstFrameAt || p.failing) return
    const now = Date.now()
    if (p.userPaused || seekTarget !== null) {
      frozenTicks = 0
      lastWatchTime = video.currentTime
      return
    }
    if (video.seeking) {
      // webOS can stay "seeking" for ever; a seek that never lands is a stall.
      if (seekingSince && now - seekingSince > SEEK_STUCK_MS) failure(attachId, 'seek never finished')
      return
    }
    if (video.paused && now >= ownPauseUntil && !video.ended) {
      if (p.live || p.pauseKicked) failure(attachId, 'paused (watchdog)')
      else {
        p.pauseKicked = true
        playVideo(attachId)
      }
      return
    }
    const t = video.currentTime
    if (t !== lastWatchTime) {
      lastWatchTime = t
      frozenTicks = 0
      return
    }
    frozenTicks += 1
    if (frozenTicks >= (video.readyState < 3 ? FROZEN_TICKS_EMPTY : FROZEN_TICKS_FULL)) failure(attachId, `frozen, readyState ${video.readyState}`)
  }, WATCHDOG_MS)

  setInterval(() => {
    const p = play
    if (!p || !attachment) return
    const now = Date.now()
    const t = video.currentTime
    const buffer = bufferAhead()
    if (p.firstFrameAt && !p.userPaused && !video.seeking && seekTarget === null && !p.failing) {
      if (t === lastProgressTime) stillTicks += 1
      else {
        stillTicks = 0
        if (snapshot.state === 'buffering') set({ state: 'playing' })
        if (p.retries && now - p.firstFrameAt >= STABLE_MS) p.retries = 0
      }
      // Two seconds without the picture moving: the banner says "Tampon doluyor" instead of pretending.
      if (stillTicks >= 2 && snapshot.state === 'playing') set({ state: 'buffering' })
    }
    lastProgressTime = t
    if (!p.live) {
      if (isFinite(video.duration) && video.duration > 0) p.duration = video.duration
      if (p.firstFrameAt && seekTarget === null) p.lastPosition = t
    }
    const position = p.live
      ? p.everPlayed ? Math.max(0, (now - snapshot.startedAt) / 1000) : 0
      : seekTarget !== null ? seekTarget : p.firstFrameAt ? t : p.lastPosition
    setProgress({ position, duration: p.live ? 0 : p.duration, bufferSeconds: Math.round(buffer * 10) / 10 })
    if (p.streamEnded && buffer < 0.5) failure(attachId, 'stream ended')
  }, PROGRESS_MS)

  // --- another screen took the connection -------------------------------------------------------

  session.on('taken', (event) => {
    const p = play
    if (!p || snapshot.state === 'taken' || snapshot.state === 'idle' || snapshot.state === 'failed') return
    if (!isSameStream(event.lost, p.item)) return
    // The event names a channel, not a start: stepping A, B, A quickly broadcasts "A lost" for the
    // first A. Only the token says whether this very start lost.
    mayRetry(p.token).then((check) => {
      if (play === p && !check.retry) enterTaken(p, event.by || check.by)
    })
  })
  session.on('catalog', () => dropLists())
  session.on('favorites', (event) => {
    if (event.kind === 'live') staleLists([FAVORITES])
  })

  // --- hidden and shown -------------------------------------------------------------------------

  const onHidden = () => {
    clear(resumeTimer)
    resumeTimer = null
    const p = play
    if (!p || snapshot.state === 'taken' || snapshot.state === 'failed') return
    if (!p.live && p.firstFrameAt) p.lastPosition = currentPosition(p)
    clearTimers()
    teardown()
    p.resumeAt = p.live ? 0 : p.lastPosition
    epoch += 1
    // Suspended at once: shown again before the film's position has reached the server, it still resumes.
    play = null
    suspended = p
    // Idle while hidden, so the phone does not show the television playing what nobody sees.
    afterFilmReport(p, () => {
      if (suspended === p && !play) goIdle()
    })
  }

  const onVisible = () => {
    clear(resumeTimer)
    resumeTimer = setTimeout(resumeSuspended, RESUME_AFTER_VISIBLE_MS)
  }

  /** Coming back to the front is automatic: it may take the connection back only if nobody else has it. */
  const resumeSuspended = () => {
    resumeTimer = null
    const p = suspended
    if (!p || play) return
    const restore = (part: Partial<PlayerSnapshot>) => {
      suspended = null
      play = p
      epoch += 1
      set(Object.assign({
        item: p.item, paused: false, origin: p.origin, groupId: p.groupId, engine: p.engine,
        openedInMs: null, video: null, fallback: null, takenBy: null, error: null,
      }, part))
    }
    const go = () => {
      if (suspended !== p || play) return
      p.everPlayed = false
      p.retries = 0
      restore({ state: 'starting', startedAt: Date.now() })
      attach(p)
    }
    if (p.deliberate) {
      go()
      return
    }
    // The relay's `holding` alone cannot tell: it also lists channels the server keeps warm with
    // nobody watching (90 s after a voice request, 20 s after the last viewer). Someone else has the
    // connection when this token was taken, when a live stream has a viewer (ours ended on hiding),
    // or when another screen says it is playing.
    Promise.all([api.streamCheck(p.token), api.relayStatus().then((status) => status, () => null)]).then(
      ([check, status]) => {
        if (suspended !== p || play) return
        const own = (h: StreamRef) => h.kind === p.item.kind && String(h.id) === String(p.item.id)
        const others = check.holding.filter((h) => !own(h))
        const watched = status ? status.live.filter((s) => s.viewers > 0 && s.state !== 'closed') : []
        const state = session.state.get()
        const me = state.device ? state.device.id : null
        const elsewhere = state.devices.filter((d) => d.id !== me && d.online && !!d.state && !!d.state.item && d.state.status === 'playing')[0]
        if (!check.taken && !watched.length && !elsewhere) {
          go()
          return
        }
        let by: StreamRef | null = null
        if (elsewhere && elsewhere.state && elsewhere.state.item) {
          const item = elsewhere.state.item
          by = { kind: item.kind, id: item.id, name: item.name }
        } else if (watched.length) {
          by = check.holding.filter((h) => String(h.entryId) === String(watched[0].key))[0] || others[0] || null
        } else {
          by = others[0] || null
        }
        restore({ state: 'taken', takenBy: by })
      },
      // The server cannot be reached: start anyway; the watchdog keeps trying until it is back.
      go,
    )
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) onHidden()
    else onVisible()
  })

  installLaunchPull(session)
  // A desktop browser shows the television stage with no MPEG-TS player: fetch mpegts.js now so the
  // first channel does not wait for it. The native attempt still runs first.
  if (!env.webos && video.canPlayType('video/mp2t') === '' && mseAllowed()) preloadMpegts()

  // --- commands from other screens and the voice assistant --------------------------------------

  /** Says the command arrived, before anything loads (POST /api/play waits 1.5 s for this). */
  const ack = (command: Command) => {
    const id = session.deviceId()
    if (!id) return
    post(`/api/devices/${encodeURIComponent(id)}/ack`, { command: command.id }).catch(() => {})
  }

  /** One step through the list the channel came from. Steps queue, so ten quick steps move ten channels. */
  const zapOnce = (step: 1 | -1): Promise<void> => {
    const p = play || suspended
    if (!p || !p.live) return Promise.resolve()
    const from = p.item.id
    const known = p.groupId || (p.channel && p.channel.groups[0]) || null
    const keyed: Promise<string> = known
      ? Promise.resolve(known)
      : api.channel(from).then((channel) => {
        p.channel = channel
        return channel.groups[0] || FAVORITES
      })
    return keyed
      .then((key) => {
        const list = listFor(key)
        return list.find(from).then((index) => {
          const target = index < 0 ? 0 : index + step
          if (target < 0 || (list.total >= 0 && target >= list.total)) return
          return list.at(target).then((channel) => {
            const now = play || suspended
            if (!channel || !now || now.item.id !== from) return
            player.playChannel(channel, { groupId: key })
          })
        })
      })
      .catch(() => {})
  }

  const player: PlayerApi = {
    playChannel(channel, options: PlayChannelOptions = {}) {
      if (options.remember && options.variantId !== undefined) {
        api.setPreferred(channel.id, options.variantId).catch(() => {})
        updateChannelEverywhere(Object.assign({}, channel, { preferred: options.variantId }))
      }
      start(liveItem(channel, options.variantId), 'here', options.groupId ?? null, channel)
    },
    playMovie(movie, options) {
      start(movieItem(movie, options && options.position), 'here', null, null)
    },
    playEpisode(episode, series, season, options) {
      start(episodeItem(episode, series, season, options && options.position), 'here', null, null)
    },
    playItem(item, options) {
      start(item, (options && options.origin) || 'here', (options && options.groupId) || null, null)
    },
    stop() {
      const p = play || suspended
      clearTimers()
      clear(resumeTimer)
      resumeTimer = null
      if (p && !p.live && p.firstFrameAt) p.lastPosition = currentPosition(p)
      teardown()
      suspended = null
      epoch += 1
      if (!p) {
        play = null
        if (snapshot.state !== 'idle') goIdle()
        return
      }
      play = p
      afterFilmReport(p, () => {
        if (play !== p) return
        play = null
        goIdle()
      })
    },
    pause() {
      const p = play
      if (!p || p.live || !attachment || snapshot.state === 'taken' || snapshot.state === 'failed') return
      p.userPaused = true
      ownPauseUntil = Date.now() + OWN_PAUSE_MS
      try {
        video.pause()
      } catch {
        // Nothing to pause.
      }
      set({ paused: true })
    },
    resume() {
      const p = play
      if (!p || !p.userPaused) return
      p.userPaused = false
      frozenTicks = 0
      stillTicks = 0
      playVideo(attachId)
      set({ paused: false })
    },
    toggle() {
      if (play && play.userPaused) player.resume()
      else player.pause()
    },
    seek(seconds) {
      const p = play
      if (!p || p.live) return
      const top = p.duration > 1 ? p.duration - 1 : Infinity
      const target = Math.max(0, Math.min(top, seconds))
      clear(seekTimer)
      seekTimer = null
      seekTarget = null
      if (!attachment || !p.firstFrameAt) {
        p.resumeAt = target
      } else {
        try {
          video.currentTime = target
        } catch {
          p.resumeAt = target
        }
      }
      p.lastPosition = target
      setProgress({ position: target, duration: p.duration, bufferSeconds: 0 })
    },
    seekBy(delta) {
      const p = play
      if (!p || p.live) return
      const top = p.duration > 1 ? p.duration - 1 : Infinity
      const from = seekTarget !== null ? seekTarget : currentPosition(p)
      seekTarget = Math.max(0, Math.min(top, from + delta))
      setProgress({ position: seekTarget, duration: p.duration, bufferSeconds: progress.bufferSeconds })
      // Held keys move the target; the element seeks once the keys rest, so the server sees one range request.
      clear(seekTimer)
      seekTimer = setTimeout(() => {
        seekTimer = null
        const target = seekTarget
        seekTarget = null
        if (target !== null) player.seek(target)
      }, SEEK_SETTLE_MS)
    },
    zap(step) {
      zapChain = zapChain.then(() => zapOnce(step))
    },
    restart() {
      const p = play || suspended
      if (!p) return
      const item = p.live ? p.item : Object.assign({}, p.item, { position: Math.round(currentPosition(p)) })
      start(item, 'here', p.groupId, p.channel)
    },
    handleCommand(command) {
      const state = session.state.get()
      switch (command.type) {
        case 'play':
          if (!command.item) return
          ack(command)
          start(command.item, originOfCommand(command, state.devices, state.device ? state.device.id : null), null, null)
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

  video.preload = 'auto'
  return player
}
