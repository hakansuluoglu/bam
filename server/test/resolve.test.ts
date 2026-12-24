import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { indexItems, queryTokens, resolve, scoreTokens } from '../src/catalog/resolve.ts'
import { Catalog } from '../src/catalog/store.ts'
import { editDistance, numberWordsToDigits, tokenize } from '../src/catalog/text.ts'

// A made-up channel list in the shape panels send: public broadcasters, invented round-the-clock and
// local stations, the version words and prefixes the resolver has to see through (names and groups only).
const live = JSON.parse(readFileSync(new URL('./fixtures/channels.json', import.meta.url), 'utf8'))
const index = indexItems(live)
const pick = (q: string) => resolve(index, q).best?.item.name
/** The entry id of a name in the list. */
const idOf = (name: string): number => live.find((e: any) => e.name === name).id
const rawId = idOf('BeIN Spor 1 RAW')

function fixtureCatalog(): Catalog {
  const c = new Catalog()
  const groups = [...new Set<string>(live.map((e: any) => e.group))].map((g) => ({ id: g, kind: 'live' as const, name: g }))
  const entries = live.map((e: any) => ({ id: e.id, name: e.name, group: e.group, groupId: e.group, logo: '', epgId: null }))
  c.load({ syncedAt: 1, live: entries, movies: [], series: [], groups })
  return c
}
const catalog = fixtureCatalog()
// What /api/play does with the answer: below 0.6 it says it found nothing.
const opens = (q: string, options: Parameters<Catalog['findChannel']>[1] = {}) => {
  const best = catalog.findChannel(q, options).best
  return best && best.score >= 0.6 ? best : null
}
const homeGroups = new Set(catalog.groups('live').filter((g) => !g.abroad && !g.hidden).map((g) => g.id))
const home = catalog.channels.filter((c) => c.groups.some((g) => homeGroups.has(g)))

test('tokenize folds Turkish letters and splits letters from digits', () => {
  assert.deepEqual(tokenize('BeIN SPORTS 1'), ['bein', 'spor', '1'])
  assert.deepEqual(tokenize('beinsport1'), ['beinspor', '1'])
  assert.deepEqual(tokenize('TV8.5 HD'), ['tv', '8.5', 'hd'])
  assert.deepEqual(tokenize('TRT 1 FHD [-hevc-]'), ['trt', '1', 'fhd', 'hevc'])
  assert.deepEqual(tokenize('beIN SPORTS 1 (10k) FEED'), ['bein', 'spor', '1', '10k', 'feed'])
  assert.deepEqual(tokenize('BeIN Spor 1 50 FPS'), ['bein', 'spor', '1', '50fps'])
  assert.deepEqual(tokenize('ÜLKE TV İSTANBUL ışık'), ['ulke', 'tv', 'istanbul', 'isik'])
  assert.deepEqual(tokenize('TRT 4K'), ['trt', '4k'])
})

test('number words become digits', () => {
  assert.deepEqual(numberWordsToDigits(['trt', 'bir']), ['trt', '1'])
  assert.deepEqual(numberWordsToDigits(['trt', 'bire']), ['trt', '1'])
  assert.deepEqual(numberWordsToDigits(['kanal', 'yediyi']), ['kanal', '7'])
  assert.deepEqual(numberWordsToDigits(['kanal', 'yirmi', 'altiya']), ['kanal', '26'])
  assert.deepEqual(numberWordsToDigits(['tv', 'sekiz', 'bucugu']), ['tv', '8.5'])
  assert.deepEqual(numberWordsToDigits(['tv', '8', 'bucuga']), ['tv', '8.5'])
  assert.deepEqual(numberWordsToDigits(['constructor', 'tostring']), ['constructor', 'tostring'])
  assert.deepEqual(numberWordsToDigits(['yirmi', 'dort']), ['24'])
  assert.deepEqual(numberWordsToDigits(['uc', 'yuz', 'altmis']), ['360'])
  assert.deepEqual(numberWordsToDigits(['tv', 'sekiz', 'bucuk']), ['tv', '8.5'])
  assert.deepEqual(numberWordsToDigits(['tv', 'yuz']), ['tv', '100'])
  // "yüz" with a case ending ends the number: "tv yüzü aç" is TV 100, and nothing is added to it.
  assert.deepEqual(numberWordsToDigits(['tv', 'yuzu', 'ac']), ['tv', '100', 'ac'])
  assert.deepEqual(numberWordsToDigits(['tv', 'yuze', 'bir']), ['tv', '100', '1'])
  assert.deepEqual(numberWordsToDigits(['iki', 'yuz', 'elli']), ['250'])
  assert.deepEqual(numberWordsToDigits(['kanal', 'yedi']), ['kanal', '7'])
})

test('edit distance counts a swap as one edit', () => {
  assert.equal(editDistance('haber', 'haber', 2), 0)
  assert.equal(editDistance('habre', 'haber', 2), 1)
  assert.equal(editDistance('eurosprot', 'eurosport', 2), 1)
  assert.ok(editDistance('trt', 'show', 1) > 1)
})

test('a number in the query never matches a different number', () => {
  assert.ok(scoreTokens(['bein', 'spor', '1'], ['bein', 'spor', '2', 'hd']) < 0.5)
  assert.ok(scoreTokens(['bein', 'spor', '1'], ['bein', 'spor', '1', 'hd']) > 0.95)
})

test('the acceptance phrase: "beinsport 1 raw"', () => {
  const r = resolve(index, 'beinsport 1 raw')
  assert.equal(r.best?.item.name, 'BeIN Spor 1 RAW')
  assert.equal(r.best?.item.id, rawId)
  assert.equal(r.ambiguous, false)
})

test('the same channel said in other ways', () => {
  for (const q of [
    'bein sport 1 raw', 'bein sports 1 raw', 'beIN SPORTS 1 RAW', 'beinspor1 raw', 'bein spor bir raw',
    'bein sport 1 raw kanalını aç', 'beinsports 1 ham', 'bein spor 1 raw kutu',
  ]) {
    assert.equal(pick(q), 'BeIN Spor 1 RAW', q)
  }
})

