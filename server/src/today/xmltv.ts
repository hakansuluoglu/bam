// A forgiving reader for XMLTV programme guides (the provider's xmltv.php). No XML library: the
// file is a flat list of <channel> and <programme> elements, and only a few of their parts matter.
// Anything it cannot read is skipped, never thrown on. Every search moves forward through the
// text and remembers what it found ahead, so a 50 MB guide, or a broken one full of unclosed
// tags, costs time in proportion to its size.

export interface Programme {
  /** The guide's own channel id (catalogue entries carry it as `epgId`). */
  channel: string
  /** Milliseconds. */
  start: number
  stop: number
  title: string
  desc: string
}

export interface Guide {
  /** Guide channel id -> the names the guide gives it (<display-name>). */
  channels: Map<string, string[]>
  programmes: Programme[]
}

const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }

function decodeEntities(text: string): string {
  if (!text.includes('&')) return text
  return text.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,6});/gi, (whole, name: string) => {
    if (name[0] === '#') {
      const code = name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10)
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ''
    }
    return Object.hasOwn(NAMED, name.toLowerCase()) ? NAMED[name.toLowerCase()] : whole
  })
}

/** Text content: CDATA sections kept as written, entities decoded elsewhere, stray tags dropped, spaces calmed. */
export function decodeText(raw: string): string {
  let out = ''
  let pos = 0
  for (;;) {
    const open = raw.indexOf('<![CDATA[', pos)
    if (open === -1) break
    const close = raw.indexOf(']]>', open + 9)
    out += decodeEntities(raw.slice(pos, open).replace(/<[^<>]*>/g, ''))
    if (close === -1) {
      out += raw.slice(open + 9)
      pos = raw.length
      break
    }
    out += raw.slice(open + 9, close)
    pos = close + 3
  }
  out += decodeEntities(raw.slice(pos).replace(/<[^<>]*>/g, ''))
  return out.replace(/\s+/g, ' ').trim()
}

const isSpace = (ch: string): boolean => ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r'
const isNameChar = (ch: string): boolean => /[\w:.-]/.test(ch)

/**
 * Attributes of one start tag, in whatever order they come. Read by walking the tag once from one
 * "=" to the next (a regular expression here would retry a long broken tag from every position).
 */
function attributes(tag: string): Record<string, string> {
  const out: Record<string, string> = Object.create(null)
  let from = 0
  while (from < tag.length) {
    const eq = tag.indexOf('=', from)
    if (eq === -1) break
    let end = eq
    while (end > from && isSpace(tag[end - 1])) end--
    let begin = end
    while (begin > from && isNameChar(tag[begin - 1])) begin--
    const name = tag.slice(begin, end).replace(/^[^A-Za-z_]+/, '')
    let at = eq + 1
    while (at < tag.length && isSpace(tag[at])) at++
    const quote = tag[at]
    if (quote !== '"' && quote !== "'") {
      from = eq + 1
      continue
    }
    const close = tag.indexOf(quote, at + 1)
    if (close === -1) break
    if (name) out[name.toLowerCase()] = decodeEntities(tag.slice(at + 1, close))
    from = close + 1
  }
  return out
}

/**
 * "20261224014500 +0300" -> ms. Without an offset the time is taken as UTC, as XMLTV says; the
 * caller prefers the provider's `start_timestamp` over that guess.
 */
export function xmltvTime(text: string | undefined): { ms: number; zoned: boolean } | null {
  const m = /^\s*(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?\s*(?:([+-])(\d{2}):?(\d{2}))?/.exec(text ?? '')
  if (!m) return null
  const [y, mo, d, h, mi, s] = [m[1], m[2], m[3], m[4], m[5], m[6] ?? '0'].map(Number)
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 24 || mi > 59 || s > 60) return null
  let ms = Date.UTC(y, mo - 1, d, h, mi, s)
  if (m[7]) ms -= (m[7] === '-' ? -1 : 1) * (Number(m[8]) * 60 + Number(m[9])) * 60_000
  return Number.isFinite(ms) ? { ms, zoned: !!m[7] } : null
}

function epochSeconds(text: string | undefined): number | null {
  if (!text || !/^\s*\d{9,11}\s*$/.test(text)) return null
  return Number(text) * 1000
}

function timeOf(attrs: Record<string, string>, which: 'start' | 'stop'): number | null {
  const written = xmltvTime(attrs[which])
  if (written?.zoned) return written.ms
  return epochSeconds(attrs[`${which}_timestamp`]) ?? written?.ms ?? null
}

/** The text of the first <name ...>...</name> inside `body`, or ''. */
function child(body: string, name: string): string {
  let at = 0
  for (;;) {
    const open = body.indexOf(`<${name}`, at)
    if (open === -1) return ''
    const after = body.charAt(open + name.length + 1)
    // "<titles" is not "<title".
    if (after !== '>' && after !== ' ' && after !== '\t' && after !== '\n' && after !== '\r' && after !== '/') {
      at = open + 1
      continue
    }
    const gt = body.indexOf('>', open)
    if (gt === -1) return ''
    if (body.charAt(gt - 1) === '/') return ''
    const close = body.indexOf(`</${name}`, gt)
    return decodeText(body.slice(gt + 1, close === -1 ? body.length : close))
  }
}

function allChildren(body: string, name: string): string[] {
  const out: string[] = []
  let at = 0
  for (;;) {
    const open = body.indexOf(`<${name}`, at)
    if (open === -1) return out
    const gt = body.indexOf('>', open)
    if (gt === -1) return out
    const close = body.indexOf(`</${name}`, gt)
    if (close === -1) return out
    const text = decodeText(body.slice(gt + 1, close))
    if (text) out.push(text)
    at = close + name.length + 2
  }
}

