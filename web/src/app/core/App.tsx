// The phone and desktop shell: wordmark, the screen, the tab bar. Screens fill the space between.
// The Kumanda tab has two routes, `/` (the live list) and `/ara` (search); the shell draws their
// common top (plate, search field) and bottom (transport keys) itself and keeps them mounted
// between the two, so the search field keeps its focus and the plate does not flicker.
import { useEffect, useLayoutEffect, useRef, type ComponentType } from 'react'
import { copy } from '../../shared/copy'
import { useStore } from '../../shared/react'
import { BandSentence, RemoteTop, ToastHost, Transport } from '../ui'
import { reloadStatus, startApp } from './boot'
import type { AppScreen, AppScreenProps, AppTab } from './contracts'
import { useRoute } from './index'
import { bootStore, router } from './runtime'
import { SCREENS } from './screens'
import { words } from './words'

const TABS: Array<{ screen: AppTab; label: string }> = [
  { screen: 'home', label: 'Kumanda' },
  { screen: 'live', label: 'Kanallar' },
  { screen: 'films', label: 'Filmler' },
  { screen: 'series', label: 'Diziler' },
]

/** Screens that are a whole page of their own: no wordmark row, no tab bar from the shell. */
const BARE: AppScreen[] = ['player', 'setup']

/** The two routes of the Kumanda tab. */
const REMOTE: AppScreen[] = ['home', 'search']

function TabBar({ current }: { current: AppScreen }) {
  return (
    <nav className="app-tabs" aria-label="Bölümler">
      {TABS.map((tab) => {
        const here = tab.screen === current || (tab.screen === 'home' && current === 'search')
        return (
          <button
            type="button"
            key={tab.screen}
            className={here ? 'app-tab app-tab--here' : 'app-tab'}
            aria-current={here ? 'page' : undefined}
            onClick={() => router.replace(tab.screen)}
          >
            {tab.label}
          </button>
        )
      })}
    </nav>
  )
}

/** Ayarlar is not one of the four tabs (DESIGN.md 6.14); it sits at the end of the wordmark row. */
function SettingsLink({ here }: { here: boolean }) {
  return (
    <button
      type="button"
      className={here ? 'app-head-link app-head-link--here' : 'app-head-link'}
      aria-current={here ? 'page' : undefined}
      onClick={() => (here ? undefined : router.go('settings'))}
    >
      Ayarlar
    </button>
  )
}

/**
 * A new screen starts at the top. Moving between the Kumanda tab's two routes keeps the place: the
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
        <ToastHost />
      </>
    )
  }
  const remote = REMOTE.indexOf(name) >= 0
  return (
    <>
      <div className={remote ? 'app-shell app-shell--remote' : 'app-shell'}>
        <div className="app-statusbar" />
        <header className="app-head">
          <span className="app-wordmark">Bam</span>
          <SettingsLink here={name === 'settings'} />
        </header>
        {remote ? <RemoteTop /> : null}
        <main className="app-main">
          <Screen key={name} params={route.params} />
        </main>
        {remote ? <Transport /> : null}
        <TabBar current={name} />
      </div>
      <ToastHost />
    </>
  )
}
