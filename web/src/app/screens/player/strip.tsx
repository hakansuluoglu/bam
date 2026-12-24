// The on-air strip (SPEC 2, DESIGN.md 8): the player, small, above the tab bar on every page with
// tabs while anything is on air in the house. On this device it frames the page's one <video>
// (placed there by `video-dock`, see ./place.tsx) and a tap opens the player; on the television it
// shows the channel's mark or the film's poster, and a tap opens the Kumanda layer. Its keys act
// only where they can: × here, the zap pair or Duraklat on the television, none on another phone.
// A channel showing one of the day's matches says the match (its two sides, with the score once a
// score service gives one); a channel with no match says its name and its programme.
import { useEffect, useState, type ReactNode } from 'react'
import { copy } from '../../../shared/copy'
import { playhead } from '../../../shared/format'
import type { PlayerSnapshot } from '../../../shared/player'
import type { OnAir } from '../../../shared/session'
import type { PlayItem, TodayEvent } from '../../../shared/types'
import {
  capitalised, controlOnAir, eventName, handoverStore, itemKey, nav, player, positionNow, scoreOf, session, toast, useNowNext, useOnAir, usePlayer,
  usePlayerProgress, useShownOn, useStore, video, words,
} from '../../core'
import { ChannelMark, CloseGlyph, NextGlyph, PauseGlyph, PlayGlyph, PrevGlyph, useFitStep } from '../../ui'
import { Poster } from '../films/library'
import { usePip } from './system'
import './strip.css'

/** This device's states that keep the strip on it: the picture, a frozen one, or the empty box of a failure. */
const HERE = ['starting', 'playing', 'buffering', 'failed']

export type StripKind = 'here' | 'away' | null

/** Which strip the page shows: this device's, another screen's, or none (nothing on air). */
export function stripKindOf(snap: PlayerSnapshot, onAir: OnAir | null): StripKind {
  if (snap.item && HERE.indexOf(snap.state) >= 0) return 'here'
  if (onAir && !onAir.here) return 'away'
  return null
}

export function useStripKind(): StripKind {
  return stripKindOf(usePlayer(), useOnAir())
}

/** Re-renders every second while `on`: a film's place on another screen runs on between its reports. */
function useSecondTick(on: boolean): void {
  const [, tick] = useState(0)
  useEffect(() => {
    if (!on) return
    const timer = setInterval(() => tick((n) => n + 1), 1000)
    return () => clearInterval(timer)
  }, [on])
}

/** The first line: a name on the ladder (normal, then condensed, then an ellipsis). */
function Title({ text }: { text: string }) {
  const [ref, step] = useFitStep<HTMLSpanElement>(text, 2)
  return (
    <span ref={ref} className={`strip-title strip-title--${step}`}>
      {text}
    </span>
  )
}

/** The second line (a programme, a film's place): normal, then condensed, then an ellipsis. */
function Info({ text }: { text: string }) {
  const [ref, step] = useFitStep<HTMLSpanElement>(text, 2)
  return (
    <span ref={ref} className={`strip-info strip-info--${step}`}>
      {text}
    </span>
  )
}

/** A side of a match: the name on the ladder, then its score (18 / 22 900, at least 22 wide) once there is one. */
function Side({ name, score, gap = false }: { name: string; score?: string; gap?: boolean }) {
  const [ref, step] = useFitStep<HTMLSpanElement>(name, 3)
  return (
    <span className="strip-side">
      <span ref={ref} className={`strip-side-name strip-side-name--${step}`}>
        {name}
      </span>
      {score ? <span className={gap ? 'strip-score strip-score--gap' : 'strip-score'}>{score}</span> : null}
    </span>
  )
}

/**
 * The two lines of a match (SPEC 2.2): "{ev sahibi} {skor}" and "{deplasman} {skor}"; a race with
 * its order "1 {sürücü}" and "2 {sürücü} {fark}"; an event without two sides its name and its stage.
 */
