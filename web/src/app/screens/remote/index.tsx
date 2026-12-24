// The Kumanda layer (SPEC 6.4): the on-air strip opened up while another screen has the stream, at
// /kumanda, over the page it was opened from. "Küçült" over the plate on its band (where it is on,
// what it really is, the match it shows, "Telefona al" and "Sürüm: RAW"), now and next, up to three
// other live matches ("Diğer maçlar", each with "TV'de aç" or "Kanal seç"), and the keys under the thumb:
// [Önceki | Sonraki] Durdur [Yenile] for a channel, [10 sn geri | 10 sn ileri] Durdur
// [Duraklat | Yenile] for a film. Every key is a command to the screen that plays. While this device
// plays, the layer is the player itself; with nothing on air its band says so and the keys rest.
import { useEffect, useState } from 'react'
import { bitrate, measuredRate, playhead, resolution, runningTime } from '../../../shared/format'
import { playableHere } from '../../../shared/playable'
import type { OnAir } from '../../../shared/session'
import type { ChannelDetail, ControlAction, TodayEvent, Variant } from '../../../shared/types'
import {
  controlOnAir, eventChannel, eventRowName, eventRowSub, itemKey, nav, noteEventStart, openOnTv, openPick, otherLiveEvents, placeOf, player, positionNow,
  reloadStatus, retryConnection, scoreOf, session, takeHere, useChannelDetail, useOffline, useOnAir, useShownOn, useToday, useTvSend, video, words,
  type AppScreenProps,
} from '../../core'
import {
  BackTenGlyph, BandSentence, Button, ChannelMark, ForwardTenGlyph, Key, KeyPair, Keys, Lamp, ListHead, Minimize, NextGlyph, NowNext, PauseGlyph, PlayGlyph,
  PrevGlyph, ReloadGlyph, StopGlyph, TvButton, VersionSheet, notHere, useFitStep,
} from '../../ui'
import { Poster } from '../films/library'
import './remote.css'

/** A screen's reported status while something is on there. */
const ON_THERE = ['loading', 'playing', 'buffering', 'paused']
/** How long "Telefona al" waits for the first picture here before it leaves the other screen alone. */
const TAKE_WAIT_MS = 30000
/** Ends the wait of the last "Telefona al" (a new tap replaces it). */
let endTakeWait: (() => void) | null = null
/** The last ten-second move sent, for the next one to start from. */
let lastSeek: { key: string; target: number; at: number } | null = null

/**
 * Where a film on another screen is now, for a ten-second move. The screen reports its place every
 * few seconds; a move sent after its last report has already taken it elsewhere, so a second tap
 * starts from where the first one sent it, not from the stale report.
 */
function seekBase(onAir: OnAir): number {
  const state = onAir.device.state
  const key = `${onAir.device.id}:${itemKey(onAir.item)}`
  if (lastSeek && lastSeek.key === key && (!state || lastSeek.at > state.at)) {
    return lastSeek.target + (onAir.status === 'playing' ? (Date.now() - lastSeek.at) / 1000 : 0)
  }
  return positionNow(onAir.device)
}

/**
 * "Telefona al": plays here what another screen has on, then stops that screen. The same channel on
 * two screens shares the one connection, so without the stop the television would go on playing.
 * The start comes first and stays inside the tap (an iPhone starts video only within a touch). The
 * stop waits for the first picture here: when the start fails, is taken, is stopped, turns to
 * something else or shows nothing for 30 s, the other screen keeps playing. A start waiting for a
 * confirming tap (idle with the item) keeps the wait.
 */
