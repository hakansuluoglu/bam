import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { describeSource, guessedAccount, parseSource } from '../src/provider/source.ts'
import { parseM3u } from '../src/provider/m3u.ts'
import { type Bam, startBam } from '../src/server.ts'
import { writeFileSafely } from '../src/state.ts'
import { type FakeCatalog, startFakeProvider } from './helpers/fake-provider.ts'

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
    '#EXTINF:-1 xui-id="101" tvg-id="TRT 1" tvg-name="TRT 1 HD" tvg-logo="http://x/l.png" group-title="ULUSAL KANALLAR",TRT 1 HD',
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
  assert.deepEqual([e[0].name, e[0].url, e[0].group, e[0].logo, e[0].tvgId, e[0].kind], ['TRT 1 HD', 'http://x/play/aaa', 'ULUSAL KANALLAR', 'http://x/l.png', 'TRT 1', 'live'])
  assert.equal(e[0].attrs['xui-id'], '101')
  assert.deepEqual([e[1].name, e[1].kind], ['Bir Film, Iki Hayat (2021)', 'movie'])
  assert.equal(e[2].kind, 'series')
  assert.deepEqual([e[3].name, e[3].group, e[3].kind], ['No attributes', 'Other', 'live'])
})

test('a write the disk cuts short leaves the saved file as it was', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bam-write-'))
  try {
    const file = join(dir, 'state.json')
    writeFileSafely(file, '{"source":"good"}')
    // A limit on file size stands in for a nearly full card: the kernel then writes what fits and says so.
    const script = `import { writeFileSafely } from ${JSON.stringify(new URL('../src/state.ts', import.meta.url).href)}
try { writeFileSafely(${JSON.stringify(file)}, 'x'.repeat(64 * 1024)); console.log('returned') } catch (e) { console.log('threw', e.code) }`
    const run = spawnSync('/bin/sh', ['-c', 'ulimit -f 16 && exec "$0" --input-type=module -e "$1"', process.execPath, script], { encoding: 'utf8' })
    assert.match(run.stdout, /^threw/, run.stdout + run.stderr)
    assert.equal(readFileSync(file, 'utf8'), '{"source":"good"}')
    assert.equal(existsSync(`${file}.tmp`), false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

const fakeChannels = (ids: number[], tag: string): FakeCatalog => ({
  groups: [{ id: '1', kind: 'live', name: 'ULUSAL' }], movies: [], series: [],
  live: ids.map((id, i) => ({ id, name: `${tag} ${i + 1} HD`, groupId: '1', logo: '', epgId: null })),
})

async function server(dir: string): Promise<Bam> {
  return startBam({ port: 0, host: '127.0.0.1', dataDir: dir, webDir: join(dir, 'web'), hlsDir: join(dir, 'hls'), tokens: 'open' })
}

const paste = async (bam: Bam, url: string) => {
  const r = await fetch(`${bam.base}/api/source`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url }) })
  return { status: r.status, body: await r.json() as any }
}

