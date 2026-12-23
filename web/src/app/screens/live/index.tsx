// Kanallar: the groups, and inside a group its channels as a plain scrolling list (no drums on
// touch, DESIGN.md 8). "Yurt dışı" opens the countries, a country its channels. Every channel row
// plays here on a tap of its name and has "TV'de aç".
import type { Channel, Group } from '../../../shared/types'
import { api, nav, useFavoriteChanges, useLoad, useServerEvent, type AppScreenProps } from '../../core'
import { ChannelRow, ChevronLeftGlyph, GroupList, ListNote } from '../../ui'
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

export function LiveScreen({ params }: AppScreenProps<'live'>) {
  const group = params.group ?? ''
  const groups = useLoad(() => api.groups('live'), [])
  useServerEvent('catalog', groups.reload)
  const open = (id: string) => nav.go('live', { group: id })

  if (!group) {
    return (
      <div className="live live--root">
        {groups.data ? <GroupList groups={groups.data} onPick={open} pinned /> : groups.error ? <ListNote>{groups.error.message}</ListNote> : null}
      </div>
    )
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
