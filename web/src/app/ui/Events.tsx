// A sports event of the day (GET /api/today) on the phone: its actions (SPEC 4.3), the channel words
// of its band, and the block that shows it among search results (SPEC 5, "Maçlar"). Bugün's bands
// and the search draw the same actions, so a match acts the same wherever it is found.
import type { TodayEvent } from '../../shared/types'
import {
  eventChannel, eventChannelSentence, eventName, eventOn, eventSub, openEventHere, openPick, session, useChannelOf, usePlayer, useTvItem, words,
} from '../core'
import { Button, OnHere, OnTv, TvButton } from './Button'
import { useFitStep } from './fit'
import './ui.css'

/** This device's player states in which an event reads "Telefonda açık". */
const PLAYING_HERE = ['starting', 'playing', 'buffering']

/**
 * The actions of an event (SPEC 4.3), or null when it has none:
 * - on air in the house, on any of its channels: lamp + "Telefonda açık" or "TV'de açık";
 * - live, on a certain or chosen channel: "Telefonda aç" and "TV'de aç" ("Açılıyor" while the
 *   television is asked);
 * - starting within 30 minutes on a certain or chosen channel: "TV'de aç" only, ready for kick-off;
 * - live or starting soon on a guessed ("muhtemelen") or unknown channel: "Kanal seç", never a
 *   one-tap button;
 * - a rights holder that is not in the household's list, and nothing else: none (the words say it);
 * - later, tomorrow, finished: none, the lines say it all.
 * "Telefonda aç" asks first when it would end what another screen plays (SPEC 4.8).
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
  const guessed = event.channels.length > 0
  let body = null
  // On its own channel the TV button says it all, "Açılıyor" too while this device hands the stream to the television.
  if (target && onAirSure) body = <TvButton target={target} here />
  else if (here) body = <OnHere />
  else if (onTv) body = <OnTv />
  else if (target && event.state === 'live') {
    body = (
      <>
        {/* Until the channel is in hand a tap could not start the picture: the button says it is busy and ignores taps. */}
        <Button kind="line" busy={!channel} onClick={() => channel && openEventHere(eventName(event), channel)}>
          {words.openHere(session.kind)}
        </Button>
        <TvButton target={target} />
      </>
    )
  } else if (target) body = <TvButton target={target} />
  else if (guessed || !event.notInList.length) {
    body = (
      <Button kind="line" onClick={() => openPick(event.id)}>
        Kanal seç
      </Button>
    )
  }
  if (!body) return null
  return <div className={className ? `ui-event-acts ${className}` : 'ui-event-acts'}>{body}</div>
}

/** A channel's name in the foot, on the ladder: normal, condensed, then condensed on two lines rather than cut. */
function ChannelName({ name, className }: { name: string; className: string }) {
  const [ref, step] = useFitStep<HTMLSpanElement>(name, 3)
  return (
    <span ref={ref} className={`${className}-name ${className}-name--${step}`}>
      {name}
    </span>
  )
}

/**
 * The channel words at the start of a band's foot (SPEC 4.3): the certain channel; "Muhtemelen {a}
 * ya da {b}" or "Kanal belli değil" in satir; a channel someone in the house picked, with "Seçtiğin
 * kanal" under it, as one button that opens "Kanal seç" again.
 */
export function EventChannelWords({ event, className }: { event: TodayEvent; className: string }) {
  if (event.chosen) {
    return (
      <button type="button" className={`${className} ${className}--chosen`} onClick={() => openPick(event.id)}>
        <span className={`${className}-box`}>
          <ChannelName name={event.chosen.name} className={className} />
          <small>Seçtiğin kanal</small>
        </span>
      </button>
    )
  }
  const certain = event.channels.filter((c) => c.certainty === 'guide')[0]
  if (certain) {
    return (
      <span className={className}>
        <ChannelName name={certain.name} className={className} />
      </span>
    )
  }
  return <span className={`${className} ${className}--soft`}>{eventChannelSentence(event)}</span>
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
