// "Küçült" (SPEC 6.1, 6.4): the player and the Kumanda layer fold back into the on-air strip, the
// way they were opened (the back gesture does the same).
import { nav } from '../core'
import { MinimizeGlyph } from './glyphs'
import './ui.css'

export function Minimize() {
  return (
    <button type="button" className="ui-min" onClick={() => nav.back()}>
      <MinimizeGlyph />
      Küçült
    </button>
  )
}
