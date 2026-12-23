import type { LampProps } from '../app'
import './parts.css'

/** The lamp: this is on air now. Always next to a channel name or the word "açık". */
export function Lamp({ size }: LampProps) {
  if (size === 30) return <span className="lamp-socket"><span className="lamp" /></span>
  return <span className="lamp" />
}
