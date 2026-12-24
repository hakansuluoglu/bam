// The rights table is a file kept by hand: a typo in it costs the likely channels, never the server's
// start. Channels and teams are invented.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Catalog } from '../src/catalog/store.ts'
import { RIGHTS, RIGHTS_FILE, loadRights, readRights } from '../src/today/rights.ts'
import { istanbul } from '../src/today/time.ts'
import { Today } from '../src/today/today.ts'

test('a rights file that is not JSON gives an empty table and a warning instead of an error', () => {
  const warnings: string[] = []
  assert.deepEqual(readRights('{ "super-lig": { "2026-27": { "holders": ["Kuzey TV"], } } }', (m) => warnings.push(m)), [])
  assert.equal(warnings.length, 1)
  assert.match(warnings[0], /rights\.json/)
  // Without a place to say it, still no error.
  assert.deepEqual(readRights('{'), [])
})

test('a rights file that is JSON of the wrong shape says so once; whole rows still count', () => {
  const row = '{ "holders": ["Kuzey TV"], "source": "invented", "seen": "2026-12-01" }'
  const whole = { competition: 'super-lig', season: '2026-27', holders: ['Kuzey TV'], source: 'invented', seen: '2026-12-01' }
  const cases: Array<[string, string, unknown[]]> = [
    // Not a table at all.
    ['null', 'null', []],
    ['a list', '[{ "competition": "super-lig" }]', []],
    ['a string', '"super-lig"', []],
    ['a number', '42', []],
    ['deep nesting', '['.repeat(100000) + ']'.repeat(100000), []],
    // A row that is not whole is left out, and the rest still count.
    ['holders a string', `{ "super-lig": { "2026-27": { "holders": "Kuzey TV", "source": "invented", "seen": "2026-12-01" } }, "la-liga": { "2026-27": ${row} } }`, [{ ...whole, competition: 'la-liga' }]],
    ['seasons a list', `{ "super-lig": [ ${row} ] }`, []],
    ['a season not an object', '{ "super-lig": { "2026-27": "Kuzey TV" } }', []],
    ['seen a number', '{ "super-lig": { "2026-27": { "holders": ["Kuzey TV"], "source": "invented", "seen": 20261201 } } }', []],
    ['source missing', '{ "super-lig": { "2026-27": { "holders": ["Kuzey TV"], "seen": "2026-12-01" } } }', []],
    // A holder that is not a name is left out of a row that has others.
    ['a holder a number', '{ "super-lig": { "2026-27": { "holders": [7, "Kuzey TV"], "source": "invented", "seen": "2026-12-01" } } }', [whole]],
  ]
  for (const [name, text, rows] of cases) {
    const warnings: string[] = []
    assert.deepEqual(readRights(text, (m) => warnings.push(m)), rows, name)
    assert.equal(warnings.length, 1, name)
    assert.match(warnings[0], /rights\.json/, name)
  }
  // An editor's byte order mark before valid JSON is no error.
  const warnings: string[] = []
  assert.deepEqual(readRights(`\uFEFF{ "super-lig": { "2026-27": ${row} } }`, (m) => warnings.push(m)), [whole])
  assert.deepEqual(warnings, [])
})

test('a rights file that cannot be read gives an empty table and a warning; the shipped one loads with none', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bam-rights-'))
  try {
    const bad = join(dir, 'rights.json')
    writeFileSync(bad, '{ "super-lig": { "2026-27": { "holders": ["Kuzey TV"] }')
    for (const file of [bad, join(dir, 'missing.json'), dir]) {
      const warnings: string[] = []
      assert.deepEqual(loadRights(file, (m) => warnings.push(m)), [], file)
      assert.equal(warnings.length, 1, file)
    }
    const warnings: string[] = []
    assert.deepEqual(loadRights(RIGHTS_FILE, (m) => warnings.push(m)), RIGHTS)
    assert.deepEqual(warnings, [])
    assert.ok(RIGHTS.length > 0)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Bugün starts with a broken rights file: it says so in the log, and names no likely channel', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bam-rights-'))
  try {
    const bad = join(dir, 'rights.json')
    const wrong = join(dir, 'rights-shape.json')
    writeFileSync(bad, '{ "super-lig": [ }')
    writeFileSync(wrong, '{ "super-lig": { "2026-27": { "holders": "Kuzey TV", "source": "invented", "seen": "2026-12-01" } } }')
    const catalog = new Catalog()
    catalog.load({ syncedAt: 1, live: [{ id: 1, name: 'KUZEY TV HD', group: 'SPOR', groupId: '1', logo: '', epgId: null }], movies: [], series: [], groups: [{ id: '1', kind: 'live', name: 'SPOR' }] })
    const guide = `<tv><channel id="yabanci"><display-name>YABANCI SPOR</display-name></channel>
<programme start="20261224200000 +0300" stop="20261224220000 +0300" channel="yabanci"><title>SUPER LIG (26-27) 16. HAFTA KUZEYSPOR - GUNEY FK / Canlı</title><desc>Kuzeyspor - Güney FK</desc></programme></tv>`
    for (const file of [bad, wrong]) {
      const logs: string[] = []
      const today = new Today({ file: join(dir, 'today.json'), catalog, fetchGuide: async () => guide, now: () => istanbul('2026-12-24', 13, 0), rightsFile: file, log: (m) => logs.push(m) })
      assert.equal(logs.filter((m) => /rights\.json/.test(m)).length, 1, file)
      const view = await today.view()
      assert.deepEqual(view.events.map((e) => [e.sides?.home, e.channels, e.notInList]), [['Kuzeyspor', [], []]], file)
      today.flush()
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
