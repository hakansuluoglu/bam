import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { displayGroup, displayLabel, displayName, isNotice } from '../src/catalog/display.ts'
import { Catalog } from '../src/catalog/store.ts'

test('version labels are shown one way', () => {
  const cases: Array<[string, string]> = [
    ['', 'Standart'], ['HD', 'HD'], ['HD -2', 'HD yedek'], ['FHD HEVC', 'FHD'], ['HD FHD', 'FHD'], ['UHD 50 FPS', 'UHD 50 fps'],
    ['50 FPS', '50 fps'], ['10K FEED', 'Feed 10k'], ['RAW KUTU', 'RAW'], ['4K', '4K'], ['HEVC', 'HEVC'],
  ]
  for (const [raw, shown] of cases) assert.equal(displayLabel(raw), shown, raw)
})

test('channel names lose prefixes and shouting, and keep initials', () => {
  assert.deepEqual(displayName('BEIN SPOR 1'), { name: 'BeIN Spor 1', remark: '', country: '' })
  assert.equal(displayName('TR: ULKE TV').name, 'Ülke TV')
  assert.equal(displayName('YEREL | KANAL 26').name, 'Kanal 26')
  assert.equal(displayName('TRT 1').name, 'TRT 1')
  assert.equal(displayName('TGRT HABER').name, 'TGRT Haber')
  assert.equal(displayName('HABERTURK').name, 'Habertürk')
  assert.equal(displayName('TV8.5').name, 'TV8.5')
  assert.equal(displayName('Discovery Channel').name, 'Discovery Channel') // mixed case is left as written
  assert.equal(displayName('beIN Movies TURK').name, 'BeIN Movies Türk')
  assert.equal(displayName('CNBC-E').name, 'CNBC-E')
  assert.equal(displayName('Moon Star BiLiM Kurgu').name, 'Moon Star Bilim Kurgu')
  assert.equal(displayName('Arabesk FANTAZi MUZiK').name, 'Arabesk Fantazi Müzik')
  assert.deepEqual(displayName('BEIN CONNECT 1 (Maç Saati Açık)'), { name: 'BeIN Connect 1', remark: 'Maç Saati Açık', country: '' })
  assert.deepEqual(displayName('DE: ZDF INFO'), { name: 'ZDF Info', remark: '', country: 'Almanya' })
})

test('notices and dividers are not channels', () => {
  for (const n of ['DUYURU', 'S SPORT PLUS Info', 'beIN Connect INFO', ':--- DEUTSCHLAND ---:']) assert.equal(isNotice(n), true, n)
  for (const n of ['TRT 1', 'Infomir TV', 'A HABER']) assert.equal(isNotice(n), false, n)
})

test('group names', () => {
  assert.equal(displayGroup('ULUSAL', 'live').name, 'Ulusal')
  assert.equal(displayGroup('BEIN SPOR', 'live').name, 'BeIN Spor')
  assert.equal(displayGroup('KURDİSH', 'live').name, 'Kürtçe')
  assert.deepEqual(displayGroup('DE: SPORT', 'live'), { name: 'Almanya', country: 'Almanya', code: 'DE' })
  assert.equal(displayGroup('2026 NETFLİX FİLMLERİ', 'movie').name, '2026 Netflix filmleri')
  assert.equal(displayGroup('DEVAM EDEN TURK DİZİLERİ', 'series').name, 'Devam eden Türk dizileri')
})

function catalog(): Catalog {
  const live = [
    ['TRT 1 HD', 'ulusal'], ['TRT 1 4K', 'ulusal4k'], ['NOW HD', 'ulusal'], ['NOV RAW', 'ulusal4k'], ['360 HD', 'ulusal'], ['360 4K', 'ulusal4k'],
    ['DUYURU', 'ulusal'], ['DE: ZDF HD', 'de1'], ['DE: SKY SPORT 1', 'de2'], ['NL: NPO 1', 'nl'], ['XXX TV', 'adult'],
  ].map(([name, groupId], i) => ({ id: i + 1, name, logo: '', groupId, epgId: '' }))
  const groups = [['adult', 'ADULT +18'], ['ulusal4k', 'ULUSAL 4K'], ['ulusal', 'ULUSAL'], ['de1', 'DE: ALLGEMEIN'], ['de2', 'DE: SPORT'], ['nl', 'NL: NEDERLAND']]
    .map(([id, name]) => ({ id, kind: 'live' as const, name }))
  const c = new Catalog()
  c.load({ syncedAt: 1, live, movies: [], series: [], groups } as any)
  return c
}

