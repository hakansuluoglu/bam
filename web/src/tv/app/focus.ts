// Spatial navigation for screens made of free-standing focusable things (settings rows, setup
// steps). Drums and grids do not use it: their focus is an index and they read keys with useKeys.
//
// Keys reach Norigin only when no useKeys handler used them (the key module stops the event
// otherwise), so the two never both act on one press.
import { useCallback } from 'react'
import { init, setKeyMap } from '@noriginmedia/norigin-spatial-navigation-core'
import { useFocusable, type UseFocusableConfig, type UseFocusableResult } from '@noriginmedia/norigin-spatial-navigation-react'

let started = false

export function initFocus(): void {
  if (started) return
  started = true
  init({ shouldFocusDOMNode: false, throttle: 0 })
  setKeyMap({ left: [37], up: [38], right: [39], down: [40], enter: [13] })
}

export interface TvFocusable<E extends HTMLElement> extends Omit<UseFocusableResult<E>, 'ref'> {
  /** Put this on the focusable element. It also marks the element for the focusable budget check. */
  ref: (element: E | null) => void
}

/**
 * Norigin's useFocusable with one addition: the element is stamped `data-focusable`, which is what
 * scripts/check-tv.mjs counts against the budget of 60 focusable elements per screen.
 */
export function useTvFocusable<E extends HTMLElement = HTMLDivElement, P = object>(config?: UseFocusableConfig<P>): TvFocusable<E> {
  const result = useFocusable<P, E>(config)
  const inner = result.ref
  const ref = useCallback(
    (element: E | null) => {
      ;(inner as { current: E | null }).current = element
      if (element) element.setAttribute('data-focusable', '')
    },
    [inner],
  )
  return { ref, focusSelf: result.focusSelf, focused: result.focused, hasFocusedChild: result.hasFocusedChild, focusKey: result.focusKey }
}

// What a screen may need besides useTvFocusable, so screens do not import the Norigin packages themselves.
export { FocusContext } from '@noriginmedia/norigin-spatial-navigation-react'
export { setFocus, getCurrentFocusKey, doesFocusableExist } from '@noriginmedia/norigin-spatial-navigation-core'
