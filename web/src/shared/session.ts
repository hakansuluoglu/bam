// This screen's standing connection to the server: it registers the device, keeps the event stream
// open for as long as the page lives, and tells listeners what arrives.
import { api } from './api'
import { DEFAULT_DESKTOP_NAME, ownDeviceName, saveDeviceId, savedDeviceId } from './device'
import { serverUrl } from './http'
import { createStore, type ReadStore } from './store'
import { setTokenKey } from './stream'
import type {
  Command, ControlAction, ControlResponse, Device, DeviceKind, PlaybackState, PlayItem, PlayRequest, PlayResponse, ServerEvents,
} from './types'

export interface SessionState {
  /** The event stream is open. false: show "Sunucuya ulaşılamıyor" where it matters. */
  online: boolean
  /** This screen as the server knows it; null until the first registration succeeded. */
  device: Device | null
  /** Every screen of the household, online first. */
  devices: Device[]
}

/** What is on air in the house, and where. */
export interface OnAir {
  item: PlayItem
  device: Device
  /** true: this very screen is the one playing it. */
  here: boolean
  status: PlaybackState['status']
}

type Listener<E extends keyof ServerEvents> = (data: ServerEvents[E]) => void

export interface Session {
  readonly kind: DeviceKind
  readonly state: ReadStore<SessionState>
  /** Registers and connects. Safe to call once at start; it retries by itself for ever. */
  start(): void
  stop(): void
  /** This screen's device id, or null before the first registration. */
  deviceId(): string | null
  /**
   * Listens to one kind of server event. `command` listeners also receive the command that waited
   * while the app was closed (`hello.pending`), and never the same command twice.
   */
  on<E extends keyof ServerEvents>(event: E, listener: Listener<E>): () => void
  /**
   * Reads every screen and this one's own record from the server again (after a rename, say), and
   * reconnects now if the stream is not open (the app came back to the front, the network returned).
   * Never rejects.
   */
  refresh(): Promise<void>
  /**
   * Opens the event stream anew even when it looks open: it may have died behind a sleeping
   * television, and only a fresh `hello` brings the command that waits. Does nothing while a stream
   * is being opened: its `hello` is still to come, and closing that stream would throw it away.
   */
  renew(): void
  /** POST /api/play with this screen as the one who asks. `device` defaults to the television. */
  play(request: PlayRequest): Promise<PlayResponse>
  /** POST /api/control with this screen as the one who asks. */
  control(action: ControlAction, options?: { device?: string; value?: number; take?: true }): Promise<ControlResponse>
  /**
   * Tells the server what this screen is doing. Never throws. Reports go out one at a time, in order,
   * so the last one made is the last one the server gets; one that could not be sent is sent again
   * (a little later, at the next `hello`, when the network returns) until a newer one replaces it.
   */
  report(state: PlaybackState): void
}

const EVENT_NAMES: Array<keyof ServerEvents> = ['hello', 'command', 'devices', 'favorites', 'catalog', 'taken', 'today']

/** How long one report may take before the next one goes out; on the home network it takes milliseconds. */
const REPORT_TIMEOUT_MS = 4000

