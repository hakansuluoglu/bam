// The one-connection question (SPEC 4.8), asked for every start on this screen that would end what
// another screen plays: "Telefonda aç" on an event, a tap on a row's name, a film's or an episode's
// "izle". Nothing is requested before the answer: the player holds the start (`idle` with an item)
// and the shell draws the question. A switch on this screen never asks, nor does "TV'de aç".
import { playableHere } from '../../shared/playable'
import { onAirOf } from '../../shared/session'
import { createStore, type ReadStore } from '../../shared/store'
import type { ChannelDetail, Device, TodayEvent } from '../../shared/types'
import { player, router, session, video } from './runtime'
import { eventName, noteEventStart, shownOnNow, todayStore } from './today'
import { openOnTv, type TvTarget } from './tv'
import { itemTitle } from './words'

export interface AskState {
  open: boolean
  /** The head: the event, or what would start ("Zirve Spor 1", "Ahlat Ağacı"). */
  title: string
  /** What a start here opens, as the choices say it: "Zirve Spor 1, televizyon kapanır". */
  name: string
  /** The same thing for "Televizyonda aç". */
  target: TvTarget | null
  /** The screen whose stream a start here would end, and what it plays ("Karadağ Spor – Liman Gücü", "Atlas Spor"). */
  device: Pick<Device, 'name' | 'kind'> | null
  what: string
}

const askState = createStore<AskState>({ open: false, title: '', name: '', target: null, device: null, what: '' })

export const askStore: ReadStore<AskState> = askState

/** Opens the player; from the Kumanda layer it takes the layer's place, so "Küçült" does not land on an empty layer. */
export function openPlayer(): void {
  const name = router.current().name
  if (name === 'remote') router.replace('player')
  else if (name !== 'player') router.go('player')
}

/**
 * Right after a start here, inside the tap: when the player holds it because another screen has
 * something else on air, the question is asked; otherwise the player opens (a film only the
 * television can open shows the player's own page for that).
 */
export function openOrAsk(title: string, name: string, target: TvTarget): void {
  const now = player.getSnapshot()
  const item = now.item
  const held = now.state === 'idle' && !!item && (item.kind === 'live' || playableHere(item.src, video))
  const state = session.state.get()
  const onAir = onAirOf(state.devices, state.device ? state.device.id : null)
  if (!held || !onAir || onAir.here) return openPlayer()
  const today = todayStore.get()
  const shown = onAir.item.kind === 'live' ? shownOnNow(today.view, today.at, String(onAir.item.id)) : null
  askState.set({ open: true, title, name, target, device: onAir.device, what: shown ? eventName(shown) : itemTitle(onAir.item) })
}

/**
 * "Telefonda aç" on an event: plays `channel` here and opens the player, or asks first when that
 * would end what another screen plays. The event is noted, so the strip and the player name the
 * match while its channel plays. Call it inside the tap (an iPhone starts video only from a touch).
 */
export function openEventHere(event: TodayEvent, channel: ChannelDetail): void {
  noteEventStart(event.id, channel.id)
  player.playChannel(channel)
  openOrAsk(eventName(event), channel.name, { channel: { id: channel.id, name: channel.name, variants: [], preferred: 0 } })
}

/**
 * The answer: 'here' takes the connection and plays here (inside the tap), 'tv' sends the same thing
 * to the television instead, null ("Vazgeç") lets the other screen play on.
 */
export function answerAsk(choice: 'here' | 'tv' | null): void {
  const state = askState.get()
  if (!state.open) return
  askState.set(Object.assign({}, state, { open: false }))
  if (choice === 'here') {
    player.restart()
    openPlayer()
    return
  }
  // The held start is dropped: nothing of it was ever requested.
  player.stop()
  if (choice === 'tv' && state.target) void openOnTv(state.target)
}
