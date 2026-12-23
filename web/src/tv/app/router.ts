// The television's screen router: a small in-memory stack. No URLs: the television app has no
// address bar and its Back key is handled by the key module, not by browser history.
import type { BrowseScreen, Navigation, Route, ScreenName, ScreenParams } from './contracts'

export const BROWSE_SCREENS: BrowseScreen[] = ['live', 'films', 'series', 'search', 'settings']

export function isBrowse(name: ScreenName): name is BrowseScreen {
  return (BROWSE_SCREENS as ScreenName[]).indexOf(name) >= 0
}

export interface Router extends Navigation {
  /** Bumps whenever the top route changes; a new entry number means the screen component is re-created. */
  entry(): number
}

export function createRouter(initial: Route): Router {
  let stack: Route[] = [initial]
  let entry = 0
  const listeners: Array<() => void> = []
  const changed = () => {
    entry += 1
    for (const listener of listeners.slice()) listener()
  }
  const top = () => stack[stack.length - 1]

  return {
    current: top,
    entry: () => entry,
    go<N extends ScreenName>(name: N, params?: ScreenParams[N]) {
      const route = { name, params: params ?? {} } as Route
      if (name === 'player') {
        if (top().name === 'player') stack = stack.slice(0, -1).concat([route])
        else stack = stack.concat([route])
      } else {
        stack = [route]
      }
      changed()
    },
    back() {
      if (stack.length < 2) return false
      stack = stack.slice(0, -1)
      changed()
      return true
    },
    remember<N extends ScreenName>(name: N, params: ScreenParams[N]) {
      // Replaced in place and silently: the screen that calls this is on screen and already knows.
      stack = stack.map((route) => (route.name === name ? ({ name, params } as Route) : route))
    },
    subscribe(listener) {
      listeners.push(listener)
      return () => {
        const at = listeners.indexOf(listener)
        if (at >= 0) listeners.splice(at, 1)
      }
    },
  }
}
