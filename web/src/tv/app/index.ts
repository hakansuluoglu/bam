// Everything a television screen may use from the shell. Import from here ('../../app'), not from
// the files behind it.
import { useSyncExternalStore } from 'react'
import { usePlayerProgress as useProgressOf, usePlayerSnapshot, useOnAir as useOnAirOf, useServerEvent as useEventOf, useStore } from '../../shared/react'
import type { PlayerProgress, PlayerSnapshot } from '../../shared/player'
import type { OnAir, SessionState } from '../../shared/session'
import type { ServerEvents, Status } from '../../shared/types'
import type { Navigation, Route, ShellState } from './contracts'
import { bootStore, player, router, session, shellStore, video } from './runtime'

export * from './contracts'
export { api } from '../../shared/api'
export { useKeys } from './keys'
export { platformBack, setPictureWindow, STAGE_WIDTH, STAGE_HEIGHT, type StageRect } from './platform'
export { useTvFocusable, FocusContext, setFocus, getCurrentFocusKey, doesFocusableExist } from './focus'
export { useLoad, useStore } from '../../shared/react'
export { BROWSE_SCREENS, isBrowse } from './router'
/** Who has the stream now, as the taken row and the shell's toast say it. */
export { takenLine } from './taken'
/** Reads the server's status again, after a screen changed a household setting (useStatus follows). */
export { readStatus as reloadStatus } from './status'

/** The session with the server: device id, event stream, play and control on other screens. */
export { session }
/** The player. Screens call it; they never touch the <video> element or stream addresses. */
export { player }
/** The <video> element, for the player screen's geometry only (the picture window, DESIGN.md 6.6). */
export { video }
export const nav: Navigation = router

/** The screen that is showing. */
export function useRoute(): Route {
  useSyncExternalStore(router.subscribe, router.entry)
  return router.current()
}

/** Where focus is (screen or nav row), pointer mode, whether digits were seen. */
export function useShell(): ShellState {
  return useStore(shellStore)
}

/** true while the remote's focus is in this screen; false while it is in the header's nav row: hide the plate then. */
export function useScreenFocused(): boolean {
  return useStore(shellStore).focus === 'screen'
}

/** The player's state: re-renders on transitions only. */
export function usePlayer(): PlayerSnapshot {
  return usePlayerSnapshot(player)
}

/** Position, duration, buffer: re-renders about once a second. */
export function usePlayerProgress(): PlayerProgress {
  return useProgressOf(player)
}

/** What is on air in the house and on which screen, or null. */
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

/** The server's status as read at start (counts, settings, addresses); null until it answered. */
export function useStatus(): Status | null {
  return useStore(bootStore).status
}

/** true once the fonts are loaded: text can be measured (the name ladder). */
export function useFontsReady(): boolean {
  return useStore(bootStore).fontsReady
}
