// The television shell: decides which screen shows, draws what every screen shares (backdrop,
// header, toast), owns focus in the header's nav row, and wires server commands to the player.
//
// Geri, from the inside out:
//   1. the player (or any overlay a screen draws) uses it first: it closes itself;
//   2. a screen uses it for its own inner levels (the live screen: versions back to channels, the
//      country list back to the groups);
//   3. at a screen's root it lifts focus to the header's nav row;
//   4. in the nav row it leaves the app the television's way (platformBack: the exit prompt on
//      webOS 6 and later, Home before).
import { useEffect, type ComponentType } from 'react'
import { copy } from '../../shared/copy'
import { playbackReport, reportPlayback } from '../../shared/player'
import { useStore } from '../../shared/react'
import { localSettings } from '../../shared/settings'
import { Band, Header, HintRow, ToastHost, rowPlateStore, toast, wheelNotches } from '../ui'
import type { KeyHandler, ScreenName, ScreenProps, TvKeyEvent } from './contracts'
import { useRoute } from './index'
import { installKeys, sendKey } from './keys'
import { platformBack } from './platform'
import { isBrowse } from './router'
import { bootStore, player, router, session, shellStore } from './runtime'
import { SCREENS } from './screens'
import { readStatus } from './status'
import { focusNav, focusScreen, releasePointerNav } from './shell'

// --- keys nobody on the screen used --------------------------------------------------------------

const shellKeys: KeyHandler = (event: TvKeyEvent) => {
  if (bootStore.get().unreachable && event.key === 'ok') {
    readStatus()
    return true
  }
  if (event.key === 'back' && !bootStore.get().status) {
    // No screen and no nav row are drawn before the server first answers: Geri leaves the app.
    platformBack()
    return true
  }
  if (event.key === 'back') {
    if (router.back()) return true
    if (isBrowse(router.current().name)) focusNav()
    else platformBack()
    return true
  }
  return false
}

/** "Yayın telefona alındı" when a phone has it now; otherwise what plays elsewhere. */
function takenLine(by: { kind: string; id: string; name: string } | null): string {
  const self = session.state.get().device
  const others = session.state.get().devices.filter((d) => !self || d.id !== self.id)
  const taker = by
    ? others.filter((d) => d.state && d.state.item && d.state.item.kind === by.kind && String(d.state.item.id) === String(by.id))[0]
    : undefined
  if (taker && taker.kind === 'phone') return copy.takenByPhone
  return by ? copy.takenElsewhere(by.name) : copy.takenByPhone
}

let started = false

/** A click and an Enter this close together are one press of the remote's OK. */
const SAME_PRESS_MS = 300

