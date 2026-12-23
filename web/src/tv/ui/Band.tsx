import type { BandProps } from '../app'
import './parts.css'

/** The line: top 500, height 120, on every screen that has one. */
export function Band({ left = 0, width = 1920, children }: BandProps) {
  return <div className="band" style={{ left, width }}>{children}</div>
}
