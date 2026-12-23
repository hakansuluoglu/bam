// Two screens, one provider connection. The newest deliberate "play" wins; a screen's
// automatic retries must never take the connection back.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { type Bam, type BamOptions, startBam } from '../src/server.ts'
import { Relay, TakenError } from '../src/relay/manager.ts'
import { type FakeCatalog, type FakeProvider, startFakeProvider } from './helpers/fake-provider.ts'

const catalog: FakeCatalog = {
  groups: [{ id: '1', kind: 'live', name: 'ULUSAL' }, { id: '2', kind: 'movie', name: 'FİLMLER' }],
  live: [
    { id: 11, name: 'TRT 1 HD', groupId: '1', logo: '', epgId: null },
    { id: 12, name: 'TRT 1 FHD', groupId: '1', logo: '', epgId: null },
    { id: 21, name: 'ATV HD', groupId: '1', logo: '', epgId: null },
  ],
  movies: [
    { id: 501, name: 'Deneme Filmi', year: '2020', poster: '', groupId: '2', ext: 'mkv', rating: 7, plot: '', genre: '', added: 1 },
    { id: 502, name: 'İkinci Film', year: '2021', poster: '', groupId: '2', ext: 'mkv', rating: 7, plot: '', genre: '', added: 2 },
  ],
  series: [],
}

async function setup(fake: Parameters<typeof startFakeProvider>[0] = {}, extra: Partial<BamOptions> = {}): Promise<{ bam: Bam; provider: FakeProvider; dir: string; done: () => Promise<void> }> {
  const provider = await startFakeProvider({ catalog, ...fake })
  const dir = mkdtempSync(join(tmpdir(), 'bam-takeover-'))
  const bam = await startBam({ port: 0, host: '127.0.0.1', dataDir: dir, webDir: join(dir, 'web'), hlsDir: join(dir, 'hls'), tokens: 'open', ...extra })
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
    const polls: Array<{ at: number; status: number }> = []
    const poller = setInterval(() => {
      const at = Date.now()
      void fetch(`${bam.base}/hls/c/trt-1/index.m3u8?prefer=11&s=phone-1`, { redirect: 'follow' }).then((r) => { polls.push({ at, status: r.status }); return r.arrayBuffer() }).catch(() => {})
    }, 400)
    await until('the phone to be watching', () => phone.bytes > 100_000)
    assert.deepEqual(phone.seen, [200])
    assert.deepEqual(bam.relay.gate.holding(), ['live:11'])

    // From the phone: "play ATV on the television". The television then asks for it.
    const answer = await play(bam, { channelId: 'atv', device: 'tv' })
    assert.equal(answer.ok, true)
    const tv = screen(`${bam.base}${answer.playing.src}&s=tv-1`)
    await until('the television to be watching', () => tv.seen.length > 0 && tv.bytes > 0)
    // From here on everything the phone asks is an automatic retry of a stream it has lost.
    await until('the phone to have lost its stream', () => bam.relay.taken('phone-1').taken && phone.ended >= 1)
    const lostAt = Date.now()
    const seenBefore = phone.seen.length
    const later = () => polls.filter((p) => p.at > lostAt).map((p) => p.status)
    await until('the phone to have retried a few times', () => phone.seen.length - seenBefore >= 5 && later().length >= 5)
    await sleep(1000) // and the television is still not interrupted a moment later
    clearInterval(poller)

    // The television was never interrupted and still holds the connection.
    assert.deepEqual(tv.seen, [200])
    assert.equal(tv.ended, 0)
    assert.deepEqual(bam.relay.gate.holding(), ['live:21'])
    // Every retry of the phone was refused with a reason a screen can show.
    const retries = phone.seen.slice(seenBefore)
    assert.ok(retries.length >= 5, `the phone retried ${retries.length} times`)
    assert.ok(retries.every((s) => s === 409), `phone retries: ${retries}`)
    assert.ok(later().length >= 5 && later().every((s) => s === 409), `playlist polls: ${later()}`)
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

test('a channel started ahead for the television is not kept once the television has come and gone', async () => {
  const provider = await startFakeProvider({ catalog })
  const dir = mkdtempSync(join(tmpdir(), 'bam-hold-'))
  const bam = await startBam({ port: 0, host: '127.0.0.1', dataDir: dir, webDir: join(dir, 'web'), hlsDir: join(dir, 'hls'), tokens: 'open', live: { lingerMs: 300 } })
  try {
    const res = await fetch(`${bam.base}/api/source`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ url: `${provider.base}/get.php?username=demo&password=demo&type=m3u_plus` }),
    })
    assert.equal(res.status, 200)
    // "Play ATV on the television": fetched ahead and kept, although nobody watches yet.
    const answer = await play(bam, { channelId: 'atv', device: 'tv', launch: false })
    await until('the channel to be fetched ahead', () => bam.relay.gate.holding().includes('live:21'))
    await sleep(1000)
    assert.deepEqual(bam.relay.gate.holding(), ['live:21'], 'kept for the television well past the ordinary linger')
    // The television comes for it, then leaves (switched to another input): the account is free soon after.
    const tv = screen(`${bam.base}${answer.playing.src}&s=tv-h1`)
    await until('the television to be watching', () => tv.bytes > 0)
    await tv.stop()
    await until('the connection to be given back', () => bam.relay.gate.holding().length === 0, 5000)
  } finally {
    await bam.stop()
    await provider.close()
    rmSync(dir, { recursive: true, force: true })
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
    await until('the phone to be watching', () => phone.bytes > 0)
    await play(bam, { channelId: 'atv', device: 'tv' })
    await until('the taken event', () => /event: taken\n/.test(text))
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
    await until('the old player to be watching', () => old.bytes > 0)
    const tv = screen(`${bam.base}/live/e/21.ts?s=tv-1`)
    await until('the old player to have retried a few times', () => tv.bytes > 0 && old.seen.length >= 4)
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
    await until('the first screen to be watching', () => a.bytes > 0)
    const b = screen(`${bam.base}/live/c/trt-1.ts?prefer=11&s=b1`)
    await until('the second screen to be watching', () => b.bytes > 0)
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
    await until('the channel to have the connection', () => tv.bytes > 0 && bam.relay.gate.holding().join() === 'live:21')

    // What is on disk still plays; what is not is refused instead of taking the channel away.
    const cached = await fetch(`${bam.base}/vod/movie/501.mkv?s=f1`, { headers: { range: 'bytes=0-1023' } })
    assert.equal(cached.status, 206)
    await cached.arrayBuffer()
    const far = await fetch(`${bam.base}/vod/movie/501.mkv?s=f1`, { headers: { range: `bytes=${3 * 1024 * 1024}-` } })
    assert.equal(far.status, 409)
    assert.equal(((await far.json()) as any).code, 'taken')
    await sleep(500) // and the channel is still not interrupted a moment later
    assert.equal(tv.ended, 0)
    assert.deepEqual(bam.relay.gate.holding(), ['live:21'])

    // "Continue here" on the film's screen is a new decision.
    const resumed = await fetch(`${bam.base}/vod/movie/501.mkv?s=f2`, { headers: { range: `bytes=${3 * 1024 * 1024}-${3 * 1024 * 1024 + 9999}` } })
    assert.equal(resumed.status, 206)
    const bytes = Buffer.from(await resumed.arrayBuffer())
    assert.deepEqual(bytes, provider.film.subarray(3 * 1024 * 1024, 3 * 1024 * 1024 + 10000))
    await until('the television to have retried', () => tv.ended === 1 && tv.seen.length >= 2)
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

/** Every `taken` event the screens are sent. */
async function listen(bam: Bam): Promise<() => any[]> {
  const device = await fetch(`${bam.base}/api/devices/register`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'phone', name: 'Telefon' }),
  }).then((r) => r.json() as Promise<any>)
  const events = await fetch(`${bam.base}/api/events?device=${device.device.id}`)
  let text = ''
  void (async () => {
    for await (const chunk of events.body as unknown as AsyncIterable<Uint8Array>) text += Buffer.from(chunk).toString('utf8')
  })().catch(() => {})
  return () => [...text.matchAll(/event: taken\ndata: (.*)\n/g)].map((m) => JSON.parse(m[1]))
}

