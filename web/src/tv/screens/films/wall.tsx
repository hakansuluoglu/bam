// The poster wall (DESIGN.md 6.9): the category drum on the left, six posters a row, the focused
// row centred on the band, and the film plate lifted over the focused poster. The films screen and
// the series screen both browse with it; what Tamam does and what the plate says come from the screen.
//
// Focus is a column (category drum or posters) and one index per list, read from keys with useKeys,
// as on the live screen. Rows above the focused one are clipped away; the next row shows under it.
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { copy } from '../../../shared/copy'
import { count } from '../../../shared/format'
import type { Group } from '../../../shared/types'
import { api, useFontsReady, useKeys, useScreenFocused, useServerEvent, useShell, type DrumRow, type Hint } from '../../app'
import { Band, Drum, HintRow, Plate, toast, useRowPlate, wheelNotches } from '../../ui'
import { libraryCopy } from './copy'
import { bandStep, plateStep } from './fit'
import { wantPosters } from './images'
import { ADDED, CONTINUE, LIST, type Library, type LibraryItem } from './library'
import { Poster } from './poster'
import './films.css'

/** The fixed grid: tiles 204 x 306, columns from x 455 at a 233 pitch, rows at a 388 pitch, the focused row at y 407. */
export const COLS = 6
const X0 = 455
const PITCH_X = 233
const ROW_TOP = 407
const PITCH_Y = 388
/** The posters are clipped at y 384 (rows above the focused one are not shown) and at x 431. */
const CLIP_LEFT = 431
const CLIP_TOP = 384
const ROW_MS = 160
/** Focus must rest this long before posters are asked for. */
const POSTER_REST_MS = 180
/** A list that takes longer than this to answer says so on the band. */
const LOADING_NOTE_MS = 400
/** How soon a category list that could not be fetched is asked again. */
const GROUPS_RETRY_MS = 5000

export interface Entry {
  key: string
  label: string
  glyph?: 'clock' | 'star'
  group?: Group
}

/** Kaldığın yerden, Listem, Yeni eklenenler, then the server's groups as received (hidden ones last). */
export function entriesOf(groups: Group[] | null): Entry[] {
  const out: Entry[] = [
    { key: CONTINUE, label: libraryCopy.continue, glyph: 'clock' },
    { key: LIST, label: libraryCopy.list, glyph: 'star' },
    { key: ADDED, label: libraryCopy.added },
  ]
  if (groups) {
    for (const g of groups) if (!g.hidden) out.push({ key: g.id, label: g.name, group: g })
    for (const g of groups) if (g.hidden) out.push({ key: g.id, label: g.name, group: g })
  }
  return out
}

export interface Description {
  /** Under the poster on the plate: year and running time, or what is left. */
  line: string[]
  /** The headline's facts row: genre, rating... */
  facts: string[]
  plot: string
  /** What Tamam does: "izle", "devam et", "bölümler". */
  okHint: string
}

function clamp(n: number, low: number, high: number): number {
  return n < low ? low : n > high ? high : n
}

/** The vertical offset a strip has right now, possibly half-way through a row change. */
function currentOffset(element: HTMLElement): number {
  const value = getComputedStyle(element).transform
  if (!value || value === 'none') return 0
  const parts = value.replace(/^matrix(3d)?\(|\)$/g, '').split(',')
  const n = parseFloat(parts.length === 16 ? parts[13] : parts[5])
  return n === n ? n : 0
}

let lastX = -1
let lastY = -1
/** Chrome also sends mousemove when content slides under a still pointer; focus follows only real moves. */
export function pointerMoved(event: { screenX: number; screenY: number }): boolean {
  if (event.screenX === lastX && event.screenY === lastY) return false
  lastX = event.screenX
  lastY = event.screenY
  return true
}

/** Title, facts, plot and counter of the focused item, always read in the same place. */
export function Headline({ title, facts, plot, count }: { title: string; facts: string[]; plot: string; count?: string }) {
  return (
    <>
      <div className="films-title" data-headline="title">{title}</div>
      {count ? <div className="films-counter">{count}</div> : null}
      {facts.length ? (
        <div className="films-facts">
          {facts.map((fact, i) => <span key={i}>{fact}</span>)}
        </div>
      ) : null}
      {plot ? <div className="films-plot">{plot}</div> : null}
    </>
  )
}

