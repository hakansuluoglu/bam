// A long server list read a page at a time: thousands of films, hundreds of series, a group of channels.
// Sparse, so an index that is not loaded yet is simply undefined; a screen draws a placeholder for
// it and asks for the pages around the index it shows. No UI here; React reads it through
// `subscribe` and `getVersion` (useSyncExternalStore).
import type { Page } from './types'

export type PageLoader<T> = (offset: number, limit: number) => Promise<Page<T>>

export interface PagedOptions {
  /** false: the loader returns the whole list in one answer (favourites, continue watching). */
  paged?: boolean
  /** Items per request. */
  pageSize?: number
  /** Pages are asked for while the index is this many items away from their start, so a held key never meets an empty slot. */
  ahead?: number
}

export class PagedList<T> {
  readonly key: string
  /** -1 until the first answer. */
  total = -1
  items: Array<T | undefined> = []
  /** The error of the last request, or null. `message` is ready to show. */
  error: Error | null = null
  /** Bumps on every change, for React. */
  version = 0
  /** The list may be out of date: the next `ensure` fetches what is loaded again. */
  stale = false

  private readonly loader: PageLoader<T>
  private readonly paged: boolean
  private readonly pageSize: number
  private readonly ahead: number
  private readonly loading: Record<number, boolean> = {}
  private readonly loaded: Record<number, boolean> = {}
  private readonly listeners: Array<() => void> = []

  constructor(key: string, loader: PageLoader<T>, options: PagedOptions = {}) {
    this.key = key
    this.loader = loader
    this.paged = options.paged !== false
    this.pageSize = options.pageSize || 120
    this.ahead = options.ahead !== undefined ? options.ahead : 72
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.push(listener)
    return () => {
      const at = this.listeners.indexOf(listener)
      if (at >= 0) this.listeners.splice(at, 1)
    }
  }

  getVersion = (): number => this.version

  /** true once the first answer arrived. */
  get ready(): boolean {
    return this.total >= 0
  }

  /** true while any page is on its way. */
  get busy(): boolean {
    for (const page of Object.keys(this.loading)) if (this.loading[Number(page)]) return true
    return false
  }

  private changed(): void {
    this.version += 1
    for (const listener of this.listeners.slice()) listener()
  }

  private loadPage(page: number): void {
    if (this.loading[page]) return
    this.loading[page] = true
    const offset = this.paged ? page * this.pageSize : 0
    this.loader(offset, this.pageSize).then(
      (answer) => {
        this.loading[page] = false
        this.loaded[page] = true
        this.total = answer.total
        this.error = null
        if (this.items.length > answer.total) this.items.length = answer.total
        for (let i = 0; i < answer.items.length; i++) this.items[offset + i] = answer.items[i]
        this.changed()
      },
      (error: unknown) => {
        this.loading[page] = false
        this.error = error instanceof Error ? error : new Error(String(error))
        this.changed()
      },
    )
  }

  /** Makes sure the items around `index` are loaded or on their way. */
  ensure(index: number): void {
    if (this.stale) this.refresh()
    if (!this.paged) {
      if (!this.loaded[0]) this.loadPage(0)
      return
    }
    const first = Math.max(0, Math.floor((index - this.ahead) / this.pageSize))
    let last = Math.floor((index + this.ahead) / this.pageSize)
    if (this.total >= 0) last = Math.min(last, Math.max(0, Math.ceil(this.total / this.pageSize) - 1))
    for (let page = first; page <= last; page++) if (!this.loaded[page] && !this.error) this.loadPage(page)
  }

  /** Fetches again what was loaded, keeping what is on screen until the answers arrive. */
  refresh(): void {
    this.stale = false
    const pages = Object.keys(this.loaded).map(Number)
    if (!pages.length) pages.push(0)
    for (const page of pages) {
      this.loading[page] = false
      this.loadPage(page)
    }
  }

  /** After an error: try again. */
  retry(): void {
    this.error = null
    this.changed()
    this.refresh()
  }

  /** The first index whose item passes `test`, among the loaded ones; -1 if none. */
  findIndex(test: (item: T) => boolean): number {
    for (let i = 0; i < this.items.length; i++) {
      const item = this.items[i]
      if (item !== undefined && test(item)) return i
    }
    return -1
  }

  /** Replaces every loaded item that passes `test` with `change(item)`. */
  update(test: (item: T) => boolean, change: (item: T) => T): void {
    let hit = false
    for (let i = 0; i < this.items.length; i++) {
      const item = this.items[i]
      if (item !== undefined && test(item)) {
        this.items[i] = change(item)
        hit = true
      }
    }
    if (hit) this.changed()
  }
}
