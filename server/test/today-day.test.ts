// The Bugün day: 06:00 to 06:00 Istanbul time, states from an injected clock (never a real wait),
// events and choices kept in a file, the guide fetched on demand and kept, the rights table for a
// channel the guide names but the list does not have, and the seam for a score service. Channels,
// teams and rights holders are invented, except where the default rights table is checked against
// the demo list.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Catalog, type CatalogData } from '../src/catalog/store.ts'
import { COMPETITIONS } from '../src/today/competitions.ts'
import { RIGHTS, type RightsRow, holderChannel, readRights, rightsHolders } from '../src/today/rights.ts'
import { type OutsideEvent, joinOutside } from '../src/today/sources.ts'
import { bugunStart, istanbul, localClock, localDate } from '../src/today/time.ts'
import { Today, type TodayView, stateOf } from '../src/today/today.ts'
import { demoCatalog } from '../dev/demo-catalog.ts'
import { fakeGuide } from './helpers/fake-guide.ts'

const MIDDAY = istanbul('2026-12-24', 13, 0)
const HOUR = 3600_000
const MINUTE = 60_000

function demoList(syncedAt = 1): Catalog {
  const fake = demoCatalog()
  const groupName = new Map(fake.groups.map((g) => [g.id, g.name]))
  const catalog = new Catalog()
  catalog.load({
    syncedAt,
    live: fake.live.map((e) => ({ ...e, group: groupName.get(e.groupId) ?? '' })),
    movies: [], series: [],
    groups: fake.groups as CatalogData['groups'],
  })
  return catalog
}

function smallList(): Catalog {
  const catalog = new Catalog()
  const live = [
    [1, 'KUZEY TV HD', null], [2, 'KUZEY TV PLUS HD', null], [3, 'ZIRVE SPOR 1 HD', 'zirve1'], [4, 'KUZEY TV 2 HD', null],
  ] as const
  catalog.load({
    syncedAt: 1,
    live: live.map(([id, name, epgId]) => ({ id, name, group: 'SPOR', groupId: '1', logo: '', epgId })),
    movies: [], series: [], groups: [{ id: '1', kind: 'live', name: 'SPOR' }],
  })
  return catalog
}

function folder(): { file: string; done: () => void } {
  const dir = mkdtempSync(join(tmpdir(), 'bam-today-'))
  return { file: join(dir, 'today.json'), done: () => rmSync(dir, { recursive: true, force: true }) }
}

const count = (view: TodayView) => {
  const out: Record<string, number> = {}
  for (const e of view.events) out[e.state] = (out[e.state] ?? 0) + 1
  return out
}
const only = <T>(list: T[]): T => {
  assert.equal(list.length, 1, JSON.stringify(list))
  return list[0]
}
const label = (e: TodayView['events'][number]) => (e.sides ? `${e.sides.home} - ${e.sides.away}` : e.title)

test('the day runs from 06:00 to 06:00 and states come from the clock', async () => {
  const catalog = demoList()
  const cases: Array<[string, number, number, Record<string, number>, string]> = [
    ['2026-12-24', 13, 0, { live: 2, soon: 1, later: 3, tomorrow: 2, done: 1 }, '2026-12-24'],
    ['2026-12-24', 21, 0, { live: 2, soon: 1, later: 3, tomorrow: 2, done: 1 }, '2026-12-24'],
    ['2026-12-25', 0, 30, { live: 2, soon: 1, later: 3, tomorrow: 2, done: 1 }, '2026-12-24'],
    // Before 06:00 it is still the day before. The unmarked pair cannot be on air now (it would have
    // started in the night hours) and is listed for 09:00, tomorrow; so is the match due in 90 minutes.
    ['2026-12-25', 5, 45, { live: 1, soon: 1, tomorrow: 5, done: 1 }, '2026-12-24'],
  ]
  for (const [date, hour, minute, states, day] of cases) {
    const now = istanbul(date, hour, minute)
    const f = folder()
    const today = new Today({ file: f.file, catalog, fetchGuide: async () => fakeGuide(now), now: () => now })
    const view = await today.view()
    assert.deepEqual(count(view), states, `${date} ${hour}:${minute}`)
    assert.equal(view.day, day)
    assert.equal(view.tomorrowDate, '2026-12-25')
    assert.equal(view.now, now)
    // Never the summary show, the pre-match show or the film.
    assert.ok(view.events.every((e) => !/Özet|Maç Önü|Kayıp Şehir/i.test(`${label(e)} ${e.title}`)))
    // A night start is marked; nothing else is.
    for (const e of view.events) assert.equal(e.night, new Date(e.start + 3 * HOUR).getUTCHours() < 6, label(e)!)
    f.done()
  }
})

test('the demo guide shows every case at every quarter hour, except where the day itself rules one out', async () => {
  const catalog = demoList()
  for (let minutes = 0; minutes < 24 * 60; minutes += 15) {
    const now = istanbul('2026-12-24', Math.floor(minutes / 60), minutes % 60)
    const clock = `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`
    const f = folder()
    const today = new Today({ file: f.file, catalog, fetchGuide: async () => fakeGuide(now), now: () => now })
    const events = (await today.view()).events
    f.done()
    const has = (test: (e: TodayView['events'][number]) => boolean) => events.some(test)
    assert.ok(has((e) => e.state === 'live' && e.liveMark === 'live'), `${clock} live`)
    assert.ok(has((e) => e.state === 'soon'), `${clock} soon`)
    assert.ok(has((e) => e.state === 'tomorrow'), `${clock} tomorrow`)
    // The unmarked pair is always an event; it is on air except between 02:50 and 09:00.
    assert.ok(has((e) => e.liveMark === 'none' && e.sides?.home === 'Yaylaspor'), `${clock} unmarked pair`)
    if (minutes < 2 * 60 + 50 || minutes >= 9 * 60) assert.ok(has((e) => e.state === 'live' && e.liveMark === 'none'), `${clock} live unmarked`)
    // Nothing of a day that starts at 06:00 is over before 07:45; nothing is "later" in its last 45 minutes.
    if (minutes < 6 * 60 || minutes >= 7 * 60 + 45) assert.ok(has((e) => e.state === 'done' && !!e.replay), `${clock} done with replay`)
    if (minutes < 5 * 60 + 15 || minutes >= 6 * 60) assert.ok(has((e) => e.state === 'later'), `${clock} later`)
    assert.ok(!/Kayıp Şehir|ÖZET|Özet|MAÇ ÖNÜ|Maç Önü|Spor Gündemi/.test(JSON.stringify(events)), `${clock} a show or a film`)
  }
})

