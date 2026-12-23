// Everything the household has told Bam, kept in one small JSON file: the playlist
// link, favourites, what was watched, per-channel choices. Written atomically.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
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
}

export interface StateData {
  /** The playlist link exactly as the owner entered it. Contains the account password. */
  source: string
  favorites: { live: string[]; movie: number[]; series: number[] }
  recents: Recent[]
  /** The version last chosen for a channel: channel id -> entry id. */
  preferred: Record<string, number>
  showHidden: boolean
  /** What each version of a channel turned out to be when it was last played: entry id -> numbers. */
  measured: Record<string, Measured>
  devices: Record<string, { name: string; kind: string; seenAt: number }>
  settings: {
    /** How far behind the newest data a viewer starts, in seconds. */
    cushionSeconds: number
    /** Preferred version when none was asked for. */
    variantOrder: string[] | null
  }
}

const EMPTY: StateData = {
  source: '',
  favorites: { live: [], movie: [], series: [] },
  recents: [],
  preferred: {},
  showHidden: false,
  measured: {},
  devices: {},
  settings: { cushionSeconds: 10, variantOrder: null },
}

export class State {
  data: StateData
  private readonly file: string
  private timer: NodeJS.Timeout | null = null

  constructor(file: string) {
    this.file = file
    let loaded: Partial<StateData> = {}
    try {
      loaded = JSON.parse(readFileSync(file, 'utf8'))
    } catch {
      // first run, or an unreadable file: start clean
    }
    this.data = {
      ...structuredClone(EMPTY),
      ...loaded,
      favorites: { ...EMPTY.favorites, ...(loaded.favorites ?? {}) },
      settings: { ...EMPTY.settings, ...(loaded.settings ?? {}) },
    }
  }

  /** Schedules a write; several changes in a row become one write. */
  save(): void {
    if (this.timer) return
    this.timer = setTimeout(() => this.flush(), 300)
    this.timer.unref?.()
  }

  flush(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    mkdirSync(dirname(this.file), { recursive: true })
    const tmp = `${this.file}.tmp`
    writeFileSync(tmp, JSON.stringify(this.data, null, 1), { mode: 0o600 })
    renameSync(tmp, this.file)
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
