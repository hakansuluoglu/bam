// Rows of the live screen's version drum (DESIGN.md 6.4). The order is the kit's versionOrder.
import { versionFacts } from '../../../shared/format'
import type { DrumRow } from '../../app'
import type { Variant } from '../../../shared/types'

export { versionOrder as drumOrder } from '../../ui'

/** A version row: label, then resolution, codec and bitrate, or one sentence in their place. */
export function versionRow(variant: Variant): DrumRow {
  const facts = versionFacts(variant)
  return facts.kind === 'measured'
    ? { key: String(variant.id), label: variant.label, figures: [facts.resolution, facts.codec, facts.bitrate] }
    : { key: String(variant.id), label: variant.label, figuresNote: facts.text }
}
