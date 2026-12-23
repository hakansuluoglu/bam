// Favourite channels as the whole app sees them. A list keeps the channel objects it loaded; a
// toggle (here or on another screen, via the `favorites` event) is recorded here so every row of
// every list shows the new state at once, without reloading the list.
import { api } from '../../shared/api'
import { copy } from '../../shared/copy'
import { useStore } from '../../shared/react'
import { createStore } from '../../shared/store'
import type { Channel } from '../../shared/types'
import { session } from './runtime'
import { toast } from './toast'

const changes = createStore<Record<string, boolean>>({})

function record(id: string, on: boolean): void {
  const next: Record<string, boolean> = Object.assign({}, changes.get())
  next[id] = on
  changes.set(next)
}

let listening = false

/** Called once by the shell at start. */
export function followFavorites(): void {
  if (listening) return
  listening = true
  session.on('favorites', (event) => {
    if (event.kind === 'live') record(String(event.id), event.on)
  })
  // A refreshed catalogue comes with the truth in every channel object.
  session.on('catalog', () => changes.set({}))
}

/** Whether this channel is a favourite now. */
export function useFavorite(channel: Pick<Channel, 'id' | 'favorite'>): boolean {
  const known = useStore(changes)
  return Object.prototype.hasOwnProperty.call(known, channel.id) ? known[channel.id] : channel.favorite
}

/** Every favourite change seen since the lists were loaded: lists of favourites reload when it changes. */
export function useFavoriteChanges(): Record<string, boolean> {
  return useStore(changes)
}

/** Adds or removes the channel, shows it at once, and says so. On failure the row returns to what it was. */
export function toggleFavorite(channel: Pick<Channel, 'id' | 'name' | 'favorite'>): Promise<boolean> {
  const known = changes.get()
  const before = Object.prototype.hasOwnProperty.call(known, channel.id) ? known[channel.id] : channel.favorite
  record(channel.id, !before)
  return api.setFavorite('live', channel.id, !before).then(
    (answer) => {
      record(channel.id, answer.on)
      toast(answer.on ? copy.favoriteAdded(channel.name) : copy.favoriteRemoved(channel.name))
      return answer.on
    },
    (error: Error) => {
      record(channel.id, before)
      toast(error.message)
      return before
    },
  )
}
