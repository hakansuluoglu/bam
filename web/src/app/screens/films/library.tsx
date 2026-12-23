// Parts the Filmler and Diziler tabs share: the poster with its typographic stand-in, the rows of a
// film, a series and a half-watched item, the paged list, Listem (the household's list of films and
// series), and the memory that brings a person back to the same place in a list.
import { useWindowVirtualizer } from '@tanstack/react-virtual'
import { useCallback, useEffect, useLayoutEffect, useReducer, useRef, useState, type ReactNode } from 'react'
import { copy } from '../../../shared/copy'
import { env } from '../../../shared/env'
import { decimal, playhead, runningTime } from '../../../shared/format'
import { serverUrl } from '../../../shared/http'
import { createStore } from '../../../shared/store'
import type { CatalogKind, ContinueItem, Movie, Page, Series } from '../../../shared/types'
import { api, nav, session, toast, useStore } from '../../core'
import { ChevronLeftGlyph, ChevronRightGlyph, ListNote, StarGlyph, TvButton, useFitStep } from '../../ui'
import './library.css'

// --- small helpers ---------------------------------------------------------------------------------

/** "7,4 puan" for a rating the provider gave, "" for none. */
export function ratingText(rating: number): string {
  return rating > 0 ? `${decimal(rating)} puan` : ''
}

/** Facts set side by side with space between them: never a dot or a comma string (DESIGN.md 3). */
export function Facts({ parts, className }: { parts: Array<string | false | null | undefined>; className: string }) {
  const shown = parts.filter((part): part is string => !!part)
  if (!shown.length) return null
  return (
    <span className={className}>
      {shown.map((part, index) => (
        <span key={index}>{part}</span>
      ))}
    </span>
  )
}

/** Why a film or an episode stays on the television, said once and the same way everywhere: "Telefon MKV dosyasını açamıyor." */
export function cannotOpen(kind: 'phone' | 'desktop' | 'tv', container: string): string {
  const who = kind === 'phone' ? 'Telefon' : kind === 'desktop' && env.ipad ? 'iPad' : 'Bilgisayar'
  return container ? `${who} ${container} dosyasını açamıyor.` : `${who} bu dosyayı açamıyor.`
}

// --- the poster --------------------------------------------------------------------------------------

/** How many flat fields the stand-in has (the stand-ins of design/final/tv-films.html). */
const FIELDS = 11

function fieldOf(seed: string | number): number {
  const text = String(seed)
  let hash = 0
  for (let i = 0; i < text.length; i += 1) hash = (hash * 31 + text.charCodeAt(i)) | 0
  return (Math.abs(hash) % FIELDS) + 1
}

/**
 * A poster through the server's /img. Until the artwork arrives, and when there is none, the title
 * stands on a flat field picked from the id, so a tile is never blank and never a broken image.
 */
export function Poster({ src, title, seed, size }: { src?: string; title: string; seed: string | number; size: 'row' | 'big' | 'page' }) {
  const [failed, setFailed] = useState('')
  const [loaded, setLoaded] = useState('')
  const show = !!src && failed !== src
  return (
    <span className={`lib-poster lib-poster--${size} lib-field--${fieldOf(seed)}`} aria-hidden="true">
      <b className="lib-poster-title">{title}</b>
      {show ? (
        <img
          className={loaded === src ? 'lib-poster-img' : 'lib-poster-img lib-poster-img--wait'}
          src={serverUrl(src!)}
          alt=""
          loading="lazy"
          decoding="async"
          onLoad={() => setLoaded(src!)}
          onError={() => setFailed(src!)}
        />
      ) : null}
    </span>
  )
}

// --- the head of a list or a page -------------------------------------------------------------------

export function LibraryHead({ title, meta, onBack }: { title: string; meta?: string; onBack: () => void }) {
  return (
    <div className="lib-head">
      <button type="button" className="lib-back" aria-label="Geri" onClick={onBack}>
        <ChevronLeftGlyph />
      </button>
      <h1 className="lib-title">{title}</h1>
      {meta ? <span className="lib-head-meta">{meta}</span> : null}
    </div>
  )
}

// --- rows ----------------------------------------------------------------------------------------------

/** Every library row has this height: the paged list places rows without measuring them. */
export const ROW_HEIGHT = 89