function takeFromThere(onAir: OnAir): void {
  takeHere(onAir)
  if (endTakeWait) endTakeWait()
  const there = onAir.device
  const key = itemKey(onAir.item)
  if (there.id === session.deviceId()) return
  let unsubscribe = () => {}
  let timer: ReturnType<typeof setTimeout> | null = null
  const end = () => {
    if (timer) clearTimeout(timer)
    unsubscribe()
    if (endTakeWait === end) endTakeWait = null
  }
  const check = () => {
    const now = player.getSnapshot()
    if (!now.item || itemKey(now.item) !== key || now.state === 'failed' || now.state === 'taken') return end()
    if (now.state !== 'playing' || now.paused) return
    end()
    // Only while that screen still has this on: one that moved on or lost it meanwhile stays as it is.
    const still = session.state.get().devices.filter((device) => device.id === there.id)[0]
    const state = still && still.state
    if (!state || ON_THERE.indexOf(state.status) < 0 || itemKey(state.item) !== key) return
    // Marked as a take: the television says where its item went, which a plain "Durdur" does not.
    session.control('stop', { device: there.id, take: true }).catch(() => {})
  }
  endTakeWait = end
  timer = setTimeout(end, TAKE_WAIT_MS)
  unsubscribe = player.subscribe(check)
  check()
}

/** Re-renders every second while `on`: a film's position on another screen moves on between its reports. */
function useSecondTick(on: boolean): void {
  const [, tick] = useState(0)
  useEffect(() => {
    if (!on) return
    const timer = setInterval(() => tick((n) => n + 1), 1000)
    return () => clearInterval(timer)
  }, [on])
}

/** The version that is really playing: the relay names the entry it holds, which may be a fallback of the one asked for. */
function playingVariant(detail: ChannelDetail | null, asked: number | undefined): Variant | null {
  if (!detail) return null
  const held = detail.playing ? Number(detail.playing.key) : NaN
  const id = detail.variants.some((v) => v.id === held) ? held : asked
  return detail.variants.filter((v) => v.id === id)[0] ?? null
}

function PlateName({ name }: { name: string }) {
  const [ref, step] = useFitStep<HTMLParagraphElement>(name, 5)
  return (
    <p ref={ref} className={`ui-plate-name ui-plate-name--${step}`}>
      {name}
    </p>
  )
}

/** The plate on its band: what another screen plays, where, the match it shows, and the two actions. */
function Plate({ onAir, event }: { onAir: OnAir; event: TodayEvent | null }) {
  const item = onAir.item
  const live = item.kind === 'live'
  const selfKind = session.kind
  const score = event ? scoreOf(event) : null
  const detail = useChannelDetail(live ? item.id : null, `${onAir.status}:${item.variantId ?? ''}`)
  const variant = live ? playingVariant(detail, item.variantId) : null
  const [choosing, setChoosing] = useState(false)
  useSecondTick(!live && onAir.status === 'playing')

  const info: string[] = []
  if (live) {
    info.push(variant ? variant.label : item.label || '')
    const measured = variant ? variant.measured : null
    const reported = onAir.device.state && onAir.device.state.info ? onAir.device.state.info : null
    if (measured) info.push(resolution(measured))
    else if (reported && reported.height) info.push(`${reported.height}p`)
    // Only the measured figure: the relay's running rate in the first seconds is the start burst, not the version.
    if (measuredRate(measured) > 0) info.push(bitrate(measuredRate(measured)))
  } else {
    if (item.label) info.push(item.label)
    const position = positionNow(onAir.device)
    const duration = onAir.device.state ? onAir.device.state.duration || 0 : 0
    if (position > 0) info.push(duration > 0 ? `${playhead(position)} / ${playhead(duration)}` : playhead(position))
    else if (duration > 0) info.push(runningTime(duration))
  }

  const pick = (chosen: Variant) => {
    setChoosing(false)
    if (!detail || (variant && chosen.id === variant.id)) return
    // Picking a version is a deliberate start and becomes the household's choice, as on the television.
    void openOnTv({ channel: detail, variantId: chosen.id, remember: true }, { device: onAir.device.id })
  }
  const reload = () => {
    setChoosing(false)
    controlOnAir(onAir, 'reload')
  }
  const label = variant ? variant.label : item.label
  // A film on another screen that this device cannot open (MKV and the like): nothing to take here.
  const stays = !live && !playableHere(item.src, video)
  return (
    <div className="ui-remote">
      <div className="ui-band" />
      <section className="ui-plate" aria-label="Şu an açık">
        <p className="ui-where">
          <Lamp socket />
          {words.whereOnAir(onAir.device, false, selfKind, onAir.status)}
        </p>
        <div className="ui-what">
          {live ? <ChannelMark name={item.name} logo={item.logo} /> : <Poster src={item.logo} title={item.name} seed={item.seriesId ?? item.id} size="row" />}
          <div className="ui-what-text">
            <PlateName name={item.name} />
            <p className="ui-info">
              {info.filter(Boolean).map((part, i) => (
                <span key={i}>{part}</span>
              ))}
            </p>
          </div>
        </div>
        {event ? (
          // "Karadağ Spor 2–1 Liman Gücü" with the minute at the right once a score service gives it.
          <p className="ui-plate-match" data-event={event.id}>
            <span className="ui-plate-match-name">{eventRowName(event)}</span>
            {score ? <span className="ui-plate-match-state">{score.state}</span> : null}
          </p>
        ) : null}
        {stays ? <p className="ui-plate-note">{notHere(item.kind, selfKind, placeOf(onAir.device))}</p> : null}
        <div className="ui-acts">
          {stays ? null : (
            <Button kind="solid" onClick={() => takeFromThere(onAir)}>
              {words.takeHere(selfKind)}
            </Button>
          )}
          {live && label && (!detail || detail.variants.length > 1) ? (
            <Button kind="outline" onClick={() => setChoosing(true)} disabled={!detail}>
              {words.version(label)}
            </Button>
          ) : null}
        </div>
      </section>
      {live && detail ? (
        <VersionSheet open={choosing} onClose={() => setChoosing(false)} detail={detail} current={variant} onReload={reload} onPick={pick} />
      ) : null}
    </div>
  )
}

