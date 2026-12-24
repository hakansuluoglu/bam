// Runs one row of the Bugün acceptance table (today-acceptance.json) and judges it: through the
// recogniser for guide rows, through Today for day rows (two fetches, a pick, the rights table), and
// through the hole finder. A verdict is right, wrong-event (an event the table says is not there, or a
// wrong time or certain channel), miss (an expected event not found) or other (found, with a lesser
// difference), and `got` says in one line what the code produced. Every name in the table is invented.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Catalog } from '../../src/catalog/store.ts'
import { type GuideEvent, recognize } from '../../src/today/events.ts'
import { findHoles } from '../../src/today/holes.ts'
import { Today } from '../../src/today/today.ts'
import type { Programme } from '../../src/today/xmltv.ts'

/** [guide channel id, "MM-DD HH:MM" Istanbul start in 2026, minutes, title, description] */
export type Row = [string, string, number, string, string]

export interface ExpectedEvent {
  kind?: string
  kindAlt?: string
  home?: string
  away?: string
  title?: string
  loose?: boolean
  live?: boolean
  /** "MM-DD HH:MM"; without it, the start of `rows[row]`. */
  start?: string
  stop?: string
  round?: string
  channels?: string[]
  /** "channel@MM-DD HH:MM" */
  replays?: string[]
  row?: number
}

export interface DayExpected {
  events?: Array<{ start: string; label: string; channels?: string[]; chosen?: string | null }>
  absent?: string[]
  holes?: string[]
}

export interface Case {
  n: number
  id: string
  type: 'recognize' | 'day' | 'holes' | 'rights-smoke'
  /** 'real-shape': the guide's own grammars write rows of this shape; 'invented': they do not. */
  tag: 'real-shape' | 'invented'
  rows?: Row[]
  /** Key of a channel-name set in the table's `channelSets`. */
  names?: string
  history?: Array<[string, number]>
  /** The history is what the recogniser saw in the rows of this other case. */
  historyFrom?: number
  scenario?: {
    catalog: Array<[number, string, string]>
    names: Record<string, string> | null
    rights: unknown[] | null
    choose: { pick: string; channelId: string } | null
    fetches: Array<{ now: string; rows: Row[] }>
  }
  expected: { events?: ExpectedEvent[]; holes?: string[] } & DayExpected
  note?: string
  /** A known limit: what the code does today, asserted as it is. */
  now?: { outcome: string; got: string }
}

export interface Table {
  channelSets: Record<string, Array<[string, string[]]>>
  rightsVariants: Array<[string, string | null]>
  cases: Case[]
}

export interface Verdict {
  outcome: 'right' | 'wrong-event' | 'miss' | 'other'
  details: string[]
  got: string
}

const toMs = (s: string): number => Date.parse(`2026-${s.replace(' ', 'T')}:00+03:00`)
const shifted = (ms: number): string => new Date(ms + 3 * 3600_000).toISOString()
const hhmm = (ms: number): string => shifted(ms).slice(11, 16)
const mdhm = (ms: number): string => shifted(ms).slice(5, 16).replace('T', ' ')
const fold = (s: string): string =>
  (s ?? '').toLocaleLowerCase('tr').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ı/g, 'i').replace(/[^a-z0-9]+/g, ' ').trim()
const tokens = (s: string): string[] => fold(s).split(' ').filter(Boolean)

/** Names that are the same, or one wholly inside the other ("Güney FK" and "Güney"): a cosmetic difference. */
function cmp(a: string, b: string): 'same' | 'cosmetic' | 'wrong' {
  const x = fold(a)
  const y = fold(b)
  if (x === y) return 'same'
  if (x && y && (` ${x} `.includes(` ${y} `) || ` ${y} `.includes(` ${x} `))) return 'cosmetic'
  return 'wrong'
}

function identity(e: ExpectedEvent, a: GuideEvent): 'same' | 'cosmetic' | 'wrong' {
  if (e.loose) return 'same'
  if (e.home) {
    if (!a.sides) return 'wrong'
    const h = cmp(e.home, a.sides.home)
    const w = cmp(e.away ?? '', a.sides.away)
    if (h === 'wrong' || w === 'wrong') return 'wrong'
    return h === 'same' && w === 'same' ? 'same' : 'cosmetic'
  }
  const name = a.title ?? (a.sides ? `${a.sides.home} ${a.sides.away}` : '')
  return cmp(e.title ?? '', name) === 'wrong' ? 'wrong' : 'same'
}

