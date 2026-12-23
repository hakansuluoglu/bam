// The player on a phone or a computer. Two layouts of the same parts (DESIGN.md 6.7, 6.14, 8):
//   * `stack`, a phone held upright: the picture on top, then the plate on its band (the one thing
//     playing in the house is here now: "Bu telefonda açık", "TV'ye gönder", "Sürüm: RAW"), and the
//     keys under the thumb;
//   * `full`, a phone on its side or a computer: the picture fills the window and the television's
//     banner sits over it on its scrim, hiding after 3 s while the picture plays.
// A decision (the television took the stream, a start that would end what another screen plays, a
// film only the television can open, a channel that does not open) is a full row on the band with
// its actions, never a toast and never a broken picture.
import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { copy } from '../../../shared/copy'
import { env } from '../../../shared/env'
import { bitrate, measuredRate, bufferText, clockAt, codecName, playhead, resolution } from '../../../shared/format'
import { containerName, playableHere } from '../../../shared/playable'
import type { PlayerSnapshot } from '../../../shared/player'
import type { ChannelDetail, PlayItem, Programme, Variant } from '../../../shared/types'
import {
  api, itemTitle, nav, openOnTv, player, sendHereToTv, session, toggleFavorite, useChannelDetail, useFavorite, useOnAir, usePlayer,
  usePlayerProgress, useSession, useTv, useTvSend, video, words, type AppScreenProps,
} from '../../core'
import {
  Button, ChannelMark, ChevronLeftGlyph, Lamp, NextGlyph, PauseGlyph, PlayGlyph, PrevGlyph, Sheet, StarGlyph, StopGlyph, TvButton, VersionFacts,
  takerName, useFitStep,
} from '../../ui'
import { AirPlayGlyph, BackTenGlyph, ExitFullscreenGlyph, ForwardTenGlyph, FullscreenGlyph, PipGlyph } from './glyphs'
import { canFullscreen, canPip, showAirPlay, toggleFullscreen, togglePip, useAirPlay, useFullscreen, usePlayerLayout, type PlayerLayout } from './system'
import { Poster, cannotOpen } from '../films/library'
import './player.css'

const HIDE_AFTER_MS = 3000

/** This screen as a device in a sentence ("Bu telefonda açık"). */
const self = () => ({ name: '', kind: session.kind })
const selfWord = () => (session.kind === 'phone' ? 'Telefon' : env.ipad ? 'iPad' : 'Bilgisayar')
const openHere = () => (session.kind === 'phone' ? 'Telefonda aç' : env.ipad ? "iPad'de aç" : 'Bilgisayarda aç')

/** The version that really plays: the relay names the entry it holds, which may be a fallback of the asked one. */
function playingVariant(detail: ChannelDetail | null, asked: number | undefined): Variant | null {
  if (!detail) return null
  const held = detail.playing ? Number(detail.playing.key) : NaN
  const id = detail.variants.some((v) => v.id === held) ? held : asked
  return detail.variants.filter((v) => v.id === id)[0] ?? null
}

/** Adds a class to <body> while mounted: it shows and places the page's one <video> element. */
function useBodyClass(name: string, on: boolean): void {
  useEffect(() => {
    if (!on) return
    document.body.classList.add(name)
    return () => document.body.classList.remove(name)
  }, [name, on])
}

/** Re-renders every `ms` while mounted. */
function useTick(ms: number): void {
  const [, tick] = useState(0)
  useEffect(() => {
    const timer = setInterval(() => tick((n) => n + 1), ms)
    return () => clearInterval(timer)
  }, [ms])
}

// --- small parts -------------------------------------------------------------------------------

function Glyphed({ label, onClick, children, pressed, className }: { label: string; onClick: () => void; children: ReactNode; pressed?: boolean; className?: string }) {
  return (
    <button type="button" className={`player-icon${className ? ` ${className}` : ''}`} aria-label={label} aria-pressed={pressed} onClick={onClick}>
      {children}
    </button>
  )
}

