// The setup page's one layout (DESIGN.md 8 and the desktop scale of section 3): wordmark, heading,
// the plate on a full-width band, then the body and a note. Every step of the page uses it, so the
// band stays at the same height while the words around it change, the way the television keeps
// its line still and turns the lists through it.
import { useEffect, useRef, type FormEvent, type ReactNode } from 'react'

export interface FrameProps {
  title: string
  /** What sits on the plate: the field and its button, or a fact and the next action. */
  plate: ReactNode
  /** The plate is a form: Enter in a field submits. */
  onSubmit?: () => void
  /** field: one input and its buttons. fields: two labelled inputs and a button. info: a fact and the next action. */
  plateKind?: 'field' | 'fields' | 'info'
  children?: ReactNode
  /** Changes of this key move keyboard and screen-reader focus to the heading. */
  focusKey?: string
}

export function Frame({ title, plate, onSubmit, plateKind = 'field', children, focusKey }: FrameProps) {
  const heading = useRef<HTMLHeadingElement | null>(null)
  const first = useRef(true)
  useEffect(() => {
    // The first view keeps the browser's own focus (the field may want it); later views announce themselves.
    if (first.current) {
      first.current = false
      return
    }
    heading.current?.focus({ preventScroll: true })
  }, [focusKey])
  const plateClass = `setup-plate setup-plate--${plateKind}`
  return (
    <div className="setup">
      <span className="setup-wordmark">Bam</span>
      <div className="setup-head">
        <h1 className="setup-title" ref={heading} tabIndex={-1}>
          {title}
        </h1>
      </div>
      <div className="setup-line">
        {onSubmit ? (
          <form
            className={plateClass}
            noValidate
            onSubmit={(event: FormEvent) => {
              event.preventDefault()
              onSubmit()
            }}
          >
            {plate}
          </form>
        ) : (
          <div className={plateClass}>{plate}</div>
        )}
      </div>
      <div className="setup-body">{children}</div>
    </div>
  )
}

/** A fact on the plate: a small label over one line of value. */
export function PlateFact({ label, value, aside }: { label: string; value: string; aside?: string }) {
  return (
    <div className="setup-fact">
      <span className="setup-label">{label}</span>
      <span className="setup-value">{value}</span>
      {aside ? <span className="setup-aside">{aside}</span> : null}
    </div>
  )
}

/** The plate's buttons: solid is the next step, outline the way back. */
export function PlateButton({
  kind = 'solid',
  children,
  onClick,
  submit = false,
  busy = false,
  disabled = false,
}: {
  kind?: 'solid' | 'outline'
  children: ReactNode
  onClick?: () => void
  submit?: boolean
  busy?: boolean
  disabled?: boolean
}) {
  return (
    <button
      type={submit ? 'submit' : 'button'}
      className={`setup-btn setup-btn--${kind}`}
      onClick={busy || disabled ? undefined : onClick}
      aria-busy={busy ? true : undefined}
      disabled={disabled}
    >
      {children}
    </button>
  )
}

/** The body sentence. `say` marks one the person must read now: a refusal, an answer, a warning. */
export function Say({ children, say = false, live = false }: { children: ReactNode; say?: boolean; live?: boolean }) {
  return (
    <p className={say ? 'setup-text setup-text--say' : 'setup-text'} aria-live={live ? 'polite' : undefined}>
      {children}
    </p>
  )
}

export function Note({ children }: { children: ReactNode }) {
  return <p className="setup-note">{children}</p>
}

/** A row of quieter actions under the body. */
export function Acts({ children }: { children: ReactNode }) {
  return <div className="setup-acts">{children}</div>
}

export function Act({ children, onClick, busy = false }: { children: ReactNode; onClick: () => void; busy?: boolean }) {
  return (
    <button type="button" className="setup-act" onClick={busy ? undefined : onClick} aria-busy={busy ? true : undefined}>
      {children}
    </button>
  )
}

// Marks of the install steps. Drawn in the colour of the words beside them, and each a different
// shape, so the state never rests on colour.

export function DoneMark() {
  return (
    <svg className="setup-mark" width="22" height="22" viewBox="0 0 22 22" aria-hidden="true">
      <path d="M4.5 11.5l4.2 4.2 8.8-9.4" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

export function FailedMark() {
  return (
    <svg className="setup-mark" width="22" height="22" viewBox="0 0 22 22" aria-hidden="true">
      <path d="M6 6l10 10M16 6L6 16" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" />
    </svg>
  )
}

export function SkippedMark() {
  return (
    <svg className="setup-mark" width="22" height="22" viewBox="0 0 22 22" aria-hidden="true">
      <path d="M6 11h10" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" />
    </svg>
  )
}

/** The step that runs now: a solid block, the plate's shape in small. */
export function RunningMark() {
  return <span className="setup-mark setup-mark--now" aria-hidden="true" />
}