test('the midday day in full: channels from the guide only, the replay of a finished match, the evening hole', async () => {
  const f = folder()
  const today = new Today({ file: f.file, catalog: demoList(), fetchGuide: async () => fakeGuide(MIDDAY), now: () => MIDDAY })
  const view = await today.view()
  assert.deepEqual(view.events.map((e) => [e.state, label(e), e.channels.map((c) => `${c.name}:${c.certainty}`).join(', ')]), [
    ['live', 'Karadağ Spor - Liman Gücü', 'Zirve Spor 1:guide, Zirve Spor:guide'],
    ['live', 'Yaylaspor - Boğaz Gençlik', 'Atlas Spor:guide'],
    ['soon', 'Kayaklı Koşu Dünya Kupası', 'Atlas Spor Plus 1:guide'],
    ['later', 'Northbridge - Westhaven', 'Zirve Spor 3:guide'],
    ['later', 'Kuzey Denizi Grand Prix', 'Atlas Spor Plus 1:guide'],
    ['later', 'Kuzey Kurtları - Güney Atmacaları', 'Zirve Spor 1:guide'],
    ['tomorrow', 'Dere Spor - Orman FK', 'Zirve Spor 1:guide'],
    ['tomorrow', 'Toprak Basket - Kumsal Koleji', 'Zirve Spor 3:guide'],
    ['done', 'Sierra CF - Costa Azul', 'Zirve Spor 2:guide'],
  ])
  const done = view.events.at(-1)!
  assert.deepEqual(done.replay, { start: MIDDAY + 2 * HOUR, channelId: 'zirve-spor', name: 'Zirve Spor' })
  assert.deepEqual(view.events[1].replay?.start, istanbul('2026-12-25', 2, 0))
  assert.deepEqual(view.guide.holes, [{ channelId: 'zirve-spor-2', name: 'Zirve Spor 2', from: '20:00', to: '24:00' }])
  assert.equal(view.guide.available, true)
  assert.equal(view.guide.fetchedAt, MIDDAY)
  assert.equal(view.guide.error, null)
  assert.ok(view.guide.from! <= bugunStart(MIDDAY) && view.guide.to! >= bugunStart(MIDDAY) + 2 * 24 * HOUR)
  assert.equal(view.scores, null)
  assert.ok(view.events.every((e) => e.score === null && e.chosen === null && e.notInList.length === 0))
  f.done()
})

test('what is on air in this house goes first among live events', async () => {
  const f = folder()
  const today = new Today({ file: f.file, catalog: demoList(), fetchGuide: async () => fakeGuide(MIDDAY), now: () => MIDDAY })
  assert.equal(label((await today.view()).events[0]), 'Karadağ Spor - Liman Gücü')
  assert.equal(label((await today.view(['atlas-spor'])).events[0]), 'Yaylaspor - Boğaz Gençlik')
  f.done()
})

test('states at their edges, and the day start', () => {
  const start = istanbul('2026-12-24', 20, 0)
  const e = { start, stop: start + 2 * HOUR }
  const dayEnd = istanbul('2026-12-25', 6, 0)
  assert.equal(stateOf(e, start - 31 * MINUTE, dayEnd), 'later')
  assert.equal(stateOf(e, start - 30 * MINUTE, dayEnd), 'soon')
  assert.equal(stateOf(e, start, dayEnd), 'live')
  assert.equal(stateOf(e, e.stop, dayEnd), 'done')
  assert.equal(stateOf({ start: dayEnd, stop: dayEnd + HOUR }, start, dayEnd), 'tomorrow')
  assert.equal(stateOf({ start: dayEnd - MINUTE, stop: dayEnd + HOUR }, start, dayEnd), 'later')
  assert.equal(localDate(bugunStart(istanbul('2026-12-25', 5, 59))), '2026-12-24')
  assert.equal(bugunStart(istanbul('2026-12-25', 6, 0)), istanbul('2026-12-25', 6, 0))
})

test('a choice is kept with the events in a file: across a restart, a failed fetch, and until two days after', async () => {
  const f = folder()
  const catalog = demoList()
  let now = MIDDAY
  const first = new Today({ file: f.file, catalog, fetchGuide: async () => fakeGuide(MIDDAY), now: () => now })
  const live = (await first.view()).events[0]
  assert.deepEqual(first.choose(live.id, 'zirve-spor'), { ok: true, chosen: { channelId: 'zirve-spor', name: 'Zirve Spor' } })
  assert.deepEqual(first.choose('yok.boyle.bir-mac.2026-12-24', 'zirve-spor'), { ok: false, reason: 'no-event' })
  assert.deepEqual(first.choose(live.id, 'olmayan-kanal'), { ok: false, reason: 'no-channel' })
  first.flush()
  assert.ok(existsSync(f.file))

  // After a restart the guide cannot be fetched: the events and the choice are still there, and the reason is given.
  const second = new Today({ file: f.file, catalog, fetchGuide: async () => { throw new Error('The provider answered 503 to the guide') }, now: () => now })
  const view = await second.view()
  assert.equal(view.events.length, 9)
  assert.deepEqual(view.events[0].chosen, { channelId: 'zirve-spor', name: 'Zirve Spor' })
  // The channel picked last for the competition is listed first.
  assert.deepEqual(view.events[0].channels.map((c) => c.channelId), ['zirve-spor', 'zirve-spor-1'])
  assert.equal(view.guide.error, 'The provider answered 503 to the guide')
  assert.equal(view.guide.fetchedAt, null)
  assert.deepEqual(second.choose(live.id, null), { ok: true, chosen: null })
  assert.deepEqual(second.choose(live.id, 'atlas-spor'), { ok: true, chosen: { channelId: 'atlas-spor', name: 'Atlas Spor' } })
  second.flush()

  // Days later, with a guide of other things: everything that ended more than two days ago is forgotten.
  now = MIDDAY + 4 * 24 * HOUR
  const third = new Today({ file: f.file, catalog, fetchGuide: async () => '<tv></tv>', now: () => now })
  assert.equal((await third.view()).events.length, 0)
  third.flush()
  const kept = JSON.parse(readFileSync(f.file, 'utf8'))
  assert.deepEqual([kept.events, kept.chosen, kept.seen], [[], {}, {}])
  f.done()
})

