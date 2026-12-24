// Istanbul time, as plain arithmetic on milliseconds. Turkey keeps +03:00 all year (no daylight
// saving since 2016), so no time zone database is needed, and nothing here depends on the clock or
// time zone of the machine the server runs on.

export const ISTANBUL_OFFSET_MS = 3 * 3600_000
export const HOUR = 3600_000
export const MINUTE = 60_000
export const DAY = 24 * HOUR

/** The Bugün day starts at 06:00 Istanbul time and runs until 06:00 the next morning. */
export const DAY_STARTS_AT_HOUR = 6

/** Hour of the day in Istanbul, 0-23. */
export function localHour(ms: number): number {
  return new Date(ms + ISTANBUL_OFFSET_MS).getUTCHours()
}

/** Minutes since midnight in Istanbul. */
export function localMinutes(ms: number): number {
  const d = new Date(ms + ISTANBUL_OFFSET_MS)
  return d.getUTCHours() * 60 + d.getUTCMinutes()
}

/** Calendar date in Istanbul: "2026-12-24". */
export function localDate(ms: number): string {
  return new Date(ms + ISTANBUL_OFFSET_MS).toISOString().slice(0, 10)
}

/** "19:30" in Istanbul. */
export function localClock(ms: number): string {
  return new Date(ms + ISTANBUL_OFFSET_MS).toISOString().slice(11, 16)
}

/** Midnight in Istanbul of the calendar day that holds `ms`. */
export function localMidnight(ms: number): number {
  return Math.floor((ms + ISTANBUL_OFFSET_MS) / DAY) * DAY - ISTANBUL_OFFSET_MS
}

/** Start of the Bugün day that holds `ms`: the last 06:00 in Istanbul at or before it. */
export function bugunStart(ms: number): number {
  const six = localMidnight(ms) + DAY_STARTS_AT_HOUR * HOUR
  return ms >= six ? six : six - DAY
}

/** An Istanbul wall-clock time as ms ("2026-12-24", 21, 30): for tests and the made-up guide. */
export function istanbul(date: string, hour = 0, minute = 0): number {
  const [y, m, d] = date.split('-').map(Number)
  return Date.UTC(y, m - 1, d, hour, minute) - ISTANBUL_OFFSET_MS
}
