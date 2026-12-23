import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useStore } from '../../shared/react'
import { useFontsReady, useShell, type DrumKind, type DrumProps, type DrumRow } from '../app'
import { ladderStep, rowStep, textWidth } from './ladder'
import { Lamp } from './Lamp'
import { claimRowPlate, pointerMoved, releaseRowPlate, rowPlateStore, wheelNotches } from './pointer'
import './drum.css'

interface Geometry {
  /** x of the row text. The glyph gutter starts 36 px before it. */
  left: number
  width: number
  pitch: number
  above: number
  below: number
  /** y of the centre of the first row above and below the band. */
  firstAbove: number
  firstBelow: number
  /** Edge scrims: x, width, height, and the y where the top and bottom scrim start. */
  scrim: { left: number; width: number; height: number; top: number; bottom: number }
  /** The row plate of pointer mode (DESIGN.md 5.3), centred on the pointed row. */
  plate: { left: number; width: number; height: number }
}

const WIDE = { pitch: 72, above: 5, below: 5, firstAbove: 440, firstBelow: 680 }

/** Rows, pitch and columns of every drum (DESIGN.md section 4, 5.3 and 6.1). */
export const DRUM_GEOMETRY: Record<DrumKind, Geometry> = {
  group: { ...WIDE, left: 132, width: 288, scrim: { left: 96, width: 330, height: 110, top: 116, bottom: 916 }, plate: { left: 108, width: 312, height: 96 } },
  category: { ...WIDE, left: 132, width: 288, scrim: { left: 96, width: 330, height: 110, top: 116, bottom: 916 }, plate: { left: 108, width: 312, height: 96 } },
  channel: { ...WIDE, left: 455, width: 612, scrim: { left: 431, width: 660, height: 110, top: 116, bottom: 916 }, plate: { left: 431, width: 660, height: 96 } },
  version: {
    pitch: 56, above: 2, below: 5, firstAbove: 442, firstBelow: 678, left: 1128, width: 696,
    scrim: { left: 1104, width: 816, height: 66, top: 348, bottom: 870 }, plate: { left: 1104, width: 652, height: 80 },
  },
  switcher: { ...WIDE, below: 4, left: 1424, width: 400, scrim: { left: 1376, width: 544, height: 96, top: 116, bottom: 844 }, plate: { left: 1288, width: 536, height: 96 } },
}

const GUTTER = 36
const BAND_CENTRE = 560
const STEP_MS = 140
const LABEL_FADE_MS = 100

let drumIds = 0

/** Where the strips are clipped: rows above end 24 over the band (476), rows below start 24 under it (644). */
function clips(g: Geometry) {
  return {
    above: { top: g.firstAbove - g.pitch / 2 - (g.above - 1) * g.pitch, height: g.above * g.pitch },
    below: { top: g.firstBelow - g.pitch / 2, height: g.below * g.pitch },
  }
}

/** Centre y of the row `offset` rows from the band (0 = on the band). */
function rowCentre(g: Geometry, offset: number): number {
  if (offset === 0) return BAND_CENTRE
  return offset < 0 ? g.firstAbove + (offset + 1) * g.pitch : g.firstBelow + (offset - 1) * g.pitch
}

/** The vertical offset a strip has right now, possibly half-way through a turn. */
function currentOffset(element: HTMLElement): number {
  const value = getComputedStyle(element).transform
  if (!value || value === 'none') return 0
  const parts = value.replace(/^matrix(3d)?\(|\)$/g, '').split(',')
  // matrix(a, b, c, d, tx, ty) or matrix3d(..., tx, ty, tz, 1)
  const n = parseFloat(parts.length === 16 ? parts[13] : parts[5])
  return n === n ? n : 0
}

const STAR = 'M13 1.5l3.4 7.4 8.1.9-6 5.5 1.7 8-7.2-4.1-7.2 4.1 1.7-8-6-5.5 8.1-.9z'

