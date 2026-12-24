// A sports event of the day (GET /api/today) on the phone: its actions (SPEC 4.3) and the block that
// shows it among search results (SPEC 5, "Maçlar"). The actions follow SPEC 4.3, so Bugün's bands
// can take them as they are.
import type { TodayEvent } from '../../shared/types'
import { eventChannel, eventName, eventOn, eventSub, playChannelHere, session, useChannelOf, usePlayer, useTvItem, words } from '../core'
import { Button, OnHere, OnTv, TvButton } from './Button'
import './ui.css'

/** This device's player states in which an event reads "Telefonda açık". */
const PLAYING_HERE = ['starting', 'playing', 'buffering']

/**
 * The actions of an event (SPEC 4.3), or null when it has none:
 * - on air in the house, on any of its channels: lamp + "Telefonda açık" or "TV'de açık";
 * - live, on a certain or chosen channel: "Telefonda aç" and "TV'de aç" ("Açılıyor" while the
 *   television is asked);
 * - starting within 30 minutes on a certain channel: "TV'de aç" only, ready for kick-off;
 * - later, tomorrow, finished: none, the lines say it all.
 * A guessed or unknown channel gets no one-tap button: its words are in the sub-line, and "Kanal
 * seç" belongs to Bugün's sheet (SPEC 4.7).
 */
export function EventActions({ event, className }: { event: TodayEvent; className?: string }) {
  const sure = eventChannel(event)
  const now = event.state === 'live' || event.state === 'soon'
  // Read when drawn, so "Telefonda aç" starts inside the tap (an iPhone allows no other start).
  const channel = useChannelOf(now && sure ? sure.channelId : null)
  const tvItem = useTvItem()
  const snap = usePlayer()
  if (!now) return null
  const here = !!snap.item && snap.item.kind === 'live' && PLAYING_HERE.indexOf(snap.state) >= 0 && eventOn(event, snap.item.id)
  const onTv = !!tvItem && tvItem.kind === 'live' && eventOn(event, tvItem.id)
  // The channel the buttons send: a television command needs only its id; a start here needs the channel itself.
  const target = sure ? { channel: { id: sure.channelId, name: sure.name, variants: [], preferred: 0 } } : null
  const onAirSure = !!sure && ((here && snap.item!.id === sure.channelId) || (onTv && tvItem!.id === sure.channelId))
  let body = null
  // On its own channel the TV button says it all, "Açılıyor" too while this device hands the stream to the television.
  if (target && onAirSure) body = <TvButton target={target} here />
  else if (here) body = <OnHere />
  else if (onTv) body = <OnTv />
  else if (target && event.state === 'live') {
    body = (
      <>
        {/* Until the channel is in hand a tap could not start the picture: the button says it is busy and ignores taps. */}
        <Button kind="line" busy={!channel} onClick={() => channel && playChannelHere(channel)}>
          {words.openHere(session.kind)}
        </Button>
        <TvButton target={target} />
      </>
    )
  } else if (target) body = <TvButton target={target} />
  if (!body) return null
  return <div className={className ? `ui-event-acts ${className}` : 'ui-event-acts'}>{body}</div>
}

/** An event found by search: the name line, the sub-line, then its actions on their own line. */
export function FoundEvent({ event }: { event: TodayEvent }) {
  return (
    <div className="ui-found" data-event={event.id}>
      <p className="ui-found-name">{eventName(event)}</p>
      <p className="ui-found-sub">{eventSub(event)}</p>
      <EventActions event={event} className="ui-found-acts" />
    </div>
  )
}