test('a named quality picks that entry', () => {
  assert.equal(pick('bein sport 1 4k'), 'BeIN Spor 1 4K')
  assert.equal(pick('bein sports 2 uhd'), 'BeIN Spor 2 UHD')
  assert.equal(pick('bein spor 1 50 fps'), 'BeIN Spor 1 50 FPS')
  assert.equal(pick('trt 1 raw'), 'TRT 1 RAW')
  assert.equal(pick('trt spor 4k'), 'TRT SPOR 4K')
  assert.equal(pick('show tv hevc'), 'SHOW TV FHD [-hevc-]')
  // A version of two words ("RAW KUTU") is one version, said whole or by its first word.
  assert.equal(pick('zirve spor 2 raw kutu'), 'ZIRVE SPOR 2 RAW KUTU')
  assert.equal(pick('zirve spor iki raw'), 'ZIRVE SPOR 2 RAW KUTU')
})

test('no quality named: the preferred entry of the right channel', () => {
  assert.equal(pick('bein sports 1'), 'BeIN Spor 1 UHD')
  assert.equal(pick('bein spor 3'), 'BeIN Spor 3 UHD')
  assert.equal(pick('trt 1'), 'TRT 1 UHD')
  assert.equal(pick('kanal d'), 'KANAL D UHD')
  assert.equal(pick('atv'), 'ATV UHD')
})

test('spoken forms of everyday channels', () => {
  assert.match(pick('tv sekiz buçuk') ?? '', /^TV8\.5 /)
  assert.match(pick('tv 8') ?? '', /^TV8 /)
  assert.match(pick('kanal yedi') ?? '', /^KANAL 7 /)
  assert.match(pick('a spor') ?? '', /^A SPOR /)
  assert.match(pick('s sport') ?? '', /^S SPORT (HD|FHD)$/)
  assert.match(pick('s sport 2') ?? '', /^S SPORT 2 /)
  assert.match(pick('haber türk') ?? '', /^HABERTURK/)
  assert.match(pick('cnn türk') ?? '', /^CNN TURK/)
  assert.match(pick('ntv') ?? '', /^NTV/)
  assert.match(pick('trt haber') ?? '', /^TRT HABER/)
  assert.match(pick('show tv aç') ?? '', /^SHOW TV /)
  assert.match(pick('trt spor yıldız') ?? '', /^TRT SPOR YILDIZ /)
  assert.match(pick('eurosport 1') ?? '', /^EUROSPORT 1/)
  assert.match(pick('euro sport 2') ?? '', /^EUROSPORT 2/)
  assert.match(pick('nba tv') ?? '', /^NBA TV/)
})

test('a small slip of the tongue still lands', () => {
  assert.match(pick('habertürk') ?? '', /^HABERTURK/)
  assert.match(pick('bein spor haber') ?? '', /^BeIN Spor Haber/)
  assert.match(pick('eurospot 1') ?? '', /^EUROSPORT 1/)
})

test('variants of one channel are grouped and alternatives are other channels', () => {
  const r = resolve(index, 'bein spor 1')
  const names = r.best!.variants.map((v) => v.item.name)
  // Spelled another way ("beIN SPORTS 1 HD -2"), they are still versions of the one channel.
  assert.ok(names.includes('BeIN Spor 1 RAW'))
  assert.ok(names.includes('beIN SPORTS 1 HD -2'))
  assert.ok(names.includes('beIN SPORTS 1 (10k) FEED'))
  assert.ok(r.alternatives.every((a) => !/^BeIN Spor 1 /.test(a.item.name)))
})

test('entries marked as not playing are passed over', () => {
  const raw = resolve(index, 'trt 1').best!
  const r = resolve(index, 'trt 1', { avoid: new Set([raw.item.id]) })
  assert.notEqual(r.best!.item.id, raw.item.id)
  assert.match(r.best!.item.name, /^TRT 1 /)
})

test('nonsense finds nothing', () => {
  assert.equal(resolve(index, 'qqqq zzzz').best, null)
})

test('a quality label as speech recognition writes it', () => {
  for (const heard of ['beinsport 1 rov', 'bein spor bir rav', 'beın sport 1 row']) {
    assert.equal(pick(heard), 'BeIN Spor 1 RAW', heard)
  }
})

test('the acceptance phrase opens BeIN Spor 1 in its RAW version', () => {
  const r = opens('beinsport 1 raw')!
  assert.equal(r.channel.name, 'BeIN Spor 1')
  assert.equal(r.variant.id, rawId)
  assert.equal(r.variant.label, 'RAW')
})

