// Everything the household has told Bam, kept in one small JSON file: the playlist
// link, favourites, what was watched, per-channel choices. Written atomically.
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { Measured } from './relay/probe.ts'

export interface Recent {
  kind: 'live' | 'movie' | 'episode'
  /** Channel id for live, numeric id otherwise. */
  id: string
  name: string
  at: number
  /** For films and episodes: where it stopped, in seconds, and its length. */
  position?: number
  duration?: number
  seriesId?: number
  /** Where the screen played it from (`/vod/episode/<id>.<ext>`), so another screen can continue it. */
  src?: string
}

export interface StateData {
  /** The playlist link the owner entered, tidied. Contains the account password. */
  source: string
  /**
   * What `source` turned out to be when it was checked: "m3u" for a plain playlist whose address merely
   * looks like an Xtream stream link (/tr/kanallar/1.m3u). Empty: read it from the link's shape.
   */
  sourceKind: '' | 'xtream' | 'm3u'
  favorites: { live: string[]; movie: number[]; series: number[] }
  recents: Recent[]
  /** The version last chosen for a channel: channel id -> entry id. */
  preferred: Record<string, number>
  showHidden: boolean
  /** What each version of a channel turned out to be when it was last played: entry id -> numbers. */
  measured: Record<string, Measured>
  devices: Record<string, { name: string; kind: string; seenAt: number }>
  /**
   * Given to this server's own screens and put in front of their play tokens. A stream request whose
   * token lacks it is a program or a page from elsewhere: it may watch, but never push a screen out.
   */
  tokenKey: string
  settings: {
    /** How far behind the newest data a viewer starts, in seconds. */
    cushionSeconds: number
    /** Preferred version when none was asked for. */
    variantOrder: string[] | null
  }
}

const EMPTY: StateData = {
  source: '',
  sourceKind: '',
  favorites: { live: [], movie: [], series: [] },
  recents: [],
  preferred: {},
  showHidden: false,
  measured: {},
  devices: {},
  tokenKey: '',
  settings: { cushionSeconds: 10, variantOrder: null },
}

export class State {
  data: StateData
  private readonly file: string
  private timer: NodeJS.Timeout | null = null
  private readonly log: (message: string) => void
  private failing = false

  constructor(file: string, log: (message: string) => void = () => {}) {
    this.file = file
    this.log = log
    let loaded: Partial<StateData> = {}
    try {
      const value = JSON.parse(readFileSync(file, 'utf8'))
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('not an object')
      loaded = value
    } catch {
      // First run, or a damaged file. A damaged one is kept aside: it may still hold the playlist link.
      if (existsSync(file)) {
        try {
          renameSync(file, `${file}.broken-${Date.now()}`)
          log('the saved settings could not be read; the file was kept aside and Bam starts clean')
        } catch {
          // cannot even rename: the next save will say so
        }
      }
    }
    const object = <T extends object>(value: unknown, fallback: T): T => (value && typeof value === 'object' && !Array.isArray(value) ? (value as T) : fallback)
    const list = <T>(value: unknown): T[] => (Array.isArray(value) ? (value as T[]) : [])
    const favorites = object<Partial<StateData['favorites']>>(loaded.favorites, {})
    // Keyed by ids screens choose, so without a prototype: an id such as "__proto__" is just an id.
    const devices: StateData['devices'] = Object.create(null)
    for (const [id, d] of Object.entries(object<Record<string, any>>(loaded.devices, {}))) {
      // A record a faulty screen managed to save must not break every later command.
      if (d && typeof d === 'object') devices[id] = { name: String(d.name ?? ''), kind: String(d.kind ?? ''), seenAt: Number(d.seenAt) || 0 }
    }
    this.data = {
      ...structuredClone(EMPTY),
      source: typeof loaded.source === 'string' ? loaded.source : '',
      sourceKind: loaded.sourceKind === 'xtream' || loaded.sourceKind === 'm3u' ? loaded.sourceKind : '',
      showHidden: loaded.showHidden === true,
      favorites: { live: list(favorites.live), movie: list(favorites.movie), series: list(favorites.series) },
      recents: list(loaded.recents),
      preferred: object(loaded.preferred, {}),
      measured: object(loaded.measured, {}),
      devices,
      tokenKey: typeof loaded.tokenKey === 'string' && /^[a-z0-9]{8,32}$/.test(loaded.tokenKey) ? loaded.tokenKey : '',
      settings: { ...EMPTY.settings, ...object(loaded.settings, {}) },
    }
  }

  /** Schedules a write; several changes in a row become one write. */
  save(): void {
    if (this.timer) return
    this.timer = setTimeout(() => {
      this.timer = null
      try {
        this.flush()
        this.failing = false
      } catch (e) {
        // A full or read-only disk must not stop the server: what the household set stays in memory
        // and is written at a later change.
        if (!this.failing) this.log(`could not save settings: ${e instanceof Error ? e.message : e}`)
        this.failing = true
      }
    }, 300)
    this.timer.unref?.()
  }

  /** Writes now. Throws when the file cannot be written. */
  flush(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    mkdirSync(dirname(this.file), { recursive: true })
    writeFileSafely(this.file, JSON.stringify(this.data, null, 1))
  }

  toggleFavorite(kind: 'live' | 'movie' | 'series', id: string | number, on?: boolean): boolean {
    const list = this.data.favorites[kind] as Array<string | number>
    const has = list.includes(id)
    const want = on ?? !has
    if (want && !has) list.unshift(id)
    if (!want && has) list.splice(list.indexOf(id), 1)
    this.save()
    return want
  }

  remember(recent: Recent): void {
    this.data.recents = [recent, ...this.data.recents.filter((r) => !(r.kind === recent.kind && r.id === recent.id))].slice(0, 60)
    this.save()
  }
}

/** Writes a private file so that a power cut leaves either the old content or the new, never half of it. */
export function writeFileSafely(file: string, text: string): void {
  const tmp = `${file}.tmp`
  const fd = openSync(tmp, 'w', 0o600)
  try {
    try {
      // writeFileSync writes until every byte is down or throws; a single writeSync may stop short on a
      // nearly full card and return as if all was well.
      writeFileSync(fd, text)
      fsyncSync(fd)
    } finally {
      closeSync(fd)
    }
  } catch (e) {
    rmSync(tmp, { force: true })
    throw e
  }
  renameSync(tmp, file)
}