test('a damaged today.json that still parses keeps only whole channels and replays, and the day is still answered', async () => {
  const f = folder()
  const start = istanbul('2026-12-24', 14, 0)
  const replay = { channel: 'zirve-spor.demo', start: start + 5 * HOUR, stop: start + 7 * HOUR }
  writeFileSync(f.file, JSON.stringify({
    version: 1,
    events: [{
      id: 'super-lig.kuzeyspor.guney.2026-12-24', kind: 'match', competition: { key: 'super-lig', name: 'Süper Lig' }, title: null,
      sides: { home: 'Kuzeyspor', away: 'Güney FK' }, round: null, season: '2026-27', start, stop: start + 2 * HOUR, liveMark: 'live',
      channels: [5, null, 'zirve-spor-1.demo'], replays: [null, 'a', { channel: 'zirve-spor.demo' }, { start: 'x', stop: 1, channel: 'k' }, replay], key: 'kuzeyspor.guney',
    }],
  }))
  const today = new Today({ file: f.file, catalog: demoList(), fetchGuide: async () => { throw new Error('down') }, now: () => MIDDAY })
  const view = await today.view()
  assert.deepEqual(view.events.map((e) => [label(e), e.channels.map((c) => c.channelId), e.replay]), [
    ['Kuzeyspor - Güney FK', ['zirve-spor-1'], { start: replay.start, channelId: 'zirve-spor', name: 'Zirve Spor' }],
  ])
  f.done()
})

test('an event that scrolled out of the guide stays; one the guide still covers but no longer lists is gone', async () => {
  const f = folder()
  let now = MIDDAY
  let guide = fakeGuide(MIDDAY)
  const today = new Today({ file: f.file, catalog: demoList(), fetchGuide: async () => guide, now: () => now })
  assert.equal((await today.view()).events.length, 9)
  // The next guide starts at 13:30 (what began before has scrolled out) and has lost the 14:30 match.
  const later = guide.split('</programme>').filter((chunk) => {
    const start = /start_timestamp="(\d+)"/.exec(chunk)
    return !start || (Number(start[1]) * 1000 >= MIDDAY + 30 * MINUTE && !chunk.includes('NORTHBRIDGE'))
  })
  guide = later.join('</programme>')
  now = MIDDAY + 3 * HOUR
  await today.view()
  await today.whenIdle()
  const view = await today.view()
  const labels = view.events.map(label)
  assert.ok(!labels.includes('Northbridge - Westhaven'))
  assert.ok(labels.includes('Sierra CF - Costa Azul'))
  assert.ok(labels.includes('Karadağ Spor - Liman Gücü'))
  assert.equal(view.events.length, 8)
  f.done()
})

/** A guide of the given rows, in the xmltv.php form, with the channels named. */
function guideOf(names: Record<string, string>, rows: Array<[string, number, number, string, string?]>): string {
  const time = (ms: number) => {
    const d = new Date(ms + 3 * HOUR)
    const two = (n: number) => String(n).padStart(2, '0')
    return `${d.getUTCFullYear()}${two(d.getUTCMonth() + 1)}${two(d.getUTCDate())}${two(d.getUTCHours())}${two(d.getUTCMinutes())}00 +0300`
  }
  const lines = ['<tv>', ...Object.entries(names).map(([id, name]) => `<channel id="${id}"><display-name>${name}</display-name></channel>`)]
  for (const [channel, start, minutes, title, desc] of rows) {
    lines.push(`<programme start="${time(start)}" stop="${time(start + minutes * MINUTE)}" channel="${channel}"><title>${title}</title><desc>${desc ?? ''}</desc></programme>`)
  }
  return [...lines, '</tv>'].join('\n')
}

function kuzeyList(): Catalog {
  const catalog = new Catalog()
  catalog.load({
    syncedAt: 1,
    live: [[1, 'KUZEY SPOR 1 HD', 'k1'], [2, 'KUZEY SPOR 2 HD', 'k2']].map(([id, name, epgId]) => ({ id: id as number, name: name as string, group: 'SPOR', groupId: '1', logo: '', epgId: epgId as string })),
    movies: [], series: [], groups: [{ id: '1', kind: 'live', name: 'SPOR' }],
  })
  return catalog
}

const kuzeyNames = { k1: 'KUZEY SPOR 1', k2: 'KUZEY SPOR 2' }
const D1 = '2026-12-24'
const D2 = '2026-12-25'
const at = (date: string, hour: number, minute = 0) => istanbul(date, hour, minute)
const hourly = (channel: string, date: string, from: number, to: number): Array<[string, number, number, string]> =>
  Array.from({ length: to - from }, (_, i) => [channel, at(date, from + i), 60, 'Spor Gündemi'])
const kuzeyCup = "Ziraat Türkiye Kupası 5. Eleme Turu'nda Kuzeyspor, Güney FK'yı konuk ediyor."

test('a kept event stays while its own channel\'s guide has scrolled past it, whatever other channels still show', async () => {
  const names = kuzeyNames
  const fill = hourly
  // A match on k2 at 14:00, picked. At 17:00 k2's guide starts at 16:00 while k1's still reaches back
  // to 08:00: the match scrolled out of its own channel's guide, so it and the pick stay.
  {
    const f = folder()
    let now = at(D1, 12)
    let guide = guideOf(names, [...fill('k1', D1, 8, 24), ...fill('k2', D1, 8, 14), ['k2', at(D1, 14), 105, 'SUPER LIG (26-27) 17. HAFTA OGLESPOR - ZENIT KOY / Canlı', 'Öğlespor - Zenit Köy'], ...fill('k2', D1, 16, 24)])
    const today = new Today({ file: f.file, catalog: kuzeyList(), fetchGuide: async () => guide, now: () => now })
    const id = only((await today.view()).events).id
    assert.equal(today.choose(id, 'kuzey-spor-2').ok, true)
    now = at(D1, 17)
    guide = guideOf(names, [...fill('k1', D1, 8, 24), ...fill('k2', D1, 16, 24)])
    await today.view()
    await today.whenIdle()
    const kept = only((await today.view()).events)
    assert.deepEqual([kept.id, kept.state, kept.chosen?.channelId], [id, 'done', 'kuzey-spor-2'])
    f.done()
  }
})

