// The transport keys under the thumb (SPEC 6.1, 6.4; DESIGN.md 6.11): fixed at the bottom of the
// player and of the Kumanda layer, faces 70 x 56 on bant with the label under them; a pair shares an
// edge 2 apart. A key that cannot act on what is on air is at .4 and inert.
import type { ReactNode } from 'react'
import './ui.css'

export function Key({ label, onPress, enabled = true, children }: { label: string; onPress: () => void; enabled?: boolean; children: ReactNode }) {
  return (
    <button type="button" className="ui-key" disabled={!enabled} onClick={enabled ? onPress : undefined}>
      <span className="ui-key-face">{children}</span>
      <span className="ui-key-label">{label}</span>
    </button>
  )
}

export function KeyPair({ children }: { children: ReactNode }) {
  return <span className="ui-pair">{children}</span>
}

/** The row of keys; `idle` when nothing is on air (every key inert). */
export function Keys({ label, idle = false, children }: { label: string; idle?: boolean; children: ReactNode }) {
  return (
    <div className={idle ? 'ui-keys ui-keys--idle' : 'ui-keys'} role="group" aria-label={label}>
      {children}
    </div>
  )
}