function RowName({ text }: { text: string }) {
  const [ref, step] = useFitStep<HTMLSpanElement>(text, 3)
  return (
    <span ref={ref} className={`lib-row-name lib-row-name--${step}`}>
      {text}
    </span>
  )
}

/** A film: the poster and the name open the film page; "TV'de aç" sends it to the television at once. */
export function FilmRow({ movie, group }: { movie: Movie; group?: string }) {
  return (
    <div className="lib-row" data-key={`movie:${movie.id}`}>
      <button
        type="button"
        className="lib-row-main"
        onClick={() => {
          rememberMovies([movie])
          nav.go('films', group ? { film: String(movie.id), group } : { film: String(movie.id) })
        }}
      >
        <Poster src={movie.poster} title={movie.name} seed={movie.id} size="row" />
        <span className="lib-row-text">
          <RowName text={movie.name} />
          <Facts className="lib-row-sub" parts={[movie.year, ratingText(movie.rating), movie.genre]} />
        </span>
      </button>
      <TvButton target={{ movie }} />
    </div>
  )
}

/** A series: an episode has to be chosen first, so the whole row opens the series. */
export function SeriesRowWithPoster({ series, group }: { series: Series; group?: string }) {
  return (
    <div className="lib-row" data-key={`series:${series.id}`}>
      <button
        type="button"
        className="lib-row-main"
        onClick={() => nav.go('series', group ? { series: String(series.id), group } : { series: String(series.id) })}
      >
        <Poster src={series.poster} title={series.name} seed={series.id} size="row" />
        <span className="lib-row-text">
          <RowName text={series.name} />
          <Facts className="lib-row-sub" parts={[series.year, ratingText(series.rating), series.genre]} />
        </span>
        <span className="lib-row-go" aria-hidden="true">
          <ChevronRightGlyph />
        </span>
      </button>
    </div>
  )
}

/** The episode a series page should open on, set by a "Kaldığın yerden" row just before it opens the page. */
let episodeToShow: string | null = null

export function takeEpisodeToShow(): string | null {
  const id = episodeToShow
  episodeToShow = null
  return id
}

/** Something half watched: where the household stopped, and a line that shows how far that is. */
export function ContinueRow({ item }: { item: ContinueItem }) {
  const share = item.duration > 0 ? Math.min(100, Math.max(2, (item.position / item.duration) * 100)) : 0
  const open = () => {
    if (item.kind === 'movie') {
      nav.go('films', { film: item.id })
      return
    }
    episodeToShow = item.id
    if (item.seriesId !== null) nav.go('series', { series: String(item.seriesId) })
  }
  const left = item.duration > item.position ? runningTime(item.duration - item.position) : ''
  return (
    <div className="lib-row lib-row--continue" data-key={`${item.kind}:${item.id}`}>
      <button type="button" className="lib-row-main" onClick={open}>
        <Poster src={item.poster} title={item.name} seed={item.seriesId ?? item.id} size="row" />
        <span className="lib-row-text">
          <RowName text={item.name} />
          <Facts className="lib-row-sub" parts={[`Kaldığın yer ${playhead(item.position)}`, left ? `${left} kaldı` : '']} />
          {share ? (
            <span className="lib-progress" aria-hidden="true">
              <span className="lib-progress-fill" style={{ transform: `scaleX(${share / 100})` }} />
            </span>
          ) : null}
        </span>
      </button>
      {item.kind === 'movie' ? (
        <TvButton target={{ movie: { id: Number(item.id), name: item.name, year: '' }, position: item.position }} />
      ) : (
        <span className="lib-row-go lib-row-go--alone" aria-hidden="true">
          <ChevronRightGlyph />
        </span>
      )}
    </div>
  )
}

/** A row of the paged list whose page is still on its way: the same box, so nothing jumps when it arrives. */
function PendingRow() {
  return (
    <div className="lib-row lib-row--pending" aria-hidden="true">
      <span className="lib-poster lib-poster--row lib-poster--pending" />
      <span className="lib-row-text">
        <span className="lib-pending-line" />
        <span className="lib-pending-line lib-pending-line--short" />
      </span>
    </div>
  )
}

// --- the paged list -------------------------------------------------------------------------------------

