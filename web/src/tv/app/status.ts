// The server's status (configured, counts, settings, addresses), read at start, after a `catalog`
// event and after a screen changed a household setting. Not configured sends the television to
// setup; configured takes it off setup.
//
// It also decides when the shell says "Sunucuya ulaşılamıyor" (bootStore.unreachable): at start
// when the status cannot be read, and later whenever the server has been out of reach for longer
// than a breath (shared/reachable.ts), so the television never keeps an on-air line or blames the
// channel while the home server is down. The player keeps retrying underneath and the screen comes
// back by itself once the server answers.
import { api } from '../../shared/api'
import { reachability } from '../../shared/reachable'
import { bootStore, router, session, shellStore } from './runtime'
import { focusScreen } from './shell'

let statusTimer: ReturnType<typeof setTimeout> | null = null
let watching = false

export function readStatus(): void {
  if (statusTimer) clearTimeout(statusTimer)
  statusTimer = null
  watchReach()
  // Tamam on "Sunucuya ulaşılamıyor" comes here: the event stream is asked to reconnect now too.
  if (bootStore.get().unreachable) session.refresh()
  api.status().then(
    (status) => {
      bootStore.patch({ status, unreachable: false })
      const showing = router.current().name
      if (!status.configured && showing !== 'setup') router.go('setup')
      if (status.configured && showing === 'setup') router.go('live')
    },
    () => {
      // At start the app has nothing else to show; later the reachability watcher speaks for it.
      if (!bootStore.get().status) bootStore.patch({ unreachable: true })
      statusTimer = setTimeout(readStatus, 5000)
    },
  )
}

function watchReach(): void {
  if (watching) return
  watching = true
  const lost = reachability(session).lost
  lost.subscribe(() => {
    if (lost.get()) {
      if (!bootStore.get().status || bootStore.get().unreachable) return
      // Only the band row is drawn now: no nav row to keep the remote's focus in.
      if (shellStore.get().focus === 'nav') focusScreen()
      bootStore.patch({ unreachable: true })
    } else {
      // The event stream is open again: the screens come back, with a fresh status.
      if (bootStore.get().status) bootStore.patch({ unreachable: false })
      readStatus()
    }
  })
}
