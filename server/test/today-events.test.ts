// From guide programmes to events: the three grammars real guides use, the rules for pairs without a
// mark, replays, one event on two channels, stable ids, and holes in a guide. Every team, place and
// channel is invented; competition names and marker words are the real ones.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { findCompetition } from '../src/today/competitions.ts'
import { type GuideEvent, readProgramme, recognize, sameSide, splitPair, sportChannels, stripMarkers } from '../src/today/events.ts'
import { findHoles } from '../src/today/holes.ts'
import { istanbul } from '../src/today/time.ts'
import type { Programme } from '../src/today/xmltv.ts'

const DAY = '2026-12-24'
const NEXT = '2026-12-25'

/** A programme on `channel` starting at an Istanbul time, `minutes` long. */
function p(channel: string, date: string, hour: number, minute: number, minutes: number, title: string, desc = ''): Programme {
  const start = istanbul(date, hour, minute)
  return { channel, start, stop: start + minutes * 60_000, title, desc }
}

// Channels named as panels name them: the family, a general sports channel, a multi-sport one, a film channel.
const names = new Map<string, string[]>([
  ['zirve1', ['ZIRVE SPOR 1']], ['zirve2', ['ZIRVE SPOR 2']], ['zirve3', ['ZIRVE SPOR 3']], ['zirvehaber', ['ZIRVE SPOR HABER']],
  ['atlas', ['ATLAS SPOR']], ['plus', ['ATLAS SPOR PLUS 1']], ['film', ['MAVI DENIZ']],
])
const read = (programmes: Programme[], history?: Map<string, number>) => recognize(programmes, { channelNames: names, history, explain: true })
const only = (events: GuideEvent[]): GuideEvent => {
  assert.equal(events.length, 1, JSON.stringify(events.map((e) => e.id)))
  return events[0]
}

test('the broadcaster family: league, season mark, week, pair and mark in the title, the nicer pair in the description', () => {
  const r = read([
    p('zirve1', DAY, 19, 0, 120, 'SUPER LIG (26-27) 16. HAFTA KUZEYSPOR - GUNEY FK / Canlı', 'Kuzeyspor - Güney FK'),
    p('zirve2', DAY, 20, 0, 120, 'BSL (26-27) 13.Hafta Toprak Basket - Kumsal Koleji / Canlı', 'Toprak Basket - Kumsal Koleji'),
    p('zirve3', DAY, 17, 0, 120, 'PREMIER LEAGUE (26-27) 18. HAFTA NORTHBRIDGE - WESTHAVEN - CANLI', ''),
  ])
  assert.equal(r.events.length, 3)
  const [prem, lig, bsl] = r.events
  assert.deepEqual([lig.competition, lig.sides, lig.round, lig.season, lig.liveMark, lig.kind], [{ key: 'super-lig', name: 'Süper Lig' }, { home: 'Kuzeyspor', away: 'Güney FK' }, '16. Hafta', '2026-27', 'live', 'match'])
  assert.deepEqual([bsl.competition?.key, bsl.sides, bsl.round], ['bsl', { home: 'Toprak Basket', away: 'Kumsal Koleji' }, '13. Hafta'])
  // No description: capitals are calmed.
  assert.deepEqual([prem.competition?.key, prem.sides, prem.round], ['premier-league', { home: 'Northbridge', away: 'Westhaven' }, '18. Hafta'])
  assert.equal(lig.id, 'super-lig.kuzeyspor.guney.2026-12-24')
})

test('a replay ("- BANT -", "/ Bant") goes to the event it repeats and is never an event itself', () => {
  const r = read([
    p('zirve1', DAY, 21, 0, 120, 'Coupe De France (26-27) Son 64 - Mont-Kuzey Ovası - Dere FC / Canlı', 'Mont-Kuzey Ovası - Dere FC'),
    p('zirve2', NEXT, 2, 0, 120, 'Coupe De France (26-27) Son 64 - MONT-KUZEY OVASI - DERE FC / Bant'),
    p('zirvehaber', NEXT, 9, 0, 120, 'COUPE DE FRANCE (26-27) SON 64 MONT-KUZEY OVASI - DERE FC - BANT -'),
    // A replay of a match played before the guide starts.
    p('zirve3', DAY, 8, 0, 120, 'SUPER LIG (26-27) 15. HAFTA DERE SPOR - ORMAN FK - BANT -'),
  ])
  const e = only(r.events)
  assert.deepEqual([e.competition?.key, e.round, e.sides], ['coupe-de-france', 'Son 64', { home: 'Mont-Kuzey Ovası', away: 'Dere FC' }])
  assert.deepEqual(e.replays.map((x) => x.channel), ['zirve2', 'zirvehaber'])
  assert.equal(r.rejected.replay, 2)
  assert.equal(r.rejected['replay-without-event'], 1)
})

test('summaries, studio shows and pre-match shows on the same channels are not events', () => {
  const r = read([
    p('zirve1', DAY, 10, 0, 60, 'SUPER LIG (26-27) 16. HAFTA ÖZETLER'),
    p('zirve1', DAY, 11, 0, 55, 'BSL (26-27) MAÇ ÖNÜ / Canlı'),
    p('zirve1', DAY, 12, 0, 55, 'Spor Manşet 55 DK / Canlı'),
    p('zirve1', DAY, 13, 0, 60, 'SUPER LIG (26-27) 16. HAFTA KUZEYSPOR - GUNEY FK RAPORU'),
    p('zirve2', DAY, 14, 0, 60, 'Kuzeyspor - Güney FK Maçın Ardından'),
    p('zirve2', DAY, 15, 0, 60, 'Haftanın Golleri'),
    p('zirve2', DAY, 16, 0, 60, 'Kuzey Gecesi / Canlı'),
  ])
  assert.deepEqual(r.events, [])
  assert.equal(r.rejected.magazine, 6)
  assert.equal(r.rejected['studio-live'], 1)
})

test('the general sports channel: a bare pair, the competition named in a sentence, no marks', () => {
  const desc = "Ziraat Türkiye Kupası 5. Eleme Turu'nda Yaylaspor, Boğaz Gençlik'i konuk ediyor."
  const r = read([
    p('atlas', DAY, 13, 0, 115, 'Yaylaspor - Boğaz Gençlik', desc),
    // The same pair again in the evening: a repeat.
    p('atlas', DAY, 18, 0, 115, 'Yaylaspor - Boğaz Gençlik', desc),
  ])
  const e = only(r.events)
  assert.deepEqual([e.competition?.key, e.round, e.liveMark, e.sides], ['turkiye-kupasi', '5. Eleme Turu', 'none', { home: 'Yaylaspor', away: 'Boğaz Gençlik' }])
  assert.equal(e.replays.length, 1)
  assert.equal(r.rejected.replay, 1)
})

test('an unmarked pair must pass every rule: not at night, backed up, long enough, not already shown', () => {
  const sentence = 'Kupada heyecan: iki takım karşı karşıya.'
  const cases: Array<[Programme, string]> = [
    [p('atlas', NEXT, 2, 0, 110, 'Kuzeyspor - Güney FK', sentence), 'unmarked-night'],
    [p('atlas', DAY, 14, 0, 110, 'Kuzey Yıldızları - Güney Rüzgarı', 'Bir belgesel.'), 'unmarked-uncorroborated'],
    [p('atlas', DAY, 16, 0, 25, 'Dere Spor - Orman FK', sentence), 'unmarked-short'],
    [p('atlas', DAY, 18, 0, 60, 'Golf Masters Turu', ''), 'no-event'],
    [p('film', DAY, 21, 0, 120, 'Kayıp Şehir - Dönüş', 'Macera filmi. Kahramanlar karşı karşıya.'), 'not-sport-channel'],
    [p('atlas', DAY, 11, 0, 110, 'Formula 1 Kuzey Denizi GP', ''), 'single-title-unmarked'],
  ]
  for (const [programme, reason] of cases) {
    const r = read([programme])
    assert.deepEqual(r.events, [], programme.title)
    assert.deepEqual(r.decisions?.map((d) => d.outcome), [reason], programme.title)
  }
  // The same pair with a sentence naming both sides is backed up.
  const backed = read([p('atlas', DAY, 14, 0, 110, 'Kuzey Yıldızları - Güney Rüzgarı', 'Kuzey Yıldızları bu akşam Güney Rüzgarı ile oynuyor.')])
  assert.equal(backed.events.length, 1)
})

test('a competition named in the title does not back up an unmarked pair on its own', () => {
  // A pair with only the competition or a season mark before it is not backed up; the rest of a
  // title split at its dash before a kind of programme is no pair at all.
  for (const title of ['Süper Lig Kuzeyspor - Güney FK', 'SUPER LIG (26-27) KUZEYSPOR - GUNEY FK']) {
    assert.deepEqual(outcomes(read([p('atlas', DAY, 15, 0, 110, title)])), ['unmarked-uncorroborated'], title)
  }
  for (const title of ['Süper Lig Kuzeyspor - Basın Toplantısı', 'NBA Kuzey Kurtları - Tanıtım Filmi']) {
    assert.deepEqual(outcomes(read([p('atlas', DAY, 15, 0, 110, title)])), ['no-event'], title)
  }
  // More backs it up: a week or stage in the title (the broadcaster family's rows), or a description
  // that is the pair, names both sides, names the competition or the round, or says it is a match.
  const cases: Array<[string, string]> = [
    ['SUPER LIG (26-27) 17. HAFTA KUZEYSPOR - GUNEY FK', ''],
    ['Süper Lig 17. Hafta Kuzeyspor - Güney FK', ''],
    ['Süper Lig Kuzeyspor - Güney FK', 'Kuzeyspor - Güney FK'],
    ['Süper Lig Kuzeyspor - Güney FK', 'Kuzeyspor bu akşam sahasında Güney FK ile oynuyor.'],
    ['Süper Lig Kuzeyspor - Güney FK', 'Ziraat Türkiye Kupası heyecanı sürüyor.'],
    ['Süper Lig Kuzeyspor - Güney FK', 'Ligin 17. haftası.'],
    ['Süper Lig Kuzeyspor - Güney FK', 'Ligin zirvesinde büyük maç.'],
  ]
  for (const [title, desc] of cases) {
    const e = only(read([p('atlas', DAY, 15, 0, 110, title, desc)]).events)
    assert.equal(e.liveMark, 'none', `${title} | ${desc}`)
    assert.match(`${e.sides?.home} | ${e.sides?.away}`, /^Kuzeyspor \| G[üu]ney FK$/, `${title} | ${desc}`)
  }
})

