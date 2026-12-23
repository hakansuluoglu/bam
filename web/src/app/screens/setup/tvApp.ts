// Whether Bam is on the television, as GET /api/tv says it. `app` (docs/api.md) is "missing" when
// the set answers but Bam is no longer on it (Developer Mode switched off, the app removed); a
// server that does not send it yet says nothing either way.
import type { TvInfo } from '../../../shared/types'

export function appGone(tv: TvInfo | null): boolean {
  return !!tv && (tv as TvInfo & { app?: string }).app === 'missing'
}

/**
 * Bam is on the television: the server installed it there and has not found it gone since. A
 * television that merely registered once (a /tv page opened on some computer) does not count.
 */
export function tvReady(tv: TvInfo | null): boolean {
  return !!tv && !!tv.installed && !appGone(tv)
}
