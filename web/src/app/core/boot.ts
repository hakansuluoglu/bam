// Start-up of the phone and desktop page: read the server's status, send the page where it belongs.
import { api } from '../../shared/api'
import { env } from '../../shared/env'
import { copy } from '../../shared/copy'
import { playbackReport, reportPlayback } from '../../shared/player'
import { isSameStream } from '../../shared/stream'
import { takerName, takerReported, vagueName } from '../ui/onAirWords'
import { watchConnection } from './connection'
import { followFavorites } from './favorites'
import { addInstallTags } from './install'
import { tvDeviceOf, tvItemKeyOf } from './remote'
import { bootStore, player, router, session } from './runtime'
import { toast } from './toast'
import { itemKey, settleTvSend, tvSendStore } from './tv'

/**
 * DESIGN.md section 8: a desktop window of 1100 px or more shows the television stage. That stage
 * is the television page, so a wide desktop window is sent to `/tv?as=desktop` (it registers as a
 * desktop there, and comes back here when the window gets narrow). Setup and settings are
 * documents and stay on this page at any width. `?layout=phone` keeps the phone layout for testing.
 */
function belongsOnStage(): boolean {
  if (env.handheld || env.ipad || env.query('layout') === 'phone') return false
  if (window.innerWidth < 1100) return false
  const name = router.current().name
  return name !== 'setup' && name !== 'settings'
}

let retry: ReturnType<typeof setTimeout> | null = null

/** Reads the status again (after setup, after a settings change) and applies the redirects. */
export function reloadStatus(): Promise<void> {
  if (retry) clearTimeout(retry)
  retry = null
  return api.status().then(
    (status) => {
      bootStore.patch({ status, unreachable: false })
      if (!status.configured) {
        if (router.current().name !== 'setup') router.replace('setup')
        return
      }
      if (belongsOnStage()) location.replace('/tv?as=desktop')
    },
    () => {
      if (!bootStore.get().status) bootStore.patch({ unreachable: true })
      retry = setTimeout(reloadStatus, 5000)
    },
  )
}

let started = false

export function startApp(): void {
  if (started) return
  started = true
  // Server commands for this device: the player acts; a `play` also opens the player screen.
  session.on('command', (command) => {
    player.handleCommand(command)
    if (command.type === 'play' && router.current().name !== 'player') router.go('player')
  })
  session.on('catalog', () => void reloadStatus())
  // The shell reports what this device plays; the player does not.
  reportPlayback(player, (state) => session.report(state))
  // The server keeps a screen's last report across a reload or a lost connection, so a page that
  // comes back says at once what it plays now (usually nothing); otherwise the house would see a
  // stale "Bu telefonda açık".
  session.on('hello', () => session.report(playbackReport(player.getSnapshot(), player.getProgress())))
  addInstallTags()
  followFavorites()
  watchConnection()
  // This device lost its stream to another screen. The player screen shows that state itself;
  // anywhere else one line says where the stream went.
  session.on('taken', (event) => {
    const snapshot = player.getSnapshot()
    if (snapshot.state === 'idle' || !isSameStream(event.lost, snapshot.item)) return
    // Switching this screen to another version of the same channel replaces the old version's
    // connection too, and the server reports that as `taken`; nothing went anywhere else.
    const item = snapshot.item
    if (item && item.kind === 'live' && event.by && event.by.entryId !== undefined && event.by.entryId === item.variantId) return
    if (router.current().name === 'player') return
    const by = event.by
    const selfId = () => session.deviceId()
    const say = () => {
      if (router.current().name === 'player') return
      const devices = session.state.get().devices
      const tv = tvDeviceOf(devices)
      const toTv = !!tv && tv.online && !!tv.state && !!by && itemKey(tv.state.item) === itemKey(by)
      toast(toTv || !by ? copy.takenByTv : copy.takenElsewhere(takerName(by, devices, selfId())), { lamp: true })
    }
    // The server names an episode only "Bölüm" before it has played: give the screen that took it a
    // moment to report what it started (it reports "loading" at once), then name that.
    if (!by || !vagueName(by) || takerReported(by, session.state.get().devices, selfId())) return say()
    let done = false
    const finish = () => {
      if (done) return
      done = true
      clearTimeout(timer)
      unsubscribe()
      say()
    }
    const timer = setTimeout(finish, 1500)
    const unsubscribe = session.state.subscribe(() => {
      if (takerReported(by, session.state.get().devices, selfId())) finish()
    })
  })
  // A command that was sent or is waiting for the television is settled once the television plays
  // it, or once the server would have dropped it.
  const settle = () => {
    const sent = tvSendStore.get()
    if (sent.phase !== 'sent' && sent.phase !== 'waiting') return
    if (Date.now() > sent.until || tvItemKeyOf(session.state.get().devices) === sent.key) settleTvSend()
  }
  session.state.subscribe(settle)
  // The television often reports the new item before the answer to POST /api/play is back.
  tvSendStore.subscribe(settle)
  setInterval(settle, 5000)
  let resizeTimer: ReturnType<typeof setTimeout> | null = null
  window.addEventListener('resize', () => {
    if (resizeTimer) clearTimeout(resizeTimer)
    resizeTimer = setTimeout(() => {
      if (bootStore.get().status?.configured && belongsOnStage()) location.replace('/tv?as=desktop')
    }, 300)
  })
  session.start()
  void reloadStatus()
}
