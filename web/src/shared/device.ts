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
 * One id per kind: a browser that has been the television (the shell's test switch) must not turn
 * this browser's "desktop" device into a television on the server.
 */
const idKey = (kind: DeviceKind) => `bam.device.${kind}`

export function savedDeviceId(kind: DeviceKind): string | null {
  const id = readStored(idKey(kind))
  return id && /^[A-Za-z0-9_-]{4,64}$/.test(id) ? id : null
}

export function saveDeviceId(kind: DeviceKind, id: string): void {
  writeStored(idKey(kind), id)
}

/** The phone and desktop page: a handheld is a phone, everything else a desktop (an iPad too, see ownDeviceName). */
export function touchPageKind(): DeviceKind {
  return env.handheld ? 'phone' : 'desktop'
}

/**
 * The name a screen gives itself instead of the server's default, or undefined. An iPad is a desktop
 * to the server but calls itself "iPad", so no screen names it "Bilgisayar". It is sent only while the
 * record has no name of its own (see createSession), so a name the household gives it stays.
 */
export function ownDeviceName(kind: DeviceKind): string | undefined {
  return kind === 'desktop' && env.ipad ? IPAD_NAME : undefined
}

/** The name an iPad gives itself: a desktop record still called so is an iPad (originOfCommand). */
export const IPAD_NAME = 'iPad'

/** The server's name for a desktop nobody named. */
export const DEFAULT_DESKTOP_NAME = 'Bilgisayar'

const SHELL_KEY = 'bam.shell'

/**
 * The page was opened by the television app's shell: `shell=` in the address (the webOS shell always
 * adds it; the behaviour scripts open the page with `shell=test`). Kept for the tab's life, so a
 * reload or an address without it still counts.
 */
function openedByShell(): boolean {
  const given = env.query('shell')
  try {
    if (given !== null) sessionStorage.setItem(SHELL_KEY, given || '1')
    return given !== null || sessionStorage.getItem(SHELL_KEY) !== null
  } catch {
    return given !== null
  }
}

/**
 * The television page is the television only on the set itself (webOS) or when the television app's
 * shell opened it. Anywhere else it is a computer: /tv typed into a laptop's browser must not catch
 * what the household sends to the television, and a wide desktop window sent here by the phone and
 * desktop page (`/tv?as=desktop`) is a computer too.
 */
export function tvPageKind(): DeviceKind {
  if (env.query('as') === 'desktop') return 'desktop'
  return env.webos || openedByShell() ? 'tv' : 'desktop'
}
