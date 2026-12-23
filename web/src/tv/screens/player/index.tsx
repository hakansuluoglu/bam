// The player screen: the picture, and over it only what the moment needs. The banner for 4 s
// after every channel change (and while the picture is coming), the quick switcher on Yukarı,
// Aşağı or Tamam, the film keys, and a full row on the band when the stream went to another screen
// or cannot be opened. Geri on a live channel leaves the picture playing under the browse screen
// (the shell does that); on a film it stops the film, which keeps its position.
import { useEffect, useRef, useState } from 'react'
import { api } from '../../../shared/api'
import { copy } from '../../../shared/copy'
import { playbackDiagnostics } from '../../../shared/playback-diagnostics'
import type { ChannelDetail, Device, PlayItem, Programme, StreamRef } from '../../../shared/types'
import { nav, player, useKeys, usePlayer, useSession, useStore, type ScreenProps, type TvKeyEvent } from '../../app'
import { FAVORITES, listFor } from '../../player/lists'
import { Band, HintRow, toast } from '../../ui'
import { Banner } from './Banner'
import { playerCopy } from './copy'
import { SWITCHER_OUT_MS, Switcher } from './Switcher'
import './player.css'

const BANNER_MS = 4000
/** Channel facts (bitrate, codec) are read again this often while the banner shows them. */
const FACTS_MS = 5000
/** Film seeking: seconds per step, growing while the key is held. */
function seekStep(repeat: number): number {
  if (repeat < 4) return 10
  if (repeat < 14) return 30
  if (repeat < 30) return 60
  return 120
}

/** The fallback line is said once per start and version, even when the screen is re-created. */
let toldFallbackFor = ''

/** What an item is called in a sentence: an episode and a channel's version keep their label ("S01 B03", "RAW"). */
function titleOf(item: PlayItem): string {
  const labelled = !!item.label && (item.kind === 'episode' || (item.kind === 'live' && item.label !== 'Standart'))
  return labelled ? `${item.name} ${item.label}` : item.name
}

/**
 * Who has the stream now (DESIGN.md 9): "Yayın telefona alındı" when a phone took it; otherwise
 * "{name} başka ekranda açıldı". The server knows an episode (or a film missing from the catalogue)
 * only by a generic word: the taking screen's own report names it once it arrives.
 */
function takenLine(by: StreamRef | null, devices: Device[], selfId: string | null): string {
  const onAir = devices.filter((d) => d.id !== selfId && !!d.state && !!d.state.item && d.state.status !== 'idle' && d.state.status !== 'error')
  const same = (d: Device) => !!by && !!d.state && !!d.state.item && d.state.item.kind === by.kind && String(d.state.item.id) === String(by.id)
  const taker = by ? onAir.filter(same)[0] : onAir.length === 1 ? onAir[0] : undefined
  if (taker && taker.kind === 'phone') return copy.takenByPhone
  const item = taker && taker.state ? taker.state.item : null
  const generic = !by || !by.name || by.kind === 'episode' || by.name === 'Film' || /^\d+$/.test(by.name)
  // A generic word alone ("Bölüm") says nothing: the plain sentence until the taker's report arrives.
  const name = generic ? (item ? titleOf(item) : '') : by ? by.name : ''
  return name ? copy.takenElsewhere(name) : playerCopy.takenSomewhere
}

function TakenRow({ by }: { by: StreamRef | null }) {
  const session = useSession()
  return <div className="tv-row player-row" data-row>{takenLine(by, session.devices, session.device ? session.device.id : null)}</div>
}

/** The catalogue entry of the channel on air (figures, measured rate) and its guide, refreshed while the banner shows. */
function useChannelFacts(id: string | null, variantId: number | undefined, watching: boolean): { channel: ChannelDetail | null; programmes: Programme[] } {
  const [channel, setChannel] = useState<ChannelDetail | null>(null)
  const [programmes, setProgrammes] = useState<Programme[]>([])
  useEffect(() => {
    setChannel((current) => (current && current.id === id ? current : null))
    if (!id) return
    let alive = true
    const read = () => api.channel(id).then((c) => {
      if (alive) setChannel(c)
    }, () => {})
    read()
    const timer = watching ? setInterval(read, FACTS_MS) : null
    return () => {
      alive = false
      if (timer) clearInterval(timer)
    }
  }, [id, variantId, watching])
  useEffect(() => {
    setProgrammes([])
    if (!id || variantId === undefined) return
    let alive = true
    api.epg(variantId).then((list) => {
      if (alive) setProgrammes(list)
    }, () => {})
    return () => {
      alive = false
    }
  }, [id, variantId])
  return { channel, programmes }
}