test('two matches of the same clubs on one day keep their own ids and picks when the first scrolls out', async () => {
  // Volleyball at 13:00 on k1, football at 19:00 on k2, both live, the sport only in the descriptions.
  // The volleyball match is picked. At 17:00 k1's guide starts at 16:00: the volleyball match is kept
  // from the first guide, with its pick, and the football match does not take its id or its pick.
  const f = folder()
  const volley = ['k1', at(D1, 13), 120, 'Kuzeyspor - Güney FK / Canlı', 'Voleybol maçında Kuzeyspor ile Güney FK karşılaşıyor.'] as [string, number, number, string, string]
  const football = ['k2', at(D1, 19), 120, 'Kuzeyspor - Güney FK / Canlı', 'Futbol maçında Kuzeyspor ile Güney FK karşılaşıyor.'] as [string, number, number, string, string]
  let now = at(D1, 10)
  let guide = guideOf(kuzeyNames, [...hourly('k1', D1, 8, 13), volley, ...hourly('k1', D1, 15, 24), ...hourly('k2', D1, 8, 19), football, ...hourly('k2', D1, 21, 24)])
  const today = new Today({ file: f.file, catalog: kuzeyList(), fetchGuide: async () => guide, now: () => now })
  const first = await today.view()
  assert.deepEqual(first.events.map((e) => [e.start, e.channels.map((c) => c.channelId)]), [[at(D1, 13), ['kuzey-spor-1']], [at(D1, 19), ['kuzey-spor-2']]])
  const [volleyId, footballId] = first.events.map((e) => e.id)
  assert.notEqual(volleyId, footballId)
  assert.equal(today.choose(volleyId, 'kuzey-spor-1').ok, true)
  now = at(D1, 17)
  guide = guideOf(kuzeyNames, [...hourly('k1', D1, 16, 24), ...hourly('k2', D1, 8, 19), football, ...hourly('k2', D1, 21, 24)])
  await today.view()
  await today.whenIdle()
  const second = await today.view()
  assert.deepEqual(second.events.map((e) => [e.id, e.start, e.chosen?.channelId ?? null]), [[footballId, at(D1, 19), null], [volleyId, at(D1, 13), 'kuzey-spor-1']])
  f.done()
})

test('an event that a later fetch reads under another id keeps its id and the household\'s pick', async () => {
  const live = (channel: string, hour: number, desc = '') => [channel, at(D1, hour), 110, 'Kuzeyspor - Güney FK / Canlı', desc] as [string, number, number, string, string]
  // A live pair with no description is picked; the next fetch's description names its sport.
  {
    const f = folder()
    let now = at(D1, 10)
    let desc = ''
    const today = new Today({ file: f.file, catalog: kuzeyList(), fetchGuide: async () => guideOf(kuzeyNames, [...hourly('k1', D1, 8, 19), live('k1', 19, desc), ...hourly('k1', D1, 21, 24)]), now: () => now })
    const id = only((await today.view()).events).id
    assert.equal(today.choose(id, 'kuzey-spor-1').ok, true)
    desc = 'Futbol maçında Kuzeyspor ile Güney FK karşılaşıyor.'
    now = at(D1, 13, 1)
    await today.view()
    await today.whenIdle()
    const after = only((await today.view()).events)
    assert.deepEqual([after.id, after.chosen?.channelId], [id, 'kuzey-spor-1'])
    f.done()
  }
  // Two live airings of one pair hours apart, nothing else telling them apart: both ids end in their
  // start. The later one is picked; once the earlier has scrolled out, the later keeps its id and pick.
  {
    const f = folder()
    let now = at(D1, 10)
    let guide = guideOf(kuzeyNames, [...hourly('k1', D1, 8, 13), live('k1', 13), ...hourly('k1', D1, 15, 24), ...hourly('k2', D1, 8, 21), live('k2', 21), ...hourly('k2', D1, 23, 24)])
    const today = new Today({ file: f.file, catalog: kuzeyList(), fetchGuide: async () => guide, now: () => now })
    const [early, late] = (await today.view()).events
    assert.notEqual(early.id, late.id)
    assert.equal(today.choose(late.id, 'kuzey-spor-2').ok, true)
    now = at(D1, 17)
    guide = guideOf(kuzeyNames, [...hourly('k1', D1, 16, 24), ...hourly('k2', D1, 16, 21), live('k2', 21), ...hourly('k2', D1, 23, 24)])
    await today.view()
    await today.whenIdle()
    const view = await today.view()
    assert.deepEqual(view.events.map((e) => [e.id, e.start, e.chosen?.channelId ?? null]).sort((a, b) => Number(a[1]) - Number(b[1])), [
      [early.id, at(D1, 13), null],
      [late.id, at(D1, 21), 'kuzey-spor-2'],
    ])
    f.done()
  }
  // The other way round: one airing at 21:00, picked; the next fetch also lists one at 16:00, so both
  // ids end in their start. The id and the pick stay with the nearest in time, the same 21:00 airing,
  // whichever the guide lists first.
  for (const [early, late] of [[16, 21], [10, 20]]) {
    const f = folder()
    let now = at(D1, 9)
    let guide = guideOf(kuzeyNames, [...hourly('k1', D1, 8, 21), live('k1', 21), ...hourly('k1', D1, 23, 24)])
    const today = new Today({ file: f.file, catalog: kuzeyList(), fetchGuide: async () => guide, now: () => now })
    const picked = only((await today.view()).events)
    assert.equal(today.choose(picked.id, 'kuzey-spor-1').ok, true)
    now = at(D1, 9, 30) + 3 * 60 * 60_000
    guide = guideOf(kuzeyNames, [...hourly('k1', D1, 8, early), live('k1', early), ...hourly('k1', D1, early + 2, late), live('k1', late), ...hourly('k1', D1, late + 2, 24)])
    await today.view()
    await today.whenIdle()
    const view = await today.view()
    assert.deepEqual(view.events.map((e) => [e.start, e.id === picked.id, e.chosen?.channelId ?? null]).sort((a, b) => Number(a[0]) - Number(b[0])), [
      [at(D1, early), false, null],
      [at(D1, late), true, 'kuzey-spor-1'],
    ], `${early}:00 and ${late}:00`)
    f.done()
  }
  // Another match of the pair on the same channel and day, in another competition, is not the picked
  // one: it keeps its own id, and the pick goes with the match the guide no longer lists.
  {
    const f = folder()
    let now = at(D1, 10)
    let guide = guideOf(kuzeyNames, [...hourly('k1', D1, 8, 17), ['k1', at(D1, 17), 105, 'Kuzeyspor - Güney FK', kuzeyCup], ...hourly('k1', D1, 19, 24)])
    const today = new Today({ file: f.file, catalog: kuzeyList(), fetchGuide: async () => guide, now: () => now })
    const cup = only((await today.view()).events)
    today.choose(cup.id, 'kuzey-spor-1')
    now = at(D1, 13, 1)
    guide = guideOf(kuzeyNames, [...hourly('k1', D1, 8, 19), ['k1', at(D1, 19), 120, 'SUPER LIG (26-27) 17. HAFTA KUZEYSPOR - GUNEY FK / Canlı', 'Kuzeyspor - Güney FK'], ...hourly('k1', D1, 21, 24)])
    await today.view()
    await today.whenIdle()
    const league = only((await today.view()).events)
    assert.deepEqual([league.competition?.key, league.chosen], ['super-lig', null])
    assert.notEqual(league.id, cup.id)
    f.done()
  }
})

