import type { HintRowProps, KeyCapProps } from '../app'
import './parts.css'

/** A key named in Turkish. Never "OK". */
export function KeyCap({ children }: KeyCapProps) {
  return <span className="cap">{children}</span>
}

/** At most three hints, each for what the focused element does. */
export function HintRow({ hints, left, top }: HintRowProps) {
  return (
    <div className="hint" style={{ left, top }}>
      {hints.slice(0, 3).map((hint) => (
        <span className="hint-item" key={hint.cap + hint.text}>
          <KeyCap>{hint.cap}</KeyCap>
          {hint.text}
        </span>
      ))}
    </div>
  )
}
