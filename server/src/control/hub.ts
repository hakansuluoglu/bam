// The control plane: which screens exist, what each is doing, and a way to tell a
// screen what to do. A screen keeps one long-lived event stream open to this hub;
// a command for a screen that is not connected waits for it (the TV app may be
// started by the voice assistant a few seconds after the command arrived).
import { randomUUID } from 'node:crypto'
import type { ServerResponse } from 'node:http'
import type { State } from '../state.ts'

export type DeviceKind = 'tv' | 'phone' | 'desktop'

export interface PlayItem {
  kind: 'live' | 'movie' | 'episode'
  /** Channel id for live; numeric id (as text) for films and episodes. */
  id: string
  /** For live: the provider entry (version) to play. */
  variantId?: number
  name: string
  /** Version label for live ("RAW"), or "S02 B05" for an episode. */
  label?: string
  logo?: string
  /** Where the screen fetches the stream from this server (path only). */
  src: string
  /** Same content as HLS, for screens that cannot play the direct form. */
  hls?: string
  /** Start position in seconds, for films and episodes. */
  position?: number
  seriesId?: number
}

export interface Command {
  id: string
  type: 'play' | 'stop' | 'pause' | 'resume' | 'toggle' | 'seek' | 'next' | 'prev' | 'reload'
  item?: PlayItem
  /** Seconds, for seek. */
  value?: number
  at: number
  /** Who asked: a device id, or "api" for the voice assistant. */
  from: string
}

export interface PlaybackState {
  status: 'idle' | 'loading' | 'playing' | 'buffering' | 'paused' | 'error'
  item: PlayItem | null
  position?: number
  duration?: number
  /** What the screen measured about the stream: resolution and the like. */
  info?: Record<string, string | number>
  error?: string
  at: number
}

export interface Device {
  id: string
  name: string
  kind: DeviceKind
  online: boolean
  seenAt: number
  state: PlaybackState | null
}

// Long enough for a television to be switched on and the app to start; short enough that an old
// request does not change the channel on someone who opens the app much later.
const PENDING_TTL_MS = 3 * 60_000

export class Hub {
  private readonly state: State
  private streams = new Map<string, Set<ServerResponse>>()
  private playback = new Map<string, PlaybackState>()
  private pending = new Map<string, Command>()
  /** A command for "the TV" before any TV has ever connected. */
  private pendingForKind = new Map<DeviceKind, Command>()
  private heartbeat: NodeJS.Timeout

  constructor(state: State) {
    this.state = state
    this.heartbeat = setInterval(() => {
      for (const set of this.streams.values()) for (const res of set) res.write(': ping\n\n')
    }, 15_000)
    this.heartbeat.unref?.()
  }

  close(): void {
    clearInterval(this.heartbeat)
    for (const set of this.streams.values()) for (const res of set) res.end()
    this.streams.clear()
  }

  register(input: { id?: string; name?: string; kind?: string }): Device {
    const kind: DeviceKind = input.kind === 'tv' || input.kind === 'phone' ? input.kind : 'desktop'
    const id = input.id && /^[A-Za-z0-9_-]{4,64}$/.test(input.id) ? input.id : `${kind}-${randomUUID().slice(0, 8)}`
    const known = this.state.data.devices[id]
    const fallback = kind === 'tv' ? 'Televizyon' : kind === 'phone' ? 'Telefon' : 'Bilgisayar'
    this.state.data.devices[id] = { name: (input.name || known?.name || fallback).slice(0, 40), kind, seenAt: Date.now() }
    this.state.save()
    return this.device(id)!
  }

  device(id: string): Device | undefined {
    const known = this.state.data.devices[id]
    if (!known) return undefined
    return {
      id,
      name: known.name,
      kind: known.kind as DeviceKind,
      online: (this.streams.get(id)?.size ?? 0) > 0,
      seenAt: known.seenAt,
      state: this.playback.get(id) ?? null,
    }
  }

  devices(): Device[] {
    return Object.keys(this.state.data.devices)
      .map((id) => this.device(id)!)
      .sort((a, b) => Number(b.online) - Number(a.online) || b.seenAt - a.seenAt)
  }

  /** "tv" means the household's television: the connected one, else the one seen last. */
  target(name: string | undefined): Device | undefined {
    const wanted = (name || 'tv').trim()
    const all = this.devices()
    return (
      all.find((d) => d.id === wanted) ??
      all.find((d) => d.kind === wanted) ??
      all.find((d) => d.name.toLocaleLowerCase('tr') === wanted.toLocaleLowerCase('tr'))
    )
  }

  /** Opens the event stream of a device and hands over anything that was waiting for it. */
  connect(id: string, res: ServerResponse): void {
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-store',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
      'access-control-allow-origin': '*',
    })
    res.write('retry: 2000\n\n')
    let set = this.streams.get(id)
    if (!set) this.streams.set(id, (set = new Set()))
    set.add(res)
    const known = this.state.data.devices[id]
    if (known) {
      known.seenAt = Date.now()
      this.state.save()
    }
    res.on('close', () => {
      set!.delete(res)
      if (set!.size === 0) {
        this.streams.delete(id)
        this.publishDevices()
      }
    })
    this.write(res, 'hello', { device: this.device(id), devices: this.devices(), pending: this.takePending(id) })
    this.publishDevices()
  }

  private takePending(id: string): Command | null {
    const now = Date.now()
    let command = this.pending.get(id) ?? null
    this.pending.delete(id)
    const kind = this.state.data.devices[id]?.kind as DeviceKind | undefined
    if (!command && kind) {
      command = this.pendingForKind.get(kind) ?? null
      this.pendingForKind.delete(kind)
    }
    return command && now - command.at < PENDING_TTL_MS ? command : null
  }

  /**
   * Sends a command to a device. If it is not connected the command waits for it.
   * `target` may also be a kind ("tv") when no such device has registered yet.
   */
  send(target: string, command: Omit<Command, 'id' | 'at'>): { command: Command; delivered: boolean; device: Device | null } {
    const full: Command = { ...command, id: randomUUID().slice(0, 12), at: Date.now() }
    const device = this.target(target) ?? null
    if (!device) {
      if (target === 'tv' || target === 'phone' || target === 'desktop') this.pendingForKind.set(target, full)
      return { command: full, delivered: false, device: null }
    }
    const set = this.streams.get(device.id)
    if (set && set.size > 0) {
      for (const res of set) this.write(res, 'command', full)
      return { command: full, delivered: true, device }
    }
    // Only a command that starts something is worth keeping for later.
    if (full.type === 'play') this.pending.set(device.id, full)
    return { command: full, delivered: false, device }
  }

  report(id: string, playback: Omit<PlaybackState, 'at'>): void {
    this.playback.set(id, { ...playback, at: Date.now() })
    this.publishDevices()
  }

  /** Tells every connected screen something changed (the catalog, favourites, ...). */
  broadcast(event: string, data: unknown): void {
    for (const set of this.streams.values()) for (const res of set) this.write(res, event, data)
  }

  private publishDevices(): void {
    this.broadcast('devices', this.devices())
  }

  private write(res: ServerResponse, event: string, data: unknown): void {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
  }
}
