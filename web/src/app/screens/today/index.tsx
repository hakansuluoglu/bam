// Bugün (/): the page the app opens on (SPEC 4, DESIGN.md 10.4). The day's events from GET /api/today
// in the order of the page: Şimdi canlı and Az sonra as bands, Daha sonra, Yarın and Bitenler as
// time-led rows, then the household's first four favourite channels and the source line. A section
// with nothing in it is not drawn; a day with no matches opens with a sentence and the favourites.
//
// No score service is chosen (`scores: null`): that is no fault, so nothing alarms about it. Events
// come from the provider's guide alone, with no score, and the source line says only that. The
// score-source-down band of SPEC 4.5 is for a service that was chosen and stopped answering; with
// none chosen it would stand on top of the opening screen for good and say "şu an".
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
  // A channel taken off the favourites leaves at once.
  const favorites = home.data ? home.data.favoriteChannels.filter((c) => changes[c.id] !== false).slice(0, quiet ? FAVORITES_QUIET : FAVORITES_SHOWN) : []
  const favoriteRows = favorites.length ? (
    <section className="today-sec" aria-labelledby="today-favorites">
      <div className="today-pad">
        <ListHead id="today-favorites" first={!quiet && !events.length}>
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
  if (view && guide) foot.push(SOURCE)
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
        <Section id="today-live" title="Şimdi canlı" events={live} bands first />
        <Section id="today-soon" title="Az sonra" events={soon} bands first={!live.length} />
        <Section id="today-later" title="Daha sonra" events={later} bands={false} first={!live.length && !soon.length} />
        <Section id="today-tomorrow" title="Yarın" events={tomorrow} bands={false} first={!live.length && !soon.length && !later.length} />
        <Section id="today-done" title="Bitenler" events={done} bands={false} first={!live.length && !soon.length && !later.length && !tomorrow.length} />
      </div>
      {favoriteRows}
      {source}
    </div>
  )
}