/** A film's poster, or its typographic stand-in while there is none (DESIGN.md 6.9). */
function Name({ text, label }: { text: string; label?: string }) {
  const [ref, step] = useFitStep<HTMLSpanElement>(text, 5)
  return (
    <span className="player-name-row">
      <span ref={ref} className={`player-name player-name--${step}`}>
        {text}
      </span>
      {label ? <span className="player-label">{label}</span> : null}
    </span>
  )
}

/** Eight bars, one per second of picture buffered ahead (DESIGN.md 6.7), and "6 sn tampon". */
function BufferMeter() {
  const { bufferSeconds } = usePlayerProgress()
  const lit = Math.max(0, Math.min(8, Math.floor(bufferSeconds)))
  const bars: ReactNode[] = []
  for (let i = 0; i < 8; i++) bars.push(<span key={i} className={i < lit ? 'player-bar player-bar--on' : 'player-bar'} />)
  return (
    <span className="player-meter">
      <span className="player-bars" aria-hidden="true">
        {bars}
      </span>
      <span>{bufferText(bufferSeconds)}</span>
    </span>
  )
}

/** The film's place: time so far, the bar, the length. Dragging moves the numbers; letting go seeks. */
function Scrubber() {
  const { position, duration } = usePlayerProgress()
  const [drag, setDrag] = useState<number | null>(null)
  const shown = drag ?? position
  const max = duration > 0 ? duration : 1
  const commit = (value: number) => {
    setDrag(null)
    player.seek(value)
  }
  const percent = Math.max(0, Math.min(100, (shown / max) * 100))
  return (
    <div className="player-scrub">
      <span className="player-time">{playhead(shown)}</span>
      <input
        className="player-range"
        type="range"
        min={0}
        max={max}
        step={1}
        value={Math.min(shown, max)}
        aria-label="Filmde konum"
        aria-valuetext={`${playhead(shown)} / ${playhead(duration)}`}
        disabled={!(duration > 0)}
        style={{ '--fill': `${percent}%` } as CSSProperties}
        onPointerDown={() => setDrag(position)}
        onChange={(event) => {
          const value = Number(event.currentTarget.value)
          if (drag === null) commit(value)
          else setDrag(value)
        }}
        onPointerUp={(event) => commit(Number(event.currentTarget.value))}
        onPointerCancel={() => setDrag(null)}
      />
      <span className="player-time player-time--end">{duration > 0 ? playhead(duration) : ''}</span>
    </div>
  )
}

/** Now and next from the guide; nothing at all when the guide has no data (DESIGN.md 10.3). */
function NowNext({ variantId }: { variantId: number | undefined }) {
  const [programmes, setProgrammes] = useState<Programme[]>([])
  useTick(30000)
  useEffect(() => {
    setProgrammes([])
    if (variantId === undefined) return
    let current = true
    api.epg(variantId).then(
      (list) => {
        if (current) setProgrammes(list)
      },
      () => {},
    )
    return () => {
      current = false
    }
  }, [variantId])
  const now = Date.now()
  let at = -1
  for (let i = 0; i < programmes.length; i++) if (programmes[i].start <= now && programmes[i].end > now) at = i
  if (at < 0) return null
  const present = programmes[at]
  const next = programmes[at + 1]
  return (
    <p className="player-guide">
      <span className="player-guide-now">
        <span className="player-guide-time">{clockAt(present.start)}</span>
        {present.title}
      </span>
      {next ? (
        <span className="player-guide-next">
          <span className="player-guide-time">{clockAt(next.start)}</span>
          {next.title}
        </span>
      ) : null}
    </p>
  )
}

// --- what the screen says about the stream ------------------------------------------------------

function statusLine(snap: PlayerSnapshot): string {
  if (snap.state === 'starting') return copy.opening
  if (snap.state === 'buffering') return snap.error || copy.bufferRefilling
  if (snap.paused && snap.item && snap.item.kind !== 'live') return 'Duraklatıldı'
  if (snap.fallback) return copy.versionFellBack(snap.fallback.wanted, snap.fallback.opened)
  return copy.opened(snap.origin, snap.openedInMs ?? 0)
}

