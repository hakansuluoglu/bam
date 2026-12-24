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
  /** Stop only: the sender plays this screen's item itself now ("Telefona al"), so the screen may say where it went. */
  take?: true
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

/**
 * Where a command goes. `device` is the screen it is written to when that screen is connected. `kind` is
 * set when the caller named a kind ("tv") rather than one screen: the command is then for whichever
 * screen of that kind starts first, which need not be `device` (a second "tv" record, such as the /tv
 * page opened on a laptop, must not capture what was meant for the television).
 */
export interface Target {
  device: Device | null
  kind: DeviceKind | null
}

const KINDS: readonly DeviceKind[] = ['tv', 'phone', 'desktop']
/** The name a screen gets when nobody named it. */
const USUAL_NAME: Record<DeviceKind, string> = { tv: 'Televizyon', phone: 'Telefon', desktop: 'Bilgisayar' }
const USUAL_NAMES: ReadonlySet<string> = new Set(Object.values(USUAL_NAME))
/** The name an iPad (a desktop to the server) gives itself (web/src/shared/device.ts ownDeviceName): nobody typed it. */
const OWN_DESKTOP_NAME = 'iPad'

/** Whether a record carries no name the household gave it: a usual name, or the one an iPad gives itself. */
function unnamed(record: { name: string; kind: string }): boolean {
  return USUAL_NAMES.has(record.name) || (record.kind === 'desktop' && record.name === OWN_DESKTOP_NAME)
}

// Long enough for a television to be switched on and the app to start; short enough that an old
// request does not change the channel on someone who opens the app much later.
const PENDING_TTL_MS = 3 * 60_000
/** Screens report every 10 s while anything is on: a claim to be on air not repeated for this long is gone. */
const STATE_MAX_AGE_MS = 25_000
const ACTIVE: ReadonlySet<PlaybackState['status']> = new Set(['loading', 'playing', 'buffering', 'paused'])
/** A screen nobody has seen for this long (a phone that was replaced, an old browser) is forgotten. */
const FORGET_AFTER_MS = 14 * 86400_000

export class Hub {
  private readonly state: State
  private streams = new Map<string, Set<ServerResponse>>()
  private playback = new Map<string, PlaybackState>()
  /**
   * Play commands no screen has started yet, under `device:<id>` for one screen or `kind:<kind>` for
   * whichever screen of that kind starts first. Once one is handed over in a hello it belongs to that
   * screen: it comes again in that screen's next hellos until it is confirmed, and never to another.
   */
  private waiting = new Map<string, Command>()
  /** The screen each waiting command was handed over to in a hello: command id -> device id. */
  private handedTo = new Map<string, string>()
  /** Play commands written to a screen (event stream or hello) that no screen has confirmed yet. */
  private unconfirmed = new Map<string, { command: Command; devices: Set<string>; waiters: Array<(ok: boolean) => void> }>()
  private heartbeat: NodeJS.Timeout
  private sweeper: NodeJS.Timeout
  private readonly stateMaxAgeMs: number
  /** Handed to every screen in `hello`: what its play tokens must start with (see State.tokenKey). */
  key = ''
  /** Records never forgotten however long unseen (the server sets it: the television the app is installed on). */
  keep: (devices: Device[]) => string[] = () => []

  constructor(state: State, options: { stateMaxAgeMs?: number } = {}) {
    this.state = state
    this.stateMaxAgeMs = options.stateMaxAgeMs ?? STATE_MAX_AGE_MS
    this.heartbeat = setInterval(() => {
      for (const set of this.streams.values()) for (const res of set) if (!res.destroyed) res.write(': ping\n\n')
    }, 15_000)
    this.heartbeat.unref?.()
    // A screen whose report of stopping was lost, or that went quiet with its connection open (a television
    // switched off at the wall), would otherwise look as if it played for ever.
    this.sweeper = setInterval(() => {
      let gone = false
      for (const [id, playback] of this.playback) {
        if (!this.current(playback)) {
          this.playback.delete(id)
          gone = true
        }
      }
      if (gone) this.publishDevices()
    }, Math.max(50, Math.min(5_000, Math.round(this.stateMaxAgeMs / 5))))
    this.sweeper.unref?.()
  }