const noSubscribe = () => () => {}
const noVersion = () => 0

export interface WallProps<T extends LibraryItem> {
  library: Library<T>
  /** Opens on this category and item (back from the player, back from a series page). */
  startKey?: string
  startId?: number
  describe: (item: T) => Description
  /** Tamam on an item. The plate has already given under the press. */
  onOpen: (item: T, key: string, index: number) => void
  /** Hint for Tamam on a category: "filmler", "diziler". */
  categoryHint: string
}

interface Place {
  key: string
  index: number
  column: 'category' | 'grid'
}

function startingPlace<T extends LibraryItem>(library: Library<T>, startKey?: string, startId?: number): Place {
  const last = library.lastPlace
  const key = startKey || (last ? last.key : ADDED)
  const position = library.positionOf(key)
  let index = position ? position.index : 0
  if (startId !== undefined && !(position && position.id === startId)) {
    const at = library.list(key).findIndex((item) => item.id === startId)
    if (at >= 0) index = at
  }
  return { key, index, column: startKey ? 'grid' : last ? last.column : 'grid' }
}

export function Wall<T extends LibraryItem>({ library, startKey, startId, describe, onOpen, categoryHint }: WallProps<T>) {
  const start = useRef<Place | null>(null)
  if (!start.current) start.current = startingPlace(library, startKey, startId)
  const [groups, setGroups] = useState<Group[] | null>(library.cachedGroups())
  /** The category list could not be fetched (none known from before): asked again, and Tamam retries. */
  const [groupsFailed, setGroupsFailed] = useState(false)
  const [place, setPlace] = useState<Place>(start.current)
  const [still, setStill] = useState(false)
  const [pressed, setPressed] = useState(0)
  /** Back from the player: the item to land on once its list has answered (its place may have moved). */
  const [findId, setFindId] = useState<number | undefined>(startId)
  const lastPointedCategory = useRef<number | null>(null)

  const focused = useScreenFocused()
  const pointer = useShell().pointer
  const rowPlate = useRowPlate()
  const fontsReady = useFontsReady()

  // --- what is shown ------------------------------------------------------------------------------

  const entries = entriesOf(groups)
  let catIndex = -1
  for (let i = 0; i < entries.length; i++) if (entries[i].key === place.key) catIndex = i
  const waitingForGroups = catIndex < 0 && !groups
  if (catIndex < 0) catIndex = waitingForGroups ? 0 : 2
  const entry: Entry | undefined = waitingForGroups ? undefined : entries[catIndex]
  const key = entry ? entry.key : place.key
  const list = entry ? library.list(key) : null
  useSyncExternalStore(list ? list.subscribe : noSubscribe, list ? list.getVersion : noVersion)
  const total = list && list.ready ? list.total : 0
  const index = total ? clamp(place.index, 0, total - 1) : 0
  const item: T | undefined = list && total ? list.items[index] : undefined
  const row = Math.floor(index / COLS)
  const col = index % COLS
  const rows = Math.ceil(total / COLS)
  const failed = !!list && !!list.error && !item
  // Without the category list and with no film to show, the band says so and Tamam asks again.
  const groupsRetry = groupsFailed && !groups && !item

  // The column the plate can really be on: an empty, failed or unanswered list keeps it on the category.
  let column = place.column
  if (column === 'grid' && (!list || !list.ready || total === 0 || failed)) column = 'category'

  // --- loading --------------------------------------------------------------------------------------

  const fetchGroups = () => {
    setGroupsFailed(false)
    library.loadGroups().then(setGroups, () => setGroupsFailed(true))
  }

  useEffect(() => {
    // Continue watching and the list change while the viewer is away; the long lists do not.
    library.list(CONTINUE).stale = true
    library.list(LIST).stale = true
    library.home(true).catch(() => {})
    fetchGroups()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [library])

  useServerEvent('catalog', () => {
    library.dropAll()
    fetchGroups()
  })

  // As on the live screen: a failed category list is asked again every few seconds, and at once when
  // the event stream is back after a drop.
  useEffect(() => {
    if (!groupsFailed) return
    const timer = setTimeout(fetchGroups, GROUPS_RETRY_MS)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groupsFailed])
  useServerEvent('hello', () => {
    if (groupsFailed) fetchGroups()
  })

  useServerEvent('favorites', (event) => {
    if (event.kind !== library.kind) return
    library.setFavorite(Number(event.id), event.on)
    if (key === LIST) library.list(LIST).refresh()
  })

  // A list is fetched once the category drum has rested on it; one already known shows at once.
  const [restKey, setRestKey] = useState<string | null>(entry ? key : null)
  useEffect(() => {
    if (!entry || restKey === key) return
    const timer = setTimeout(() => setRestKey(key), list && list.ready ? 0 : 150)
    return () => clearTimeout(timer)
  }, [key, restKey, entry, list])
  useEffect(() => {
    if (list && restKey === key) list.ensure(index)
  }, [list, restKey, key, index])

  // Back from the player or a series page: land on that item, wherever the list now has it.
  useEffect(() => {
    if (findId === undefined || !list || !list.ready) return
    if (item && item.id === findId) {
      setFindId(undefined)
      return
    }
    const at = list.findIndex((candidate) => candidate.id === findId)
    if (at >= 0) {
      setStill(true)
      setPlace((p) => (p.key === key ? { key: p.key, index: at, column: p.column } : p))
      setFindId(undefined)
    } else if (!list.busy) setFindId(undefined)
  })

  const [slow, setSlow] = useState(false)
  const loading = !!entry && (!list || !list.ready) && !failed
  useEffect(() => {
    if (!loading) {
      setSlow(false)
      return
    }
    const timer = setTimeout(() => setSlow(true), LOADING_NOTE_MS)
    return () => clearTimeout(timer)
  }, [loading, key])

  // Where the viewer is, for the next visit and for each list.
  useEffect(() => {
    library.lastPlace = { key: place.key, column }
    if (item) library.rememberPosition(key, index, item.id)
  }, [library, place.key, column, key, index, item])

  // Posters for the rows on screen and the ones next to them, once focus rests: nearest first.
  const version = list ? list.version : 0
  useEffect(() => {
    if (!list || !total) return
    const timer = setTimeout(() => {
      const paths: string[] = []
      const add = (i: number) => {
        const it = i >= 0 && i < total ? list.items[i] : undefined
        if (it && it.poster) paths.push(it.poster)
      }
      add(index)
      for (const r of [0, 1, 2, -1]) for (let c = 0; c < COLS; c++) add((row + r) * COLS + c)
      wantPosters(paths)
    }, POSTER_REST_MS)
    return () => clearTimeout(timer)
  }, [list, key, index, row, total, version])

  // --- the row change: the whole grid slides, the plate stays on the line -------------------------------

  const stripRef = useRef<HTMLDivElement | null>(null)
  const previous = useRef<{ row: number; key: string }>({ row, key })
  const settle = useRef<ReturnType<typeof setTimeout> | null>(null)
  const listChanged = previous.current.key !== key
  useLayoutEffect(() => {
    const before = previous.current
    previous.current = { row, key }
    const strip = stripRef.current
    if (!strip || (before.row === row && before.key === key)) return
    if (settle.current) clearTimeout(settle.current)
    settle.current = null
    const delta = row - before.row
    if (before.key !== key || still || pointer || (delta !== 1 && delta !== -1)) {
      strip.style.transition = 'none'
      strip.style.transform = ''
      strip.style.willChange = ''
      return
    }
    // Rows are drawn around the new row; put them back where they were and let them slide to rest.
    let from = currentOffset(strip) + delta * PITCH_Y
    if (from > PITCH_Y) from = PITCH_Y
    if (from < -PITCH_Y) from = -PITCH_Y
    strip.style.transition = 'none'
    strip.style.transform = `translateY(${from}px)`
    strip.style.willChange = 'transform'
    void strip.offsetHeight
    strip.style.transition = `transform ${ROW_MS}ms cubic-bezier(.2,0,0,1)`
    strip.style.transform = 'translateY(0px)'
    settle.current = setTimeout(() => {
      settle.current = null
      strip.style.willChange = ''
    }, ROW_MS + 20)
  }, [row, key])
  useEffect(() => () => {
    if (settle.current) clearTimeout(settle.current)
  }, [])

  // --- actions ---------------------------------------------------------------------------------------------

  const moveTo = (next: Place, isStill: boolean) => {
    setStill(isStill)
    setPlace(next)
  }

  const selectCategory = (at: number, isStill: boolean) => {
    const target = entries[clamp(at, 0, entries.length - 1)]
    if (!target || target.key === key) return
    const position = library.positionOf(target.key)
    moveTo({ key: target.key, index: position ? position.index : 0, column: 'category' }, isStill)
  }

  const moveRow = (rowsBy: number, isStill: boolean) => {
    if (!total) return
    const target = clamp(row + rowsBy, 0, rows - 1)
    if (target === row) return
    moveTo({ key, index: Math.min(target * COLS + col, total - 1), column: 'grid' }, isStill)
  }

  const toGrid = () => {
    if (failed) {
      if (list) list.retry()
      return
    }
    // Pressed before the list answered: the plate goes onto the posters as soon as they arrive,
    // so the key is not lost (an empty answer keeps it on the category).
    if (total || (list && !list.ready)) moveTo({ key, index, column: 'grid' }, false)
  }

  const open = (target: T, at: number) => {
    setPressed((n) => n + 1)
    onOpen(target, key, at)
  }

  const toggleList = (target: T) => {
    api.setFavorite(library.kind, target.id).then(
      (answer) => {
        library.setFavorite(target.id, answer.on)
        if (key === LIST) library.list(LIST).refresh()
        toast(answer.on ? copy.listAdded(target.name) : copy.listRemoved(target.name))
      },
      (error: Error) => toast(error.message),
    )
  }

  useKeys((event) => {
    // A row plate under the pointer: the click acts, not a key that may come with it.
    if (rowPlate && event.key === 'ok') return true
    const isStill = event.repeat > 0
    switch (event.key) {
      case 'up':
      case 'down': {
        const by = event.key === 'down' ? 1 : -1
        if (column === 'category') selectCategory(catIndex + by, isStill)
        else moveRow(by, isStill)
        return true
      }
      case 'pageUp':
      case 'pageDown': {
        const by = event.key === 'pageDown' ? 5 : -5
        if (column === 'category') selectCategory(catIndex + by, true)
        else moveRow(by, true)
        return true
      }
      case 'left':
        if (column === 'grid') {
          if (col > 0) moveTo({ key, index: index - 1, column: 'grid' }, isStill)
          else moveTo({ key, index, column: 'category' }, false)
        }
        return true
      case 'right':
        if (column === 'category') toGrid()
        else if (col < COLS - 1 && index + 1 < total) moveTo({ key, index: index + 1, column: 'grid' }, isStill)
        return true
      case 'ok':
        if (column === 'category') {
          if (groupsRetry) fetchGroups()
          toGrid()
        } else if (item) open(item, index)
        return true
      case 'okLong':
        if (column === 'grid' && item) toggleList(item)
        return true
      case 'back':
        if (column === 'grid') {
          moveTo({ key, index, column: 'category' }, false)
          return true
        }
        return false
      default:
        return false
    }
  }, { longOk: true })

  // Leaving pointer mode: a category last pointed comes onto the band, with the plate.
  const wasPointer = useRef(pointer)
  useEffect(() => {
    const pointed = lastPointedCategory.current
    if (wasPointer.current && !pointer && pointed !== null) {
      lastPointedCategory.current = null
      const target = entries[pointed]
      if (target) {
        const position = library.positionOf(target.key)
        moveTo({ key: target.key, index: target.key === key ? index : position ? position.index : 0, column: 'category' }, true)
      }
    }
    wasPointer.current = pointer
    // Runs on the change of pointer mode only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pointer])

  // --- what is drawn ---------------------------------------------------------------------------------------

  const categoryRow = (i: number): DrumRow | null => {
    const e = entries[i]
    return e ? { key: e.key, label: e.label, glyph: e.glyph } : null
  }

  const tiles = []
  if (list && total) {
    for (let r = -1; r <= 2; r++) {
      const at = row + r
      if (at < 0 || at >= rows) continue
      for (let c = 0; c < COLS; c++) {
        const i = at * COLS + c
        if (i >= total) break
        const onLine = r === 0
        tiles.push(
          <div
            className="films-tile"
            key={i}
            data-i={i}
            style={{ left: X0 + c * PITCH_X - CLIP_LEFT, top: ROW_TOP + r * PITCH_Y - CLIP_TOP }}
            onMouseMove={(event) => {
              if (pointerMoved(event) && pointer && onLine && (column !== 'grid' || i !== index)) moveTo({ key, index: i, column: 'grid' }, true)
            }}
            onClick={() => {
              // One click plays the film under the pointer, on the line or not (DESIGN.md 5.3).
              const target = list.items[i]
              moveTo({ key, index: i, column: 'grid' }, true)
              if (target) open(target, i)
            }}
          >
            <Poster item={list.items[i]} size="tile" />
          </div>,
        )
      }
    }
  }

  const description = item ? describe(item) : null
  const platePlace = column === 'grid' && !!item
  const plateShown = focused && platePlace && !rowPlate
  const plateStill = still || pointer || listChanged

  let note: string | null = null
  if (entry && failed) note = (list && list.error && list.error.message) || copy.serverUnreachable
  else if (groupsRetry) note = copy.serverUnreachable
  else if (entry && list && list.ready && total === 0) {
    note = key === LIST ? libraryCopy.listEmpty(library.kind) : key === CONTINUE ? libraryCopy.continueEmpty(library.kind) : libraryCopy.empty(library.kind)
  } else if (loading && slow) note = libraryCopy.loading

  let hints: Hint[] = []
  if (column === 'grid' && item && description) {
    hints = [
      { cap: 'Tamam', text: description.okHint },
      { cap: 'Uzun bas', text: item.favorite ? libraryCopy.removeFromList : libraryCopy.addToList },
    ]
  } else if (column === 'category') {
    if (failed || groupsRetry) hints = [{ cap: 'Tamam', text: copy.retryHint }]
    else if (total) hints = [{ cap: 'Tamam', text: categoryHint }]
  }

  return (
    <>
      <Band />
      <div
        className="films-clip"
        onWheel={(event) => {
          const notches = wheelNotches(event)
          if (notches) moveRow(notches, true)
        }}
      >
        <div className="films-strip" ref={stripRef} data-row={row} data-rows={rows}>{tiles}</div>
      </div>
      <div className={`films-scrim${row + 1 < rows ? ' films-scrim--on' : ''}`} />

      <div className={entry ? `films-cats films-cats--plate${plateStep(entry.label, fontsReady)} films-cats--band${bandStep(entry.label, fontsReady)}` : 'films-cats'}>
        <Drum
          kind="category"
          count={waitingForGroups ? 0 : entries.length}
          row={categoryRow}
          index={catIndex}
          plateHere={focused && column === 'category'}
          still={still}
          listKey="categories"
          onPoint={(i) => {
            lastPointedCategory.current = i
          }}
          onPick={(i) => {
            if (i === catIndex) moveTo({ key, index, column: 'category' }, true)
            else selectCategory(i, true)
          }}
          onTurn={(by) => selectCategory(catIndex + by, true)}
        />
        {entry ? <Plate kind="group" name={entry.label} shown={focused && column === 'category'} still={still} onClick={() => toGrid()} /> : null}
      </div>

      {note ? <div className="films-note" data-note="">{note}</div> : null}

      {item && description ? (
        <Headline title={item.name} facts={description.facts} plot={description.plot} count={`${count(index + 1)} / ${count(total)}`} />
      ) : null}
      {focused && hints.length ? <HintRow hints={hints} left={455} top={320} /> : null}

      {item && description ? (
        <div
          className={`films-plate${plateShown ? '' : ' films-plate--off'}${plateStill ? ' films-plate--still' : ''}`}
          style={{ transform: `translateX(${col * PITCH_X}px)` }}
          data-plate="film"
          data-shown={plateShown ? '1' : '0'}
          data-id={item.id}
          onClick={() => open(item, index)}
        >
          <div className={pressed ? 'films-plate-face films-plate-face--bam' : 'films-plate-face'} key={pressed}>
            <div className="films-plate-poster"><Poster item={item} size="plate" /></div>
            <div className="films-plate-line">
              {description.line.map((part, i) => <span key={i}>{part}</span>)}
            </div>
          </div>
        </div>
      ) : null}
    </>
  )
}