function Glyph({ row, digits }: { row: DrumRow; digits: boolean }) {
  if (row.lamp) return <span className="drum-lamp"><Lamp size={16} /></span>
  if (digits && row.digit !== undefined) return <span className="drum-digit">{row.digit}</span>
  if (row.glyph === 'star') {
    return <svg className="drum-glyph" viewBox="0 0 26 26" aria-hidden="true"><path fill="currentColor" d={STAR} /></svg>
  }
  if (row.glyph === 'clock') {
    return <svg className="drum-glyph" viewBox="0 0 26 26" aria-hidden="true"><circle cx="13" cy="13" r="10.5" fill="none" stroke="currentColor" strokeWidth="3" /><path d="M13 6.5V13l4.5 3" fill="none" stroke="currentColor" strokeWidth="3" /></svg>
  }
  return null
}

function Figures({ row, prefix }: { row: DrumRow; prefix: string }) {
  if (row.figures) {
    return (
      <>
        <span className={`${prefix} ${prefix}--1`}>{row.figures[0]}</span>
        <span className={`${prefix} ${prefix}--2`}>{row.figures[1]}</span>
        <span className={`${prefix} ${prefix}--3`}>{row.figures[2]}</span>
      </>
    )
  }
  return row.figuresNote ? <span className={`${prefix} ${prefix}--1`}>{row.figuresNote}</span> : null
}

/** DESIGN.md 6.8: a switcher row is 400 wide; its name ends 16 before the right-aligned note. */
const SWITCHER_ROW = 400
const NOTE_GAP = 16
/** Room kept for a note until the fonts are loaded and it can be measured. */
const NOTE_GUESS = 130

/**
 * The name of a channel row in the switcher (DESIGN.md 3 and 6.8): as wide as the row leaves it,
 * 34 normal, then 34 condensed, then the ellipsis, so numbered channels keep their number.
 * The versions view's rows (figures) keep their own column.
 */
function switcherFit(row: DrumRow, fontsReady: boolean): { width: number; step: number } | undefined {
  if (row.figures || row.figuresNote) return undefined
  const note = !row.note ? 0 : fontsReady ? Math.ceil(textWidth(row.note, '500 24px "Archivo"')) : NOTE_GUESS
  const width = SWITCHER_ROW - (note ? note + NOTE_GAP : 0)
  return { width, step: rowStep(row.label, width, fontsReady) }
}

/** `step`: the version ladder step of the label on the band (1 is full width). `fit`: a switcher row's name box. */
function RowContent({ row, digits, step = 1, fit }: { row: DrumRow; digits: boolean; step?: number; fit?: { width: number; step: number } }) {
  const labelStep = fit ? fit.step : step
  return (
    <>
      <Glyph row={row} digits={digits} />
      <span className={labelStep > 1 ? `drum-label drum-label--${labelStep}` : 'drum-label'} style={fit ? { maxWidth: fit.width } : undefined}>{row.label}</span>
      <Figures row={row} prefix="drum-fig" />
      {row.note ? <span className="drum-note">{row.note}</span> : null}
    </>
  )
}

/** The plate of pointer mode: on the row under the pointer, with the band plate's fill, radius and ink. */
function RowPlate({ kind, g, row, offset, onClick }: { kind: DrumKind; g: Geometry; row: DrumRow; offset: number; onClick?: () => void }) {
  const fontsReady = useFontsReady()
  let body: ReactNode
  if (kind === 'version') {
    const step = ladderStep(row.label, 'versionRowPlate', fontsReady)
    body = (
      <>
        <span className={step > 1 ? `drum-rp-label drum-rp-label--${step}` : 'drum-rp-label'}>{row.label}</span>
        <Figures row={row} prefix="drum-rp-fig" />
      </>
    )
  } else if (kind === 'channel' || kind === 'switcher') {
    body = (
      <>
        <span className="drum-rp-name">{row.label}</span>
        {row.note ? <span className="drum-rp-note">{row.lamp ? <Lamp size={30} /> : null}{row.note}</span> : null}
      </>
    )
  } else {
    body = <span className="drum-rp-title">{row.label}</span>
  }
  const top = rowCentre(g, offset) - g.plate.height / 2
  return (
    <div
      className={`drum-rp drum-rp--${kind}`}
      data-plate="row"
      style={{ left: g.plate.left, top, width: g.plate.width, height: g.plate.height, lineHeight: `${g.plate.height}px` }}
      onClick={onClick}
    >
      {body}
    </div>
  )
}

