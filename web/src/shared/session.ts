// This screen's standing connection to the server: it registers the device, keeps the event stream
// open for as long as the page lives, and tells listeners what arrives.
import { api } from './api'
import { saveDeviceId, savedDeviceId } from './device'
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
  /** Reconnects now if the stream is not open (the app came back to the front, the network returned). */
  refresh(): void
  /** POST /api/play with this screen as the one who asks. `device` defaults to the television. */
  play(request: PlayRequest): Promise<PlayResponse>
  /** POST /api/control with this screen as the one who asks. */
  control(action: ControlAction, options?: { device?: string; value?: number }): Promise<ControlResponse>
  /** Tells the server what this screen is doing. Never throws: a lost report is replaced by the next one. */
  report(state: PlaybackState): void
}

const EVENT_NAMES: Array<keyof ServerEvents> = ['hello', 'command', 'devices', 'favorites', 'catalog', 'taken']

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

  const emit = <E extends keyof ServerEvents>(event: E, data: ServerEvents[E]) => {
    const list = listeners[event] as Array<Listener<E>> | undefined
    if (list) for (const listener of list.slice()) listener(data)
  }

  const emitCommand = (command: Command | null | undefined) => {
    if (!command || !command.id) return
    // The waiting command is handed over in `hello`, which arrives again after every reconnect.
    if (seenCommands.indexOf(command.id) >= 0) return
    seenCommands.push(command.id)
    if (seenCommands.length > 50) seenCommands.shift()
    // Tell the server it arrived: until then it keeps the command for the next screen and may try to
    // start the television app. Only a `play` waits for this.
    const id = state.get().device?.id
    if (id && command.type === 'play') api.ackCommand(id, command.id).catch(() => {})
    emit('command', command)
  }

  const setDevices = (devices: Device[]) => {
    const id = state.get().device?.id
    const self = id ? devices.filter((d) => d.id === id)[0] : undefined
    state.patch(self ? { devices, device: self } : { devices })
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
          setTokenKey(hello.key)
          state.patch({ online: true, device: hello.device, devices: hello.devices })
          emit('hello', hello)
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
    api
      .registerDevice({ id: savedDeviceId(kind) ?? undefined, kind, name })
      .then((result) => {
        connecting = false
        if (!started) return
        saveDeviceId(kind, result.device.id)
        setTokenKey(result.key)
        state.patch({ device: result.device, devices: result.devices })
        open(result.device.id)
      })
      .catch(() => {
        connecting = false
        fail()
      })
  }

  const refresh = () => {
    if (!started) return
    if (source && source.readyState === 1) return
    if (retryTimer) {
      clearTimeout(retryTimer)
      retryTimer = null
    }
    retryDelay = 1000
    closeSource()
    connect()
  }

  const onVisibility = () => {
    if (document.hidden) {
      hiddenAt = Date.now()
      return
    }
    // A stream that sat behind a sleeping television may be dead without having said so.
    if (hiddenAt && Date.now() - hiddenAt > 5000) closeSource()
    refresh()
  }

  return {
    kind,
    state,
    start() {
      if (started) return
      started = true
      document.addEventListener('visibilitychange', onVisibility)
      window.addEventListener('online', refresh)
      // webOS tells a running app that it was launched again (the voice assistant does this by name).
      document.addEventListener('webOSRelaunch', refresh)
      connect()
    },
    stop() {
      started = false
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('online', refresh)
      document.removeEventListener('webOSRelaunch', refresh)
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
    refresh,
    play(request) {
      const from = state.get().device?.id
      return api.play(Object.assign({}, request, from && !request.from ? { from } : {}))
    },
    control(action, options) {
      const from = state.get().device?.id
      return api.control({ action, device: options?.device, value: options?.value, from: from ?? undefined })
    },
    report(playback) {
      const id = state.get().device?.id
      if (!id) return
      api.reportState(id, playback).catch(() => {})
    },
  }
}

/**
 * What is on air in the house: the newest report of a connected screen that is playing or about to.
 * The provider allows one stream, so there is at most one answer that matters.
 */
export function onAirOf(devices: Device[], selfId: string | null): OnAir | null {
  let best: OnAir | null = null
  let bestAt = -1
  for (const device of devices) {
    const playback = device.state
    // A screen that went away keeps its last report on the server: only connected screens count.
    if (!device.online || !playback || !playback.item) continue
    if (playback.status === 'idle' || playback.status === 'error') continue
    if (playback.at > bestAt) {
      bestAt = playback.at
      best = { item: playback.item, device, here: device.id === selfId, status: playback.status }
    }
  }
  return best
}