test('live groups: repeats dropped, countries merged, adult last and hidden', () => {
  const c = catalog()
  assert.deepEqual(c.groups('live').map((g) => [g.id, g.name, g.count, g.abroad]), [
    ['ulusal', 'Ulusal', 3, false],
    ['abroad:DE', 'Almanya', 2, true],
    ['abroad:NL', 'Hollanda', 1, true],
  ])
  const all = c.groups('live', true)
  assert.equal(all[all.length - 1].name, 'Yetişkin')
  assert.deepEqual(c.listChannels({ group: 'abroad:DE' }).items.map((x) => [x.name, x.country]), [['ZDF', 'Almanya'], ['Sky Sport 1', 'Almanya']])
  assert.equal(c.channels.some((x) => /duyuru/i.test(x.name)), false)
})

test('a misspelt version and a number-named channel land on the right channel', () => {
  const c = catalog()
  const now = c.findChannel('now raw').best!
  assert.equal(now.channel.name, 'NOW')
  assert.equal(now.variant.label, 'RAW')
  const n = c.findChannel('360 4k').best!
  assert.equal(n.channel.name, '360')
  assert.deepEqual(n.channel.variants.map((v) => v.label).sort(), ['4K', 'HD'])
})

function ids(names: Array<[number, string]>): string[] {
  const c = new Catalog()
  c.load({ syncedAt: 1, live: names.map(([id, name]) => ({ id, name, logo: '', groupId: 'g', epgId: '' })), movies: [], series: [], groups: [{ id: 'g', kind: 'live', name: 'G' }] } as any)
  return c.channels.map((ch) => `${ch.id} ${ch.name}`).sort()
}

test('channel ids and names do not depend on the order the provider lists entries in', () => {
  // Two names with one slug: the smallest entry id keeps the plain one, whichever comes first.
  const sport = [[18512, 'DE: SPORT 1 HD'], [18513, 'DE: SPORT 1+ HD']] as Array<[number, string]>
  assert.deepEqual(ids(sport), ['de-sport-1 Sport 1', 'de-sport-1-18513 Sport 1+'])
  assert.deepEqual(ids([...sport].reverse()), ids(sport))
  // A misspelt version listed first does not name the channel.
  const now = [[13, 'NOW HD'], [141, 'NOW UHD'], [32460, 'NOV RAW']] as Array<[number, string]>
  assert.deepEqual(ids(now), ['now NOW'])
  assert.deepEqual(ids([now[2], now[0], now[1]]), ['now NOW'])
  // Two spellings of one channel: the entry with the smallest id names it.
  const at5 = [[23891, 'NL: AT5'], [23892, 'NL: AT 5 HD']] as Array<[number, string]>
  assert.deepEqual(ids([...at5].reverse()), ids(at5))
})

test('the real list gets the same ids in any order', () => {
  const live = JSON.parse(readFileSync(new URL('./fixtures/live-names.json', import.meta.url), 'utf8')) as Array<{ id: number; name: string; group: string }>
  const load = (list: typeof live) => {
    const c = new Catalog()
    c.load({ syncedAt: 1, live: list.map((e) => ({ id: e.id, name: e.name, logo: '', groupId: e.group, epgId: '' })), movies: [], series: [], groups: [] } as any)
    return new Map(c.channels.map((ch) => [Math.min(...ch.variants.map((v) => v.id)), `${ch.id} ${ch.name}`]))
  }
  const listed = load(live)
  // A shuffle that is the same on every run.
  const shuffled = [...live].sort((a, b) => ((a.id * 7919) % 1009) - ((b.id * 7919) % 1009))
  assert.deepEqual(load(shuffled), listed)
  assert.deepEqual(load([...live].reverse()), listed)
  // Ids saved by households before this rule came in stay as they were.
  assert.equal(listed.get(13), 'now NOW')
  assert.equal(listed.get(18513), 'de-sport-1-18513 Sport 1+')
  assert.equal(listed.get(28102), 'pl-teletoon-28102 Teletoon')
  assert.equal(listed.get(5), 'atv ATV')
  assert.equal(new Set([...listed.values()].map((v) => v.split(' ')[0])).size, listed.size)
})