/**
 * A non-wrapping list that turns through the band (DESIGN.md 6.1). Two strips (rows above, rows
 * below), each clipped to its area and holding the visible rows plus one overscan row at each end,
 * so the DOM keeps the same small size whatever the length of the list. The item on the band is
 * its own element, or the screen's plate. A turn slides both strips as a whole in 140 ms; held keys,
 * the wheel, pointer jumps and a new list (`listKey`) move without a transition.
 */
export function Drum({ kind, count, row, index, plateHere, still, listKey, onPoint, onPick, onTurn }: DrumProps) {
  const g = DRUM_GEOMETRY[kind]
  const clip = clips(g)
  const shell = useShell()
  // Favourite numbers stay hidden until the remote has proved it sends digits.
  const digits = shell.digitsSeen
  const pointer = shell.pointer
  const fontsReady = useFontsReady()
  const bandStep = (r: DrumRow) => (kind === 'version' ? ladderStep(r.label, 'versionBand', fontsReady) : 1)
  const rowPlateOwner = useStore(rowPlateStore).owner
  const id = useRef(0)
  if (!id.current) id.current = ++drumIds
  const [pointed, setPointed] = useState<number | null>(null)
  const [leaving, setLeaving] = useState<{ n: number; row: DrumRow } | null>(null)
  const aboveRef = useRef<HTMLDivElement | null>(null)
  const belowRef = useRef<HTMLDivElement | null>(null)
  const timers = useRef<{ settle: ReturnType<typeof setTimeout> | null; fade: ReturnType<typeof setTimeout> | null }>({ settle: null, fade: null })

  const onBand = index >= 0 && index < count ? row(index) : null
  const previous = useRef<{ index: number; listKey: string | undefined; band: DrumRow | null }>({ index, listKey, band: onBand })
  // The band item is drawn here when the plate is elsewhere, or while a row plate has the plate's place.
  const drawBand = !plateHere || rowPlateOwner !== null

  useLayoutEffect(() => {
    const before = previous.current
    previous.current = { index, listKey, band: onBand }
    const delta = index - before.index
    const sameList = before.listKey === listKey
    if (delta === 0 && sameList) return
    // The rows moved under a still pointer (a click, the wheel, a new list): the row it pointed at is
    // somewhere else now. No row plate until the pointer really moves again, and the screen forgets it.
    if (pointed !== null) {
      setPointed(null)
      releaseRowPlate(id.current)
      if (onPoint) onPoint(null)
    }
    const strips = [aboveRef.current, belowRef.current].filter((el): el is HTMLDivElement => !!el)
    const t = timers.current
    if (t.settle) clearTimeout(t.settle)
    t.settle = null
    const turn = sameList && !still && !pointer && (delta === 1 || delta === -1)
    if (!turn) {
      for (const el of strips) {
        el.style.transition = 'none'
        el.style.transform = ''
        el.style.willChange = ''
      }
      setLeaving(null)
      return
    }
    // The rows were just drawn around the new index. Put them back where they were (or where an
    // unfinished turn has them now) and let them slide to rest. Capped at one row, so the overscan
    // row always covers the strip's edge.
    let start = (strips.length ? currentOffset(strips[0]) : 0) + delta * g.pitch
    if (start > g.pitch) start = g.pitch
    if (start < -g.pitch) start = -g.pitch
    for (const el of strips) {
      el.style.transition = 'none'
      el.style.transform = `translateY(${start}px)`
      el.style.willChange = 'transform'
    }
    if (strips.length) void strips[0].offsetHeight
    for (const el of strips) {
      el.style.transition = `transform ${STEP_MS}ms cubic-bezier(.2,0,0,1)`
      el.style.transform = 'translateY(0px)'
    }
    t.settle = setTimeout(() => {
      t.settle = null
      for (const el of strips) el.style.willChange = ''
    }, STEP_MS + 20)
    // Without the plate here, the label on the band cross-fades from the old item to the new one.
    if (drawBand && before.band) {
      setLeaving({ n: before.index, row: before.band })
      if (t.fade) clearTimeout(t.fade)
      t.fade = setTimeout(() => {
        t.fade = null
        setLeaving(null)
      }, LABEL_FADE_MS)
    }
    // Only the index and the list decide whether this is a turn.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index, listKey])

  useEffect(() => () => {
    const t = timers.current
    if (t.settle) clearTimeout(t.settle)
    if (t.fade) clearTimeout(t.fade)
    releaseRowPlate(id.current)
  }, [])

  // Leaving pointer mode takes the row plate away; the screen puts the last pointed item on the band.
  useEffect(() => {
    if (!pointer && pointed !== null) {
      setPointed(null)
      releaseRowPlate(id.current)
    }
  }, [pointer, pointed])

  const point = (i: number | null) => {
    if (i === pointed) return
    setPointed(i)
    if (i === null) releaseRowPlate(id.current)
    else claimRowPlate(id.current)
    if (onPoint) onPoint(i)
  }
  const move = (i: number) => (event: { screenX: number; screenY: number }) => {
    if (pointerMoved(event)) point(i)
  }

  const rowElement = (i: number, top: number) => {
    const item = row(i)
    return (
      <div className="drum-row" key={i} data-i={i} style={{ top }} onMouseMove={move(i)} onClick={onPick ? () => onPick(i) : undefined}>
        {item ? <RowContent row={item} digits={digits} fit={kind === 'switcher' ? switcherFit(item, fontsReady) : undefined} /> : null}
      </div>
    )
  }

  // Inside a strip a row sits at its distance from the band. The band item itself is the overscan
  // row on the band side: hidden by the clip at rest, seen leaving the band during a turn.
  const above = []
  for (let k = g.above + 1; k >= 0; k--) {
    const i = index - k
    if (i >= 0 && i < count) above.push(rowElement(i, (g.above - k) * g.pitch))
  }
  const below = []
  for (let k = 0; k <= g.below + 1; k++) {
    const i = index + k
    if (i >= 0 && i < count) below.push(rowElement(i, (k - 1) * g.pitch))
  }

  const moreAbove = index - g.above > 0
  const moreBelow = index + g.below < count - 1
  const stripLeft = g.left - GUTTER
  const stripWidth = g.width + GUTTER
  const offset = pointed !== null ? pointed - index : 0
  const pointedRow =
    pointer && pointed !== null && pointed >= 0 && pointed < count && (offset < 0 ? -offset <= g.above : offset <= g.below) ? row(pointed) : null

  return (
    <div
      className={`drum drum--${kind}`}
      data-drum={kind}
      data-index={index}
      data-count={count}
      onMouseLeave={() => point(null)}
      onWheel={onTurn ? (event) => {
        const notches = wheelNotches(event)
        if (notches) onTurn(notches * 3)
      } : undefined}
    >
      <div className="drum-clip" style={{ left: stripLeft, top: clip.above.top, width: stripWidth, height: clip.above.height }}>
        <div className="drum-strip" ref={aboveRef}>{above}</div>
      </div>
      <div className="drum-clip" style={{ left: stripLeft, top: clip.below.top, width: stripWidth, height: clip.below.height }}>
        <div className="drum-strip" ref={belowRef}>{below}</div>
      </div>
      {drawBand && leaving ? (
        <div className="drum-on drum-on--out" key={`out-${leaving.n}`} style={{ left: stripLeft, width: stripWidth }}>
          <RowContent row={leaving.row} digits={digits} step={bandStep(leaving.row)} />
        </div>
      ) : null}
      {drawBand && onBand ? (
        <div
          className={leaving ? 'drum-on drum-on--in' : 'drum-on'}
          key={`on-${index}`}
          data-i={index}
          style={{ left: stripLeft, width: stripWidth }}
          onMouseMove={move(index)}
          onClick={onPick ? () => onPick(index) : undefined}
        >
          <RowContent row={onBand} digits={digits} step={bandStep(onBand)} />
        </div>
      ) : null}
      <div
        className={`drum-scrim drum-scrim--top${moreAbove ? ' drum-scrim--on' : ''}`}
        style={{ left: g.scrim.left, top: g.scrim.top, width: g.scrim.width, height: g.scrim.height }}
      />
      <div
        className={`drum-scrim drum-scrim--bottom${moreBelow ? ' drum-scrim--on' : ''}`}
        style={{ left: g.scrim.left, top: g.scrim.bottom, width: g.scrim.width, height: g.scrim.height }}
      />
      {pointedRow ? (
        <RowPlate kind={kind} g={g} row={pointedRow} offset={offset} onClick={onPick && pointed !== null ? () => onPick(pointed) : undefined} />
      ) : null}
    </div>
  )
}
