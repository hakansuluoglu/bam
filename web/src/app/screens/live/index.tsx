// Kanallar (SPEC 5), under the search field the shell draws at its top: the household's favourite
// channels, the hint, then the groups ("Son izlenenler" first; the group of the channel on air
// carries the lamp). From two typed characters on, the search results (./search.tsx) take their
// place: `/ara?q=` is Kanallar searching, drawn by this same screen so nothing under the field
// reloads while the address follows the text. Inside a group, its channels as a plain scrolling
// list (no drums on touch, DESIGN.md 8); "Yurt dışı" opens the countries, a country its channels.
// Every channel row plays here on a tap of its name and has "TV'de aç".
import type { Channel, Group } from '../../../shared/types'
import type { TodayEvent } from '../../../shared/types'
import {
  api, eventLine, eventOn, nav, session, useChannelOf, useFavoriteChanges, useLoad, useOnAir, useServerEvent, useToday, words, type AppScreenProps,
} from '../../core'
import { ChannelRow, ChevronLeftGlyph, GroupList, ListHead, ListNote } from '../../ui'
import { SearchResults } from './search'
import './live.css'

const PINNED: Record<string, string> = { favorites: 'Favoriler', recent: 'Son izlenenler', abroad: 'Yurt dışı' }

/** The largest page the server gives; the biggest group in a real catalogue is about half of it. */
const PAGE = 500

function loadChannels(group: string): Promise<Channel[]> {
  if (group === 'favorites') return api.channels({ favorites: true, limit: PAGE }).then((page) => page.items)
  if (group === 'recent') return api.home().then((home) => home.recentChannels)
  return api.channels({ group, limit: PAGE }).then((page) => page.items)
}

function titleOf(group: string, groups: Group[] | null): string {
  if (PINNED[group]) return PINNED[group]
  const found = groups ? groups.filter((g) => g.id === group)[0] : null
  return found ? found.name : ''
}

/** Where the back arrow leads: a country back to the countries, anything else to the groups. */
function parentOf(group: string, groups: Group[] | null): { group?: string } {
  const found = groups ? groups.filter((g) => g.id === group)[0] : null
  return (found && found.abroad) || group.indexOf('abroad:') === 0 ? { group: 'abroad' } : {}
}

function Channels({ group }: { group: string }) {
  const list = useLoad(() => loadChannels(group), [group])
  const changes = useFavoriteChanges()
  useServerEvent('catalog', list.reload)
  if (!list.data) return list.error ? <ListNote>{list.error.message}</ListNote> : null
  // In Favoriler a channel taken off the list leaves it at once.
  const items = group === 'favorites' ? list.data.filter((c) => changes[c.id] !== false) : list.data
  if (!items.length) {
    if (group === 'favorites') return <ListNote>Henüz favori yok. Bir kanalın okuna dokun, sonra "Favorilere ekle".</ListNote>
    if (group === 'recent') return <ListNote>Henüz bir şey izlenmedi.</ListNote>
    return <ListNote>Bu grupta kanal yok.</ListNote>
  }
  return (
    <>
      {items.map((channel) => (
        <ChannelRow key={channel.id} channel={channel} groupId={group} />
      ))}
    </>
  )
}

/** The groups that hold the channel on air in the house (here or on another screen), for the lamp. */
function useOnAirGroups(): string[] {
  const onAir = useOnAir()
  const channel = useChannelOf(onAir && onAir.item.kind === 'live' ? onAir.item.id : null)
  return channel ? channel.groups : []
}

/** The live event a channel shows now, said on one line; else undefined. */
function liveOn(events: TodayEvent[], channel: Channel): string | undefined {
  const event = events.filter((e) => e.state === 'live' && eventOn(e, channel.id))[0]
  return event ? eventLine(event) : undefined
}

/** Kanallar itself: Favoriler (when there are any) with the hint, then Gruplar. */
function Home({ favorites, groups, onPick }: { favorites: Channel[]; groups: { data: Group[] | null; error: Error | null }; onPick: (id: string) => void }) {
  const lit = useOnAirGroups()
  const today = useToday()
  const events = today.view ? today.view.events : []
  return (
    <div className="live live--root">
      {favorites.length ? (
        <section aria-labelledby="live-favorites">
          <ListHead id="live-favorites" first>
            Favoriler
          </ListHead>
          <div>
            {favorites.map((channel) => (
              <ChannelRow key={channel.id} channel={channel} groupId="favorites" guide onNow={liveOn(events, channel)} />
            ))}
          </div>
          <p className="live-hint">{words.channelsHint(session.kind)}</p>
        </section>
      ) : null}
      <section aria-labelledby="live-groups">
        <ListHead id="live-groups" first={!favorites.length}>
          Gruplar
        </ListHead>
        {groups.data ? <GroupList groups={groups.data} onPick={onPick} pinned onAir={lit} /> : groups.error ? <ListNote>{groups.error.message}</ListNote> : null}
      </section>
    </div>
  )
}

/** `/kanallar` (a group with `?group=`) and `/ara?q=`, Kanallar searching. */
export function LiveScreen({ params }: AppScreenProps<'live'> | AppScreenProps<'search'>) {
  const group = 'group' in params ? params.group ?? '' : ''
  const query = ('q' in params ? params.q ?? '' : '').trim()
  const groups = useLoad(() => api.groups('live'), [])
  useServerEvent('catalog', groups.reload)
  // Kanallar's own page shows the favourites. Kept while a group is open (the same screen), so they
  // are there at once on the way back.
  const favorites = useLoad(() => loadChannels('favorites'), [])
  const changes = useFavoriteChanges()
  useServerEvent('catalog', favorites.reload)
  useServerEvent('favorites', (event) => {
    if (event.kind === 'live') favorites.reload()
  })
  // Back after a lost connection: favourites added meanwhile.
  useServerEvent('hello', favorites.reload)
  // The day's events, read now so the first search for a team finds them in hand.
  useToday()
  const open = (id: string) => nav.go('live', { group: id })

  if (!group) {
    if (query.length >= 2) return <SearchResults query={query} />
    // A channel taken off the favourites leaves at once.
    const shown = favorites.data ? favorites.data.filter((c) => changes[c.id] !== false) : []
    return <Home favorites={shown} groups={groups} onPick={open} />
  }
  const parent = parentOf(group, groups.data)
  return (
    <div className="live">
      <div className="live-head">
        <button type="button" className="live-back" aria-label="Geri" onClick={() => nav.up('live', parent)}>
          <ChevronLeftGlyph />
        </button>
        <h1 className="live-title">{titleOf(group, groups.data)}</h1>
      </div>
      <div className="live-list">
        {group === 'abroad' ? (
          groups.data ? <GroupList groups={groups.data} onPick={open} abroad /> : null
        ) : (
          <Channels key={group} group={group} />
        )}
      </div>
    </div>
  )
}
