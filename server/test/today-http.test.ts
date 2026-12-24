// Bugün through the real server and the stand-in panel: GET /api/today and POST /api/today/<id>/channel,
// the guide fetched once and never as a stream connection, a guide that fails, and a source that has
// no guide. The clock is injected; the panel's guide is the made-up one (helpers/fake-guide.ts).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type Bam, startBam } from '../src/server.ts'
import { istanbul } from '../src/today/time.ts'
import { demoCatalog } from '../dev/demo-catalog.ts'
import { type FakeProvider, startFakeProvider } from './helpers/fake-provider.ts'

const MIDDAY = istanbul('2026-12-24', 13, 0)

interface Setup { bam: Bam; provider: FakeProvider; dir: string; clock: { now: number }; done: () => Promise<void> }

async function setup(prepare: (provider: FakeProvider) => void = () => {}): Promise<Setup> {
  const provider = await startFakeProvider({ catalog: demoCatalog(), guideAt: MIDDAY })
  prepare(provider)
  const dir = mkdtempSync(join(tmpdir(), 'bam-today-http-'))
  const clock = { now: MIDDAY }
  const bam = await startBam({ port: 0, host: '127.0.0.1', dataDir: dir, webDir: join(dir, 'web'), hlsDir: join(dir, 'hls'), tokens: 'open', now: () => clock.now })
  const res = await fetch(`${bam.base}/api/source`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ url: `${provider.base}/get.php?username=demo&password=demo&type=m3u_plus` }),
  })
  assert.equal(res.status, 200, await res.clone().text())
  return { bam, provider, dir, clock, done: async () => { await bam.stop(); await provider.close(); rmSync(dir, { recursive: true, force: true }) } }
}

const get = async (bam: Bam, headers: Record<string, string> = {}) => {
  const res = await fetch(`${bam.base}/api/today`, { headers })
  return { status: res.status, body: await res.json() as any }
}
const choose = async (bam: Bam, id: string, body: unknown, headers: Record<string, string> = {}) => {
  const res = await fetch(`${bam.base}/api/today/${encodeURIComponent(id)}/channel`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) })
  return { status: res.status, body: await res.json() as any }
}

test('GET /api/today: the day from the provider\'s guide, channels from the list, fetched once and never as a connection', async () => {
  const t = await setup()
  try {
    const { status, body } = await get(t.bam)
    assert.equal(status, 200)
    assert.deepEqual(Object.keys(body).sort(), ['day', 'events', 'guide', 'now', 'scores', 'tomorrowDate'])
    assert.deepEqual([body.day, body.tomorrowDate, body.now, body.scores], ['2026-12-24', '2026-12-25', MIDDAY, null])
    assert.deepEqual(Object.keys(body.guide).sort(), ['available', 'error', 'fetchedAt', 'from', 'holes', 'to'])
    assert.deepEqual(body.guide.holes, [{ channelId: 'zirve-spor-2', name: 'Zirve Spor 2', from: '20:00', to: '24:00' }])
    assert.equal(body.events.length, 9)
    const fields = ['channels', 'chosen', 'competition', 'id', 'kind', 'liveMark', 'night', 'notInList', 'replay', 'round', 'score', 'sides', 'start', 'state', 'stop', 'title']
    for (const e of body.events) {
      assert.deepEqual(Object.keys(e).sort(), fields)
      assert.equal(e.score, null)
      assert.ok(e.channels.length > 0)
      for (const c of e.channels) {
        assert.equal(c.certainty, 'guide')
        assert.equal(t.bam.catalog.channel(c.channelId)?.name, c.name)
      }
    }
    assert.deepEqual(body.events.map((e: any) => e.state), ['live', 'live', 'soon', 'later', 'later', 'later', 'tomorrow', 'tomorrow', 'done'])
    assert.deepEqual(body.events[0].competition, { key: 'super-lig', name: 'Süper Lig' })
    assert.deepEqual(body.events.at(-1).replay, { start: MIDDAY + 2 * 3600_000, channelId: 'zirve-spor', name: 'Zirve Spor' })
    // The film on the local channel, the summary show and the pre-match show are not there.
    assert.ok(!JSON.stringify(body.events).match(/Kayıp Şehir|Özet|Maç Önü/))

    await get(t.bam)
    assert.equal(t.provider.guide.requests, 1)
    assert.equal(t.provider.stats.connections, 0)
    assert.equal(t.bam.relay.current().length, 0)

    // Another site's page may not read it.
    assert.equal((await get(t.bam, { origin: 'http://evil.example' })).status, 403)
  } finally {
    await t.done()
  }
})

