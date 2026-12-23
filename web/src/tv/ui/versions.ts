// The order of a channel's versions (DESIGN.md 6.4, and 6.8 for the quick switcher's versions
// view): measured bitrate, highest first; a version never opened goes by nominal rank after the
// measured ones that outrank it. The server sends them in its play order (the default first).
// Tags are the server's folded version words: read for ordering, never shown.
import { measuredRate } from '../../shared/format'
import type { Variant } from '../../shared/types'

/** 4K, UHD, Feed, RAW, 50 fps, FHD, HD, HD yedek, SD, Standart. */
const RANK: Array<[string, number]> = [['4k', 0], ['uhd', 1], ['feed', 2], ['raw', 3], ['50fps', 4], ['fhd', 5], ['hd', 6], ['sd', 8]]
const STANDARD = 9

function isBackup(tags: string[]): boolean {
  for (const t of tags) if (t.indexOf('alt') === 0 || t === 'yedek' || t === 'backup') return true
  return false
}

export function nominalRank(variant: Variant): number {
  let best = STANDARD
  for (const [tag, rank] of RANK) if (variant.tags.indexOf(tag) >= 0 && rank < best) best = rank
  // "HD yedek" has its own place; a backup of any other quality follows its plain copy.
  if (isBackup(variant.tags)) best = best === 6 ? 7 : best + 0.5
  if (variant.tags.indexOf('hevc') >= 0) best += 0.25
  return best
}

/** The versions as the version drum and the switcher's versions view list them. */
export function versionOrder(variants: Variant[]): Variant[] {
  const measured = variants.filter((v) => !!v.measured)
  const fresh = variants.filter((v) => !v.measured)
  measured.sort((a, b) => (measuredRate(b.measured) - measuredRate(a.measured)) || nominalRank(a) - nominalRank(b))
  // A stable sort by rank (Array.prototype.sort is not stable on Chromium 53).
  const freshRanked = fresh.map((v, i) => ({ v, i })).sort((a, b) => nominalRank(a.v) - nominalRank(b.v) || a.i - b.i).map((x) => x.v)
  const out: Variant[] = []
  let m = 0
  let f = 0
  while (m < measured.length || f < freshRanked.length) {
    if (f < freshRanked.length && (m >= measured.length || nominalRank(freshRanked[f]) < nominalRank(measured[m]))) out.push(freshRanked[f++])
    else out.push(measured[m++])
  }
  return out
}
