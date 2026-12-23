// The television's search screen (Ara). One field on the band, results turning below it: channels,
// then films, then series, as GET /api/search returns them. Five keys are enough: Tamam opens the
// television's own keyboard on the field, Aşağı goes into the results, Yukarı / Aşağı turn them,
// Tamam plays a channel or film (a series opens its page), Geri goes back to the field.
//
// The field and the results are one drum: row 0 is the field, so while a result is on the band the
// query sits one row above it and the plate never leaves the line. A column on the left names the
// section of the item on the band and marks where the other sections start.
//
// The household mostly searches by voice or from a phone, so the screen stays small: no history, no
// suggestions, the last query kept for the app's life and selected whole when the keyboard opens, so
// typing replaces it.
import { useEffect, useRef, useState } from 'react'
import { copy } from '../../../shared/copy'
import { playhead, versionCount } from '../../../shared/format'
import { reachability } from '../../../shared/reachable'
import type { Movie, SearchChannel, SearchResult, Series } from '../../../shared/types'
import {
  api, nav, player, session, useKeys, useOnAir, useScreenFocused, useShell, useStore,
  type DrumRow, type Hint, type ScreenProps,
} from '../../app'
import { Band, Drum, HintRow, Plate, useRowPlate } from '../../ui'
import { searchCopy } from './copy'
import './search.css'

type Item =
  | { kind: 'channel'; key: string; channel: SearchChannel }
  | { kind: 'movie'; key: string; movie: Movie }
  | { kind: 'series'; key: string; series: Series }

type Section = Item['kind']

/** Per kind; the server caps each list at this. */
const LIMIT = 12
const DEBOUNCE_MS = 220
const MIN_LETTERS = 2
/** The press ("bam") shows before the picture cuts in. */
const PRESS_MS = 90

/** Where the screen was, for the app's life: coming back from the player lands on the same row. */
let lastPlace: { query: string; index: number } = { query: '', index: 0 }

function itemsOf(result: SearchResult): Item[] {
  const out: Item[] = []
  for (const c of result.channels) out.push({ kind: 'channel', key: `c:${c.id}`, channel: c })
  for (const m of result.movies) out.push({ kind: 'movie', key: `m:${m.id}`, movie: m })
  for (const s of result.series) out.push({ kind: 'series', key: `s:${s.id}`, series: s })
  return out
}

function clamp(n: number, low: number, high: number): number {
  return n < low ? low : n > high ? high : n
}

