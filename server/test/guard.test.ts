// What a page of another website, a mistyped request or a hostile name must not be able to do.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { type Bam, startBam } from '../src/server.ts'
import { parseSource, sourceLink } from '../src/provider/source.ts'
import { type FakeCatalog, type FakeProvider, startFakeProvider } from './helpers/fake-provider.ts'

const catalog: FakeCatalog = {
  groups: [{ id: '1', kind: 'live', name: 'ULUSAL' }],
  live: [
    { id: 11, name: 'TRT 1 HD', groupId: '1', logo: '', epgId: null },
    { id: 21, name: 'ATV HD', groupId: '1', logo: '', epgId: null },
  ],
  movies: [],
  series: [],
}

async function setup(): Promise<{ bam: Bam; provider: FakeProvider; dir: string; done: () => Promise<void> }> {
  const provider = await startFakeProvider({ catalog })
  const dir = mkdtempSync(join(tmpdir(), 'bam-guard-'))
  const bam = await startBam({ port: 0, host: '127.0.0.1', dataDir: dir, webDir: join(dir, 'web'), hlsDir: join(dir, 'hls') })
  const res = await fetch(`${bam.base}/api/source`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ url: `${provider.base}/get.php?username=demo&password=demo&type=m3u_plus` }),
  })
  assert.equal(res.status, 200, await res.clone().text())
  return { bam, provider, dir, done: async () => { await bam.stop(); await provider.close(); rmSync(dir, { recursive: true, force: true }) } }
}

/** A request exactly as written: `fetch` would tidy the path and refuse some headers. */
function raw(bam: Bam, method: string, path: string, headers: Record<string, string> = {}, body?: string): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port: bam.port, method, path, headers }, (res) => {
      let text = ''
      // A stream answer never ends: its status is all that is needed.
      if (String(res.headers['content-type']).startsWith('video/')) {
        resolve({ status: res.statusCode ?? 0, body: '' })
        return void res.destroy()
      }
      res.on('data', (d) => (text += d))
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body: text }))
    })
    req.on('error', reject)
    req.end(body)
  })
}

test('a request line that is not an address costs its sender an error and nothing else', async () => {
  const t = await setup()
  try {
    for (const path of ['//', '///x', '/%', '/api/channels/%E0%A4%A', '/%00']) {
      const r = await raw(t.bam, 'GET', path)
      assert.ok(r.status >= 200 && r.status < 500, `${path} answered ${r.status}`)
    }
    assert.equal((await raw(t.bam, 'GET', '/api/status')).status, 200)
  } finally {
    await t.done()
  }
})

test('a page of another website can neither change things nor read them nor touch a stream', async () => {
  const t = await setup()
  try {
    const json = { 'content-type': 'application/json' }
    const form = { 'content-type': 'application/x-www-form-urlencoded' }
    const evil = 'http://evil.example'
    // A sandboxed frame names itself "null"; a form needs no permission to be sent.
    assert.equal((await raw(t.bam, 'POST', '/api/source', { ...form, origin: 'null' }, 'url=http://evil.example/get.php?username=a%26password=b')).status, 403)
    assert.equal((await raw(t.bam, 'POST', '/api/settings', { ...json, origin: evil }, '{"showHidden":true}')).status, 403)
    assert.equal((await raw(t.bam, 'GET', '/api/status', { origin: evil })).status, 403)
    assert.equal((await raw(t.bam, 'GET', '/live/c/atv.ts', { 'sec-fetch-site': 'cross-site' })).status, 403)
    assert.equal((await raw(t.bam, 'GET', '/live/c/atv.ts?s=made-up', { referer: `${evil}/page` })).status, 403)
    assert.equal(t.bam.relay.status().holding.length, 0)
    assert.match(readFileSync(join(t.dir, 'state.json'), 'utf8'), /username=demo/)
    // A name that is not this server's (another site's name pointed at this address).
    assert.equal((await raw(t.bam, 'GET', '/api/status', { host: 'evil.example' })).status, 403)
    assert.equal((await raw(t.bam, 'POST', '/api/settings', { ...json, host: 'evil.example', origin: evil }, '{}')).status, 403)
    // Our own pages, programs that name no page, and names of the home network are let through.
    const own = `http://127.0.0.1:${t.bam.port}`
    assert.equal((await raw(t.bam, 'POST', '/api/settings', { ...json, origin: own }, '{"showHidden":false}')).status, 200)
    assert.equal((await raw(t.bam, 'POST', '/api/settings', json, '{"showHidden":false}')).status, 200)
    assert.equal((await raw(t.bam, 'GET', '/api/status', { host: 'naber.local:8780' })).status, 200)
    assert.equal((await raw(t.bam, 'GET', '/api/status', { host: 'naber' })).status, 200)
    // The television app's reachability check comes from the app's own local page.
    assert.equal((await raw(t.bam, 'GET', '/ping.png', { origin: 'null', 'sec-fetch-site': 'cross-site' })).status, 200)
    // What the page was able to read is not offered to other sites either.
    const res = await fetch(`${t.bam.base}/api/status`)
    assert.equal(res.headers.get('access-control-allow-origin'), null)
    assert.doesNotMatch(await res.text(), /account demo/)
  } finally {
    await t.done()
  }
})

