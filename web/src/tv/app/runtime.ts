// The television app's single instances: one session, one router, one player, one shell state.
// Created once when the page loads. Screens reach them through './index'.
//
// ../player must not import from this directory: the player is created while this module is
// still loading. It gets what it needs as arguments and from web/src/shared.
import { tvPageKind } from '../../shared/device'
import { env } from '../../shared/env'
import { createSession, type Session } from '../../shared/session'
import { createStore, type Store } from '../../shared/store'
import type { Status } from '../../shared/types'
import { createPlayer } from '../player'
import type { BrowseScreen, Route, ScreenName, ShellState, TvPlayerApi } from './contracts'
import { BROWSE_SCREENS, createRouter, isBrowse, type Router } from './router'

/** The one <video> element of the app. It is part of tv.html and is never created or removed by code. */
export const video = document.getElementById('video') as HTMLVideoElement

export const session: Session = createSession(tvPageKind())

/** `/tv?screen=films` opens on that screen: for building and for screenshots. */
function firstRoute(): Route {
  const wanted = env.query('screen') as ScreenName | null
  const names: ScreenName[] = ['live', 'player', 'films', 'series', 'search', 'settings', 'setup']
  return { name: wanted && names.indexOf(wanted) >= 0 ? wanted : 'live', params: {} }
}

export const router: Router = createRouter(firstRoute())

export const player: TvPlayerApi = createPlayer({ video, session })

const startScreen = router.current().name
export const shellStore: Store<ShellState> = createStore<ShellState>({
  focus: 'screen',
  navItem: isBrowse(startScreen) ? startScreen : BROWSE_SCREENS[0],
  pointer: false,
  digitsSeen: false,
})

export interface BootState {
  /** null until the server answered once. */
  status: Status | null
  /** The server is out of reach, at start or later (status.ts decides): the shell shows "Sunucuya ulaşılamıyor" on the band. */
  unreachable: boolean
  /** The ten font cuts are loaded: names can be measured for the ladder. */
  fontsReady: boolean
}

export const bootStore: Store<BootState> = createStore<BootState>({ status: null, unreachable: false, fontsReady: false })

export function setNavItem(item: BrowseScreen): void {
  shellStore.patch({ navItem: item })
}