/** One page of a list: enough to fill a large phone twice, small enough to arrive at once. */
const PAGE = 60

interface PagedState<T> {
  total: number | null
  items: Array<T | undefined>
  error: Error | null
}

interface PagedStore<T> {
  get(): PagedState<T>
  subscribe(listener: () => void): () => void
  /** Loads the page holding row `index` unless it is here or on its way. */
  ensure(index: number): void
  retry(): void
}

const pagedStores = new Map<string, PagedStore<unknown>>()

function createPaged<T>(load: (offset: number, limit: number) => Promise<Page<T>>): PagedStore<T> {
  const store = createStore<PagedState<T>>({ total: null, items: [], error: null })
  const asked: Record<number, boolean> = {}
  const fetchPage = (page: number) => {
    if (asked[page]) return
    asked[page] = true
    load(page * PAGE, PAGE).then(
      (answer) => {
        const items = store.get().items.slice()
        for (let i = 0; i < answer.items.length; i += 1) items[page * PAGE + i] = answer.items[i]
        store.set({ total: answer.total, items, error: null })
      },
      (error: Error) => {
        asked[page] = false
        store.set(Object.assign({}, store.get(), { error }))
      },
    )
  }
  return {
    get: store.get,
    subscribe: store.subscribe,
    ensure(index) {
      fetchPage(Math.floor(Math.max(0, index) / PAGE))
    },
    retry() {
      store.set(Object.assign({}, store.get(), { error: null }))
      const state = store.get()
      if (state.total === null) fetchPage(0)
      else for (let i = 0; i < (state.total || 0); i += PAGE) if (!state.items[i]) fetchPage(i / PAGE)
    },
  }
}

/** The list of `key`, kept for the visit: going back to it shows the rows already loaded, at once. */
function pagedFor<T>(key: string, load: (offset: number, limit: number) => Promise<Page<T>>): PagedStore<T> {
  let store = pagedStores.get(key) as PagedStore<T> | undefined
  if (!store) {
    store = createPaged(load)
    pagedStores.set(key, store as PagedStore<unknown>)
  }
  return store
}

/** Forgets a kept list (Listem after a change) or every kept list (a new catalogue). */
export function forgetLists(prefix = ''): void {
  pagedStores.forEach((_store, key) => {
    if (key.indexOf(prefix) === 0) pagedStores.delete(key)
  })
}

let followingCatalog = false
function followCatalog(): void {
  if (followingCatalog) return
  followingCatalog = true
  session.on('catalog', () => {
    forgetLists()
    kept.clear()
  })
}

export interface PagedListProps<T> {
  /** Names the list for the visit ("movies:group:12"). */
  listKey: string
  load: (offset: number, limit: number) => Promise<Page<T>>
  row: (item: T, index: number) => ReactNode
  /** Rows to leave out at once (taken off Listem here). */
  hide?: (item: T) => boolean
  empty: ReactNode
  /** Called once the number of rows is known. */
  onTotal?: (total: number) => void
}

/**
 * A long list as one scrolling page: only the rows near the screen exist, pages of 60 arrive as the
 * person scrolls to them, and a returning visitor finds the same rows at the same place.
 */
