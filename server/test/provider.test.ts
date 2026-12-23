import { test } from 'node:test'
import assert from 'node:assert/strict'
import { describeSource, parseSource } from '../src/provider/source.ts'
import { parseM3u } from '../src/provider/m3u.ts'

test('playlist links of an Xtream panel reveal the account', () => {
  assert.deepEqual(parseSource('http://tv.example:80/playlist/ali/s3cret/m3u_plus?output=ts'), {
    kind: 'xtream', base: 'http://tv.example', username: 'ali', password: 's3cret',
  })
  assert.deepEqual(parseSource(' http://tv.example:8080/get.php?username=ali&password=s3cret&type=m3u_plus&output=ts '), {
    kind: 'xtream', base: 'http://tv.example:8080', username: 'ali', password: 's3cret',
  })
  assert.deepEqual(parseSource('https://tv.example/live/ali/s3cret/123.ts'), {
    kind: 'xtream', base: 'https://tv.example', username: 'ali', password: 's3cret',
  })
})

test('any other link is a plain playlist', () => {
  assert.deepEqual(parseSource('https://example.org/lists/tr.m3u'), { kind: 'm3u', url: 'https://example.org/lists/tr.m3u' })
})

test('things that are not links are refused in plain words', () => {
  assert.throws(() => parseSource('hello'), /does not look like a link/)
  assert.throws(() => parseSource('ftp://x/y.m3u'), /Only http/)
})

test('a described source never shows the password', () => {
  const text = describeSource(parseSource('http://tv.example/playlist/ali/s3cret/m3u_plus'))
  assert.ok(!text.includes('s3cret'))
})

test('playlist entries: attributes, CRLF line ends, commas in titles, kinds', () => {
  const text = [
    '#EXTM3U',
    '#EXTINF:-1 xui-id="15" tvg-id="TRT 1" tvg-name="TRT 1 HD" tvg-logo="http://x/l.png" group-title="ULUSAL",TRT 1 HD',
    'http://x/play/aaa',
    '#EXTINF:-1 tvg-name="Bir Film, Iki Hayat (2021)" group-title="FILM",Bir Film, Iki Hayat (2021)',
    'http://x/play/bbb#.mkv',
    '#EXTINF:-1 group-title="DIZI",Gibi S05E01',
    'http://x/series/u/p/77.mp4',
    '#EXTINF:-1,No attributes',
    '#EXTGRP:Other',
    'http://x/live/1.ts',
  ].join('\r\n')
  const e = parseM3u(text)
  assert.equal(e.length, 4)
  assert.deepEqual([e[0].name, e[0].url, e[0].group, e[0].logo, e[0].tvgId, e[0].kind], ['TRT 1 HD', 'http://x/play/aaa', 'ULUSAL', 'http://x/l.png', 'TRT 1', 'live'])
  assert.equal(e[0].attrs['xui-id'], '15')
  assert.deepEqual([e[1].name, e[1].kind], ['Bir Film, Iki Hayat (2021)', 'movie'])
  assert.equal(e[2].kind, 'series')
  assert.deepEqual([e[3].name, e[3].group, e[3].kind], ['No attributes', 'Other', 'live'])
})
