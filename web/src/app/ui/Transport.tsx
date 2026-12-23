// The transport keys of the Kumanda tab (DESIGN.md 6.14), under the thumb: the channel pair at the
// left, Durdur in the middle, and at the right the pair the server can really do for a film
// (Duraklat / Sürdür) and for everything (Yenile). The television's volume cannot be changed from
// here, so there are no volume keys. A key that does not apply to what is on air is at .4 and inert;
// with nothing on air, all of them are.
import type { ReactNode } from 'react'
import type { ControlAction } from '../../shared/types'
import { controlOnAir, nav, useOffline, useOnAir } from '../core'
import { NextGlyph, PauseGlyph, PlayGlyph, PrevGlyph, ReloadGlyph, StopGlyph } from './glyphs'
import './ui.css'

function Key({ label, glyph, enabled, onPress }: { label: string; glyph: ReactNode; enabled: boolean; onPress: () => void }) {
  return (
    <button type="button" className="ui-key" disabled={!enabled} onClick={enabled ? onPress : undefined}>
      <span className="ui-key-face">{glyph}</span>
      <span className="ui-key-label">{label}</span>
    </button>
  )
}

export function Transport() {
  const onAir = useOnAir()
  const offline = useOffline()
  const active = !!onAir && !offline
  const live = active && onAir!.item.kind === 'live'
  const film = active && !live
  const paused = film && onAir!.status === 'paused'
  const send = (action: ControlAction) => () => {
    controlOnAir(onAir, action)
    // A film resumed on this device brings its picture back as well: under the Kumanda it would be sound only.
    if (onAir && onAir.here && action === 'resume') nav.go('player')
  }
  return (
    <div className={active ? 'ui-transport' : 'ui-transport ui-transport--idle'}>
      <div className="ui-keys" role="group" aria-label="Kumanda tuşları">
        <div className="ui-pair">
          <Key label="Önceki" glyph={<PrevGlyph />} enabled={live} onPress={send('prev')} />
          <Key label="Sonraki" glyph={<NextGlyph />} enabled={live} onPress={send('next')} />
        </div>
        <Key label="Durdur" glyph={<StopGlyph />} enabled={active} onPress={send('stop')} />
        <div className="ui-pair">
          <Key
            label={paused ? 'Sürdür' : 'Duraklat'}
            glyph={paused ? <PlayGlyph /> : <PauseGlyph />}
            enabled={film}
            onPress={send(paused ? 'resume' : 'pause')}
          />
          <Key label="Yenile" glyph={<ReloadGlyph />} enabled={active} onPress={send('reload')} />
        </div>
      </div>
    </div>
  )
}
