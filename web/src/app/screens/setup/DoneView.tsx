// The list is in: the result in numbers, the link only as the server describes it (host and the
// start of the account name), and the next step. The next step is the television until the server
// has installed Bam there (and not found it gone since), then the channels; a server that cannot
// install at all goes straight to the channels. Under it, this server's address, so the owner can
// keep it on the phone's home screen.
import { env } from '../../../shared/env'
import { sourceText } from '../../../shared/source'
import type { Counts, Status, TvInfo } from '../../../shared/types'
import { Act, Acts, Frame, Note, PlateButton, PlateFact, Say } from './Frame'
import { text } from './text'
import { appGone, tvReady } from './tvApp'

export function DoneView({
  status,
  counts,
  tv,
  tvAsked,
  onTv,
  onChannels,
  onSettings,
}: {
  status: Status
  /** The answer of the setup just done; otherwise the server's current counts. */
  counts: Counts | null
  tv: TvInfo | null
  /** GET /api/tv has answered (or failed). Until then the next step is not known and not drawn. */
  tvAsked: boolean
  onTv: () => void
  onChannels: () => void
  onSettings: () => void
}) {
  const shown = counts ?? status.counts
  const ready = tvReady(tv)
  // No LG tools on this server and nothing installed: the television step could only say so (TvView).
  const noTools = !!tv && !tv.toolsAvailable && !tv.installed
  const address = status.addresses[0] || location.origin
  return (
    <Frame
      title={text.done(shown)}
      plateKind="info"
      focusKey="done"
      plate={
        <>
          <PlateFact label={text.sourceLabel} value={sourceText(status.source)} />
          {!tvAsked ? null : ready || noTools ? (
            <PlateButton onClick={onChannels}>{text.toChannels}</PlateButton>
          ) : (
            <PlateButton onClick={onTv}>{text.toTv}</PlateButton>
          )}
        </>
      }
    >
      <Say>
        {text.progress(shown)} {!tvAsked ? '' : ready ? text.readyEverywhere : noTools ? text.toolsPlate : appGone(tv) ? text.tvGoneNext : text.tvNext}
      </Say>
      <Note>
        {text.address(address)} {env.handheld || env.ipad ? text.homeScreen : ''}
      </Note>
      <Acts>
        {!tvAsked || ready || noTools ? null : <Act onClick={onChannels}>{text.skipToChannels}</Act>}
        <Act onClick={onSettings}>{text.settings}</Act>
      </Acts>
    </Frame>
  )
}
