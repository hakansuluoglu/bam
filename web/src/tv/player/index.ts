// The television's player: one <video> element for the app's whole life, the engines that feed it,
// the watchdog that keeps a live channel going without anyone pressing a key, and the rules of
// docs/api.md "Who gets the connection".
//
//   * Live: the television's own player with a declared `video/mp2t` source first (with
//     `splice=close`, so the server ends the response where the stream had to jump); mpegts.js over
//     MSE only when that cannot play, and on a television only from Chromium 68.
//   * Watchdog (docs/research/webos-playback.md, with its verification): `currentTime` polled every
//     2 s; frozen 10 s with readyState < 3, or 20 s otherwise, means reload; `ended`, `error` and a
//     pause nobody asked for mean reload; `stalled` and `waiting` are ignored. Back-off 2 s to 15 s
//     for the first minute, then 30 s and 60 s, unlimited (a provider that is down is not asked
//     every 15 s all night), refilled after 10 s of forward playback. Every reload uses the same
//     token; only a deliberate start makes a new one. A film reloads where it was.
//   * A start that never shows a picture ends in a sentence, not in "Açılıyor" for ever: a film
//     after a few attempts (the server's own answer read with a two-byte request), a channel when
//     every version is dead, or when this set cannot play any version the server delivers. A play
//     that showed a picture once (also before the app was hidden) stops only on the server's answer.
//   * Taken: a `taken` event about this channel, or a check before a retry, that says this token
//     lost the connection stops everything; nothing retries until the viewer asks (`restart`).
//   * A start that got no answer from the server may never have reached it, and the server cannot
//     tell its token from a new one: it comes back only into a free connection, or joins its channel
//     on the version another screen is on (`rejoin`).
//
// Nothing in this directory may import from '../app': the player is created while the shell is
// still loading. It gets the element and the session as arguments and the rest from web/src/shared.
import { attachStageLive, stageCannotOpen, type StageAttachment } from '../../app/player/stage'
import { api } from '../../shared/api'
import { env } from '../../shared/env'
import { OfflineError, post } from '../../shared/http'
import {
  IDLE_SNAPSHOT, ZERO_PROGRESS, originOfCommand, type PlayChannelOptions, type PlayerApi, type PlayerProgress,
  type PlayerSnapshot, type PlayOrigin,
} from '../../shared/player'
import { nativeTransport, playbackDiagnostics, type PlaybackDiagnostics } from '../../shared/playback-diagnostics'
import { rememberFile } from '../../shared/played-files'
import type { Session } from '../../shared/session'
import { channelStreamUrl, episodeItem, isSameStream, liveItem, mayRetry, movieItem, newPlayToken, streamUrl, versionStreamUrl } from '../../shared/stream'
import type { Channel, Command, DeviceStatus, PlayItem, StreamRef } from '../../shared/types'
import { engineRequest, mseAllowed, nativeLiveType, plexApplies, type LiveEngine } from './caps'
import { attachFile, attachMse, attachNativeLive, loadMpegts, preloadMpegts, probeFile, type Attachment } from './engines'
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
const BACKOFF_MS = [2000, 4000, 8000, 15000, 15000, 15000, 30000, 30000, 60000]
const STABLE_MS = 10000
/** The two-byte request after a film failed without a picture waits longer than the server waits for the provider (12 s). */
const PROBE_MS = 20000
/** Attempts of a film without a picture before the screen says it does not open (the phone player stops after as many). */
const FILM_COLD_LIMIT = 3
/** Live: failures without a picture on one version the server delivers before the next version is tried. */
const VERSION_COLD_LIMIT = 2
/** Live: failures without a picture while the server delivers no version of the channel. */
const LIVE_COLD_LIMIT = 4
/** A packager nobody fetched from this long has no phone behind it (a phone asks every 2 s). */
const HLS_IDLE_S = 6
/** A version's own address refused (409) before any picture is asked once more after this: past a phone that stopped just now. */
const REFUSED_AGAIN_MS = (HLS_IDLE_S + 1) * 1000
/** A start the server may not have seen asks again this often while a stream nobody watches still holds the connection. */
const LINGER_CHECK_MS = 5000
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
const UNREACHABLE = 'Sunucuya ulaşılamıyor'
const filmDead = (item: PlayItem) => (item.kind === 'episode' ? 'Bu bölüm şu an açılmıyor' : 'Bu film şu an açılmıyor')
const filmUnplayable = (item: PlayItem) => (item.kind === 'episode' ? 'Bu bölüm bu ekranda açılamıyor' : 'Bu film bu ekranda açılamıyor')
/** Another screen with this status has something on air. A pause does not hold the television back for ever. */
const onAirStatus = (status: DeviceStatus) => status === 'playing' || status === 'loading' || status === 'buffering'