/** A player's request for part of a film: what came back, and whether it ended cleanly or with an error. */
function part(url: string, range: string) {
  const s = { status: 0, bytes: 0, end: '' as '' | 'done' | 'error', body: '' }
  const abort = new AbortController()
  void (async () => {
    try {
      const res = await fetch(url, { headers: { range }, signal: abort.signal })
      s.status = res.status
      if (res.status >= 400) s.body = await res.text()
      else for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) s.bytes += chunk.length
      s.end = 'done'
    } catch {
      s.end = 'error'
    }
  })()
  return { s, abort: () => abort.abort() }
}

/**
 * A film request that has reached the server (joined the film switches, which run in order). Waiting for
 * that, rather than a fixed time, keeps a loaded machine from changing the order of requests.
 */
async function tapped(bam: Bam, url: string, range: string) {
  const queue = () => (bam.relay as any).vodSwitch as unknown
  const before = queue()
  const t = part(url, range)
  await until('the request to reach the server', () => queue() !== before)
  return t
}

test('a film started on another screen takes over from the film that played, and the loser is told', async () => {
  const { bam, dir, done } = await setup({ filmSize: 8 * 1024 * 1024, filmBytesPerSecond: 512 * 1024 })
  try {
    const taken = await listen(bam)
    const tv = part(`${bam.base}/vod/movie/501.mkv?s=tv-f1`, 'bytes=0-')
    await until('the television to be playing its film', () => tv.s.bytes > 0)
    const phone = part(`${bam.base}/vod/movie/502.mkv?s=ph-f1`, 'bytes=0-')
    await until('the phone to be playing its film', () => phone.s.bytes > 0)
    // The television's response fails at once, instead of stopping short of its length and waiting.
    await until('the television response to fail', () => tv.s.end === 'error')
    const check = await fetch(`${bam.base}/api/stream/check?s=tv-f1`).then((r) => r.json() as Promise<any>)
    assert.equal(check.taken, true)
    assert.equal(check.holding[0].id, '502')
    await until('the taken event', () => taken().length > 0)
    assert.deepEqual([taken()[0].lost.id, taken()[0].by.id], ['501', '502'])
    // Its player's automatic retry (same token) is refused, and takes nothing back.
    const retry = await fetch(`${bam.base}/vod/movie/501.mkv?s=tv-f1`, { headers: { range: `bytes=${tv.s.bytes}-` } })
    assert.equal(retry.status, 409)
    assert.equal(((await retry.json()) as any).code, 'taken')
    // Nor may a player without a token replace a film that is being watched.
    const vlc = await fetch(`${bam.base}/vod/movie/501.mkv`, { headers: { range: 'bytes=0-1023' } })
    assert.equal(vlc.status, 409)
    await vlc.arrayBuffer()
    assert.equal(bam.relay.status().vod?.key, 'vod:movie:502')
    const before = phone.s.bytes
    await until('the phone to play on', () => phone.s.bytes > before)
    assert.equal(phone.s.end, '')
    assert.equal(readdirSync(join(dir, 'vod')).length, 1, 'one copy on disk')
    phone.abort()
  } finally {
    await done()
  }
})

