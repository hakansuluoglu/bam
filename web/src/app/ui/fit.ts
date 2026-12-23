// The name ladder on touch screens (DESIGN.md 3): a name never changes its box; it takes the first
// type step at which it fits on one line, and the last step ends in an ellipsis.
import { useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { useFontsReady } from '../core'

/**
 * Returns a ref for the element that holds the text and the step (0 = largest) that fits. The
 * element must be one line with `overflow:hidden`, and each step's class must make the text smaller.
 */
export function useFitStep<T extends HTMLElement>(text: string, steps: number): [RefObject<T | null>, number] {
  const ref = useRef<T | null>(null)
  const fonts = useFontsReady()
  const [fit, setFit] = useState<{ text: string; fonts: boolean; step: number }>({ text, fonts, step: 0 })
  // A new name or the real font starts the ladder again from the top.
  const step = fit.text === text && fit.fonts === fonts ? fit.step : 0
  useLayoutEffect(() => {
    if (fit.text !== text || fit.fonts !== fonts) {
      setFit({ text, fonts, step: 0 })
      return
    }
    const element = ref.current
    if (!element || step >= steps - 1) return
    if (element.scrollWidth > element.clientWidth + 1) setFit({ text, fonts, step: step + 1 })
  }, [text, fonts, step, steps, fit.text, fit.fonts])
  return [ref, step]
}
