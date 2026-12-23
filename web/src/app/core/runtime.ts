// The phone and desktop app's single instances: one session, one router, one player.
//
// ../player must not import from this directory: the player is created while this module is
// still loading. It gets what it needs as arguments and from web/src/shared.
import { touchPageKind } from '../../shared/device'
import { createSession, type Session } from '../../shared/session'
import { createStore, type Store } from '../../shared/store'
import type { Status } from '../../shared/types'
import { createPlayer } from '../player'
import type { AppPlayerApi } from './contracts'
import { createAppRouter, type AppRouter } from './router'

/** The one <video> element of the page (index.html). On iPhone a video may only start from a touch, so the element must already exist when the touch happens. */
export const video = document.getElementById('video') as HTMLVideoElement

export const session: Session = createSession(touchPageKind())
export const router: AppRouter = createAppRouter()
export const player: AppPlayerApi = createPlayer({ video, session })

export interface BootState {
  /** null until the server answered once. */
  status: Status | null
  /** The server could not be reached at start. */
  unreachable: boolean
}

export const bootStore: Store<BootState> = createStore<BootState>({ status: null, unreachable: false })