interface Play {
  item: PlayItem
  /** The item as this start asked for it: `item` follows the version the server really opened. */
  asked: PlayItem
  /** Live: one version asked for by its own address (/live/e) after this set could not play another; null: the channel's address. */
  entry: number | null
  /** Live: the version the channel's address asks for first instead of the asked one (another screen's, joined); null: the asked one. */
  prefer: number | null
  /** Live: versions asked for by their own address that failed at the server; this start does not ask them again. */
  skip: Record<number, boolean>
  /** Live: versions the server delivered to this start and this set showed no picture of, so it walked away: the server knows this token on them. */
  walkedFrom: Record<number, boolean>
  /** Live: whether the server delivered what this start asks for at the last check; null before the first check of an address. */
  delivered: boolean | null
  /** Live: the version asked for by its own address was refused (409) once before any picture; the next refusal is the answer. */
  refusedOnce: boolean
  /** Live: joined the version another screen runs and shown no picture since: versions are judged as at a start. */
  joined: boolean
  /** Failures without a picture since the last picture, on this version and engine (films: attempts and refused requests). */
  coldFails: number
  /** Films: attempts the server served while the element said it cannot decode them. */
  undecodable: number
  /** Requests in a row the server did not answer before any picture (checks, films' two-byte requests). */
  unanswered: number
  /** The element's error code (MEDIA_ERR_*) of the current attach; 0 when none. */
  elementError: number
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
  /** The first picture of this start (or, after the app was hidden, of this attempt to resume it) has been seen. */
  everPlayed: boolean
  /** A picture of this start has been seen at least once, before or after a hide: it stops only on the server's answer. */
  shownOnce: boolean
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
  /** A request of this start got no answer before any picture: it asks again only through `rejoin`. */
  cutOff: boolean
  /**
   * When `rejoin` first found the version of this channel the server runs to be one this set cannot
   * play, with nothing on it but a packager a phone fetched from within the phone window (a phone
   * that may have stopped just now); 0 when not. The asking waits until a full window has passed
   * since; a packager still fresh then has a phone on it.
   */
  quietSince: number
}

/** The television's player: the shared contract, and what only the television's shell calls. */
export interface TvPlayer extends PlayerApi {
  /**
   * The server answers again after the shell said it could not be reached: a start that got no
   * answer asks at once whether it may come back (same token, only into a free connection or onto
   * the version of its channel another screen is on).
   */
  serverBack(): void
}

