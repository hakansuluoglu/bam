// Everything a phone or desktop screen may use from the shell. Import from here ('../../core').
import { useSyncExternalStore } from 'react'
import { usePlayerProgress as useProgressOf, usePlayerSnapshot, useOnAir as useOnAirOf, useServerEvent as useEventOf, useStore } from '../../shared/react'
import type { PlayerProgress, PlayerSnapshot } from '../../shared/player'
import type { OnAir, SessionState } from '../../shared/session'
import type { ServerEvents, Status } from '../../shared/types'
import type { AppNavigation, AppRoute } from './contracts'
import { bootStore, player, router, session, video } from './runtime'
import { tvSendStore, type TvSendState } from './tv'

export * from './contracts'
export { api } from '../../shared/api'
export { useLoad, useStore } from '../../shared/react'
export { PATHS } from './router'
export { reloadStatus } from './boot'

/** The session with the server: device id, events, `session.play(...)` to send something to the television. */
export { session }
/** The player of this device. */
export { player }
/** The <video> element, for the player screen to place. */
export { video }
export const nav: AppNavigation = router

// --- the remote: sending to the television, controls, what is on air --------------------------
export {
  openOnTv, targetKey, targetVariant, itemKey, tvSendStore, handoverStore, tvOffStore, answerTvOff, type TvTarget, type TvOutcome, type TvSendResult,
  type TvSendState, type HandoverState, type TvOffState,
} from './tv'
export {
  tvDeviceOf, tvItemKeyOf, tvItemOf, useTv, useTvItemKey, useTvItem, useTvStatus, positionNow, controlOnAir, takeHere, sendHereToTv, useChannelDetail,
  playChannelHere, playMovieHere, playEpisodeHere,
} from './remote'
export { askStore, openEventHere, answerAsk, type AskState } from './ask'
export { useFavorite, useFavoriteChanges, toggleFavorite } from './favorites'
export { useOffline, retryConnection } from './connection'
export { toast, toastStore, type ToastState } from './toast'
export { words, placeOf, selfPlace, itemTitle, capitalised } from './words'
export { useFontsReady } from './fonts'
export { useNowNext, nowNextOf, type NowNext } from './guide'
export {
  useToday, useTodayRefresh, nextAskIn, todayStore, findEvents, foldText, eventName, eventLine, eventChannel, eventOn, eventChannelWords, eventSub, useChannelOf,
  liveLineOn, scoreOf, eventTop, eventState, eventTitleLine, eventRowName, eventRowSub, eventChannelSentence, dayMonth, chooseChannel, pickStore, openPick,
  closePick, noteEventStart, shownOnNow, useShownOn, otherLiveEvents, type TodayState, type EventScore,
} from './today'

export function useRoute(): AppRoute {
  useSyncExternalStore(router.subscribe, router.entry)
  return router.current()
}

/** The player's state: re-renders on transitions only. */
export function usePlayer(): PlayerSnapshot {
  return usePlayerSnapshot(player)
}

/** Position, duration, buffer: re-renders about once a second. */
export function usePlayerProgress(): PlayerProgress {
  return useProgressOf(player)
}

/** What is on air in the house and on which screen, or null: what the Kumanda plate shows. */
export function useOnAir(): OnAir | null {
  return useOnAirOf(session)
}

/** Runs `listener` for every server event of that name while the component is mounted ('catalog', 'favorites', 'taken', ...). */
export function useServerEvent<E extends keyof ServerEvents>(event: E, listener: (data: ServerEvents[E]) => void): void {
  useEventOf(session, event, listener)
}

export function useSession(): SessionState {
  return useStore(session.state)
}

/** The server's status (counts, settings, addresses); null until it answered. */
export function useStatus(): Status | null {
  return useStore(bootStore).status
}

/** The last "TV'de aç" and where it stands (sending, sent, waiting for the television to wake). */
export function useTvSend(): TvSendState {
  return useStore(tvSendStore)
}
