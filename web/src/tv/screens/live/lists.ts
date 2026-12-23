// The live screen's lists: channels of one group, loaded from the server a page at a time, and kept
// for as long as the app runs, so turning back to a group or returning from the player shows it at
// once. The screen is re-created on every entry; everything here outlives it on purpose.
import { api } from '../../app'
import type { Channel, Group, Page } from '../../../shared/types'

/** Rows per request. A list of 2,000 channels is never fetched whole. */
export const PAGE_SIZE = 60
/** Pages are fetched while the drum is this many rows away from their start, so a held key never meets an empty row. */
const AHEAD = 40
/** The largest page the server gives, for finding one channel in a long list. */
const FIND_PAGE = 500

type Loader = (offset: number, limit: number) => Promise<Page<Channel>>

export class ChannelList {
  readonly key: string
  /** -1 until the first answer. */
  total = -1
  /** Sparse: an index that is not loaded yet is undefined. */
  items: Array<Channel | undefined> = []
  error: Error | null = null
  /** Bumps on every change, for React. */
  version = 0
  /** Set when the list may be out of date (the catalog or a favourite changed, the player measured a version). */
  stale = false

  private readonly loader: Loader
  private readonly paged: boolean
  private readonly loading: Record<number, boolean> = {}
  private readonly loaded: Record<number, boolean> = {}
  private readonly listeners: Array<() => void> = []

  constructor(key: string, loader: Loader, paged: boolean) {
    this.key = key
    this.loader = loader
    this.paged = paged
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.push(listener)
    return () => {
      const at = this.listeners.indexOf(listener)
      if (at >= 0) this.listeners.splice(at, 1)
    }
  }

  getVersion = (): number => this.version

  private changed(): void {
    this.version += 1
    for (const listener of this.listeners.slice()) listener()
  }

  private store(offset: number, page: Page<Channel>): void {
    this.total = page.total
    this.error = null
    if (this.items.length > page.total) this.items.length = page.total
    for (let i = 0; i < page.items.length; i++) this.items[offset + i] = page.items[i]
  }

  private loadPage(page: number): Promise<void> {
    if (this.loading[page]) return Promise.resolve()
    this.loading[page] = true
    const offset = this.paged ? page * PAGE_SIZE : 0
    return this.loader(offset, PAGE_SIZE).then(
      (answer) => {
        this.loading[page] = false
        this.loaded[page] = true
        this.store(offset, answer)
        this.changed()
      },
      (error: unknown) => {
        this.loading[page] = false
        this.error = error instanceof Error ? error : new Error(String(error))
        this.changed()
      },
    )
  }

  /** Makes sure the rows around `index` are loaded or on their way. */
  ensure(index: number): void {
    if (!this.paged) {
      if (!this.loaded[0] || this.stale) this.refresh()
      return
    }
    if (this.stale) this.refresh()
    const first = Math.max(0, Math.floor((index - AHEAD) / PAGE_SIZE))
    let last = Math.floor((index + AHEAD) / PAGE_SIZE)
    if (this.total >= 0) last = Math.min(last, Math.max(0, Math.ceil(this.total / PAGE_SIZE) - 1))
    for (let page = first; page <= last; page++) if (!this.loaded[page]) this.loadPage(page)
  }

  /** Fetches again what was loaded, keeping what is on screen until the answers arrive. */
  refresh(): void {
    this.stale = false
    if (!this.paged) {
      this.loading[0] = false
      this.loadPage(0)
      return
    }
    const pages = Object.keys(this.loaded).map(Number)
    if (!pages.length) pages.push(0)
    for (const page of pages) {
      this.loading[page] = false
      this.loadPage(page)
    }
  }

  /** Retries after an error. */
  retry(): void {
    this.error = null
    this.changed()
    this.refresh()
  }

  /** The index of a channel, fetching the rest of the list in large pages until it is found; -1 if it is not in it. */
  find(id: string): Promise<number> {
    const known = this.indexOf(id)
    if (known >= 0) return Promise.resolve(known)
    if (!this.paged) return (this.loaded[0] ? Promise.resolve() : this.loadPage(0)).then(() => this.indexOf(id))
    const step = (offset: number): Promise<number> =>
      this.loader(offset, FIND_PAGE).then((answer) => {
        this.store(offset, answer)
        // The small pages wholly inside this answer need not be fetched again.
        const end = offset + answer.items.length
        for (let p = Math.ceil(offset / PAGE_SIZE); p * PAGE_SIZE < end; p++) {
          if ((p + 1) * PAGE_SIZE <= end || end >= answer.total) this.loaded[p] = true
        }
        this.changed()
        const at = this.indexOf(id)
        if (at >= 0 || offset + FIND_PAGE >= answer.total) return at
        return step(offset + FIND_PAGE)
      })
    return step(0).catch(() => -1)
  }