test('POST /api/today/<id>/channel stores the household\'s choice, checked and kept', async () => {
  const t = await setup()
  try {
    const live = (await get(t.bam)).body.events[0]
    const ok = await choose(t.bam, live.id, { channelId: 'zirve-spor' })
    assert.equal(ok.status, 200)
    assert.deepEqual(ok.body, { ok: true, id: live.id, chosen: { channelId: 'zirve-spor', name: 'Zirve Spor' } })
    const after = (await get(t.bam)).body.events[0]
    assert.deepEqual(after.chosen, { channelId: 'zirve-spor', name: 'Zirve Spor' })
    assert.equal(after.channels[0].channelId, 'zirve-spor')

    assert.deepEqual(await choose(t.bam, 'super-lig.yok.boyle.2026-12-24', { channelId: 'zirve-spor' }), { status: 404, body: { error: 'Bu maç artık listede yok' } })
    assert.deepEqual(await choose(t.bam, live.id, { channelId: 'olmayan-kanal' }), { status: 404, body: { error: 'Bu kanal listede yok' } })
    assert.deepEqual(await choose(t.bam, live.id, {}), { status: 400, body: { error: 'Bir kanal seç' } })
    assert.equal((await choose(t.bam, live.id, { channelId: 'atlas-spor' }, { origin: 'http://evil.example' })).status, 403)
    assert.equal((await fetch(`${t.bam.base}/api/today/..%2Fstate/channel`, { method: 'POST', body: '{}' })).status, 404)

    t.bam.today.flush()
    const kept = JSON.parse(readFileSync(join(t.dir, 'today.json'), 'utf8'))
    assert.equal(kept.chosen[live.id], 'zirve-spor')
    assert.ok(!JSON.stringify(kept).includes(t.provider.base) && !/username|password/.test(JSON.stringify(kept)), 'the file holds no account')

    assert.deepEqual((await choose(t.bam, live.id, { channelId: null })).body.chosen, null)
    assert.equal((await get(t.bam)).body.events[0].chosen, null)
  } finally {
    await t.done()
  }
})

test('a guide that cannot be fetched is said so; the events in hand stay, and it is tried again later', async () => {
  const t = await setup((provider) => { provider.guide.fail = 503 })
  try {
    const first = (await get(t.bam)).body
    assert.deepEqual(first.events, [])
    assert.equal(first.guide.error, 'Yayın akışı alınamadı. Sağlayıcı isteği reddetti (503).')
    assert.equal(first.guide.fetchedAt, null)

    t.provider.guide.fail = null
    t.clock.now += 11 * 60_000
    await get(t.bam)
    await t.bam.today.whenIdle()
    const second = (await get(t.bam)).body
    assert.equal(second.events.length, 9)
    assert.equal(second.guide.error, null)

    t.provider.guide.fail = 502
    t.clock.now += 3 * 3600_000
    await get(t.bam)
    await t.bam.today.whenIdle()
    const third = (await get(t.bam)).body
    assert.equal(third.guide.error, 'Yayın akışı alınamadı. Sağlayıcı isteği reddetti (502).')
    assert.equal(third.events.length, 9)
    assert.equal(t.provider.guide.requests, 3)
    assert.equal(t.provider.stats.connections, 0)

    // A reason with no Turkish words (a download cut half-way) is not shown in English.
    t.bam.provider.guide = async () => { throw new Error('terminated') }
    t.clock.now += 11 * 60_000
    await get(t.bam)
    await t.bam.today.whenIdle()
    assert.equal((await get(t.bam)).body.guide.error, 'Yayın akışı alınamadı.')
  } finally {
    await t.done()
  }
})

