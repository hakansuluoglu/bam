// What a page of another website, a mistyped request or a hostile name must not be able to do.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { type Server, createServer, request } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { Catalog } from '../src/catalog/store.ts'
import { Hub } from '../src/control/hub.ts'
import { createApp } from '../src/http/app.ts'
import { ProviderHolder } from '../src/provider/holder.ts'
import { Relay } from '../src/relay/manager.ts'
import { type Bam, startBam } from '../src/server.ts'
import { State } from '../src/state.ts'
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
  const bam = await startBam({ port: 0, host: '127.0.0.1', dataDir: dir, webDir: join(dir, 'web'), hlsDir: join(dir, 'hls'), tokens: 'open' })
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
    assert.equal((await raw(t.bam, 'GET', '/api/status', { host: 'evsunucu.local:8780' })).status, 200)
    assert.equal((await raw(t.bam, 'GET', '/api/status', { host: 'evsunucu' })).status, 200)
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

test('a made-up token is worth no more than none: only this server\'s screens can push a stream out', async () => {
  // The server as it runs at home: tokens count only with the key its own screens are given.
  const provider = await startFakeProvider({ catalog })
  const dir = mkdtempSync(join(tmpdir(), 'bam-key-'))
  let bam = await startBam({ port: 0, host: '127.0.0.1', dataDir: dir, webDir: join(dir, 'web'), hlsDir: join(dir, 'hls') })
  try {
    const json = (path: string, body: object) => fetch(`${bam.base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json() as Promise<any>)
    await json('/api/source', { url: `${provider.base}/get.php?username=demo&password=demo&type=m3u_plus` })
    const tv = await json('/api/devices/register', { kind: 'tv' })
    assert.match(tv.key, /^[a-z0-9]{16}$/)
    // The television plays TRT 1 with a token of its own.
    assert.equal((await raw(bam, 'GET', `/live/c/trt-1.ts?s=${tv.key}.tv1`)).status, 200)
    // A page elsewhere (or a program) invents a token for another channel: refused, the television plays on.
    const stranger = await raw(bam, 'GET', '/live/c/atv.ts?s=made-up-1')
    assert.equal(stranger.status, 409)
    assert.equal(JSON.parse(stranger.body).code, 'taken')
    assert.deepEqual(bam.relay.gate.holding(), ['live:11'])
    assert.equal((await raw(bam, 'GET', '/live/c/trt-1.ts?s=made-up-2')).status, 200, 'watching along is fine')
    // The phone, which has the key, does take it.
    assert.equal((await raw(bam, 'GET', `/live/c/atv.ts?s=${tv.key}.ph1`)).status, 200)
    assert.deepEqual(bam.relay.gate.holding(), ['live:21'])
    // The key is in every screen's hello, and survives a restart (open screens keep working).
    const hello = await new Promise<string>((resolve, reject) => {
      const req = request({ host: '127.0.0.1', port: bam.port, path: `/api/events?device=${tv.device.id}` }, (res) => {
        let text = ''
        res.on('data', (d) => { text += d; if (text.includes('event: hello') && text.includes('\n\n', text.indexOf('event: hello'))) { resolve(text); res.destroy() } })
      })
      req.on('error', reject)
      req.end()
    })
    assert.ok(hello.includes(`"key":"${tv.key}"`))
    await bam.stop()
    bam = await startBam({ port: 0, host: '127.0.0.1', dataDir: dir, webDir: join(dir, 'web'), hlsDir: join(dir, 'hls') })
    assert.equal((await json('/api/devices/register', { kind: 'phone' })).key, tv.key)
  } finally {
    await bam.stop()
    await provider.close()
    rmSync(dir, { recursive: true, force: true })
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

test('a screen that registers with something other than text for its name or id breaks nothing', async () => {
  const provider = await startFakeProvider({ catalog })
  const dir = mkdtempSync(join(tmpdir(), 'bam-guard-'))
  // Left behind by an earlier version that stored whatever a screen sent (seen recently, so not forgotten).
  writeFileSync(join(dir, 'state.json'), JSON.stringify({ devices: { 'phone-bad1': { name: ['Mutfak'], kind: 'phone', seenAt: Date.now() }, 'phone-bad2': 'x' } }))
  let bam = await startBam({ port: 0, host: '127.0.0.1', dataDir: dir, webDir: join(dir, 'web'), hlsDir: join(dir, 'hls'), tokens: 'open' })
  try {
    bam.tv.launch = async () => false
    const post = async (path: string, body: unknown) => {
      const r = await fetch(`${bam.base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
      return { status: r.status, body: await r.json() as any }
    }
    assert.equal((await post('/api/source', { url: `${provider.base}/get.php?username=demo&password=demo` })).status, 200)
    const odd = await post('/api/devices/register', { kind: 'phone', name: ['Salon'], id: ['phone-abcd'] })
    assert.equal(odd.status, 200)
    assert.equal(odd.body.device.name, 'Telefon')
    assert.match(odd.body.device.id, /^phone-[0-9a-f]{8}$/)
    for (const device of ['tv', 'Mutfak', 'Salon', odd.body.device.id]) {
      const r = await post('/api/play', { channelId: 'trt-1', device, warm: false, launch: false })
      assert.equal(r.status, device === 'Salon' ? 404 : 200, `${device}: ${JSON.stringify(r.body)}`)
    }
    // Names that every plain object has are not devices.
    for (const id of ['constructor', '__proto__', 'toString']) assert.equal((await raw(bam, 'GET', `/api/events?device=${id}`)).status, 404, id)
    // A restart reads the names back as text.
    await bam.stop()
    bam = await startBam({ port: 0, host: '127.0.0.1', dataDir: dir, webDir: join(dir, 'web'), hlsDir: join(dir, 'hls'), tokens: 'open' })
    bam.tv.launch = async () => false
    assert.ok(bam.hub.devices().every((d) => typeof d.name === 'string'))
    assert.equal((await post('/api/play', { channelId: 'trt-1', device: 'Mutfak', warm: false, launch: false })).status, 200)
  } finally {
    await bam.stop()
    await provider.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('film and episode ids longer than any provider uses are refused plainly', async () => {
  const t = await setup()
  try {
    const long = '9'.repeat(300)
    for (const path of [`/vod/episode/${long}.mp4?s=x1`, `/vod/movie/${'1'.repeat(13)}.mkv?s=x2`]) {
      assert.equal((await raw(t.bam, 'GET', path)).status, 404, path)
      assert.equal((await raw(t.bam, 'HEAD', path)).status, 404, path)
    }
    const json = { 'content-type': 'application/json' }
    for (const body of [{ episodeId: long }, { episodeId: '12abc' }, { movieId: '1'.repeat(13) }]) {
      const r = await raw(t.bam, 'POST', '/api/play', json, JSON.stringify({ ...body, launch: false }))
      assert.equal(r.status, 404, JSON.stringify(body))
    }
    assert.equal(t.bam.relay.status().vod, null)
  } finally {
    await t.done()
  }
})

/** A picture host and a service only this machine reaches, both on localhost. */
async function pictureHosts() {
  const seen: string[] = []
  const internalSeen: string[] = []
  const listen = async (server: Server) => {
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  }
  const internal = createServer((req, res) => {
    internalSeen.push(req.url ?? '')
    res.writeHead(200, { 'content-type': 'image/png' }).end('INTERNAL')
  })
  const internalBase = await listen(internal)
  const pictures = createServer((req, res) => {
    seen.push(req.url ?? '')
    const path = new URL(req.url ?? '/', 'http://x').pathname
    if (path === '/moved') return void res.writeHead(302, { location: '/logo/a.png' }).end()
    if (path === '/away') return void res.writeHead(302, { location: `${internalBase}/admin?reboot=1` }).end()
    const loop = /^\/loop\/(\d+)$/.exec(path)
    if (loop) return void res.writeHead(302, { location: `/loop/${Number(loop[1]) + 1}` }).end()
    if (path.startsWith('/logo/')) return void res.writeHead(200, { 'content-type': 'image/png' }).end(Buffer.alloc(300 * 1024, path))
    res.writeHead(404).end()
  })
  const base = await listen(pictures)
  return { base, seen, internalSeen, close: () => { pictures.close(); internal.close() } }
}

/** The HTTP layer alone, on a catalogue whose channel logos are the given addresses. */
async function pictureApp(dir: string, logos: string[], imageCacheBytes: number) {
  const state = new State(join(dir, 'state.json'))
  const catalog = new Catalog()
  catalog.load({
    syncedAt: 1, movies: [], series: [], groups: [{ id: '1', kind: 'live', name: 'ULUSAL' }],
    live: logos.map((logo, i) => ({ id: i + 1, name: `Kanal ${i + 1}`, group: '1', groupId: '1', logo, epgId: null })),
  } as any)
  const hub = new Hub(state)
  const relay = new Relay({ liveUrl: () => undefined, vodUrl: () => undefined, userAgent: 'test', selfBase: () => '' })
  const tv: any = { view: () => ({}), scan: async () => [], install: () => ({}), renew: async () => {}, launch: async () => false }
  const server = createApp({
    state, catalog, hub, relay, provider: new ProviderHolder(state, catalog, join(dir, 'catalog.json')), webDir: join(dir, 'web'), dataDir: dir,
    imgDir: join(dir, 'img'), imageCacheBytes, tv, addresses: [], appName: 'Bam', version: '0', log: () => {},
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  return {
    get: async (u: string) => {
      const r = await fetch(`${base}/img?u=${encodeURIComponent(u)}`)
      await r.arrayBuffer()
      return r.status
    },
    close: async () => { hub.close(); await relay.closeAll(); server.closeAllConnections(); await new Promise<void>((r) => server.close(() => r())) },
  }
}

test('only the very pictures the catalogue names are fetched, and redirects stay among its picture hosts', async () => {
  const hosts = await pictureHosts()
  const dir = mkdtempSync(join(tmpdir(), 'bam-img-'))
  const p = hosts.base
  const app = await pictureApp(dir, [`${p}/logo/a.png`, `${p}/moved`, `${p}/away`, `${p}/loop/0`], 300 * 1024 * 1024)
  try {
    assert.equal(await app.get(`${p}/logo/a.png`), 200)
    // Another address on the same host, or the same picture with something added, is not in the catalogue.
    assert.equal(await app.get(`${p}/logo/a.png?n=1`), 403)
    assert.equal(await app.get(`${p}/logo/never-named.png`), 403)
    assert.equal(readdirSync(join(dir, 'img')).length, 2) // the picture and its type
    // A redirect on the same host is followed; one to an address the catalogue does not name is not.
    assert.equal(await app.get(`${p}/moved`), 200)
    assert.equal(await app.get(`${p}/away`), 404)
    assert.deepEqual(hosts.internalSeen, [])
    // Nor is an endless chain.
    assert.equal(await app.get(`${p}/loop/0`), 404)
    assert.ok(hosts.seen.filter((u) => u.startsWith('/loop/')).length <= 4, hosts.seen.join(' '))
  } finally {
    await app.close()
    hosts.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('the picture folder stays under its limit, keeping what was used last', async () => {
  const hosts = await pictureHosts()
  const dir = mkdtempSync(join(tmpdir(), 'bam-img-'))
  const url = (name: string) => `${hosts.base}/logo/${name}.png`
  const file = (name: string) => join(dir, 'img', createHash('sha1').update(url(name)).digest('hex'))
  const used = () => readdirSync(join(dir, 'img')).reduce((sum, f) => sum + statSync(join(dir, 'img', f)).size, 0)
  // Room for three pictures of 300 KB.
  let app = await pictureApp(dir, ['a', 'b', 'c', 'd', 'e'].map(url), 1024 * 1024)
  try {
    for (const name of ['a', 'b', 'c']) assert.equal(await app.get(url(name)), 200)
    assert.equal(await app.get(url('a')), 200) // looked at again: now the most recent
    for (const name of ['d', 'e']) assert.equal(await app.get(url(name)), 200)
    await until('the folder to be back under its limit', () => used() <= 1024 * 1024)
    assert.deepEqual(['a', 'b', 'c', 'd', 'e'].map((n) => existsSync(file(n))), [true, false, false, true, true])
    // After a restart a kept picture is served as it is, even one the catalogue no longer names.
    await app.close()
    app = await pictureApp(dir, [], 1024 * 1024)
    const before = hosts.seen.length
    assert.equal(await app.get(url('e')), 200)
    assert.equal(hosts.seen.length, before)
    assert.equal(await app.get(url('b')), 403)
  } finally {
    await app.close()
    hosts.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a folder filled before there was a limit is brought down a few pictures at a time, the newest kept', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bam-img-'))
  const imgDir = join(dir, 'img')
  mkdirSync(imgDir)
  // A thousand pictures of 100 bytes (and 9 for the type), each used a minute after the one before.
  const count = 1000
  const names: string[] = []
  const now = Date.now() / 1000
  for (let i = 0; i < count; i++) {
    const name = createHash('sha1').update(`old-${i}`).digest('hex')
    names.push(name)
    writeFileSync(join(imgDir, name), Buffer.alloc(100))
    writeFileSync(join(imgDir, `${name}.type`), 'image/png')
    utimesSync(join(imgDir, name), now - (count - i) * 60, now - (count - i) * 60)
  }
  // Room for a hundred; trimmed to ninety.
  const app = await pictureApp(dir, [], 109 * 100)
  try {
    // Any request makes the server read the folder; the streams share its process, so deleting the
    // backlog in one go would stop them all meanwhile. Here the folder is looked at between steps.
    assert.equal(await app.get('http://127.0.0.1:1/x.png'), 403)
    const seen = new Set<number>()
    const deadline = Date.now() + 60_000
    for (let files = readdirSync(imgDir).length; files > 2 * 90; files = readdirSync(imgDir).length) {
      seen.add(files)
      if (Date.now() > deadline) throw new Error(`still ${files} files`)
      await sleep(1)
    }
    assert.ok([...seen].some((n) => n < 2 * count && n > 2 * 90), `only saw ${[...seen].join(', ')}`)
    const left = names.filter((n) => existsSync(join(imgDir, n)))
    assert.deepEqual(left, names.slice(count - 90))
  } finally {
    await app.close()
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