function factsOf(snap: PlayerSnapshot, variant: Variant | null, detail: ChannelDetail | null): string[] {
  const item = snap.item!
  const measured = variant ? variant.measured : null
  const facts: string[] = []
  if (snap.video) facts.push(resolution({ height: snap.video.height, fps: measured ? measured.fps : 0 }))
  else if (measured) facts.push(resolution(measured))
  if (item.kind === 'live') {
    const codec = measured ? measured.codec : detail && detail.playing ? detail.playing.codec : ''
    if (codec) facts.push(codecName(codec))
    // Only the measured figure: the running rate of the first seconds is the start burst.
    if (measuredRate(measured) > 0) facts.push(bitrate(measuredRate(measured)))
  }
  return facts
}

// --- the picture with its controls --------------------------------------------------------------

function useAutoHide(enabled: boolean): { shown: boolean; poke: () => void; hide: () => void } {
  const [shown, setShown] = useState(true)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const enabledRef = useRef(enabled)
  enabledRef.current = enabled
  const clear = () => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
  }
  const poke = useCallback(() => {
    setShown(true)
    clear()
    if (enabledRef.current) timer.current = setTimeout(() => setShown(false), HIDE_AFTER_MS)
  }, [])
  const hide = useCallback(() => {
    clear()
    if (enabledRef.current) setShown(false)
  }, [])
  useEffect(() => {
    if (enabled) poke()
    else {
      clear()
      setShown(true)
    }
    return clear
  }, [enabled, poke])
  return { shown: shown || !enabled, poke, hide }
}

function Key({ label, onPress, enabled = true, children }: { label: string; onPress: () => void; enabled?: boolean; children: ReactNode }) {
  return (
    <button type="button" className="player-key" disabled={!enabled} onClick={enabled ? onPress : undefined}>
      <span className="player-key-face">{children}</span>
      <span className="player-key-label">{label}</span>
    </button>
  )
}