test('a plain playlist has no guide: nothing is fetched, and the old source\'s events and choices are gone', async () => {
  let guideAsked = 0
  const lists = createServer((req, res) => {
    const path = new URL(req.url ?? '/', 'http://x').pathname
    if (path === '/xmltv.php') guideAsked++
    if (path === '/liste.m3u') {
      res.writeHead(200, { 'content-type': 'audio/x-mpegurl' })
      return void res.end('#EXTM3U\n#EXTINF:-1 tvg-id="zirve-spor-1.demo" group-title="SPOR",ZIRVE SPOR 1 HD\nhttp://127.0.0.1:9/a\n')
    }
    res.writeHead(404).end()
  })
  await new Promise<void>((r) => lists.listen(0, '127.0.0.1', r))
  const t = await setup()
  try {
    const live = (await get(t.bam)).body.events[0]
    assert.equal((await choose(t.bam, live.id, { channelId: 'zirve-spor' })).status, 200)
    const res = await fetch(`${t.bam.base}/api/source`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ url: `http://127.0.0.1:${(lists.address() as AddressInfo).port}/liste.m3u` }),
    })
    assert.equal(res.status, 200, await res.clone().text())
    const body = (await get(t.bam)).body
    assert.deepEqual([body.events, body.guide.available, body.guide.error, body.guide.fetchedAt], [[], false, null, null])
    assert.equal(guideAsked, 0)
    t.bam.today.flush()
    assert.deepEqual(JSON.parse(readFileSync(join(t.dir, 'today.json'), 'utf8')).chosen, {})
  } finally {
    await t.done()
    await new Promise<void>((r) => lists.close(() => r()))
  }
})

test('the client reads the guide as it comes, unpacks a gzip file, and gives up past the limit', async () => {
  const { gzipSync } = await import('node:zlib')
  const { XtreamClient, USER_AGENT } = await import('../src/provider/xtream.ts')
  const seen: Array<{ path: string; agent: string }> = []
  let answer: { status: number; body: Buffer } = { status: 200, body: Buffer.from('<tv></tv>') }
  const panel = createServer((req, res) => {
    seen.push({ path: req.url ?? '', agent: String(req.headers['user-agent']) })
    res.writeHead(answer.status).end(answer.body)
  })
  await new Promise<void>((r) => panel.listen(0, '127.0.0.1', r))
  const client = new XtreamClient({ kind: 'xtream', base: `http://127.0.0.1:${(panel.address() as AddressInfo).port}`, username: 'kuzey', password: 'gizli' })
  try {
    assert.equal(await client.guide(), '<tv></tv>')
    assert.deepEqual(seen[0], { path: '/xmltv.php?username=kuzey&password=gizli', agent: USER_AGENT })
    answer = { status: 200, body: gzipSync(Buffer.from('<tv><channel id="ç"/></tv>')) }
    assert.equal(await client.guide(), '<tv><channel id="ç"/></tv>')
    answer = { status: 200, body: Buffer.alloc(5000, 'x') }
    await assert.rejects(client.guide(30_000, 1000), /The guide is too large/)
    answer = { status: 200, body: gzipSync(Buffer.alloc(50_000, 'x')) }
    await assert.rejects(client.guide(30_000, 1000), /The guide is too large/)
    answer = { status: 200, body: Buffer.from([0x1f, 0x8b, 1, 2, 3]) }
    await assert.rejects(client.guide(), /damaged guide/)
    answer = { status: 404, body: Buffer.from('<html>yok</html>') }
    await assert.rejects(client.guide(), /The provider answered 404 to the guide/)
  } finally {
    await new Promise<void>((r) => panel.close(() => r()))
  }
})