const programmesOf = (rows: Row[]): Programme[] =>
  rows.map(([channel, start, minutes, title, desc]) => ({ channel, start: toMs(start), stop: toMs(start) + minutes * 60_000, title, desc }))

function originRow(rows: Row[], a: GuideEvent): number {
  let k = rows.findIndex((r) => toMs(r[1]) === a.start && a.channels.includes(r[0]))
  if (k < 0) k = rows.findIndex((r) => toMs(r[1]) === a.start)
  return k
}

export function describeEvents(events: GuideEvent[], rejected: object): string {
  if (events.length === 0) return `none ${JSON.stringify(rejected)}`
  return events
    .map((a) => {
      const what = a.sides ? `${a.sides.home} - ${a.sides.away}` : a.title
      const replays = a.replays.length ? ` replays ${a.replays.map((x) => `${x.channel}@${mdhm(x.start)}`).join('+')}` : ''
      return `${a.kind} ${what} ${mdhm(a.start)}-${hhmm(a.stop)} ${a.liveMark}${a.round ? ` (${a.round})` : ''} on ${a.channels.join('+')}${replays}`
    })
    .join('; ')
}

function judgeRecognize(c: Case, events: GuideEvent[]): Omit<Verdict, 'got'> {
  const rows = c.rows ?? []
  const used = new Set<number>()
  const wrong: string[] = []
  const miss: string[] = []
  const other: string[] = []
  for (const e of c.expected.events ?? []) {
    const r = e.row ?? 0
    const start = e.start ? toMs(e.start) : toMs(rows[r][1])
    let k = events.findIndex((a, i) => !used.has(i) && originRow(rows, a) === r && identity(e, a) !== 'wrong')
    if (k < 0) k = events.findIndex((a, i) => !used.has(i) && a.start === start && identity(e, a) !== 'wrong')
    if (k < 0) k = events.findIndex((a, i) => !used.has(i) && identity(e, a) !== 'wrong' && (e.kind === a.kind || e.kindAlt === a.kind))
    const want = `${e.kind} ${e.home ? `${e.home} - ${e.away}` : e.title} (row ${r})`
    if (k < 0) {
      miss.push(`missed ${want}`)
      continue
    }
    used.add(k)
    const a = events[k]
    if (identity(e, a) === 'cosmetic') other.push(`sides "${a.sides?.home} - ${a.sides?.away}" for ${want}`)
    if (a.start !== start) wrong.push(`start ${mdhm(a.start)}, not ${mdhm(start)}, for ${want}`)
    if (e.stop && a.stop !== toMs(e.stop)) wrong.push(`stop ${hhmm(a.stop)}, not ${e.stop.slice(6)}, for ${want}`)
    if (e.kind !== a.kind && e.kindAlt !== a.kind) other.push(`kind ${a.kind}, not ${e.kind}, for ${want}`)
    if (e.live === true && a.liveMark !== 'live') other.push(`not live (${a.liveMark}) for ${want}`)
    if (e.live === false && a.liveMark === 'live') other.push(`live, though unmarked, for ${want}`)
    if (e.round) {
      const have = new Set(tokens(a.round ?? ''))
      if (!tokens(e.round).every((t) => have.has(t))) other.push(`round "${a.round ?? '-'}", not ${e.round}, for ${want}`)
    }
    if (e.channels) {
      const extra = a.channels.filter((ch) => !e.channels!.includes(ch))
      const lack = e.channels.filter((ch) => !a.channels.includes(ch))
      if (extra.length) wrong.push(`channel ${extra.join('+')} shown for ${want}`)
      if (lack.length) other.push(`channel ${lack.join('+')} missing for ${want}`)
    }
    if (e.replays) {
      const have = a.replays.map((x) => `${x.channel}@${mdhm(x.start)}`).sort().join(',')
      const wanted = [...e.replays].sort().join(',')
      if (have !== wanted) other.push(`replays [${have}], not [${wanted}], for ${want}`)
    }
  }
  events.forEach((a, i) => {
    if (!used.has(i)) wrong.push(`extra ${describeEvents([a], {})}`)
  })
  const outcome = wrong.length ? 'wrong-event' : miss.length ? 'miss' : other.length ? 'other' : 'right'
  return { outcome, details: [...wrong, ...miss, ...other] }
}