function Watching({ snap, layout }: { snap: PlayerSnapshot; layout: PlayerLayout }) {
  const item = snap.item!
  const live = item.kind === 'live'
  const detail = useChannelDetail(live ? item.id : null, `${snap.state}:${item.variantId ?? ''}`)
  const variant = live ? playingVariant(detail, item.variantId) : null
  const favorite = useFavorite(detail ?? { id: live ? item.id : '', favorite: false })
  const fullscreen = useFullscreen()
  const airplay = useAirPlay(video)
  const sent = useTvSend()
  const [choosing, setChoosing] = useState(false)
  const playing = snap.state === 'playing' && !snap.paused
  const { shown, poke, hide } = useAutoHide(layout === 'full' && playing && !choosing)
  const label = variant ? variant.label : item.label
  const versions = live && detail ? detail.variants.length : 0
  const facts = factsOf(snap, variant, detail)
  const sending = sent.phase === 'sending' && sent.key === `${item.kind}:${item.id}`
  const pipReady = canPip(video) && snap.state !== 'starting'
  const where = words.whereOnAir(self(), true, session.kind, snap.state === 'starting' ? 'loading' : snap.paused ? 'paused' : 'playing')

  const toTv = () => {
    void sendHereToTv().then((result) => {
      if (result && (result.outcome === 'delivered' || result.outcome === 'launched')) nav.back()
    })
  }
  const pick = (chosen: Variant) => {
    setChoosing(false)
    if (!detail || (variant && chosen.id === variant.id)) return
    // A version picked here is a deliberate start and becomes the household's choice, as on the television.
    player.playChannel(detail, { variantId: chosen.id, remember: true, groupId: snap.groupId ?? undefined })
  }
  const star = () => {
    if (detail) void toggleFavorite(detail)
  }
  const stop = () => {
    player.stop()
    nav.back()
  }

  // Keys of a computer: space plays and pauses, arrows move ten seconds or change channel, f fills the screen.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || choosing) return
      const target = event.target as HTMLElement | null
      const tag = target ? target.tagName : ''
      if (tag === 'TEXTAREA' || tag === 'SELECT') return
      if (tag === 'INPUT' && !(target as HTMLInputElement).type.match(/range/)) return
      const key = event.key
      // A focused button or slider keeps its own Space and arrows.
      if ((tag === 'BUTTON' && (key === ' ' || key === 'Enter')) || (tag === 'INPUT' && key.indexOf('Arrow') === 0)) return
      let used = true
      if (key === ' ' || key === 'k') {
        if (!live) player.toggle()
        else if (snap.paused) player.resume()
      } else if (key === 'ArrowLeft' || key === 'j') {
        if (!live) player.seekBy(-10)
      } else if (key === 'ArrowRight' || key === 'l') {
        if (!live) player.seekBy(10)
      } else if (key === 'ArrowUp') {
        if (live) player.zap(-1)
      } else if (key === 'ArrowDown') {
        if (live) player.zap(1)
      } else if (key === 'f' || key === 'F') {
        toggleFullscreen(video)
      } else if (key === 'm' || key === 'M') {
        video.muted = !video.muted
      } else if (key === 'Escape' && !fullscreen) {
        nav.back()
      } else used = false
      if (used) {
        event.preventDefault()
        poke()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [live, snap.paused, choosing, fullscreen, poke])

  const mark = live ? <ChannelMark name={item.name} logo={item.logo} /> : <Poster src={item.logo} title={item.name} seed={item.seriesId ?? item.id} size="row" />
  const needsTap = snap.paused && (live || snap.state === 'starting')
  const systemKeys = (
    <>
      {pipReady ? (
        <Glyphed label="Resim içinde resim" onClick={() => togglePip(video)}>
          <PipGlyph />
        </Glyphed>
      ) : null}
      {airplay ? (
        <Glyphed label="AirPlay" onClick={() => showAirPlay(video)}>
          <AirPlayGlyph />
        </Glyphed>
      ) : null}
    </>
  )

  const sheet =
    live && detail ? (
      <Sheet open={choosing} onClose={() => setChoosing(false)} title={detail.name}>
        {detail.variants.map((v) => {
          const current = !!variant && v.id === variant.id
          return (
            <button type="button" key={v.id} className="player-pick" aria-current={current ? true : undefined} onClick={() => pick(v)}>
              <span className="player-pick-text">
                <span className="player-pick-label">{v.label}</span>
                <VersionFacts variant={v} />
              </span>
              {current ? (
                <span className="player-pick-on">
                  <Lamp />
                  açık
                </span>
              ) : null}
            </button>
          )
        })}
      </Sheet>
    ) : null

  // A picture that waits for a touch (a command from another screen, a return from the background).
  const startKey = needsTap ? (
    <button type="button" className="player-start" onClick={() => player.resume()}>
      <PlayGlyph size={30} />
      <span>Başlat</span>
    </button>
  ) : null

  if (layout === 'stack') {
    const info = [live ? label || '' : item.label || ''].concat(facts).filter(Boolean)
    return (
      <div className="player player--stack" data-player={snap.state} data-paused={snap.paused ? '1' : '0'}>
        <div className="player-topbar">
          <Glyphed label="Geri" onClick={() => nav.back()} className="player-back">
            <ChevronLeftGlyph />
          </Glyphed>
          <span className="player-topbar-keys">{systemKeys}</span>
        </div>
        <div className="player-stage" onDoubleClick={() => toggleFullscreen(video)}>
          {startKey}
        </div>
        <div className="player-below">
          <p className="player-status">
            <span className="player-status-text">{statusLine(snap)}</span>
            {live && snap.state !== 'starting' ? <BufferMeter /> : null}
          </p>
          <div className="player-remote">
            <div className="player-band" />
            <section className="player-plate" aria-label="Şu an açık">
              <p className="player-where">
                <Lamp socket />
                <span className="player-where-text">{where}</span>
                {live && detail ? (
                  <button type="button" className="player-star" aria-pressed={favorite} aria-label={favorite ? 'Favorilerde' : 'Favorilerde değil'} onClick={star}>
                    <StarGlyph on={favorite} size={22} />
                  </button>
                ) : null}
              </p>
              <div className="player-what">
                {mark}
                <div className="player-what-text">
                  <Name text={item.name} />
                  <p className="player-info">
                    {info.map((part, i) => (
                      <span key={i}>{part}</span>
                    ))}
                  </p>
                </div>
              </div>
              <p className="player-rule">{words.rule(self(), true, session.kind)}</p>
              <div className="player-acts">
                <Button kind="solid" busy={sending} onClick={toTv}>
                  {sending ? words.opening : words.sendToTv}
                </Button>
                {live && label && versions > 1 ? (
                  <Button kind="outline" onClick={() => setChoosing(true)}>
                    {words.version(label)}
                  </Button>
                ) : null}
              </div>
            </section>
          </div>
          {live ? <NowNext variantId={variant ? variant.id : item.variantId} /> : <Scrubber />}
          <div className="player-keys" role="group" aria-label="Yayın tuşları">
            {live ? (
              <span className="player-pair">
                <Key label="Önceki" onPress={() => player.zap(-1)} enabled={!!snap.groupId}>
                  <PrevGlyph />
                </Key>
                <Key label="Sonraki" onPress={() => player.zap(1)} enabled={!!snap.groupId}>
                  <NextGlyph />
                </Key>
              </span>
            ) : (
              <span className="player-pair">
                <Key label="10 sn geri" onPress={() => player.seekBy(-10)} enabled={snap.state !== 'starting'}>
                  <BackTenGlyph />
                </Key>
                <Key label="10 sn ileri" onPress={() => player.seekBy(10)} enabled={snap.state !== 'starting'}>
                  <ForwardTenGlyph />
                </Key>
              </span>
            )}
            <Key label="Durdur" onPress={stop}>
              <StopGlyph />
            </Key>
            <span className="player-pair">
              {live ? null : (
                <Key label={snap.paused ? 'Sürdür' : 'Duraklat'} onPress={() => player.toggle()}>
                  {snap.paused ? <PlayGlyph /> : <PauseGlyph />}
                </Key>
              )}
              {canFullscreen(video) ? (
                <Key label="Tam ekran" onPress={() => toggleFullscreen(video)}>
                  <FullscreenGlyph />
                </Key>
              ) : null}
            </span>
          </div>
        </div>
        {sheet}
      </div>
    )
  }

  return (
    <div
      className={shown ? 'player player--full' : 'player player--full player--hidden'}
      data-player={snap.state}
      data-paused={snap.paused ? '1' : '0'}
      onPointerMove={(event) => {
        if (event.pointerType === 'mouse') poke()
      }}
    >
      <div
        className="player-stage"
        onClick={(event) => {
          if (event.target !== event.currentTarget) return
          if (shown && playing) hide()
          else poke()
        }}
        onDoubleClick={(event) => {
          if (event.target === event.currentTarget) toggleFullscreen(video)
        }}
      >
        {startKey}
      </div>
      <Glyphed label="Geri" onClick={() => nav.back()} className="player-back player-chrome">
        <ChevronLeftGlyph />
      </Glyphed>
      <div className="player-banner player-chrome" onPointerDown={poke}>
        {live ? null : <Scrubber />}
        <div className="player-banner-row">
          <div className="player-banner-text">
            <p className="player-provenance">{statusLine(snap)}</p>
            <div className="player-banner-name">
              {mark}
              <div className="player-banner-lines">
                <Name text={item.name} label={live ? label : item.label} />
                <p className="player-facts">
                  {facts.map((part, i) => (
                    <span key={i}>{part}</span>
                  ))}
                  {live && snap.state !== 'starting' ? <BufferMeter /> : null}
                </p>
                {live ? <NowNext variantId={variant ? variant.id : item.variantId} /> : null}
              </div>
            </div>
          </div>
          <div className="player-controls" role="group" aria-label="Yayın tuşları">
            {live ? (
              snap.groupId ? (
                <span className="player-transport">
                  <Glyphed label="Önceki kanal" onClick={() => player.zap(-1)}>
                    <PrevGlyph />
                  </Glyphed>
                  <Glyphed label="Sonraki kanal" onClick={() => player.zap(1)}>
                    <NextGlyph />
                  </Glyphed>
                </span>
              ) : null
            ) : (
              <span className="player-transport">
                <Glyphed label="10 saniye geri" onClick={() => player.seekBy(-10)}>
                  <BackTenGlyph />
                </Glyphed>
                <Glyphed label={snap.paused ? 'Sürdür' : 'Duraklat'} onClick={() => player.toggle()} className="player-icon--main">
                  {snap.paused ? <PlayGlyph /> : <PauseGlyph />}
                </Glyphed>
                <Glyphed label="10 saniye ileri" onClick={() => player.seekBy(10)}>
                  <ForwardTenGlyph />
                </Glyphed>
              </span>
            )}
            {live && label && versions > 1 ? (
              <Button kind="line" onClick={() => setChoosing(true)}>
                {words.version(label)}
              </Button>
            ) : null}
            {live && detail ? (
              <Glyphed label={favorite ? 'Favorilerden çıkar' : 'Favorilere ekle'} pressed={favorite} onClick={star}>
                <StarGlyph on={favorite} size={24} />
              </Glyphed>
            ) : null}
            <Button kind="line" busy={sending} onClick={toTv}>
              {sending ? words.opening : words.sendToTv}
            </Button>
            <Glyphed label="Durdur" onClick={stop}>
              <StopGlyph />
            </Glyphed>
            {systemKeys}
            {canFullscreen(video) ? (
              <Glyphed label={fullscreen ? 'Tam ekrandan çık' : 'Tam ekran'} onClick={() => toggleFullscreen(video)}>
                {fullscreen ? <ExitFullscreenGlyph /> : <FullscreenGlyph />}
              </Glyphed>
            ) : null}
          </div>
        </div>
      </div>
      {sheet}
    </div>
  )
}

