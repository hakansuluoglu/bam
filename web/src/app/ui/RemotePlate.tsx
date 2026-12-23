// The Kumanda plate (DESIGN.md 6.14 and 8): on a bant band, the one thing on air in the house,
// where it is on, what it really is, the one-connection rule and the two actions. With nothing on
// air the band carries a sentence instead, and so it does while the server is out of reach or a
// command waits for the television to wake.
import { useEffect, useState } from 'react'
import { bitrate, measuredRate, playhead, resolution, runningTime } from '../../shared/format'
import type { OnAir } from '../../shared/session'
import type { ChannelDetail, Variant } from '../../shared/types'
import {
  openOnTv, player, positionNow, retryConnection, reloadStatus, sendHereToTv, session, takeHere, useChannelDetail, useOffline,
  useOnAir, useTvSend, words,
} from '../core'
import { Button, Lamp } from './Button'
import { ChannelMark } from './ChannelMark'
import { useFitStep } from './fit'
import { VersionFacts } from './Rows'
import { Sheet } from './Sheet'
import './ui.css'

/** The band with one sentence on it (and at most one action). */
export function BandSentence({ text, action }: { text: string; action?: { label: string; onClick: () => void } }) {
  return (
    <div className="ui-remote">
      <div className="ui-band ui-band--text">
        <p className="ui-band-text">{text}</p>
        {action ? (
          <Button kind="line" className="ui-band-action" onClick={action.onClick}>
            {action.label}
          </Button>
        ) : null}
      </div>
    </div>
  )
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

function Plate({ onAir }: { onAir: OnAir }) {
  const item = onAir.item
  const live = item.kind === 'live'
  const selfKind = session.kind
  const detail = useChannelDetail(live ? item.id : null, `${onAir.status}:${item.variantId ?? ''}`)
  const variant = live ? playingVariant(detail, item.variantId) : null
  const [choosing, setChoosing] = useState(false)
  const sent = useTvSend()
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
    const position = onAir.here ? player.getProgress().position : positionNow(onAir.device)
    const duration = onAir.device.state ? onAir.device.state.duration || 0 : 0
    if (position > 0 || duration > 0) info.push(duration > 0 ? `${playhead(position)} / ${playhead(duration)}` : playhead(position))
    else if (duration > 0) info.push(runningTime(duration))
  }

  const pick = (chosen: Variant) => {
    setChoosing(false)
    if (!detail || (variant && chosen.id === variant.id)) return
    // Picking a version is a deliberate start and becomes the household's choice, as on the television.
    if (onAir.here) player.playChannel(detail, { variantId: chosen.id, remember: true, groupId: player.getSnapshot().groupId ?? undefined })
    else void openOnTv({ channel: detail, variantId: chosen.id, remember: true }, { device: onAir.device.id })
  }
  const label = variant ? variant.label : item.label
  const sending = onAir.here && sent.phase === 'sending' && sent.key === `${item.kind}:${item.id}`

  return (
    <div className="ui-remote">
      <div className="ui-band" />
      <section className="ui-plate" aria-label="Şu an açık">
        <p className="ui-where">
          <Lamp socket />
          {words.whereOnAir(onAir.device, onAir.here, selfKind, onAir.status)}
        </p>
        <div className="ui-what">
          <ChannelMark name={item.name} logo={item.logo} />
          <div className="ui-what-text">
            <PlateName name={item.name} />
            <p className="ui-info">
              {info.filter(Boolean).map((part, i) => (
                <span key={i}>{part}</span>
              ))}
            </p>
          </div>
        </div>
        <p className="ui-rule">{words.rule(onAir.device, onAir.here, selfKind)}</p>
        <div className="ui-acts">
          {onAir.here ? (
            <Button kind="solid" busy={sending} onClick={() => void sendHereToTv()}>
              {sending ? words.opening : words.sendToTv}
            </Button>
          ) : (
            <Button kind="solid" onClick={() => takeHere(onAir)}>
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
        <Sheet open={choosing} onClose={() => setChoosing(false)} title={detail.name}>
          {detail.variants.map((v) => {
            const current = !!variant && v.id === variant.id
            return (
              <button type="button" key={v.id} className="ui-pick" aria-current={current ? true : undefined} onClick={() => pick(v)}>
                <span className="ui-pick-text">
                  <span className="ui-pick-label">{v.label}</span>
                  <VersionFacts variant={v} />
                </span>
                {current ? (
                  <span className="ui-pick-on">
                    <Lamp />
                    açık
                  </span>
                ) : null}
              </button>
            )
          })}
        </Sheet>
      ) : null}
    </div>
  )
}

/** The top of the Kumanda tab: the plate when something is on air, else the band's sentence. */
export function RemotePlate() {
  const onAir = useOnAir()
  const offline = useOffline()
  const sent = useTvSend()
  if (offline) {
    return (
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
  }
  if (onAir) return <Plate onAir={onAir} />
  if (sent.phase === 'waiting' && Date.now() < sent.until) return <BandSentence text={words.tvWaiting(sent.what)} />
  return <BandSentence text={words.nothingOnAir} />
}
