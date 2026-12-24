// Bugün (/): the page the app opens on (DESIGN.md 8, 10.4). The day's events come first, then the
// household's first four favourite channels end the page. A section with nothing in it is not drawn.
import { api, nav, useFavoriteChanges, useLoad, useServerEvent, type AppScreenProps } from '../../core'
import { ChannelRow, GroupRow, ListHead } from '../../ui'
import './today.css'

/** Bugün shows the first four favourites; all of them are in Kanallar. */
const FAVORITES_SHOWN = 4

/**
 * The place of the day's events (GET /api/today: Şimdi canlı, Az sonra, Daha sonra, Yarın,
 * Bitenler), which are not drawn yet. Until the remote becomes a layer over the tabs, the way into
 * it waits here.
 */
function Events() {
  return (
    <div className="today-events" data-slot="today-events">
      <GroupRow name="Kumanda" onClick={() => nav.go('remote')} />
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
  // A channel taken off the favourites leaves at once.
  const favorites = home.data ? home.data.favoriteChannels.filter((c) => changes[c.id] !== false).slice(0, FAVORITES_SHOWN) : []

  return (
    <div className="today">
      <Events />
      {favorites.length ? (
        <section aria-labelledby="today-favorites">
          <ListHead id="today-favorites">Favoriler</ListHead>
          {favorites.map((channel) => (
            <ChannelRow key={channel.id} channel={channel} groupId="favorites" />
          ))}
        </section>
      ) : null}
    </div>
  )
}