// --- decisions: a full row on the band ----------------------------------------------------------

/** `state` names the decision on the root element, for people's tools and for the behaviour scripts. */
function Decision({ state, item, title, sentence, children }: { state: string; item: PlayItem | null; title: string; sentence?: string; children?: ReactNode }) {
  return (
    <div className="player player--decision" data-player={state}>
      <div className="player-topbar">
        <Glyphed label="Geri" onClick={() => nav.back()} className="player-back">
          <ChevronLeftGlyph />
        </Glyphed>
      </div>
      <div className="player-decision">
        {item ? (
          <div className="player-decision-what">
            {item.kind === 'live' ? <ChannelMark name={item.name} logo={item.logo} /> : <Poster src={item.logo} title={item.name} seed={item.seriesId ?? item.id} size="big" />}
            <div className="player-decision-name">
              <Name text={item.name} />
              {item.label && item.label !== 'Standart' ? <p className="player-decision-label">{item.label}</p> : null}
            </div>
          </div>
        ) : null}
        <div className="player-decision-band">
          <div className="player-decision-inner">
            <p className="player-decision-title">{title}</p>
            {sentence ? <p className="player-decision-sentence">{sentence}</p> : null}
            {children ? <div className="player-decision-acts">{children}</div> : null}
          </div>
        </div>
      </div>
    </div>
  )
}

