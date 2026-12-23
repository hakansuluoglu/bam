// The engine of the last stream this television played, for the support row. Someone opens Ayarlar
// to report a problem after closing the stream that had it, when the player is already idle, so the
// engine is remembered from the moment the app starts rather than from when the screen opens.
import type { PlayEngine } from '../../../shared/player'
import { player } from '../../app'

let last: { engine: PlayEngine; name: string } | null = null

player.subscribe(() => {
  const s = player.getSnapshot()
  if (s.engine && s.item) last = { engine: s.engine, name: s.item.name }
})

export function lastEngine(): { engine: PlayEngine; name: string } | null {
  return last
}