// Every query quoted in the second review of the resolver, with what it has to open.
const reviewed: Array<[string, string, string?]> = [
  // A version word must not pull in another channel that has that version.
  ['bein spor üç raw', 'BeIN Spor 3'], ['bein spor dört raw', 'BeIN Spor 4'], ['bein spor beş raw', 'BeIN Spor 5'],
  ['trt iki raw', 'TRT 2'], ['s sport iki raw', 'S Sport 2'], ['bein spor 2 raw', 'BeIN Spor 2'], ['s sport 2 raw', 'S Sport 2'],
  ['trt haber raw', 'TRT Haber'], ['trt haber 4k', 'TRT Haber'], ['trt iki 4k', 'TRT 2'], ['s sport 4k', 'S Sport'],
  ['kanal z raw', 'Kanal Z'], ['bein spor 3 raw', 'BeIN Spor 3'], ['halk tv raw', 'Halk TV'], ['trt 2 raw', 'TRT 2'],
  ['beinsport 1 raw', 'BeIN Spor 1', 'RAW'], ['bein sport 1 4k', 'BeIN Spor 1', '4K'], ['bein spor 1 50 fps', 'BeIN Spor 1', '50 fps'],
  ['trt spor 4k', 'TRT Spor', '4K'], ['show tv hevc', 'Show TV', 'FHD'], ['now 4k', 'NOW', '4K'], ['trt 4k', 'TRT', '4K'],
  ['360 raw', '360', 'RAW'], ['tv sekiz buçuk raw', 'TV8.5', 'RAW'], ['beinsports 1 ham', 'BeIN Spor 1', 'RAW'],
  // Words of the query that match nothing are not free.
  ['now tv', 'NOW'], ['bein spor bire geç', 'BeIN Spor 1'], ['show tv', 'Show TV'], ['nba tv', 'NBA TV'], ['haber türk', 'Habertürk'],
  ['trt spor yıldız', 'TRT Spor Yıldız'], ['kanal d', 'Kanal D'], ['halk tv', 'Halk TV'], ['tv 8', 'TV8'], ['a spor', 'A Spor'],
  // "buçuk" with a case ending.
  ['tv sekiz buçuğu aç', 'TV8.5'], ['tv sekiz buçuğa geç', 'TV8.5'], ['tv sekiz buçuğu açar mısın', 'TV8.5'], ['tv 8 buçuğu aç', 'TV8.5'],
  ["TV 8,5'u aç", 'TV8.5'], ["TV8.5'i aç", 'TV8.5'], ['tv sekiz', 'TV8'],
  // Channels named by a number.
  ['yirmi dört', '24'], ['üç yüz altmış', '360'], ["24'ü aç", '24'], ["360'ı aç", '360'], ['24', '24'], ['360', '360'], ['24 aç', '24'],
  // Local channels, whose "YEREL |" prefix nobody says.
  ['Elke TV', 'Elke TV'], ['Kanal Drama', 'Kanal Drama'], ['ülke tv', 'Ülke TV'], ['kanal d drama', 'Kanal D Drama'], ['kanal d avrupa', 'Kanal D Avrupa'],
  ['dere tv', 'Dere TV'],
  // A dotted capital İ said, a small i written in capitals by the panel ("YEREL | iNCi TV").
  ['İnci TV', 'İnci TV'], ['İNCİ TV', 'İnci TV'],
  // A noise word that is also the name ("göster": show it).
  ['göster tv', 'Göster TV'], ['goster tv', 'Göster TV'], ['GÖSTER TV', 'Göster TV'], ["trt 1'i göster", 'TRT 1'], ['atv göster', 'ATV'],
  ["trt 1'i koy", 'TRT 1'], ['atv koy', 'ATV'],
  // Case endings.
  ["atv'yi aç", 'ATV'], ["ntv'yi aç", 'NTV'], ["now'u aç", 'NOW'], ['trt bire geç', 'TRT 1'], ['trt ikiye geç', 'TRT 2'],
]

test('every query from the review opens the right channel and version', () => {
  for (const [q, name, label] of reviewed) {
    const r = opens(q)
    assert.equal(r?.channel.name, name, q)
    if (label) assert.equal(r?.variant.label, label, q)
  }
  // An old name ("TRT Spor 2" is now TRT Spor Yıldız) finds that channel or nothing, never TRT 2.
  const old = opens('trt spor 2')
  assert.ok(!old || old.channel.name === 'TRT Spor Yıldız', old?.channel.name)
})

test('every home channel opens by its shown name, and by its name and a version label', () => {
  assert.ok(home.length > 200, String(home.length))
  const missed: string[] = []
  for (const channel of home) {
    const r = opens(channel.name)
    if (r?.channel !== channel) missed.push(`${channel.id}: "${channel.name}" -> ${r?.channel.id ?? 'nothing'}`)
    for (const v of channel.variants) {
      if (v.label === 'Standart') continue
      const q = `${channel.name} ${v.label}`
      const rv = opens(q)
      if (rv?.channel !== channel || rv.variant.id !== v.id) {
        missed.push(`${channel.id}: "${q}" -> ${rv ? `${rv.channel.id} ${rv.variant.label}` : 'nothing'}`)
      }
    }
  }
  assert.deepEqual(missed, [
    // Two plain entries of it; the second is shown as "Yedek" but no word tells them apart.
    'luna-animasyon: "Luna Animasyon Yedek" -> luna-animasyon Standart',
    // Listed twice, as "TR: SEMA TV" and "YEREL | SEMA TV": the name opens the first.
    'yerel-sema-tv: "Sema TV" -> tr-sema-tv',
    // A local copy shown under the same name as a national channel: the name opens the national one.
    'yerel-dere-tv: "Dere TV" -> dere-tv',
  ])
})

test('a version a home channel does not have never opens another channel', () => {
  const words = ['sıfır', 'bir', 'iki', 'üç', 'dört', 'beş', 'altı', 'yedi', 'sekiz', 'dokuz']
  const wrong: string[] = []
  for (const channel of home) {
    for (const tag of ['raw', '4k']) {
      if (channel.variants.some((v) => v.tags.includes(tag))) continue
      for (const name of new Set([channel.name, channel.name.replace(/\b\d\b/g, (d) => words[Number(d)])])) {
        const r = opens(`${name} ${tag}`)
        if (r && r.channel.name !== channel.name) wrong.push(`${name} ${tag} -> ${r.channel.name}`)
      }
    }
  }
  assert.deepEqual(wrong, [])
  // The channel itself plays, in its usual version.
  assert.equal(opens('bein spor 3 raw')?.variant.id, opens('bein spor 3')?.variant.id)
})

test('a version asked for is picked inside the channel, with synonyms and spare copies', () => {
  assert.equal(opens('bein spor 1 hd yedek')?.variant.label, 'HD yedek')
  assert.equal(opens('bein spor 1 feed')?.variant.label, 'Feed 10k')
  assert.equal(opens('trt 1 raw kutu')?.variant.label, 'RAW')
  assert.equal(opens('raw bein spor 1')?.variant.label, 'RAW')
  // A version of two words is one version, shown by its first word.
  const kutu = idOf('ZIRVE SPOR 2 RAW KUTU')
  for (const q of ['zirve spor 2 raw', 'zirve spor iki raw kutu', 'raw kutu zirve spor 2']) {
    assert.equal(opens(q)?.variant.id, kutu, q)
    assert.equal(opens(q)?.variant.label, 'RAW', q)
  }
  assert.equal(opens('bein spor 3 50 fps')?.variant.label, 'UHD 50 fps')
  // No 4K: the UHD copy is the nearest, also when the household prefers HD.
  assert.equal(opens('bein spor 3 4k', { variantOrder: ['hd', 'uhd', ''] })?.variant.label, 'UHD')
  // A version named outright wins over the household's usual choice for the channel.
  const hd = catalog.channel('bein-spor-1')!.variants.find((v) => v.label === 'HD')!
  assert.equal(opens('bein spor 1 raw', { preferred: () => hd.id })?.variant.label, 'RAW')
  // A version the channel does not have: the household's usual version for it.
  const plain = catalog.channel('halk-tv')!.variants.find((v) => v.label === 'Standart')!
  assert.equal(opens('halk tv raw', { preferred: () => plain.id })?.variant.id, plain.id)
  // A version that just failed is passed over for the channel's usual one, not for another channel.
  const rawFailed = opens('bein spor 1 raw', { avoid: new Set([rawId]) })!
  assert.equal(rawFailed.channel.name, 'BeIN Spor 1')
  assert.notEqual(rawFailed.variant.id, rawId)
})

