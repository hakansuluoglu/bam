// The phone and desktop router: screens are paths, so a link can be shared and reload works. The
// server answers every unknown path with index.html. Paths are Turkish and avoid the server's own
// prefixes (/api, /live, /vod, /hls, /img, /tv).
import type { AppNavigation, AppRoute, AppScreen, AppScreenParams } from './contracts'

export const PATHS: Record<AppScreen, string> = {
  today: '/',
  live: '/kanallar',
  search: '/ara',
  films: '/filmler',
  series: '/diziler',
  player: '/izle',
  setup: '/kurulum',
  settings: '/ayarlar',
  remote: '/kumanda',
}

function parse(): AppRoute {
  const path = location.pathname.replace(/\/+$/, '') || '/'
  // Any other path (an old link, a typo) opens Bugün, the app's first page.
  let name: AppScreen = 'today'
  for (const key of Object.keys(PATHS) as AppScreen[]) if (PATHS[key] === path) name = key
  const params: Record<string, string> = {}
  new URLSearchParams(location.search).forEach((value, key) => {
    params[key] = value
  })
  return { name, params } as AppRoute
}

function address<N extends AppScreen>(name: N, params?: AppScreenParams[N]): string {
  const query = new URLSearchParams()
  const record = (params ?? {}) as Record<string, string | undefined>
  for (const key of Object.keys(record)) if (record[key]) query.set(key, String(record[key]))
  const text = query.toString()
  return PATHS[name] + (text ? `?${text}` : '')
}

export interface AppRouter extends AppNavigation {
  /** Bumps on every change of route. */
  entry(): number
}

/** The entry's place in the app's own history: how many entries the app pushed before it. */
type EntryState = { bamFrom?: string; bamDepth?: number } | null
const depthOf = (state: unknown) => {
  const at = state ? (state as EntryState)!.bamDepth : undefined
  return typeof at === 'number' && at > 0 ? at : 0
}

export function createAppRouter(): AppRouter {
  let route = parse()
  let entry = 0
  // Read from the entry itself, so a browser Forward (or a reload) knows how far back the app goes.
  let depth = depthOf(history.state)
  const listeners: Array<() => void> = []
  const changed = () => {
    route = parse()
    entry += 1
    for (const listener of listeners.slice()) listener()
  }
  window.addEventListener('popstate', (event) => {
    depth = depthOf(event.state)
    changed()
  })
  const router: AppRouter = {
    current: () => route,
    entry: () => entry,
    go(name, params) {
      // Each entry remembers the address it was opened from, for `up`, and its depth, for `back`.
      depth += 1
      history.pushState({ bamFrom: location.pathname + location.search, bamDepth: depth }, '', address(name, params))
      changed()
    },
    replace(name, params) {
      history.replaceState(history.state, '', address(name, params))
      changed()
    },
    back() {
      if (depth > 0) history.back()
      else router.replace('today')
    },
    up(name, params) {
      const target = address(name, params)
      const state = history.state as EntryState
      if (depth > 0 && state && state.bamFrom === target) history.back()
      else router.replace(name, params)
    },
    subscribe(listener) {
      listeners.push(listener)
      return () => {
        const at = listeners.indexOf(listener)
        if (at >= 0) listeners.splice(at, 1)
      }
    },
  }
  return router
}