test('films tapped in quick succession end on the newest, every request is answered, and one copy is left', async () => {
  const { bam, dir, done } = await setup({ filmSize: 4 * 1024 * 1024, filmBytesPerSecond: 1024 * 1024 })
  try {
    // A channel plays, so the first film has to push it out and wait for the panel: the switches overlap.
    const tv = screen(`${bam.base}/live/c/trt-1.ts?prefer=11&s=tv-l1`)
    await until('the channel to play', () => tv.bytes > 0)
    // Each tap waits until the one before it has reached the server; they still come long before the switches are done.
    const a = await tapped(bam, `${bam.base}/vod/movie/501.mkv?s=tap-a`, 'bytes=0-65535')
    const b = await tapped(bam, `${bam.base}/vod/movie/502.mkv?s=tap-b`, 'bytes=0-65535')
    const c = await tapped(bam, `${bam.base}/vod/movie/501.mkv?s=tap-c`, 'bytes=0-65535')
    await until('every request to be answered', () => [a, b, c].every((t) => t.s.end !== ''), 30_000)
    assert.equal(c.s.status, 206)
    assert.equal(c.s.bytes, 65536)
    assert.equal(bam.relay.status().vod?.key, 'vod:movie:501')
    assert.equal(readdirSync(join(dir, 'vod')).length, 1, 'one copy on disk')
    await tv.stop()
  } finally {
    await done()
  }
})

test('a player that leaves while a film is still being switched holds nothing', async () => {
  const { bam, done } = await setup({ filmCooldownMs: 300, filmSize: 64 * 1024 * 1024, filmBytesPerSecond: 4 * 1024 * 1024 })
  try {
    const tv = screen(`${bam.base}/live/c/trt-1.ts?prefer=11&s=tv-l2`)
    await until('the channel to play', () => tv.bytes > 0)
    // What held the provider connection at any moment of the test: the abandoned film must never be among them.
    const held = new Set<string>()
    const watch = setInterval(() => { for (const key of bam.relay.gate.holding()) held.add(key) }, 20)
    // The film's first request waits for the channel to go and for the panel; another screen asks for a film
    // meanwhile and gives up on it straight away (a double tap and "back").
    const a = await tapped(bam, `${bam.base}/vod/movie/501.mkv?s=sw-a`, 'bytes=0-65535')
    const b = await tapped(bam, `${bam.base}/vod/movie/502.mkv?s=sw-b`, 'bytes=0-')
    b.abort()
    await until('the first request to be answered', () => a.s.end !== '')
    // Nobody reads a film any more, so nothing may keep one busy (and its connection held for ever, since an
    // idle connection is only paused once nobody reads). Busy for a moment is fine; it has to stay free.
    const film = () => (bam.relay as any).vodFile as { busy: boolean } | null
    let freeSince = 0
    await until('the film to stay free of readers', () => {
      if (film()?.busy) freeSince = 0
      else freeSince ||= Date.now()
      return freeSince > 0 && Date.now() - freeSince > 3000
    }, 30_000)
    clearInterval(watch)
    assert.ok(!held.has('vod:movie:502'), `a film nobody waits for took the connection: ${[...held]}`)
    await tv.stop()
  } finally {
    await done()
  }
})

