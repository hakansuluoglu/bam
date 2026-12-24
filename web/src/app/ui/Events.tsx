// A sports event of the day (GET /api/today) on the phone: its actions (SPEC 4.3), the channel words
// of its band, and the block that shows it among search results (SPEC 5, "Maçlar"). Bugün's bands
// and the search draw the same actions, so a match acts the same wherever it is found.
import type { Device, TodayEvent } from '../../shared/types'
import {
  eventChannel, eventChannelSentence, eventName, eventOn, eventSub, noteEventStart, openEventHere, openPick, session, useChannelOf, useOffline, usePlayer,
  useSession, useTvItem, useTvStatus, words,
} from '../core'
import { Button, OnHere, OnThere, OnTv, Opening, TvButton } from './Button'
import { useFitStep } from './fit'
import './ui.css'

/** This device's player states in which an event reads "Telefonda açık". */
const PLAYING_HERE = ['starting', 'playing', 'buffering']
/** Another screen's reported states in which it has something on. */
const ON_THERE = ['loading', 'playing', 'buffering', 'paused']

/**
 * Another phone or computer of the house that has this event on (one of its channels), or null. The
 * television is told apart by the TV button and the lamp "TV'de açık".
 */
function useOnOtherScreen(event: TodayEvent): Device | null {
  const { devices, device } = useSession()
  const self = device ? device.id : null
  return (
    devices.filter(
      (d) => d.id !== self && d.kind !== 'tv' && d.online && !!d.state && ON_THERE.indexOf(d.state.status) >= 0 && !!d.state.item && d.state.item.kind === 'live' && eventOn(event, String(d.state.item.id)),
    )[0] || null
  )
}

/**
 * The actions of an event (SPEC 4.3), or null when it has none:
 * - on air in the house, on any of its channels: lamp + "Telefonda açık" or "TV'de açık", and for
 *   another phone or computer the strip's words for it ("Telefon ekranında açık");
 * - on its way to the television (the set reports it loading): an inert "Açılıyor";
 * - live, on a certain or chosen channel: "Telefonda aç" and "TV'de aç" ("Açılıyor" while the
 *   television is asked);
 * - starting within 30 minutes on a certain or chosen channel: "TV'de aç" only, ready for kick-off;
 * - live or starting soon on a guessed ("muhtemelen") or unknown channel: "Kanal seç", never a
 *   one-tap button;
 * - a rights holder that is not in the household's list, and nothing else: none (the words say it);
 * - later, tomorrow, finished: none, the lines say it all.
 * "Telefonda aç" asks first when it would end what another screen plays (SPEC 4.8). A start from
 * here or for the television notes the event, so the strip and the player name it.
 */
export function EventActions({ event, className }: { event: TodayEvent; className?: string }) {
  const sure = eventChannel(event)
  const now = event.state === 'live' || event.state === 'soon'
  // Read when drawn, so "Telefonda aç" starts inside the tap (an iPhone allows no other start).
  const channel = useChannelOf(now && sure ? sure.channelId : null)
  const tvItem = useTvItem()
  const tvStatus = useTvStatus()
  const snap = usePlayer()
  const offline = useOffline()
  const there = useOnOtherScreen(event)
  if (!now) return null
  const here = !!snap.item && snap.item.kind === 'live' && PLAYING_HERE.indexOf(snap.state) >= 0 && eventOn(event, snap.item.id)
  // While the server is out of reach nobody knows what the other screens show: only this one counts.
  const tvHas = !offline && !!tvItem && tvItem.kind === 'live' && eventOn(event, tvItem.id)
  const onTv = tvHas && tvStatus !== 'loading'
  const toTv = tvHas && tvStatus === 'loading'
  // The channel the buttons send: a television command needs only its id; a start here needs the channel itself.
  const target = sure ? { channel: { id: sure.channelId, name: sure.name, variants: [], preferred: 0 } } : null
  const onAirSure = !!sure && ((here && snap.item!.id === sure.channelId) || (tvHas && tvItem!.id === sure.channelId))
  const guessed = event.channels.length > 0
  const note = () => {
    if (sure) noteEventStart(event.id, sure.channelId)
  }
  let body = null
  // On its own channel the TV button says it all, "Açılıyor" too while this device hands the stream to the television.
  if (target && onAirSure) body = <TvButton target={target} here onPress={note} />
  else if (here) body = <OnHere />
  else if (onTv) body = <OnTv />
  else if (toTv) body = <Opening />
  else if (there && !offline) body = <OnThere device={there} />
  else if (target && event.state === 'live') {
    body = (
      <>
        {/* Until the channel is in hand a tap could not start the picture: the button says it is busy and ignores taps. */}
        <Button kind="line" busy={!channel} onClick={() => channel && openEventHere(event, channel)}>
          {words.openHere(session.kind)}
        </Button>
        <TvButton target={target} onPress={note} />
      </>
    )
  } else if (target) body = <TvButton target={target} onPress={note} />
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
