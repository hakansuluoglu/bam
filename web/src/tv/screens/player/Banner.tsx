// The player banner (DESIGN.md 6.7) and its film counterpart. Type on the scrim, never a plate:
// provenance line, mark, name and version, facts with the buffer meter, and now / next when the
// guide has them. Films keep the same lines with the playhead and a progress line in place of the
// facts, and the keys that move them.
import { useEffect, useState } from 'react'
import { copy } from '../../../shared/copy'
import { bitrate, measuredRate, bufferText, clockAt, codecName, playhead, resolution } from '../../../shared/format'
import { describeEngine, type PlaybackDiagnostics } from '../../../shared/playback-diagnostics'
import type { PlayerSnapshot } from '../../../shared/player'
import type { ChannelDetail, Programme } from '../../../shared/types'
import { usePlayerProgress } from '../../app'
import { ChannelMark, HintRow } from '../../ui'
import { playerCopy } from './copy'

const METER_BARS = 8
/** The banner container's top on the stage; everything inside is placed from it. */
const TOP = 740

function provenance(snapshot: PlayerSnapshot, diag: PlaybackDiagnostics): string {
  if (snapshot.state === 'starting') return copy.opening
  if (snapshot.state === 'buffering' && diag.reconnecting) return copy.dropped
  if (snapshot.paused) return playerCopy.paused
  if (snapshot.openedInMs !== null) return copy.opened(snapshot.origin, snapshot.openedInMs)
  return ''
}

function Meter({ seconds }: { seconds: number }) {
  const lit = Math.max(0, Math.min(METER_BARS, Math.floor(seconds)))
  const bars = []
  for (let i = 0; i < METER_BARS; i++) bars.push(<i key={i} className={i < lit ? 'player-bar' : 'player-bar player-bar--off'} />)
  return <span className="player-meter">{bars}</span>
}

/** Resolution, codec, bitrate, the meter and its words. Redrawn once a second, on its own. */
function LiveFacts({ snapshot, channel }: { snapshot: PlayerSnapshot; channel: ChannelDetail | null }) {
  const progress = usePlayerProgress()
  const item = snapshot.item
  const variant = channel && item ? channel.variants.filter((v) => v.id === item.variantId)[0] : undefined
  const measured = variant ? variant.measured : null
  const stats = channel ? channel.playing : null
  const height = snapshot.video ? snapshot.video.height : measured ? measured.height : 0
  const facts: string[] = []
  if (height) facts.push(resolution({ height, fps: measured ? measured.fps : 0, interlaced: measured ? measured.interlaced : false }))
  const codec = (stats && stats.codec) || (measured && measured.codec) || ''
  if (codec) facts.push(codecName(codec))
  const mbps = stats && stats.mbps > 0 ? stats.mbps : measuredRate(measured)
  if (mbps > 0) facts.push(bitrate(mbps))
  const waiting = snapshot.state !== 'playing'
  return (
    <div className="player-facts" style={{ top: 942 - TOP }}>
      {facts.map((fact) => <span className="player-fact" key={fact}>{fact}</span>)}
      <Meter seconds={waiting ? 0 : progress.bufferSeconds} />
      {waiting ? copy.bufferRefilling : bufferText(progress.bufferSeconds)}
    </div>
  )
}

function NowNext({ programmes }: { programmes: Programme[] }) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30000)
    return () => clearInterval(timer)
  }, [])
  let at = -1
  for (let i = 0; i < programmes.length; i++) {
    if (programmes[i].start <= now && programmes[i].end > now) {
      at = i
      break
    }
  }
  if (at < 0) return null
  const current = programmes[at]
  const next = programmes[at + 1]
  return (
    <div className="player-now" style={{ top: 988 - TOP }}>
      <span className="player-time">{clockAt(current.start)}</span>
      {current.title}
      {next ? <em className="player-next"><span className="player-time">{clockAt(next.start)}</span>{next.title}</em> : null}
    </div>
  )
}

/** The yellow key's line, in the last row: which player plays, why, and how often it reconnected. */
function Details({ diag }: { diag: PlaybackDiagnostics }) {
  return <div className="player-details" data-details>{playerCopy.details(describeEngine(diag), diag.reloads)}</div>
}

interface BannerProps {
  snapshot: PlayerSnapshot
  diag: PlaybackDiagnostics
  channel: ChannelDetail | null
  programmes: Programme[]
  shown: boolean
  /** The yellow key's line: which engine plays and how often it reconnected. */
  details: boolean
}

export function Banner({ snapshot, diag, channel, programmes, shown, details }: BannerProps) {
  const item = snapshot.item
  if (!item) return null
  const live = item.kind === 'live'
  const name = live && channel ? channel.name : item.name
  return (
    <div className={shown ? 'player-banner player-banner--on' : 'player-banner'} data-banner={shown ? '1' : '0'} style={{ top: TOP }}>
      <div className="player-scrim" />
      <div className="player-how" data-how>{provenance(snapshot, diag)}</div>
      {live ? (
        <>
          <div className="player-mark"><ChannelMark name={name} logo={channel ? channel.logo : item.logo} size={96} tone="bant" /></div>
          <div className="player-name" data-name>
            <b>{name}</b>
            {item.label ? <i>{item.label}</i> : null}
          </div>
          <LiveFacts snapshot={snapshot} channel={channel} />
          {details ? <Details diag={diag} /> : <NowNext programmes={programmes} />}
        </>
      ) : (
        <>
          <div className="player-name player-name--film" data-name>
            <b>{name}</b>
            {item.label ? <i>{item.label}</i> : null}
          </div>
          <FilmFacts paused={snapshot.paused} hints={!details} />
          {details ? <Details diag={diag} /> : null}
        </>
      )}
    </div>
  )
}

/** Playhead, progress line and running time, and the keys that move them. */
function FilmFacts({ paused, hints }: { paused: boolean; hints: boolean }) {
  const progress = usePlayerProgress()
  const share = progress.duration > 0 ? Math.max(0, Math.min(1, progress.position / progress.duration)) : 0
  return (
    <>
      <div className="player-facts player-facts--film" style={{ top: 942 - TOP }}>
        <span className="player-fact" data-position={Math.round(progress.position)}>{playhead(progress.position)}</span>
        <span className="player-track"><span className="player-elapsed" style={{ transform: `scaleX(${share})` }} /></span>
        <span className="player-fact">{progress.duration > 0 ? playhead(progress.duration) : ''}</span>
      </div>
      {hints ? <HintRow
        hints={[
          { cap: 'Sol', text: playerCopy.rewind },
          { cap: 'Sağ', text: playerCopy.forward },
          { cap: 'Tamam', text: paused ? playerCopy.resume : playerCopy.pause },
        ]}
        left={96}
        top={988 - TOP}
      /> : null}
    </>
  )
}