/** A row's name on the ladder: normal, then condensed, then condensed on two lines rather than cut. */
function OtherName({ text }: { text: string }) {
  const [ref, step] = useFitStep<HTMLSpanElement>(text, 3)
  return (
    <span ref={ref} className={`remote-other-name remote-other-name--${step}`}>
      {text}
    </span>
  )
}

/**
 * "Diğer maçlar" (SPEC 6.4): up to three live events other than the one on the plate, each with
 * "TV'de aç" on a certain or chosen channel, else "Kanal seç". A start for the television folds the
 * layer away; the strip then shows it coming.
 */
function OtherMatches({ not }: { not: string | null }) {
  const today = useToday()
  const events = otherLiveEvents(today.view, not)
  if (!events.length) return null
  return (
    <section className="remote-others" aria-labelledby="remote-others">
      <div className="remote-pad">
        <ListHead id="remote-others">Diğer maçlar</ListHead>
      </div>
      {events.map((event) => {
        const sure = eventChannel(event)
        const score = scoreOf(event)
        const sub = [eventRowSub(event), score ? score.state : ''].filter(Boolean).join(', ')
        return (
          <div className="remote-other" key={event.id} data-event={event.id}>
            <span className="remote-other-main">
              <OtherName text={eventRowName(event)} />
              <span className="remote-other-sub">{sub}</span>
            </span>
            {sure ? (
              <TvButton
                className="remote-other-act"
                target={{ channel: { id: sure.channelId, name: sure.name, variants: [], preferred: 0 } }}
                onPress={() => {
                  noteEventStart(event.id, sure.channelId)
                  nav.back()
                }}
              />
            ) : event.channels.length || !event.notInList.length ? (
              <Button kind="line" className="remote-other-act" onClick={() => openPick(event.id)}>
                Kanal seç
              </Button>
            ) : null}
          </div>
        )
      })}
    </section>
  )
}