test('a request without a token joins or uses a free connection, and never pushes a stream out', async () => {
  const t = await setup()
  try {
    const tv = await fetch(`${t.bam.base}/live/c/trt-1.ts?s=tv-1`)
    assert.equal(tv.status, 200)
    const reader = tv.body!.getReader()
    await reader.read()
    assert.equal((await raw(t.bam, 'GET', '/live/c/atv.ts')).status, 409)
    assert.equal((await raw(t.bam, 'GET', '/live/c/trt-1.ts')).status, 200)
    await sleep(200)
    assert.deepEqual(t.bam.relay.status().holding, ['live:11'])
    assert.equal(t.bam.relay.taken('tv-1').taken, false)
    await reader.cancel()
  } finally {
    await t.done()
  }
})

test('a link that fails leaves the working one in place', async () => {
  const t = await setup()
  try {
    const before = readFileSync(join(t.dir, 'state.json'), 'utf8')
    for (const url of [`${t.provider.base}/get.php?username=wrong&password=x`, `${t.provider.base}/nothing-here.m3u`, 'http://user:secret@127.0.0.1:9/list.m3u']) {
      const res = await fetch(`${t.bam.base}/api/source`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url }) })
      assert.equal(res.status, 422)
      assert.doesNotMatch(await res.text(), /secret|127\.0\.0\.1/)
    }
    assert.equal(JSON.parse(readFileSync(join(t.dir, 'state.json'), 'utf8')).source, JSON.parse(before).source)
    const status = await (await fetch(`${t.bam.base}/api/status`)).json() as any
    assert.equal(status.configured, true)
    assert.equal(status.counts.channels, 2)
    assert.equal(status.sync.error, null)
  } finally {
    await t.done()
  }
})

test('pasted links are read as people paste them', () => {
  const xtream = (link: string) => {
    const s = parseSource(link)
    assert.equal(s.kind, 'xtream', link)
    assert.deepEqual(parseSource(sourceLink(s)), s, link)
    return s as { base: string; username: string; password: string }
  }
  assert.deepEqual(xtream('http://h.example:8080/playlist/ali/pw/m3u_plus?output=ts'), { kind: 'xtream', base: 'http://h.example:8080', username: 'ali', password: 'pw' })
  assert.equal(xtream('h.example:8080/get.php?username=ali&password=pw').base, 'http://h.example:8080')
  assert.equal(xtream('"http://h.example/get.php?username=ali&amp;password=pw" bunu dene').password, 'pw')
  assert.equal(xtream('http://h.example/panel/get.php?username=ali&password=pw').base, 'http://h.example/panel')
  assert.equal(xtream('http://h.example/playlist/ali/100%pw/m3u_plus').password, '100%pw')
  assert.equal(xtream('http://h.example:8080/ali/pw/1234').username, 'ali')
  assert.equal(parseSource('https://example.org/playlist/2024/turkey.m3u').kind, 'm3u')
  assert.throws(() => parseSource('http://ali:pw@h.example/list.m3u'), /user name in front/)
})