test('a new link that cannot be saved changes nothing; one whose catalogue cannot be saved is fetched again after a restart', async () => {
  const a = await startFakeProvider({ catalog: fakeChannels([11, 21], 'Alpha') })
  const b = await startFakeProvider({ catalog: fakeChannels([501, 502, 503], 'Beta') })
  const dir = mkdtempSync(join(tmpdir(), 'bam-save-'))
  let bam = await server(dir)
  try {
    assert.equal((await paste(bam, `${a.base}/get.php?username=demo&password=demo`)).status, 200)
    chmodSync(dir, 0o555)
    let refused
    try {
      refused = await paste(bam, `${b.base}/get.php?username=demo&password=demo`)
    } finally {
      chmodSync(dir, 0o755)
    }
    assert.equal(refused.status, 422)
    assert.match(refused.body.error, /^Ayarlar kaydedilemedi/)
    assert.doesNotMatch(refused.body.error, /bam-save/)
    assert.equal(bam.provider.sync.running, false)
    assert.ok(bam.provider.identity().startsWith(a.base))
    assert.equal(bam.catalog.entry(11)?.name, 'Alpha 1 HD')
    assert.ok(bam.provider.liveUrl(11)?.startsWith(a.base))

    // Room for the link but not for the catalogue: the old provider's catalogue must not outlive the switch.
    mkdirSync(join(dir, 'catalog.json.tmp'))
    assert.equal((await paste(bam, `${b.base}/get.php?username=demo&password=demo`)).status, 200)
    assert.equal(existsSync(join(dir, 'catalog.json')), false)
    rmSync(join(dir, 'catalog.json.tmp'), { recursive: true })
    await bam.stop()
    bam = await server(dir)
    await until('the new catalogue after the restart', () => bam.catalog.counts().channels === 3)
    assert.equal(bam.catalog.entry(11), undefined)
  } finally {
    chmodSync(dir, 0o755)
    await bam.stop()
    await a.close()
    await b.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a plain playlist whose address looks like a stream link of an account is read as a playlist, after restarts too', async () => {
  const lists = createServer((req, res) => {
    const path = new URL(req.url ?? '/', 'http://x').pathname
    if (path === '/tr/kanallar/1.m3u') {
      res.writeHead(200, { 'content-type': 'audio/x-mpegurl' })
      return void res.end('#EXTM3U\n#EXTINF:-1 group-title="ULUSAL",TRT 1 HD\nhttp://127.0.0.1:9/a\n#EXTINF:-1 group-title="ULUSAL",ATV HD\nhttp://127.0.0.1:9/b\n')
    }
    // A single channel's HLS playlist starts like a list but is not one.
    if (path === '/a/b/1.m3u8') return void res.writeHead(200).end('#EXTM3U\n#EXT-X-TARGETDURATION:10\n#EXT-X-MEDIA-SEQUENCE:1\n#EXTINF:10.0,\nseg1.ts\n')
    res.writeHead(404).end() // no panel here
  })
  await new Promise<void>((r) => lists.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${(lists.address() as AddressInfo).port}`
  const fake = await startFakeProvider({ catalog: fakeChannels([11, 21], 'Alpha') })
  const dir = mkdtempSync(join(tmpdir(), 'bam-list-'))
  let bam = await server(dir)
  try {
    assert.equal(guessedAccount(`${base}/tr/kanallar/1.m3u`), true)
    const pasted = await paste(bam, `${base}/tr/kanallar/1.m3u`)
    assert.equal(pasted.status, 200, JSON.stringify(pasted.body))
    assert.equal(pasted.body.account, null)
    assert.equal(pasted.body.counts.channels, 2)
    await bam.stop()
    bam = await server(dir)
    assert.equal(bam.provider.source?.kind, 'm3u')
    assert.equal((await fetch(`${bam.base}/api/sync`, { method: 'POST' })).status, 200)

    // Neither an account nor a channel list: the account's answer is the reason given, and nothing changes.
    const hls = await paste(bam, `${base}/a/b/1.m3u8`)
    assert.equal(hls.status, 422)
    assert.match(hls.body.error, /reddetti \(404\)/)
    assert.equal(bam.provider.identity(), `${base}/tr/kanallar/1.m3u`)
    // A real account's short stream link is still an account.
    const account = await paste(bam, `${fake.base}/demo/demo/11.ts`)
    assert.equal(account.status, 200)
    assert.equal(account.body.account.status, 'Active')
    await bam.stop()
    bam = await server(dir)
    assert.equal(bam.provider.source?.kind, 'xtream')
  } finally {
    await bam.stop()
    await fake.close()
    lists.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

/** Waits for something to become true instead of sleeping a fixed time: a loaded machine is slow, not wrong. */
async function until(what: string, check: () => boolean | Promise<boolean>, ms = 30_000): Promise<void> {
  const deadline = Date.now() + ms
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for: ${what}`)
    await sleep(50)
  }
}
