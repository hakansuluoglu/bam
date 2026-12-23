// The server's status (configured, counts, settings, addresses), read at start, after a `catalog`
// event and after a screen changed a household setting. Not configured sends the television to
// setup; configured takes it off setup.
import { api } from '../../shared/api'
import { bootStore, router } from './runtime'

let statusTimer: ReturnType<typeof setTimeout> | null = null

export function readStatus(): void {
  if (statusTimer) clearTimeout(statusTimer)
  statusTimer = null
  api.status().then(
    (status) => {
      bootStore.patch({ status, unreachable: false })
      const showing = router.current().name
      if (!status.configured && showing !== 'setup') router.go('setup')
      if (status.configured && showing === 'setup') router.go('live')
    },
    () => {
      // Shown only when the app has nothing yet; once screens are up they report their own errors.
      if (!bootStore.get().status) bootStore.patch({ unreachable: true })
      statusTimer = setTimeout(readStatus, 5000)
    },
  )
}
