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

export function createAppRouter(): AppRouter {
  let route = parse()
  let entry = 0
  let depth = 0
  const listeners: Array<() => void> = []
  const changed = () => {
    route = parse()
    entry += 1
    for (const listener of listeners.slice()) listener()
  }
  window.addEventListener('popstate', () => {
    depth = Math.max(0, depth - 1)
    changed()
  })
  const router: AppRouter = {
    current: () => route,
    entry: () => entry,
    go(name, params) {
      // Each entry remembers the address it was opened from, for `up`.
      history.pushState({ bamFrom: location.pathname + location.search }, '', address(name, params))
      depth += 1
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
      const state = history.state as { bamFrom?: string } | null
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
