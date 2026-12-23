// Whether the server can be reached, as a screen should say it. The event stream drops for a moment
// on every network change and reconnects by itself (session.ts); only a gap longer than a breath is
// "Sunucuya ulaşılamıyor", so nothing on screen flickers. One watcher per session, made on first use.
import type { Session } from './session'
import { createStore, type ReadStore } from './store'

const GRACE_MS = 2500

export interface Reachability {
  /** true once the server has been out of reach for longer than the grace period. */
  lost: ReadStore<boolean>
  /** Tries again now: reconnects the event stream. The session also keeps retrying by itself. */
  retry(): void
}

const watchers: Array<{ session: Session; reach: Reachability }> = []

function watch(session: Session, graceMs: number): Reachability {
  const lost = createStore<boolean>(false)
  let timer: ReturnType<typeof setTimeout> | null = null

  // An open event stream can outlive the network for minutes; the device's own word comes first.
  const reachable = () => (typeof navigator === 'undefined' || navigator.onLine !== false) && session.state.get().online

  const update = () => {
    if (reachable()) {
      if (timer) clearTimeout(timer)
      timer = null
      lost.set(false)
      return
    }
    if (timer || lost.get()) return
    timer = setTimeout(() => {
      timer = null
      if (!reachable()) lost.set(true)
    }, graceMs)
  }

  session.state.subscribe(update)
  window.addEventListener('offline', update)
  window.addEventListener('online', update)
  update()
  return { lost, retry: () => session.refresh() }
}

/** The reachability of this session's server. Every caller with the same session shares one watcher. */
export function reachability(session: Session, graceMs = GRACE_MS): Reachability {
  for (const w of watchers) if (w.session === session) return w.reach
  const reach = watch(session, graceMs)
  watchers.push({ session, reach })
  return reach
}