function channelNames(table: Table, key: string | undefined): Map<string, string[]> | undefined {
  return key ? new Map(table.channelSets[key]) : undefined
}

function runRecognize(table: Table, c: Case): Verdict {
  const options: { channelNames?: Map<string, string[]>; history?: Map<string, number> } = { channelNames: channelNames(table, c.names) }
  if (c.historyFrom !== undefined) {
    const h = table.cases.find((x) => x.n === c.historyFrom)!
    options.history = recognize(programmesOf(h.rows ?? []), { channelNames: channelNames(table, h.names) }).seen as unknown as Map<string, number>
  } else if (c.history) {
    options.history = new Map(c.history)
  }
  const out = recognize(programmesOf(c.rows ?? []), options)
  return { ...judgeRecognize(c, out.events), got: describeEvents(out.events, out.rejected) }
}

const xt = (ms: number): string => `${shifted(ms).slice(0, 16).replace(/[-T:]/g, '')}00 +0300`
const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
function xmlOf(names: Record<string, string> | null, rows: Row[]): string {
  const channels = names ? Object.entries(names).map(([id, n]) => `<channel id="${id}"><display-name>${esc(n)}</display-name></channel>`).join('') : ''
  const programmes = rows
    .map(([channel, start, minutes, title, desc]) => {
      const s = toMs(start)
      return `<programme start="${xt(s)}" stop="${xt(s + minutes * 60_000)}" channel="${channel}"><title>${esc(title)}</title><desc>${esc(desc)}</desc></programme>`
    })
    .join('\n')
  return `<tv>${channels}${programmes}</tv>`
}

function catalogOf(list: Array<[number, string, string]>): Catalog {
  const c = new Catalog()
  c.load({
    syncedAt: 1,
    live: list.map(([id, name, epgId]) => ({ id, name, group: 'SPOR', groupId: '1', logo: '', epgId })),
    movies: [], series: [], groups: [{ id: '1', kind: 'live', name: 'SPOR' }],
  })
  return c
}

async function runDay(c: Case, dir: string): Promise<Verdict> {
  const sc = c.scenario!
  let rows = sc.fetches[0].rows
  let now = toMs(sc.fetches[0].now)
  const today = new Today({
    file: join(dir, `day-${c.n}.json`),
    catalog: catalogOf(sc.catalog),
    fetchGuide: async () => xmlOf(sc.names, rows),
    now: () => now,
    log: () => {},
    ...(sc.rights ? { rights: sc.rights as never } : {}),
  })
  const first = await today.view()
  if (sc.choose) {
    const want = sc.choose.pick
    const pick = want === 'first' ? first.events[0] : first.events.find((e) => hhmm(e.start) === want.slice(6))
    if (pick) today.choose(pick.id, sc.choose.channelId)
  }
  let view = first
  if (sc.fetches.length > 1) {
    rows = sc.fetches[1].rows
    now = toMs(sc.fetches[1].now)
    await today.view()
    await today.whenIdle()
    view = await today.view()
  }
  today.flush()
  const exp = c.expected
  const wrong: string[] = []
  const miss: string[] = []
  const other: string[] = []
  type Shown = (typeof view.events)[number]
  const labelOf = (e: Shown) => (e.sides ? `${e.sides.home} - ${e.sides.away}` : e.title)
  const same = (want: string, e: Shown) => {
    const [h, a] = want.split(' - ')
    return !!e.sides && cmp(h, e.sides.home) !== 'wrong' && cmp(a, e.sides.away) !== 'wrong'
  }
  const used = new Set<Shown>()
  for (const x of exp.events ?? []) {
    const e = view.events.find((y) => !used.has(y) && hhmm(y.start) === x.start && same(x.label, y))
    if (!e) {
      const moved = view.events.find((y) => !used.has(y) && same(x.label, y))
      if (moved) {
        wrong.push(`time ${hhmm(moved.start)}, not ${x.start}, for ${x.label}`)
        used.add(moved)
      } else {
        miss.push(`missed ${x.start} ${x.label}`)
      }
      continue
    }
    used.add(e)
    if (x.channels) {
      const have = e.channels.map((ch) => `${ch.name}:${ch.certainty}`)
      for (const ch of have.filter((h) => !x.channels!.includes(h))) (ch.endsWith(':guide') ? wrong : other).push(`channel ${ch} shown for ${x.start} ${x.label}`)
      for (const ch of x.channels.filter((w) => !have.includes(w))) other.push(`channel ${ch} missing for ${x.start} ${x.label}`)
    }
    if ('chosen' in x && (e.chosen?.channelId ?? null) !== x.chosen) other.push(`chosen ${e.chosen?.channelId ?? null}, not ${x.chosen}, for ${x.start} ${x.label}`)
  }
  for (const y of view.events) if (!used.has(y) && (exp.events ?? []).some((x) => same(x.label, y))) wrong.push(`extra ${hhmm(y.start)} ${labelOf(y)}`)
  for (const s of exp.absent ?? []) if (view.events.some((y) => hhmm(y.start) === s)) wrong.push(`an event still at ${s}`)
  if (exp.holes) {
    const have = view.guide.holes.map((h) => `${h.name} ${h.from}-${h.to}`).sort().join(', ')
    const want = [...exp.holes].sort().join(', ')
    if (have !== want) other.push(`holes [${have}], not [${want}]`)
  }
  const outcome = wrong.length ? 'wrong-event' : miss.length ? 'miss' : other.length ? 'other' : 'right'
  const shown = view.events.map((e) => `${hhmm(e.start)} ${labelOf(e)} [${e.channels.map((ch) => `${ch.name}:${ch.certainty}`).join(',')}]${e.chosen ? ` chosen ${e.chosen.channelId}` : ''}`)
  const got = `${shown.join('; ') || 'no events'}; holes [${view.guide.holes.map((h) => `${h.name} ${h.from}-${h.to}`).join(', ')}]`
  return { outcome, details: [...wrong, ...miss, ...other], got }
}

