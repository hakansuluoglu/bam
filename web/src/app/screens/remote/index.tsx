// The remote's live list (/kumanda), under the plate and the search field that the shell draws: the
// household's favourites, what was watched last, then the groups (countries behind "Yurt dışı").
// It is opened from Bugün until the remote becomes a layer over the tabs.
import { useEffect } from 'react'
import { api, itemKey, nav, useLoad, useOnAir, useServerEvent, type AppScreenProps } from '../../core'
import { ChannelRow, GroupList, ListHead, ListNote } from '../../ui'
import './remote.css'

/** How many recently watched channels the remote shows; the rest are one tap away. */
const RECENT_SHOWN = 5

export function RemoteScreen(_props: AppScreenProps<'remote'>) {
  const home = useLoad(() => api.home(), [])
  const groups = useLoad(() => api.groups('live'), [])
  useServerEvent('catalog', () => {
    home.reload()
    groups.reload()
  })
  useServerEvent('favorites', (event) => {
    if (event.kind === 'live') home.reload()
  })
  // Back after a lost connection: what was watched or added meanwhile.
  useServerEvent('hello', home.reload)
  // What was watched last changes whenever something new goes on air anywhere in the house.
  const onAir = useOnAir()
  const onAirKey = onAir ? itemKey(onAir.item) : null
  const reload = home.reload
  useEffect(() => {
    if (onAirKey) reload()
  }, [onAirKey, reload])

  const data = home.data
  const recent = data ? data.recentChannels : []
  const open = (group: string) => nav.go('live', { group })

  return (
    <div className="remote">
      <ListHead>Favoriler</ListHead>
      {data ? (
        data.favoriteChannels.length ? (
          data.favoriteChannels.map((channel) => <ChannelRow key={channel.id} channel={channel} groupId="favorites" />)
        ) : (
          <ListNote>Henüz favori yok. Bir kanalın okuna dokun, sonra "Favorilere ekle".</ListNote>
        )
      ) : home.error ? (
        <ListNote>{home.error.message}</ListNote>
      ) : null}

      <ListHead>Son izlenenler</ListHead>
      {data ? (
        recent.length ? (
          <>
            {recent.slice(0, RECENT_SHOWN).map((channel) => (
              <ChannelRow key={channel.id} channel={channel} groupId="recent" />
            ))}
            {recent.length > RECENT_SHOWN ? (
              <button type="button" className="remote-more" onClick={() => open('recent')}>
                Hepsini göster ({recent.length})
              </button>
            ) : null}
          </>
        ) : (
          <ListNote>Henüz bir şey izlenmedi.</ListNote>
        )
      ) : null}

      <ListHead>Gruplar</ListHead>
      {groups.data ? <GroupList groups={groups.data} onPick={open} /> : groups.error ? <ListNote>{groups.error.message}</ListNote> : null}
    </div>
  )
}
