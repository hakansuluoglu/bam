// The list is in: the result in numbers, the link only as the server describes it (host and the
// start of the account name), and the next step. The next step is the television until one is
// known to the server, then the channels.
import { sourceText } from '../../../shared/source'
import type { Counts, Status, TvInfo } from '../../../shared/types'
import { Act, Acts, Frame, PlateButton, PlateFact, Say } from './Frame'
import { text } from './text'

export function DoneView({
  status,
  counts,
  tv,
  tvKnown,
  onTv,
  onChannels,
  onSettings,
}: {
  status: Status
  /** The answer of the setup just done; otherwise the server's current counts. */
  counts: Counts | null
  tv: TvInfo | null
  /** A television has registered with the server (the app is on it, however it got there). */
  tvKnown: boolean
  onTv: () => void
  onChannels: () => void
  onSettings: () => void
}) {
  const shown = counts ?? status.counts
  const tvReady = tvKnown || !!(tv && tv.installed)
  return (
    <Frame
      title={text.done(shown)}
      plateKind="info"
      focusKey="done"
      plate={
        <>
          <PlateFact label={text.sourceLabel} value={sourceText(status.source)} />
          {tvReady ? (
            <PlateButton onClick={onChannels}>{text.toChannels}</PlateButton>
          ) : (
            <PlateButton onClick={onTv}>{text.toTv}</PlateButton>
          )}
        </>
      }
    >
      <Say>
        {text.progress(shown)} {tvReady ? text.readyEverywhere : text.tvNext}
      </Say>
      <Acts>
        {tvReady ? null : <Act onClick={onChannels}>{text.skipToChannels}</Act>}
        <Act onClick={onSettings}>{text.settings}</Act>
      </Acts>
    </Frame>
  )
}
