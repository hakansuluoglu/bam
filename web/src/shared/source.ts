// The playlist source and the provider account as screens say them. The server describes the
// source in `GET /api/status` as "http://host (account na…)": the host and the start of the
// account name, never the link (DESIGN.md never-do 15). Screens show those two parts in Turkish
// and nothing more. Dates are written by hand for the same reason as in format.ts.
import type { Account } from './types'

export interface SourceParts {
  /** "yayin.ornek.invalid" or "yayin.ornek.invalid:8080". */
  host: string
  /** The start of the account name as the server cut it ("de…"); "" for a plain playlist file. */
  account: string
}

/** Splits the server's description of the source. null when there is none. */
export function sourceParts(source: string | null | undefined): SourceParts | null {
  if (!source) return null
  const m = /^(.*?)\s*\((?:account|hesap)\s+([^)]*)\)\s*$/.exec(source)
  const address = (m ? m[1] : source).trim()
  const host = address.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').replace(/\/(?:…)?$/, '')
  return { host, account: m ? m[2].trim() : '' }
}

/** "yayin.ornek.invalid, hesap de…"; a plain playlist file: its host alone. */
export function sourceText(source: string | null | undefined): string {
  const parts = sourceParts(source)
  if (!parts) return ''
  return parts.account ? `${parts.host}, hesap ${parts.account}` : parts.host
}

/** The months in Turkish, January first. */
export const MONTHS = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık']
const two = (n: number) => (n < 10 ? `0${n}` : String(n))
const DAY = 24 * 3600 * 1000

/** "31 Aralık 2027" */
export function dayDate(ms: number): string {
  const d = new Date(ms)
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`
}

/** Whole days from `now` until `ms`, never below 0. */
export function daysUntil(ms: number, now: number = Date.now()): number {
  return Math.max(0, Math.floor((ms - now) / DAY))
}

/** A moment in the past, said shortly: "bugün 14:02", "dün 09:10", "21 Aralık 14:02", "3 Mart 2025". */
export function whenText(ms: number, now: number = Date.now()): string {
  const d = new Date(ms)
  const today = new Date(now)
  const time = `${two(d.getHours())}:${two(d.getMinutes())}`
  const startOfToday = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime()
  if (ms >= startOfToday) return `bugün ${time}`
  if (ms >= startOfToday - DAY) return `dün ${time}`
  if (d.getFullYear() === today.getFullYear()) return `${d.getDate()} ${MONTHS[d.getMonth()]} ${time}`
  return dayDate(ms)
}

/** The account's state as the panel reports it ("Active"), in Turkish. Unknown words stay as written. */
export function accountStatusText(account: Pick<Account, 'status'>): string {
  const status = (account.status || '').toLowerCase()
  if (status === 'active') return 'Etkin'
  if (status === 'expired') return 'Süresi dolmuş'
  if (status === 'banned' || status === 'disabled') return 'Kapatılmış'
  return account.status
}