test('a side must be a team: the kind of programme after the dash, or a side the description writes as an ordinary phrase, is none', () => {
  // The part after the dash names the kind of programme (a press conference, a promo film, a camp
  // diary): no pair, marked live or not, with or without a competition, week or season mark before it.
  for (const text of ['Kuzeyspor - Basın Toplantısı', 'Kuzey Kurtları - Tanıtım Filmi', 'Kuzey City - Kamp Günlüğü', 'Kuzeyspor - Tanıtım']) {
    assert.equal(splitPair(text), null, text)
  }
  // A word that also writes a round, or ends a team's name, is no kind of programme: a live pair stays
  // a pair. (A race title's lap is a part of the race by the race grammar, not by this list.)
  assert.deepEqual(splitPair('Kuzey Gala - Güney FK'), { home: 'Kuzey Gala', away: 'Güney FK' })
  assert.deepEqual(read([p('atlas', DAY, 15, 0, 60, 'F1 Kuzeyland GP - Pist Turu')]).events, [])
  for (const title of [
    'Süper Lig Kuzeyspor - Basın Toplantısı / Canlı', 'NBA Kuzey Kurtları - Tanıtım Filmi / Canlı', 'Kuzeyspor - Basın Toplantısı - CANLI',
    'Premier League Kuzey City - Kamp Günlüğü / Canlı', 'Süper Lig 17. Hafta Kuzeyspor - Basın Toplantısı', 'SUPER LIG (26-27) 17. HAFTA KUZEYSPOR - BASIN TOPLANTISI',
  ]) {
    assert.deepEqual(read([p('atlas', DAY, 15, 0, 60, title)]).events, [], title)
  }
  // The same rows with an ordinary description, unmarked.
  for (const [title, desc] of [
    ['Süper Lig Kuzeyspor - Basın Toplantısı', 'Kuzeyspor Teknik Direktörü, Güney FK maçı öncesi açıklama yapıyor.'],
    ['Süper Lig Kuzeyspor - Basın Toplantısı', 'Kuzeyspor teknik direktörünün basın toplantısı.'],
    ['NBA Kuzey Kurtları - Tanıtım Filmi', 'Kuzey Kurtları yeni sezon tanıtım filmi.'],
    ['Süper Lig Kuzeyspor - Basın Toplantısı', "Süper Lig'in 17. haftası öncesi Kuzeyspor'da basın toplantısı."],
    ['Kuzeyspor - Basın Toplantısı', 'Güney FK maçı öncesi Kuzeyspor cephesinden açıklamalar.'],
    ['Premier League Kuzey City - Kamp Günlüğü', 'Kuzey City kamp günlüğü.'],
  ]) {
    assert.deepEqual(read([p('atlas', DAY, 15, 0, 60, title, desc)]).events, [], `${title} | ${desc}`)
  }
  // A kind of programme no rule knows by name, unmarked: the description writes one side as a name and
  // the other in small letters, as an ordinary phrase. No pair. (Marked live it is read as a pair: a
  // known limit of reading the guide alone.)
  assert.deepEqual(read([p('atlas', DAY, 15, 0, 110, 'Kuzeyspor - Kulüp Gecesi', "Kuzeyspor'un kulüp gecesi bu akşam canlı yayında.")]).events, [])
  // Marked live, a pair stays a pair whatever the description writes in small letters.
  assert.equal(only(read([p('atlas', DAY, 15, 0, 60, 'Kuzeyspor - Güney FK / Canlı', 'Kuzeyspor güney tribününü doldurdu.')]).events).liveMark, 'live')
  // A description that names only one of the two sides is about that club, not about a match of the
  // pair: a match word in it backs nothing. A week or stage in the title still backs the pair up.
  assert.deepEqual(outcomes(read([p('atlas', DAY, 15, 0, 110, 'Kuzeyspor - Kulüp Gecesi', 'Güney FK maçı için Kuzeyspor taraftarları bir araya geliyor.')])), ['unmarked-uncorroborated'])
  assert.equal(only(read([p('atlas', DAY, 15, 0, 110, 'SUPER LIG (26-27) 17. HAFTA KUZEYSPOR - GUNEY FK', 'Kuzeyspor evinde üç puan arıyor.')]).events).round, '17. Hafta')
  // Real pairs stay pairs: both sides written as names, or neither named at all.
  for (const [title, desc] of [
    ['Süper Lig Kuzeyspor - Güney FK', "Kuzeyspor'un konuğu Güney FK."],
    ['NBA Kuzey Kurtları - Güney Boğaları', 'Normal sezonda iki takım karşı karşıya.'],
    ['Kuzeyspor - Güney FK', "Ziraat Türkiye Kupası 5. Eleme Turu'nda Kuzeyspor, sahasında Güney FK'yı ağırlıyor."],
    ['Kuzeyspor - Güney FK', 'Kuzeyspor, güney deplasmanında Güney FK ile karşılaşıyor.'],
  ]) {
    assert.equal(only(read([p('atlas', DAY, 15, 0, 110, title, desc)]).events).liveMark, 'none', `${title} | ${desc}`)
  }
  assert.equal(only(read([p('atlas', DAY, 15, 0, 110, 'Kuzeyspor - Güney FK / Canlı', 'Kuzeyspor evinde kritik maça çıkıyor.')]).events).liveMark, 'live')
})

test('an unmarked airing is no event when the guide marks another airing of the pair live, or an earlier fetch saw it', () => {
  const live = p('zirve1', DAY, 20, 0, 120, 'SUPER LIG (26-27) 16. HAFTA KUZEYSPOR - GUNEY FK / Canlı', 'Kuzeyspor - Güney FK')
  const r = read([live, p('atlas', DAY, 20, 5, 120, 'Kuzeyspor - Güney FK', 'Süper Lig maçı.')])
  assert.equal(only(r.events).channels.join(), 'zirve1')
  assert.equal(r.rejected['unmarked-has-live-airing'], 1)
  // The same two clubs live in the league while an unmarked row names a cup round: they play one match
  // at a time, so the unmarked row is that match on another channel, never a second event.
  const cup = read([live, p('atlas', DAY, 20, 20, 110, 'Kuzeyspor - Güney FK', "Ziraat Türkiye Kupası 5. Eleme Turu'nda Kuzeyspor, Güney FK'yı konuk ediyor.")])
  assert.equal(only(cup.events).liveMark, 'live')
  assert.equal(cup.rejected['unmarked-has-live-airing'], 1)

  const pair = p('atlas', DAY, 20, 0, 115, 'Dere Spor - Orman FK', 'Süper Lig maçı.')
  const key = 'dere-spor.orman'
  // Seen two hours before in an earlier guide: this airing is a replay.
  assert.deepEqual(read([pair], new Map([[key, pair.start - 2 * 3600_000]])).events, [])
  // Seen at nearly the same time (the provider moved it): still the event.
  assert.equal(read([pair], new Map([[key, pair.start - 10 * 60_000]])).events.length, 1)
})

test('the multi-sport grammar: the event in the title, the stage and the mark in the description', () => {
  const r = read([
    p('plus', DAY, 15, 35, 90, 'Kayaklı Koşu Dünya Kupası', 'Kadınlar 10 km, Karlıtepe (Canlı)'),
    p('plus', DAY, 22, 0, 90, 'Kayaklı Koşu Dünya Kupası', 'Kadınlar 10 km, Karlıtepe (Tekrar)'),
    p('plus', DAY, 18, 0, 120, 'Formula 1 Kuzey Denizi Grand Prix', 'Sıralama (Canlı)'),
    p('plus', NEXT, 1, 0, 180, 'ATP Finals', 'Tekler, Kuzeyov - Güneyev (Canlı)'),
    p('plus', DAY, 12, 0, 60, 'Kayak Atlama', 'Erkekler, Karlıtepe'),
  ])
  assert.deepEqual(r.events.map((e) => [e.kind, e.competition?.key ?? null, e.title, e.sides, e.round]), [
    ['other', null, 'Kayaklı Koşu Dünya Kupası', null, 'Kadınlar 10 km, Karlıtepe'],
    ['race', 'formula-1', 'Kuzey Denizi Grand Prix', null, 'Sıralama'],
    ['tennis', 'atp', 'ATP Finals', { home: 'Kuzeyov', away: 'Güneyev' }, 'Tekler'],
  ])
  assert.equal(r.events[0].replays.length, 1)
  assert.equal(r.events[0].id, 'x.kayakli-kosu-dunya-kupasi.kadinlar-10-km-karlitepe.2026-12-24')
  assert.equal(r.events[1].id, 'formula-1.kuzey-denizi-grand-prix.siralama.2026-12-24')
})

test('one event on two channels at once is one event with both channels', () => {
  const title = 'BSL (26-27) 13.Hafta Toprak Basket - Kumsal Koleji / Canlı'
  const r = read([
    p('zirvehaber', DAY, 19, 0, 180, 'BSL (26-27) 13.Hafta TOPRAK BASKET - KUMSAL KOLEJI / Canlı'),
    p('zirve2', DAY, 19, 0, 180, title, 'Toprak Basket - Kumsal Koleji'),
  ])
  const e = only(r.events)
  assert.deepEqual(e.channels, ['zirve2', 'zirvehaber'])
  assert.deepEqual(e.sides, { home: 'Toprak Basket', away: 'Kumsal Koleji' })
  assert.equal(r.rejected.simulcast, 1)
})

