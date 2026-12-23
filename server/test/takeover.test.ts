// Two screens, one provider connection. The newest deliberate "play" wins; a screen's
// automatic retries must never take the connection back.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { type Bam, startBam } from '../src/server.ts'
import { type FakeCatalog, type FakeProvider, startFakeProvider } from './helpers/fake-provider.ts'

const catalog: FakeCatalog = {
  groups: [{ id: '1', kind: 'live', name: 'ULUSAL' }, { id: '2', kind: 'movie', name: 'FİLMLER' }],
  live: [
    { id: 11, name: 'TRT 1 HD', groupId: '1', logo: '', epgId: null },
    { id: 12, name: 'TRT 1 FHD', groupId: '1', logo: '', epgId: null },
    { id: 21, name: 'ATV HD', groupId: '1', logo: '', epgId: null },
  ],
  movies: [{ id: 501, name: 'Deneme Filmi', year: '2020', poster: '', groupId: '2', ext: 'mkv', rating: 7, plot: '', genre: '', added: 1 }],
  series: [],
}

async function setup(fake: Parameters<typeof startFakeProvider>[0] = {}): Promise<{ bam: Bam; provider: FakeProvider; dir: string; done: () => Promise<void> }> {
  const provider = await startFakeProvider({ catalog, ...fake })
  const dir = mkdtempSync(join(tmpdir(), 'bam-takeover-'))
  const bam = await startBam({ port: 0, host: '127.0.0.1', dataDir: dir, webDir: join(dir, 'web'), hlsDir: join(dir, 'hls') })
  const res = await fetch(`${bam.base}/api/source`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ url: `${provider.base}/get.php?username=demo&password=demo&type=m3u_plus` }),
  })
  assert.equal(res.status, 200, await res.clone().text())
  return {
    bam, provider, dir,
    done: async () => {
      await bam.stop()
      await provider.close()
      rmSync(dir, { recursive: true, force: true })
    },
  }
}

/** A screen that plays a stream and, like a player's watchdog, asks again whenever it ends. */
function screen(url: string) {
  const seen: number[] = []
  let bytes = 0
  let ended = 0
  let stopped = false
  const abort = new AbortController()
  const loop = (async () => {
    while (!stopped) {
      try {
        const res = await fetch(url, { signal: abort.signal })
        seen.push(res.status)
        if (res.status === 200 || res.status === 206) {
          for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) bytes += chunk.length
          ended++
        } else {
          await res.arrayBuffer()
        }
      } catch {
        // the connection was cut: ask again, as a player would
      }
      if (!stopped) await sleep(250)
    }
  })()
  return {
    seen, get bytes() { return bytes }, get ended() { return ended },
    stop: async () => { stopped = true; abort.abort(); await loop.catch(() => {}) },
  }
}

