// The guide reader: whatever a panel sends, it reads what it can, skips the rest, and takes time in
// proportion to the size. Every channel and programme here is invented.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { decodeText, parseXmltv, xmltvTime } from '../src/today/xmltv.ts'
import { istanbul } from '../src/today/time.ts'

const programme = (attrs: string, title: string, desc = '') => `<programme ${attrs}>\n  <title>${title}</title>\n  <desc>${desc}</desc>\n</programme>\n`

test('attributes are read in any order, with either quote, and the zoned time wins', () => {
  const xml = [
    '<?xml version="1.0" encoding="utf-8" ?><tv>',
    '<channel id="kuzey.demo"><display-name>KUZEY SPOR</display-name><display-name>Kuzey Spor HD</display-name></channel>',
    programme('start="20261224014500 +0300" stop="20261224033000 +0300" start_timestamp="1797893100" stop_timestamp="1797899400" channel="kuzey.demo" ', 'Birinci'),
    programme(`channel='kuzey.demo' stop="20261224050000 +0300" start='20261224033000 +0300'`, 'İkinci'),
    programme('stop_timestamp="1797908400" channel="kuzey.demo" start_timestamp="1797904800" start="20261224050000" stop="20261224060000"', 'Üçüncü'),
    '</tv>',
  ].join('\n')
  const guide = parseXmltv(xml)
  assert.deepEqual(guide.channels.get('kuzey.demo'), ['KUZEY SPOR', 'Kuzey Spor HD'])
  assert.deepEqual(guide.programmes.map((p) => [p.title, p.start, p.stop]), [
    ['Birinci', istanbul('2026-12-24', 1, 45), istanbul('2026-12-24', 3, 30)],
    ['İkinci', istanbul('2026-12-24', 3, 30), istanbul('2026-12-24', 5, 0)],
    // No zone written: the provider's timestamps say when.
    ['Üçüncü', 1797904800_000, 1797908400_000],
  ])
  assert.ok(guide.programmes.every((p) => p.channel === 'kuzey.demo'))
})

test('times: offsets, a missing zone taken as UTC, and nonsense refused', () => {
  assert.deepEqual(xmltvTime('20261224214500 +0300'), { ms: istanbul('2026-12-24', 21, 45), zoned: true })
  assert.deepEqual(xmltvTime('202612242145 -0100'), { ms: Date.UTC(2026, 11, 24, 22, 45), zoned: true })
  assert.deepEqual(xmltvTime('20261224214500'), { ms: Date.UTC(2026, 11, 24, 21, 45), zoned: false })
  assert.equal(xmltvTime('20261324214500 +0300'), null)
  assert.equal(xmltvTime('yarın akşam'), null)
  assert.equal(xmltvTime(undefined), null)
})

test('entities, CDATA and stray tags in text', () => {
  assert.equal(decodeText('Kuzey &amp; G&#252;ney &lt;Canl&#x131;&gt; &bilinmeyen; &quot;a&quot; &apos;b&apos;'), 'Kuzey & Güney <Canlı> &bilinmeyen; "a" \'b\'')
  assert.equal(decodeText('<![CDATA[Kuzey & Güney <b>]]> &amp; sonra'), 'Kuzey & Güney <b> & sonra')
  assert.equal(decodeText('ilk <i>yarı</i>\n\n  ikinci'), 'ilk yarı ikinci')
  assert.equal(decodeText('&#0; &#9999999; ok'), 'ok')
  const guide = parseXmltv(`<tv>${programme('start="20261224200000 +0300" stop="20261224220000 +0300" channel="a&amp;b"', '<![CDATA[KUZEY - GÜNEY / Canlı]]>', 'Kuzey &amp; Güney')}</tv>`)
  assert.equal(guide.programmes[0].channel, 'a&b')
  assert.equal(guide.programmes[0].title, 'KUZEY - GÜNEY / Canlı')
  assert.equal(guide.programmes[0].desc, 'Kuzey & Güney')
})

test('garbage, broken and unclosed elements are skipped and the rest is read', () => {
  const good = (title: string, h: number) => programme(`start="20261224${String(h).padStart(2, '0')}0000 +0300" stop="20261224${String(h + 1).padStart(2, '0')}0000 +0300" channel="k"`, title)
  const xml = [
    'çöp <<< >>> &&& </programme>',
    good('Bir', 10),
    '<programme start="20261224110000 +0300" channel="k"', // a tag that never ends before the next one
    good('İki', 12),
    '<programme start="20261224130000 +0300" channel="k"><title>Kapanmayan</title>', // never closed
    good('Üç', 14),
    '<programmes><programme/></programmes>',
    programme('start="dün" channel="k"', 'Saatsiz'),
    programme('start="20261224150000 +0300" stop="20261224160000 +0300"', 'Kanalsız'),
    '<programme start="20261224160000 +0300" channel="k"><desc>Başlıksız</desc></programme>',
    '<channel id=""><display-name>Kimliksiz</display-name></channel>',
    good('Dört', 17),
    '<programme start="20261224180000 +0300"',
  ].join('\n')
  const guide = parseXmltv(xml)
  assert.deepEqual(guide.programmes.map((p) => p.title), ['Bir', 'İki', 'Üç', 'Dört'])
  assert.equal(guide.channels.size, 0)
  assert.deepEqual(parseXmltv(''), { channels: new Map(), programmes: [] })
  assert.deepEqual(parseXmltv(undefined as unknown as string).programmes, [])
})