export function SearchScreen({ params }: ScreenProps<'search'>) {
  const focused = useScreenFocused()
  const shell = useShell()
  const rowPlate = useRowPlate()
  const onAir = useOnAir()
  const reach = reachability(session)
  const lost = useStore(reach.lost)

  const startQuery = params.query !== undefined ? params.query : lastPlace.query
  const [query, setQuery] = useState(startQuery)
  const [typing, setTyping] = useState(false)
  const [index, setIndex] = useState(0)
  const [still, setStill] = useState(false)
  const [pressed, setPressed] = useState(0)
  const [found, setFound] = useState<{ query: string; items: Item[] } | null>(null)
  const [error, setError] = useState<Error | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)
  /** Only typing waits for the debounce; a query restored on entry is asked at once. */
  const typed = useRef(false)
  /** The row to return to once the restored query's results are in. */
  // Only a return from the player (the query comes back as a param) lands on a result; a fresh
  // entry keeps the last query but starts on the field.
  const pending = useRef(params.query !== undefined && params.query === lastPlace.query ? lastPlace.index : 0)
  const pointed = useRef<number | null>(null)

  const trimmed = query.trim()
  // The last answer stays while the next one is on its way, so the rows do not blink per letter.
  const items = trimmed.length >= MIN_LETTERS && found ? found.items : []
  const count = items.length + 1
  const item = index > 0 ? items[index - 1] : undefined
  const onAirId = onAir && onAir.item.kind === 'live' ? onAir.item.id : null

  // --- asking the server, debounced while letters arrive ------------------------------------------

  useEffect(() => {
    if (trimmed.length < MIN_LETTERS) {
      setFound(null)
      setError(null)
      return
    }
    let alive = true
    const timer = setTimeout(() => {
      api.search(trimmed, LIMIT).then(
        (result) => {
          if (!alive) return
          setError(null)
          setFound({ query: trimmed, items: itemsOf(result) })
        },
        (e: Error) => {
          if (alive) setError(e)
        },
      )
    }, typed.current ? DEBOUNCE_MS : 0)
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [trimmed])

  // A restored query lands on the row it was left on, once its results are in.
  useEffect(() => {
    if (!found || found.query !== trimmed || !pending.current) return
    setStill(true)
    setIndex(clamp(pending.current, 0, found.items.length))
    pending.current = 0
  }, [found, trimmed])

  // Fewer results than the row the plate was on (a refreshed catalogue): stay inside the list.
  useEffect(() => {
    if (index > items.length) setIndex(items.length)
  }, [index, items.length])

  useEffect(() => {
    lastPlace = { query, index }
  }, [query, index])

  // --- the field: the television's keyboard opens for a focused input --------------------------------

  const blur = () => {
    const input = inputRef.current
    if (input && document.activeElement === input) input.blur()
    setTyping(false)
  }

  const openKeyboard = () => {
    const input = inputRef.current
    if (!input) return
    input.focus()
    // The old query is selected whole, so the first letter typed replaces it.
    try {
      input.setSelectionRange(0, input.value.length)
    } catch {
      // Some input types refuse a selection; the caret then sits at the end.
    }
    setTyping(true)
  }

  // While focus is in the header's nav row (or the server is out of reach) the field must not hold
  // the keyboard: a focused input keeps Sol and Sağ from ever reaching the nav row.
  useEffect(() => {
    if (!focused || lost) blur()
  }, [focused, lost])

  // --- moving and acting --------------------------------------------------------------------------

  const moveTo = (next: number, held: boolean) => {
    setStill(held)
    setIndex(clamp(next, 0, count - 1))
  }

  const act = (at: number) => {
    if (at === 0) {
      openKeyboard()
      return
    }
    const target = items[at - 1]
    if (!target) return
    nav.remember('search', { query: trimmed })
    lastPlace = { query: trimmed, index: at }
    if (target.kind === 'series') {
      // The query goes along, so Geri on the series page comes back to this row (SeriesScreen).
      nav.go('series', { seriesId: target.series.id, query: trimmed })
      return
    }
    if (target.kind === 'channel') player.playChannel(target.channel, { variantId: target.channel.match })
    else player.playMovie(target.movie)
    setPressed((n) => n + 1)
    setTimeout(() => nav.go('player'), PRESS_MS)
  }

  useKeys(
    (event) => {
      if (typing) {
        // Inside the field only Tamam, Yukarı, Aşağı and Geri arrive here; letters stay in the field.
        if (event.key === 'ok' || event.key === 'down') {
          blur()
          if (items.length) moveTo(1, false)
          return true
        }
        if (event.key === 'up' || event.key === 'back') {
          blur()
          return true
        }
        return true
      }
      switch (event.key) {
        case 'ok':
          act(index)
          return true
        case 'down':
          if (index < count - 1) moveTo(index + 1, event.repeat > 0)
          return true
        case 'up':
          if (index > 0) moveTo(index - 1, event.repeat > 0)
          return index > 0 || event.repeat > 0
        case 'pageDown':
          moveTo(index + 5, true)
          return true
        case 'pageUp':
          moveTo(index - 5, true)
          return true
        case 'back':
          if (index > 0) {
            moveTo(0, true)
            return true
          }
          return false
        default:
          return false
      }
    },
    { active: !lost },
  )

  // Leaving pointer mode puts the last pointed row on the band.
  useEffect(() => {
    if (!shell.pointer && pointed.current !== null) {
      moveTo(pointed.current, true)
      pointed.current = null
    }
    // Only the end of pointer mode matters here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shell.pointer])

  // --- the server out of reach --------------------------------------------------------------------

  useKeys(
    (event) => {
      if (event.key === 'ok') {
        reach.retry()
        return true
      }
      return event.key !== 'back'
    },
    { active: lost },
  )

  if (lost) {
    return (
      <>
        <Band />
        <div className="search-line">{copy.serverUnreachable}</div>
        <div className="search-note"><div>{searchCopy.unreachableBody}</div></div>
        <HintRow hints={[{ cap: 'Tamam', text: searchCopy.retry }]} left={1128} top={964} />
      </>
    )
  }

  // --- rows ---------------------------------------------------------------------------------------

  const sectionOf = (i: number): Section | null => (i > 0 && items[i - 1] ? items[i - 1].kind : null)
  const bandSection = sectionOf(index)

  const resultRow = (i: number): DrumRow | null => {
    if (i === 0) return { key: 'field', label: trimmed ? searchCopy.quoted(trimmed) : searchCopy.placeholder, note: items.length ? searchCopy.results(items.length) : undefined }
    const it = items[i - 1]
    if (!it) return null
    if (it.kind === 'channel') {
      const open = it.channel.id === onAirId
      const n = it.channel.variants.length
      return { key: it.key, label: it.channel.name, lamp: open, note: open ? 'açık' : n > 1 ? versionCount(n) : undefined }
    }
    if (it.kind === 'movie') return { key: it.key, label: it.movie.name, note: it.movie.year || undefined }
    return { key: it.key, label: it.series.name, note: it.series.year || undefined }
  }

  // The section column: the first row of every other section carries its name. The section of the
  // item on the band is drawn on the band by the screen itself, so a step inside one section does
  // not cross-fade the same word.
  const sectionRow = (i: number): DrumRow | null => {
    const s = sectionOf(i)
    if (!s || i === index || s === bandSection || sectionOf(i - 1) === s) return null
    return { key: `section:${s}`, label: searchCopy.sections[s] }
  }

  // --- the plate ----------------------------------------------------------------------------------

  const fieldPlate = focused && index === 0
  let plate: { name: string; mark: { name: string; logo?: string }; sub?: string; counter?: string; onAir?: boolean } | null = null
  if (item && item.kind === 'channel') {
    const c = item.channel
    const opens = c.variants.filter((v) => v.id === c.match)[0] || c.variants.filter((v) => v.id === c.preferred)[0]
    plate = {
      name: c.name,
      mark: { name: c.name, logo: c.logo },
      sub: c.remark || c.country || undefined,
      counter: c.variants.length > 1 && opens ? opens.label : undefined,
      onAir: c.id === onAirId,
    }
  } else if (item && item.kind === 'movie') {
    const m = item.movie
    plate = { name: m.name, mark: { name: m.name, logo: m.poster }, sub: m.resume > 0 ? searchCopy.resumeAt(playhead(m.resume)) : m.genre || undefined, counter: m.year || undefined }
  } else if (item && item.kind === 'series') {
    const s = item.series
    plate = { name: s.name, mark: { name: s.name, logo: s.poster }, sub: s.genre || undefined, counter: s.year || undefined }
  }

  // --- under the band, when there is nothing to turn ----------------------------------------------------

  let note: string[] | null = null
  let noteStrong = false
  if (trimmed.length < MIN_LETTERS) note = searchCopy.help
  else if (error && !items.length) {
    note = [error.message || copy.serverUnreachable, searchCopy.retryLater]
    noteStrong = true
  } else if (found && found.query === trimmed && !items.length) {
    note = [searchCopy.noResults(trimmed), searchCopy.noResultsHint]
    noteStrong = true
  }

  let hints: Hint[] = []
  if (typing) hints = items.length ? [{ cap: 'Tamam', text: searchCopy.results_ }, { cap: 'Geri', text: searchCopy.closeKeyboard }] : [{ cap: 'Geri', text: searchCopy.closeKeyboard }]
  else if (index === 0) hints = items.length ? [{ cap: 'Tamam', text: searchCopy.type }, { cap: 'Aşağı', text: searchCopy.results_ }] : [{ cap: 'Tamam', text: searchCopy.type }]
  else if (item) {
    const action = item.kind === 'channel' ? searchCopy.open : item.kind === 'movie' ? searchCopy.watch : searchCopy.episodes
    hints = [{ cap: 'Tamam', text: action }, { cap: 'Geri', text: searchCopy.backToField }]
  }

  return (
    <>
      <Band />
      {bandSection ? <div className="search-section" key={bandSection}>{searchCopy.sections[bandSection]}</div> : null}
      <Drum kind="group" count={count} index={index} row={sectionRow} plateHere={false} still={still} listKey={found ? found.query : ''} />
      <Drum
        kind="channel"
        count={count}
        index={index}
        row={resultRow}
        plateHere={focused}
        still={still}
        listKey={found ? found.query : ''}
        onPoint={(i) => {
          if (i !== null) pointed.current = i
        }}
        onPick={(i) => {
          moveTo(i, true)
          act(i)
        }}
        onTurn={(rows) => moveTo(index + rows, true)}
      />

      <Plate kind="search" name="" shown={fieldPlate} onClick={openKeyboard} />
      <div className={fieldPlate && !rowPlate ? 'search-field' : 'search-field search-field--off'} data-search-field={typing ? 'typing' : 'idle'}>
        <input
          ref={inputRef}
          className="search-input"
          type="text"
          value={query}
          placeholder={searchCopy.placeholder}
          aria-label={searchCopy.placeholder}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          onChange={(event) => {
            typed.current = true
            pending.current = 0
            setQuery(event.target.value)
          }}
          onFocus={() => setTyping(true)}
          onBlur={() => setTyping(false)}
        />
        {items.length ? <div className="search-count">{searchCopy.results(items.length)}</div> : null}
      </div>

      {plate ? (
        <Plate
          kind="channel"
          name={plate.name}
          mark={plate.mark}
          sub={plate.sub}
          counter={plate.counter}
          onAir={plate.onAir}
          shown={focused && index > 0}
          still={still}
          pressed={pressed}
          onClick={() => act(index)}
        />
      ) : null}

      {note ? (
        <div className={noteStrong ? 'search-note search-note--strong' : 'search-note'} data-search-note="">
          {note.map((line) => <div key={line}>{line}</div>)}
        </div>
      ) : null}
      {focused ? <HintRow hints={hints} left={1128} top={964} /> : null}
    </>
  )
}