  close(): void {
    clearInterval(this.heartbeat)
    clearInterval(this.sweeper)
    for (const set of this.streams.values()) for (const res of set) res.end()
    this.streams.clear()
  }

  /** Whether a report still says something: a claim to be on air counts only while the screen repeats it. */
  private current(playback: PlaybackState): boolean {
    return !ACTIVE.has(playback.status) || Date.now() - playback.at <= this.stateMaxAgeMs
  }

  /** The body of a registration as a screen sent it: anything that is not text is ignored. */
  register(input: { id?: unknown; name?: unknown; kind?: unknown }): Device {
    const asked = typeof input.kind === 'string' ? input.kind.toLowerCase() : ''
    const kind: DeviceKind = asked === 'tv' || asked === 'phone' ? asked : 'desktop'
    const id = typeof input.id === 'string' && /^[A-Za-z0-9_-]{4,64}$/.test(input.id) ? input.id : `${kind}-${randomUUID().slice(0, 8)}`
    const known = this.state.data.devices[id]
    const name = (typeof input.name === 'string' && input.name.trim() ? input.name.trim() : known?.name || USUAL_NAME[kind]).slice(0, 40)
    this.state.data.devices[id] = { name, kind, seenAt: Date.now() }
    const forgot = this.forgetUnseen(id)
    this.state.save()
    // Every connect registers again: only a new name (or records forgotten) is news for the other screens.
    if (forgot || (known && known.name !== name)) this.publishDevices()
    return this.device(id)!
  }

  /**
   * Drops the records of screens unseen for two weeks that still have a usual name (or the name an iPad
   * gives itself), except connected ones and those `keep` names. A name the household typed is kept:
   * screens send none of their own when they register, but for an iPad's "iPad".
   * `keep` chooses among the records other than the one registering now, which was just seen.
   */
  private forgetUnseen(registering: string): boolean {
    const now = Date.now()
    const kept = new Set(this.keep(this.devices().filter((d) => d.id !== registering)))
    let forgot = false
    for (const [id, d] of Object.entries(this.state.data.devices)) {
      if (now - d.seenAt <= FORGET_AFTER_MS || !unnamed(d) || this.streams.has(id) || kept.has(id)) continue
      delete this.state.data.devices[id]
      this.playback.delete(id)
      forgot = true
    }
    return forgot
  }

  device(id: string): Device | undefined {
    // Only the household's own records: "constructor" or "__proto__" are not devices.
    if (!Object.hasOwn(this.state.data.devices, id)) return undefined
    const known = this.state.data.devices[id]
    if (!known) return undefined
    const playback = this.playback.get(id)
    return {
      id,
      name: known.name,
      kind: known.kind as DeviceKind,
      online: (this.streams.get(id)?.size ?? 0) > 0,
      seenAt: known.seenAt,
      state: playback && this.current(playback) ? playback : null,
    }
  }

  devices(): Device[] {
    return Object.keys(this.state.data.devices)
      .map((id) => this.device(id)!)
      .sort((a, b) => Number(b.online) - Number(a.online) || b.seenAt - a.seenAt)
  }

  /**
   * What a caller's `device` names: a device id, a kind ("tv", "TV": the household's television, the
   * connected one or else the one seen last) or a device name. Nothing given means "tv". Undefined when
   * it names nothing known, so that the caller can say so before anything is sent.
   */
  target(name: string | undefined): Target | undefined {
    const wanted = (name ?? '').trim() || 'tv'
    const all = this.devices()
    const byId = all.find((d) => d.id === wanted)
    if (byId) return { device: byId, kind: null }
    const kind = KINDS.find((k) => k === wanted.toLowerCase())
    if (kind) return { device: all.find((d) => d.kind === kind) ?? null, kind }
    const folded = wanted.toLocaleLowerCase('tr')
    const byName = all.find((d) => String(d.name).toLocaleLowerCase('tr') === folded)
    return byName ? { device: byName, kind: null } : undefined
  }

