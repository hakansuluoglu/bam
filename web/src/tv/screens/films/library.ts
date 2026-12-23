// The film and series lists of the television, kept in module memory for as long as the app runs:
// a screen is re-created on every entry (and after the player), and turning back to a category
// must show it at once, in the place it was left. One library per kind; the series screen uses
// the same machinery as the films screen.
import { api } from '../../app'
import { PagedList } from '../../../shared/paged'
import { startedFileType } from '../../../shared/played-files'
import type { ContinueItem, Group, Home, Movie, Page, Series } from '../../../shared/types'

/** Pinned categories, in DESIGN.md 6.9 order, before the server's groups. */
export const CONTINUE = 'continue'
export const LIST = 'list'
export const ADDED = 'added'

/** Six posters a row: pages and look-ahead are sized in rows, so a held Aşağı (a row every 90 ms) stays inside loaded rows. */
const PAGE_SIZE = 120
const AHEAD = 72

export interface LibraryItem {
  id: number
  name: string
  poster: string
  favorite: boolean
}

/** How far into a film or an episode the household got, from the server's continue-watching data. */
export interface Progress {
  position: number
  /** Seconds; 0 when the player never said. */
  duration: number
}

export interface Place {
  /** The category on the band. */
  key: string
  /** Where the plate was: the category drum or the posters. */
  column: 'category' | 'grid'
}

interface Spec<T extends LibraryItem> {
  kind: 'movie' | 'series'
  page: (query: { group?: string; offset: number; limit: number; sort?: 'added' }) => Promise<Page<T>>
  favorites: () => Promise<Page<T>>
  /** The pinned "continue" category from the home answer, resolved to whole items. */
  resume: (home: Home, library: Library<T>) => Promise<T[]>
}

export class Library<T extends LibraryItem> {
  readonly kind: 'movie' | 'series'
  private readonly spec: Spec<T>
  private lists: Record<string, PagedList<T>> = {}
  private groupsCache: Group[] | null = null
  /** Every item seen in any answer, by id: continue-watching entries and the series page are resolved from it. */
  readonly byId: Record<number, T> = {}
  private progressById: Record<string, Progress> = {}
  /** The continue-watching entries of the last home answer (films and episodes). */
  resumeItems: ContinueItem[] = []
  private readonly positions: Record<string, { index: number; id: number }> = {}
  lastPlace: Place | null = null
  private homeAsk: Promise<Home> | null = null
  private homeAt = 0

  constructor(spec: Spec<T>) {
    this.kind = spec.kind
    this.spec = spec
  }

  private seen(items: Array<T | undefined>): void {
    for (const item of items) if (item) this.byId[item.id] = item
  }

  private remembering(load: () => Promise<Page<T>>): () => Promise<Page<T>> {
    return () =>
      load().then((page) => {
        this.seen(page.items)
        return page
      })
  }

  list(key: string): PagedList<T> {
    let list = this.lists[key]
    if (list) return list
    const spec = this.spec
    if (key === CONTINUE) {
      list = new PagedList<T>(key, this.remembering(() =>
        this.home(true).then((home) => spec.resume(home, this)).then((items) => ({ total: items.length, items }))), { paged: false })
    } else if (key === LIST) {
      list = new PagedList<T>(key, this.remembering(spec.favorites), { paged: false })
    } else {
      const query = key === ADDED ? { sort: 'added' as const } : { group: key }
      list = new PagedList<T>(
        key,
        (offset, limit) => spec.page({ group: query.group, sort: query.sort, offset, limit }).then((page) => {
          this.seen(page.items)
          return page
        }),
        { pageSize: PAGE_SIZE, ahead: AHEAD },
      )
    }
    this.lists[key] = list
    return list
  }

  cachedGroups(): Group[] | null {
    return this.groupsCache
  }

  loadGroups(): Promise<Group[]> {
    return api.groups(this.kind).then((groups) => {
      this.groupsCache = groups
      return groups
    })
  }

  /** The home answer: continue watching and its durations. `fresh` asks again unless it was asked a moment ago. */
  home(fresh = false): Promise<Home> {
    if (this.homeAsk && (!fresh || Date.now() - this.homeAt < 1500)) return this.homeAsk
    this.homeAt = Date.now()
    const ask = api.home().then(
      (home) => {
        const progress: Record<string, Progress> = {}
        for (const item of home.continueWatching) progress[`${item.kind}:${item.id}`] = { position: item.position, duration: item.duration }
        this.progressById = progress
        this.resumeItems = home.continueWatching
        return home
      },
      (error: unknown) => {
        if (this.homeAsk === ask) this.homeAsk = null
        throw error
      },
    )
    this.homeAsk = ask
    return ask
  }

