// The server's status (configured, counts, settings, addresses), read at start, after a `catalog`
// event and after a screen changed a household setting. Not configured sends the television to
// setup; configured takes it off setup.
//
// It also decides when the shell covers the screen with "Sunucuya ulaşılamıyor"
// (bootStore.unreachable): at start when the status cannot be read, and once the app is up when the
// server is out of reach, so the television never keeps an on-air line or blames the channel while
// the home server is down. Two things tell that:
//   - the event stream has been down for longer than a breath (shared/reachable.ts), counted only
//     once it was open, so a slow start is not a lost server;
//   - a tiny check (/ping.png) went unanswered twice in a row: a server that froze or lost power
//     leaves the stream open, silently, for minutes.
// A film or channel still playing from its buffer keeps its picture: the row waits until the picture
// stops or the viewer leaves the player. While the row is up it takes every key (Tamam tries again,
// Geri leaves the app). The screen stays as it was underneath and the player keeps retrying; both
// come back by themselves once the server answers (a start that got no answer asks then whether it
// may come back, only into a free connection: player.serverBack).
import { api } from '../../shared/api'
import { get, OfflineError } from '../../shared/http'
import { reachability, type Reachability } from '../../shared/reachable'
import type { KeyHandler, ScreenName } from './contracts'
import { captureKeys } from './keys'
import { platformBack } from './platform'
import { bootStore, player, router, session, shellStore } from './runtime'
import { focusScreen } from './shell'

let statusTimer: ReturnType<typeof setTimeout> | null = null

export function readStatus(): void {
  fetchStatus(true)
}

/** `moveScreens` false: the read after an outage, which must not take a link change in setup back to Canlı. */
function fetchStatus(moveScreens: boolean): void {
  if (statusTimer) clearTimeout(statusTimer)
  statusTimer = null
  api.status().then(
    (status) => {
      const first = !bootStore.get().status
      const coveredAtStart = first && bootStore.get().unreachable
      bootStore.patch({ status })
      if (coveredAtStart) cover(false)
      if (first) watch()
      if (!moveScreens) return
      const showing = router.current().name
      if (!status.configured && showing !== 'setup') router.go('setup')
      if (status.configured && showing === 'setup') router.go('live')
    },
    () => {
      // At start the app has nothing else to show; later watch() speaks for the server.
      if (!bootStore.get().status) cover(true)
      statusTimer = setTimeout(() => fetchStatus(moveScreens), 5000)
    },
  )
}

// --- "Sunucuya ulaşılamıyor" once the app is up ------------------------------------------------

const CHECK_EVERY_MS = 10000
/** After a failed check, and while the server is lost: the next one comes soon, so the row goes soon. */
const CHECK_AGAIN_MS = 3000
const CHECK_TIMEOUT_MS = 10000

let reach: Reachability | null = null
let streamWasOpen = false
let checkFails = 0
let checking = false
let checkTimer: ReturnType<typeof setTimeout> | null = null
/** A screen was entered while the server was away (Geri out of a film): it has only its own error to show. */
let enteredWhileLost = false

/** The row's keys: the screen under it gets none. */
const rowKeys: KeyHandler = (event) => {
  if (event.key === 'ok') retry()
  else if (event.key === 'back') platformBack()
  return true
}

function cover(on: boolean): void {
  // The header is not drawn under the row: no nav row to keep the remote's focus in.
  if (on && shellStore.get().focus === 'nav') focusScreen()
  bootStore.patch({ unreachable: on })
  captureKeys(on ? rowKeys : null)
}

function streamLost(): boolean {
  return !!reach && streamWasOpen && reach.lost.get()
}

function serverLost(): boolean {
  return streamLost() || checkFails >= 2
}

function update(): void {
  const covered = bootStore.get().unreachable
  if (!serverLost()) {
    const rebuild = enteredWhileLost
    enteredWhileLost = false
    if (!covered) return
    // The server answers again: the screen under the row comes back as it was, with a fresh status.
    // One entered meanwhile is built again, so it loads what it could not.
    cover(false)
    const route = router.current()
    if (rebuild && route.name !== 'player') router.go<ScreenName>(route.name, route.params)
    fetchStatus(false)
    // Whatever the route: a channel left playing under a browse screen may have given up too.
    player.serverBack()
    return
  }
  if (covered) return
  if (router.current().name === 'player' && player.getSnapshot().state === 'playing') return
  cover(true)
}

function check(): void {
  if (checkTimer) clearTimeout(checkTimer)
  checkTimer = null
  if (checking) return
  checking = true
  get('/ping.png', undefined, { timeout: CHECK_TIMEOUT_MS }).then(
    () => checked(true),
    // Any answer, even an error, means the server is there.
    (error) => checked(!(error instanceof OfflineError)),
  )
}

function checked(answered: boolean): void {
  checking = false
  if (answered) {
    checkFails = 0
    // The server is back before the stream's own retry: it reconnects now.
    if (streamLost()) session.refresh()
  } else if (!document.hidden) {
    // A television asleep in the background loses its checks without the server being gone.
    checkFails += 1
  }
  update()
  checkTimer = setTimeout(check, checkFails > 0 ? CHECK_AGAIN_MS : CHECK_EVERY_MS)
}

/** Tamam on the row. */
function retry(): void {
  if (!bootStore.get().status) return readStatus()
  session.refresh()
  check()
}

/** Starts with the first status. */
function watch(): void {
  if (reach) return
  reach = reachability(session)
  const noteOpen = () => {
    if (session.state.get().online) streamWasOpen = true
  }
  noteOpen()
  session.state.subscribe(() => {
    noteOpen()
    update()
  })
  reach.lost.subscribe(update)
  player.subscribe(update)
  router.subscribe(() => {
    if (serverLost()) enteredWhileLost = true
    update()
  })
  checkTimer = setTimeout(check, CHECK_EVERY_MS)
}