test('a stop written on the wrong day is moved to the next midnight; a missing one is filled in', () => {
  const xml = [
    // The last programme of a day whose stop says "00:00" of the same day.
    programme('start="20261225190000 +0300" stop="20261225000000 +0300" channel="k"', 'Gece yarısına kadar'),
    programme('start="20261225080000 +0300" channel="k"', 'Durmayan'),
    programme('start="20261225093000 +0300" stop="20261225100000 +0300" channel="k"', 'Sonraki'),
    programme('start="20261225220000 +0300" channel="j"', 'Tek'),
  ].join('')
  const byTitle = new Map(parseXmltv(xml).programmes.map((p) => [p.title, p]))
  assert.equal(byTitle.get('Gece yarısına kadar')!.stop, istanbul('2026-12-26', 0, 0))
  assert.equal(byTitle.get('Durmayan')!.stop, istanbul('2026-12-25', 9, 30))
  assert.equal(byTitle.get('Tek')!.stop, istanbul('2026-12-25', 23, 0))
})

test('a zero-length programme, or one whose stop is a little before its start, is not stretched to a day', () => {
  const xml = [
    programme('start="20261225140000 +0300" stop="20261225140000 +0300" channel="k"', 'Sıfır'),
    programme('start="20261225150000 +0300" stop="20261225155900 +0300" channel="k"', 'Sonraki'),
    programme('start="20261225170000 +0300" stop="20261225165900 +0300" channel="j"', 'Geri'),
    // The repair it was written for still works: the last programme of a day ending at "01:00" of the same day.
    programme('start="20261225230000 +0300" stop="20261225010000 +0300" channel="m"', 'Gece'),
  ].join('')
  const byTitle = new Map(parseXmltv(xml).programmes.map((p) => [p.title, p]))
  // Filled in like a missing stop: up to the next programme, or one hour.
  assert.equal(byTitle.get('Sıfır')!.stop, istanbul('2026-12-25', 15, 0))
  assert.equal(byTitle.get('Geri')!.stop, istanbul('2026-12-25', 18, 0))
  assert.equal(byTitle.get('Gece')!.stop, istanbul('2026-12-26', 1, 0))
})

test('a programme inside an XML comment is not read', () => {
  const good = programme('start="20261224100000 +0300" stop="20261224110000 +0300" channel="k"', 'Açık')
  const xml = `<tv><!-- eski kayıt ${programme('start="20261224090000 +0300" stop="20261224100000 +0300" channel="k"', 'Yorumda')} -->${good}<!-- kapanmayan yorum ${good}`
  assert.deepEqual(parseXmltv(xml).programmes.map((p) => p.title), ['Açık'])
})

test('one long broken field costs time in proportion to its length, and oversized fields are not read', async () => {
  const { recognize, stripMarkers, splitPair } = await import('../src/today/events.ts')
  const timed = (label: string, f: () => unknown) => {
    const at = performance.now()
    f()
    const ms = performance.now() - at
    assert.ok(ms < 500, `${label} took ${Math.round(ms)} ms`)
  }
  // Before, each of these took seconds and grew four-fold per doubling.
  timed('a run of "- " then x', () => stripMarkers('- '.repeat(40_000) + 'x'))
  timed('a run of dashes', () => stripMarkers('-'.repeat(80_000)))
  timed('a run of slashes', () => stripMarkers('/'.repeat(80_000)))
  timed('a side full of dashes', () => splitPair(`x${'-'.repeat(40_000)}x - y`))
  const head = '<tv><channel id="c"><display-name>KUZEY SPOR</display-name></channel>'
  const at = 'start="20261224140000 +0300" stop="20261224160000 +0300" channel="c"'
  timed('a tag of 80,000 letters with no "="', () => assert.equal(parseXmltv(`${head}<programme ${at} ${'a'.repeat(80_000)}><title>A - B</title></programme></tv>`).programmes.length, 0))
  timed('a title of 80,000 dashes', () => {
    const guide = parseXmltv(`${head}<programme ${at}><title>SUPER LIG (26-27) ${'- '.repeat(40_000)}X</title><desc>x</desc></programme></tv>`)
    assert.equal(guide.programmes.length, 0)
    recognize([{ channel: 'c', start: 0, stop: 3600_000, title: 'SUPER LIG (26-27) ' + '- '.repeat(40_000), desc: '/'.repeat(80_000) }])
  })
  // A description longer than any guide writes is left out; the programme stays.
  const long = parseXmltv(`<tv><programme ${at}><title>Kuzey - Güney</title><desc>${'uzun '.repeat(1000)}</desc></programme></tv>`).programmes
  assert.deepEqual(long.map((p) => [p.title, p.desc]), [['Kuzey - Güney', '']])
})

test('reading time grows with the size, also for broken input', () => {
  const rows: string[] = ['<tv>']
  for (let i = 0; i < 60_000; i++) {
    const start = istanbul('2026-12-24', 0, 0) + (i % 2000) * 15 * 60_000
    rows.push(programme(`start_timestamp="${start / 1000}" stop_timestamp="${start / 1000 + 900}" channel="k${i % 80}"`, `Program ${i} &amp; Diğeri`, 'Uzun bir açıklama metni '.repeat(4)))
  }
  rows.push('</tv>')
  const big = rows.join('')
  let at = performance.now()
  const guide = parseXmltv(big)
  const bigMs = performance.now() - at
  assert.equal(guide.programmes.length, 60_000)
  assert.ok(bigMs < 4000, `${big.length} characters took ${Math.round(bigMs)} ms`)

  // Several megabytes of tags that never end, or elements that never close.
  for (const broken of ['<programme start="1" channel="k" '.repeat(150_000), '<programme channel="k" start="20261224100000 +0300"><title>x</title>'.repeat(80_000), '<'.repeat(4_000_000)]) {
    at = performance.now()
    assert.equal(parseXmltv(broken).programmes.length, 0)
    const ms = performance.now() - at
    assert.ok(ms < 2000, `${broken.length} broken characters took ${Math.round(ms)} ms`)
  }
})
