// Which component draws which screen. Each lives in its owner's directory under ../screens and
// exports exactly this name.
import type { ComponentType } from 'react'
import { FilmsScreen } from '../screens/films'
import { HomeScreen } from '../screens/home'
import { LiveScreen } from '../screens/live'
import { PlayerScreen } from '../screens/player'
import { SearchScreen } from '../screens/search'
import { SeriesScreen } from '../screens/series'
import { SettingsScreen } from '../screens/settings'
import { SetupScreen } from '../screens/setup'
import type { AppScreen, AppScreenProps } from './contracts'

export const SCREENS: { [N in AppScreen]: ComponentType<AppScreenProps<N>> } = {
  home: HomeScreen,
  live: LiveScreen,
  search: SearchScreen,
  films: FilmsScreen,
  series: SeriesScreen,
  player: PlayerScreen,
  setup: SetupScreen,
  settings: SettingsScreen,
}
