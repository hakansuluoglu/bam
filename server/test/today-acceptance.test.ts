// The Bugün acceptance table (today-acceptance.json): the probe rows of three repair rounds on the
// recogniser, frozen, plus the expectations earlier tests asserted that a later repair changed. A row
// the code reads right must stay right. A row it reads wrong is a known limit of reading the guide
// alone (no list of fixtures): its outcome and output today are asserted as they are, so that a change
// of behaviour, for better or worse, shows up here and is looked at. Every name in the table is invented;
// competition names and marker words are the real ones.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { type Case, type Table, type Verdict, runTable } from './helpers/acceptance.ts'

const table: Table & { counts: Record<string, number> } = JSON.parse(readFileSync(new URL('./today-acceptance.json', import.meta.url), 'utf8'))
let verdicts: Map<number, Verdict> | null = null
const verdictsOf = async (): Promise<Map<number, Verdict>> => (verdicts ??= await runTable(table))
const show = (c: Case, v: Verdict): string => `#${c.n} ${c.id}\n    ${v.outcome}${v.details.length ? `: ${v.details.join(' | ')}` : ''}\n    got: ${v.got}`

async function differing(pick: (c: Case) => boolean, ok: (c: Case, v: Verdict) => boolean): Promise<{ checked: number; wrong: string[] }> {
  const all = await verdictsOf()
  const cases = table.cases.filter(pick)
  return { checked: cases.length, wrong: cases.filter((c) => !ok(c, all.get(c.n)!)).map((c) => show(c, all.get(c.n)!)) }
}

test('the table holds each of its rows once, and its counts', () => {
  const numbers = table.cases.map((c) => c.n)
  assert.deepEqual(numbers, numbers.map((_, i) => i))
  const counts: Record<string, number> = {}
  for (const c of table.cases) {
    const key = `${c.tag} ${c.now ? 'limit' : 'right'}`
    counts[key] = (counts[key] ?? 0) + 1
  }
  assert.deepEqual(counts, table.counts)
})

test('rows of the shapes the real guide writes read as the table expects', async () => {
  const { checked, wrong } = await differing((c) => c.tag === 'real-shape' && !c.now, (_, v) => v.outcome === 'right')
  assert.ok(checked > 0)
  assert.deepEqual(wrong, [], `${wrong.length} of ${checked}:\n${wrong.join('\n')}`)
})

test('invented rows the code reads right stay right', async () => {
  const { checked, wrong } = await differing((c) => c.tag === 'invented' && !c.now, (_, v) => v.outcome === 'right')
  assert.ok(checked > 0)
  assert.deepEqual(wrong, [], `${wrong.length} of ${checked}:\n${wrong.join('\n')}`)
})

test('known limits keep the outcome and output they have today', async () => {
  const { checked, wrong } = await differing(
    (c) => !!c.now,
    (c, v) => v.outcome === c.now!.outcome && v.got === c.now!.got,
  )
  assert.ok(checked > 0)
  const was = (line: string) => {
    const c = table.cases.find((x) => line.startsWith(`#${x.n} `))!
    return `${line}\n    asserted: ${c.now!.outcome}: ${c.now!.got}`
  }
  assert.deepEqual(wrong, [], `${wrong.length} of ${checked} changed (if for the better, move the row to right):\n${wrong.map(was).join('\n')}`)
})