export function PagedList<T>({ listKey, load, row, hide, empty, onTotal }: PagedListProps<T>) {
  followCatalog()
  const store = pagedFor(listKey, load)
  const [, redraw] = useReducer((n: number) => n + 1, 0)
  useEffect(() => store.subscribe(redraw), [store])
  const state = store.get()
  const list = useRef<HTMLDivElement | null>(null)
  const [margin, setMargin] = useState(0)
  // Where the list starts on the page; measured again once rows exist, since the head above it may have changed.
  useLayoutEffect(() => {
    if (list.current) setMargin(Math.round(list.current.getBoundingClientRect().top + window.scrollY))
  }, [listKey, state.total === null])
  useEffect(() => {
    if (state.total === null) store.ensure(0)
  }, [store, state.total])
  useEffect(() => {
    if (state.total !== null && onTotal) onTotal(state.total)
  }, [state.total, onTotal])

  // Rows taken off the list here leave at once; rows not loaded yet keep their place.
  let visible: Array<T | undefined> = state.items
  let hidden = 0
  if (hide) {
    visible = []
    for (let i = 0; i < (state.total || 0); i += 1) {
      const item = state.items[i]
      if (item && hide(item)) hidden += 1
      else visible.push(item)
    }
  }
  const count = Math.max(0, (state.total || 0) - hidden)
  const virtualizer = useWindowVirtualizer({ count, estimateSize: () => ROW_HEIGHT, overscan: 8, scrollMargin: margin })
  const rows = virtualizer.getVirtualItems()
  const first = rows.length ? rows[0].index : 0
  const last = rows.length ? rows[rows.length - 1].index + hidden : 0
  useEffect(() => {
    if (!state.total) return
    store.ensure(first)
    store.ensure(last)
  }, [store, first, last, state.total])
  useScrollMemory(listKey, state.total !== null)

  if (state.total === null) {
    return state.error ? <LoadError error={state.error} onRetry={store.retry} /> : <div ref={list} className="lib-list" />
  }
  if (!count) return <div ref={list}>{empty}</div>
  return (
    <div ref={list} className="lib-list" style={{ height: virtualizer.getTotalSize() }}>
      {rows.map((virtual) => {
        const item = visible[virtual.index]
        return (
          <div key={virtual.key} className="lib-slot" style={{ transform: `translateY(${virtual.start - margin}px)` }}>
            {item ? row(item, virtual.index) : <PendingRow />}
          </div>
        )
      })}
      {state.error ? <LoadError error={state.error} onRetry={store.retry} /> : null}
    </div>
  )
}

export function LoadError({ error, onRetry }: { error: Error; onRetry: () => void }) {
  return (
    <div className="lib-error">
      <ListNote>{error.message}</ListNote>
      <button type="button" className="ui-btn ui-btn--line" onClick={onRetry}>
        Yeniden dene
      </button>
    </div>
  )
}

// --- kept answers and the place in a list -------------------------------------------------------------

const kept = new Map<string, unknown>()

/**
 * An answer kept for the visit: a screen opened again draws what it had at once (so the place in it
 * can be restored) while a fresh answer is fetched.
 */
export function useKept<T>(key: string, load: () => Promise<T>): { data: T | null; error: Error | null; done: boolean; reload: () => void } {
  followCatalog()
  const [data, setData] = useState<T | null>(() => (kept.has(key) ? (kept.get(key) as T) : null))
  const [error, setError] = useState<Error | null>(null)
  const [done, setDone] = useState(() => kept.has(key))
  const [round, setRound] = useState(0)
  const latest = useRef(load)
  latest.current = load
  useEffect(() => {
    let current = true
    if (kept.has(key)) setData(kept.get(key) as T)
    latest.current().then(
      (answer) => {
        kept.set(key, answer)
        if (current) {
          setData(answer)
          setError(null)
          setDone(true)
        }
      },
      (failure: Error) => {
        if (current) {
          setError(failure)
          setDone(true)
        }
      },
    )
    return () => {
      current = false
    }
  }, [key, round])
  const reload = useCallback(() => setRound((n) => n + 1), [])
  return { data, error, done, reload }
}

const places = new Map<string, number>()

/**
 * Remembers how far down a list the person was and puts them back there when they return. The shell
 * scrolls a new screen to the top in a layout effect; the restore runs after it.
 */
export function useScrollMemory(key: string, ready: boolean): void {
  const address = useRef('')
  useEffect(() => {
    address.current = location.pathname + location.search
    let frame = 0
    const save = () => {
      if (frame) return
      frame = requestAnimationFrame(() => {
        frame = 0
        // After a tap that opened another screen the address has already changed: that scroll to the top is not ours.
        if (location.pathname + location.search === address.current) places.set(key, window.scrollY)
      })
    }
    window.addEventListener('scroll', save, { passive: true })
    return () => {
      window.removeEventListener('scroll', save)
      if (frame) cancelAnimationFrame(frame)
    }
  }, [key])
  const restored = useRef('')
  useEffect(() => {
    if (!ready || restored.current === key) return
    restored.current = key
    const y = places.get(key)
    if (!y) return
    const frame = requestAnimationFrame(() => window.scrollTo(0, y))
    return () => cancelAnimationFrame(frame)
  }, [ready, key])
}

