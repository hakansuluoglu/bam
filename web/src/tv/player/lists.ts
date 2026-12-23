// The lists the player steps through: the list a channel was started from (a group, Favoriler,
// Son izlenenler), loaded from the server a page at a time and kept for the app's life, and the
// order of groups the quick switcher turns through with Sol / Sağ. Used by the player (`zap`, and
// the `next` / `prev` commands, which arrive with no screen open) and by the player screen.
//
// Only web/src/shared is imported here: the player is built while the shell is still loading.
import { api } from '../../shared/api'
import type { Channel, Group, Page } from '../../shared/types'

export const FAVORITES = 'favorites'
export const RECENT = 'recent'

const PAGE_SIZE = 60
/** Pages are asked for while the index is this many rows away, so a held key never meets an empty row. */
const AHEAD = 30
/** The largest page the server gives, for finding one channel in a long list. */
const FIND_PAGE = 500

type Loader = (offset: number, limit: number) => Promise<Page<Channel>>

export class ChannelList {
  readonly key: string
  /** -1 until the first answer. */
  total = -1
  items: Array<Channel | undefined> = []
  error: Error | null = null
  /** Bumps on every change, for React. */
  version = 0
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
  ensure(index: number): Promise<void> {
    if (!this.paged) return !this.loaded[0] || this.stale ? this.refresh() : Promise.resolve()
    if (this.stale) return this.refresh()
    const first = Math.max(0, Math.floor((index - AHEAD) / PAGE_SIZE))
    let last = Math.floor((index + AHEAD) / PAGE_SIZE)
    if (this.total >= 0) last = Math.min(last, Math.max(0, Math.ceil(this.total / PAGE_SIZE) - 1))
    const waits: Array<Promise<void>> = []
    for (let page = first; page <= last; page++) if (!this.loaded[page]) waits.push(this.loadPage(page))
    return Promise.all(waits).then(() => undefined)
  }

  refresh(): Promise<void> {
    this.stale = false
    if (!this.paged) {
      this.loading[0] = false
      return this.loadPage(0)
    }
    const pages = Object.keys(this.loaded).map(Number)
    if (!pages.length) pages.push(0)
    for (const page of pages) this.loading[page] = false
    return Promise.all(pages.map((page) => this.loadPage(page))).then(() => undefined)
  }

  /** The index of a channel, fetching the list in large pages until it is found; -1 when it is not in it. */
  find(id: string): Promise<number> {
    const known = this.indexOf(id)
    if (known >= 0 && !this.stale) return Promise.resolve(known)
    if (!this.paged) return this.refresh().then(() => this.indexOf(id))
    const step = (offset: number): Promise<number> =>
      this.loader(offset, FIND_PAGE).then((answer) => {
        this.store(offset, answer)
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

  /** The channel at `index`, loading its page first when needed. */
  at(index: number): Promise<Channel | null> {
    const known = this.items[index]
    if (known) return Promise.resolve(known)
    return this.ensure(index).then(() => this.items[index] || null)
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

const lists: Record<string, ChannelList> = {}

function loaderFor(key: string): { loader: Loader; paged: boolean } {
  if (key === FAVORITES) return { loader: () => api.channels({ favorites: true }), paged: false }
  if (key === RECENT) return { loader: () => api.home().then((home) => ({ total: home.recentChannels.length, items: home.recentChannels })), paged: false }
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

/** Favourites and recents change while the app runs: they are fetched again when next used. */
export function staleLists(keys?: string[]): void {
  for (const key of Object.keys(lists)) if (!keys || keys.indexOf(key) >= 0) lists[key].stale = true
}

/** The catalogue was fetched again: every list starts over. */
export function dropLists(): void {
  for (const key of Object.keys(lists)) delete lists[key]
  groupsCache = null
}

/** A changed channel (favourite, household version) goes into every list that holds it. */
export function updateChannelEverywhere(channel: Channel): void {
  for (const key of Object.keys(lists)) lists[key].update(channel)
}

// --- the group ring of the quick switcher ------------------------------------------------------

export interface RingEntry {
  key: string
  name: string
}

let groupsCache: Group[] | null = null
let groupsLoading: Promise<Group[]> | null = null

export function loadGroups(): Promise<Group[]> {
  if (groupsCache) return Promise.resolve(groupsCache)
  if (!groupsLoading) {
    groupsLoading = api.groups('live').then(
      (groups) => {
        groupsCache = groups
        groupsLoading = null
        return groups
      },
      (error: unknown) => {
        groupsLoading = null
        throw error
      },
    )
  }
  return groupsLoading
}

export function cachedGroups(): Group[] | null {
  return groupsCache
}

/**
 * The groups Sol / Sağ turn through: Favoriler, Son izlenenler, then the home groups. The countries
 * sit behind "Yurt dışı" on the live screen; here they join the ring only when the list in use is
 * one of them, so a viewer watching an Almanya channel can step to the next country.
 */
export function groupRing(groups: Group[], current: string | null): RingEntry[] {
  const ring: RingEntry[] = [{ key: FAVORITES, name: 'Favoriler' }, { key: RECENT, name: 'Son izlenenler' }]
  const abroadInUse = !!current && groups.some((g) => g.id === current && g.abroad)
  for (const g of groups) if (!g.abroad) ring.push({ key: g.id, name: g.name })
  if (abroadInUse) for (const g of groups) if (g.abroad) ring.push({ key: g.id, name: g.name })
  return ring
}
