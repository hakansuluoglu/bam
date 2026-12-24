// The versions sheet (SPEC 6.3), from "Sürüm: {sürüm}" in the player and the Kumanda layer: the
// channel's name as its title, "Yenile" first (the same version opened again), then one row per
// version with what it really is; the open one ends with the lamp and "Açık".
import { copy } from '../../shared/copy'
import type { ChannelDetail, Variant } from '../../shared/types'
import { words } from '../core'
import { Lamp } from './Button'
import { ReloadGlyph } from './glyphs'
import { VersionFacts } from './Rows'
import { Sheet } from './Sheet'
import './ui.css'

export interface VersionSheetProps {
  open: boolean
  onClose: () => void
  detail: ChannelDetail
  /** The version that really plays (null while unknown). */
  current: Variant | null
  onReload: () => void
  onPick: (variant: Variant) => void
}

export function VersionSheet({ open, onClose, detail, current, onReload, onPick }: VersionSheetProps) {
  return (
    <Sheet open={open} onClose={onClose} title={detail.name}>
      <button type="button" className="ui-pick ui-pick--reload" onClick={onReload}>
        <span className="ui-pick-text">
          <span className="ui-pick-label">{words.reload}</span>
          <span className="ui-pick-sub">Aynı sürümü yeniden açar</span>
        </span>
        <span className="ui-pick-go" aria-hidden="true">
          <ReloadGlyph size={24} />
        </span>
      </button>
      {detail.variants.map((v) => {
        const on = !!current && v.id === current.id
        return (
          <button type="button" key={v.id} className="ui-pick" aria-current={on ? true : undefined} onClick={() => onPick(v)}>
            <span className="ui-pick-text">
              <span className="ui-pick-label">{v.label}</span>
              <VersionFacts variant={v} />
            </span>
            {on ? (
              <span className="ui-pick-on">
                <Lamp />
                {copy.onAir}
              </span>
            ) : null}
          </button>
        )
      })}
    </Sheet>
  )
}