  indexOf(id: string): number {
    for (let i = 0; i < this.items.length; i++) {
      const c = this.items[i]
      if (c && c.id === id) return i
    }
    return -1
  }

  /** Puts a newer copy of a channel in place wherever it is in this list. */
  update(channel: Channel): void {
    let hit = false
    for (let i = 0; i < this.items.length; i++) {
      const c = this.items[i]
      if (c && c.id === channel.id) {
        this.items[i] = channel
        hit = true
      }
    }
    if (hit) this.changed()
  }
}

// --- the lists, by key -------------------------------------------------------------------------

/** Keys that are not provider groups. */
export const FAVORITES = 'favorites'
export const RECENT = 'recent'
/** The whole catalogue, behind the `?group=all` switch: for trying very long lists. */
export const ALL = 'all'

const lists: Record<string, ChannelList> = {}

function loaderFor(key: string): { loader: Loader; paged: boolean } {
  if (key === FAVORITES) return { loader: () => api.channels({ favorites: true }), paged: false }
  if (key === RECENT) return { loader: () => api.home().then((home) => ({ total: home.recentChannels.length, items: home.recentChannels })), paged: false }
  if (key === ALL) return { loader: (offset, limit) => api.channels({ offset, limit }), paged: true }
  return { loader: (offset, limit) => api.channels({ group: key, offset, limit }), paged: true }
}

export function listFor(key: string): ChannelList {
  let list = lists[key]
  if (!list) {
    const how = loaderFor(key)
    list = new ChannelList(key, how.loader, how.paged)
    lists[key] = list
  }
  return list
}

/** Marks every list out of date: each fetches again when it is next shown. */
export function staleAll(): void {
  for (const key of Object.keys(lists)) lists[key].stale = true
}

/** A changed channel (favourite, preferred version) goes into every list that holds it. */
export function updateEverywhere(channel: Channel): void {
  for (const key of Object.keys(lists)) lists[key].update(channel)
}

/** A favourite changed (here or on another screen): every copy of that channel learns it, and Favoriler is fetched again. */
export function setFavoriteEverywhere(id: string, on: boolean): Channel | null {
  let found: Channel | null = null
  for (const key of Object.keys(lists)) {
    const at = lists[key].indexOf(id)
    if (at >= 0) found = lists[key].items[at] || found
  }
  if (found && found.favorite !== on) updateEverywhere(Object.assign({}, found, { favorite: on }))
  const favorites = lists[FAVORITES]
  if (favorites) favorites.stale = true
  return found ? Object.assign({}, found, { favorite: on }) : null
}

/** The catalogue was fetched again: lists start over. */
export function dropAll(): void {
  for (const key of Object.keys(lists)) delete lists[key]
}

// --- groups ------------------------------------------------------------------------------------

let groupsCache: Group[] | null = null

export function cachedGroups(): Group[] | null {
  return groupsCache
}

export function loadGroups(): Promise<Group[]> {
  return api.groups('live').then((groups) => {
    groupsCache = groups
    return groups
  })
}

// --- where the viewer was ----------------------------------------------------------------------

/** Per list: the channel on the band when the viewer left it. */
const positions: Record<string, { index: number; id: string }> = {}

export function rememberPosition(key: string, index: number, id: string | undefined): void {
  if (id) positions[key] = { index, id }
}

export function positionOf(key: string): { index: number; id: string } | null {
  return positions[key] || null
}

/** Where the live screen was when it was last left (another browse screen, the player). null before the first visit: open on Favoriler. */
export interface LivePlace {
  /** The group drum's entry. */
  entry: string
  /** The country list was open. */
  countries: boolean
}

let lastPlace: LivePlace | null = null

export function rememberPlace(place: LivePlace): void {
  lastPlace = place
}

export function lastLivePlace(): LivePlace | null {
  return lastPlace
}
