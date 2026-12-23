import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { copy } from '../../shared/copy'
import { useFontsReady, type PlateKind, type PlateProps } from '../app'
import { ChannelMark } from './ChannelMark'
import { Lamp } from './Lamp'
import { ladderStep } from './ladder'
import { useRowPlate } from './pointer'
import './plate.css'

/** Where each plate sits (DESIGN.md 5.1). Top 484 and height 152 are the same for all. */
export const PLATE_BOXES: Record<PlateKind, { left: number; width: number }> = {
  channel: { left: 431, width: 660 },
  group: { left: 108, width: 312 },
  version: { left: 1104, width: 652 },
  star: { left: 1432, width: 392 },
  switcher: { left: 1288, width: 536 },
  search: { left: 431, width: 1393 },
}

const STAR_PATH = 'M20 4l4.9 10.6 11.6 1.3-8.6 7.9 2.4 11.4L20 29.4 9.7 35.2l2.4-11.4-8.6-7.9 11.6-1.3z'
const FADE_MS = 100

let fades = 0

function Body(props: PlateProps & { fontsReady: boolean }) {
  const { kind, name } = props
  if (kind === 'channel' || kind === 'switcher') {
    const step = ladderStep(name, kind, props.fontsReady)
    return (
      <>
        <div className="plate-mark"><ChannelMark name={props.mark ? props.mark.name : name} logo={props.mark ? props.mark.logo : undefined} size={112} tone="murekkep" /></div>
        <div className={`plate-name plate-name--${step}`}>{name}</div>
        {props.onAir ? (
          <div className="plate-sub plate-sub--onair"><Lamp size={30} /><span>{copy.onAir}</span></div>
        ) : props.sub ? (
          <div className="plate-sub">{props.sub}</div>
        ) : null}
        {props.counter ? <div className="plate-counter">{props.counter}</div> : null}
      </>
    )
  }
  if (kind === 'version') {
    return (
      <>
        <div className="plate-label">{props.onAir ? <Lamp size={30} /> : null}{name}</div>
        {props.figures ? (
          <>
            <div className="plate-fig plate-fig--1">{props.figures[0]}</div>
            <div className="plate-fig plate-fig--2">{props.figures[1]}</div>
            <div className="plate-fig plate-fig--3">{props.figures[2]}</div>
          </>
        ) : props.figuresNote ? (
          <div className="plate-fig plate-fig--1">{props.figuresNote}</div>
        ) : null}
      </>
    )
  }
  if (kind === 'star') {
    return (
      <>
        <svg className="plate-star" viewBox="0 0 40 40" aria-hidden="true">
          <path d={STAR_PATH} fill={props.starred ? '#0A1D21' : 'none'} stroke="#0A1D21" strokeWidth="3" strokeLinejoin="round" />
        </svg>
        <div className="plate-action">{name}</div>
      </>
    )
  }
  if (kind === 'search') return <div className="plate-query">{name}</div>
  if (kind === 'group') return <div className={`plate-title plate-title--${ladderStep(name, 'group', props.fontsReady)}`}>{name}</div>
  return <div className="plate-title">{name}</div>
}

/**
 * The plate: the one focused thing on the screen, always on the line. A screen keeps one Plate per
 * column mounted and switches `shown`, so a change of column is a 100 ms cross-fade of two
 * pre-sized plates. A change of item inside a column cross-fades the content, never the slab.
 * While a row plate sits under the pointer (pointer mode) every band plate steps aside.
 */
export function Plate(props: PlateProps) {
  const { kind, name, shown = true, still } = props
  const fontsReady = useFontsReady()
  const rowPlate = useRowPlate()
  const box = PLATE_BOXES[kind]
  const visible = shown && !rowPlate
  const body: ReactNode = <Body {...props} fontsReady={fontsReady} />
  const contentKey = `${kind}|${name}`

  // The content drawn last, so a change of item can fade it out over the new one.
  const last = useRef<{ key: string; body: ReactNode }>({ key: contentKey, body })
  const [leaving, setLeaving] = useState<{ n: number; body: ReactNode } | null>(null)
  const fadeTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useLayoutEffect(() => {
    const before = last.current
    last.current = { key: contentKey, body }
    if (before.key === contentKey) return
    if (fadeTimer.current) clearTimeout(fadeTimer.current)
    fadeTimer.current = null
    if (still || !visible) {
      setLeaving(null)
      return
    }
    setLeaving({ n: ++fades, body: before.body })
    fadeTimer.current = setTimeout(() => {
      fadeTimer.current = null
      setLeaving(null)
    }, FADE_MS)
  })

  useEffect(() => () => {
    if (fadeTimer.current) clearTimeout(fadeTimer.current)
  }, [])

  return (
    <div
      className={`plate plate--${kind}${visible ? '' : ' plate--off'}`}
      style={{ left: box.left, width: box.width }}
      data-plate={kind}
      data-shown={visible ? '1' : '0'}
      onClick={props.onClick}
    >
      {/* Re-created when `pressed` changes, which restarts the press animation. */}
      <div className={props.pressed ? 'plate-face plate-face--bam' : 'plate-face'} key={props.pressed ?? 0}>
        {leaving ? <div className="plate-body plate-body--out" key={`out-${leaving.n}`}>{leaving.body}</div> : null}
        <div className={leaving ? 'plate-body plate-body--in' : 'plate-body'} key={contentKey}>{body}</div>
      </div>
    </div>
  )
}
