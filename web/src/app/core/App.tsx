// The phone and desktop shell (DESIGN.md 8): the header (wordmark, Ayarlar), the screen, the tab bar
// of four tabs, and the toast at the bottom. Screens fill the space between.
// The remote has two routes, `/kumanda` (the live list) and `/ara` (search), opened from Bugün; the
// shell draws their common top (plate, search field) and bottom (transport keys) itself and keeps
// them mounted between the two, so the search field keeps its focus and the plate does not flicker.
import { useEffect, useLayoutEffect, useRef, type ComponentType } from 'react'
import { copy } from '../../shared/copy'
import { useStore } from '../../shared/react'
import { BandSentence, ChannelsGlyph, FilmsGlyph, RemoteTop, SeriesGlyph, SlidersGlyph, TodayGlyph, ToastHost, Transport } from '../ui'
import { reloadStatus, startApp } from './boot'
import type { AppScreen, AppScreenProps, AppTab } from './contracts'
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

/** Screens that are a whole page of their own: no header, no tab bar from the shell. */
const BARE: AppScreen[] = ['player', 'setup']

/** The two routes of the remote. */
const REMOTE: AppScreen[] = ['remote', 'search']

/** The tab a screen belongs to; null for a screen pushed over the tabs (Ayarlar, the remote). */
function tabOf(name: AppScreen): AppTab | null {
  return name === 'today' || name === 'live' || name === 'films' || name === 'series' ? name : null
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
 * A new screen starts at the top. Moving between the remote's two routes keeps the place: the
 * field the person is typing in must not jump.
 */
function useScrollOnScreenChange(name: AppScreen, entry: number): void {
  const last = useRef<{ name: AppScreen; key: string } | null>(null)
  useLayoutEffect(() => {
    const key = location.pathname + location.search
    const before = last.current
    last.current = { name, key }
    if (!before) return
    const withinRemote = REMOTE.indexOf(name) >= 0 && REMOTE.indexOf(before.name) >= 0
    if (withinRemote) return
    if (before.name !== name || before.key !== key) window.scrollTo(0, 0)
  }, [name, entry])
}

export function App() {
  useEffect(startApp, [])
  const route = useRoute()
  const boot = useStore(bootStore)
  const name = route.name
  useScrollOnScreenChange(name, router.entry())
  // A screen pushed over the tabs keeps the tab it was opened from lit.
  const lastTab = useRef<AppTab>('today')
  const ownTab = tabOf(name)
  if (ownTab) lastTab.current = ownTab

  if (!boot.status) {
    return (
      <div className="app-shell">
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
        <Screen key={router.entry()} params={route.params} />
        <ToastHost place={name === 'player' ? 'player' : 'bare'} />
      </>
    )
  }
  const remote = REMOTE.indexOf(name) >= 0
  return (
    <>
      <div className={remote ? 'app-shell app-shell--remote' : 'app-shell'}>
        <div className="app-statusbar" />
        {/* Ayarlar draws its own top: "Geri" and its title. */}
        {name === 'settings' ? null : <Header />}
        {remote ? <RemoteTop /> : null}
        <main className="app-main">
          <Screen key={name} params={route.params} />
        </main>
        {remote ? <Transport /> : null}
        <TabBar current={ownTab ?? lastTab.current} />
      </div>
      <ToastHost place={remote ? 'remote' : 'tabs'} />
    </>
  )
}