test('a request overtaken while it waited for the connection is told, and its retry does not win', async () => {
  const provider = await startFakeProvider()
  const relay = new Relay({ liveUrl: (id) => `${provider.base}/live/demo/demo/${id}.ts`, vodUrl: () => undefined, userAgent: 'test', selfBase: () => 'http://127.0.0.1:1' })
  try {
    // 150 ms: the phone asks while the television's request is waiting out the panel; 0: at the same moment.
    for (const gap of [150, 0]) {
      await relay.openFirst([100 + gap], { token: `tv-old-${gap}` })
      const tv = relay.openFirst([200 + gap], { token: `tv-${gap}` }).then(() => null, (e) => e)
      if (gap) await sleep(gap)
      await relay.openFirst([300 + gap], { token: `phone-${gap}` })
      // (On a very slow machine the television may have got its stream before the phone asked, and lost it then.)
      const lost = await tv
      assert.ok(lost === null || lost instanceof TakenError, `the television's request: ${lost}`)
      assert.equal(relay.taken(`tv-${gap}`).taken, true)
      // The television's player cannot read the 409, asks stream/check, and is told not to retry; if it does anyway:
      await assert.rejects(relay.openFirst([200 + gap], { token: `tv-${gap}` }), (e) => e instanceof TakenError)
      assert.deepEqual(relay.gate.holding(), [`live:${300 + gap}`])
      assert.equal(relay.taken(`phone-${gap}`).taken, false)
      await relay.closeAll()
    }
  } finally {
    await relay.closeAll()
    await provider.close()
  }
})

test('a refusal names what holds the connection now, not what took the stream first', async () => {
  const { bam, done } = await setup()
  try {
    const phone = screen(`${bam.base}/live/c/trt-1.ts?prefer=11&s=p-n1`)
    await until('the phone to be watching', () => phone.bytes > 0)
    const tv = screen(`${bam.base}/live/c/atv.ts?prefer=21&s=t-n1`)
    await until('the television to have taken the connection', () => tv.bytes > 0 && bam.relay.taken('p-n1').taken)
    await phone.stop()
    await tv.stop()
    // Then the television starts a film.
    const film = await fetch(`${bam.base}/vod/movie/501.mkv?s=t-n2`, { headers: { range: 'bytes=0-65535' } })
    assert.equal(film.status, 206)
    await film.arrayBuffer()
    for (const url of [`${bam.base}/live/c/trt-1.ts?prefer=11&s=p-n1`, `${bam.base}/live/c/trt-1.ts?prefer=11`]) {
      const refusal = await fetch(url)
      assert.equal(refusal.status, 409)
      const body = (await refusal.json()) as any
      assert.deepEqual([body.by.kind, body.by.id], ['movie', '501'], url)
    }
  } finally {
    await done()
  }
})

test('a version the panel refuses with "too many connections" rests only briefly, and meanwhile plays go to one that works', async () => {
  const provider = await startFakeProvider()
  const refusing = new Map<number, number>([[7, 403]])
  const relay = new Relay({
    liveUrl: (id) => `${provider.base}/live/demo/demo/${id}.ts`, vodUrl: () => undefined, userAgent: 'test', selfBase: () => 'http://127.0.0.1:1',
    live: {
      fetch: (async (url: string, init: RequestInit) => {
        const status = refusing.get(Number(/\/(\d+)\.ts$/.exec(String(url))?.[1]))
        return status ? new Response('no', { status }) : fetch(url, init)
      }) as typeof fetch,
    },
  })
  const resting = (id: number) => relay.status().resting.find((r) => r.entryId === id)?.seconds ?? 0
  try {
    // The panel may only be counting a connection that just closed, or the account may not include this version.
    const first = await relay.openFirst([7, 8], { token: 'lim-1' })
    assert.equal(first.entryId, 8)
    assert.ok(resting(7) > 0 && resting(7) <= 30, `version 7 rests ${resting(7)} s`)
    // Switching away and back again does not spend the retries on it once more while it rests.
    await relay.openFirst([9], { token: 'lim-2' })
    const back = await relay.openFirst([7, 8], { token: 'lim-3' })
    assert.deepEqual([back.entryId, back.tried], [8, []])
    // A version that is really broken rests for minutes, and such a refusal afterwards does not shorten that.
    refusing.set(6, 404)
    await assert.rejects(relay.openFirst([6], { token: 'lim-4' }))
    assert.ok(resting(6) > 150, `version 6 rests ${resting(6)} s`)
    refusing.set(6, 403)
    await assert.rejects(relay.openFirst([6], { token: 'lim-5' }))
    assert.ok(resting(6) > 150, `version 6 rests ${resting(6)} s`)
  } finally {
    await relay.closeAll()
    await provider.close()
  }
})

