// The list is in: the result in numbers, the link only as the server describes it (host and the
// start of the account name), and the next step. The next step is the television until the server
// has installed Bam there (and not found it gone since), then the channels. Under it, this server's
// address, so the owner can keep it on the phone's home screen.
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
  onTv,
  onChannels,
  onSettings,
}: {
  status: Status
  /** The answer of the setup just done; otherwise the server's current counts. */
  counts: Counts | null
  tv: TvInfo | null
  onTv: () => void
  onChannels: () => void
  onSettings: () => void
}) {
  const shown = counts ?? status.counts
  const ready = tvReady(tv)
  const address = status.addresses[0] || location.origin
  return (
    <Frame
      title={text.done(shown)}
      plateKind="info"
      focusKey="done"
      plate={
        <>
          <PlateFact label={text.sourceLabel} value={sourceText(status.source)} />
          {ready ? (
            <PlateButton onClick={onChannels}>{text.toChannels}</PlateButton>
          ) : (
            <PlateButton onClick={onTv}>{text.toTv}</PlateButton>
          )}
        </>
      }
    >
      <Say>
        {text.progress(shown)} {ready ? text.readyEverywhere : appGone(tv) ? text.tvGoneNext : text.tvNext}
      </Say>
      <Note>
        {text.address(address)} {env.handheld || env.ipad ? text.homeScreen : ''}
      </Note>
      <Acts>
        {ready ? null : <Act onClick={onChannels}>{text.skipToChannels}</Act>}
        <Act onClick={onSettings}>{text.settings}</Act>
      </Acts>
    </Frame>
  )
}