test('extra or missing words do not send a phrase to a rival channel', () => {
  // A name word nobody said is not made up for by a filler word the rival carries.
  assert.equal(opens('now tv')?.channel.name, 'NOW')
  // One stray word next to a three word name may be the misheard name word: nothing, not BeIN Spor 4.
  assert.equal(opens('bein spor max dört'), null)
  assert.equal(opens('trt spor yıldız iki'), null)
  // A filler word left out of a reading still costs a little: the name that has it stays ahead.
  assert.equal(opens('Kahkaha Komedi TV 2')?.channel.name, 'Kahkaha Komedi TV 2')
  // Ordinary words around the name are left out.
  assert.equal(opens('şimdi show tv aç')?.channel.name, 'Show TV')
  assert.equal(opens('bein spor 1 izlemek istiyorum')?.channel.name, 'BeIN Spor 1')
  assert.equal(opens('star tv ye geç')?.channel.name, 'Star TV')
  assert.equal(opens('atlas spor artı bir')?.channel.name, 'Atlas Spor Plus 1')
})

test('words no channel name has, around the name, do not stop it from playing', () => {
  // Carrier words chosen apart from the noise list.
  const said: Array<[string, string]> = [
    ['hadi trt 1 aç', 'TRT 1'], ['tekrar show tv aç', 'Show TV'], ['tamam kanal d aç', 'Kanal D'], ['hey star tv aç', 'Star TV'],
    ["şu bein spor 2'yi aç", 'BeIN Spor 2'], ["kanal d'ye geçsene", 'Kanal D'], ["tv8'i izleyeceğim", 'TV8'],
    ["trt haber'i tekrar aç", 'TRT Haber'], ['hadi trt müzik aç', 'TRT Müzik'], ['trt 1 açar mı', 'TRT 1'],
  ]
  for (const [q, name] of said) assert.equal(opens(q)?.channel.name, name, q)
  // Between name words such a word may be the misheard name word: nothing, not BeIN Spor 4.
  assert.equal(opens('bein spor maks dört'), null)
})

test('the adverb "bir" is not the number 1', () => {
  // "ATV'yi bir açsana" is "just put ATV on", not AZ: ATV 1.
  const said: Array<[string, string]> = [
    ["ATV'yi bir açsana", 'ATV'], ["Kanal D'yi bir açsana", 'Kanal D'], ["Star TV'yi bir açsana", 'Star TV'],
    ["Sinema TV'yi bir açsana", 'Sinema TV'], ["A Spor'u bir açsana", 'A Spor'], ["trt 1'i bi aç", 'TRT 1'],
    ['atv yi bir açsana', 'ATV'], ['kanal d ye bir geç', 'Kanal D'],
    ['bir show tv aç', 'Show TV'], ['bi trt haber aç', 'TRT Haber'], ['bi kanal d aç', 'Kanal D'], ['bir bein spor 1 aç', 'BeIN Spor 1'],
  ]
  for (const [q, name] of said) assert.equal(opens(q)?.channel.name, name, q)
  // Before a name said whole it is the adverb; before a word of a name it is the article ("put a film on").
  assert.equal(opens('bir trt aç')?.channel.name, 'TRT')
  assert.equal(opens('bir dizi tv aç')?.channel.name, 'Dizi TV')
  assert.equal(opens('bir Ciya TV aç', { includeHidden: true })?.channel.name, 'Ciya TV')
  for (const q of ['bir film aç', 'bi film aç', 'bir haber aç', 'bir sinema aç', 'bir komedi aç', 'bir dizi aç', 'bir belgesel aç']) {
    assert.equal(opens(q), null, q)
  }
  // "bir daha" (once more) is said as a whole.
  assert.equal(opens('trt haber bir daha aç')?.channel.name, 'TRT Haber')
  assert.equal(opens('S Sport bir daha aç')?.channel.name, 'S Sport')
  assert.equal(opens('Göster TV bir daha aç')?.channel.name, 'Göster TV')
  // Read as the number it does not make a cheap "YEREL |" name of a filler and a number: "şov tv bir aç"
  // is not YEREL | TV1. Said as a number, it is ("hadi tv 83 aç").
  assert.notEqual(opens('şov tv bir aç')?.channel.name, 'TV1')
  assert.equal(opens('hadi tv 83 aç')?.channel.name, 'TV 83')
  assert.equal(opens('tv 1 aç hadi')?.channel.name, 'TV1')
  // Where it is the name or the number, it stays so ("YEREL | BiR KANAL", "YEREL | Bi TV").
  assert.equal(opens('bir kanal')?.channel.name, 'BİR Kanal')
  assert.equal(catalog.findChannel('bir').best?.channel.name, 'BİR Kanal')
  assert.equal(catalog.findChannel('bir').ambiguous, false)
  assert.equal(opens('tv bir')?.channel.name, 'TV1')
  assert.equal(opens('bi tv')?.channel.name, 'Bi TV')
  assert.equal(catalog.findChannel('bi').best?.channel.name, 'Bi TV')
  // Before a name said whole it is still the adverb, even where a name has it as a word.
  assert.equal(opens('bir kanal d aç')?.channel.name, 'Kanal D')
  assert.equal(opens('trt bir')?.channel.name, 'TRT 1')
  assert.equal(opens('bein spor bir aç')?.channel.name, 'BeIN Spor 1')
})