test('a film whose copy cannot be made leaves the film that plays alone', async (t) => {
  if (process.getuid?.() === 0) return t.skip('a folder without write permission does not stop root')
  const { bam, dir, done } = await setup({ filmSize: 8 * 1024 * 1024, filmBytesPerSecond: 512 * 1024 })
  try {
    const tv = part(`${bam.base}/vod/movie/501.mkv?s=tv-c1`, 'bytes=0-')
    await until('the television to be playing its film', () => tv.s.bytes > 0)
    chmodSync(join(dir, 'vod'), 0o500)
    try {
      const res = await fetch(`${bam.base}/vod/movie/502.mkv?s=ph-c1`, { headers: { range: 'bytes=0-1023' } })
      assert.equal(res.status, 500)
      assert.match(((await res.json()) as any).error, /diskine yazılamıyor/)
    } finally {
      chmodSync(join(dir, 'vod'), 0o700)
    }
    assert.equal(bam.relay.status().vod?.key, 'vod:movie:501')
    assert.equal(bam.relay.taken('tv-c1').taken, false)
    const before = tv.s.bytes
    await until('the television to play on', () => tv.s.bytes > before)
    assert.equal(tv.s.end, '')
    // An id far longer than any real one is no film at all: refused before it can touch the one that plays.
    const long = await fetch(`${bam.base}/vod/episode/${'9'.repeat(300)}.mp4?s=ph-c2`, { headers: { range: 'bytes=0-1023' } })
    assert.equal(long.status, 404)
    await long.arrayBuffer()
    assert.equal(bam.relay.status().vod?.key, 'vod:movie:501')
    tv.abort()
  } finally {
    await done()
  }
})

// --- streams that ended by themselves ---------------------------------------------------------------
//
// A token whose stream ended without anybody taking it over (the provider stopped, or the screen left
// and the connection was closed after the linger) is "retired": it may join what plays or use a free
// connection, so a television recovers on its own after an outage, but it never pushes out a stream
// somebody started meanwhile.

/** One request of a player, without retries: its status, the version that answered, and the bytes for as long as it lasts. */
function request(url: string) {
  const s = { status: 0, entry: '', bytes: 0, ended: false }
  const abort = new AbortController()
  const finished = (async () => {
    try {
      const res = await fetch(url, { signal: abort.signal })
      s.status = res.status
      s.entry = res.headers.get('x-bam-entry') ?? ''
      for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) s.bytes += chunk.length
    } catch {
      // cut off
    }
    s.ended = true
  })()
  return { s, stop: async () => { abort.abort(); await finished } }
}

const check = (bam: Bam, token: string) => fetch(`${bam.base}/api/stream/check?s=${encodeURIComponent(token)}`).then((r) => r.json() as Promise<any>)

/** What a refused request says: its status and the stream it names. */
async function refusal(url: string): Promise<{ status: number; code?: string; by?: any }> {
  const res = await fetch(url, { redirect: 'manual' })
  // Anything else may be an endless stream: it is not read.
  if (res.status !== 409) {
    await res.body?.cancel()
    return { status: res.status }
  }
  const body = (await res.json()) as any
  return { status: res.status, code: body.code, by: body.by }
}

/** A provider fetch that answers 503 for the entries in `silent`, like a panel that stopped sending one channel. */
function silencer() {
  const silent = new Set<number>()
  const fetchFn = (async (url: string, init: RequestInit) =>
    silent.has(Number(/\/(\d+)\.ts$/.exec(String(url))?.[1])) ? new Response('down', { status: 503 }) : fetch(url, init)) as typeof fetch
  return { silent, fetch: fetchFn }
}

test('a screen whose channel the provider stopped cannot take the connection from a channel started after it', async () => {
  const panel = silencer()
  const { bam, provider, done } = await setup({}, { live: { giveUpMs: 1500, lingerMs: 300, fetch: panel.fetch } })
  try {
    const tv = request(`${bam.base}/live/c/trt-1.ts?prefer=11&s=tv-a1`)
    await until('the television to be watching', () => tv.s.bytes > 0)
    // The provider stops sending TRT 1 (both versions): the server gives the channel up by itself.
    panel.silent.add(11).add(12)
    provider.drop()
    await until('the channel to be given up', () => tv.s.ended && bam.relay.gate.holding().length === 0)
    // Nobody holds the connection, so the television is not told "on another screen": it keeps trying.
    assert.equal((await check(bam, 'tv-a1')).taken, false)
    panel.silent.clear()

    // Someone deliberately starts ATV on the phone.
    const phone = screen(`${bam.base}/live/c/atv.ts?prefer=21&s=phone-a1`)
    await until('the phone to be watching', () => phone.bytes > 0)
    // The television's next automatic reload, with the token of the start that ended, is refused...
    for (const url of [`${bam.base}/live/c/trt-1.ts?prefer=11&s=tv-a1`, `${bam.base}/live/e/12.ts?s=tv-a1`, `${bam.base}/hls/c/trt-1/index.m3u8?prefer=11&s=tv-a1`]) {
      const r = await refusal(url)
      assert.deepEqual([r.status, r.code, r.by?.id], [409, 'taken', 'atv'], url)
    }
    // ...and stream/check says so, so that it stops and shows "ATV başka ekranda açıldı".
    const told = await check(bam, 'tv-a1')
    assert.equal(told.taken, true)
    assert.equal(told.holding[0].id, 'atv')
    const before = phone.bytes
    await until('the phone to play on', () => phone.bytes > before)
    assert.deepEqual(phone.seen, [200])
    assert.equal(phone.ended, 0)
    assert.deepEqual(bam.relay.gate.holding(), ['live:21'])
    assert.equal((await check(bam, 'phone-a1')).taken, false)

    // The phone leaves. With the connection free again, the television's reload is welcome: it
    // recovers by itself, as it would after an outage with nobody else watching.
    await phone.stop()
    await until('the connection to be free', () => bam.relay.gate.holding().length === 0)
    assert.equal((await check(bam, 'tv-a1')).taken, false)
    const back = request(`${bam.base}/live/c/trt-1.ts?prefer=11&s=tv-a1`)
    await until('the television to be watching again', () => back.s.bytes > 0)
    assert.equal(back.s.status, 200)
    await back.stop()
  } finally {
    await done()
  }
})