/** Sends `item` to the television; once it is on its way this screen has nothing left to do. */
function useSendToTv(item: PlayItem | null): { busy: boolean; send: () => void } {
  const sent = useTvSend()
  const busy = !!item && sent.phase === 'sending' && sent.key === `${item.kind}:${item.id}`
  const send = () => {
    if (!item) return
    void openOnTv({ item }).then((result) => {
      if (result.outcome !== 'failed') {
        player.stop()
        nav.back()
      }
    })
  }
  return { busy, send }
}

/** The TV button gives way to lamp + "TV'de açık" when the television already has it: no second start there. */
function TvOnly({ item }: { item: PlayItem }) {
  const what = item.kind === 'episode' ? 'Bu bölüm' : 'Bu film'
  const container = containerName(item.src)
  return (
    <Decision
      state="tv-only"
      item={item}
      title={`${what} yalnızca televizyonda açılır.`}
      sentence={cannotOpen(session.kind, container)}
    >
      <TvButton target={{ item }} />
    </Decision>
  )
}

function Hold({ item }: { item: PlayItem }) {
  const onAir = useOnAir()
  const { busy, send } = useSendToTv(item)
  const other = onAir && !onAir.here ? onAir : null
  return (
    <Decision
      state="hold"
      item={item}
      title={other ? `${words.whereOnAir(other.device, false, session.kind, other.status)}: ${itemTitle(other.item)}` : itemTitle(item)}
      sentence={other ? words.rule(other.device, false, session.kind) : undefined}
    >
      <Button kind="line" onClick={() => player.restart()}>
        {openHere()}
      </Button>
      <Button kind="line" busy={busy} onClick={send}>
        {busy ? words.opening : words.tvOpen}
      </Button>
    </Decision>
  )
}