/** The keys: every one a command to the screen that plays; at rest while nothing is on air. */
function RemoteKeys({ onAir }: { onAir: OnAir | null }) {
  const live = !!onAir && onAir.item.kind === 'live'
  // A phone or computer steps only through the group its channel was opened from, which its report
  // names (core/boot.ts); with none ('') the pair rests. The television page steps through its own
  // list and names no group.
  const state = onAir ? onAir.device.state : null
  const zap = live && !(state && state.info && state.info.group === '')
  const film = !!onAir && !live
  const paused = film && onAir!.status === 'paused'
  useSecondTick(film && onAir!.status === 'playing')
  const send = (action: ControlAction, value?: number) => () => controlOnAir(onAir, action, value)
  const seekBy = (seconds: number) => () => {
    if (!onAir) return
    const duration = (onAir.device.state && onAir.device.state.duration) || Infinity
    const target = Math.max(0, Math.min(duration, Math.floor(seekBase(onAir) + seconds)))
    lastSeek = { key: `${onAir.device.id}:${itemKey(onAir.item)}`, target, at: Date.now() }
    controlOnAir(onAir, 'seek', target)
  }
  const stop = () => {
    controlOnAir(onAir, 'stop')
    // Nothing is on air any more: the layer folds away with it.
    nav.back()
  }
  return (
    <Keys label="Kumanda tuşları" idle={!onAir}>
      {film ? (
        <KeyPair>
          <Key label="10 sn geri" onPress={seekBy(-10)}>
            <BackTenGlyph />
          </Key>
          <Key label="10 sn ileri" onPress={seekBy(10)}>
            <ForwardTenGlyph />
          </Key>
        </KeyPair>
      ) : (
        <KeyPair>
          <Key label="Önceki" onPress={send('prev')} enabled={zap}>
            <PrevGlyph />
          </Key>
          <Key label="Sonraki" onPress={send('next')} enabled={zap}>
            <NextGlyph />
          </Key>
        </KeyPair>
      )}
      <Key label="Durdur" onPress={stop} enabled={!!onAir}>
        <StopGlyph />
      </Key>
      <KeyPair>
        {film ? (
          <Key label={paused ? 'Sürdür' : 'Duraklat'} onPress={send(paused ? 'resume' : 'pause')}>
            {paused ? <PlayGlyph /> : <PauseGlyph />}
          </Key>
        ) : null}
        <Key label={words.reload} onPress={send('reload')} enabled={!!onAir}>
          <ReloadGlyph />
        </Key>
      </KeyPair>
    </Keys>
  )
}

export function RemoteScreen(_props: AppScreenProps<'remote'>) {
  const onAir = useOnAir()
  const offline = useOffline()
  const sent = useTvSend()
  // While this device plays, the expanded strip is the player.
  const here = !!onAir && onAir.here
  useEffect(() => {
    if (here) nav.replace('player')
  }, [here])
  const there = onAir && !onAir.here ? onAir : null
  const event = useShownOn(there ? there.item : null)

  let top
  if (offline) {
    top = (
      <BandSentence
        text="Sunucuya ulaşılamıyor"
        action={{
          label: words.retry,
          onClick: () => {
            retryConnection()
            void reloadStatus()
          },
        }}
      />
    )
  } else if (there) top = <Plate onAir={there} event={event} />
  else if (sent.phase === 'waiting' && Date.now() < sent.until) top = <BandSentence text={words.tvWaiting(sent.what)} />
  else top = <BandSentence text={words.nothingOnAir} />

  return (
    <div className="remote" data-remote={there ? (there.item.kind === 'live' ? 'live' : 'film') : 'idle'}>
      <div className="remote-top">
        <Minimize />
      </div>
      {top}
      {there && there.item.kind === 'live' && !offline ? <NowNext variantId={there.item.variantId} /> : null}
      {there && there.item.kind === 'live' && !offline ? <OtherMatches not={event ? event.id : null} /> : null}
      <RemoteKeys onAir={offline ? null : there} />
    </div>
  )
}