export function PlayerScreen({ params }: ScreenProps<'player'>) {
  const snapshot = usePlayer()
  const diag = useStore(playbackDiagnostics)
  const item = snapshot.item
  const live = !!item && item.kind === 'live'
  const state = snapshot.state

  // --- the switcher: open, or sliding out ---
  const [switcher, setSwitcher] = useState<'open' | 'out' | null>(params.switcher && live ? 'open' : null)
  const outTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const openSwitcher = () => {
    if (outTimer.current) clearTimeout(outTimer.current)
    outTimer.current = null
    setSwitcher('open')
  }
  const closeSwitcher = () => {
    setSwitcher('out')
    if (outTimer.current) clearTimeout(outTimer.current)
    outTimer.current = setTimeout(() => {
      outTimer.current = null
      setSwitcher(null)
    }, SWITCHER_OUT_MS)
  }
  useEffect(() => () => {
    if (outTimer.current) clearTimeout(outTimer.current)
  }, [])
  const switcherOpen = switcher === 'open' && live && (state === 'starting' || state === 'playing' || state === 'buffering')

  // --- the banner ---
  const [bannerUntil, setBannerUntil] = useState(0)
  const [, setTick] = useState(0)
  const [details, setDetails] = useState(false)
  // Every new start shows the banner again; the 4 s run from the first picture.
  useEffect(() => {
    if (state === 'playing') setBannerUntil(Date.now() + BANNER_MS)
  }, [state, snapshot.startedAt])
  useEffect(() => {
    const left = bannerUntil - Date.now()
    if (left <= 0) return
    const timer = setTimeout(() => setTick((n) => n + 1), left + 20)
    return () => clearTimeout(timer)
  }, [bannerUntil])
  const showBanner = () => setBannerUntil(Date.now() + BANNER_MS)
  const playingish = state === 'starting' || state === 'playing' || state === 'buffering'
  const bannerShown =
    !!item && playingish && (state !== 'playing' || snapshot.paused || switcherOpen || details || Date.now() < bannerUntil)

  const facts = useChannelFacts(live && item ? item.id : null, live && item ? item.variantId : undefined, bannerShown)

  // "{istenen} açılmadı, {açılan} açıldı": once, as a toast at the player's place.
  useEffect(() => {
    const told = snapshot.fallback ? `${snapshot.startedAt}:${snapshot.fallback.opened}` : ''
    if (snapshot.fallback && toldFallbackFor !== told) {
      toldFallbackFor = told
      toast(copy.versionFellBack(snapshot.fallback.wanted, snapshot.fallback.opened))
    }
  }, [snapshot.fallback, snapshot.startedAt])

  // Nothing plays any more (a film ended, a stop from the phone): back to the screen underneath.
  // While the app is hidden the player is idle on purpose and comes back when it is shown.
  useEffect(() => {
    if (state === 'idle' && !document.hidden) nav.back()
  }, [state])

  const playFavorite = (n: number) => {
    listFor(FAVORITES).at(n - 1).then((channel) => {
      if (channel) player.playChannel(channel, { groupId: FAVORITES })
    }, () => {})
  }

  const handle = (event: TvKeyEvent): boolean => {
    if (state === 'taken' || state === 'failed') {
      if (event.key === 'ok') {
        player.restart()
        return true
      }
      if (event.key === 'back') {
        player.stop()
        nav.back()
        return true
      }
      return false
    }
    if (event.key === 'yellow') {
      setDetails((on) => !on)
      return true
    }
    if (!item) return false
    if (event.key === 'digit') {
      if (event.digit >= 1) playFavorite(event.digit)
      return true
    }
    if (live) {
      switch (event.key) {
        case 'up':
        case 'down':
        case 'ok':
          openSwitcher()
          return true
        case 'pageUp':
          player.zap(-1)
          return true
        case 'pageDown':
          player.zap(1)
          return true
        default:
          // Geri: the shell takes the player off the stack; the picture keeps playing under the browse screen.
          return false
      }
    }
    switch (event.key) {
      case 'left':
      case 'rewind':
        player.seekBy(-(event.key === 'rewind' ? 30 : seekStep(event.repeat)))
        showBanner()
        return true
      case 'right':
      case 'forward':
        player.seekBy(event.key === 'forward' ? 30 : seekStep(event.repeat))
        showBanner()
        return true
      case 'ok':
      case 'playPause':
        player.toggle()
        showBanner()
        return true
      case 'play':
        player.resume()
        showBanner()
        return true
      case 'pause':
        player.pause()
        showBanner()
        return true
      case 'up':
      case 'down':
        showBanner()
        return true
      case 'back':
      case 'stop':
        player.stop()
        nav.back()
        return true
      default:
        return false
    }
  }
  // While the switcher is open it has every key (it may have been mounted before this handler).
  useKeys(handle, { active: !switcherOpen })

  const root = {
    'data-player': state,
    'data-item': item ? item.id : '',
    'data-variant': item && item.variantId !== undefined ? String(item.variantId) : '',
    'data-engine': diag.engine || '',
    'data-reloads': String(diag.reloads),
    'data-token': diag.token || '',
    'data-failure': diag.lastFailure || '',
  }

  if (state === 'taken' || state === 'failed') {
    // Tamam in `taken` starts this screen's own item again: the hint names it.
    const action = state === 'taken' ? (item ? playerCopy.continueHereWith(item.name) : playerCopy.continueHere) : copy.retryHint
    return (
      <div className="player-screen" {...root}>
        <div className="tv-backdrop" />
        <div className="tv-wordmark">Bam</div>
        <Band />
        {state === 'taken'
          ? <TakenRow by={snapshot.takenBy} />
          : <div className="tv-row player-row" data-row>{snapshot.error || copy.channelDead}</div>}
        <HintRow hints={[{ cap: 'Tamam', text: action }]} left={132} top={964} />
      </div>
    )
  }

  return (
    <div className="player-screen" {...root}>
      <Banner snapshot={snapshot} diag={diag} channel={facts.channel} programmes={facts.programmes} shown={bannerShown} details={details} />
      {switcher && live && item ? (
        <Switcher
          snapshot={snapshot}
          active={switcherOpen}
          onClose={closeSwitcher}
          onDigit={playFavorite}
          onKey={showBanner}
        />
      ) : null}
    </div>
  )
}