function Taken({ snap }: { snap: PlayerSnapshot }) {
  const tv = useTv()
  const onAir = useOnAir()
  // Re-rendered on every report: the screen that took it names what it started once its report arrives.
  const { devices, device } = useSession()
  const by = snap.takenBy
  const tvHasIt = !!tv && tv.online && !!tv.state && !!tv.state.item && !!by && tv.state.item.kind === by.kind && String(tv.state.item.id) === String(by.id)
  const title = tvHasIt || !by ? copy.takenByTv : copy.takenElsewhere(takerName(by, devices, device ? device.id : null))
  const holder = onAir && !onAir.here ? onAir.device : tvHasIt && tv ? tv : null
  return (
    <Decision state="taken" item={snap.item} title={title} sentence={holder ? words.rule(holder, false, session.kind) : undefined}>
      <Button kind="line" onClick={() => player.restart()}>
        {copy.continueHere}
      </Button>
      <Button
        kind="line"
        onClick={() => {
          player.stop()
          nav.up('home')
        }}
      >
        Kumandaya dön
      </Button>
    </Decision>
  )
}

function Failed({ snap }: { snap: PlayerSnapshot }) {
  const item = snap.item!
  // The server out of reach is no fault of the file, and the television cannot be asked either.
  const film = item.kind !== 'live' && snap.error !== copy.serverUnreachable
  const { busy, send } = useSendToTv(film ? item : null)
  return (
    <Decision state="failed" item={item} title={snap.error || copy.channelDead} sentence={film ? `${selfWord()} bu dosyayı açamadı; televizyon açabilir.` : undefined}>
      <Button kind="line" onClick={() => player.restart()}>
        {words.retry}
      </Button>
      {film ? (
        <Button kind="line" busy={busy} onClick={send}>
          {busy ? words.opening : words.tvOpen}
        </Button>
      ) : null}
    </Decision>
  )
}

export function PlayerScreen(_props: AppScreenProps<'player'>) {
  const snap = usePlayer()
  const layout = usePlayerLayout()
  const item = snap.item
  const watching = !!item && (snap.state === 'starting' || snap.state === 'playing' || snap.state === 'buffering')
  useBodyClass('player-on', watching)
  useBodyClass('player-on--full', watching && layout === 'full')
  // A film left on the way out is paused (its place is kept); a channel keeps its sound, and the
  // Kumanda plate says it is on here, with Durdur.
  useEffect(
    () => () => {
      const now = player.getSnapshot()
      if (now.item && now.item.kind !== 'live' && now.state === 'playing' && !now.paused) player.pause()
    },
    [],
  )
  if (!item) {
    return (
      <Decision state="empty" item={null} title={words.nothingOnAir}>
        <Button kind="line" onClick={() => nav.up('home')}>
          Kumandaya dön
        </Button>
      </Decision>
    )
  }
  if (snap.state === 'idle') return item.kind !== 'live' && !playableHere(item.src, video) ? <TvOnly item={item} /> : <Hold item={item} />
  if (snap.state === 'taken') return <Taken snap={snap} />
  if (snap.state === 'failed') return <Failed snap={snap} />
  return <Watching snap={snap} layout={layout} />
}
