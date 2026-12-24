// Who has the stream now (DESIGN.md 9), said the same way by the player's taken row and by the
// shell's toast when the stream went elsewhere under a browse screen.
import { copy } from '../../shared/copy'
import type { Device, PlayItem, StreamRef } from '../../shared/types'

/** The taken state when nothing tells which screen has the stream now. */
export const takenSomewhere = 'Yayın başka ekrana geçti'

/** What an item is called in a sentence: an episode and a channel's version keep their label ("S01 B03", "RAW"). */
function titleOf(item: PlayItem): string {
  const labelled = !!item.label && (item.kind === 'episode' || (item.kind === 'live' && item.label !== 'Standart'))
  return labelled ? `${item.name} ${item.label}` : item.name
}

/**
 * "Yayın telefona alındı" when a phone took it; otherwise "{name} başka ekranda açıldı". The server
 * knows an episode (or a film missing from the catalogue) only by a generic word: the taking screen's
 * own report names it once it arrives, and until then the plain sentence says only that it went.
 */
export function takenLine(by: StreamRef | null, devices: Device[], selfId: string | null): string {
  const onAir = devices.filter((d) => d.id !== selfId && !!d.state && !!d.state.item && d.state.status !== 'idle' && d.state.status !== 'error')
  const same = (d: Device) => !!by && !!d.state && !!d.state.item && d.state.item.kind === by.kind && String(d.state.item.id) === String(by.id)
  const taker = by ? onAir.filter(same)[0] : onAir.length === 1 ? onAir[0] : undefined
  if (taker && taker.kind === 'phone') return copy.takenByPhone
  const item = taker && taker.state ? taker.state.item : null
  const generic = !by || !by.name || by.kind === 'episode' || by.name === 'Film' || /^\d+$/.test(by.name)
  // A generic word alone ("Bölüm") says nothing: the plain sentence until the taker's report arrives.
  const name = generic ? (item ? titleOf(item) : '') : by ? by.name : ''
  return name ? copy.takenElsewhere(name) : takenSomewhere
}