/**
 * Finds the next occurrence of `needle` at or after `from`, remembering the answer: asked again
 * from a position before what it found, it answers without searching again.
 */
function finder(text: string, needle: string): (from: number) => number {
  let found = -2
  let askedFrom = -1
  return (from: number) => {
    if (found === -1 && from >= askedFrom) return -1
    if (found >= from && from >= askedFrom) return found
    askedFrom = from
    found = text.indexOf(needle, from)
    return found
  }
}

/** A start tag longer than this is broken (a real one is under 200 characters): it is skipped. */
export const MAX_TAG = 4096
/** A title longer than this is broken: the programme is skipped. */
export const MAX_TITLE = 300
/** A description longer than this is broken (the longest real one measured is about 1,100): it is left out. */
export const MAX_DESC = 4000

const DAY_MS = 86_400_000
const HOUR_MS = 3_600_000

export function parseXmltv(text: string): Guide {
  const channels = new Map<string, string[]>()
  const programmes: Programme[] = []
  if (typeof text !== 'string' || !text) return { channels, programmes }
  const nextProgramme = finder(text, '<programme')
  const nextChannel = finder(text, '<channel')
  const nextGt = finder(text, '>')
  const nextProgrammeEnd = finder(text, '</programme')
  const nextChannelEnd = finder(text, '</channel')
  const nextComment = finder(text, '<!--')
  const nextCommentEnd = finder(text, '-->')
  let pos = 0
  for (;;) {
    const p = nextProgramme(pos)
    const c = nextChannel(pos)
    if (p === -1 && c === -1) break
    // A comment before the next element is skipped whole, whatever it holds.
    const k = nextComment(pos)
    if (k !== -1 && (p === -1 || k < p) && (c === -1 || k < c)) {
      const end = nextCommentEnd(k + 4)
      pos = end === -1 ? text.length : end + 3
      continue
    }
    const isProgramme = p !== -1 && (c === -1 || p < c)
    const open = isProgramme ? p : c
    const nameLength = isProgramme ? 10 : 8
    const after = text.charAt(open + nameLength)
    // "<programmes" or "<channels": not one of ours.
    if (after !== ' ' && after !== '\t' && after !== '\n' && after !== '\r' && after !== '>') {
      pos = open + 1
      continue
    }
    const gt = nextGt(open)
    if (gt === -1) break
    // Another element starts before this tag ends: the tag is broken.
    const sooner = Math.min(...[nextProgramme(open + 1), nextChannel(open + 1)].filter((x) => x !== -1), Infinity)
    if (sooner < gt) {
      pos = sooner
      continue
    }
    const tag = text.slice(open + nameLength, gt)
    if (tag.endsWith('/')) {
      pos = gt + 1
      continue
    }
    const end = isProgramme ? nextProgrammeEnd(gt) : nextChannelEnd(gt)
    // No closing tag: either the element runs into the next one (skipped) or nothing later closes either.
    if (end === -1) {
      pos = sooner === Infinity ? text.length : sooner
      continue
    }
    if (sooner < end) {
      pos = sooner
      continue
    }
    const body = text.slice(gt + 1, end)
    pos = end + 1
    if (tag.length > MAX_TAG) continue
    const attrs = attributes(tag)
    if (isProgramme) {
      const channel = (attrs.channel ?? '').trim()
      const start = timeOf(attrs, 'start')
      if (!channel || start === null) continue
      let stop = timeOf(attrs, 'stop')
      // Some panels write the stop of the last programme of the day with the wrong date ("00:00" of the
      // same day): it belongs to the next midnight. Only a stop that then falls at most 12 hours after
      // the start is moved; a zero-length programme or a stop a little before its start is not a day
      // long, and is filled in below like a missing stop.
      if (stop !== null && stop <= start && stop + DAY_MS > start && stop + DAY_MS - start <= 12 * HOUR_MS) stop += DAY_MS
      const title = child(body, 'title')
      if (!title || title.length > MAX_TITLE) continue
      const desc = child(body, 'desc')
      programmes.push({ channel, start, stop: stop !== null && stop > start ? stop : Number.NaN, title, desc: desc.length > MAX_DESC ? '' : desc })
    } else {
      const id = (attrs.id ?? '').trim()
      if (!id) continue
      const names = channels.get(id) ?? []
      for (const name of allChildren(body, 'display-name')) if (!names.includes(name)) names.push(name)
      channels.set(id, names)
    }
  }
  fillStops(programmes)
  return { channels, programmes }
}

/** A programme without a usable stop ends where the next one on its channel starts, else after an hour. */
function fillStops(programmes: Programme[]): void {
  if (!programmes.some((p) => Number.isNaN(p.stop))) return
  const byChannel = new Map<string, Programme[]>()
  for (const p of programmes) {
    const list = byChannel.get(p.channel)
    if (list) list.push(p)
    else byChannel.set(p.channel, [p])
  }
  for (const list of byChannel.values()) {
    list.sort((a, b) => a.start - b.start)
    let later = 0
    list.forEach((p, i) => {
      if (later <= i) later = i + 1
      while (later < list.length && list[later].start <= p.start) later++
      if (!Number.isNaN(p.stop)) return
      const next = list[later]
      p.stop = next && next.start - p.start <= 6 * 3600_000 ? next.start : p.start + 3600_000
    })
  }
}