function MatchLines({ event }: { event: TodayEvent }) {
  const score = scoreOf(event)
  if (score && score.kind === 'race') {
    return (
      <>
        <Side name={`1 ${score.first}`} />
        <Side name={`2 ${score.second}`} score={score.gap} gap />
      </>
    )
  }
  if (event.sides) {
    const home = score ? (score.kind === 'match' ? String(score.home) : score.home[score.home.length - 1] + '') : undefined
    const away = score ? (score.kind === 'match' ? String(score.away) : score.away[score.away.length - 1] + '') : undefined
    return (
      <>
        <Side name={event.sides.home} score={home} />
        <Side name={event.sides.away} score={away} />
      </>
    )
  }
  return (
    <>
      <Title text={eventName(event)} />
      {event.round ? <Info text={capitalised(event.round)} /> : null}
    </>
  )
}

/**
 * The where line, on a ladder of its own where the words do not fit (a phone 320 wide): normal,
 * condensed, then `short` when there is one ("TV'de açık" for "Televizyonda açık", as the rows say
 * it) or extra-condensed; past that, an ellipsis.
 */
function Where({ text, short }: { text: string; short?: string }) {
  const [ref, step] = useFitStep<HTMLSpanElement>(text, 3)
  const shortened = step === 2 && !!short && short !== text
  return (
    <span className="strip-where">
      <span className="ui-socket" aria-hidden="true" />
      <span ref={ref} className={`strip-where-text strip-where-text--${shortened ? 'short' : step}`}>
        {shortened ? short : text}
      </span>
    </span>
  )
}

/** The strip's frame: the bed under it, the body that opens the bigger view, and its keys. */
function Frame({ label, onOpen, left, lines, keys, kind }: { label: string; onOpen: () => void; left: ReactNode; lines: ReactNode; keys: ReactNode; kind: string }) {
  return (
    <>
      <div className="strip-bed" aria-hidden="true" />
      <section className={`strip strip--${kind}`} aria-label="Şu an açık" data-strip={kind}>
        <div
          className="strip-body"
          role="button"
          tabIndex={0}
          aria-label={label}
          onClick={onOpen}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault()
              onOpen()
            }
          }}
        >
          {left}
          <span className="strip-text">{lines}</span>
        </div>
        {keys}
      </section>
    </>
  )
}

function StripKey({ label, onPress, children }: { label: string; onPress: () => void; children: ReactNode }) {
  return (
    <button type="button" className="strip-key" aria-label={label} onClick={onPress}>
      {children}
    </button>
  )
}

/** The programme on a channel version now, from the guide; empty when it has none. */
function useProgramme(item: PlayItem): string {
  const { now } = useNowNext(item.kind === 'live' ? item.variantId : undefined)
  return now ? now.title : ''
}

// --- this device plays -------------------------------------------------------------------------

