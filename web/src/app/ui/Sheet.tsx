// A sheet from the bottom edge for one short choice (the versions, "Televizyon kapalı görünüyor").
// Opaque kadran over a murekkep scrim; it slides in with a transform and closes on the scrim, its
// close word, Esc or Back.
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useFitStep } from './fit'
import './ui.css'

export interface SheetProps {
  open: boolean
  onClose: () => void
  /** The heading: what the choice is about ("BeIN Spor 1"). */
  title: string
  /** The close word in the head: "Kapat" unless said otherwise; null for a sheet that has none (SPEC 4.9). */
  close?: string | null
  children: ReactNode
}

const CLOSE_MS = 120

/** The title on the ladder (SPEC 4.7): semi-expanded, then condensed, then condensed on two lines. */
function Title({ text }: { text: string }) {
  const [ref, step] = useFitStep<HTMLHeadingElement>(text, 3)
  return (
    <h2 ref={ref} className={`ui-sheet-title ui-sheet-title--${step}`}>
      {text}
    </h2>
  )
}

export function Sheet({ open, onClose, title, close = 'Kapat', children }: SheetProps) {
  // Kept mounted for the closing motion; `shown` drives the transform.
  const [mounted, setMounted] = useState(open)
  const [shown, setShown] = useState(false)
  const panel = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    if (open) {
      setMounted(true)
      const frame = requestAnimationFrame(() => requestAnimationFrame(() => setShown(true)))
      return () => cancelAnimationFrame(frame)
    }
    setShown(false)
    const timer = setTimeout(() => setMounted(false), CLOSE_MS)
    return () => clearTimeout(timer)
  }, [open])
  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    panel.current?.focus()
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])
  if (!mounted) return null
  return (
    <div className={shown ? 'ui-sheet-wrap ui-sheet-wrap--shown' : 'ui-sheet-wrap'}>
      <div className="ui-sheet-scrim" onClick={onClose} aria-hidden="true" />
      <div className="ui-sheet" role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} ref={panel}>
        <div className="ui-sheet-head">
          <Title text={title} />
          {close ? (
            <button type="button" className="ui-sheet-close" onClick={onClose}>
              {close}
            </button>
          ) : null}
        </div>
        <div className="ui-sheet-body">{children}</div>
      </div>
    </div>
  )
}