test('search as you type keeps the channel while a word is being typed', () => {
  // What GET /api/search lists: findChannel with limit 12, scores of 0.5 and up.
  const listed = (q: string) => {
    const r = catalog.findChannel(q, { limit: 12 })
    return [r.best, ...r.alternatives].filter((m) => m && m.score >= 0.5).map((m) => m!.channel.name)
  }
  assert.equal(listed('BeIN Spor Ha')[0], 'BeIN Spor Haber')
  assert.ok(listed('Kanal D Av').includes('Kanal D Avrupa'))
  assert.ok(listed('Atlas Spor Pl').includes('Atlas Spor Plus 1'))
  const c = new Catalog()
  const titles = ['Harry Potter ve Felsefe Taşı', 'Titanic', 'Beşiktaş Kartalı', 'Yüzüklerin Efendisi: Yüzük Kardeşliği', 'Elli Ton Altın', 'Yüz Yüze', 'Kırk Yalan']
  c.load({
    syncedAt: 1, live: [], series: [],
    movies: titles.map((name, i) => ({ id: i + 1, name, year: '', poster: '', groupId: 'm', ext: 'mp4', rating: 0, plot: '', genre: '', added: 0 })),
    groups: [{ id: 'm', kind: 'movie', name: 'Filmler' }],
  })
  const found = (q: string) => c.searchMovies(q, 20).map((m) => m.name)
  assert.ok(found('Harry Potter ve Fe').includes('Harry Potter ve Felsefe Taşı'))
  assert.ok(found('Titanic filmi').includes('Titanic'))
  // A number word can be the start of a longer word being typed, though not a slip for another word.
  assert.ok(found('Beş').includes('Beşiktaş Kartalı'))
  assert.ok(found('Yüz').includes('Yüzüklerin Efendisi: Yüzük Kardeşliği'))
  assert.equal(found('Elli Ton Altı')[0], 'Elli Ton Altın')
  // Said alone it does not open a channel by those first letters ("altı" is not "FR: ALTITUDE CINE").
  assert.equal(opens('altı'), null)
  assert.equal(opens('dört'), null)
})

test('another country\'s channels: the version asked for and English number words', () => {
  // Names that fit the words equally are told apart by the version asked for.
  assert.equal(opens('TV2 HD')?.channel.id, 'dk-tv2')
  assert.equal(opens('SAT.1 HD')?.channel.id, 'de-sat-1')
  assert.equal(opens('SAT.1 FHD')?.variant.label, 'FHD')
  // "One" and "BBC One" are names, not the number 1 (not "TV1", not a "BBC ... 1").
  assert.equal(opens('One')?.channel.id, 'de-one')
  assert.equal(opens('One HD')?.channel.id, 'de-one')
  assert.equal(opens('BBC One FHD')?.channel.id, 'uk-bbc-one')
  // "Channel" is a filler the name may carry, not a word to throw away.
  assert.equal(opens('Disney Channel')?.channel.name, 'Disney Channel')
  assert.equal(opens('Channel 5')?.channel.name, 'Channel 5')
  // The name that has the filler said stays ahead of one without it, even with two version words more.
  assert.equal(opens('Sundance TV')?.channel.name, 'Sundance TV')
  assert.equal(opens('Masala TV')?.channel.name, 'Masala TV')
})

test('a number alone opens only a channel named by that number', () => {
  assert.equal(opens('yirmi dört')?.channel.name, '24')
  assert.equal(opens('üç yüz altmış raw')?.variant.label, 'RAW')
  // "TEVE2", "TRT 2" and "Zirve Spor 9" have more to their name than the number.
  for (const q of ['iki', '2', '9', 'tv 9']) assert.equal(opens(q), null, q)
})

test('a local channel and a national one of the same shown name: the national one first', () => {
  const r = catalog.findChannel('dere tv')
  assert.equal(r.best!.channel.id, 'dere-tv')
  assert.equal(r.alternatives[0].channel.id, 'yerel-dere-tv')
  assert.ok(r.best!.score > r.alternatives[0].score)
})

test('case endings and other ways of writing a query', () => {
  assert.deepEqual(queryTokens("atv'yi aç"), ['atv', 'ac'])
  assert.deepEqual(queryTokens('TRT 1’e geç'), ['trt', '1', 'gec'])
  assert.deepEqual(queryTokens("Toute l'histoire"), ['toute', 'l', 'histoire'])
  assert.deepEqual(queryTokens('beinsports 1 ham'), ['beinspor', '1', 'raw'])
  // Words that are names of Object.prototype properties are plain words.
  for (const q of ['constructor', 'trt 1 constructor', '__proto__ tv', 'hasownproperty raw']) {
    assert.doesNotThrow(() => catalog.findChannel(q), q)
  }
})

test('a very long query is cut to a channel name length and answers at once', () => {
  const words = 'bein spor show tv kanal trt haber sinema seans max star aksiyon '.repeat(6000).slice(0, 65536)
  const started = performance.now()
  const long = catalog.findChannel(words)
  const ms = performance.now() - started
  const cut = catalog.findChannel(words.slice(0, 200))
  assert.equal(long.best?.variant.id, cut.best?.variant.id)
  assert.equal(long.best?.score, cut.best?.score)
  // Measured about 20 ms on a loaded laptop; the bound only catches the old seconds-long behaviour.
  assert.ok(ms < 1500, `${ms.toFixed(0)} ms`)
  assert.ok(queryTokens('x '.repeat(40000)).length <= 100)
})

test('film and series search still finds partial and long titles', () => {
  const c = new Catalog()
  const movie = (id: number, name: string) => ({ id, name, year: '', poster: '', groupId: 'm', ext: 'mp4', rating: 0, plot: '', genre: '', added: 0 })
  c.load({
    syncedAt: 1, live: [], series: [],
    movies: [
      movie(1, 'Yüzüklerin Efendisi: Kralın Dönüşü'), movie(2, 'The Lord of the Rings: The Return of the King Extended Edition'), movie(3, 'Kral Şakir'),
      movie(4, 'The Lord of the Rings: The Return of the King'),
      movie(5, 'Night of the Day of the Dawn of the Son of the Bride of the Return of the Revenge of the Terror'),
      movie(6, '12 Öfkeli Adam'), movie(7, 'On Bir Ayın Sultanı'), movie(8, "Charlie'nin Çikolata Fabrikası"), movie(9, '1001 Gece'),
    ],
    groups: [{ id: 'm', kind: 'movie', name: 'Filmler' }],
  })
  assert.equal(c.searchMovies('yüzüklerin efendisi')[0]?.id, 1)
  // A title typed in full is not cut short: the longer one it names comes before a shorter one.
  assert.equal(c.searchMovies('the lord of the rings the return of the king extended edition')[0]?.id, 2)
  assert.equal(c.searchMovies('The Lord of the Rings: The Return of the King Extended Edition')[0]?.id, 2)
  assert.equal(c.searchMovies('Night of the Day of the Dawn of the Son of the Bride of the Return of the Revenge of the Terror')[0]?.id, 5)
  // A number, or a title typed so far, lists the titles that start so.
  assert.ok(c.searchMovies('12').some((m) => m.id === 6))
  assert.ok(c.searchMovies('1001').some((m) => m.id === 9))
  assert.ok(c.searchMovies('On Bir A').some((m) => m.id === 7))
  assert.ok(c.searchMovies("Charlie'nin Ç").some((m) => m.id === 8))
  assert.ok(c.searchMovies("Charlie'nin Çi").some((m) => m.id === 8))
  assert.equal(c.searchMovies('kral şakir')[0]?.id, 3)
  assert.equal(c.searchMovies('x'.repeat(65536)).length, 0)
})

