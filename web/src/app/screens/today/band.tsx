// An event on Bugün (SPEC 4.2, 4.4): a live or coming band, the largest thing on the page, with the
// channel words and the actions in its foot; or a time-led row for later, tomorrow and finished
// events, which is information, not a button. Scores are drawn only when a score service gives one
// (none does yet): no score column, no placeholder, no invented number.
import { clockAt } from '../../../shared/format'
import type { TodayEvent } from '../../../shared/types'
import { eventName, eventRowName, eventRowSub, eventState, eventTitleLine, eventTop, scoreOf, type EventScore } from '../../core'
import { EventActions, EventChannelWords, useFitStep } from '../../ui'

/** A side's name on the ladder: normal width, then condensed, then an ellipsis. */
function SideName({ text, position }: { text: string; position?: number }) {
  const [ref, step] = useFitStep<HTMLSpanElement>(text, 3)
  return (
    <span ref={ref} className={`today-side-name today-side-name--${step}`}>
      {position ? <span className="today-pos">{position}</span> : null}
      {text}
    </span>
  )
}

/** A tennis side's games: one column per finished set, the set in play largest. */
function Sets({ games }: { games: number[] }) {
  return (
    <>
      {games.map((n, i) => (
        <span key={i} className={i === games.length - 1 ? 'today-set today-set--now' : 'today-set'}>
          {n}
        </span>
      ))}
    </>
  )
}

/** The two lines of a band: the sides with their score, a race's first two with the gap, or one title line. */
function Sides({ event, score }: { event: TodayEvent; score: EventScore | null }) {
  if (score && score.kind === 'race') {
    return (
      <>
        <div className="today-side">
          <SideName text={score.first} position={1} />
        </div>
        <div className="today-side">
          <SideName text={score.second} position={2} />
          <span className="today-score today-score--gap">{score.gap}</span>
        </div>
      </>
    )
  }
  if (!event.sides) {
    return (
      <div className="today-side">
        <SideName text={eventTitleLine(event)} />
      </div>
    )
  }
  const home = score && score.kind === 'match' ? <span className="today-score">{score.home}</span> : score && score.kind === 'tennis' ? <Sets games={score.home} /> : null
  const away = score && score.kind === 'match' ? <span className="today-score">{score.away}</span> : score && score.kind === 'tennis' ? <Sets games={score.away} /> : null
  return (
    <>
      <div className="today-side">
        <SideName text={event.sides.home} />
        {home}
      </div>
      <div className="today-side">
        <SideName text={event.sides.away} />
        {away}
      </div>
    </>
  )
}

/** A live or coming event on its band (160 tall with two sides, 2 apart). */
export function EventBand({ event }: { event: TodayEvent }) {
  return (
    <section className="today-band" aria-label={eventName(event)} data-event={event.id} data-state={event.state}>
      <div className="today-band-top">
        <span className="today-comp">{eventTop(event)}</span>
        <span className="today-state">{eventState(event)}</span>
      </div>
      <div className="today-sides">
        <Sides event={event} score={scoreOf(event)} />
      </div>
      <div className="today-foot">
        <EventChannelWords event={event} className="today-ch" />
        <EventActions event={event} className="today-acts" />
      </div>
    </section>
  )
}

/** A row's name: normal width, then condensed, then condensed on two lines rather than cut. */
function RowName({ text }: { text: string }) {
  const [ref, step] = useFitStep<HTMLSpanElement>(text, 3)
  return (
    <span ref={ref} className={`today-row-name today-row-name--${step}`}>
      {text}
    </span>
  )
}

/** Later, tomorrow or finished: the time (and "gece" under it after midnight), the name, the sub-line. */
export function EventRow({ event }: { event: TodayEvent }) {
  return (
    <div className="today-row" data-event={event.id} data-state={event.state}>
      <span className="today-time">
        {clockAt(event.start)}
        {event.night ? <small>gece</small> : null}
      </span>
      <span className="today-row-main">
        <RowName text={eventRowName(event)} />
        <span className="today-row-sub">{eventRowSub(event)}</span>
      </span>
    </div>
  )
}
