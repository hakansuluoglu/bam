// The phone and desktop shell (DESIGN.md 8): the header (wordmark, Ayarlar), the screen, the on-air
// strip, the tab bar of four tabs, and the toast at the bottom. Screens fill the space between.
// Kanallar's search field belongs to two routes, `/kanallar` and `/ara` (Kanallar searching): the shell
// draws it itself and keeps it, and the Kanallar screen under it, mounted between the two, so the
// field keeps its focus while the address follows the text and nothing under it reloads.
// The shell also owns the page's one <video>: `VideoPlace` sets the body class that places it (in the
// player, or in the strip), whatever route is open.
import { useEffect, useLayoutEffect, useRef, type ComponentType } from 'react'
import { copy } from '../../shared/copy'
import { useStore } from '../../shared/react'
import { VideoPlace } from '../screens/player/place'
import { OnAirStrip, useStripKind } from '../screens/player/strip'
import { AskSheet, BandSentence, ChannelsGlyph, FilmsGlyph, PickSheet, SearchTop, SeriesGlyph, SlidersGlyph, TodayGlyph, ToastHost, TvOffSheet } from '../ui'
import { reloadStatus, startApp } from './boot'
import type { AppRoute, AppScreen, AppScreenProps, AppTab } from './contracts'
import { useRoute } from './index'
import { bootStore, router } from './runtime'
import { SCREENS } from './screens'
import { words } from './words'

const TABS: Array<{ screen: AppTab; label: string; Glyph: ComponentType<{ on: boolean }> }> = [
  { screen: 'today', label: 'Bugün', Glyph: TodayGlyph },
  { screen: 'live', label: 'Kanallar', Glyph: ChannelsGlyph },
  { screen: 'films', label: 'Filmler', Glyph: FilmsGlyph },
  { screen: 'series', label: 'Diziler', Glyph: SeriesGlyph },
]

/**
 * Screens that are a whole page of their own: no header, no tab bar and no strip from the shell. The
 * player and the Kumanda layer are the strip opened up; setup comes before anything can play.
 */
const BARE: AppScreen[] = ['player', 'setup', 'remote']

/** The tab a screen belongs to (search is Kanallar's); null for a screen pushed over the tabs (Ayarlar). */
function tabOf(name: AppScreen): AppTab | null {
  if (name === 'search') return 'live'
  return name === 'today' || name === 'live' || name === 'films' || name === 'series' ? name : null
}

/** The routes under Kanallar's search field: Kanallar's own page (not a group in it) and search. */
function underSearch(route: AppRoute): boolean {
  return route.name === 'search' || (route.name === 'live' && !(route.params as { group?: string }).group)
}

function TabBar({ current }: { current: AppTab }) {
  return (
    <nav className="app-tabs" aria-label="Bölümler">
      {TABS.map(({ screen, label, Glyph }) => {
        const here = screen === current
        return (
          <button
            type="button"
            key={screen}
            className={here ? 'app-tab app-tab--here' : 'app-tab'}
            aria-current={here ? 'page' : undefined}
            onClick={() => router.replace(screen)}
          >
            <Glyph on={here} />
            <span className="app-tab-label">{label}</span>
          </button>
        )
      })}
    </nav>
  )
}

/** The header of the tabs: the wordmark, and Ayarlar (no tab of its own) at its end. */
function Header() {
  return (
    <header className="app-head">
      <span className="app-wordmark">Bam</span>
      <button type="button" className="app-head-btn" aria-label="Ayarlar" onClick={() => router.go('settings')}>
        <SlidersGlyph />
      </button>
    </header>
  )
}

/**
 * A new screen starts at the top. Moving between Kanallar and its search keeps the place: the field
 * the person is typing in must not jump.
 */
function useScrollOnScreenChange(route: AppRoute, entry: number): void {
  const last = useRef<{ name: AppScreen; key: string; search: boolean } | null>(null)
  const name = route.name
  const search = underSearch(route)
  useLayoutEffect(() => {
    const key = location.pathname + location.search
    const before = last.current
    last.current = { name, key, search }
    if (!before) return
    if (search && before.search) return
    if (before.name !== name || before.key !== key) window.scrollTo(0, 0)
  }, [name, search, entry])
}

/**
 * Keyboard focus scrolls a row clear of the shell's fixed parts: the page's scroll padding follows the
 * tab bar (and the strip over it) at the bottom and the sticky search field at the top (base.css).
 */
function useScrollPadding(shell: boolean, strip: boolean, search: boolean): void {
  useEffect(() => {
    const list = document.documentElement.classList
    list.toggle('app-pad', shell)
    list.toggle('app-pad--strip', shell && strip)
    list.toggle('app-pad--search', shell && search)
  }, [shell, strip, search])
}

export function App() {
  useEffect(startApp, [])
  const route = useRoute()
  const boot = useStore(bootStore)
  const name = route.name
  const strip = useStripKind()
  useScrollOnScreenChange(route, router.entry())
  useScrollPadding(!!boot.status && BARE.indexOf(name) < 0, !!strip, underSearch(route))
  // A screen pushed over the tabs keeps the tab it was opened from lit.
  const lastTab = useRef<AppTab>('today')
  const ownTab = tabOf(name)
  if (ownTab) lastTab.current = ownTab

  if (!boot.status) {
    return (
      <div className="app-shell">
        <VideoPlace route={name} />
        <div className="app-statusbar" />
        <header className="app-head"><span className="app-wordmark">Bam</span></header>
        {boot.unreachable ? (
          <BandSentence text={copy.serverUnreachable} action={{ label: words.retry, onClick: () => void reloadStatus() }} />
        ) : null}
      </div>
    )
  }

  const Screen = SCREENS[name] as ComponentType<AppScreenProps<AppScreen>>
  if (BARE.indexOf(name) >= 0) {
    return (
      <>
        <VideoPlace route={name} />
        <Screen key={router.entry()} params={route.params} />
        <TvOffSheet />
        <ToastHost place={name === 'setup' ? 'bare' : 'player'} />
      </>
    )
  }
  const search = underSearch(route)
  return (
    <>
      <VideoPlace route={name} />
      <div className={strip ? 'app-shell app-shell--strip' : 'app-shell'}>
        <div className="app-statusbar" />
        {/* Ayarlar draws its own top: "Geri" and its title. */}
        {name === 'settings' ? null : <Header />}
        {search ? <SearchTop /> : null}
        <main className="app-main">
          {/* Kanallar, its groups and its search are one screen under one key: typing does not rebuild
              the page, and a group opens and closes over the groups and favourites already loaded. */}
          <Screen key={name === 'search' ? 'live' : name} params={route.params} />
        </main>
        <OnAirStrip />
        <TabBar current={ownTab ?? lastTab.current} />
      </div>
      {/* An event's "Kanal seç" and the one-connection question, from Bugün's bands or a match found by search. */}
      <PickSheet />
      <AskSheet />
      <TvOffSheet />
      <ToastHost place={strip ? 'strip' : 'tabs'} />
    </>
  )
}
