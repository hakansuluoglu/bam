// Which component draws which screen. Each lives in its owner's directory under ../screens and
// exports exactly this name.
import type { ComponentType } from 'react'
import { FilmsScreen } from '../screens/films'
import { LiveScreen } from '../screens/live'
import { PlayerScreen } from '../screens/player'
import { SearchScreen } from '../screens/search'
import { SeriesScreen } from '../screens/series'
import { SettingsScreen } from '../screens/settings'
import { SetupScreen } from '../screens/setup'
import type { ScreenName, ScreenProps } from './contracts'

export const SCREENS: { [N in ScreenName]: ComponentType<ScreenProps<N>> } = {
  live: LiveScreen,
  player: PlayerScreen,
  films: FilmsScreen,
  series: SeriesScreen,
  search: SearchScreen,
  settings: SettingsScreen,
  setup: SetupScreen,
}