// --- films seen this visit ------------------------------------------------------------------------------

/** Films seen in any list this visit, by id. The server has no "one film" request, so the film page starts here. */
const movieMemory = new Map<number, Movie>()

export function rememberMovies(movies: Movie[]): void {
  for (const movie of movies) movieMemory.set(movie.id, movie)
}

export function rememberedMovie(id: number): Movie | null {
  return movieMemory.get(id) ?? null
}

/** Pages through `load` (500 at a time, the server's maximum) until `test` finds the film. */
function scan(load: (offset: number) => Promise<Page<Movie>>, id: number, offset = 0): Promise<Movie | null> {
  return load(offset).then((page) => {
    rememberMovies(page.items)
    const found = page.items.filter((movie) => movie.id === id)[0]
    if (found) return found
    if (!page.items.length || offset + page.items.length >= page.total) return null
    return scan(load, id, offset + page.items.length)
  })
}

/**
 * The film as the server lists it now (with today's resume position): its own category when it is
 * known, a search for its name when that is known, and the whole list as the last resort.
 */
export function findMovie(id: number, hint: { group?: string; name?: string }): Promise<Movie | null> {
  const byGroup = hint.group ? scan((offset) => api.movies({ group: hint.group, offset, limit: 500 }), id) : Promise.resolve(null)
  return byGroup
    .catch(() => null)
    .then((found) => {
      if (found) return found
      const name = hint.name || (movieMemory.get(id) ? movieMemory.get(id)!.name : '')
      if (name.length < 2) return null
      return api.search(name, 40).then((result) => {
        rememberMovies(result.movies)
        return result.movies.filter((movie) => movie.id === id)[0] ?? null
      }, () => null)
    })
    .then((found) => found ?? scan((offset) => api.movies({ offset, limit: 500 }), id))
}

// --- Listem ---------------------------------------------------------------------------------------------

/** Listem changes seen this visit, by "movie:12" or "series:7", so every row and page shows them at once. */
const listed = createStore<Record<string, boolean>>({})
let followingList = false

function followList(): void {
  if (followingList) return
  followingList = true
  session.on('favorites', (event) => {
    if (event.kind === 'live') return
    record(event.kind, event.id, event.on)
  })
  session.on('catalog', () => listed.set({}))
}

function record(kind: CatalogKind, id: string | number, on: boolean): void {
  const next = Object.assign({}, listed.get())
  next[`${kind}:${id}`] = on
  listed.set(next)
  forgetLists(`${kind}:list`)
}

/** Whether the film or series is on Listem now. */
export function useListed(kind: 'movie' | 'series', item: { id: number; favorite: boolean }): boolean {
  followList()
  const known = useStore(listed)
  const key = `${kind}:${item.id}`
  return Object.prototype.hasOwnProperty.call(known, key) ? known[key] : item.favorite
}

/** Every Listem change of this visit: Listem itself leaves out what was taken off it. */
export function useListChanges(): Record<string, boolean> {
  followList()
  return useStore(listed)
}

/** Adds or removes, shows it at once and says so; on failure the switch returns to what it was. */
export function toggleListed(kind: 'movie' | 'series', item: { id: number; name: string; favorite: boolean }): void {
  followList()
  const key = `${kind}:${item.id}`
  const known = listed.get()
  const before = Object.prototype.hasOwnProperty.call(known, key) ? known[key] : item.favorite
  record(kind, item.id, !before)
  api.setFavorite(kind, item.id, !before).then(
    (answer) => {
      record(kind, item.id, answer.on)
      toast(answer.on ? copy.listAdded(item.name) : copy.listRemoved(item.name))
    },
    (error: Error) => {
      record(kind, item.id, before)
      toast(error.message)
    },
  )
}

/** "Listeme ekle" / "Listemden çıkar" with the star. */
export function ListSwitch({ kind, item }: { kind: 'movie' | 'series'; item: { id: number; name: string; favorite: boolean } }) {
  const on = useListed(kind, item)
  return (
    <button type="button" className="lib-list-switch" aria-pressed={on} onClick={() => toggleListed(kind, item)}>
      <StarGlyph on={on} />
      <span>{on ? 'Listemden çıkar' : 'Listeme ekle'}</span>
    </button>
  )
}
