// Sentences of the plate and the player that ../core/words.ts does not have, and the name of what
// took the connection. Shared types and env only, so the shell's start-up (core/boot.ts) can use it too.
import { env } from '../../shared/env'
import type { Device, DeviceKind, PlayItem, StreamRef } from '../../shared/types'

/** The plate's mark and name while the picture is on this device: a tap shows the picture again. */
export const showPicture = 'Görüntüyü aç'

/**
 * The plate's rule line for a film or an episode on another screen that this device cannot open
 * (MKV and the like): "Bu film telefonda açılmıyor; televizyonda izleniyor." `there` is where it
 * plays ("televizyonda", "Salon TV ekranında").
 */
export function notHere(kind: PlayItem['kind'], selfKind: DeviceKind, there: string): string {
  const what = kind === 'episode' ? 'Bu bölüm' : 'Bu film'
  // An iPad is a desktop to the server but says "iPad" in every sentence.
  const here = selfKind === 'phone' ? 'telefonda' : env.ipad ? "iPad'de" : 'bilgisayarda'
  return `${what} ${here} açılmıyor; ${there} izleniyor.`
}

/** Words the server uses for what it cannot name yet (an episode's first start, a film it does not know). */
const VAGUE = ['Bölüm', 'Film']

/** The screen that plays `by` as it reported it, other than this one; null before its report. */
function reporterOf(by: StreamRef, devices: Device[], selfId: string | null): PlayItem | null {
  for (const device of devices) {
    const item = device.state && device.state.item
    if (device.id === selfId || !device.online || !item) continue
    if (item.kind === by.kind && String(item.id) === String(by.id)) return item
  }
  return null
}

/** Whether the server's name for what took the connection says nothing ("Bölüm"). */
export function vagueName(by: StreamRef): boolean {
  return !by.name || VAGUE.indexOf(by.name) >= 0
}

/**
 * What took the connection, as people know it. The server names an episode only "Bölüm" until it
 * has played, so the screen that started it says better: its own report has the series and "S01 B03".
 */
export function takerName(by: StreamRef, devices: Device[], selfId: string | null): string {
  if (!vagueName(by)) return by.name
  const item = reporterOf(by, devices, selfId)
  if (!item) return by.name
  return item.kind === 'episode' && item.label ? `${item.name} ${item.label}` : item.name
}

/** Whether another screen has already reported what took the connection (its name is then known). */
export function takerReported(by: StreamRef, devices: Device[], selfId: string | null): boolean {
  return !!reporterOf(by, devices, selfId)
}
