// Which kind of screen this is, and the id the server knows it by.
import { env } from './env'
import type { DeviceKind } from './types'

/** localStorage can throw (private mode, a locked-down television profile): fall back to memory. */
const memory: Record<string, string> = {}

export function readStored(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return Object.prototype.hasOwnProperty.call(memory, key) ? memory[key] : null
  }
}

export function writeStored(key: string, value: string): void {
  memory[key] = value
  try {
    localStorage.setItem(key, value)
  } catch {
    // Kept in memory only.
  }
}

/**
 * One id per kind: the television page opened in a desktop browser for testing must not turn this
 * browser's "desktop" device into a television on the server.
 */
const idKey = (kind: DeviceKind) => `bam.device.${kind}`

export function savedDeviceId(kind: DeviceKind): string | null {
  const id = readStored(idKey(kind))
  return id && /^[A-Za-z0-9_-]{4,64}$/.test(id) ? id : null
}

export function saveDeviceId(kind: DeviceKind, id: string): void {
  writeStored(idKey(kind), id)
}

/** The phone and desktop page: a handheld is a phone, everything else a desktop. */
export function touchPageKind(): DeviceKind {
  return env.handheld ? 'phone' : 'desktop'
}

/**
 * The television page is a television, except when the phone and desktop page sent a wide desktop
 * window here to show the television stage (`/tv?as=desktop`).
 */
export function tvPageKind(): DeviceKind {
  return env.query('as') === 'desktop' ? 'desktop' : 'tv'
}
