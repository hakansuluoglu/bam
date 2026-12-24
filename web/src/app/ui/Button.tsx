// Buttons of the phone and desktop app (DESIGN.md 6.11) and the lamp (5.2).
import { useEffect, useState, type ReactNode } from 'react'
import type { Device } from '../../shared/types'
import {
  handoverStore, itemKey, openOnTv, session, targetKey, targetVariant, useOffline, usePlayer, useStore, useTvItem, useTvSend, useTvStatus, words, type TvTarget,
} from '../core'
import './ui.css'

export interface ButtonProps {
  /** solid: murekkep fill on the plate. outline: murekkep border on the plate. line: fildisi border on kadran or bant ("TV'de aç"). */
  kind: 'solid' | 'outline' | 'line'
  children: ReactNode
  onClick?: () => void
  disabled?: boolean
  /** Shown as the label while an answer is awaited; the button keeps its box and ignores taps. */
  busy?: boolean
  label?: string
  className?: string
}

/** A 44 px high button whose label is the action ("Telefona al", "Kanalları yükle"). */
export function Button({ kind, children, onClick, disabled, busy, label, className }: ButtonProps) {
  return (
    <button
      type="button"
      className={`ui-btn ui-btn--${kind}${className ? ` ${className}` : ''}`}
      onClick={busy || disabled ? undefined : onClick}
      disabled={disabled}
      aria-busy={busy ? true : undefined}
      aria-label={label}
    >
      {children}
    </button>
  )
}

/** The lamp: on air now. 12 px in rows; `socket` is the plate's 20 px murekkep socket with a 10 px disc. */
export function Lamp({ socket = false }: { socket?: boolean }) {
  return socket ? <span className="ui-socket" aria-hidden="true" /> : <span className="ui-lamp" aria-hidden="true" />
}

/** Lamp + "TV'de açık": stands where the TV button would be, on the row that is on the television. */
export function OnTv() {
  return (
    <span className="ui-ontv">
      <Lamp />
      {words.tvOpenNow}
    </span>
  )
}

/**
 * Lamp + "Telefonda açık" ("Bilgisayarda açık", "iPad'de açık"): stands where the TV button would be,
 * on the row of what this device plays (SPEC 5, DESIGN.md 6.14).
 */
export function OnHere() {
  return (
    <span className="ui-onhere">
      <Lamp />
      {words.stripHere(session.kind)}
    </span>
  )
}

/**
 * Lamp + where another phone or computer of the house has it ("Telefon ekranında açık"), as the strip
 * says it: on an event's band that screen plays (SPEC 4.3, "On air in this house").
 */
export function OnThere({ device }: { device: Pick<Device, 'name' | 'kind'> }) {
  return (
    <span className="ui-onhere ui-onthere">
      <Lamp />
      {words.stripThere(device, 'playing')}
    </span>
  )
}

/** The inert "Açılıyor" of a TV button while the television opens it (SPEC 4.3, "Sending to the television"). */
export function Opening() {
  return (
    <button type="button" className="ui-btn ui-btn--line ui-tvbtn ui-tvbtn--opening" aria-busy="true">
      {words.opening}
    </button>
  )
}

/** This device's player states in which a row reads "Telefonda açık". */
const PLAYING_HERE = ['starting', 'playing', 'buffering']

/** Re-renders at `until` (ms), so a phase that ends with time is drawn as ended. */
function useUntil(until: number): void {
  const [, tick] = useState(0)
  useEffect(() => {
    const wait = until - Date.now()
    if (!(wait > 0)) return
    const timer = setTimeout(() => tick((n) => n + 1), wait + 20)
    return () => clearTimeout(timer)
  }, [until])
}

/**
 * "TV'de aç" for anything (a channel, a film, an episode, a play item). While the television is
 * being asked it reads "Açılıyor" and ignores taps; once the television reports it, the button
 * gives way to lamp + "TV'de açık". The answer is said by `openOnTv` (a toast).
 *
 * `exact`: a button for one version of a channel; it is "TV'de açık" only when the television has
 * that very version on. Without it a channel counts as on the television in any version.
 *
 * `here`: a row of a list. While this device plays the target, the button gives way to lamp +
 * "Telefonda açık" (the player's "TV'ye gönder" sends it on); while it is being handed to the
 * television, "Açılıyor".
 *
 * While the server is out of reach nobody knows what the television shows: no lamp (it means "on
 * air now" only), and a plain "TV'de aç" that does nothing until the server answers again.
 *
 * `onPress` runs in the tap, just before the command goes (Kanal seç stores the choice with it).
 */
export function TvButton({ target, exact = false, here = false, className, onPress }: { target: TvTarget; exact?: boolean; here?: boolean; className?: string; onPress?: () => void }) {
  const key = targetKey(target)
  const variant = targetVariant(target)
  const tvItem = useTvItem()
  const tvStatus = useTvStatus()
  const sent = useTvSend()
  const handover = useStore(handoverStore)
  const offline = useOffline()
  const snap = usePlayer()
  const mine = sent.key === key && (!exact || sent.variantId === variant)
  useUntil(mine && sent.phase === 'sent' ? sent.until : 0)
  const playing =
    here && !!snap.item && itemKey(snap.item) === key && (!exact || snap.item.variantId === variant) && PLAYING_HERE.indexOf(snap.state) >= 0 && !snap.paused
  // This device knows what it plays, also without the server.
  if (offline && playing) return <OnHere />
  if (offline) {
    return (
      <button type="button" className={`ui-btn ui-btn--line ui-tvbtn${className ? ` ${className}` : ''}`} disabled>
        {words.tvOpen}
      </button>
    )
  }
  // While this device hands its stream over to this target, it still reads "Açılıyor" (SPEC 3.1):
  // the television has it only once its picture shows and this device stops.
  const handing = mine && handover.to === key
  const tvHas = !!tvItem && itemKey(tvItem) === key && (!exact || tvItem.variantId === variant)
  // The television has it only once it shows a picture; while it opens it, it is still "Açılıyor".
  if (!handing && tvHas && tvStatus !== 'loading') return <OnTv />
  const opening = (tvHas && tvStatus === 'loading') || (mine && (handing || sent.phase === 'sending' || (sent.phase === 'sent' && Date.now() < sent.until)))
  if (playing && !opening) return <OnHere />
  return (
    <button
      type="button"
      className={`ui-btn ui-btn--line ui-tvbtn${opening ? ' ui-tvbtn--opening' : ''}${className ? ` ${className}` : ''}`}
      aria-busy={opening ? true : undefined}
      onClick={
        opening
          ? undefined
          : () => {
              if (onPress) onPress()
              void openOnTv(target)
            }
      }
    >
      {opening ? words.opening : words.tvOpen}
    </button>
  )
}