test('a screen that left, and whose channel was closed after it, cannot take the connection back either', async () => {
  const { bam, done } = await setup({}, { live: { lingerMs: 300 } })
  try {
    const tv = request(`${bam.base}/live/c/trt-1.ts?prefer=11&s=tv-b1`)
    await until('the television to be watching', () => tv.s.bytes > 0)
    // Switched to another input: its player lets go, and the channel is closed after the linger.
    await tv.stop()
    await until('the channel to be closed', () => bam.relay.gate.holding().length === 0)
    assert.equal((await check(bam, 'tv-b1')).taken, false)
    const phone = screen(`${bam.base}/live/c/atv.ts?prefer=21&s=phone-b1`)
    await until('the phone to be watching', () => phone.bytes > 0)
    // Back on the television's input, its player picks its channel up again with the same token.
    const told = await check(bam, 'tv-b1')
    assert.equal(told.taken, true)
    assert.equal(told.holding[0].id, 'atv')
    const r = await refusal(`${bam.base}/live/c/trt-1.ts?prefer=11&s=tv-b1`)
    assert.deepEqual([r.status, r.code, r.by?.id], [409, 'taken', 'atv'])
    const before = phone.bytes
    await until('the phone to play on', () => phone.bytes > before)
    assert.deepEqual(phone.seen, [200])
    assert.equal(phone.ended, 0)
    assert.deepEqual(bam.relay.gate.holding(), ['live:21'])
    // A person pressing play on the television again is a new decision, and wins.
    const again = request(`${bam.base}/live/c/trt-1.ts?prefer=11&s=tv-b2`)
    await until('the television to have the channel back', () => again.s.bytes > 0 && bam.relay.taken('phone-b1').taken)
    await phone.stop()
    await again.stop()
  } finally {
    await done()
  }
})

test('a screen whose channel the provider stopped is not told "taken" when another screen opened that channel on another version', async () => {
  const panel = silencer()
  const { bam, provider, done } = await setup({}, { live: { giveUpMs: 1500, lingerMs: 300, fetch: panel.fetch } })
  try {
    const tv = request(`${bam.base}/live/c/trt-1.ts?prefer=11&s=tv-v1`)
    await until('the television to be watching', () => tv.s.bytes > 0)
    // The provider stops sending this version only: the channel is given up, and the version rests.
    panel.silent.add(11)
    provider.drop()
    await until('the channel to be given up', () => tv.s.ended && bam.relay.gate.holding().length === 0)
    // Someone opens the same channel on the phone, deliberately; the server picks the version that works.
    const phone = screen(`${bam.base}/live/c/trt-1.ts?prefer=11&s=phone-v1`)
    await until('the phone to be watching', () => phone.bytes > 0)
    assert.deepEqual(bam.relay.gate.holding(), ['live:12'])
    // That is the television's own channel: it is not told "on another screen", and its retry joins.
    assert.equal((await check(bam, 'tv-v1')).taken, false)
    const back = request(`${bam.base}/live/c/trt-1.ts?prefer=11&s=tv-v1`)
    await until('the television to be watching again', () => back.s.bytes > 0)
    assert.deepEqual([back.s.status, back.s.entry], [200, '12'])
    await back.stop()
    assert.deepEqual(bam.relay.gate.holding(), ['live:12'])
    assert.equal((await check(bam, 'phone-v1')).taken, false)
    assert.deepEqual(phone.seen, [200])
    await phone.stop()
  } finally {
    await done()
  }
})

