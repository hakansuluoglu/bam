// The television's setup screen. Shown while the server has no playlist link (the shell sends every
// start here), and opened from Ayarlar to change the link. Nobody types a link with a remote: the
// screen shows the home server's address, large on the band, and the same address as a QR code on
// the plate, so a phone opens the setup page with one look. It then follows the server and leaves by
// itself the moment the catalogue is in, showing that the download is running in between.
//
// The shell also leaves setup on a `catalog` event; this screen polls the status as well because
// nothing is broadcast while the first download runs, and an event can be missed while the stream
// reconnects.
import { useEffect, useRef, useState } from 'react'
import { copy } from '../../../shared/copy'
import { reachability } from '../../../shared/reachable'
import type { Status } from '../../../shared/types'
import { api, nav, session, useFontsReady, useKeys, useServerEvent, useStatus, useStore, type ScreenProps } from '../../app'
import { Band, HintRow } from '../../ui'
import { addressStep, homeAddress, setupLink, typedAddress } from './address'
import { setupCopy } from './copy'
import { Qr, qrSize } from './Qr'
import './setup.css'

const POLL_MS = 1000
/** Failed polls for this long, or a lost event stream, read as "Sunucuya ulaşılamıyor". */
const UNREACHABLE_AFTER_MS = 2500
/** The QR plate's side is the largest whole number of pixels per module under this. */
const QR_TARGET = 376
const TEXT_LEFT = 132
const SAFE_RIGHT = 1824
const BAND_CENTRE = 560

type Phase = 'loading' | 'waiting' | 'syncing' | 'unreachable'

/** The sentences under the band, one per line. */
function Lines({ lines }: { lines: string[] }) {
  return (
    <div className="setup-body">
      {lines.map((line) => <div key={line}>{line}</div>)}
    </div>
  )
}

export function SetupScreen(_props: ScreenProps<'setup'>) {
  const fontsReady = useFontsReady()
  const reach = reachability(session)
  const lost = useStore(reach.lost)
  // The shell's status from start-up draws the first frame; the screen's own polls replace it.
  const boot = useStatus()
  const [status, setStatus] = useState<Status | null>(boot)
  const [failures, setFailures] = useState(0)
  const failingSince = useRef(0)
  /** What the server said when this screen opened: decides whether a finished download is a new one. */
  const entry = useRef<{ configured: boolean; lastAt: number } | null>(null)
  const syncSeenAt = useRef(0)
  const pollNow = useRef<() => void>(() => {})

  useEffect(() => {
    let alive = true
    let timer: ReturnType<typeof setTimeout> | null = null
    let busy = false
    const tick = () => {
      if (timer) clearTimeout(timer)
      timer = null
      if (busy) return
      busy = true
      api.status().then(
        (next) => {
          busy = false
          if (!alive) return
          failingSince.current = 0
          setFailures(0)
          setStatus(next)
          if (!entry.current) entry.current = { configured: next.configured, lastAt: next.sync.lastAt || 0 }
          const fresh = !entry.current.configured || (next.sync.lastAt || 0) > entry.current.lastAt
          if (next.configured && !next.sync.running && fresh) {
            nav.go('live')
            return
          }
          timer = setTimeout(tick, POLL_MS)
        },
        () => {
          busy = false
          if (!alive) return
          if (!failingSince.current) failingSince.current = Date.now()
          setFailures((n) => n + 1)
          timer = setTimeout(tick, POLL_MS)
        },
      )
    }
    pollNow.current = tick
    tick()
    return () => {
      alive = false
      if (timer) clearTimeout(timer)
    }
  }, [])

  // The first setup from a phone ends with a `catalog` event: look at once instead of within a second.
  useServerEvent('catalog', () => pollNow.current())

  const unreachable = lost || (failures > 0 && failingSince.current > 0 && Date.now() - failingSince.current >= UNREACHABLE_AFTER_MS)
  const phase: Phase = unreachable ? 'unreachable' : !status ? 'loading' : status.sync.running ? 'syncing' : 'waiting'
  if (phase === 'syncing') {
    if (!syncSeenAt.current) syncSeenAt.current = Date.now()
  } else {
    syncSeenAt.current = 0
  }
  // Opened from Ayarlar: a list is already there, and Geri goes back to Ayarlar.
  const changing = entry.current ? entry.current.configured : !!(status && status.configured)

  useKeys((event) => {
    if (event.key === 'ok' && phase === 'unreachable') {
      reach.retry()
      pollNow.current()
      return true
    }
    if (event.key === 'back' && changing) {
      nav.go('settings')
      return true
    }
    // Before any list exists, Geri falls through to the shell, which leaves the app.
    return false
  })

  const wordmark = <div className="setup-wordmark">Bam</div>

  if (phase === 'loading') return wordmark

  if (phase === 'unreachable') {
    return (
      <>
        {wordmark}
        <Band />
        <div className="setup-line" data-setup="unreachable">{copy.serverUnreachable}</div>
        <Lines lines={setupCopy.unreachableBody} />
        <HintRow hints={[{ cap: 'Tamam', text: setupCopy.retry }]} left={TEXT_LEFT} top={964} />
      </>
    )
  }

  if (phase === 'syncing') {
    const seconds = Math.max(0, Math.floor((Date.now() - syncSeenAt.current) / 1000))
    return (
      <>
        {wordmark}
        <div className="setup-head">{setupCopy.syncHead}</div>
        <Band />
        <div className="setup-line" data-setup="syncing">{setupCopy.syncLine}</div>
        <div className="setup-elapsed">{setupCopy.elapsed(seconds)}</div>
        <Lines lines={setupCopy.syncBody} />
      </>
    )
  }

  const address = homeAddress(status)
  const link = setupLink(address)
  const typed = typedAddress(address, changing)
  const size = qrSize(link, QR_TARGET)
  const qrLeft = SAFE_RIGHT - size
  const textWidth = qrLeft - 72 - TEXT_LEFT
  const step = addressStep(typed, textWidth, fontsReady)
  // Only before a list is there: afterwards a failed refresh is the settings screen's business.
  const lastError = !changing && status && status.sync.error ? setupCopy.lastError : null

  return (
    <>
      {wordmark}
      <div className="setup-head">{changing ? setupCopy.headChange : setupCopy.head}</div>
      <div className="setup-lead">{setupCopy.lead}</div>
      <Band />
      <div className={`setup-address setup-address--${step}`} data-setup="waiting" style={{ maxWidth: textWidth }}>{typed}</div>
      {/* The one light slab of this screen: the code is the thing to act on, so it is the plate. */}
      <div className="setup-qr" data-plate="qr" data-shown="1" data-link={link} style={{ left: qrLeft, top: BAND_CENTRE - size / 2, width: size, height: size }}>
        <Qr text={link} size={size} />
      </div>
      <Lines lines={changing ? setupCopy.bodyChange : setupCopy.body} />
      <div className="setup-note">{lastError || setupCopy.note}</div>
      {changing ? <HintRow hints={[{ cap: 'Geri', text: setupCopy.backToSettings }]} left={TEXT_LEFT} top={964} /> : null}
    </>
  )
}