/** Everything that happens once per page load. */
function start(): void {
  if (started) return
  started = true

  // Pointer mode (DESIGN.md 5.3) ends on any arrow key. With a row plate up, that key only ends it:
  // the screen puts the pointed item on the band, and the next arrow moves from there. A nav plate
  // the pointer put on the header goes the same way, back to the screen. Without either (the pointer
  // was off the lists, or on the player) the plate already shows where the arrow acts, so the arrow
  // acts. Tamam with a row plate up is a click on that row. Registered before the key
  // module, on the same capturing phase, so the key module never sees a press used here.
  // One press of the remote's OK may come as a click and an Enter: whichever comes second within
  // SAME_PRESS_MS is dropped, so it acts once.
  let clickedAt = 0
  let enteredAt = 0
  const drop = (event: Event) => {
    event.preventDefault()
    event.stopImmediatePropagation()
  }
  window.addEventListener('keydown', (event) => {
    const code = event.keyCode
    if (code === 13) {
      if (Date.now() - clickedAt < SAME_PRESS_MS) return drop(event)
      enteredAt = Date.now()
    }
    if (!shellStore.get().pointer) return
    const plateUp = rowPlateStore.get().owner !== null
    if (code >= 37 && code <= 40) {
      shellStore.patch({ pointer: false })
      if (releasePointerNav() || plateUp) drop(event)
    } else if (code === 13 && plateUp) {
      drop(event)
      const row = document.querySelector('[data-plate="row"]') as HTMLElement | null
      if (row && !event.repeat) row.click()
    }
  }, true)
  window.addEventListener('click', (event) => {
    if (!event.isTrusted) return
    if (Date.now() - enteredAt < SAME_PRESS_MS) return drop(event)
    clickedAt = Date.now()
  }, true)
  installKeys(shellKeys)

  // Pointer mode starts when the Magic Remote's pointer shows or a mouse really moves, and also ends
  // when the pointer hides (the remote was put down): the row plate goes, its row comes onto the band,
  // and a nav plate the pointer put on the header goes back to the screen.
  let lastX = -1
  let lastY = -1
  document.addEventListener('cursorStateChange', (event) => {
    const detail = (event as CustomEvent<{ visibility?: boolean }>).detail
    if (!detail) return
    if (detail.visibility) shellStore.patch({ pointer: true })
    else {
      if (shellStore.get().pointer) shellStore.patch({ pointer: false })
      releasePointerNav()
    }
  })
  // On the player nothing is drawn to point at: a click on the picture is Tamam and the wheel is
  // Yukarı / Aşağı (DESIGN.md 5.3, 5.4: they open the switcher, or show the film's banner). While
  // the switcher is up it takes its own clicks and wheel, and the picture beside it does nothing.
  // A click is also Tamam on the taken and failed screens ("burada devam et", "yeniden dene").
  const onPicture = (click: boolean) => {
    if (router.current().name !== 'player' || document.querySelector('[data-switcher]')) return false
    const state = player.getSnapshot().state
    return state === 'playing' || state === 'buffering' || state === 'starting' || (click && (state === 'taken' || state === 'failed'))
  }
  document.addEventListener('click', () => {
    if (onPicture(true)) sendKey('ok')
  })
  document.addEventListener('wheel', (event) => {
    if (!onPicture(false)) return
    const notches = wheelNotches(event)
    if (notches) sendKey(notches > 0 ? 'down' : 'up')
  })
  document.addEventListener('mousemove', (event) => {
    if (event.screenX === lastX && event.screenY === lastY) return
    const first = lastX < 0
    lastX = event.screenX
    lastY = event.screenY
    if (!first) shellStore.patch({ pointer: true })
  })

  // "Telefona al" on another screen plays this item there first and then stops it here: one line says
  // where it went, as when it takes the connection. A "Durdur" from a remote has no screen playing it
  // behind it and stays silent. Registered before the next listener, which stops the player.
  session.on('command', (command) => {
    const before = player.getSnapshot()
    const item = before.item
    const on = before.state === 'starting' || before.state === 'playing' || before.state === 'buffering'
    if (command.type !== 'stop' || !item || !on) return
    const sender = session.state.get().devices.filter((d) => d.id === command.from)[0]
    const there = sender && sender.state
    if (!there || !there.item || there.status === 'idle' || there.status === 'error') return
    if (there.item.kind !== item.kind || String(there.item.id) !== String(item.id)) return
    toast(takenLine({ kind: item.kind, id: String(item.id), name: item.name }), { lamp: true })
  })
  // Server commands: the player acts on them; a `play` also brings the player screen to the front.
  session.on('command', (command) => {
    player.handleCommand(command)
    if (command.type === 'play') {
      if (shellStore.get().focus === 'nav') focusScreen()
      router.go('player')
    }
  })
  // The catalog changed (first setup from a phone, a refresh): the status is read again, which
  // also moves the television off the setup screen.
  session.on('catalog', readStatus)
  // The shell reports what this screen plays; the player does not.
  reportPlayback(player, (state) => session.report(state))
  // The server keeps a screen's last report across a reload or a lost connection, so the page says
  // at once what it plays now; otherwise phones would show a stale "televizyonda açık".
  session.on('hello', () => session.report(playbackReport(player.getSnapshot(), player.getProgress())))
  // A live channel keeps playing under the browse screens. When another screen takes the
  // connection there, the player screen is not showing to say so: one line does.
  let lastState = player.getSnapshot().state
  player.subscribe(() => {
    const snapshot = player.getSnapshot()
    const becameTaken = snapshot.state === 'taken' && lastState !== 'taken'
    lastState = snapshot.state
    if (!becameTaken || router.current().name === 'player') return
    const lost = snapshot.startedAt
    // The screen that took it usually reports what it plays a moment later.
    setTimeout(() => {
      const now = player.getSnapshot()
      if (now.state !== 'taken' || now.startedAt !== lost || router.current().name === 'player') return
      toast(takenLine(now.takenBy), { lamp: true })
    }, 1200)
  })
  // A screen outside the nav row always gets focus back.
  router.subscribe(() => {
    if (shellStore.get().focus === 'nav' && !isBrowse(router.current().name)) focusScreen()
  })

  session.start()
  readStatus()
}

// --- what is drawn ----------------------------------------------------------------------------------

function Unreachable() {
  return (
    <>
      <div className="tv-backdrop" />
      <div className="tv-wordmark">Bam</div>
      <Band />
      <div className="tv-row">{copy.serverUnreachable}</div>
      <HintRow hints={[{ cap: 'Tamam', text: copy.retryHint }]} left={132} top={964} />
    </>
  )
}

export function App() {
  useEffect(start, [])
  const route = useRoute()
  const shell = useStore(shellStore)
  const boot = useStore(bootStore)
  const settings = useStore(localSettings)

  if (!boot.status) {
    // Before the first answer there is only the page colour and the wordmark: no spinner.
    return boot.unreachable ? <Unreachable /> : <><div className="tv-backdrop" /><div className="tv-wordmark">Bam</div></>
  }

  const name: ScreenName = route.name
  const browse = isBrowse(name)
  const Screen = SCREENS[name] as ComponentType<ScreenProps<ScreenName>>
  // The player shows the picture, so it gets no backdrop. Neither does the live screen in the
  // picture-window build (DESIGN.md 6.6): it must leave that rectangle open and paints its own
  // background around it.
  const opaque = name !== 'player' && !(name === 'live' && settings.pictureWindow)
  return (
    <>
      {opaque ? <div className="tv-backdrop" /> : null}
      <Screen key={router.entry()} params={route.params} />
      {browse && !boot.unreachable ? <Header current={name} focused={shell.focus === 'nav' ? shell.navItem : null} /> : null}
      <ToastHost place={name === 'player' ? 'player' : 'browse'} />
      {/* The server lost once the app is up (status.ts): the row covers the screen, which stays as it was underneath. */}
      {boot.unreachable ? <Unreachable /> : null}
    </>
  )
}
