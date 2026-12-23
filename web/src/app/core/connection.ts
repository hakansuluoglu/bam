// Whether the server can be reached, as the screens should say it. The event stream drops for a
// moment on every network change and reconnects by itself; only a gap longer than a breath is
// "Sunucuya ulaşılamıyor", so the plate does not flicker.
import { useStore } from '../../shared/react'
import { createStore } from '../../shared/store'
import { session } from './runtime'

const GRACE_MS = 2500
const offline = createStore<boolean>(false)
let timer: ReturnType<typeof setTimeout> | null = null
let watching = false

/** The event stream is open and the device does not say it has no network. */
function reachable(): boolean {
  const network = typeof navigator === 'undefined' || navigator.onLine !== false
  return network && session.state.get().online
}

function update(): void {
  if (reachable()) {
    if (timer) clearTimeout(timer)
    timer = null
    offline.set(false)
    return
  }
  if (timer || offline.get()) return
  timer = setTimeout(() => {
    timer = null
    if (!reachable()) offline.set(true)
  }, GRACE_MS)
}

/** Called once by the shell at start. */
export function watchConnection(): void {
  if (watching) return
  watching = true
  session.state.subscribe(update)
  // An open event stream can outlive the network for minutes; the device's own word comes first.
  window.addEventListener('offline', update)
  window.addEventListener('online', update)
  update()
}

/** true after the server has been out of reach for a few seconds. */
export function useOffline(): boolean {
  return useStore(offline)
}

/** Tries again now: reconnects the event stream. */
export function retryConnection(): void {
  session.refresh()
}