test('a match the provider moves to a later hour between two fetches keeps its id and the household\'s pick', async () => {
  const names = kuzeyNames
  const fill = hourly
  const cup = kuzeyCup
  // The provider moves an unmarked cup match from 17:00 to 19:00 between two fetches: it is still
  // the event, with the same id and the household's pick.
  {
    const f = folder()
    let now = at(D1, 10)
    let guide = guideOf(names, [...fill('k1', D1, 6, 17), ['k1', at(D1, 17), 105, 'Kuzeyspor - Güney FK', cup], ...fill('k1', D1, 19, 24)])
    const today = new Today({ file: f.file, catalog: kuzeyList(), fetchGuide: async () => guide, now: () => now })
    const id = only((await today.view()).events).id
    today.choose(id, 'kuzey-spor-1')
    now = at(D1, 13, 1)
    guide = guideOf(names, [...fill('k1', D1, 6, 19), ['k1', at(D1, 19), 105, 'Kuzeyspor - Güney FK', cup], ...fill('k1', D1, 21, 24)])
    await today.view()
    await today.whenIdle()
    const moved = only((await today.view()).events)
    assert.deepEqual([moved.id, moved.start, moved.chosen?.channelId], [id, at(D1, 19), 'kuzey-spor-1'])
    // And at the next fetch, once 17:00 has scrolled out, the forgotten 17:00 sighting does not come back.
    now = at(D1, 18)
    guide = guideOf(names, [...fill('k1', D1, 18, 19), ['k1', at(D1, 19), 105, 'Kuzeyspor - Güney FK', cup], ...fill('k1', D1, 21, 24)])
    await today.view()
    await today.whenIdle()
    assert.equal(only((await today.view()).events).start, at(D1, 19))
    f.done()
  }
  // Moved from 19:00 to 21:00 while the channel's new guide starts later than 19:00: a start still to
  // come that the guide passes over has not scrolled out. The match is at 21:00 only, and not a replay.
  {
    const f = folder()
    let now = at(D1, 10)
    let guide = guideOf(names, [...fill('k1', D1, 6, 19), ['k1', at(D1, 19), 110, 'Kuzeyspor - Güney FK', cup]])
    const today = new Today({ file: f.file, catalog: kuzeyList(), fetchGuide: async () => guide, now: () => now })
    const id = only((await today.view()).events).id
    now = at(D1, 13, 1)
    guide = guideOf(names, [['k1', at(D1, 21), 110, 'Kuzeyspor - Güney FK', cup]])
    await today.view()
    await today.whenIdle()
    const moved = only((await today.view()).events)
    assert.deepEqual([moved.id, moved.start, moved.liveMark], [id, at(D1, 21), 'none'])
    f.done()
  }
})

test('an unmarked race session seen in an earlier fetch is a replay when it airs again', async () => {
  const names = kuzeyNames
  const fill = hourly
  // An unmarked Formula 1 race on day 1, aired again unmarked on day 2 when day 1 has scrolled out:
  // a replay, not a live race.
  {
    const f = folder()
    let now = at(D1, 12)
    const race = 'Formula 1 Kuzey Denizi Grand Prix Yarış'
    let guide = guideOf(names, [...fill('k1', D1, 6, 16), ['k1', at(D1, 16), 120, race], ...fill('k1', D1, 18, 24)])
    const today = new Today({ file: f.file, catalog: kuzeyList(), fetchGuide: async () => guide, now: () => now })
    assert.equal(only((await today.view()).events).kind, 'race')
    now = at(D2, 9)
    guide = guideOf(names, [...fill('k1', D2, 6, 11), ['k1', at(D2, 11), 120, race], ...fill('k1', D2, 13, 24)])
    await today.view()
    await today.whenIdle()
    assert.deepEqual((await today.view()).events, [])
    f.done()
  }
})

test('a file written before sightings had channels still counts its pairs', async () => {
  const names = kuzeyNames
  const fill = hourly
  const cup = kuzeyCup
  // A file written before sightings had channels: a pair seen nine hours before is still a replay.
  {
    const f = folder()
    writeFileSync(f.file, JSON.stringify({ version: 1, events: [], seen: { 'kuzeyspor.guney': at(D1, 10) }, chosen: {}, lastChosen: {} }))
    const guide = guideOf(names, [...fill('k1', D1, 12, 19), ['k1', at(D1, 19), 105, 'Kuzeyspor - Güney FK', cup]])
    const today = new Today({ file: f.file, catalog: kuzeyList(), fetchGuide: async () => guide, now: () => at(D1, 12) })
    assert.deepEqual((await today.view()).events, [])
    f.done()
  }
})