test('a screen whose channel was closed after it joins that channel on the version another screen chose, and stays on it', async () => {
  const { bam, done } = await setup({}, { live: { lingerMs: 3000 } })
  try {
    const tv = request(`${bam.base}/live/c/trt-1.ts?prefer=11&s=tv-v4`)
    await until('the television to be watching', () => tv.s.bytes > 0)
    await tv.stop()
    await until('the channel to be closed', () => bam.relay.gate.holding().length === 0)
    // The phone deliberately opens the same channel on its other version.
    const phone = request(`${bam.base}/live/c/trt-1.ts?prefer=12&s=phone-v4`)
    await until('the phone to be watching', () => phone.s.bytes > 0)
    assert.deepEqual(bam.relay.gate.holding(), ['live:12'])
    assert.equal((await check(bam, 'tv-v4')).taken, false)
    // The television's reloads still ask for its own version. They join the one that runs, every time:
    // moving the channel to version 11 would push the phone out.
    for (const round of [1, 2, 3]) {
      const back = request(`${bam.base}/live/c/trt-1.ts?prefer=11&s=tv-v4`)
      await until(`reload ${round} to be watching`, () => back.s.bytes > 0 || back.s.ended)
      assert.deepEqual([back.s.status, back.s.entry], [200, '12'], `reload ${round}`)
      await back.stop()
      assert.deepEqual(bam.relay.gate.holding(), ['live:12'], `reload ${round}`)
    }
    const before = phone.s.bytes
    await until('the phone to play on', () => phone.s.bytes > before)
    assert.equal(phone.s.ended, false)
    assert.equal((await check(bam, 'phone-v4')).taken, false)
    // Both players let go at the same moment (the picture froze on both). The television reloads
    // first: nobody is attached, but the phone is coming back to version 12, so it joins that again.
    await phone.stop()
    await until('version 12 to have no viewer', () => bam.relay.current().some((s) => s.key === '12' && s.viewers === 0))
    const first = request(`${bam.base}/live/c/trt-1.ts?prefer=11&s=tv-v4`)
    await until('the reload to be watching', () => first.s.bytes > 0 || first.s.ended)
    assert.deepEqual([first.s.status, first.s.entry], [200, '12'])
    assert.deepEqual(bam.relay.gate.holding(), ['live:12'])
    assert.equal((await check(bam, 'phone-v4')).taken, false)
    const phoneBack = request(`${bam.base}/live/c/trt-1.ts?prefer=12&s=phone-v4`)
    await until('the phone to be watching again', () => phoneBack.s.bytes > 0 || phoneBack.s.ended)
    assert.deepEqual([phoneBack.s.status, phoneBack.s.entry], [200, '12'])
    await first.stop()
    await phoneBack.stop()
  } finally {
    await done()
  }
})

test('a channel kept open for a moment after its viewer left still belongs to that viewer, not to a screen whose stream ended', async () => {
  const panel = silencer()
  const { bam, provider, done } = await setup({}, { live: { giveUpMs: 1500, lingerMs: 6000, fetch: panel.fetch } })
  try {
    const tv = request(`${bam.base}/live/c/trt-1.ts?prefer=11&s=tv-l1`)
    await until('the television to be watching', () => tv.s.bytes > 0)
    panel.silent.add(11).add(12)
    provider.drop()
    await until('the channel to be given up', () => tv.s.ended && bam.relay.gate.holding().length === 0)
    panel.silent.clear()
    const phone = request(`${bam.base}/live/c/atv.ts?prefer=21&s=phone-l1`)
    await until('the phone to be watching', () => phone.s.bytes > 0)
    // The phone's player lets go (a reload, a moment without network). Nobody watches ATV now, but it
    // is kept open for the phone to come back to, and the television's retry may not take it.
    await phone.stop()
    await until('ATV to have no viewer', () => bam.relay.current().some((s) => s.key === '21' && s.viewers === 0))
    const r = await refusal(`${bam.base}/live/c/trt-1.ts?prefer=11&s=tv-l1`)
    assert.deepEqual([r.status, r.code, r.by?.id], [409, 'taken', 'atv'])
    assert.equal((await check(bam, 'tv-l1')).taken, true)
    const again = request(`${bam.base}/live/c/atv.ts?prefer=21&s=phone-l1`)
    await until('the phone to be watching again', () => again.s.bytes > 0)
    assert.equal(again.s.status, 200)
    assert.equal((await check(bam, 'phone-l1')).taken, false)
    // This time nobody comes back: once ATV is closed, the television picks its channel up by itself.
    await again.stop()
    await until('ATV to be closed', () => bam.relay.gate.holding().length === 0)
    assert.equal((await check(bam, 'tv-l1')).taken, false)
    const back = request(`${bam.base}/live/c/trt-1.ts?prefer=11&s=tv-l1`)
    await until('the television to be watching again', () => back.s.bytes > 0)
    assert.equal(back.s.status, 200)
    await back.stop()
  } finally {
    await done()
  }
})

test('a film paused on the phone is protected the same way from a television coming back to its channel', async () => {
  const { bam, done } = await setup({ filmSize: 4 * 1024 * 1024 }, { live: { lingerMs: 300 } })
  try {
    const tv = request(`${bam.base}/live/c/trt-1.ts?prefer=11&s=tv-f1`)
    await until('the television to be watching', () => tv.s.bytes > 0)
    await tv.stop()
    await until('the channel to be closed', () => bam.relay.gate.holding().length === 0)
    // The phone starts a film, watches the beginning, and pauses it.
    const film = await fetch(`${bam.base}/vod/movie/501.mkv?s=phone-f1`, { headers: { range: 'bytes=0-65535' } })
    assert.equal(film.status, 206)
    await film.arrayBuffer()
    // The television comes back to its channel.
    const told = await check(bam, 'tv-f1')
    assert.equal(told.taken, true)
    assert.deepEqual([told.holding[0].kind, told.holding[0].id], ['movie', '501'])
    const r = await refusal(`${bam.base}/live/c/trt-1.ts?prefer=11&s=tv-f1`)
    assert.deepEqual([r.status, r.code, r.by?.kind, r.by?.id], [409, 'taken', 'movie', '501'])
    // The film is still the phone's: it goes on where it was paused.
    assert.equal((await check(bam, 'phone-f1')).taken, false)
    const at = 3 * 1024 * 1024
    const more = await fetch(`${bam.base}/vod/movie/501.mkv?s=phone-f1`, { headers: { range: `bytes=${at}-${at + 9999}` } })
    assert.equal(more.status, 206)
    await more.arrayBuffer()
  } finally {
    await done()
  }
})