test('the two halves around a half-time show are one airing', () => {
  const desc = 'Türkiye Kupası maçı.'
  const r = read([
    p('atlas', DAY, 17, 0, 55, 'Kuzey Kadın - Güney Kadın', desc),
    p('atlas', DAY, 17, 55, 15, 'Devre Arası'),
    p('atlas', DAY, 18, 10, 55, 'Kuzey Kadın - Güney Kadın', desc),
  ])
  const e = only(r.events)
  assert.equal(e.stop - e.start, 125 * 60_000)
  assert.deepEqual(e.replays, [])
  assert.equal(r.rejected['second-half'], 1)
})

test('each half must be as long as a half: two short rows of a pair do not add up to a match', () => {
  const cup = "Ziraat Türkiye Kupası 5. Eleme Turu'nda Kuzeyspor, Güney FK'yı konuk ediyor."
  // Back to back (20 + 20, 30 + 30), or around a short break (25 + 10 + 25).
  for (const [first, gap, second] of [[20, 0, 20], [30, 0, 30], [25, 10, 25]]) {
    const r = read([p('atlas', DAY, 17, 0, first, 'Kuzeyspor - Güney FK', cup), p('atlas', DAY, 17, first + gap, second, 'Kuzeyspor - Güney FK', cup)])
    assert.deepEqual(r.events, [], `${first} + ${gap} + ${second}`)
    assert.equal(r.rejected['second-half'], undefined, `${first} + ${gap} + ${second}`)
  }
  // Two halves of 45 minutes, back to back or around a half-time row, are still one airing.
  for (const gap of [0, 15]) {
    const r = read([p('atlas', DAY, 17, 0, 45, 'Kuzeyspor - Güney FK', cup), p('atlas', DAY, 17, 45 + gap, 45, 'Kuzeyspor - Güney FK', cup)])
    assert.equal(only(r.events).stop, istanbul(DAY, 18, 30 + gap), String(gap))
  }
})

test('ids stay the same across fetches: the casing, the channel and a moved start do not change them; the day does', () => {
  const a = read([p('zirve1', DAY, 20, 0, 120, 'SUPER LIG (26-27) 16. HAFTA KUZEYSPOR - GUNEY FK / Canlı')]).events[0]
  const b = read([p('zirve2', DAY, 20, 30, 120, 'SÜPER LİG (26-27) 16. HAFTA Kuzeyspor - Güney FK / Canlı', 'Kuzeyspor - Güney FK')]).events[0]
  const c = read([p('zirve1', NEXT, 20, 0, 120, 'SUPER LIG (26-27) 16. HAFTA KUZEYSPOR - GUNEY FK / Canlı')]).events[0]
  assert.equal(a.id, b.id)
  assert.notEqual(a.id, c.id)
  assert.equal(c.id, 'super-lig.kuzeyspor.guney.2026-12-25')
})

test('competitions: the longest name wins, another country\'s league is not ours, golf is not tennis', () => {
  assert.equal(findCompetition('Trendyol Süper Lig 16. Hafta')?.entry.key, 'super-lig')
  assert.equal(findCompetition('Türkiye Sigorta Basketbol Süper Ligi')?.entry.key, 'bsl')
  assert.equal(findCompetition('Kadınlar Basketbol Süper Ligi')?.entry.key, 'kbsl')
  assert.equal(findCompetition('Rusya Premier Ligi')?.entry.key, undefined)
  assert.equal(findCompetition('İngiltere Premier Ligi')?.entry.key, 'premier-league')
  assert.equal(findCompetition('ABD Açık golf turnuvası'), null)
  assert.equal(findCompetition('ABD Açık')?.entry.key, 'us-open')
  assert.equal(findCompetition('Basketbol Şampiyonlar Ligi')?.entry.key, 'basketball-champions-league')
})

test('competitions: another country, sport, confederation, gender or tour is not one of the owner\'s', () => {
  const cases: Array<[string, string | undefined]> = [
    ['Yunanistan Süper Ligi', undefined], ['Çin Süper Ligi', undefined], ['Voleybol Süper Ligi', undefined],
    ['Hentbol: Kadınlar Süper Ligi', undefined], ['Kadınlar Süper Ligi', 'womens-super-lig'], ['Kadın Futbol Süper Ligi', 'womens-super-lig'],
    ['Voleybol Türkiye Kupası', undefined], ['Basketbol Türkiye Kupası', undefined],
    ['AFC Şampiyonlar Ligi', undefined], ['CAF Şampiyonlar Ligi', undefined],
    ['Kuveyt Premier Ligi', undefined], ['Premier League Darts', undefined], ['Premier Lig 2', undefined],
    ['Almanya Hentbol Bundesliga', undefined], ['F1 Academy', undefined], ['La Liga F', undefined], ['NBA G League', undefined], ['EuroLeague Women', undefined],
    // A name ruled out takes its words with it: not the football Champions League read from the rest.
    ['Kadınlar EHF Şampiyonlar Ligi', undefined],
    // What they are written next to in the owner's own competitions still works.
    ['Türkiye Süper Ligi', 'super-lig'], ['Premier League 2. Hafta', 'premier-league'], ['Ziraat Türkiye Kupası', 'turkiye-kupasi'],
    ['NBA (26-27)', 'nba'], ['Formula 1 Kuzey Denizi GP', 'formula-1'], ['UEFA Şampiyonlar Ligi', 'champions-league'],
    ['La Liga 2', 'la-liga-2'], ['Hollanda Eredivisie', 'eredivisie'], ['EHF Şampiyonlar Ligi', 'ehf-champions-league'],
  ]
  for (const [text, key] of cases) assert.equal(findCompetition(text)?.entry.key, key, text)
  // Words that rule a competition out count in the description too: "ABD Açık" of golf or snooker is not tennis.
  assert.equal(findCompetition('ABD Açık', 'Golf , 3. Gün (Canlı)'), null)
  for (const [title, desc] of [['ABD Açık', 'Golf , 3. Gün (Canlı)'], ['Avustralya Açık', 'Snooker , Final (Canlı)']]) {
    const r = read([p('plus', DAY, 12, 0, 120, title, desc)])
    assert.ok(r.events.every((e) => e.kind !== 'tennis' && e.competition === null), title)
  }
})

test('pairs and marks are read the way the grammars write them', () => {
  assert.deepEqual(splitPair('Kuzeyspor-Güney FK'), { home: 'Kuzeyspor', away: 'Güney FK' })
  assert.deepEqual(splitPair('Mont-Kuzey Ovası - Dere FC'), { home: 'Mont-Kuzey Ovası', away: 'Dere FC' })
  assert.equal(splitPair('Kuzey-Ovası / Belçika'), null)
  assert.equal(splitPair('A - B - C'), null)
  assert.equal(stripMarkers('KUZEY - GUNEY - BANT -'), 'KUZEY - GUNEY')
  assert.equal(stripMarkers('Kuzey - Güney / Canlı'), 'Kuzey - Güney')
  assert.equal(stripMarkers('Kadınlar 10 km (Tekrar)'), 'Kadınlar 10 km')
  const r = readProgramme(p('zirve1', DAY, 20, 0, 120, 'SUPER LIG (26-27) 16. HAFTA KUZEYSPOR - GUNEY FK - BANT -'), true)
  assert.ok('reading' in r && r.reading.mark === 'replay')
})

test('sports channels: a sports word in a name, or three titles in the family grammar', () => {
  const programmes = [1, 2, 3].map((i) => p('kanal7', DAY, 10 + i, 0, 60, `SUPER LIG (26-27) ${i}. HAFTA KUZEY - GUNEY / Canlı`))
  const sport = sportChannels([...programmes, p('film', DAY, 9, 0, 60, 'Film'), p('tenis.tv', DAY, 9, 0, 60, 'Maç')], new Map([['film', ['MAVI DENIZ']], ['x', ['KUZEY SPORTS']]]))
  assert.deepEqual([...sport].sort(), ['kanal7', 'tenis.tv', 'x'])
})

test('holes: a family channel with nothing starting 20:00-23:59 on any day is reported, an ordinary channel is not', () => {
  const programmes: Programme[] = []
  for (const date of [DAY, NEXT]) {
    for (let h = 0; h < 24; h++) {
      programmes.push(p('busy', date, h, 0, 60, 'Saatlik'))
      if (h < 20) programmes.push(p('family', date, h, 0, 60, 'Program'))
      if (h % 4 === 0) programmes.push(p('blocks', date, h, 0, 240, 'Dört saat'))
    }
  }
  programmes.push(p('family', '2026-12-26', 0, 0, 60, 'Program'))
  assert.deepEqual(findHoles(programmes, new Set(['family', 'busy', 'blocks', 'missing'])), [{ channel: 'family', from: 20, to: 24 }])
  // A run across midnight.
  const night = programmes.filter((x) => x.channel === 'busy' || (x.channel === 'family' && ![22, 23, 0, 1].includes(new Date(x.start + 3 * 3600_000).getUTCHours())))
  assert.deepEqual(findHoles(night, new Set(['family'])), [{ channel: 'family', from: 20, to: 2 }])
})

// --- reading one programme: shows, sessions, tennis, titles ----------------------------------------

