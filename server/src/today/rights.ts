// Which channels hold the rights to a competition this season, for the one case the guide cannot
// answer: an event whose guide channel is not in the household's list. Then Bugün may say
// "muhtemelen {a} ya da {b}", and only for channels it found in the list; a holder that is not a
// channel in the list is said as such ("kanal listende yok"), never as a likely channel.
//
// Kept by hand in rights.json. Add a channel only when it was seen carrying the competition, with
// where and when.
import { readFileSync } from 'node:fs'
import type { Catalog, Channel } from '../catalog/store.ts'
import { VARIANT_TAGS, tokenize } from '../catalog/text.ts'

export interface RightsRow {
  /** A key of competitions.ts. */
  competition: string
  /** "2026-27" for a league, "2026" for a championship counted by calendar year. */
  season: string
  /** As broadcasters write them. */
  holders: string[]
  /** Where the channels were seen carrying it. */
  source: string
  /** The date of the broadcast it was seen for. */
  seen: string
}

/**
 * The table's file, rights.json next to this one: competition key -> season -> the holders, where
 * they were seen and when. Edit it by hand. Tennis is not in it: by tournament, unknown until a
 * tournament is seen on a channel.
 */
export const RIGHTS_FILE = new URL('./rights.json', import.meta.url)

const reason = (e: unknown): string => (e instanceof Error ? e.message : String(e))

/**
 * The table from a rights file. A file that cannot be read, or is not JSON, gives an empty table and
 * says why through `warn`: a typo in the hand-kept file costs the likely channels, never the start.
 */
export function loadRights(file: string | URL = RIGHTS_FILE, warn: (message: string) => void = () => {}): RightsRow[] {
  let text: string
  try {
    text = readFileSync(file, 'utf8')
  } catch (e) {
    warn(`rights.json could not be read (${reason(e)}): no channel is named as likely`)
    return []
  }
  return readRights(text, warn)
}

/** The table as shipped (see `loadRights`). */
export const RIGHTS: RightsRow[] = loadRights()

// A declaration, not a const: the shipped table above is read while this module loads.
function isObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

/**
 * Rows from the file's text. A row that is not whole (no list of holder names, no source or date) is
 * left out, and so is a holder that is not a name; one warning says what was left out. JSON that is
 * not an object of competitions gives an empty table and a warning.
 */
export function readRights(text: string, warn: (message: string) => void = () => {}): RightsRow[] {
  let file: unknown
  try {
    // An editor's byte order mark is not part of the JSON.
    file = JSON.parse(text.replace(/^\uFEFF/, ''))
  } catch (e) {
    warn(`rights.json is not valid JSON (${reason(e)}): no channel is named as likely`)
    return []
  }
  if (!isObject(file)) {
    const what = file === null ? 'null' : Array.isArray(file) ? 'a list' : `a ${typeof file}`
    warn(`rights.json is not an object of competitions (it is ${what}): no channel is named as likely`)
    return []
  }
  const rows: RightsRow[] = []
  const left: string[] = []
  for (const [competition, seasons] of Object.entries(file)) {
    const name = competition.slice(0, 40)
    if (!isObject(seasons)) {
      left.push(`${name}: not an object of seasons, left out`)
      continue
    }
    for (const [season, row] of Object.entries(seasons)) {
      const where = `${name} ${season.slice(0, 20)}`
      if (!isObject(row)) {
        left.push(`${where}: not an object, left out`)
        continue
      }
      const listed: unknown[] = Array.isArray(row.holders) ? row.holders : []
      const holders = listed.filter((h): h is string => typeof h === 'string' && !!h.trim())
      if (holders.length === 0) left.push(`${where}: holders is not a list of names, left out`)
      else if (typeof row.source !== 'string' || typeof row.seen !== 'string') left.push(`${where}: source or seen is not text, left out`)
      else {
        if (holders.length < listed.length) left.push(`${where}: a holder that is not a name left out`)
        rows.push({ competition, season, holders, source: row.source, seen: row.seen })
      }
    }
  }
  if (left.length > 0) warn(`rights.json: ${left.slice(0, 5).join('; ')}${left.length > 5 ? `; and ${left.length - 5} more` : ''}`)
  return rows
}

export interface Holders {
  /** Holders found as channels in the household's list. */
  channels: Channel[]
  /** Holders that are not a channel in the list, as the table writes them. */
  missing: string[]
}

/** A channel name's words without quality tags ("KUZEY TV MAX HD" and "Kuzey TV Max" agree). */
export const nameTokens = (name: string): string => tokenize(name).filter((t) => !VARIANT_TAGS.has(t)).join(' ')

/**
 * The household's channels for one holder name, by the catalogue's own resolver, kept only when the
 * channel's name is the holder's name word for word ("S Sport" is not "S Sport Plus").
 */
export function holderChannel(catalog: Catalog, name: string): Channel | null {
  const wanted = nameTokens(name)
  if (!wanted) return null
  const found = catalog.findChannel(name, { limit: 5, play: false })
  for (const match of [found.best, ...found.alternatives]) {
    if (match && nameTokens(match.channel.name) === wanted) return match.channel
  }
  return null
}

/**
 * A holder that is a family of numbered channels ("Zirve Spor Plus" for "Zirve Spor Plus 1" to "8", which
 * share the matches of a night between them): when no channel has exactly the holder's name, the
 * channels named by it and one number, in the number's order. A holder with a channel of its own
 * name is that channel alone ("Zirve Spor" is not "Zirve Spor 2").
 */
export function holderFamily(catalog: Catalog, name: string): Channel[] {
  const wanted = nameTokens(name)
  if (!wanted) return []
  const found: Array<{ channel: Channel; number: number }> = []
  for (const channel of catalog.channels) {
    const tokens = nameTokens(channel.name)
    if (!tokens.startsWith(`${wanted} `)) continue
    const rest = tokens.slice(wanted.length + 1)
    if (/^\d{1,2}$/.test(rest)) found.push({ channel, number: Number(rest) })
  }
  return found.sort((a, b) => a.number - b.number).map((f) => f.channel)
}

/** Rights holders of a competition and season, split into channels in the list and names that are not. Null when the table does not know. */
export function rightsHolders(catalog: Catalog, competition: string | null, season: string, table: RightsRow[] = RIGHTS): Holders | null {
  if (!competition) return null
  const row = table.find((r) => r.competition === competition && r.season === season)
  if (!row) return null
  const channels: Channel[] = []
  const missing: string[] = []
  for (const name of row.holders) {
    const channel = holderChannel(catalog, name)
    const all = channel ? [channel] : holderFamily(catalog, name)
    for (const one of all) if (!channels.includes(one)) channels.push(one)
    if (!all.length) missing.push(name)
  }
  return { channels, missing }
}
