// The two sheets an event of the day opens (SPEC 4.7, 4.8), drawn once by the shell so a band on
// Bugün and a match found by search open the same ones:
// - "Kanal seç": the channels a guessed or unknown event may be on. "Telefonda aç" or "TV'de aç" on
//   one opens it there and stores it as the household's channel for the event.
// - the one-connection question, only when "Telefonda aç" would end what another screen plays.
import { useRef } from 'react'
import type { TodayEvent, TodayView } from '../../shared/types'
import {
  answerAsk, askStore, chooseChannel, closePick, eventName, nav, noteEventStart, openEventHere, pickStore, session, todayStore, useChannelOf, useStore, words,
} from '../core'
import { Button, TvButton } from './Button'
import { ChevronRightGlyph } from './glyphs'
import { Sheet } from './Sheet'
import './ui.css'

type Pick = { channelId: string; name: string; sub: string }

/** "a ve b", "a, b ve c". */
const andList = (names: string[]) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} ve ${names[names.length - 1]}`)

/** The words the names share at their start: "Atlas Spor" for "Atlas Spor" and "Atlas Spor Plus 1"; "" when none. */
function sharedStart(names: string[]): string {
  const split = names.map((n) => n.split(' '))
  const out: string[] = []
  for (let i = 0; split.every((words) => i < words.length && words[i] === split[0][i]); i++) out.push(split[0][i])
  return out.join(' ')
}

/**
 * The sentence over guessed channels (SPEC 4.7): "Bu maç yayın akışında yok. Yayın hakkı **Atlas Spor**
 * kanallarında, muhtemelen bu ikisinden birinde." The server names the channels, not the rights
 * holder, so the holder is the words the channels' names share, else the names themselves.
 */
function LikelySentence({ names }: { names: string[] }) {
  const holder = sharedStart(names) || andList(names)
  if (names.length === 1) {
    return (
      <p className="ui-sheet-say">
        Bu maç yayın akışında yok. Yayın hakkı <b>{names[0]}</b> kanalında, muhtemelen orada.
      </p>
    )
  }
  return (
    <p className="ui-sheet-say">
      Bu maç yayın akışında yok. Yayın hakkı <b>{holder}</b> kanallarında, muhtemelen {names.length === 2 ? 'bu ikisinden' : 'bunlardan'} birinde.
    </p>
  )
}

/** "20:00" -> minutes since midnight; "24:00" -> 1440. */
const minutesOf = (clock: string) => {
  const [h, m] = clock.split(':').map(Number)
  return h * 60 + (m || 0)
}

/**
 * For an event whose channel nobody knows: sports channels of the list whose guide is empty when it
 * starts. The server names those only as `guide.holes` (hours a channel's guide never fills); a
 * channel that carries another certain event then is left out. At most three.
 */
export function emptyChannelsAt(view: TodayView, event: TodayEvent): Pick[] {
  const start = new Date(event.start)
  const minute = start.getHours() * 60 + start.getMinutes()
  const busy = (channelId: string) =>
    view.events.some(
      (e) => e.id !== event.id && e.start < event.stop && e.stop > event.start && ((!!e.chosen && e.chosen.channelId === channelId) || e.channels.some((c) => c.certainty === 'guide' && c.channelId === channelId)),
    )
  const out: Pick[] = []
  for (const hole of view.guide.holes) {
    if (out.length >= 3 || out.some((p) => p.channelId === hole.channelId)) continue
    if (minute < minutesOf(hole.from) || minute >= minutesOf(hole.to) || busy(hole.channelId)) continue
    out.push({ channelId: hole.channelId, name: hole.name, sub: 'Yayın akışı boş' })
  }
  return out
}

/** The channels "Kanal seç" offers, the household's pick first ("Seçtiğin kanal"). */
function picksOf(view: TodayView, event: TodayEvent): Pick[] {
  const sub = (certainty: string) => (certainty === 'guide' ? 'Yayın akışında bu maç var' : 'Yayın akışı boş')
  const named: Pick[] = event.channels.length ? event.channels.map((c) => ({ channelId: c.channelId, name: c.name, sub: sub(c.certainty) })) : emptyChannelsAt(view, event)
  if (!event.chosen) return named
  const chosen = event.chosen
  return [{ channelId: chosen.channelId, name: chosen.name, sub: 'Seçtiğin kanal' }].concat(named.filter((p) => p.channelId !== chosen.channelId))
}

/** One channel in "Kanal seç": its name, a sub-line, then "Telefonda aç" and "TV'de aç" on their own line. */
function PickRow({ event, pick }: { event: TodayEvent; pick: Pick }) {
  // In hand before the tap: the start on this phone happens inside it.
  const detail = useChannelOf(pick.channelId)
  const choice = { channelId: pick.channelId, name: pick.name }
  return (
    <div className="ui-chpick" data-channel={pick.channelId}>
      <span className="ui-chpick-name">{pick.name}</span>
      <span className="ui-chpick-sub">{pick.sub}</span>
      <div className="ui-event-acts ui-chpick-acts">
        <Button
          kind="line"
          busy={!detail}
          onClick={() => {
            if (!detail) return
            closePick()
            openEventHere(event, detail)
            void chooseChannel(event, choice)
          }}
        >
          {words.openHere(session.kind)}
        </Button>
        <TvButton
          target={{ channel: { id: pick.channelId, name: pick.name, variants: [], preferred: 0 } }}
          onPress={() => {
            closePick()
            noteEventStart(event.id, pick.channelId)
            void chooseChannel(event, choice)
          }}
        />
      </div>
    </div>
  )
}

/** "Kanal seç" (SPEC 4.7), for the event `pickStore` names. */
export function PickSheet() {
  const { id } = useStore(pickStore)
  const today = useStore(todayStore)
  const found = id && today.view ? today.view.events.filter((e) => e.id === id)[0] || null : null
  // Kept through the closing motion.
  const last = useRef<{ event: TodayEvent; view: TodayView } | null>(null)
  if (found && today.view) last.current = { event: found, view: today.view }
  const shown = last.current
  if (!shown) return null
  const { event, view } = shown
  const picks = picksOf(view, event)
  const likely = event.channels.filter((c) => c.certainty === 'likely').map((c) => c.name)
  const unknown = event.channels.length === 0
  return (
    <Sheet open={!!found} onClose={closePick} title={eventName(event)}>
      <div className="ui-chpicks" data-pick={event.id}>
        {likely.length ? <LikelySentence names={likely} /> : null}
        {unknown ? (
          <p className="ui-sheet-say">
            {picks.length
              ? 'Bu maçın kanalı belli değil: yayın akışında yok, yayın hakkı da listedeki bir kanalda görünmüyor. Yayın akışı şu an boş olan spor kanalları:'
              : 'Bu maçın kanalı belli değil: yayın akışında yok, yayın hakkı da listedeki bir kanalda görünmüyor. Bir spor grubuna bakabilirsin.'}
          </p>
        ) : null}
        {picks.map((p) => (
          <PickRow key={p.channelId} event={event} pick={p} />
        ))}
        {unknown ? (
          <Button
            kind="line"
            className="ui-sheet-more"
            onClick={() => {
              closePick()
              nav.replace('live')
            }}
          >
            Spor gruplarına bak
          </Button>
        ) : (
          <p className="ui-sheet-end">Seçtiğin kanal bu maç için hatırlanır.</p>
        )}
      </div>
    </Sheet>
  )
}

/** A choice of the question: its label, what it does, a chevron. */
function Choice({ label, sub, onClick }: { label: string; sub: string; onClick: () => void }) {
  return (
    <button type="button" className="ui-pick" onClick={onClick}>
      <span className="ui-pick-text">
        <span className="ui-pick-label">{label}</span>
        <span className="ui-pick-sub">{sub}</span>
      </span>
      <span className="ui-pick-go" aria-hidden="true">
        <ChevronRightGlyph />
      </span>
    </button>
  )
}

/**
 * The question (SPEC 4.8): "Tek bağlantımız var. Telefonda açarsan televizyondaki **{maç}**
 * kapanır." Asked only for a start here (an event's "Telefonda aç", a row's name, a film's "izle")
 * while another screen plays something else; never for a switch on this screen, never for "TV'de aç".
 */
export function AskSheet() {
  const state = useStore(askStore)
  const device = state.device || { name: '', kind: 'tv' as const }
  const channel = state.name
  return (
    <Sheet open={state.open} onClose={() => answerAsk(null)} title={state.title} close={words.cancel}>
      <div className="ui-ask">
        <p className="ui-sheet-say">
          {words.askBefore(device, session.kind)}
          <b>{state.what}</b>
          {words.askAfter}
        </p>
        <Choice label={words.openHere(session.kind)} sub={words.askHereSub(channel, device)} onClick={() => answerAsk('here')} />
        <Choice label={words.askTv} sub={words.askTvSub(channel)} onClick={() => answerAsk('tv')} />
      </div>
    </Sheet>
  )
}