test('the guide is fetched once at a time, kept three hours, fetched again after a catalogue sync, and retried after a failure', async () => {
  const f = folder()
  const catalog = demoList(1)
  let now = MIDDAY
  let fetches = 0
  let fail = false
  let release: (() => void) | null = null
  const today = new Today({
    file: f.file, catalog, now: () => now,
    fetchGuide: async () => {
      fetches++
      if (release === null) await new Promise<void>((r) => (release = r))
      if (fail) throw new Error('The provider answered 502 to the guide')
      return fakeGuide(MIDDAY)
    },
  })
  // Two screens ask at once before any guide is in hand: one fetch, both wait for it.
  const both = Promise.all([today.view(), today.view()])
  await new Promise((r) => setImmediate(r))
  assert.equal(fetches, 1)
  release!()
  const [a, b] = await both
  assert.equal(a.events.length, 9)
  assert.equal(b.events.length, 9)

  now += HOUR
  await today.view()
  assert.equal(fetches, 1)

  // A catalogue sync: the guide is fetched again, behind the answer.
  catalog.load({ ...catalog.data, syncedAt: 2 })
  await today.view()
  await today.whenIdle()
  assert.equal(fetches, 2)

  now += 3 * HOUR
  fail = true
  const failing = await today.view()
  await today.whenIdle()
  assert.equal(fetches, 3)
  assert.equal(failing.events.length, 9)
  const after = await today.view()
  assert.equal(after.guide.error, 'The provider answered 502 to the guide')
  assert.equal(after.events.length, 9, 'the guide in hand stays')
  assert.equal(after.guide.fetchedAt, MIDDAY + HOUR)

  now += 5 * MINUTE
  await today.view()
  assert.equal(fetches, 3, 'not tried again within ten minutes')
  now += 6 * MINUTE
  fail = false
  await today.view()
  await today.whenIdle()
  assert.equal(fetches, 4)
  assert.equal((await today.view()).guide.error, null)
  f.done()
})

test('a source without a guide, and a new source, leave nothing behind', async () => {
  const f = folder()
  let text: string | null = null
  const today = new Today({ file: f.file, catalog: demoList(), fetchGuide: async () => text, now: () => MIDDAY })
  const none = await today.view()
  assert.deepEqual([none.events, none.guide.available, none.guide.fetchedAt, none.guide.error, none.guide.holes], [[], false, null, null, []])

  text = fakeGuide(MIDDAY)
  today.reset()
  assert.equal((await today.view()).events.length, 9)
  text = '<tv></tv>'
  today.reset()
  const empty = await today.view()
  assert.deepEqual([empty.events.length, empty.guide.available], [0, true])
  f.done()
})

test('rights: a holder is the channel of exactly that name; one that is not in the list is said so, never likely', () => {
  const catalog = smallList()
  assert.equal(holderChannel(catalog, 'Kuzey TV')?.name, 'Kuzey TV')
  assert.equal(holderChannel(catalog, 'KUZEY TV PLUS')?.name, 'Kuzey TV Plus')
  assert.equal(holderChannel(catalog, 'Kuzey TV 3'), null)
  const table: RightsRow[] = [{ competition: 'super-lig', season: '2026-27', holders: ['Kuzey TV', 'Kuzey TV Plus', 'Güney Akış'], source: 'invented for the test', seen: '2026-12-01' }]
  const holders = rightsHolders(catalog, 'super-lig', '2026-27', table)
  assert.deepEqual([holders?.channels.map((c) => c.name), holders?.missing], [['Kuzey TV', 'Kuzey TV Plus'], ['Güney Akış']])
  assert.equal(rightsHolders(catalog, 'super-lig', '2027-28', table), null)
  assert.equal(rightsHolders(catalog, null, '2026-27', table), null)
})

test('the default rights table: each row says where and when it was seen; tennis is unknown; names are matched word for word', () => {
  const keys = new Set(COMPETITIONS.map((c) => c.key))
  for (const row of RIGHTS) {
    assert.ok(keys.has(row.competition), row.competition)
    assert.match(row.season, /^\d{4}(-\d{2})?$/)
    assert.ok(row.holders.length > 0 && row.source.length > 10, row.competition)
    assert.match(row.seen, /^\d{4}-\d{2}-\d{2}$/)
  }
  assert.deepEqual(RIGHTS.map((r) => r.competition).sort(), ['formula-1', 'la-liga', 'nba', 'premier-league', 'super-lig'])
  // The table is the JSON file next to rights.ts, keyed by competition and season.
  const file = JSON.parse(readFileSync(new URL('../src/today/rights.json', import.meta.url), 'utf8'))
  assert.deepEqual(file['premier-league']['2026-27'].holders, ['beIN SPORTS 4', 'beIN SPORTS MAX 1', 'beIN SPORTS MAX 2'])
  // A row that is not whole is left out.
  assert.deepEqual(readRights(JSON.stringify({ 'super-lig': { '2026-27': { holders: [], source: 'x', seen: '2026-12-01' }, '2027-28': { holders: ['Kuzey TV'] } }, nba: 5 })), [])
  assert.deepEqual(readRights('[]'), [])
  // The demo list has a channel of the first name and only other numbers of the second.
  const holders = rightsHolders(demoList(), 'la-liga', '2026-27')
  assert.deepEqual([holders?.channels.map((c) => c.id), holders?.missing], [['s-sport'], ['S Sport Plus']])
})

test('an event the guide names on a channel the list does not have: likely channels from the rights table, or no channel known', async () => {
  const f = folder()
  const xml = (title: string) => `<tv><channel id="yabanci"><display-name>YABANCI SPOR</display-name></channel>
<programme start="20261224200000 +0300" stop="20261224220000 +0300" channel="yabanci"><title>${title}</title><desc></desc></programme>
<programme start="20261224200000 +0300" stop="20261224220000 +0300" channel="zirve1"><title>EUROLEAGUE (26-27) 16. HAFTA KUZEY BASKET - GUNEY KOLEJI / Canlı</title><desc></desc></programme></tv>`
  let guide = xml('SUPER LIG (26-27) 16. HAFTA KUZEYSPOR - GUNEY FK / Canlı')
  const table: RightsRow[] = [{ competition: 'super-lig', season: '2026-27', holders: ['Kuzey TV', 'Güney Akış'], source: 'invented for the test', seen: '2026-12-01' }]
  const today = new Today({ file: f.file, catalog: smallList(), fetchGuide: async () => guide, now: () => MIDDAY, rights: table })
  const view = await today.view()
  assert.deepEqual(view.events.map((e) => [label(e), e.channels.map((c) => `${c.name}:${c.certainty}`), e.notInList]), [
    // Same start: the owner's sport order puts the Süper Lig first.
    ['Kuzeyspor - Guney FK', ['Kuzey TV:likely'], ['Güney Akış']],
    ['Kuzey Basket - Guney Koleji', ['Zirve Spor 1:guide'], []],
  ])
  // A competition the table does not know: shown with no channel ("Kanal belli değil"), and the
  // household can still pick one.
  guide = xml('SERIE A (26-27) 16. HAFTA KUZEYSPOR - GUNEY FK / Canlı')
  today.reset()
  const unknown = await today.view()
  assert.deepEqual(unknown.events.map((e) => [label(e), e.channels, e.notInList]), [
    ['Kuzey Basket - Guney Koleji', [{ channelId: 'zirve-spor-1', name: 'Zirve Spor 1', certainty: 'guide' }], []],
    ['Kuzeyspor - Guney FK', [], []],
  ])
  assert.deepEqual(today.choose(unknown.events[1].id, 'kuzey-tv'), { ok: true, chosen: { channelId: 'kuzey-tv', name: 'Kuzey TV' } })
  f.done()
})