/** Waits for something to become true instead of sleeping a fixed time: a loaded machine is slow, not wrong. */
async function until(what: string, check: () => boolean | Promise<boolean>, ms = 20_000): Promise<void> {
  const deadline = Date.now() + ms
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for: ${what}`)
    await sleep(50)
  }
}

const play = (bam: Bam, body: object) =>
  fetch(`${bam.base}/api/play`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json() as Promise<any>)

test('a channel sent to the television stays there while the other screen keeps retrying', async () => {
  const { bam, done } = await setup()
  try {
    // The phone watches TRT 1 (raw stream with a watchdog, and a playlist it polls like Safari does).
    const phone = screen(`${bam.base}/live/c/trt-1.ts?prefer=11&s=phone-1`)
    const polls: number[] = []
    const poller = setInterval(() => {
      void fetch(`${bam.base}/hls/c/trt-1/index.m3u8?prefer=11&s=phone-1`, { redirect: 'follow' }).then((r) => { polls.push(r.status); return r.arrayBuffer() }).catch(() => {})
    }, 400)
    await until('the phone to be watching', () => phone.bytes > 100_000)
    assert.deepEqual(phone.seen, [200])
    assert.deepEqual(bam.relay.gate.holding(), ['live:11'])

    // From the phone: "play ATV on the television". The television then asks for it.
    const answer = await play(bam, { channelId: 'atv', device: 'tv' })
    assert.equal(answer.ok, true)
    const tv = screen(`${bam.base}${answer.playing.src}&s=tv-1`)
    await until('the television to be watching', () => tv.seen.length > 0 && tv.bytes > 0)
    await sleep(600)
    polls.length = 0
    const seenBefore = phone.seen.length
    await until('the phone to have retried a few times', () => phone.seen.length - seenBefore >= 5 && polls.length >= 5)
    await sleep(1000)
    clearInterval(poller)

    // The television was never interrupted and still holds the connection.
    assert.deepEqual(tv.seen, [200])
    assert.equal(tv.ended, 0)
    assert.deepEqual(bam.relay.gate.holding(), ['live:21'])
    // Every retry of the phone was refused with a reason a screen can show.
    const retries = phone.seen.slice(seenBefore)
    assert.ok(retries.length >= 5, `the phone retried ${retries.length} times`)
    assert.ok(retries.every((s) => s === 409), `phone retries: ${retries}`)
    assert.ok(polls.length >= 5 && polls.every((s) => s === 409), `playlist polls: ${polls}`)
    const refusal = await fetch(`${bam.base}/live/c/trt-1.ts?prefer=11&s=phone-1`).then((r) => r.json() as Promise<any>)
    assert.equal(refusal.code, 'taken')
    assert.equal(refusal.by.id, 'atv')
    const check = await fetch(`${bam.base}/api/stream/check?s=phone-1`).then((r) => r.json() as Promise<any>)
    assert.equal(check.taken, true)
    assert.equal(check.holding[0].name, 'ATV')

    // A person pressing play on the phone again is a new decision, and wins.
    await phone.stop()
    const again = screen(`${bam.base}/live/c/trt-1.ts?prefer=11&s=phone-2`)
    await until('the phone to have the channel back', () => again.bytes > 0 && tv.seen.length >= 3)
    assert.deepEqual(again.seen, [200])
    assert.deepEqual(bam.relay.gate.holding(), ['live:11'])
    assert.equal(tv.ended, 1)
    assert.ok(tv.seen.slice(1).length >= 2 && tv.seen.slice(1).every((s) => s === 409), `tv retries: ${tv.seen}`)
    await again.stop()
    await tv.stop()
  } finally {
    await done()
  }
})

test('screens are told at once when their stream is taken', async () => {
  const { bam, done } = await setup()
  try {
    const device = await fetch(`${bam.base}/api/devices/register`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'phone', name: 'Telefon' }),
    }).then((r) => r.json() as Promise<any>)
    const events = await fetch(`${bam.base}/api/events?device=${device.device.id}`)
    let text = ''
    void (async () => {
      for await (const chunk of events.body as unknown as AsyncIterable<Uint8Array>) text += Buffer.from(chunk).toString('utf8')
    })().catch(() => {})
    const phone = screen(`${bam.base}/live/c/trt-1.ts?prefer=11&s=p1`)
    await sleep(1200)
    await play(bam, { channelId: 'atv', device: 'tv' })
    await sleep(1200)
    const taken = /event: taken\ndata: (.*)\n/.exec(text)
    assert.ok(taken, text.slice(-400))
    const data = JSON.parse(taken[1])
    assert.equal(data.lost.kind, 'live')
    assert.equal(data.lost.id, 'trt-1')
    assert.equal(data.lost.entryId, 11)
    assert.equal(data.by.id, 'atv')
    await phone.stop()
  } finally {
    await done()
  }
})

test('a player that sends no token cannot take a stream back either, for a while', async () => {
  const { bam, done } = await setup()
  try {
    const old = screen(`${bam.base}/live/e/11.ts`)
    await sleep(1200)
    const tv = screen(`${bam.base}/live/e/21.ts?s=tv-1`)
    await sleep(2500)
    assert.deepEqual(tv.seen, [200])
    assert.equal(tv.ended, 0)
    assert.ok(old.seen.slice(1).length >= 3 && old.seen.slice(1).every((s) => s === 409), `${old.seen}`)
    await old.stop()
    await tv.stop()
  } finally {
    await done()
  }
})

test('the same channel on two screens is shared, and nobody is thrown out', async () => {
  const { bam, provider, done } = await setup()
  try {
    const a = screen(`${bam.base}/live/c/trt-1.ts?prefer=11&s=a1`)
    await sleep(1000)
    const b = screen(`${bam.base}/live/c/trt-1.ts?prefer=11&s=b1`)
    await sleep(1500)
    assert.deepEqual(a.seen, [200])
    assert.deepEqual(b.seen, [200])
    assert.equal(provider.stats.connections, 1)
    await a.stop()
    await b.stop()
  } finally {
    await done()
  }
})

test('a film gives way to a channel, plays on from what it has, and comes back only when asked', async () => {
  // A slow film, so most of it is still at the provider when the channel starts.
  const { bam, provider, done } = await setup({ filmSize: 4 * 1024 * 1024, filmBytesPerSecond: 512 * 1024 })
  try {
    const head = await fetch(`${bam.base}/vod/movie/501.mkv?s=f1`, { headers: { range: 'bytes=0-65535' } })
    assert.equal(head.status, 206)
    assert.equal((await head.arrayBuffer()).byteLength, 65536)
    assert.deepEqual(bam.relay.gate.holding(), ['vod:movie:501'])

    const tv = screen(`${bam.base}/live/e/21.ts?s=tv-1`)
    await sleep(1500)
    assert.deepEqual(bam.relay.gate.holding(), ['live:21'])

    // What is on disk still plays; what is not is refused instead of taking the channel away.
    const cached = await fetch(`${bam.base}/vod/movie/501.mkv?s=f1`, { headers: { range: 'bytes=0-1023' } })
    assert.equal(cached.status, 206)
    await cached.arrayBuffer()
    const far = await fetch(`${bam.base}/vod/movie/501.mkv?s=f1`, { headers: { range: `bytes=${3 * 1024 * 1024}-` } })
    assert.equal(far.status, 409)
    assert.equal(((await far.json()) as any).code, 'taken')
    await sleep(500)
    assert.equal(tv.ended, 0)
    assert.deepEqual(bam.relay.gate.holding(), ['live:21'])

    // "Continue here" on the film's screen is a new decision.
    const resumed = await fetch(`${bam.base}/vod/movie/501.mkv?s=f2`, { headers: { range: `bytes=${3 * 1024 * 1024}-${3 * 1024 * 1024 + 9999}` } })
    assert.equal(resumed.status, 206)
    const bytes = Buffer.from(await resumed.arrayBuffer())
    assert.deepEqual(bytes, provider.film.subarray(3 * 1024 * 1024, 3 * 1024 * 1024 + 10000))
    await sleep(600)
    assert.equal(tv.ended, 1)
    assert.ok(tv.seen.slice(1).every((s) => s === 409), `${tv.seen}`)
    await tv.stop()
  } finally {
    await done()
  }
})

test('a page of another website cannot change anything here', async () => {
  const { bam, done } = await setup()
  try {
    const post = (headers: Record<string, string>) =>
      fetch(`${bam.base}/api/settings`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: '{"cushionSeconds":12}' }).then((r) => r.status)
    assert.equal(await post({ origin: 'http://evil.example' }), 403)
    assert.equal(await post({ origin: bam.base }), 200) // our own page
    assert.equal(await post({}), 200) // a program, such as the voice assistant
    assert.equal(await post({ origin: 'http://localhost:5173' }), 200) // a development server on the owner's computer
  } finally {
    await done()
  }
})
