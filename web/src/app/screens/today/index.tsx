// Bugün (/): the page the app opens on (SPEC 4, DESIGN.md 10.4). The day's events from GET /api/today
// in the order of the page: Şimdi canlı and Az sonra as bands, Daha sonra, Yarın and Bitenler as
// time-led rows, then the household's first four favourite channels and the source line. A section
// with nothing in it is not drawn; a day with no matches opens with a sentence and the favourites.
//
// Without a score service (`scores: null`) nothing is wrong, so nothing alarms about it: events come
// from the provider's guide alone, with no score, and the source line says only that. With one, an
// event that started carries its score, a match the guide lacks is listed with a likely channel, and
// the source line says so, with the time of the last score. The score-source-down band of SPEC 4.5 stands on top only while
// a service that is on has not answered for a while (`scores.error`).
import { clockAt } from '../../../shared/format'
import type { TodayEvent } from '../../../shared/types'
import {
  api, dayMonth, eventOn, liveLineOn, useFavoriteChanges, useLoad, useOnAir, useServerEvent, useToday, useTodayRefresh, type AppScreenProps,
} from '../../core'
import { ChannelRow, ListHead } from '../../ui'
import { EventBand, EventRow } from './band'
import './today.css'

/** Bugün shows the first four favourites (five on a day with no matches); all of them are in Kanallar. */
const FAVORITES_SHOWN = 4
const FAVORITES_QUIET = 5

/** Where the day's times and channels come from (SPEC 4.1, 7th item, without a score service). */
const SOURCE = 'Maç saatleri ve kanallar sağlayıcının yayın akışından gelir.'
const SOURCE_SCORES = 'Maç saatleri ve kanallar sağlayıcının yayın akışından, skorlar skor servisinden gelir.'

/** One section of the day: its head and its events, as bands or rows; nothing when it is empty. */
function Section({ id, title, events, bands, first = false, aside }: { id: string; title: string; events: TodayEvent[]; bands: boolean; first?: boolean; aside?: string }) {
  if (!events.length) return null
  return (
    <section className="today-sec" aria-labelledby={id} data-section={id}>
      <div className="today-pad">
        <ListHead id={id} first={first} aside={aside}>
          {title}
        </ListHead>
      </div>
      {bands ? events.map((e) => <EventBand key={e.id} event={e} />) : <div className="today-rows">{events.map((e) => <EventRow key={e.id} event={e} />)}</div>}
    </section>
  )
}

/**
 * The band with a sentence (SPEC 4.6): "Bugün maç yok", when the first match is, and that the
 * favourites follow when there are any.
 */
function Quiet({ tomorrow, favorites }: { tomorrow: TodayEvent[]; favorites: boolean }) {
  const first = tomorrow[0]
  const when = first ? `İlk maç yarın${first.night ? ' gece' : ''}, saat ${clockAt(first.start)}.` : ''
  const small = [when, favorites ? 'Favorilerin aşağıda.' : ''].filter(Boolean).join(' ')
  return (
    <div className="today-say" data-say="quiet">
      <p className="today-say-big">Bugün maç yok</p>
      {small ? <p className="today-say-small">{small}</p> : null}
    </div>
  )
}

/**
 * The score-source-down band (SPEC 4.5), on top while the score service does not answer. `held`:
 * the matches it listed before are still in hand, so none is missing. `at`: its last answer.
 */
function NoScores({ held, at }: { held: boolean; at: number | null }) {
  return (
    <div className="today-say" data-say="noscore">
      <p className="today-say-big">Skorlar şu an gelmiyor</p>
      <p className="today-say-small">{held ? 'Maçlar skorsuz görünüyor.' : 'Yayın akışındaki maçlar skorsuz görünüyor. Akışta olmayan maçlar skorlar gelince geri gelir.'}</p>
      {at ? <p className="today-say-small">Son skor: {clockAt(at)}. Yeniden deneniyor.</p> : null}
    </div>
  )
}

