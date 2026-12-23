// Rows of the quick switcher's versions view (DESIGN.md 6.8). The order is the kit's versionOrder,
// the same as the live screen's version drum.
import { bitrate, measuredRate, resolution } from '../../../shared/format'
import type { Variant } from '../../../shared/types'
import type { DrumRow } from '../../app'

export { versionOrder } from '../../ui'

/** Resolution (or the one sentence for a version without figures) and bitrate of a version. */
export function versionFigures(variant: Variant): { left: string; right: string } {
  if (variant.resting) return { left: 'Şu an açılmıyor', right: '' }
  if (!variant.measured) return { left: 'Henüz ölçülmedi', right: '' }
  return { left: resolution(variant.measured), right: measuredRate(variant.measured) > 0 ? bitrate(measuredRate(variant.measured)) : '' }
}

/** A row of the versions view: label, resolution at left 150, bitrate right-aligned. */
export function versionRow(variant: Variant, onAir: boolean): DrumRow {
  const figures = versionFigures(variant)
  return { key: String(variant.id), label: variant.label, figuresNote: figures.left, note: figures.right || undefined, lamp: onAir }
}