test('an exact tie between two channels is visible to the caller', () => {
  // Two local channels with one name: the caller sees both, with the same score, and can refuse to pick.
  const r = catalog.findChannel('Sema TV')
  assert.notEqual(r.alternatives[0].channel, r.best!.channel)
  assert.equal(r.alternatives[0].score, r.best!.score)
  assert.equal(r.ambiguous, true)
})

// What GET /api/search lists: findChannel with a limit, scores of 0.5 and up.
const listed = (q: string, options: Parameters<Catalog['findChannel']>[1] = { limit: 12 }) => {
  const r = catalog.findChannel(q, options)
  return [r.best, ...r.alternatives].filter((m) => m && m.score >= 0.5).map((m) => m!.channel.name)
}

test('"bir" after a home channel\'s name opens that channel, not a numbered rival', () => {
  // "Star TV bir aç" is "just put Star TV on". Where a channel of the name and the number 1 exists, "bir"
  // is that number, as it always was ("TRT bir aç" is TRT 1).
  const numbered = new Set<string>()
  const silent: string[] = []
  for (const channel of home) {
    if (/\d$/.test(channel.name)) continue
    for (const form of ['{n} bir aç', '{n} bir açar mısın', '{n} bir daha aç', '{n} kanalını bir aç']) {
      const q = form.replace('{n}', channel.name)
      const r = opens(q)
      if (!r) silent.push(q)
      else if (r.channel.name !== channel.name) numbered.add(`${channel.name} -> ${r.channel.name}`)
    }
  }
  assert.deepEqual(silent, [])
  assert.deepEqual([...numbered], ['TRT -> TRT 1', 'Zirve Spor -> Zirve Spor 1', 'Atlas Spor -> Atlas Spor 1', 'Galaksi Filmmix -> Galaksi Filmmix 1'])
})

test('talk after a home channel\'s name does not stop it from playing', () => {
  const wrong: string[] = []
  for (const channel of home) {
    for (const form of [
      '{n} canlı', '{n} canlı yayın', '{n} yayınını aç', '{n} canlı yayını aç', '{n} hemen aç', '{n} kanalını aç', '{n} lütfen',
      '{n} şimdi aç', '{n} bakalım', '{n} izleyelim', '{n} bi aç',
    ]) {
      const q = form.replace('{n}', channel.name)
      const r = opens(q)
      if (r?.channel.name !== channel.name) wrong.push(`${q} -> ${r?.channel.name ?? 'nothing'}`)
    }
  }
  assert.deepEqual(wrong, [])
  // Search lists it too.
  assert.equal(listed('TRT 1 canlı')[0], 'TRT 1')
  assert.equal(listed('show tv canlı')[0], 'Show TV')
  // A name that has the word keeps it.
  assert.equal(opens('canlı maç 1 aç')?.channel.name, 'Tribun Canlı Maç 1')
  assert.equal(opens('Göster TV canlı')?.channel.name, 'Göster TV')
})

test('a word that only resembles a word of a local name does not open it', () => {
  // "maçı" is one letter from "mavi": the "YEREL |" prefix nobody says is cheap only for a name said word
  // for word, so it does not make up for "Deniz".
  for (const q of ['maçı aç', 'maçı açar mısın', 'maçı aç lütfen', 'maçı izleyelim', 'maçı açsana']) assert.equal(opens(q), null, q)
  // The same for the first word of every local name of two words or more, said with its last letter wrong.
  const local = catalog.channels.filter((c) => /^(yerel|tr)-/.test(c.id))
  const opened: string[] = []
  let tried = 0
  for (const channel of local) {
    const words = channel.name.toLocaleLowerCase('tr').split(/\s+/).filter((w) => !['tv', 'hd', 'fhd'].includes(w))
    if (words.length < 2 || !/^[a-zçğıöşü]{4,}$/.test(words[0])) continue
    const slip = words[0].slice(0, -1) + (words[0].endsWith('a') ? 'e' : 'a')
    tried++
    if (opens(`${slip} aç`)?.channel === channel) opened.push(`${slip} aç -> ${channel.name}`)
  }
  assert.ok(tried > 40, String(tried))
  assert.deepEqual(opened, [])
  // Said in full the local name still plays.
  assert.equal(opens('mavi deniz aç')?.channel.name, 'Mavi Deniz')
  assert.equal(opens('Elke TV')?.channel.name, 'Elke TV')
})

