// Getting the waiting `play` command to the player at every moment the app may have been started
// for it: the voice assistant launches the app by name and expects the channel to simply appear.
//
// The server hands a waiting command over only in the `hello` that opens the event stream (there is
// no request for it). The session opens the stream at load and reconnects when it has dropped, but a
// stream can look open while the television slept behind it. So at webOSLaunch and webOSRelaunch the
// stream is opened anew, which brings a fresh `hello` with the command (coming back to the front is
// covered by the session itself: after 5 s hidden it reopens the stream unless that stream is under
// 5 s old or still waiting for its `hello`). webOS sends the relaunch and the visibility change close
// together, in either order: a stream one of them is already opening is left alone, since closing it
// would throw away the `hello` that carries the command. The session drops a command id it has already passed on, so a second
// hello with the same command does nothing.
//
// Launch parameters (`launch=` in the address from the webOS shell, `detail` of the two events) are a
// hint only: webOS replays the cold-start parameters into later documents and the address survives
// reloads, so they are never acted on as a command.
import { env } from '../../shared/env'
import { playbackDiagnostics } from '../../shared/playback-diagnostics'
import type { Session } from '../../shared/session'

/** A hello this recent already carried whatever was waiting. */
const FRESH_HELLO_MS = 3000

function describe(detail: unknown): string | null {
  if (detail === undefined || detail === null) return null
  if (typeof detail === 'string') return detail || null
  try {
    const text = JSON.stringify(detail)
    return text && text !== '{}' ? text : null
  } catch {
    return null
  }
}

export function installLaunchPull(session: Session): void {
  let lastHello = 0
  session.on('hello', () => {
    lastHello = Date.now()
  })

  const raw = env.query('launch')
  if (raw) playbackDiagnostics.patch({ launch: raw })

  const pull = (event: Event) => {
    const detail = describe((event as CustomEvent).detail)
    if (detail) playbackDiagnostics.patch({ launch: detail })
    // Before the first hello the shell's own first connection is still coming and brings the
    // command; starting the stream from here could hand it over before the shell listens.
    if (!lastHello || Date.now() - lastHello < FRESH_HELLO_MS) return
    // Opens the stream anew even while it looks open, unless one is being opened right now.
    session.renew()
  }
  document.addEventListener('webOSLaunch', pull)
  document.addEventListener('webOSRelaunch', pull)
}
