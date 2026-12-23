// The one keydown listener of the television app. It turns key codes into TvKey events and hands
// them to the handlers screens registered, newest first. Nothing else in the app listens to keys:
// a second listener would make every press count twice.
//
// Keys are matched by keyCode only: on a television `event.key` is "Unidentified" for Back and the
// media keys.
import { useEffect, useRef } from 'react'
import type { KeyHandler, KeyOptions, TvKey, TvKeyEvent } from './contracts'
import { shellStore } from './runtime'

/** keyCode -> key. Television codes first, then what stands in for them on a desktop keyboard. */
const CODES: Record<number, TvKey> = {
  37: 'left', 38: 'up', 39: 'right', 40: 'down',
  13: 'ok',
  461: 'back', // webOS Back
  27: 'back', // Escape
  8: 'back', // Backspace (never while typing: see isTyping)
  403: 'red', 404: 'green', 405: 'yellow', 406: 'blue',
  112: 'red', 113: 'green', 114: 'yellow', 115: 'blue', // F1 to F4
  33: 'pageUp', 34: 'pageDown', // channel up / down on the remote, Page Up / Down on a keyboard
  415: 'play', 19: 'pause', 413: 'stop', 412: 'rewind', 417: 'forward', // conventional LG remotes
  179: 'playPause', 178: 'stop', 177: 'rewind', 176: 'forward', // keyboard media keys
  227: 'rewind', 228: 'forward', 169: 'stop', // the webOS emulator's media codes
}

/** Digits: the top row and the number pad. */
function digitOf(code: number): number {
  if (code >= 48 && code <= 57) return code - 48
  if (code >= 96 && code <= 105) return code - 96
  return -1
}

const LONG_OK_MS = 600
const HELD_STEP_MS = 90

interface Entry {
  handler: { current: KeyHandler }
  options: { current: KeyOptions }
}

const stack: Entry[] = []
let fallback: KeyHandler = () => false
/** While set, screen handlers are skipped and only this one runs (focus is in the header's nav row). */
let capture: KeyHandler | null = null

let heldCode = -1
let repeat = 0
let lastDelivered = 0
let okTimer: ReturnType<typeof setTimeout> | null = null
let okPending = false
let installed = false

function isTyping(event: KeyboardEvent): boolean {
  const target = event.target as HTMLElement | null
  if (!target || !target.tagName) return false
  return target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable
}

function topWantsLongOk(): boolean {
  if (capture) return false
  for (let i = stack.length - 1; i >= 0; i--) {
    if (stack[i].options.current.active === false) continue
    return !!stack[i].options.current.longOk
  }
  return false
}

function dispatch(event: TvKeyEvent): boolean {
  if (capture) return capture(event)
  for (let i = stack.length - 1; i >= 0; i--) {
    const entry = stack[i]
    if (entry.options.current.active === false) continue
    if (entry.handler.current(event)) return true
  }
  return fallback(event)
}

function used(native: KeyboardEvent): void {
  // Keeps the key from the page (scrolling) and from Norigin's own listener, which sits on the
  // bubbling phase of the same window.
  native.preventDefault()
  native.stopPropagation()
}

function onKeyDown(native: KeyboardEvent): void {
  const code = native.keyCode
  const digit = digitOf(code)
  const key: TvKey | undefined = digit >= 0 ? 'digit' : CODES[code]
  if (!key) return
  if (isTyping(native)) {
    // Inside a text field the keyboard belongs to the field, except for leaving it.
    const leaves = code === 461 || code === 27 || code === 38 || code === 40 || code === 13
    if (!leaves) return
  }

  if (code === heldCode) repeat += 1
  else {
    heldCode = code
    repeat = 0
  }
  const now = Date.now()
  // A held arrow: after the third repeat, one step every 90 ms.
  if (repeat > 3 && now - lastDelivered < HELD_STEP_MS) {
    used(native)
    return
  }

  if (key === 'ok') {
    if (repeat > 0) {
      used(native)
      return
    }
    if (topWantsLongOk()) {
      okPending = true
      if (okTimer) clearTimeout(okTimer)
      okTimer = setTimeout(() => {
        okTimer = null
        if (!okPending) return
        okPending = false
        dispatch({ key: 'okLong', digit: -1, repeat: 0, native })
      }, LONG_OK_MS)
      used(native)
      return
    }
  }

  lastDelivered = now
  // Digits are drawn only once the remote has proved it sends them (DESIGN.md 5.4), whoever uses the key.
  if (key === 'digit' && !shellStore.get().digitsSeen) shellStore.patch({ digitsSeen: true })
  if (dispatch({ key, digit, repeat, native })) used(native)
}

function onKeyUp(native: KeyboardEvent): void {
  if (native.keyCode === heldCode) {
    heldCode = -1
    repeat = 0
  }
  if (native.keyCode === 13 && okPending) {
    okPending = false
    if (okTimer) clearTimeout(okTimer)
    okTimer = null
    if (dispatch({ key: 'ok', digit: -1, repeat: 0, native })) used(native)
  }
}

/** Called once by the shell. `shellHandler` gets every key no screen used. */
export function installKeys(shellHandler: KeyHandler): void {
  fallback = shellHandler
  if (installed) return
  installed = true
  // Capturing phase: this listener must run before any other key listener on the page.
  window.addEventListener('keydown', onKeyDown, true)
  window.addEventListener('keyup', onKeyUp, true)
}

/**
 * Hands the screens a key the pointer stands for (the shell's click and wheel on the player picture),
 * as if the remote had sent it. true when a handler used it.
 */
export function sendKey(key: TvKey): boolean {
  return dispatch({ key, digit: -1, repeat: 0, native: new KeyboardEvent('keydown') })
}

/** The shell takes every key for itself (nav row focused); null gives them back to the screens. */
export function captureKeys(handler: KeyHandler | null): void {
  capture = handler
}

/**
 * Registers a key handler for as long as the component is mounted. Handlers are asked newest
 * first, so an overlay mounted later (the quick switcher) gets keys before the screen under it.
 * The handler may change on every render; it is read fresh for each key.
 */
export function useKeys(handler: KeyHandler, options: KeyOptions = {}): void {
  const handlerRef = useRef(handler)
  const optionsRef = useRef(options)
  handlerRef.current = handler
  optionsRef.current = options
  useEffect(() => {
    const entry: Entry = { handler: handlerRef, options: optionsRef }
    stack.push(entry)
    return () => {
      const at = stack.indexOf(entry)
      if (at >= 0) stack.splice(at, 1)
    }
  }, [])
}
