import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { indexItems, resolve, scoreTokens } from '../src/catalog/resolve.ts'
import { editDistance, numberWordsToDigits, tokenize } from '../src/catalog/text.ts'

// Real channel names from the test provider (names and groups only, no links).
const live = JSON.parse(readFileSync(new URL('./fixtures/live-names.json', import.meta.url), 'utf8'))
const index = indexItems(live)
const pick = (q: string) => resolve(index, q).best?.item.name

test('tokenize folds Turkish letters and splits letters from digits', () => {
  assert.deepEqual(tokenize('BeIN SPORTS 1'), ['bein', 'spor', '1'])
  assert.deepEqual(tokenize('beinsport1'), ['beinspor', '1'])
  assert.deepEqual(tokenize('TV8.5 HD'), ['tv', '8.5', 'hd'])
  assert.deepEqual(tokenize('TRT 1 FHD [-hevc-]'), ['trt', '1', 'fhd', 'hevc'])
  assert.deepEqual(tokenize('BeIN SPOR 1 (10k) FEED'), ['bein', 'spor', '1', '10k', 'feed'])
  assert.deepEqual(tokenize('BeIN Spor 1 50 FPS'), ['bein', 'spor', '1', '50fps'])
  assert.deepEqual(tokenize('ÜLKE TV İSTANBUL ışık'), ['ulke', 'tv', 'istanbul', 'isik'])
  assert.deepEqual(tokenize('TRT 4K'), ['trt', '4k'])
})

test('number words become digits', () => {
  assert.deepEqual(numberWordsToDigits(['trt', 'bir']), ['trt', '1'])
  assert.deepEqual(numberWordsToDigits(['yirmi', 'dort']), ['24'])
  assert.deepEqual(numberWordsToDigits(['uc', 'yuz', 'altmis']), ['360'])
  assert.deepEqual(numberWordsToDigits(['tv', 'sekiz', 'bucuk']), ['tv', '8.5'])
  assert.deepEqual(numberWordsToDigits(['tv', 'yuz']), ['tv', '100'])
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
  assert.equal(r.best?.item.name, 'BeIN Spor 1 RAW KUTU')
  assert.equal(r.best?.item.id, 34623)
  assert.equal(r.ambiguous, false)
})

test('the same channel said in other ways', () => {
  for (const q of [
    'bein sport 1 raw', 'bein sports 1 raw', 'beIN SPORTS 1 RAW', 'beinspor1 raw', 'bein spor bir raw',
    'bein sport 1 raw kanalını aç', 'beinsports 1 ham', 'bein spor 1 raw kutu',
  ]) {
    assert.equal(pick(q), 'BeIN Spor 1 RAW KUTU', q)
  }
})

test('a named quality picks that entry', () => {
  assert.equal(pick('bein sport 1 4k'), 'BeIN Spor 1 4K')
  assert.equal(pick('bein sports 2 uhd'), 'BeIN Spor 2 UHD')
  assert.equal(pick('bein spor 1 50 fps'), 'BeIN Spor 1 50 FPS')
  assert.equal(pick('trt 1 raw'), 'TRT 1 RAW')
  assert.equal(pick('trt spor 4k'), 'TRT SPOR 4K')
  assert.equal(pick('show tv hevc'), 'SHOW TV FHD [-hevc-]')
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
  assert.ok(names.includes('BeIN Spor 1 RAW KUTU'))
  assert.ok(names.includes('BeIN Spor 1 HD -2'))
  assert.ok(names.includes('BeIN SPOR 1 (10k) FEED'))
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
    assert.equal(pick(heard), 'BeIN Spor 1 RAW KUTU', heard)
  }
})