export function TodayScreen(_props: AppScreenProps<'today'>) {
  const home = useLoad(() => api.home(), [])
  const changes = useFavoriteChanges()
  useServerEvent('catalog', home.reload)
  useServerEvent('favorites', (event) => {
    if (event.kind === 'live') home.reload()
  })
  // Back after a lost connection: favourites added meanwhile.
  useServerEvent('hello', home.reload)
  const today = useToday()
  useTodayRefresh()

  const view = today.view
  const events = view ? view.events : []
  const by = (state: TodayEvent['state']) => events.filter((e) => e.state === state)
  // Şimdi canlı: what is on air in this house first, then by start (the server's order).
  const onAir = useOnAir()
  const airing = onAir && onAir.item.kind === 'live' ? String(onAir.item.id) : null
  const live = airing ? by('live').filter((e) => eventOn(e, airing)).concat(by('live').filter((e) => !eventOn(e, airing))) : by('live')
  const soon = by('soon')
  const later = by('later')
  const tomorrow = by('tomorrow')
  const done = by('done')
  const guide = !!view && view.guide.available
  // A day with no matches: nothing of today at all, a guide to say so from.
  const quiet = guide && !live.length && !soon.length && !later.length && !done.length
  // The score service is on and has not answered for a while: said on top, above the day it leaves.
  const noScores = !!view && !quiet && !!view.scores && !!view.scores.error && events.length > 0
  // A channel taken off the favourites leaves at once.
  const favorites = home.data ? home.data.favoriteChannels.filter((c) => changes[c.id] !== false).slice(0, quiet ? FAVORITES_QUIET : FAVORITES_SHOWN) : []
  const favoriteRows = favorites.length ? (
    <section className="today-sec" aria-labelledby="today-favorites">
      <div className="today-pad">
        <ListHead id="today-favorites" first={!quiet && !noScores && !events.length}>
          Favoriler
        </ListHead>
        <div>
          {favorites.map((channel) => (
            <ChannelRow key={channel.id} channel={channel} groupId="favorites" guide onNow={liveLineOn(events, channel.id)} />
          ))}
        </div>
      </div>
    </section>
  ) : null

  // What is said at the end: where the day comes from, a failed guide fetch (the events from before
  // stay), a list without a guide, or a day that could not be read at all.
  const foot: string[] = []
  if (view && guide) foot.push(view.scores ? `${SOURCE_SCORES}${view.scores.at ? ` Son skor ${clockAt(view.scores.at)}.` : ''}` : SOURCE)
  if (view && view.guide.error) foot.push(view.guide.error)
  if (view && !view.guide.available) foot.push('Bu kanal listesinin yayın akışı yok; maçlar burada görünmez.')
  if (!view && today.error) foot.push('Bugünün maçları şu an alınamadı. Birazdan yeniden denenir.')
  const source = foot.length ? (
    <div className="today-foot-lines">
      {foot.map((line) => (
        <p key={line} className="today-source">
          {line}
        </p>
      ))}
    </div>
  ) : null

  if (quiet) {
    return (
      <div className="today">
        <div className="today-events" data-slot="today-events">
          <Quiet tomorrow={tomorrow} favorites={favorites.length > 0} />
        </div>
        {favoriteRows}
        <Section id="today-tomorrow" title="Yarın" events={tomorrow} bands={false} aside={view ? dayMonth(view.tomorrowDate) : undefined} />
        {source}
      </div>
    )
  }
  return (
    <div className="today">
      <div className="today-events" data-slot="today-events">
        {noScores ? <NoScores held={events.some((e) => e.id.indexOf(`${view!.scores!.source}-`) === 0)} at={view!.scores!.at} /> : null}
        <Section id="today-live" title="Şimdi canlı" events={live} bands first={!noScores} />
        <Section id="today-soon" title="Az sonra" events={soon} bands first={!noScores && !live.length} />
        <Section id="today-later" title="Daha sonra" events={later} bands={false} first={!noScores && !live.length && !soon.length} />
        <Section id="today-tomorrow" title="Yarın" events={tomorrow} bands={false} first={!noScores && !live.length && !soon.length && !later.length} />
        <Section id="today-done" title="Bitenler" events={done} bands={false} first={!noScores && !live.length && !soon.length && !later.length && !tomorrow.length} />
      </div>
      {favoriteRows}
      {source}
    </div>
  )
}