function HereStrip({ snap }: { snap: PlayerSnapshot }) {
  const item = snap.item!
  const live = item.kind === 'live'
  const failed = snap.state === 'failed'
  const pip = usePip(video)
  const handover = useStore(handoverStore)
  const { position, duration } = usePlayerProgress()
  const programme = useProgramme(item)
  const event = useShownOn(live ? item : null)
  const key = itemKey(item)

  let where = ''
  if (failed) where = ''
  else if (pip) where = words.stripPip
  else if (handover.from === key) where = words.stripSending
  else if (snap.state === 'buffering') where = snap.error === copy.dropped ? words.stripReconnecting : copy.bufferRefilling
  else if (!live && snap.paused) where = words.stripPaused
  else where = words.stripHere(session.kind, snap.state === 'starting')

  let first = item.name
  let second = live ? programme : duration > 0 ? `${playhead(position)} / ${playhead(duration)}` : ''
  if (failed) {
    first = live ? 'Bu kanal şu an' : item.name
    second = live ? 'açılmıyor' : 'Şu an açılmıyor'
  }

  const close = () => {
    player.stop()
    toast(live ? words.closedChannel(item.name) : words.closedFilm(item.name))
  }
  const keys = (
    <span className="strip-keys">
      {!live && !failed ? (
        <StripKey label={snap.paused ? 'Sürdür' : 'Duraklat'} onPress={() => player.toggle()}>
          {snap.paused ? <PlayGlyph size={24} /> : <PauseGlyph size={24} />}
        </StripKey>
      ) : null}
      <StripKey label="Durdur" onPress={close}>
        <CloseGlyph />
      </StripKey>
    </span>
  )
  return (
    <Frame
      kind={failed ? 'failed' : 'here'}
      label="Görüntüyü büyüt"
      onOpen={() => nav.go('player')}
      // The picture is the page's <video>, drawn over this box by `video-dock`; the box is murekkep
      // under it, and stays empty while the picture is elsewhere (system PiP) or gone (failed).
      left={<span className="strip-picture" aria-hidden="true" />}
      lines={
        <>
          {event && !failed ? <MatchLines event={event} /> : <Title text={first} />}
          {event && !failed ? null : second ? <Info text={second} /> : null}
          {where ? <Where text={where} /> : null}
        </>
      }
      keys={keys}
    />
  )
}

// --- another screen plays ----------------------------------------------------------------------

function AwayStrip({ onAir }: { onAir: OnAir }) {
  const item = onAir.item
  const live = item.kind === 'live'
  const tv = onAir.device.kind === 'tv'
  const paused = onAir.status === 'paused'
  const programme = useProgramme(item)
  const event = useShownOn(live ? item : null)
  useSecondTick(!live && onAir.status === 'playing')
  const duration = (onAir.device.state && onAir.device.state.duration) || 0
  const second = live ? programme : duration > 0 ? `${playhead(positionNow(onAir.device))} / ${playhead(duration)}` : ''

  let keys: ReactNode = null
  if (tv && live) {
    keys = (
      <span className="strip-zap">
        <button type="button" className="strip-zap-key" aria-label="Önceki kanal" onClick={() => controlOnAir(onAir, 'prev')}>
          <PrevGlyph size={22} />
        </button>
        <button type="button" className="strip-zap-key" aria-label="Sonraki kanal" onClick={() => controlOnAir(onAir, 'next')}>
          <NextGlyph size={22} />
        </button>
      </span>
    )
  } else if (tv) {
    keys = (
      <span className="strip-keys">
        <StripKey label={paused ? 'Sürdür' : 'Duraklat'} onPress={() => controlOnAir(onAir, paused ? 'resume' : 'pause')}>
          {paused ? <PlayGlyph size={24} /> : <PauseGlyph size={24} />}
        </StripKey>
      </span>
    )
  }
  const left = live ? (
    <ChannelMark name={item.name} logo={item.logo} />
  ) : (
    <Poster src={item.logo} title={item.name} seed={item.seriesId ?? item.id} size="row" />
  )
  return (
    <Frame
      kind={tv ? (live ? 'tv' : 'tv-film') : 'elsewhere'}
      label="Kumandayı aç"
      onOpen={() => nav.go('remote')}
      left={left}
      lines={
        <>
          {event ? <MatchLines event={event} /> : <Title text={item.name} />}
          {event ? null : second ? <Info text={second} /> : null}
          <Where text={words.stripThere(onAir.device, onAir.status)} short={words.stripThereShort(onAir.device, onAir.status)} />
        </>
      }
      keys={keys}
    />
  )
}

/** The strip itself; the shell draws it on every page with tabs (nothing when nothing is on air). */
export function OnAirStrip() {
  const snap = usePlayer()
  const onAir = useOnAir()
  const kind = stripKindOf(snap, onAir)
  if (kind === 'here') return <HereStrip snap={snap} />
  if (kind === 'away' && onAir) return <AwayStrip onAir={onAir} />
  return null
}
