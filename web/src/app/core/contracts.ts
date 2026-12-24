// The contracts of the phone and desktop app: what a screen may rely on from the shell and the
// player. Types only. The shell is in this directory (app-core), the player in ../player
// (app-player). A screen imports from '../../core' and never from another screen.
import type { PhonePlayerApi } from '../player'

export type AppScreen = 'today' | 'live' | 'search' | 'films' | 'series' | 'player' | 'setup' | 'settings' | 'remote'

/** The four tabs of the phone layout, in their order: Bugün, Kanallar, Filmler, Diziler. */
export type AppTab = 'today' | 'live' | 'films' | 'series'

/** What each screen can be opened with. Params travel in the page address, so a reload keeps them. */
export interface AppScreenParams {
  today: Record<string, never>
  live: { group?: string }
  /** Kanallar searching (`/ara`): the same screen as `live` without a group, the text in `q`. */
  search: { q?: string }
  films: { group?: string; film?: string }
  series: { group?: string; series?: string; season?: string }
  player: Record<string, never>
  /** `adim`: the step Ayarlar opens (replace the link, the television). */
  setup: { adim?: 'baglanti' | 'televizyon' }
  settings: { section?: string }
  /** The Kumanda layer (SPEC 6.4): the plate and the keys for what another screen plays, opened from the strip. */
  remote: Record<string, never>
}

export interface AppRoute<N extends AppScreen = AppScreen> {
  name: N
  params: AppScreenParams[N]
}

export interface AppNavigation {
  current(): AppRoute
  /** Opens a screen and adds it to the browser's history (the phone's back gesture returns). */
  go<N extends AppScreen>(name: N, params?: AppScreenParams[N]): void
  /** Opens a screen in place of the current one (no history entry): tab switches, redirects. */
  replace<N extends AppScreen>(name: N, params?: AppScreenParams[N]): void
  /** One step back in history; to Bugün when there is none. */
  back(): void
  /**
   * To the screen above this one (a group's list from a channel list, the films from a film): back
   * in history when that is the page this one was opened from, otherwise in place of this one. A
   * back arrow on screen uses this, so it never leaves the app or lands somewhere unexpected.
   */
  up<N extends AppScreen>(name: N, params?: AppScreenParams[N]): void
  subscribe(listener: () => void): () => void
}

export interface AppScreenProps<N extends AppScreen> {
  params: AppScreenParams[N]
}

/**
 * The phone and desktop player: the shared contract, implemented in ../player by app-player. It plays
 * on THIS device. Sending something to the television is not the player's work: use `session.play`.
 */
export type AppPlayerApi = PhonePlayerApi

/** Which layout the page is in. Under 1100 px the phone layout, at most 480 wide and centred. */
export type AppLayout = 'phone' | 'page'