  /** Position and duration of a started film or episode, when the server lists it as unfinished. */
  progress(kind: 'movie' | 'episode', id: string | number): Progress | null {
    return this.progressById[`${kind}:${id}`] || null
  }

  rememberPosition(key: string, index: number, id: number | undefined): void {
    if (id !== undefined) this.positions[key] = { index, id }
  }

  positionOf(key: string): { index: number; id: number } | null {
    return this.positions[key] || null
  }

  /** A favourite changed (here or on another screen): every copy learns it, and Listem is fetched again when next shown. */
  setFavorite(id: number, on: boolean): void {
    const known = this.byId[id]
    if (known && known.favorite !== on) this.byId[id] = Object.assign({}, known, { favorite: on })
    for (const key of Object.keys(this.lists)) {
      this.lists[key].update((item) => item.id === id && item.favorite !== on, (item) => Object.assign({}, item, { favorite: on }))
    }
    const list = this.lists[LIST]
    if (list) list.stale = true
  }

  /** Everything may have moved on (back from the player, another screen played): fetch again when next shown. */
  staleAll(): void {
    for (const key of Object.keys(this.lists)) this.lists[key].stale = true
  }

  /** The catalogue was fetched again: lists start over. */
  dropAll(): void {
    this.lists = {}
    this.groupsCache = null
  }
}

/** "Dram, Suç, Gerilim" -> the first two, each its own fact. */
export function genres(text: string): string[] {
  return (text || '').split(',').map((g) => g.trim()).filter(Boolean).slice(0, 2)
}

/** Finds a whole item for a continue-watching entry: from what was already seen, else through search by its name. */
function resolveBy<T extends LibraryItem>(library: Library<T>, id: number, name: string, pick: (found: { movies: Movie[]; series: Series[] }) => T[]): Promise<T | null> {
  const known = library.byId[id]
  if (known) return Promise.resolve(known)
  return api.search(name, 40).then(
    (found) => {
      const hit = pick(found).filter((item) => item.id === id)[0]
      return hit || null
    },
    () => null,
  )
}

/**
 * A continue-watching film that search cannot find (search lists one entry per title, and the
 * catalogue repeats titles across groups), made from what this television kept when it started
 * the film. Facts the home answer lacks stay empty.
 */
function startedHere(item: ContinueItem): Movie | null {
  const ext = startedFileType(item.id)
  if (!ext) return null
  return { id: Number(item.id), name: item.name, year: '', poster: item.poster, group: '', ext, rating: 0, plot: '', genre: '', favorite: false, resume: item.position }
}

export const films = new Library<Movie>({
  kind: 'movie',
  page: (query) => api.movies(query),
  favorites: () => api.movies({ favorites: true }),
  // A film without its file type cannot be played, and the home answer does not carry it: entries
  // that match no catalogue film and were not started here are left out.
  resume: (home, library) =>
    Promise.all(
      home.continueWatching
        .filter((item) => item.kind === 'movie')
        .map((item) => resolveBy(library, Number(item.id), item.name, (found) => found.movies).then((hit) => hit || startedHere(item))),
    ).then((items) => items.filter((item): item is Movie => !!item)),
})

export const series = new Library<Series>({
  kind: 'series',
  page: (query) => api.series(query),
  favorites: () => api.series({ favorites: true }),
  // Episodes in progress, one entry per series, newest first. A series that cannot be matched is
  // still opened by id: its page reads everything it needs from the server.
  resume: (home, library) => {
    const order: Array<{ id: number; item: ContinueItem }> = []
    for (const item of home.continueWatching) {
      if (item.kind !== 'episode' || !item.seriesId) continue
      if (!order.some((o) => o.id === item.seriesId)) order.push({ id: item.seriesId, item })
    }
    return Promise.all(
      order.map((o) =>
        resolveBy(library, o.id, o.item.name, (found) => found.series).then(
          (hit): Series => hit || { id: o.id, name: o.item.name, year: '', poster: o.item.poster, backdrop: '', group: '', rating: 0, plot: '', genre: '', favorite: false },
        ),
      ),
    )
  },
})