test('a rights holder whose own guide shows another programme then is not a likely channel; a placeholder guide is empty', async () => {
  const f = folder()
  const catalog = new Catalog()
  catalog.load({
    syncedAt: 1,
    live: [[1, 'KUZEY TV HD', 'kuzeytv'], [2, 'KUZEY TV MAX HD', 'kuzeymax'], [3, 'KUZEY TV EXTRA HD', 'kuzeyextra']].map(([id, name, epgId]) => ({ id: id as number, name: name as string, group: 'SPOR', groupId: '1', logo: '', epgId: epgId as string })),
    movies: [], series: [], groups: [{ id: '1', kind: 'live', name: 'SPOR' }],
  })
  const table: RightsRow[] = [{ competition: 'super-lig', season: '2026-27', holders: ['Kuzey TV', 'Kuzey TV Max', 'Kuzey TV Extra'], source: 'invented for the test', seen: '2026-12-01' }]
  const guide = guideOf({ yabanci: 'YABANCI SPOR', kuzeytv: 'KUZEY TV', kuzeymax: 'KUZEY TV MAX', kuzeyextra: 'KUZEY TV EXTRA' }, [
    ['yabanci', at(D1, 20), 105, 'SUPER LIG (26-27) 16. HAFTA KUZEYSPOR - GUNEY FK / Canlı', 'Kuzeyspor - Güney FK'],
    // Busy: another match from 19:30.
    ['kuzeytv', at(D1, 19, 30), 120, 'SUPER LIG (26-27) 16. HAFTA DERE SPOR - ORMAN FK / Canlı', 'Dere Spor - Orman FK'],
    // Placeholders: rows titled with the channel's own name, and one seven-hour row.
    ['kuzeymax', at(D1, 18), 120, 'Kuzey TV Max'], ['kuzeymax', at(D1, 20), 120, 'Kuzey TV Max'],
    ['kuzeyextra', at(D1, 17), 420, 'Gece Kuşağı'],
  ])
  const today = new Today({ file: f.file, catalog, fetchGuide: async () => guide, now: () => MIDDAY, rights: table })
  const event = (await today.view()).events.find((e) => e.sides?.home === 'Kuzeyspor')
  assert.deepEqual(event?.channels.map((c) => `${c.name}:${c.certainty}`), ['Kuzey TV Max:likely', 'Kuzey TV Extra:likely'])
  f.done()
})

test('a rights holder is not busy in its guide\'s evening hole, even when its last row before the hole runs on to midnight', async () => {
  const f = folder()
  const catalog = new Catalog()
  catalog.load({
    syncedAt: 1,
    live: [[1, 'KUZEY SPOR HD', 'kspor'], [2, 'KUZEY SPOR 2 HD', 'kspor2']].map(([id, name, epgId]) => ({ id: id as number, name: name as string, group: 'SPOR', groupId: '1', logo: '', epgId: epgId as string })),
    movies: [], series: [], groups: [{ id: '1', kind: 'live', name: 'SPOR' }],
  })
  const table: RightsRow[] = [{ competition: 'super-lig', season: '2026-27', holders: ['Kuzey Spor', 'Kuzey Spor 2'], source: 'invented for the test', seen: '2026-12-01' }]
  const replay = 'SUPER LIG (26-27) 15. HAFTA DERE SPOR - ORMAN FK - BANT -'
  const rows: Array<[string, number, number, string, string?]> = []
  for (const date of [D1, D2]) {
    // The holders' guides have nothing starting 20:00-23:59, like a whole family of real ones. Kuzey
    // Spor's last row before the hole is a replay the guide runs on to midnight; Kuzey Spor 2's ends at 19:00.
    rows.push(...hourly('kspor', date, 0, 19), ['kspor', at(date, 19, 15), 285, replay])
    rows.push(...hourly('kspor2', date, 0, 10), ['kspor2', at(date, 10), 105, replay], ...hourly('kspor2', date, 12, 19))
    // A channel the list does not have, with something starting every hour.
    rows.push(...hourly('yabanci', date, 0, 24))
  }
  rows.push(['kspor', at('2026-12-26', 0), 60, 'Kuzey Saati'], ['kspor2', at('2026-12-26', 0), 60, 'Kuzey Saati'])
  rows.push(['yabanci', at(D1, 19, 30), 105, 'SUPER LIG (26-27) 16. HAFTA DOGUSPOR - BATI FK / Canlı', 'Doğuspor - Batı FK'])
  rows.push(['yabanci', at(D1, 21), 105, 'SUPER LIG (26-27) 16. HAFTA KUZEYSPOR - GUNEY FK / Canlı', 'Kuzeyspor - Güney FK'])
  const guide = guideOf({ yabanci: 'YABANCI SPOR', kspor: 'KUZEY SPOR', kspor2: 'KUZEY SPOR 2' }, rows)
  const today = new Today({ file: f.file, catalog, fetchGuide: async () => guide, now: () => MIDDAY, rights: table })
  const view = await today.view()
  assert.deepEqual(view.guide.holes.map((h) => `${h.name} ${h.from}-${h.to}`), ['Kuzey Spor 20:00-24:00', 'Kuzey Spor 2 19:00-24:00'])
  assert.deepEqual(view.events.map((e) => [label(e), e.channels.map((c) => `${c.name}:${c.certainty}`)]), [
    // 19:30: Kuzey Spor shows its replay then, before its hole; Kuzey Spor 2's guide is empty.
    ['Doğuspor - Batı FK', ['Kuzey Spor 2:likely']],
    // 21:00, in the hole: the row running on to midnight says nothing about that hour.
    ['Kuzeyspor - Güney FK', ['Kuzey Spor:likely', 'Kuzey Spor 2:likely']],
  ])
  f.done()
})