test('a list is as generous as before: numbers, typed local names, glued words', () => {
  // A number alone lists the names that have it; only playing asks for the channel named by it.
  assert.equal(listed('24')[0], '24')
  for (const name of ['24 Kitchen', 'Puls 24', 'TVI 24']) assert.ok(listed('24').includes(name), name)
  assert.ok(listed('2').includes('TRT 2'))
  assert.equal(opens('2'), null)
  assert.deepEqual(listed('1001'), ['Sinema TV 1001'])
  // The split follows the caller: no limit plays (POST /api/play), a limit lists (GET /api/search), and
  // either can be asked for outright.
  assert.ok(!listed('2', {}).includes('TRT 2'))
  assert.ok(!listed('2', { limit: 12, play: true }).includes('TRT 2'))
  assert.ok(listed('2', { play: false }).includes('TRT 2'))
  // A caller that asks for more answers but also says which version to play is still playing.
  const playing = { limit: 10, variantOrder: ['uhd', 'fhd', 'hd', ''], preferred: () => undefined }
  assert.ok(!listed('2', playing).includes('TRT 2'))
  assert.equal(catalog.findChannel('Star TV bir aç', playing).best?.channel.name, 'Star TV')
  assert.notEqual(catalog.findChannel('sesi aç', playing).best?.channel.name, 'SF Kanalen')
  // A local name typed from its start lists it, its prefix nobody types left aside.
  assert.ok(listed('Galaksi F').includes('Galaksi Filmmix 1'))
  assert.ok(listed('Ergun T').includes('Ergun Türk TV'))
  assert.ok(listed('Kanal').includes('Kanal D'))
  // Another country's code glued to the next word ("FR" + "TV") still lists in a search, but never plays:
  // "sesi aç" is not "SE: SF KANALEN". A local name of that shape ("YEREL | GRTV") comes first.
  assert.ok(listed('FRTV').includes('TV Breizh'))
  assert.equal(listed('GRTV')[0], 'GRTV')
  assert.ok(listed('GRTV').includes('TV3 Kyma'))
  assert.equal(opens('GRTV')?.channel.name, 'GRTV')
  for (const q of ['sesi aç', 'sesi biraz aç', 'biraz sesi aç']) assert.equal(opens(q), null, q)
})

test('another country\'s channel named with a version opens the copy that has it', () => {
  const said: Array<[string, string, string]> = [
    ['NET5 FHD', 'nl-net5', 'FHD'], ['NAT GEO HD', 'fr-nat-geo', 'HD'], ['Eurosport 1 SD', 'de-eurosport-1', 'SD'],
    ['Eurosport 1 HD', 'de-eurosport-1', 'HD'], ['Eurosport 2 FHD', 'no-eurosport-2', 'FHD'], ['Nickelodeon FHD', 'es-nickelodeon', 'FHD'],
    // Of two copies with the version, the one with fewer other version words.
    ['History HD', 'us-history', 'HD'],
    // A name of a number only.
    ['#12', 'es-12', 'FHD'], ['#12 FHD', 'es-12', 'FHD'],
    // A noise word the name carries: the name that has it.
    ['Polsat Play HD', 'pl-polsat-play', 'HD'],
  ]
  for (const [q, id, label] of said) {
    const r = opens(q)
    assert.equal(r?.channel.id, id, q)
    assert.equal(r?.variant.label, label, q)
  }
  // Every one of them, by its shown name and a version label, opens a channel of that name.
  const fold = (s: string) => s.toLocaleLowerCase('tr').replace(/[^a-z0-9çğıöşü]/g, '')
  const other: string[] = []
  for (const channel of catalog.channels.filter((c) => c.country)) {
    for (const v of channel.variants) {
      if (v.label === 'Standart') continue
      const r = opens(`${channel.name} ${v.label}`, { includeHidden: true })
      if (!r || fold(r.channel.name) !== fold(channel.name)) other.push(`${channel.name} ${v.label} -> ${r?.channel.name ?? 'nothing'}`)
    }
  }
  assert.deepEqual(other, [])
  // A home channel with the version still comes before another country's copy of it.
  assert.equal(opens('TLC HD')?.channel.country, '')
})

test('a noise word that is the name, and an ending after a short name', () => {
  const said: Array<[string, string]> = [
    ["UK TV'yi aç", 'UK TV'], ["uk tv'ye geç", 'UK TV'], ['channel 4 aç', 'Channel 4'], ['Channel 4', 'Channel 4'],
    ['göster tv aç', 'Göster TV'], ['tv yüzü aç', 'TV 100'], ['tv yüze geç', 'TV 100'],
  ]
  for (const [q, name] of said) assert.equal(opens(q)?.channel.name, name, q)
  // Talk with nothing but a filler left is not a channel.
  assert.equal(opens('tv aç'), null)
})

test('a list keeps the names that share all words but one with a longer name', () => {
  // Searching "BeIN Spor 1" also lists BeIN Series 1: a word of the query left unmatched costs nothing
  // in a list, only in an answer that is played. The same for a name that glues a word onto "bein".
  for (const name of ['BeIN Series 1', 'BeIN Spor Max 1', 'Beinkupa Canlı 1']) assert.ok(listed('BeIN Spor 1').includes(name), name)
  for (const name of ['Sinema TV Aksiyon 2', 'Sinema TV Komedi 2']) assert.ok(listed('Sinema TV Aile 2').includes(name), name)
  // Every home name of three words or more lists the home names that differ from it in one word only.
  const words = (s: string) => s.split(/\s+/)
  const missing: string[] = []
  let pairs = 0
  for (const a of home) {
    for (const b of home) {
      const wa = words(a.name)
      const wb = words(b.name)
      if (a === b || wa.length !== wb.length || wa.length < 3) continue
      const differ = wa.map((w, i) => (w.toLowerCase() === wb[i].toLowerCase() ? -1 : i)).filter((i) => i >= 0)
      if (differ.length !== 1 || /\d/.test(wa[differ[0]] + wb[differ[0]])) continue
      pairs++
      if (!listed(a.name, { limit: 40 }).includes(b.name)) missing.push(`${a.name} -> ${b.name}`)
    }
  }
  assert.ok(pairs > 120, String(pairs))
  assert.deepEqual(missing, [])
  // The same for titles.
  const c = new Catalog()
  const movie = (id: number, name: string) => ({ id, name, year: '', poster: '', groupId: 'm', ext: 'mp4', rating: 0, plot: '', genre: '', added: 0 })
  const titles = [
    'Harry Potter and the Chamber of Secrets', 'Harry Potter and the Prisoner of Azkaban', 'Harry Potter and the Goblet of Fire',
    'Ice Age: The Meltdown', 'Ice Age: Dawn of the Dinosaurs', 'Star Wars: Return of the Jedi', 'Star Wars: The Last Jedi', 'Kral Şakir',
  ]
  c.load({ syncedAt: 1, live: [], series: [], movies: titles.map((t, i) => movie(i + 1, t)), groups: [{ id: 'm', kind: 'movie', name: 'Filmler' }] })
  const films = (q: string) => c.searchMovies(q, 12).map((m) => m.name)
  assert.deepEqual(films('Harry Potter and the Goblet of Fire').slice(0, 3).sort(), titles.slice(0, 3).sort())
  assert.deepEqual(films('Ice Age: Dawn of the Dinosaurs'), ['Ice Age: Dawn of the Dinosaurs', 'Ice Age: The Meltdown'])
  assert.ok(films('Star Wars: Return of the Jedi').includes('Star Wars: The Last Jedi'))
})

