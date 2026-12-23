// The one toast of the page (DESIGN.md 6.13): a new one replaces the old one, each stays 4 s.
// The shell draws it (ToastHost in ../ui); anything may call `toast`.
import { createStore, type ReadStore } from '../../shared/store'

export interface ToastState {
  /** Bumps for every toast, so the same sentence twice still shows again. */
  id: number
  text: string
  /** A lamp before the text: the message is about what is on air. */
  lamp: boolean
  /** false while it fades out. */
  shown: boolean
}

const SHOWN_MS = 4000
const store = createStore<ToastState>({ id: 0, text: '', lamp: false, shown: false })
let timer: ReturnType<typeof setTimeout> | null = null

export const toastStore: ReadStore<ToastState> = store

/** Shows one line for 4 s. Never for errors that need a decision: those get their own place on the screen. */
export function toast(text: string, options: { lamp?: boolean } = {}): void {
  if (timer) clearTimeout(timer)
  store.set({ id: store.get().id + 1, text, lamp: !!options.lamp, shown: true })
  timer = setTimeout(() => {
    timer = null
    store.patch({ shown: false })
  }, SHOWN_MS)
}
