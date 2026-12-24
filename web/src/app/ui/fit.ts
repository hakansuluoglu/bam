// The name ladder on touch screens (DESIGN.md 3): a name never changes its box; it takes the first
// type step at which it fits on one line, and the last step ends in an ellipsis.
import { useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { useFontsReady } from '../core'

/**
 * Returns a ref for the element that holds the text and the step (0 = largest) that fits. The
 * element must be one line with `overflow:hidden`, and each step's class must make the text smaller.
 * Its parent sets the room: when the parent grows (the phone turns, a band's foot trades its
 * buttons for the lamp, a window is widened), the ladder starts again from the top, as it does for a
 * new name or the real font; when it narrows, the ladder goes on down from the step it is on. Going
 * on down, never back up, also keeps a parent that is as wide as its text from swinging.
 */
export function useFitStep<T extends HTMLElement>(text: string, steps: number): [RefObject<T | null>, number] {
  const ref = useRef<T | null>(null)
  const fonts = useFontsReady()
  // The parent's width in whole pixels; -1 until it is measured.
  const [room, setRoom] = useState(-1)
  const [fit, setFit] = useState<{ text: string; fonts: boolean; room: number; step: number }>({ text, fonts, room, step: 0 })
  const restart = fit.text !== text || fit.fonts !== fonts || room > fit.room
  const step = restart ? 0 : fit.step
  useLayoutEffect(() => {
    if (restart) {
      setFit({ text, fonts, room, step: 0 })
      return
    }
    // Narrower: keep the step and measure again in the next pass.
    if (room !== fit.room) {
      setFit({ text, fonts, room, step })
      return
    }
    const element = ref.current
    if (!element || step >= steps - 1) return
    if (element.scrollWidth > element.clientWidth + 1) setFit({ text, fonts, room, step: step + 1 })
  }, [text, fonts, room, step, steps, restart, fit.room])
  useLayoutEffect(() => {
    const parent = ref.current ? ref.current.parentElement : null
    if (!parent) return
    // Read before the first paint, so a name never shows a step it is about to leave.
    const read = () => setRoom(Math.round(parent.getBoundingClientRect().width))
    read()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(read)
    observer.observe(parent)
    return () => observer.disconnect()
  }, [])
  return [ref, step]
}