test('a list reading that leaves a word said out only adds names after the ones said', () => {
  // "Sport TV" also lists the Turkish "Spor" channels, after every "Sport TV".
  const sport = listed('Sport TV')
  assert.ok(sport.includes('TRT Spor'))
  assert.ok(sport.indexOf('Sport TV 6') < sport.indexOf('TRT Spor'), sport.join(', '))
  // "göster" is also the noise word "show": Göster TV first, then the other "... TV"s as before.
  const show = listed('Göster TV')
  assert.equal(show[0], 'Göster TV')
  assert.ok(show.includes('Halk TV'))
  // A name with "channel" comes before one without it, and a near name without it is still listed.
  const discovery = listed('Discovery Channel')
  assert.deepEqual(discovery.slice(0, discovery.indexOf('Discovery')).filter((n) => n !== 'Discovery Channel'), [])
  assert.ok(discovery.indexOf('Discovery') > 0)
  assert.ok(listed('Golf Channel').includes('VTM Gold'))
  // A number a filler left out leaves alone lists the names that only have the number, last.
  const four = listed('Channel 4')
  assert.equal(four[0], 'Channel 4')
  for (const name of ['TV4', 'PERDEFLIX.4', 'Seans Max 4']) assert.ok(four.includes(name), name)
  assert.ok(listed('Channel 4', { limit: 40 }).includes('RTL 4'))
  const one = listed('tv 1')
  assert.equal(one[0], 'TV1')
  assert.ok(one.indexOf('Limanaki TV1') < one.indexOf('Eurosport 1'), one.join(', '))
  assert.ok(listed('now tv').includes('NOW'))
  assert.equal(opens('now tv aç')?.channel.name, 'NOW')
  // A version word no name found carries ("ro" is heard as RAW) does not push names under the list.
  assert.ok(listed('TVP Ro').includes('TVP 3 Warszawa'))
})

test('a word misheard in a longer name still opens it, never a rival with another word there', () => {
  const said: Array<[string, string]> = [
    ['Atlas sbor Plus 1', 'Atlas Spor Plus 1'], ['BeIN spr Haber', 'BeIN Spor Haber'], ['Luna snema Aile', 'Luna Sinema Aile'],
    ['Luna si-fi aç', 'Luna Sci-Fi'], ['Orion si-fi', 'Orion Sci-Fi'], ['Sinema TV ale 2', 'Sinema TV Aile 2'],
  ]
  for (const [q, name] of said) assert.equal(opens(q)?.channel.name, name, q)
  // Every home name of three or four words, one word said with its second letter lost. Another channel
  // may only answer when every word of its name was said (fillers and a 1 aside): the slip left out, the
  // rest is that name ("Sinema TV Ale" is Sinema TV). A rival with another word in its place never does.
  const fold = (s: string) => s.toLocaleLowerCase('tr')
  let tried = 0
  let right = 0
  const rival: string[] = []
  for (const channel of home) {
    const words = channel.name.split(/\s+/)
    if (words.length < 3 || words.length > 4) continue
    words.forEach((w, i) => {
      if (!/^[a-zçğıöşü]{4,}$/i.test(w) || /^(tv|hd|fhd)$/i.test(w)) return
      const rest = words.filter((_, k) => k !== i).map(fold)
      const q = [...words.slice(0, i), w[0] + w.slice(2), ...words.slice(i + 1)].join(' ')
      const r = opens(q)
      tried++
      if (r?.channel.name === channel.name) right++
      else if (r && !r.channel.name.split(/\s+/).map(fold).every((x) => x === 'tv' || x === '1' || rest.some((s) => x.startsWith(s)))) rival.push(`${q} -> ${r.channel.name}`)
    })
  }
  assert.ok(tried > 180, String(tried))
  assert.ok(right > tried * 0.85, `${right} of ${tried}`)
  assert.deepEqual(rival, [])
})

test('a word after a name that may go on into a longer one does not open the shorter one', () => {
  // "TR: NR1 AŞK" and "GR: TV3 KYMA" exist: the prefix nobody says of "TR: NR1" and "YEREL | TV3" is
  // cheap only for a name said whole.
  for (const q of ['NR1 aşkı aç', 'TV3 kymayı aç', 'NR1 trk aç']) {
    const r = opens(q)
    assert.ok(!r || !['tr-nr1', 'yerel-tv3'].includes(r.channel.id), `${q} -> ${r?.channel.id}`)
  }
  assert.equal(opens('NR1 aç')?.channel.name, 'NR1')
  assert.equal(opens('TV3 aç')?.channel.name, 'TV3')
  assert.equal(opens('tv 1 aç hadi')?.channel.name, 'TV1')
  // An ending glued to a filler, or written apart after it, is not glued to the word before.
  for (const q of ['Bostanci Gunleri TVyi aç', 'Bostanci Gunleri TV i aç']) assert.equal(opens(q)?.channel.name, 'Bostanci Gunleri TV', q)
  assert.equal(opens('Polder & Molen TV i aç')?.channel.name, 'Polder & Molen TV')
  // A filler left out does not let a word count as only the first letters of a name word.
  for (const q of ['dam TV', 'ekn Türk TV']) assert.equal(opens(q), null, q)
})

test('a case ending written apart after a number word belongs to the number', () => {
  assert.deepEqual(queryTokens('zirve spor bir i aç'), ['zirve', 'spor', 'bir', 'ac'])
  assert.equal(opens('Zirve Spor bir i aç')?.channel.name, 'Zirve Spor 1')
  assert.equal(opens('Zirve Spor dokuz u aç')?.channel.name, opens('Zirve Spor dokuz aç')?.channel.name)
  // After "bir" an "a" is a word of its own.
  assert.equal(opens('bir A Spor aç')?.channel.name, 'A Spor')
  // "dört" written without its softened "d".
  assert.deepEqual(numberWordsToDigits(['dortu']), ['4'])
  assert.equal(opens('Galaksi Filmmix dörtü aç')?.channel.name, 'Galaksi Filmmix 4')
})