const outcomes = (r: ReturnType<typeof read>) => r.decisions!.map((d) => d.outcome.replace(/ \(.*$/, '').replace(/^event .*/, 'event'))

test('Formula 1: magazines are not sessions; session words are whole words of the title; the Grand Prix is the title', () => {
  for (const [title, desc] of [
    ['Formula 1 Sıralama Özeti', ''], ['F1 Yarış Sonrası', ''], ['F1 Yarışa Doğru', ''], ['Formula 1: Sezonun Yarışları', 'Sezonun en iyi yarışları'],
    ['Formula 1 Paddock', 'Hafta sonu yarışlar ve sprint hakkında her şey'], ['F1 Antrenman Analizi', ''],
  ]) {
    const r = read([p('zirve1', NEXT, 15, 0, 60, title, desc)])
    assert.deepEqual(r.events, [], title)
  }
  const r = read([
    p('zirve1', NEXT, 12, 30, 75, 'Formula 1 Kuzeyland GP Antrenman 3'),
    p('zirve1', NEXT, 15, 0, 120, 'Formula 1 Kuzeyland GP Yarışı'),
    p('zirve2', NEXT, 20, 0, 120, 'Formula 1 Kuzeyland GP Yarış (Tekrar)'),
    // No Grand Prix named, no mark: not a session.
    p('zirve2', NEXT, 10, 0, 60, 'Formula 1 Kuzeyland Sıralama'),
    // The multi-sport grammar: the Grand Prix and the session in the description, with the mark.
    p('plus', NEXT, 16, 0, 120, 'Formula 1', 'Güneyland Grand Prix , Yarış (Canlı)'),
  ])
  assert.deepEqual(r.events.map((e) => [e.title, e.round, e.liveMark, e.replays.length]), [
    ['Kuzeyland GP', '3. Antrenman', 'none', 0],
    ['Kuzeyland GP', 'Yarış', 'none', 1],
    ['Güneyland Grand Prix', 'Yarış', 'live', 0],
  ])
  assert.equal(r.rejected['single-title-unmarked'], 1)
})

test('shows about a match are not the match: summary, pre- and post-match, studio, special, classics, news', () => {
  for (const word of ['Maç Özeti', 'MAÇ ÖZETİ', 'Maç Öncesi', 'Maç Sonrası', 'MAC SONRASI', 'Stüdyosu', 'Özel', 'ÖZEL', 'Klasikleri', 'Nostalji', 'Haberler']) {
    const unmarked = read([p('atlas', DAY, 15, 0, 60, `Kuzeyspor - Güney FK ${word}`, 'Kuzeyspor - Güney FK')])
    assert.deepEqual(outcomes(unmarked), ['magazine'], word)
    const live = read([p('zirve1', DAY, 15, 0, 60, `SUPER LIG (26-27) 17. HAFTA KUZEYSPOR - GUNEY FK ${word} / Canlı`, 'Kuzeyspor - Güney FK')])
    assert.deepEqual(outcomes(live), ['magazine'], `${word} / Canlı`)
  }
  // A talk show named after two people, and one whose description talks about the match.
  assert.deepEqual(outcomes(read([p('atlas', DAY, 15, 0, 60, 'Kerem Ay - Ozan Gül Özel', 'Kerem Ay ve Ozan Gül ile özel sohbet.')])), ['magazine'])
  assert.deepEqual(outcomes(read([p('atlas', DAY, 15, 0, 60, 'Kerem Ay - Ozan Gül', 'Kerem Ay ve Ozan Gül haftanın maçını değerlendiriyor.')])), ['unmarked-uncorroborated'])
  assert.deepEqual(outcomes(read([p('atlas', DAY, 18, 0, 50, "Kupa'da Heyecan")])), ['magazine'])
  // The pair only in the description counts only under a title that is nothing but the competition, week and mark.
  assert.deepEqual(outcomes(read([p('zirve2', DAY, 18, 30, 25, 'BSL Maçın Öyküsü / Canlı', 'Kuzey Basket - Güney Koleji')])), ['studio-live'])
  // A club whose name starts like a show word is still a club.
  assert.equal(read([p('zirve1', DAY, 15, 0, 110, 'SUPER LIG (26-27) 17. HAFTA GOLKENT - HABERLI GENCLIK / Canlı')]).events.length, 1)
  // A live pre-match and post-match show around the match do not stretch it.
  const around = read([
    p('zirve1', DAY, 18, 30, 30, 'SUPER LIG (26-27) 17. HAFTA KUZEYSPOR - GUNEY FK Maç Öncesi / Canlı', 'Kuzeyspor - Güney FK'),
    p('zirve1', DAY, 19, 0, 120, 'SUPER LIG (26-27) 17. HAFTA KUZEYSPOR - GUNEY FK / Canlı', 'Kuzeyspor - Güney FK'),
    p('zirve1', DAY, 21, 0, 30, 'SUPER LIG (26-27) 17. HAFTA KUZEYSPOR - GUNEY FK Maç Sonrası / Canlı', 'Kuzeyspor - Güney FK'),
  ])
  assert.deepEqual(around.events.map((e) => [e.start, e.stop]), [[istanbul(DAY, 19, 0), istanbul(DAY, 21, 0)]])
})

test('a race title\'s dash separates the Grand Prix from its session or part, never two sides', () => {
  // Unmarked, on a sports channel, no description.
  const cases: Array<[string, number, string, string | null, string | null]> = [
    // A part that is neither the Grand Prix nor a session: a programme about the race.
    ['Formula 1 Kuzeyland GP - Basın Toplantısı', 60, 'magazine', null, null],
    ['Formula 1 Kuzeyland GP - Pilotlar Geçidi', 60, 'magazine', null, null],
    ['Formula 1 Kuzeyland GP - Pilotlarla Söyleşi', 60, 'magazine', null, null],
    ['F1 Kuzeyland GP - Pist Turu', 60, 'magazine', null, null],
    ['Formula 1 Sezon - Kuzeyland Turu', 60, 'magazine', null, null],
    // The Grand Prix and a session: the session, as written without the dash.
    ['Formula 1 Kuzeyland GP - Yarış', 120, 'event', 'Kuzeyland GP', 'Yarış'],
    ['F1 - Kuzeyland Grand Prix - Sıralama', 60, 'event', 'Kuzeyland Grand Prix', 'Sıralama'],
    ['Formula 1 Kuzeyland GP - 2. Antrenman', 60, 'event', 'Kuzeyland GP', '2. Antrenman'],
    ['Formula 1 - Kuzeyland GP Yarış', 120, 'event', 'Kuzeyland GP', 'Yarış'],
  ]
  for (const [title, minutes, outcome, shown, round] of cases) {
    const r = read([p('zirve1', DAY, 15, 0, minutes, title)])
    assert.deepEqual(outcomes(r), [outcome], title)
    assert.deepEqual(r.events.map((e) => [e.kind, e.sides, e.title, e.round]), shown ? [['race', null, shown, round]] : [], title)
  }
  assert.equal(read([p('zirve1', DAY, 15, 0, 120, 'Formula 1 Kuzeyland GP - Yarış')]).events[0].id, 'formula-1.kuzeyland-gp.yaris.2026-12-24')
  // Live: the race, not a match between the Grand Prix and the session; a live press conference is no race.
  const live = only(read([p('zirve1', DAY, 16, 0, 120, 'Formula 1 Kuzeyland Grand Prix - Yarış - CANLI')]).events)
  assert.deepEqual([live.kind, live.sides, live.title, live.round, live.liveMark, live.id], ['race', null, 'Kuzeyland Grand Prix', 'Yarış', 'live', 'formula-1.kuzeyland-grand-prix.yaris.2026-12-24'])
  assert.deepEqual(outcomes(read([p('zirve1', DAY, 16, 0, 60, 'Formula 1 Kuzeyland GP - Basın Toplantısı / Canlı')])), ['magazine'])
  // The title only the competition, the description the Grand Prix and its session after a dash.
  const desc = only(read([p('plus', DAY, 16, 0, 120, 'Formula 1', 'Kuzeyland Grand Prix - Yarış (Canlı)')]).events)
  assert.deepEqual([desc.kind, desc.sides, desc.title, desc.round, desc.liveMark], ['race', null, 'Kuzeyland Grand Prix', 'Yarış', 'live'])
  // In any title, a side that is only a session, a week or a stage is no side.
  for (const text of ['Kuzey City - Antrenman', 'Kuzeyland GP - 2. Antrenman', 'Çiftler - Final', 'Kuzeyspor - 17. Hafta', 'Tek Erkekler - Yarı Final']) assert.equal(splitPair(text), null, text)
  assert.deepEqual(read([p('zirve1', DAY, 15, 0, 60, 'Premier League Kuzey City - Antrenman / Canlı')]).events, [])
  // A competition, a dash and a programme about it, unmarked: no event, as before this rule.
  for (const title of ['Wimbledon - Kuzeyov Röportajı', 'Wimbledon 2026 - Kuzeyov Belgeseli', 'NBA - Kuzey Kurtları Tanıtım', 'Süper Lig - Kuzey Sohbetleri', 'Premier League - Haftanın Maçı', 'La Liga - Kuzey Derbisi Öyküsü', 'La Liga Sierra CF - Kulüp Belgeseli']) {
    assert.deepEqual(read([p('zirve1', DAY, 15, 0, 60, title)]).events, [], title)
  }
  const tennis = only(read([p('plus', DAY, 15, 0, 180, 'Roland Garros Çiftler - Final / Canlı')]).events)
  assert.deepEqual([tennis.kind, tennis.sides, tennis.title], ['tennis', null, 'Roland Garros Çiftler - Final'])
})

test('"Kayıttan", "Ertelenmiş" and "Arşiv" mark a replay; "Naklen" and "Ertelenen Maç" do not', () => {
  for (const word of ['KAYITTAN', 'KAYİTTAN', 'Kayıttan', 'ERTELENMIS']) {
    const r = read([p('zirve1', DAY, 11, 0, 105, `SUPER LIG (26-27) 17. HAFTA KUZEYSPOR - GUNEY FK - ${word} -`, 'Kuzeyspor - Güney FK')])
    assert.deepEqual(outcomes(r), ['replay-without-event'], word)
  }
  assert.deepEqual(outcomes(read([p('atlas', DAY, 15, 0, 105, 'Doğuspor - Batı FK Kayıttan', 'Süper Lig maçı.')])), ['replay-without-event'])
  assert.deepEqual(outcomes(read([p('plus', DAY, 18, 0, 105, 'Basketbol', 'Kuzey Basket - Güney Koleji , 13. Hafta (Ertelenmiş Yayın)')])), ['replay-without-event'])
  // A description that calls the airing the replay of the match says replay, though no mark word ends it.
  assert.deepEqual(outcomes(read([p('atlas', DAY, 22, 0, 110, 'Kuzeyspor - Güney FK', "Ziraat Türkiye Kupası 5. Eleme Turu'nda oynanan maçın tekrarı.")])), ['replay-without-event'])
  // "Naklen" only says it is broadcast: the pair is read like any unmarked pair.
  assert.deepEqual(read([p('atlas', DAY, 15, 0, 105, 'Kuzeyspor - Güney FK (Naklen)', 'Süper Lig maçı.')]).events.map((e) => [e.sides?.away, e.liveMark]), [['Güney FK', 'none']])
  // A postponed fixture and a part of a match, written in brackets, are the live match.
  for (const part of ['(2. Devre)', '(ERTELENEN MAÇ)']) {
    const r = read([p('zirve1', DAY, 19, 0, 60, `SUPER LIG (26-27) 17. HAFTA KUZEYSPOR - GUNEY FK ${part} / Canlı`, 'Kuzeyspor - Güney FK')])
    assert.deepEqual(r.events.map((e) => [e.sides?.away, e.liveMark]), [['Güney FK', 'live']], part)
  }
  assert.deepEqual(read([p('atlas', DAY, 19, 0, 105, 'Doğuspor - Batı FK [CANLI]')]).events.map((e) => [e.sides?.away, e.liveMark]), [['Batı FK', 'live']])
})

test('tennis counts only with a live mark; classics, magazines and old finals never', () => {
  const cases: Array<[string, string, string]> = [
    ['Wimbledon Klasikleri', '2008 Tek Erkekler Finali , Kuzeyov - Güneyev', 'magazine'],
    ['Roland Garros', 'Unutulmaz Maçlar , Kuzeyova - Güneyova', 'magazine'],
    ['Avustralya Açık', 'Tek Kadınlar Finali , Kuzeyova - Güneyova', 'unmarked-tennis'],
    ['Kortta Bir Gün', '2009 Avustralya Açık finali , Kuzeyov - Güneyev', 'magazine'],
    ['Avustralya Açık 3. Tur Kuzeyova - Güneyova', 'Avustralya Açık', 'unmarked-tennis'],
  ]
  for (const [title, desc, outcome] of cases) assert.deepEqual(outcomes(read([p('plus', DAY, 13, 0, 120, title, desc)])), [outcome], title)
  const live = read([p('plus', DAY, 14, 0, 180, 'Wimbledon', 'Tek Kadınlar 2. Tur , Kuzeyova - Güneyova (Canlı)')])
  assert.deepEqual(live.events.map((e) => [e.kind, e.title, e.sides, e.round]), [['tennis', 'Wimbledon', { home: 'Kuzeyova', away: 'Güneyova' }, 'Tek Kadınlar 2. Tur']])
})

test('a live mark outranks talk words in the description; everyday words in a sentence say nothing', () => {
  // Live races and tennis whose title names the session or the description the pair, and a multi-sport
  // event, whose description has an everyday or a show word.
  const live: Array<[string, string, string, string, string | null, string | null]> = [
    ['Formula 1 Kuzeyland GP Yarış / Canlı', 'Sezonun son yarışı canlı yayında; yarış sonrası özel yorumlarla.', 'race', 'Kuzeyland GP', 'Yarış', null],
    ['Formula 1 Kuzeyland Grand Prix - Yarış - CANLI', 'Pist haberleri ve yarışın tamamı.', 'race', 'Kuzeyland Grand Prix', 'Yarış', null],
    ['Formula 1 Kuzeyland GP Yarış / Canlı', 'Sezonun son yarışı canlı yayında.', 'race', 'Kuzeyland GP', 'Yarış', null],
    ['Formula 1 Kuzeyland GP Sıralama / Canlı', 'Sıralama turları 60 dk boyunca.', 'race', 'Kuzeyland GP', 'Sıralama', null],
    // The pair in a sentence: the sentence ends at its full stop.
    ['Wimbledon / Canlı', 'Erkekler Tek Final, Kuzeyov - Güneyev. Maç öncesi isınma dahil.', 'tennis', 'Wimbledon', 'Erkekler Tek Final', 'Kuzeyov | Güneyev'],
    ['Kayak Atlama', 'Erkekler, Karlıtepe. Canlı yayında özel kameralarla (Canlı)', 'other', 'Kayak Atlama', 'Erkekler, Karlıtepe', null],
  ]
  for (const [title, desc, kind, shown, round, sides] of live) {
    const e = only(read([p('plus', DAY, 16, 0, 120, title, desc)]).events)
    assert.deepEqual([e.kind, e.title, e.round, e.sides && `${e.sides.home} | ${e.sides.away}`, e.liveMark], [kind, shown, round, sides, 'live'], title)
  }
  // Without the mark, the same words still make it a programme about the race; an old year does, marked or not.
  assert.deepEqual(outcomes(read([p('plus', DAY, 16, 0, 120, 'Formula 1 Kuzeyland GP Yarış', 'Yarış sonrası yorumlar ve analiz.')])), ['magazine'])
  assert.deepEqual(outcomes(read([p('plus', DAY, 16, 0, 120, 'Wimbledon / Canlı', '2008 Tek Erkekler Finali , Kuzeyov - Güneyev')])), ['magazine'])

  // An unmarked cup pair: the description names the competition and the round, and words that are
  // everyday in a sentence.
  for (const words of ['ligdeki galibiyet sonrası', 'gol düellosunda', 'zirveye doğru koşan', 'özel formalarıyla', 'yeni transferleriyle']) {
    const desc = `Ziraat Türkiye Kupası 5. Eleme Turu'nda ${words} Kuzeyspor, Güney FK'yı konuk ediyor.`
    const e = only(read([p('atlas', DAY, 15, 0, 110, 'Kuzeyspor - Güney FK', desc)]).events)
    assert.deepEqual([e.competition?.key, e.round, e.liveMark], ['turkiye-kupasi', '5. Eleme Turu', 'none'], words)
  }
  // Everyday words with no competition or round: a sentence naming both sides still backs the pair up.
  assert.equal(read([p('atlas', DAY, 15, 0, 110, 'Kuzeyspor - Güney FK', "Ligdeki galibiyet sonrası Kuzeyspor, Güney FK'yı konuk ediyor.")]).events.length, 1)
  // A competition alone does not outrank a talk show's words, and pre-match words still say talk.
  assert.deepEqual(outcomes(read([p('atlas', DAY, 15, 0, 110, 'Kuzeyspor - Güney FK', 'Ziraat Türkiye Kupası maçını uzmanlar değerlendiriyor.')])), ['unmarked-uncorroborated'])
  assert.deepEqual(outcomes(read([p('atlas', DAY, 15, 0, 110, 'Kuzeyspor - Basın Toplantısı', 'Maç öncesi basın toplantısı, Kuzeyspor teknik heyetiyle.')])), ['no-event'])
})

test('a live mark outranks the chat of a description, never the name of the programme', () => {
  // The multi-sport grammar: the description's first sentence names the programme, so a show word
  // there makes it a show, as in a title, marked live or not.
  for (const [title, desc] of [
    ['Formula 1', 'Kuzeyland Grand Prix , Yarış Öncesi (Canlı)'],
    ['Formula 1', 'Kuzeyland Grand Prix , Yarış Sonrası Değerlendirme (Canlı)'],
    ['Tenis', 'Wimbledon Günlüğü , Özel Program (Canlı)'],
    ['Kış Sporları', 'Haftanın Özeti (Canlı)'],
    ['Kayak', 'Dünya Kupası Magazin Programı (Canlı)'],
    ['Bisiklet', 'Kuzey Turu, Etap Öncesi Stüdyo (Canlı)'],
  ]) {
    assert.deepEqual(outcomes(read([p('plus', DAY, 15, 0, 60, title, desc)])), ['magazine'], desc)
  }
  // A title that names neither a session nor a pair: talk in the description makes it a show, live or not.
  for (const [title, desc] of [
    ['Formula 1 Kuzeyland GP / Canlı', 'Yarış öncesi stüdyo programı, konuklar ve analizler.'],
    ['Formula 1 Kuzeyland GP / Canlı', 'Yarış sonrası pilotlarla röportajlar ve yorumlar.'],
    ['Wimbledon / Canlı', 'Günün özetleri ve analizleri.'],
    ['Kayak Atlama', 'Erkekler, Karlıtepe. Yarış öncesi özel yayın (Canlı)'],
  ]) {
    assert.deepEqual(outcomes(read([p('plus', DAY, 15, 0, 60, title, desc)])), ['magazine'], `${title} | ${desc}`)
  }
  // The race after its live pre-race show keeps its own start and its one id.
  for (const hour of [15, 12]) {
    const race = read([
      p('plus', DAY, hour, 0, 60, 'Formula 1', 'Kuzeyland Grand Prix , Yarış Öncesi (Canlı)'),
      p('plus', DAY, 16, 0, 120, 'Formula 1', 'Kuzeyland Grand Prix , Yarış (Canlı)'),
    ])
    assert.deepEqual(race.events.map((e) => [e.id, e.start, e.stop]), [['formula-1.kuzeyland-grand-prix.yaris.2026-12-24', istanbul(DAY, 16, 0), istanbul(DAY, 18, 0)]], String(hour))
  }
  // Words after the Grand Prix's name that are no session: a programme about the race, not the race.
  for (const title of ['Formula 1 Kuzeyland GP Basın Toplantısı / Canlı', 'Formula 1 Kuzeyland GP Pist Yürüyüşü / Canlı', 'F1 Kuzeyland Grand Prix Pilotlarla Buluşma / Canlı']) {
    assert.deepEqual(outcomes(read([p('plus', DAY, 15, 0, 60, title)])), ['magazine'], title)
  }
  for (const [title, round] of [['Formula 1 Kuzeyland GP / Canlı', null], ['Formula 1 Kuzeyland GP 2026 Yarış / Canlı', 'Yarış'], ["Formula 1 Kuzeyland GP'si Sprint Sıralama / Canlı", 'Sprint Sıralama']] as const) {
    const e = only(read([p('plus', DAY, 15, 0, 120, title)]).events)
    assert.deepEqual([e.kind, e.round, e.liveMark], ['race', round, 'live'], title)
  }
})

test('the title decides that it is a pair: a race named only in the description neither stops it nor names its competition', () => {
  const e = only(read([p('atlas', DAY, 15, 0, 110, 'Kuzeyspor - Güney FK / Canlı', 'Maçın ardından Formula 1 Kuzeyland GP yayını var.')]).events)
  assert.deepEqual([e.kind, e.sides, e.competition, e.liveMark, e.id], ['match', { home: 'Kuzeyspor', away: 'Güney FK' }, null, 'live', 'x.kuzeyspor.guney.2026-12-24'])
  // A tournament named only in the description still makes a pair a tennis match, never counted unmarked.
  const tennis = read([p('plus', DAY, 15, 0, 110, 'Kuzeyov - Güneyev', 'Wimbledon Tek Erkekler 2. Tur maçı.')])
  assert.deepEqual(outcomes(tennis), ['unmarked-tennis'])
})

test('a description that talks about the pair outranks the competition and round it names', () => {
  // Highlights, a panel and a studio, each naming the cup and the round: talk, not the match.
  for (const desc of [
    "Ziraat Türkiye Kupası 5. Eleme Turu'nda oynanan Kuzeyspor - Güney FK maçının özetleri ve analizi.",
    'Ziraat Türkiye Kupası 5. Eleme Turu maçını uzmanlar değerlendiriyor.',
    'Ziraat Türkiye Kupası 5. Eleme Turu maç öncesi stüdyo.',
  ]) {
    assert.deepEqual(outcomes(read([p('atlas', DAY, 22, 0, 60, 'Kuzeyspor - Güney FK', desc)])), ['unmarked-uncorroborated'], desc)
  }
  // A match or race word, however it is inflected, then before, after or towards it: a programme around the match.
  for (const desc of [
    'Güney FK maçı öncesi Kuzeyspor cephesinden açıklamalar.',
    "Kuzeyspor ile Güney FK'nın karşılaşması sonrası teknik direktörler konuşuyor.",
    'Derbi öncesinde Kuzeyspor ve Güney FK kamplarından son durum.',
    'Kuzeyspor ve Güney FK maçın ardından soyunma odasında.',
  ]) {
    assert.deepEqual(outcomes(read([p('atlas', DAY, 15, 0, 60, 'Kuzeyspor - Güney FK', desc)])), ['unmarked-uncorroborated'], desc)
  }
  // A studio titled with the pair an hour before the match on another channel: the studio is no event,
  // and the match is never listed as a replay of it.
  const studio = read([
    p('plus', DAY, 18, 0, 60, 'Kuzeyspor - Güney FK', 'Ziraat Türkiye Kupası 5. Eleme Turu maç öncesi stüdyo.'),
    p('atlas', DAY, 19, 0, 110, 'Kuzeyspor - Güney FK', "Ziraat Türkiye Kupası 5. Eleme Turu'nda Kuzeyspor, Güney FK'yı konuk ediyor."),
  ])
  assert.ok(!studio.events.some((e) => e.start === istanbul(DAY, 18, 0)), JSON.stringify(studio.events.map((e) => e.id)))
  assert.deepEqual(studio.events.flatMap((e) => e.replays), [])
  // "Öncesi", "sonrası" and "doğru" after anything but a match are everyday words.
  for (const words of ['ligdeki galibiyet sonrası', 'gol düellosunda', 'zirveye doğru koşan', 'özel formalarıyla', 'tatil öncesi son kez']) {
    const desc = `Ziraat Türkiye Kupası 5. Eleme Turu'nda ${words} Kuzeyspor, Güney FK'yı konuk ediyor.`
    assert.equal(only(read([p('atlas', DAY, 15, 0, 110, 'Kuzeyspor - Güney FK', desc)]).events).round, '5. Eleme Turu', words)
  }
  // The match, then another programme after it in another clause: still the match.
  const then = only(read([p('atlas', DAY, 15, 0, 110, 'Kuzeyspor - Güney FK', 'Ziraat Türkiye Kupası maçı; ardından Formula 1 Kuzeyland GP.')]).events)
  assert.equal(then.competition?.key, 'turkiye-kupasi')
})

test('a competition, week or stage before the pair, and sentence words after it, are not part of the team names', () => {
  const cases: Array<[string, string, string | undefined, string, string, string | null]> = [
    ['NBA: Kuzey Kartalları - Güney Boğaları / Canlı', '', 'nba', 'Kuzey Kartalları', 'Güney Boğaları', null],
    ['La Liga: Kuzey CF - Güney CD (Canlı)', '', 'la-liga', 'Kuzey CF', 'Güney CD', null],
    ['ATP Finals: Kuzeyov - Güneyev / Canlı', '', 'atp', 'Kuzeyov', 'Güneyev', null],
    ['Süper Lig Kuzeyspor - Güney FK / Canlı', '', 'super-lig', 'Kuzeyspor', 'Güney FK', null],
    ['Premier League 17. Hafta Northam - Southby / Canlı', '', 'premier-league', 'Northam', 'Southby', '17. Hafta'],
    ['NBA Kuzey Kartalları - Güney Boğaları / Canlı', '', 'nba', 'Kuzey Kartalları', 'Güney Boğaları', null],
    ['BSL (26-27) Play-Off 1. Maç Kuzey Basket - Güney Koleji / Canlı', '', 'bsl', 'Kuzey Basket', 'Güney Koleji', 'Play-Off 1. Maç'],
    ['ATP Finals Kuzeyov - Güneyev / Canlı', '', 'atp', 'Kuzeyov', 'Güneyev', null],
    ['Avustralya Açık 3. Tur Kuzeyova - Güneyova / Canlı', '', 'australian-open', 'Kuzeyova', 'Güneyova', '3. Tur'],
    ['COUPE DE FRANCE (26-27) SON 16 TURU KUZEY FC - GUNEY AS / Canlı', '', 'coupe-de-france', 'Kuzey FC', 'Guney AS', 'Son 16 Turu'],
    ['Kuzeyspor - Güney FK / Canlı', 'Kuzeyspor - Güney FK maçı', undefined, 'Kuzeyspor', 'Güney FK', null],
    ['Süper Lig 17. Hafta / Canlı', 'Doğuspor - Batı FK karşılaşması canlı', 'super-lig', 'Doğuspor', 'Batı FK', '17. Hafta'],
  ]
  for (const [title, desc, competition, home, away, round] of cases) {
    const e = only(read([p('zirve1', DAY, 19, 0, 110, title, desc)]).events)
    assert.deepEqual([e.competition?.key, e.sides, e.round], [competition, { home, away }, round], title)
  }
})

test('capitals with Turkish letters are lowered the Turkish way; a description with the full names wins', () => {
  const e = only(read([p('zirve1', DAY, 19, 0, 110, 'SUPER LIG (26-27) 17. HAFTA YILDIZKAŞI - İNCEBAYIR / CANLİ')]).events)
  assert.deepEqual(e.sides, { home: 'Yıldızkaşı', away: 'İncebayır' })
  // Without Turkish letters the catalogue's rule stays (foreign names are written that way too).
  assert.deepEqual(only(read([p('zirve1', DAY, 19, 0, 110, 'SUPER LIG (26-27) 17. HAFTA ILGAZ - KUZEY / Canlı')]).events).sides, { home: 'Ilgaz', away: 'Kuzey' })
  // The title shortens a name, the description writes it in full: the full one is shown.
  const full = only(read([p('atlas', DAY, 17, 0, 110, 'KK Çınar - Dere FK', 'Kuzeykent Çınar - Dere FK')]).events)
  assert.deepEqual(full.sides, { home: 'Kuzeykent Çınar', away: 'Dere FK' })
})

test('the same team: a women\'s, age-group or other sport\'s team, a shared beginning or a common word is another team', () => {
  // The same team written apart, together, shorter or longer.
  assert.equal(sameSide('Kuzeyspor', 'Kuzey Spor'), true)
  assert.equal(sameSide('KUZEYSPOR', 'Kuzeyspor Kulübü'), true)
  assert.equal(sameSide('Güney FK', 'Güney'), true)
  // Other teams of the same club, or other clubs.
  for (const [a, b] of [['Kuzeyspor U19', 'Kuzeyspor'], ['Kuzeyspor Kadın', 'Kuzeyspor'], ['Kuzeyspor (K)', 'Kuzeyspor'], ['Kuzeyspor U19', 'Kuzeyspor U21'],
    ['Kuzeyspor Basket', 'Kuzeyspor'], ['Kuzey Gençlik', 'Kuzeyspor'], ['Kuzey United', 'Kuzey City'], ['Güney Birlik', 'Güneyspor']]) {
    assert.equal(sameSide(a, b), false, `${a} / ${b}`)
  }

  const cup = 'Ziraat Türkiye Kupası maçı.'
  // A youth or women's match earlier in the day does not make the senior match a replay.
  for (const youth of ['Kuzeyspor U19 - Güney FK U19', 'Kuzeyspor Kadın - Güney FK Kadın', 'Kuzeyspor (K) - Güney FK (K)']) {
    const r = read([p('atlas', DAY, 13, 0, 110, youth, 'Kadınlar Süper Ligi maçı.'), p('atlas', DAY, 19, 0, 110, 'Kuzeyspor - Güney FK', cup)])
    assert.equal(r.events.length, 2, youth)
    assert.deepEqual(r.events[1].sides, { home: 'Kuzeyspor', away: 'Güney FK' }, youth)
  }
  // A live U21 match does not take the U19 match's place.
  const ages = read([p('plus', DAY, 15, 0, 110, 'Kuzeyspor U21 - Güney FK U21 / Canlı'), p('atlas', DAY, 13, 0, 110, 'Kuzeyspor U19 - Güney FK U19', 'U19 Gelişim Ligi maçı.')])
  assert.equal(ages.events.length, 2)
  // A shared beginning of a word is not a shared name.
  const prefix = read([p('atlas', DAY, 13, 0, 110, 'Kuzey Gençlik - Güney Birlik / Canlı', cup), p('plus', DAY, 19, 0, 110, 'Kuzeyspor - Güneyspor', cup)])
  assert.equal(prefix.events.length, 2)
  // Two different matches at once that share "City" and "United" stay two.
  const cities = read([
    p('zirve1', DAY, 22, 0, 110, 'PREMIER LEAGUE (26-27) 18. HAFTA KUZEY CITY - DOGU UNITED / Canlı', 'Kuzey City - Doğu United'),
    p('zirve2', DAY, 22, 0, 110, 'PREMIER LEAGUE (26-27) 18. HAFTA KUZEY UNITED - DOGU CITY / Canlı', 'Kuzey United - Doğu City'),
  ])
  assert.equal(cities.events.length, 2)
  // Home and away the other way round is another match, not a replay of this one.
  const derby = read([
    p('zirve1', DAY, 19, 0, 120, 'PREMIER LEAGUE (26-27) 18. HAFTA KUZEY UNITED - KUZEY CITY / Canlı', 'Kuzey United - Kuzey City'),
    p('zirve1', NEXT, 10, 0, 105, 'PREMIER LEAGUE (26-27) 18. HAFTA KUZEY CITY - KUZEY UNITED - BANT -', 'Kuzey City - Kuzey United'),
  ])
  assert.deepEqual(only(derby.events).replays, [])
})

test('the same pair in another sport, season or round is another match', () => {
  // A volleyball match of the same clubs at noon, then the football cup match.
  const sports = read([
    p('atlas', DAY, 12, 0, 110, 'Kuzeyspor - Güney FK', 'Voleybol maçında Kuzeyspor, Güney FK ile karşılaşıyor.'),
    p('atlas', DAY, 19, 0, 110, 'Kuzeyspor - Güney FK', 'Ziraat Türkiye Kupası maçında Kuzeyspor, Güney FK ile karşılaşıyor.'),
  ])
  assert.deepEqual(sports.events.map((e) => e.competition?.key ?? null), [null, 'turkiye-kupasi'])
  // Last season's match and an earlier week's are not replays of today's.
  const weeks = read([
    p('zirve1', DAY, 10, 0, 105, 'SUPER LIG (25-26) 30. HAFTA KUZEYSPOR - GUNEY FK - BANT -', 'Kuzeyspor - Güney FK'),
    p('zirve1', DAY, 19, 0, 120, 'SUPER LIG (26-27) 17. HAFTA KUZEYSPOR - GUNEY FK / Canlı', 'Kuzeyspor - Güney FK'),
    p('zirve2', NEXT, 10, 0, 105, 'SUPER LIG (26-27) 2. HAFTA KUZEYSPOR - GUNEY FK - BANT -', 'Kuzeyspor - Güney FK'),
    p('zirve2', NEXT, 12, 0, 105, 'SUPER LIG (26-27) 17. HAFTA KUZEYSPOR - GUNEY FK - BANT -', 'Kuzeyspor - Güney FK'),
  ])
  assert.deepEqual(only(weeks.events).replays.map((x) => x.start), [istanbul(NEXT, 12, 0)])
  assert.equal(weeks.rejected['replay-without-event'], 2)
  // Last season's final in the morning does not make tonight's cup match a replay.
  const final = read([
    p('zirve1', DAY, 10, 0, 105, 'TÜRKİYE KUPASI (25-26) FINAL KUZEYSPOR - GUNEY FK - BANT -', 'Kuzeyspor - Güney FK'),
    p('atlas', DAY, 19, 0, 110, 'Kuzeyspor - Güney FK', 'Ziraat Türkiye Kupası 5. Eleme Turu maçı'),
  ])
  assert.equal(only(final.events).round, '5. Eleme Turu')
  // Games of a series on two days, the description naming each game.
  const series = read([
    p('atlas', DAY, 19, 0, 120, 'Kuzey Basket - Güney Koleji', 'Basketbol Süper Ligi play-off final serisi 1. maç'),
    p('atlas', NEXT, 19, 0, 120, 'Kuzey Basket - Güney Koleji', 'Basketbol Süper Ligi play-off final serisinin 2. maçı'),
  ])
  assert.deepEqual(series.events.map((e) => e.round), ['1. Maç', '2. Maç'])
})

test('one match is one event however the guide lists it, and no two events share an id', () => {
  const live = 'SUPER LIG (26-27) 17. HAFTA KUZEYSPOR - GUNEY FK / Canlı'
  const desc = 'Kuzeyspor - Güney FK'
  const cases: Array<[string, Programme[], string[]]> = [
    ['two channels half an hour apart', [p('zirve1', DAY, 19, 0, 120, live, desc), p('zirvehaber', DAY, 19, 30, 120, live, desc)], ['zirve1', 'zirvehaber']],
    ['16 minutes apart', [p('zirve1', DAY, 19, 0, 120, live, desc), p('zirvehaber', DAY, 19, 16, 105, live, desc)], ['zirve1', 'zirvehaber']],
    ['another channel without the competition, live, joining late', [p('zirve1', DAY, 19, 0, 120, live, desc), p('atlas', DAY, 19, 30, 120, 'Kuzeyspor - Güney FK / Canlı', desc)], ['zirve1', 'atlas']],
    ['two live halves around a 35-minute show', [p('zirve1', DAY, 19, 0, 50, live, desc), p('zirve1', DAY, 19, 50, 35, 'Devre Arası / Canlı'), p('zirve1', DAY, 20, 25, 55, live, desc)], ['zirve1']],
    ['the live row listed again while it runs', [p('zirve1', DAY, 19, 0, 120, live, desc), p('zirve1', DAY, 20, 0, 60, live, desc)], ['zirve1']],
  ]
  for (const [label, programmes, channels] of cases) {
    const e = only(read(programmes).events)
    assert.deepEqual([e.id, e.channels, e.start], ['super-lig.kuzeyspor.guney.2026-12-24', channels, istanbul(DAY, 19, 0)], label)
  }
  // The same competition, season and week marked live again hours later, on the same channel or
  // another: one fixture is played once, so the later listing is a re-air of the first.
  for (const channel of ['zirve1', 'zirve2']) {
    const e = only(read([p('zirve1', DAY, 13, 0, 110, live, desc), p(channel, DAY, 19, 0, 110, live, desc)]).events)
    assert.deepEqual([e.start, e.channels, e.replays.map((x) => [x.channel, x.start])], [istanbul(DAY, 13, 0), ['zirve1'], [[channel, istanbul(DAY, 19, 0)]]], channel)
  }
})

test('two different matches of one pair on one day are two events with two ids', () => {
  // The same clubs live at 13:00 and 19:00, the sport named only in the descriptions: volleyball, then football.
  const sports = read([
    p('zirve1', DAY, 13, 0, 120, 'Kuzeyspor - Güney FK / Canlı', 'Voleybol maçında Kuzeyspor ile Güney FK karşılaşıyor.'),
    p('zirve2', DAY, 19, 0, 120, 'Kuzeyspor - Güney FK / Canlı', 'Futbol maçında Kuzeyspor ile Güney FK karşılaşıyor.'),
  ])
  assert.deepEqual(sports.events.map((e) => [e.id, e.channels, e.start]), [
    ['volleyball.kuzeyspor.guney.2026-12-24', ['zirve1'], istanbul(DAY, 13, 0)],
    ['football.kuzeyspor.guney.2026-12-24', ['zirve2'], istanbul(DAY, 19, 0)],
  ])
  assert.equal(sports.rejected.simulcast, undefined)
  // Nothing tells them apart but the hours between them: both ids carry their start.
  const hours = read([p('zirve1', DAY, 13, 0, 120, 'Kuzeyspor - Güney FK / Canlı'), p('zirve2', DAY, 19, 0, 120, 'Kuzeyspor - Güney FK / Canlı')])
  assert.deepEqual(hours.events.map((e) => [e.id, e.channels]), [['x.kuzeyspor.guney.2026-12-24.1300', ['zirve1']], ['x.kuzeyspor.guney.2026-12-24.1900', ['zirve2']]])
  // One match still: the same sport named on one channel only, joining half an hour late.
  const one = read([
    p('zirve1', DAY, 19, 0, 120, 'Kuzeyspor - Güney FK / Canlı', 'Voleybol maçında Kuzeyspor ile Güney FK karşılaşıyor.'),
    p('zirve2', DAY, 19, 30, 120, 'Kuzeyspor - Güney FK / Canlı'),
  ])
  assert.deepEqual(only(one.events).channels, ['zirve1', 'zirve2'])
  assert.equal(only(one.events).id, 'volleyball.kuzeyspor.guney.2026-12-24')
})

test('halves back to back are one airing, two whole airings are two; an airing that starts while the event is on is not its replay', () => {
  const desc = 'Ziraat Türkiye Kupası maçı.'
  const cup = "Ziraat Türkiye Kupası 5. Eleme Turu'nda Kuzeyspor, Güney FK'yı konuk ediyor."
  // Two halves of 50 minutes back to back, with no half-time row between them, marked or not: one airing.
  for (const title of ['Kuzeyspor - Güney FK', 'Kuzeyspor - Güney FK / Canlı']) {
    const halves = read([p('atlas', DAY, 17, 0, 50, title, cup), p('atlas', DAY, 17, 50, 50, title, cup)])
    const e = only(halves.events)
    assert.deepEqual([e.start, e.stop, e.replays, e.round], [istanbul(DAY, 17, 0), istanbul(DAY, 18, 40), [], '5. Eleme Turu'], title)
    assert.equal(halves.rejected['second-half'], 1, title)
  }
  // A first half under an hour and a longer second half (extra time) back to back: one airing.
  const extra = only(read([p('atlas', DAY, 17, 0, 45, 'Kuzeyspor - Güney FK', cup), p('atlas', DAY, 17, 45, 75, 'Kuzeyspor - Güney FK', cup)]).events)
  assert.deepEqual([extra.start, extra.stop, extra.replays], [istanbul(DAY, 17, 0), istanbul(DAY, 19, 0), []])
  // Nothing between two rows of an hour: the second hour is a replay, not a second half.
  const twice = read([p('atlas', DAY, 19, 0, 60, 'Kuzeyspor - Güney FK', desc), p('atlas', DAY, 20, 0, 60, 'Kuzeyspor - Güney FK', desc)])
  const e = only(twice.events)
  assert.deepEqual([e.start, e.stop], [istanbul(DAY, 19, 0), istanbul(DAY, 20, 0)])
  assert.deepEqual(e.replays.map((x) => x.start), [istanbul(DAY, 20, 0)])
  assert.equal(twice.rejected['second-half'], undefined)
  // Two whole airings with a short break between them are two airings too.
  const whole = only(read([p('atlas', DAY, 13, 0, 105, 'Kuzeyspor - Güney FK', desc), p('atlas', DAY, 14, 55, 105, 'Kuzeyspor - Güney FK', desc)]).events)
  assert.deepEqual([whole.stop, whole.replays.map((x) => x.start)], [istanbul(DAY, 14, 45), [istanbul(DAY, 14, 55)]])
  // The same unmarked pair on another channel half an hour later: neither a replay nor the event.
  const late = read([p('plus', DAY, 19, 0, 120, 'Kuzeyspor - Güney FK', desc), p('atlas', DAY, 19, 30, 120, 'Kuzeyspor - Güney FK', desc)])
  assert.deepEqual(only(late.events).replays, [])
  assert.equal(late.rejected['during-event'], 1)
  // The provider lists it again an hour in, on the same channel: still one airing, no replay.
  const again = read([p('atlas', DAY, 14, 0, 110, 'Kuzeyspor - Güney FK', desc), p('atlas', DAY, 15, 0, 110, 'Kuzeyspor - Güney FK', desc)])
  assert.deepEqual(only(again.events).replays, [])
})

test('a guide full of pairs is read in about linear time', () => {
  // 8,400 programmes on 40 sports channels over two days: live matches, their replays the next day,
  // and unmarked pairs, every team a different invented name. The old reading compared every pair
  // with every other one and took seconds for far fewer.
  const first = ['Kar', 'Dağ', 'Göl', 'Tepe', 'Ova', 'Kaya', 'Orman', 'Çay', 'Pınar', 'Yamaç', 'Koru', 'Bayır', 'Vadi', 'Sırt', 'Kum', 'Taş', 'Yel', 'Bulut', 'Gök', 'Yıldız']
  const second = ['kent', 'köy', 'yaka', 'boyu', 'başı', 'dere', 'alan', 'pınar', 'lık', 'ören', 'yurt', 'ova', 'kale', 'gedik', 'tepe']
  const third = ['', 'li', 'ce', 'cik', 'tan', 'gil', 'man', 'sel', 'dar', 'kun', 'öz', 'ay', 'er', 'han', 'bey', 'can', 'nur', 'zan', 'kut']
  const team = (i: number) => `${first[i % 20]}${second[Math.floor(i / 20) % 15]}${third[Math.floor(i / 300)]}${i % 2 ? 'spor' : ' FK'}`
  const channels = new Map<string, string[]>()
  const programmes: Programme[] = []
  for (let i = 0; i < 2800; i++) {
    const channel = `kanal${i % 40}`
    channels.set(channel, [`KANAL SPOR ${i % 40}`])
    const home = team(2 * i)
    const away = team(2 * i + 1)
    const slot = Math.floor(i / 40)
    const hour = 9 + (slot % 14)
    const minute = (slot % 4) * 15
    if (i % 2) {
      programmes.push(p(channel, DAY, hour, minute, 110, `SUPER LIG (26-27) 17. HAFTA ${home.toUpperCase()} - ${away.toUpperCase()} / Canlı`, `${home} - ${away}`))
      programmes.push(p(channel, NEXT, hour, minute, 110, `SUPER LIG (26-27) 17. HAFTA ${home.toUpperCase()} - ${away.toUpperCase()} - BANT -`, `${home} - ${away}`))
    } else {
      programmes.push(p(channel, DAY, hour, minute, 110, `${home} - ${away}`, 'Ziraat Türkiye Kupası maçı.'))
      programmes.push(p(channel, NEXT, hour, minute, 50, `${home} - ${away} Maç Özeti`, ''))
    }
    programmes.push(p(channel, NEXT, 2, 0, 50, 'Gece Kuşağı', 'Sabaha kadar müzik.'))
  }
  const started = performance.now()
  const r = recognize(programmes, { channelNames: channels })
  const took = performance.now() - started
  assert.ok(took < 2000, `recognize took ${Math.round(took)} ms`)
  assert.equal(r.events.length, 2800)
  assert.equal(new Set(r.events.map((e) => e.id)).size, r.events.length)
})

test('a club that meets many opponents in one guide does not make reading slow', () => {
  // 11,000 unmarked cup matches of one invented club, each against another invented opponent, on 200
  // sports channels over eight days. Pairs used to be kept under their home team alone, so each of
  // these was compared with every other one: about ten seconds here, growing with the square.
  const first = ['Kar', 'Dağ', 'Göl', 'Tepe', 'Ova', 'Kaya', 'Orman', 'Çay', 'Pınar', 'Yamaç', 'Koru', 'Bayır', 'Vadi', 'Sırt', 'Kum', 'Taş', 'Yel', 'Bulut', 'Gök', 'Yıldız']
  const second = ['kent', 'köy', 'yaka', 'boyu', 'başı', 'dere', 'alan', 'pınar', 'lık', 'ören', 'yurt', 'ova', 'kale', 'gedik', 'tepe']
  const third = ['', 'li', 'ce', 'cik', 'tan', 'gil', 'man', 'sel', 'dar', 'kun', 'öz', 'ay', 'er', 'han', 'bey', 'can', 'nur', 'zan', 'kut']
  const opponent = (i: number) => {
    const j = i % 5700
    return `${first[j % 20]}${second[Math.floor(j / 20) % 15]}${third[Math.floor(j / 300)]}${i < 5700 ? ' FK' : 'spor'}`
  }
  const channels = new Map<string, string[]>()
  const programmes: Programme[] = []
  const morning = istanbul(DAY, 9, 0)
  for (let i = 0; i < 11000; i++) {
    const channel = `kanal${i % 200}`
    channels.set(channel, [`KANAL SPOR ${i % 200}`])
    const slot = Math.floor(i / 200)
    const start = morning + Math.floor(slot / 7) * 24 * 3_600_000 + (slot % 7) * 2 * 3_600_000
    programmes.push({ channel, start, stop: start + 105 * 60_000, title: `Kuzeyspor - ${opponent(i)}`, desc: 'Ziraat Türkiye Kupası maçı.' })
  }
  const started = performance.now()
  const r = recognize(programmes, { channelNames: channels })
  const took = performance.now() - started
  assert.ok(took < 2000, `recognize took ${Math.round(took)} ms`)
  assert.equal(r.events.length, 11000, JSON.stringify(r.rejected))
  assert.equal(new Set(r.events.map((e) => e.id)).size, r.events.length)
})

const PREV = '2026-12-23'
const cupDesc = 'Ziraat Türkiye Kupası 5. Eleme Turu maçı'

test('what earlier fetches saw counts only for the same match: not another sport\'s match of the same clubs', () => {
  const cup = cupDesc
  // Yesterday's basketball replay of the same clubs does not make today's football cup match a replay.
  const basket = read([p('zirve2', PREV, 23, 0, 100, 'BSL (26-27) 13.Hafta KUZEYSPOR - GUNEYSPOR - BANT -', 'Kuzeyspor - Güneyspor')])
  const today = [p('atlas', DAY, 19, 0, 110, 'Kuzeyspor - Güneyspor', cup)]
  assert.equal(read(today, basket.seen).events.length, 1)
  // Yesterday's airing of the cup match itself does.
  const cupYesterday = read([p('atlas', PREV, 15, 0, 110, 'Kuzeyspor - Güneyspor', cup)])
  assert.deepEqual(read(today, cupYesterday.seen).events, [])
})

test('what earlier fetches saw covers Formula 1 sessions too', () => {
  // A Formula 1 session seen in an earlier fetch is a replay when it airs again unmarked.
  const race = read([p('plus', DAY, 16, 0, 120, 'Formula 1 Kuzeyland GP Yarış')])
  assert.equal(race.events.length, 1)
  assert.deepEqual(read([p('plus', NEXT, 11, 0, 120, 'Formula 1 Kuzeyland GP Yarış')], race.seen).events, [])
})

test('an airing seen in an earlier fetch that the guide now places elsewhere was not a first airing', () => {
  const cup = cupDesc
  // The provider moved the match from 17:00 to 19:00: the new guide covers 17:00 on that channel and
  // shows something else then, so the earlier sighting was not a first airing.
  const fill = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => p('atlas', DAY, from + i, 0, 60, 'Spor Gündemi'))
  const before = read([...fill(6, 17), p('atlas', DAY, 17, 0, 110, 'Kuzeyspor - Güney FK', cup)])
  const moved = read([...fill(6, 19), p('atlas', DAY, 19, 0, 110, 'Kuzeyspor - Güney FK', cup)], before.seen)
  assert.deepEqual(only(moved.events).id, only(before.events).id)
})
