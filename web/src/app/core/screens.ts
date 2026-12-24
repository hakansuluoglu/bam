// Which component draws which screen. Each lives in its owner's directory under ../screens and
// exports exactly this name.
import type { ComponentType } from 'react'
import { FilmsScreen } from '../screens/films'
import { LiveScreen } from '../screens/live'
import { PlayerScreen } from '../screens/player'
import { RemoteScreen } from '../screens/remote'
import { SeriesScreen } from '../screens/series'
import { SettingsScreen } from '../screens/settings'
import { SetupScreen } from '../screens/setup'
import { TodayScreen } from '../screens/today'
import type { AppScreen, AppScreenProps } from './contracts'

export const SCREENS: { [N in AppScreen]: ComponentType<AppScreenProps<N>> } = {
  today: TodayScreen,
  live: LiveScreen,
  // Kanallar searching: the same screen, the results in place of its lists.
  search: LiveScreen,
  films: FilmsScreen,
  series: SeriesScreen,
  player: PlayerScreen,
  setup: SetupScreen,
  settings: SettingsScreen,
  remote: RemoteScreen,
}