export function createSession(kind: DeviceKind, name?: string): Session {
  const state = createStore<SessionState>({ online: false, device: null, devices: [] })
  const listeners: { [E in keyof ServerEvents]?: Array<Listener<E>> } = {}
  const seenCommands: string[] = []
  let source: EventSource | null = null
  let started = false
  let connecting = false
  let retryTimer: ReturnType<typeof setTimeout> | null = null
  let retryDelay = 1000
  let hiddenAt = 0
  /** When the current stream was opened, and whether its `hello` has arrived. */
  let openedAt = 0
  let helloArrived = false
  /** Counts the device lists the server sent; a re-read that started before a newer list is dropped. */
  let devicesRound = 0

  const emit = <E extends keyof ServerEvents>(event: E, data: ServerEvents[E]) => {
    const list = listeners[event] as Array<Listener<E>> | undefined
    if (list) for (const listener of list.slice()) listener(data)
  }

  // Tell the server a `play` arrived: until then it keeps the command and may try to start the
  // television app. Only a `play` waits for this.
  const ack = (command: Command) => {
    const id = state.get().device?.id
    if (id && command.type === 'play') api.ackCommand(id, command.id).catch(() => {})
  }

  const emitCommand = (command: Command | null | undefined) => {
    if (!command || !command.id) return
    // The waiting command is handed over in `hello`, which arrives again after every reconnect, and
    // again until the server has the confirmation: confirm it once more, act on it once.
    if (seenCommands.indexOf(command.id) >= 0) {
      ack(command)
      return
    }
    seenCommands.push(command.id)
    if (seenCommands.length > 50) seenCommands.shift()
    ack(command)
    emit('command', command)
  }

  const setDevices = (devices: Device[]) => {
    devicesRound++
    const id = state.get().device?.id
    const self = id ? devices.filter((d) => d.id === id)[0] : undefined
    state.patch(self ? { devices, device: self } : { devices })
  }

  // --- reports ---------------------------------------------------------------------------------
  // One at a time and in order: a screen that stops sends two reports back to back (a film's last
  // position, then idle), and whichever lands last is what every other screen shows.
  const reports: PlaybackState[] = []
  let reporting = false
  /** The newest report, when it could not be sent. Any newer report replaces it. */
  let unsent: PlaybackState | null = null
  let resendTimer: ReturnType<typeof setTimeout> | null = null
  let resendDelay = 3000

  const clearResend = () => {
    if (resendTimer) clearTimeout(resendTimer)
    resendTimer = null
  }

  const resend = () => {
    clearResend()
    if (!unsent) return
    reports.push(unsent)
    unsent = null
    sendReports()
  }

  const keepUnsent = (playback: PlaybackState) => {
    unsent = playback
    clearResend()
    resendTimer = setTimeout(resend, resendDelay)
    resendDelay = Math.min(30000, resendDelay * 2)
  }

  const sendReports = () => {
    if (reporting || !reports.length) return
    const id = state.get().device?.id
    if (!id) {
      // Before the first registration: the newest goes out once the server knows this screen.
      unsent = reports[reports.length - 1]
      reports.length = 0
      return
    }
    const next = reports.shift() as PlaybackState
    reporting = true
    const done = (sent: boolean) => {
      reporting = false
      if (sent) resendDelay = 3000
      else if (!reports.length) keepUnsent(next)
      sendReports()
    }
    // A report that hangs must not hold a stop behind it for the usual 15 s. Giving up is not a cancel
    // (see http.ts): a late arrival is outdated by the next report, or by the server's age limit.
    api.reportState(id, next, { timeout: REPORT_TIMEOUT_MS }).then(() => done(true), () => done(false))
  }

  const closeSource = () => {
    if (source) {
      source.onopen = null
      source.onerror = null
      source.close()
      source = null
    }
  }

  const scheduleRetry = () => {
    if (!started || retryTimer) return
    retryTimer = setTimeout(() => {
      retryTimer = null
      connect()
    }, retryDelay)
    retryDelay = Math.min(15000, retryDelay * 2)
  }

  const fail = () => {
    closeSource()
    state.patch({ online: false })
    scheduleRetry()
  }

  const open = (id: string) => {
    closeSource()
    const es = new EventSource(serverUrl(`/api/events?device=${encodeURIComponent(id)}`))
    source = es
    openedAt = Date.now()
    helloArrived = false
    es.onopen = () => {
      retryDelay = 1000
      state.patch({ online: true })
    }
    // The browser's own reconnect gives up for good after an answer that is not a stream (the
    // server answers 404 once it no longer knows the device), so every error goes through
    // registration again instead.
    es.onerror = () => {
      if (source === es) fail()
    }
    for (const name of EVENT_NAMES) {
      es.addEventListener(name, (event) => {
        let data: unknown
        try {
          data = JSON.parse((event as MessageEvent).data)
        } catch {
          return
        }
        if (name === 'hello') {
          const hello = data as ServerEvents['hello']
          if (source === es) helloArrived = true
          devicesRound++
          setTokenKey(hello.key)
          state.patch({ online: true, device: hello.device, devices: hello.devices })
          // The shells report what they play now in their hello listener; a report still unsent
          // after that goes out here.
          emit('hello', hello)
          resend()
          emitCommand(hello.pending)
        } else if (name === 'command') {
          emitCommand(data as Command)
        } else {
          if (name === 'devices') setDevices(data as Device[])
          emit(name, data as never)
        }
      })
    }
  }

  const connect = () => {
    if (!started || connecting) return
    connecting = true
    const saved = savedDeviceId(kind)
    const own = name ?? ownDeviceName(kind)
    api
      .registerDevice({ id: saved ?? undefined, kind, name: saved ? name : own })
      // An iPad known from before it named itself is still the server's "Bilgisayar": named once.
      .then((result) =>
        saved && !name && own && result.device.name === DEFAULT_DESKTOP_NAME
          ? api.registerDevice({ id: result.device.id, kind, name: own })
          : result,
      )
      .then((result) => {
        connecting = false
        if (!started) return
        saveDeviceId(kind, result.device.id)
        setTokenKey(result.key)
        devicesRound++
        state.patch({ device: result.device, devices: result.devices })
        open(result.device.id)
      })
      .catch(() => {
        connecting = false
        fail()
      })
  }

  /** A stream is being opened right now: its `hello`, which brings what waits, is still to come. */
  const opening = () => connecting || (!!source && !helloArrived && Date.now() - openedAt < 10000)

  /** Reconnects now if the stream is not open and none is being opened. */
  const reconnect = () => {
    if (!started) return
    if (source && source.readyState === 1) return
    if (opening()) return
    if (retryTimer) {
      clearTimeout(retryTimer)
      retryTimer = null
    }
    retryDelay = 1000
    closeSource()
    connect()
  }

  const onOnline = () => {
    resend()
    reconnect()
  }

  const onVisibility = () => {
    if (document.hidden) {
      hiddenAt = Date.now()
      return
    }
    // A stream that sat behind a sleeping television may be dead without having said so, even one
    // opened while the page was hidden. Left alone: a stream still waiting for its `hello` (webOS
    // relaunched the app for a voice command, and that `hello` brings the command), and one opened in
    // the last 5 s, which has just proved alive.
    const now = Date.now()
    if (hiddenAt && now - hiddenAt > 5000 && now - openedAt > 5000 && !opening()) closeSource()
    reconnect()
  }

  return {
    kind,
    state,
    start() {
      if (started) return
      started = true
      document.addEventListener('visibilitychange', onVisibility)
      window.addEventListener('online', onOnline)
      // webOS tells a running app that it was launched again (the voice assistant does this by name).
      document.addEventListener('webOSRelaunch', reconnect)
      connect()
    },
    stop() {
      started = false
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('online', onOnline)
      document.removeEventListener('webOSRelaunch', reconnect)
      if (retryTimer) clearTimeout(retryTimer)
      retryTimer = null
      closeSource()
      state.patch({ online: false })
    },
    deviceId: () => state.get().device?.id ?? null,
    on(event, listener) {
      const list = (listeners[event] ?? (listeners[event] = [])) as Array<typeof listener>
      list.push(listener)
      return () => {
        const at = list.indexOf(listener)
        if (at >= 0) list.splice(at, 1)
      }
    },
    refresh() {
      reconnect()
      const round = devicesRound
      return api.devices().then(
        (devices) => {
          if (round === devicesRound) setDevices(devices)
        },
        () => {},
      )
    },
    renew() {
      if (!started || opening()) return
      if (retryTimer) {
        clearTimeout(retryTimer)
        retryTimer = null
      }
      retryDelay = 1000
      closeSource()
      connect()
    },
    play(request) {
      const from = state.get().device?.id
      return api.play(Object.assign({}, request, from && !request.from ? { from } : {}))
    },
    control(action, options) {
      const from = state.get().device?.id
      return api.control({ action, device: options?.device, value: options?.value, take: options?.take, from: from ?? undefined })
    },
    report(playback) {
      unsent = null
      clearResend()
      reports.push(playback)
      // A request that hangs holds the rest back (up to REPORT_TIMEOUT_MS); past a few, the oldest are left out.
      if (reports.length > 8) reports.shift()
      sendReports()
    },
  }
}

/** The screen whose report counts when more than one plays: the television, then the one that connected last. */
function comesFirst(a: Device, b: Device): boolean {
  if ((a.kind === 'tv') !== (b.kind === 'tv')) return a.kind === 'tv'
  if (a.seenAt !== b.seenAt) return a.seenAt > b.seenAt
  return a.id < b.id
}

/**
 * What is on air in the house: the report of a connected screen that is playing or about to. The
 * provider allows one stream, so there is at most one answer that matters. When two screens play
 * (the same channel shares the connection) the choice is fixed, the television first, not whichever
 * reported last: they report in turn every 10 s, and the plate and its keys must not flip between them.
 */
export function onAirOf(devices: Device[], selfId: string | null): OnAir | null {
  let best: Device | null = null
  for (const device of devices) {
    const playback = device.state
    // A screen that went away keeps its last report on the server: only connected screens count.
    if (!device.online || !playback || !playback.item) continue
    if (playback.status === 'idle' || playback.status === 'error') continue
    if (!best || comesFirst(device, best)) best = device
  }
  if (!best || !best.state || !best.state.item) return null
  return { item: best.state.item, device: best, here: best.id === selfId, status: best.state.status }
}