test('a hole forgives only a row the guide runs on to its end: a row that ends in it, a live match, a long programme are on', async () => {
  const catalog = new Catalog()
  catalog.load({
    syncedAt: 1,
    live: [[1, 'KUZEY SPOR HD', 'kspor']].map(([id, name, epgId]) => ({ id: id as number, name: name as string, group: 'SPOR', groupId: '1', logo: '', epgId: epgId as string })),
    movies: [], series: [], groups: [{ id: '1', kind: 'live', name: 'SPOR' }],
  })
  const table: RightsRow[] = [{ competition: 'super-lig', season: '2026-27', holders: ['Kuzey Spor'], source: 'invented for the test', seen: '2026-12-01' }]
  const match = (hour: number, minute: number, home: string) =>
    ['yabanci', at(D1, hour, minute), 105, `SUPER LIG (26-27) 16. HAFTA ${home.toUpperCase()} - TEPE FK / Canlı`, `${home} - Tepe FK`] as [string, number, number, string, string]
  const likely = async (rows: Array<[string, number, number, string, string?]>) => {
    const f = folder()
    const today = new Today({ file: f.file, catalog, fetchGuide: async () => guideOf({ yabanci: 'YABANCI SPOR', kspor: 'KUZEY SPOR' }, rows), now: () => MIDDAY, rights: table })
    const view = await today.view()
    f.done()
    return {
      holes: view.guide.holes.map((h) => `${h.name} ${h.from}-${h.to}`),
      events: view.events.map((e) => [localClock(e.start), e.channels.map((c) => `${c.name}:${c.certainty}`).join(',')]),
    }
  }
  // The holder's guide has nothing starting 20:00-23:59; its live match from 19:50 runs to 21:50,
  // inside the hole. A match elsewhere at 21:00 is not likely on it: it is showing its own.
  {
    const rows: Array<[string, number, number, string, string?]> = []
    for (const date of [D1, D2]) rows.push(...hourly('kspor', date, 0, 19), ...hourly('yabanci', date, 0, 24))
    rows.push(['kspor', at(D1, 19, 50), 120, 'SUPER LIG (26-27) 16. HAFTA DOGUSPOR - BATI FK / Canlı', 'Doğuspor - Batı FK'], ['kspor', at(D2, 19), 60, 'Kuzey Saati'])
    rows.push(['kspor', at('2026-12-26', 0), 60, 'Kuzey Saati'], match(21, 0, 'Kuzeyspor'))
    assert.deepEqual(await likely(rows), {
      holes: ['Kuzey Spor 20:00-24:00'],
      events: [['19:50', 'Kuzey Spor:guide'], ['21:00', '']],
    })
  }
  // The same hole, but the row before it is a replay from 19:00 that ends at 20:15: on until then, so
  // a match at 19:50 is not likely there; one at 21:00 is.
  {
    const rows: Array<[string, number, number, string, string?]> = []
    for (const date of [D1, D2]) rows.push(...hourly('kspor', date, 0, 19), ['kspor', at(date, 19), 75, 'SUPER LIG (26-27) 15. HAFTA DERE SPOR - ORMAN FK - BANT -'], ...hourly('yabanci', date, 0, 24))
    rows.push(['kspor', at('2026-12-26', 0), 60, 'Kuzey Saati'], match(19, 50, 'Doguspor'), match(21, 0, 'Kuzeyspor'))
    assert.deepEqual(await likely(rows), {
      holes: ['Kuzey Spor 20:00-24:00'],
      events: [['19:50', ''], ['21:00', 'Kuzey Spor:likely']],
    })
  }
  // A real four-hour programme every evening from 19:00, then an hour-long bulletin at 23:00. Nothing
  // starts 20:00-22:59, but the guide leaves nothing out: no hole is shown, and the holder is busy all
  // evening.
  {
    const rows: Array<[string, number, number, string, string?]> = []
    for (const date of [D1, D2]) rows.push(...hourly('kspor', date, 0, 19), ['kspor', at(date, 19), 240, 'Kuzey Akşam Kuşağı'], ['kspor', at(date, 23), 60, 'Kuzey Bülteni'], ...hourly('yabanci', date, 0, 24))
    rows.push(['kspor', at('2026-12-26', 0), 60, 'Kuzey Saati'], match(20, 0, 'Batispor'), match(21, 0, 'Kuzeyspor'), match(22, 30, 'Guneyspor'))
    assert.deepEqual(await likely(rows), {
      holes: [],
      events: [['20:00', ''], ['21:00', ''], ['22:30', '']],
    })
  }
})

test('the seam: an outside fixture joins the guide event with the same competition and sides, starting within 15 minutes', () => {
  const start = istanbul('2026-12-24', 20, 0)
  const guide = [
    { id: 'g1', competition: { key: 'super-lig' }, sides: { home: 'Kuzeyspor', away: 'Güney FK' }, title: null, start },
    { id: 'g2', competition: { key: 'formula-1' }, sides: null, title: 'Kuzey Denizi Grand Prix', start },
    { id: 'g3', competition: { key: 'super-lig' }, sides: { home: 'Dere Spor', away: 'Orman FK' }, title: null, start: start + 2 * HOUR },
  ]
  const outside = (ref: string, competition: string, sides: OutsideEvent['sides'], minutes: number, title: string | null = null): OutsideEvent => ({ ref, kind: sides ? 'match' : 'race', competition, sides, names: null, title, start: start + minutes * MINUTE, stop: start + (minutes + 120) * MINUTE, status: 'pre', score: null })
  const { pairs, alone } = joinOutside(guide, [
    outside('o1', 'super-lig', { home: 'KUZEYSPOR', away: 'Güney' }, 10),
    outside('o2', 'formula-1', null, -15, 'Kuzey Denizi Grand Prix'),
    outside('o3', 'super-lig', { home: 'Dere Spor', away: 'Orman FK' }, 16),
    outside('o4', 'premier-league', { home: 'Kuzeyspor', away: 'Güney FK' }, 0),
  ])
  assert.deepEqual(pairs.map((p) => [p.outside.ref, p.guide.id]), [['o2', 'g2'], ['o1', 'g1']])
  assert.deepEqual(alone.map((o) => o.ref), ['o4', 'o3'])
})