export function createPlayer(deps: PlayerDeps): TvPlayer {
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
  /** What this screen let go of last (another start, a stop): the server may hold its stream a while longer. */
  let released: PlayItem | null = null
  /** The token of what it let go of last: its request may still be open at the server after a cut (`comeback`). */
  let releasedToken: string | null = null
  let attachment: Attachment | StageAttachment | null = null
  /** Bumps on every attach and every teardown: events, callbacks and timers of an older one are ignored. */
  let attachId = 0
  let lastStartAt = 0
  /** This browser does not even try a video/mp2t source (a desktop browser): mpegts.js from the first start. */
  let nativeUnsupported = false
  /** Channels whose native playback failed twice right after the first picture: mpegts.js for the rest of the session. */
  const mseChannels: Record<string, boolean> = {}
  /** Versions the server delivered and this set showed no picture of: skipped for the rest of the session. */
  const badVersions: Record<number, boolean> = {}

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
    const before = play || suspended
    if (before) {
      released = before.item
      releasedToken = before.token
    }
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
      item, asked: item, entry: null, prefer: null, skip: {}, walkedFrom: {}, delivered: null, refusedOnce: false, joined: false,
      coldFails: 0, undecodable: 0, unanswered: 0, elementError: 0,
      token: newPlayToken(), origin, groupId, live, channel,
      engine: choice.engine, reason: choice.reason, retries: 0, reloads: 0, everPlayed: false, shownOnce: false, firstFrameAt: 0,
      earlyNativeFails: 0, coldNativeFails: 0, failing: false, streamEnded: false,
      resumeAt: live ? 0 : item.position || 0, lastPosition: live ? 0 : item.position || 0, duration: 0,
      userPaused: false, pauseKicked: false, deliberate: true, cutOff: false, quietSince: 0,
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
    p.elementError = 0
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
    // The channel's address lets the server fall back to another version; after this set failed on
    // the versions it delivered, one version by its own address (same token: a change of version after a
    // failure). Joining the version another screen keeps running, the channel's address asks for that one.
    const channelUrl = (form: 'ts-native' | 'ts' | 'hls') => (p.prefer !== null ? channelStreamUrl(p.item, p.prefer, p.token, form) : streamUrl(p.item, p.token, form))
    const liveUrl = (form: 'ts-native' | 'ts') => (p.entry !== null ? versionStreamUrl(p.entry, p.token, form) : channelUrl(form))
    if (onStage && p.reason === 'auto') {
      const stage = attachStageLive(video, channelUrl('hls'), {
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
      attachment = attachNativeLive(video, liveUrl('ts-native'), type, () => {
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
        attachment = attachMse(lib, video, liveUrl('ts'), {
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
    p.coldFails = 0
    p.undecodable = 0
    p.unanswered = 0
    p.shownOnce = true
    p.joined = false
    const engine = attachment.kind
    if (!p.everPlayed) {
      p.everPlayed = true
      set({ state: 'playing', engine, openedInMs: now - snapshot.startedAt, video: pictureSize() })
    } else {
      set({ state: 'playing', engine, video: pictureSize() || snapshot.video })
    }
    // After every attach: a reload may land on another version than the one before.
    if (p.live) checkVersion(p)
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
          // Compared with what the start asked for, so a second change (or the way back) is said right.
          const wanted = p.asked.label || ''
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
    if (!p.live) {
      if (shownAt) p.lastPosition = currentPosition(p)
      // The reload starts the film where it was, not at 0:00 (and the server keeps that position).
      p.resumeAt = p.lastPosition
    }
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
    if (!shownAt) p.coldFails += 1
    if (p.live && p.engine === 'native') {
      if (shownAt && Date.now() - shownAt <= NATIVE_EARLY_MS) p.earlyNativeFails += 1
      if (!shownAt) p.coldNativeFails += 1
      if (p.earlyNativeFails >= 2) toMse(p, true)
    }
    if (snapshot.state === 'playing') set({ state: 'buffering' })
    later(p, status, !shownAt)
  }

  /** The next automatic attempt, after the back-off. */
  const later = (p: Play, status: number, cold: boolean) => {
    const delay = BACKOFF_MS[Math.min(p.retries, BACKOFF_MS.length - 1)]
    p.retries += 1
    retryTimer = setTimeout(() => {
      retryTimer = null
      retry(p, status, cold)
    }, delay)
  }

  /**
   * The television's own player could not play this channel: mpegts.js from the next attempt (same
   * token), when it is allowed here and no engine was chosen by hand. `remember`: for the rest of the session.
   * Returns whether the engine changed.
   */
  const toMse = (p: Play, remember: boolean): boolean => {
    if (p.engine !== 'native' || p.reason !== 'auto' || !mseAllowed()) return false
    if (remember) mseChannels[p.item.id] = true
    p.engine = 'mse'
    p.reason = 'fallback'
    diag({ engine: 'mse', reason: 'fallback', nativeType: null, transportApplied: false })
    return true
  }

  /**
   * Before any automatic retry: has another screen taken the connection, is it dead? `cold`: the
   * attempt before ended without a picture. A start that got no answer asks through `rejoin` instead.
   */
  const retry = (p: Play, status: number, cold: boolean) => {
    if (play !== p) return
    if (p.cutOff) {
      rejoin(p)
      return
    }
    const mine = epoch
    const onward = () => {
      if (!p.live && cold) retryFilm(p, mine)
      else if (p.live && (!p.everPlayed || p.joined)) retryLiveStart(p, status, mine)
      else attach(p)
    }
    if (p.live && p.shownOnce && p.entry !== null) {
      retryVersion(p, mine, onward)
      return
    }
    api.streamCheck(p.token).then(
      (check) => {
        if (play !== p || epoch !== mine) return
        if (check.taken) enterTaken(p, check.holding[0] || null)
        else onward()
      },
      () => {
        if (play !== p || epoch !== mine) return
        // A play that showed a picture is known to the server: it keeps trying until the server is back.
        if (!p.shownOnce) noAnswer(p)
        else onward()
      },
    )
  }

  /**
   * A start that never showed a picture got no answer from the server. The server may never have
   * seen its token, and a token it has not seen counts as a person's decision: from now on this
   * start asks only through `rejoin`, so a screen that started something meanwhile keeps it. After
   * LIVE_COLD_LIMIT tries the screen says the server cannot be reached; the asking goes on with the
   * back-off, and `serverBack` asks at once when the shell sees the server again.
   */
  const noAnswer = (p: Play) => {
    if (play !== p) return
    p.cutOff = true
    p.unanswered += 1
    if (p.unanswered >= LIVE_COLD_LIMIT && snapshot.state !== 'failed') enterFailed(p, UNREACHABLE)
    clear(retryTimer)
    later(p, 0, true)
  }

  /** Bumps on every `rejoin`: only the newest one acts (the shell may call `serverBack` again meanwhile). */
  let rejoinId = 0

  /**
   * From the next attach `p` asks for `version` first, the version of its channel another screen runs,
   * through the channel's address: it joins that one instead of moving the channel (docs/api.md, rule 2).
   */
  const joinVersion = (p: Play, version: number) => {
    p.entry = null
    p.prefer = version
    // The version on screen before a hide played here already; any other, and every version for a
    // start that never showed a picture, is judged as at a start until it shows one.
    p.joined = version !== p.item.variantId
  }

  /**
   * The way back for a start the server may never have seen (`cutOff`), the way the server lets back
   * the token of a stream that ended by itself (docs/api.md, rules 5 and 6): only into a free
   * connection, or onto its channel on the version another screen is on, which it joins. Another
   * screen on air with something else, or surely on a version of this channel this set cannot play,
   * means taken. Another channel still held with nobody watching (kept open after its last viewer, a
   * phone gone quiet, warmed by the voice assistant) is waited out, since its viewer may be coming
   * back to it; the screen keeps what it shows meanwhile. A version of this channel nobody is on now
   * is not: the start asks for its own. On a version this set cannot play, a packager a phone fetched
   * from within the phone window and nothing else may be a phone that stopped a moment ago (one that
   * handed the channel over): the asking waits until a full window has passed since this start first
   * found it so, and asks again; still fresh then, a phone is on it. `comeback` says what counts as
   * on a version; what only may be somebody (a quiet packager, an offline screen's report, a viewer
   * that may be this screen's own) never ends in taken. No answer is one more unanswered try.
   */
  const rejoin = (p: Play) => {
    if (play !== p) return
    clear(retryTimer)
    retryTimer = null
    const mine = epoch
    rejoinId += 1
    const ask = rejoinId
    const current = () => play === p && epoch === mine && ask === rejoinId
    comeback(p, current, (wait, join) => {
      if (wait > 0) {
        retryTimer = setTimeout(() => {
          retryTimer = null
          rejoin(p)
        }, wait)
        return
      }
      // The stream is asked for only when the screen is seen (a set runs no script while hidden).
      if (document.hidden) {
        later(p, 0, true)
        return
      }
      // Same token; the tries without an answer say nothing about the channel, the film or the engine.
      p.cutOff = false
      p.retries = 0
      p.coldFails = 0
      p.coldNativeFails = 0
      p.undecodable = 0
      p.unanswered = 0
      p.delivered = null
      p.refusedOnce = false
      p.quietSince = 0
      // What this check found: the version another screen is on, or (none) what the start asked for.
      if (join !== null) joinVersion(p, join)
      else {
        p.prefer = null
        p.joined = false
      }
      epoch += 1
      if (snapshot.state !== 'starting') {
        set({ state: 'starting', startedAt: Date.now(), paused: false, openedInMs: null, video: null, fallback: null, takenBy: null, error: null })
      }
      attach(p)
    }, (by) => {
      p.cutOff = false
      enterTaken(p, by)
    }, () => noAnswer(p))
  }

  /**
   * A live play that showed a picture on one version's own address (after the walk) failed. When its
   * stream ended by itself meanwhile (an outage) and another screen opened the channel on another
   * version, the server refuses this address to its token while the check says not taken: the version
   * that runs decides. This set joins it through the channel's address when it can play it; when it
   * cannot (it walked away from it), the other screen has the channel.
   */
  const retryVersion = (p: Play, mine: number, again: () => void) => {
    api.streamCheck(p.token).then(
      (check) => {
        if (play !== p || epoch !== mine) return
        if (check.taken) {
          enterTaken(p, check.holding[0] || null)
          return
        }
        const other = check.holding.filter((h) => h.kind === 'live' && String(h.id) === String(p.item.id) && typeof h.entryId === 'number' && h.entryId !== p.entry)[0]
        const running = other ? other.entryId : undefined
        if (running === undefined) {
          again()
          return
        }
        if (badVersions[running] || p.skip[running]) {
          enterTaken(p, other)
          return
        }
        // The failure was the old address's: the next one starts from here. This set has shown no
        // picture of that version: until it does, it is judged as at a start (retryLiveStart), so one it
        // cannot play either is left for the next, which ends here while the other screen watches.
        p.entry = null
        p.prefer = running
        p.delivered = null
        p.joined = true
        p.coldFails = 0
        p.retries = 0
        attach(p)
      },
      // The server cannot be reached: keep trying until it is back.
      () => {
        if (play === p && epoch === mine) again()
      },
    )
  }

  /**
   * A film failed without a picture. A <video> cannot read the server's answer, so the same address
   * is asked for two bytes with the same token: taken, gone, the server's disk, the provider refusing,
   * or served (then this set could not play what it got). Only a start that never showed a picture
   * gives up after a few attempts; a film that played keeps trying, as live does, also when it was
   * hidden and shown again (a set woken before its network is back, the server restarting meanwhile).
   */
  const retryFilm = (p: Play, mine: number) => {
    probeFile(streamUrl(p.item, p.token, 'file'), PROBE_MS).then((answer) => {
      if (play !== p || epoch !== mine) return
      const body = (answer.body && typeof answer.body === 'object' ? answer.body : {}) as { error?: unknown; by?: unknown }
      const cold = !p.shownOnce
      if (answer.status === 0) {
        // The server does not answer (it restarts, the network is back in a moment): patience.
        if (cold) noAnswer(p)
        else later(p, 0, true)
        return
      }
      p.unanswered = 0
      if (answer.status === 409) {
        enterTaken(p, body.by && typeof body.by === 'object' ? (body.by as StreamRef) : null)
        return
      }
      // Not in the catalogue, or the server cannot keep a copy: no retry changes that. The server's sentence.
      if (answer.status === 404 || answer.status === 500 || answer.status === 507) {
        enterFailed(p, typeof body.error === 'string' && body.error ? body.error : filmDead(p.item))
        return
      }
      if (answer.status >= 200 && answer.status < 300) {
        // The server has it. An element that said it cannot decode it, twice, before any picture.
        if (p.elementError === 3 || p.elementError === 4) p.undecodable += 1
        if (cold && p.undecodable >= 2) enterFailed(p, filmUnplayable(p.item))
        else if (cold && p.coldFails >= FILM_COLD_LIMIT) enterFailed(p, filmDead(p.item))
        else attach(p)
        return
      }
      // Refused (the provider has no working copy): one more attempt without a picture.
      p.coldFails += 1
      if (cold && p.coldFails >= FILM_COLD_LIMIT) enterFailed(p, filmDead(p.item))
      else later(p, 0, true)
    })
  }

  /**
   * A live start failed before its first picture (or before its first picture since the app was
   * shown again). On the channel's address the server answers 502/404 only after every version
   * failed; a <video> cannot read that status, so the versions' resting marks tell instead. When the
   * server delivers a version and this set still shows nothing, the next version is tried by its own
   * address; a version asked for that way and failing at the server is passed over too. When none is
   * left, this set cannot play the channel (or every version is dead). A play that showed a picture
   * once stops only on the server's answer: dead, or every version resting.
   */
  const retryLiveStart = (p: Play, status: number, mine: number) => {
    // On one version's own address a 409 the check before did not explain (this start was not taken)
    // is the server keeping the channel on the version another screen watches, of which this set showed
    // no picture: moving it would push that screen out (docs/api.md, rule 2). A phone counts for a few
    // seconds after its last request (one that handed the channel over and stopped, too), so the same
    // address is asked once more after those; refused again, that is the answer. A <video> cannot read
    // the status; there each version left is refused twice before the same sentence.
    if (status === 409 && p.entry !== null && !p.shownOnce) {
      if (!p.refusedOnce) {
        p.refusedOnce = true
        // A refusal says nothing about the version: its count starts with the next answer.
        p.coldFails = 0
        retryTimer = setTimeout(() => {
          retryTimer = null
          if (play === p && epoch === mine) attach(p)
        }, REFUSED_AGAIN_MS)
        return
      }
      // Tamam tries every version again.
      if (p.channel) for (const v of p.channel.variants) delete badVersions[v.id]
      enterFailed(p, UNPLAYABLE)
      return
    }
    // On the channel's address a 502/404 means every version failed; on one version's own address, only that one.
    const refused = status === 502 || status === 404
    if (refused && p.entry === null) {
      enterFailed(p, DEAD)
      return
    }
    api.channel(p.item.id).then(
      (channel) => {
        if (play !== p || epoch !== mine) return
        p.channel = channel
        if (channel.variants.length && channel.variants.every((v) => v.resting)) {
          enterFailed(p, DEAD)
          return
        }
        // Twice no picture from the television's own player: mpegts.js, where it may run, counts afresh.
        if (p.coldNativeFails >= 2 && toMse(p, false)) p.coldFails = 0
        // What the server delivers for this channel right now, and whether it is what this start asks for.
        const held = channel.playing && channel.playing.state === 'live' ? Number(channel.playing.key) : null
        const delivering = held !== null && (p.entry === null || held === p.entry)
        // An attempt made while the server delivered nothing (a provider slow to start) says nothing
        // about the version the server delivers now: its count starts here.
        if (delivering && p.delivered === false) p.coldFails = 0
        p.delivered = delivering
        const cold = !p.shownOnce
        // Versions are judged before the first picture, and again after joining another screen's version until one shows.
        const judged = cold || p.joined
        // The version asked for by its own address failed at the server: refused, put to rest, or (a
        // start that never showed a picture) twice nothing delivered.
        const entryFailed = p.entry !== null &&
          (refused || channel.variants.some((v) => v.id === p.entry && v.resting) || (judged && !delivering && p.coldFails >= VERSION_COLD_LIMIT))
        // The server delivers it and this set shows no picture: twice, or once for a version already known.
        const unplayable = judged && delivering && held !== null && (p.coldFails >= VERSION_COLD_LIMIT || !!badVersions[held])
        if (entryFailed || unplayable) {
          if (entryFailed && p.entry !== null) p.skip[p.entry] = true
          else if (held !== null) {
            badVersions[held] = true
            p.walkedFrom[held] = true
          }
          const next = channel.variants.filter((v) => !badVersions[v.id] && !p.skip[v.id] && !v.resting)[0]
          if (!next) {
            const cannot = channel.variants.some((v) => badVersions[v.id])
            // Tamam tries every version again.
            for (const v of channel.variants) delete badVersions[v.id]
            enterFailed(p, cannot ? UNPLAYABLE : DEAD)
            return
          }
          p.entry = next.id
          p.delivered = null
          p.refusedOnce = false
          p.coldFails = 0
          p.retries = 0
        } else if (cold && held === null && p.entry === null && p.coldFails >= LIVE_COLD_LIMIT) {
          enterFailed(p, DEAD)
          return
        }
        attach(p)
      },
      (error: unknown) => {
        if (play !== p || epoch !== mine) return
        // The server does not answer: a start that never showed a picture asks only through rejoin
        // from now on; one that played keeps trying until the server is back.
        if (!p.shownOnce && error instanceof OfflineError) noAnswer(p)
        else if (!p.shownOnce && p.coldFails >= LIVE_COLD_LIMIT) enterFailed(p, DEAD)
        else attach(p)
      },
    )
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
    const p = ours()
    if (!p) return
    const code = video.error ? video.error.code : 0
    if (!p.failing) p.elementError = code
    failure(attachId, `element error ${code}`)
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
      // Two seconds without the picture moving: the banner says "Buffer doluyor" instead of pretending.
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
    const go = (join: number | null) => {
      if (suspended !== p || play) return
      // "Opened in X s" is measured again; `shownOnce` stays, so a play that had a picture before
      // the hide keeps trying however long the server or the network takes to come back.
      p.everPlayed = false
      p.retries = 0
      p.coldFails = 0
      p.undecodable = 0
      p.unanswered = 0
      p.delivered = null
      p.refusedOnce = false
      if (join !== null) joinVersion(p, join)
      restore({ state: 'starting', startedAt: Date.now() })
      attach(p)
    }
    if (p.deliberate) {
      go(null)
      return
    }
    if (p.cutOff) {
      // A start the server may never have seen comes back only that way.
      restore({ state: 'starting', startedAt: Date.now() })
      rejoin(p)
      return
    }
    // The server knows this token: it decides itself about a channel still held, and refuses a version's
    // own address while a phone fetched within the phone window (retryLiveStart asks once more after it).
    comeback(p, () => suspended === p && !play, (_wait, join) => go(join), (by) => restore({ state: 'taken', takenBy: by }),
      // The server cannot be reached: start anyway; the watchdog keeps trying until it is back.
      () => go(null))
  }

  /**
   * Whether `p` may come back by itself (shown again, the server back): `free(wait, join)` when nobody
   * else has the connection, `held(by)` when someone does, `unreachable()` when the server does not
   * say; nothing once `current()` is false. `wait` (ms, 0 for none): ask again that much later instead
   * of coming back now; the server decides about a token it knows, so only `rejoin` waits. It waits out
   * another channel still held although nobody watches it, and, on a version of this channel this set
   * cannot play, a packager fresh from a phone that may have stopped a moment ago (see below).
   * `join`: the version of this channel another screen runs, which the caller asks for first when it
   * attaches; null: the one this play asks for.
   * The relay's `holding` alone cannot tell: it also lists channels the server keeps warm with
   * nobody watching (90 s after a voice request, 20 s after the last viewer). Someone else has the
   * connection when this token was taken, when a live stream of something else has a viewer (ours
   * has ended), when another screen says it is playing, opening or refilling something else, or when another
   * screen's film is still held. The server counts a film as in use for 3 minutes after its last
   * request, whether its screen paused or stopped it, and for that long it also refuses this
   * screen's old token: staying away says what the server would (a paused phone gone to sleep sends
   * no report, so reports cannot tell the two apart). This very channel on another screen, on
   * whatever version, is no reason to stay away: the server lets this token join the version that
   * runs (docs/api.md, rule 5). The channel's address then asks for that version first, so that even
   * a token the server no longer knows, or never saw, joins it instead of moving the channel. Only a
   * version this set showed no picture of, with another screen surely on it, keeps it away: joining
   * that would reload for ever. One it never tried is judged as at a start until it shows a picture.
   * How sure it is that another screen is on a version (`onIt`):
   *   sure:  a viewer the server counts besides the tokens it is asked about (this start's, and that of
   *          what this screen let go of last, whose request may still be open there after a cut; one let
   *          go of before that, two starts inside one cut, is not left out; the server's packager is
   *          never one), except on a version this start walked away from (below), or a screen that is
   *          online and reports this channel in a state that may hold it, naming that very version or
   *          none, or with a packager on that version (the server gave its phone another version than
   *          the one it asked for, which its report keeps naming);
   *   fresh: only a packager a phone fetched from within the phone window (docs/api.md, rule 2): a
   *          phone that watches, or one that stopped a moment ago (handed the channel over);
   *   none:  anything else, such as a packager quiet for longer (its phone stopped or sleeps), the
   *          report of a screen that is offline (closed or locked: the two look the same), a report
   *          naming another version with no packager there, or the request of this start or of what
   *          it let go of last, still open.
   * A version this set cannot play keeps the start away only when another screen is surely on it. With
   * only a fresh packager, a start the server knows comes back and the server decides (it refuses a
   * version's own address while that phone counts, and `retryLiveStart` asks once more after the
   * window); `rejoin` asks again once a full window has passed since this start first found it so,
   * and a packager still fresh then counts as sure. With nobody on it, it is not joined either.
   * For a start the server may not have seen, a version of this channel counts at all only while
   * another screen is on it now, sure or fresh: one nobody is on (what this screen let go of or walked
   * away from, what another screen left) is neither joined nor a reason to stay away, and the start
   * asks for what it asked for. Another screen's player on the version this screen let go of, VLC and
   * the like included, is joined. On a version this start walked away from (it cannot play it) a viewer
   * is left to the server, as without a cut: it knows this start's token there, refuses the next
   * version's own address while anybody else watches, and `retryLiveStart` asks once more after the
   * phone window, so a screen that stays ends the start (this set cannot play the channel) and one that
   * leaves meanwhile does not. A server that does not count the viewers besides a screen's tokens leaves
   * only the relay status, which counts viewers without saying whose they are: then a viewer on the
   * version let go of may be this screen's own request and does not count either (only a packager or a
   * report there does).
   */
  const comeback = (p: Play, current: () => boolean, free: (wait: number, join: number | null) => void, held: (by: StreamRef | null) => void, unreachable: () => void) => {
    Promise.all([api.streamCheck(p.token, releasedToken || undefined), api.relayStatus().then((status) => status, () => null)]).then(
      ([check, status]) => {
        if (!current()) return
        // This very item; for a channel, any of its versions.
        const same = (kind: string, id: string) => kind === p.item.kind && String(id) === String(p.item.id)
        const ofThisChannel = (key: string) =>
          check.holding.some((h) => same(h.kind, h.id) && String(h.entryId) === key) || (!!p.channel && p.channel.variants.some((v) => String(v.id) === key))
        // A packager nobody fetched from lately has no phone behind it; it lingers for 30 s.
        const packagers = status ? (status.hls as Array<{ entryId?: number; idleSeconds?: number }>) : []
        const idlePackager = (key: string) => packagers.some((h) => String(h.entryId) === key && (h.idleSeconds || 0) >= HLS_IDLE_S)
        const state = session.state.get()
        const me = state.device ? state.device.id : null
        // A start the server may not have seen: what this screen let go of just before (another channel;
        // this channel's own versions are judged by `onIt` below) is its own, not another screen's
        // (still held after its last request, or still counted as watched while the server has not yet
        // seen a cut-off request end), unless another screen came to it: a packager on it (a television
        // never uses one), another screen's report naming it with a state that may hold it (a phone
        // gone quiet stays in its last one; a screen that failed on it, kept in the list after its page
        // closed, holds nothing), or a player the server counts besides this screen's requests.
        const releasedKeys = released && p.cutOff
          ? check.holding.filter((h) => !!released && h.kind === released.kind && String(h.id) === String(released.id)).map((h) => String(h.entryId))
          : []
        const reached = !!released && (packagers.some((h) => releasedKeys.indexOf(String(h.entryId)) >= 0) || state.devices.some((d) => {
          const item = d.state ? d.state.item : null
          return d.id !== me && !!item && !!released && !!d.state && d.state.status !== 'idle' && d.state.status !== 'error' &&
            item.kind === released.kind && String(item.id) === String(released.id)
        }))
        // Viewers of a live stream held now besides this screen's own requests (this start's token and the
        // one of what it let go of last, which may still be open at the server after a cut) and the server's
        // packager, as the server counts them; null when it does not say.
        const othersOn = (key: string): number | null => {
          const h = check.holding.filter((x) => x.kind === 'live' && String(x.entryId) === key)[0]
          return h && typeof h.others === 'number' ? h.others : null
        }
        // Another screen's player came to what this screen let go of too: it is not this screen's own.
        const ownKeys = reached ? [] : releasedKeys.filter((key) => !((othersOn(key) || 0) > 0))
        const own = (kind: string, id: string) => !reached && !!released && p.cutOff && released.kind === kind && String(released.id) === String(id) &&
          !releasedKeys.some((key) => (othersOn(key) || 0) > 0)
        // The versions of this channel where a viewer is not counted as another screen (a packager or a report
        // on it still is): those this start was delivered and walked away from, where the server judges as
        // without a cut (it knows this token there), and, only when the server does not count the viewers
        // besides this screen's requests, the one this screen let go of, whose viewer may be its own request
        // still open at the server after a cut (the relay status counts viewers without saying whose they are).
        const ownVersion = !!released && p.cutOff && same(released.kind, released.id) && released.variantId !== undefined
          ? String(released.variantId)
          : null
        const mayBeOwn = (key: string) => key === ownVersion || !!p.walkedFrom[Number(key)]
        const packagerOn = (key: string) => packagers.some((h) => String(h.entryId) === key)
        // Screens that are online and report this channel in a state that may hold it.
        const reporting = state.devices.filter((d) => {
          const item = d.state ? d.state.item : null
          return d.id !== me && d.online && !!item && !!d.state && d.state.status !== 'idle' && d.state.status !== 'error' && same(item.kind, item.id)
        })
        // How sure it is that another screen is on this version of the channel now (the docstring above).
        const onIt = (key: string): 'sure' | 'fresh' | '' => {
          const counted = p.walkedFrom[Number(key)] ? null : othersOn(key)
          const viewer = counted !== null
            ? counted > 0
            : !!status && !mayBeOwn(key) && status.live.some((s) => s.key === key && s.state !== 'closed' && s.viewers - (packagerOn(key) ? 1 : 0) > 0)
          const reported = reporting.some((d) => {
            const named = d.state && d.state.item ? d.state.item.variantId : undefined
            return named === undefined || String(named) === key || packagerOn(key)
          })
          if (viewer || reported) return 'sure'
          return packagerOn(key) && !idlePackager(key) ? 'fresh' : ''
        }
        // The version of this channel the server runs now, when it runs one. For a start the server may not
        // have seen, only one another screen is on: a version nobody is on (the one this screen let go of or
        // walked away from, one another screen left) is no reason to join it or to stay away from it.
        const running = p.live
          ? check.holding.filter((h) => same(h.kind, h.id) && typeof h.entryId === 'number' && (!p.cutOff || onIt(String(h.entryId)) !== ''))[0] || null
          : null
        const others = check.holding.filter((h) => !same(h.kind, h.id) && !own(h.kind, h.id))
        const watched = status
          ? status.live.filter((s) => s.viewers > 0 && s.state !== 'closed' && !(p.live && ofThisChannel(s.key)) && !(s.viewers === 1 && idlePackager(s.key)) &&
            ownKeys.indexOf(s.key) < 0)
          : []
        const elsewhere = state.devices.filter((d) => {
          const item = d.state ? d.state.item : null
          return d.id !== me && d.online && !!item && !!d.state && onAirStatus(d.state.status) && !same(item.kind, item.id)
        })[0]
        const film = others.filter((h) => h.kind !== 'live')[0]
        // The version this screen's address asks for first, and the other one it joins instead. A start
        // the server may not have seen decides from what it asked for at every check: a version it
        // joined at an earlier one may be gone.
        const entry = p.entry !== null ? p.entry : p.prefer !== null && !p.cutOff ? p.prefer : p.asked.variantId
        const joined = running && running.entryId !== undefined && running.entryId !== entry ? running.entryId : null
        const bad = joined !== null && (!!badVersions[joined] || !!p.skip[joined])
        // On a version this set cannot play: who is on it, and whether that keeps the start away now.
        const grade = bad && joined !== null ? onIt(String(joined)) : ''
        let cannot = grade === 'sure'
        if (!cannot && grade === 'fresh' && p.cutOff) {
          // Perhaps a phone that stopped a moment ago: ask again once a full window has passed since
          // this start first found it so; a packager still fresh then has a phone behind it.
          const now = Date.now()
          if (!p.quietSince) p.quietSince = now
          cannot = now - p.quietSince >= REFUSED_AGAIN_MS
          if (!cannot && !check.taken && !watched.length && !elsewhere && !film) {
            free(p.quietSince + REFUSED_AGAIN_MS - now, null)
            return
          }
        }
        if (!check.taken && !watched.length && !elsewhere && !film && !cannot) {
          // The caller joins it right before it attaches, not when it waits instead. A version this set
          // cannot play is never joined: nobody (or, for a start the server knows, perhaps a phone that
          // just stopped, which the server judges) is on it, and the start asks for its own.
          free(others.length > 0 ? LINGER_CHECK_MS : 0, bad ? null : joined)
          return
        }
        let by: StreamRef | null = null
        if (elsewhere && elsewhere.state && elsewhere.state.item) {
          const item = elsewhere.state.item
          by = { kind: item.kind, id: item.id, name: item.name }
        } else if (film) {
          by = film
        } else if (watched.length) {
          by = check.holding.filter((h) => String(h.entryId) === String(watched[0].key))[0] || others[0] || null
        } else if (cannot) {
          by = running
        } else {
          by = others[0] || running || null
        }
        held(by)
      },
      () => {
        if (current()) unreachable()
      },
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

  const player: TvPlayer = {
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
      if (p) {
        released = p.item
        releasedToken = p.token
      }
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
    serverBack() {
      const p = play
      // A start still asking, or one that gave up saying so: at once, and from the start of the back-off.
      if (!p || !p.cutOff || snapshot.state === 'taken' || snapshot.state === 'idle') return
      p.retries = 0
      rejoin(p)
    },
    restart() {
      const p = play || suspended
      if (!p) return
      // Live: the version the start asked for (the server falls back again if it must).
      const item = p.live ? p.asked : Object.assign({}, p.item, { position: Math.round(currentPosition(p)) })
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