function runHoles(c: Case): Verdict {
  const programmes = programmesOf(c.rows ?? [])
  const found = findHoles(programmes, recognize(programmes, {}).eventChannels)
  const have = [...new Set(found.map((h) => h.channel))].sort()
  const want = [...(c.expected.holes ?? [])].sort()
  const details = [...have.filter((ch) => !want.includes(ch)).map((ch) => `hole shown on ${ch}`), ...want.filter((ch) => !have.includes(ch)).map((ch) => `hole missing on ${ch}`)]
  return { outcome: details.length ? 'other' : 'right', details, got: `holes on ${have.join(', ') || 'no channel'}` }
}

/** A rights file of any broken shape costs only the likely channels: Today never throws on it. */
async function runRights(table: Table, dir: string): Promise<Verdict> {
  const bad: string[] = []
  for (const [i, [name, text]] of table.rightsVariants.entries()) {
    const file = join(dir, `rights-${i}.json`)
    if (text === null) mkdirSync(file)
    else writeFileSync(file, text === 'DEEP' ? '['.repeat(100_000) + ']'.repeat(100_000) : text)
    try {
      const today = new Today({ file: join(dir, `rights-today-${i}.json`), catalog: catalogOf([[1, 'KUZEY SPOR HD', 'ka']]), fetchGuide: async () => null, now: () => toMs('12-24 12:00'), rightsFile: file, log: () => {} })
      await today.view()
      today.flush()
    } catch (e) {
      bad.push(`${name}: ${e instanceof Error ? `${e.constructor.name} ${e.message.slice(0, 60)}` : String(e)}`)
    }
  }
  return { outcome: bad.length ? 'other' : 'right', details: bad, got: `${table.rightsVariants.length} rights files, ${bad.length} threw` }
}

/** Runs every case of the table, each in its own folder for Today's file. */
export async function runTable(table: Table, only?: (c: Case) => boolean): Promise<Map<number, Verdict>> {
  const dir = mkdtempSync(join(tmpdir(), 'bam-acceptance-'))
  const out = new Map<number, Verdict>()
  try {
    for (const c of table.cases) {
      if (only && !only(c)) continue
      const verdict =
        c.type === 'recognize' ? runRecognize(table, c) : c.type === 'day' ? await runDay(c, dir) : c.type === 'holes' ? runHoles(c) : await runRights(table, dir)
      out.set(c.n, verdict)
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
  return out
}