  /** Opens the event stream of a device and hands over anything that was waiting for it. */
  connect(id: string, res: ServerResponse): void {
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-store',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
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
        // Seen until now: a screen that stayed connected for weeks must not count as unseen that long.
        const record = this.state.data.devices[id]
        if (record) {
          record.seenAt = Date.now()
          this.state.save()
        }
        this.publishDevices()
      }
    })
    this.write(res, 'hello', { device: this.device(id), devices: this.devices(), pending: this.takePending(id), key: this.key || undefined })
    this.publishDevices()
  }

  /**
   * The play command a screen that just connected should start: the newest one still fresh among those
   * kept for this screen and for its kind. The older ones are forgotten, so they cannot come back at the
   * next reconnect. The one handed over is this screen's from now on: no other screen gets it, and this
   * one gets it again in its next hellos until it confirms it (a hello the app threw away unread must
   * not lose it). (The screen it was first written to may start it too, when that one is alive but had
   * not confirmed it yet; keeping it from the next screen instead would leave a television that was
   * really off without it.)
   */
  private takePending(id: string): Command | null {
    const kind = this.state.data.devices[id]?.kind
    const now = Date.now()
    const found: Array<[string, Command]> = []
    for (const key of [`device:${id}`, `kind:${kind}`]) {
      const c = this.waiting.get(key)
      if (!c) continue
      if (now - c.at >= PENDING_TTL_MS) this.drop(key)
      // Handed over to another screen already: it stays that one's.
      else if ((this.handedTo.get(c.id) ?? id) === id) found.push([key, c])
    }
    let command: Command | null = null
    for (const [, c] of found) if (!command || c.at > command.at) command = c
    for (const [key, c] of found) if (c !== command) this.drop(key)
    if (command) {
      this.handedTo.set(command.id, id)
      // A caller may still be waiting for it to be confirmed: this screen's confirmation now counts too.
      this.unconfirmed.get(command.id)?.devices.add(id)
    }
    return command
  }

  /** Drops the play command waiting under `key`. */
  private drop(key: string): void {
    const c = this.waiting.get(key)
    if (!c) return
    this.waiting.delete(key)
    this.handedTo.delete(c.id)
  }

  /** Drops a waiting play command wherever it is kept. */
  private forget(commandId: string): void {
    for (const [key, c] of this.waiting) if (c.id === commandId) this.drop(key)
  }

  /** "Stop": drops every play command that `target` would start when it connects. */
  private cancel(target: Target): void {
    const kind = target.kind ?? target.device?.kind
    if (kind) this.drop(`kind:${kind}`)
    if (target.device) this.drop(`device:${target.device.id}`)
    // "Stop the TV" is meant for every television, whichever record it was sent to.
    if (target.kind) for (const d of this.devices()) if (d.kind === target.kind) this.drop(`device:${d.id}`)
    // And a play already handed over to that screen must not come back in its next hello.
    if (target.device) this.dropHandedTo(target.device.id)
  }

  /** Drops the waiting commands already handed over to the screen `deviceId`. */
  private dropHandedTo(deviceId: string): void {
    for (const [key, c] of this.waiting) if (this.handedTo.get(c.id) === deviceId) this.drop(key)
  }

  /**
   * Sends a command. A play command that no screen has confirmed waits for the screen (or, for a kind,
   * for any screen of that kind) to connect; "stop" drops such a waiting command.
   */
  send(target: Target, command: Omit<Command, 'id' | 'at'>): { command: Command; delivered: boolean; device: Device | null } {
    const full: Command = { ...command, id: randomUUID().slice(0, 12), at: Date.now() }
    const device = target.device
    if (full.type === 'play') {
      // The newest request wins: a play for a kind replaces what waited for that kind and for the screen
      // it goes to now (also one already handed over to it). What was asked of another screen by name
      // (the bedroom's television) stays.
      if (device) this.dropHandedTo(device.id)
      if (target.kind) {
        if (device) this.drop(`device:${device.id}`)
        this.drop(`kind:${target.kind}`)
        this.waiting.set(`kind:${target.kind}`, full)
      } else if (device) {
        this.drop(`device:${device.id}`)
        this.waiting.set(`device:${device.id}`, full)
      }
    } else if (full.type === 'stop') {
      this.cancel(target)
    }
    const set = device ? this.streams.get(device.id) : undefined
    if (!device || !set || set.size === 0) return { command: full, delivered: false, device }
    for (const res of set) this.write(res, 'command', full)
    if (full.type === 'play') {
      // Kept until a screen confirms it; the screen ignores a command id it has already seen.
      this.unconfirmed.set(full.id, { command: full, devices: new Set([device.id]), waiters: [] })
      if (this.unconfirmed.size > 50) this.unconfirmed.delete(this.unconfirmed.keys().next().value as string)
    }
    return { command: full, delivered: true, device }
  }

  report(id: string, playback: Omit<PlaybackState, 'at'>): void {
    this.playback.set(id, { ...playback, at: Date.now() })
    // A screen that reports the very thing a command asked for has the command. Any other report proves
    // nothing: it may have left the screen before the command reached it (the regular report every few
    // seconds), and counting it would drop a command the screen never saw.
    const item = playback.item
    if (item && playback.status !== 'idle') {
      const same = (asked: PlayItem | undefined) => !!asked && asked.kind === item.kind && String(asked.id) === String(item.id)
      for (const [commandId, u] of this.unconfirmed) if (u.devices.has(id) && same(u.command.item)) this.confirm(id, commandId)
      for (const c of [...this.waiting.values()]) if (this.handedTo.get(c.id) === id && same(c.item)) this.confirm(id, c.id)
    }
    this.publishDevices()
  }

  /** The screen says it received a command. */
  confirm(deviceId: string, commandId: string): void {
    const u = this.unconfirmed.get(commandId)
    // Handed over in a hello while nothing waited for an answer (the screen was not connected when it was sent).
    if (this.handedTo.get(commandId) === deviceId) this.forget(commandId)
    if (!u || !u.devices.has(deviceId)) return
    this.unconfirmed.delete(commandId)
    this.forget(commandId)
    for (const w of u.waiters) w(true)
  }

  /**
   * Whether the screen confirmed a play command within `ms`. An open event stream proves little: a
   * television that was switched off at the wall keeps its connection "open" for many minutes. A
   * command that is not confirmed stays waiting for the screen, as if it had not been connected.
   */
  confirmed(commandId: string, ms: number): Promise<boolean> {
    const u = this.unconfirmed.get(commandId)
    if (!u) return Promise.resolve(true)
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        u.waiters = u.waiters.filter((w) => w !== done)
        resolve(false)
      }, ms)
      const done = (ok: boolean) => {
        clearTimeout(timer)
        resolve(ok)
      }
      u.waiters.push(done)
    })
  }

  /** Tells every connected screen something changed (the catalog, favourites, ...). */
  broadcast(event: string, data: unknown): void {
    for (const set of this.streams.values()) for (const res of set) this.write(res, event, data)
  }

  private publishDevices(): void {
    this.broadcast('devices', this.devices())
  }

  private write(res: ServerResponse, event: string, data: unknown): void {
    if (res.destroyed || res.writableEnded) return
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
    // A screen that stopped reading long ago (switched off without closing) is cut loose.
    if (res.writableLength > 1024 * 1024) res.destroy()
  }
}