test('after a restart, a token from before it cannot push out a stream started after it', async () => {
  const provider = await startFakeProvider({ catalog })
  const dir = mkdtempSync(join(tmpdir(), 'bam-restart-'))
  const copy = mkdtempSync(join(tmpdir(), 'bam-restart-copy-'))
  // This server's own key, as a household's screens use it (no `tokens: 'open'`).
  const start = (dataDir: string) => startBam({ port: 0, host: '127.0.0.1', dataDir, webDir: join(dataDir, 'web'), hlsDir: join(dataDir, 'hls'), live: { lingerMs: 300 } })
  const json = async (bam: Bam, path: string, body?: object) =>
    (await fetch(`${bam.base}${path}`, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {})).json() as Promise<any>
  let bam = await start(dir)
  try {
    await json(bam, '/api/source', { url: `${provider.base}/get.php?username=demo&password=demo&type=m3u_plus` })
    const key = (await json(bam, '/api/devices/register', { kind: 'tv' })).key as string
    const tvToken = `${key}.tvbefore01`
    const tv = request(`${bam.base}/live/c/trt-1.ts?prefer=11&s=${tvToken}`)
    await until('the television to be watching', () => tv.s.bytes > 0)
    // What a power cut would leave: the folder as it is while the television still plays.
    const has = (file: string, text: string) => existsSync(join(dir, file)) && readFileSync(join(dir, file), 'utf8').includes(text)
    await until('the folder to hold the key, the catalogue and the token', () => has('state.json', key) && existsSync(join(dir, 'catalog.json')) && has('tokens.json', tvToken))
    cpSync(dir, copy, { recursive: true })
    await tv.stop()
    await bam.stop()

    bam = await start(copy)
    assert.equal((await json(bam, '/api/devices/register', { kind: 'phone' })).key, key)
    await until('the catalogue to be back', async () => (await fetch(`${bam.base}/api/channels/atv`)).status === 200)
    const phone = screen(`${bam.base}/live/c/atv.ts?prefer=21&s=${key}.phoneafter01`)
    await until('the phone to be watching', () => phone.bytes > 0)
    // The television reconnects on its own with the token it had before the restart.
    assert.equal((await check(bam, tvToken)).taken, true)
    const r = await refusal(`${bam.base}/live/c/trt-1.ts?prefer=11&s=${tvToken}`)
    assert.deepEqual([r.status, r.code, r.by?.id], [409, 'taken', 'atv'])
    const before = phone.bytes
    await until('the phone to play on', () => phone.bytes > before)
    assert.deepEqual(phone.seen, [200])
    assert.deepEqual(bam.relay.gate.holding(), ['live:21'])
    await phone.stop()
  } finally {
    await bam.stop()
    await provider.close()
    rmSync(dir, { recursive: true, force: true })
    rmSync(copy, { recursive: true, force: true })
  }
})

test('the tokens of ended streams are kept for a day after their last use, and no longer', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bam-tokens-'))
  const file = join(dir, 'tokens.json')
  const now = Date.now()
  writeFileSync(file, JSON.stringify({ tokens: [['old-1', 'live:1', now - 25 * 3600_000, 1], ['new-1', 'live:1', now - 3600_000, 1], ['odd-1', 5, now, 1], 'junk'] }))
  const relay = new Relay({ liveUrl: () => undefined, vodUrl: () => undefined, userAgent: 'test', selfBase: () => 'http://127.0.0.1:1', tokensFile: file })
  try {
    assert.equal(relay.taken('new-1').taken, true)
    assert.equal(relay.taken('old-1').taken, false)
    assert.equal(relay.taken('odd-1').taken, false)
  } finally {
    await relay.closeAll()
  }
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).tokens.map((row: unknown[]) => row[0]), ['new-1'])
  // A damaged file costs nothing but what it held.
  writeFileSync(file, '{"tokens": [[')
  const again = new Relay({ liveUrl: () => undefined, vodUrl: () => undefined, userAgent: 'test', selfBase: () => 'http://127.0.0.1:1', tokensFile: file })
  assert.equal(again.taken('new-1').taken, false)
  await again.closeAll()
  rmSync(dir, { recursive: true, force: true })
})
