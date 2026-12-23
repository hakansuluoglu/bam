import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { PassThrough, Writable } from 'node:stream'
import { setTimeout as sleep } from 'node:timers/promises'
import { PACKET, TsAligner, TsInspector } from '../src/relay/ts.ts'
import { LiveError, LiveSession } from '../src/relay/live.ts'
import { UpstreamGate } from '../src/relay/gate.ts'
import { Relay, hlsArgs } from '../src/relay/manager.ts'
import { startFakeProvider } from './helpers/fake-provider.ts'
import { scriptedLine, startJunkSource } from './helpers/live-extra.ts'

const h264 = readFileSync(new URL('./fixtures/clip-h264.ts', import.meta.url))
const hevc = readFileSync(new URL('./fixtures/clip-hevc.ts', import.meta.url))

// The machine running the tests may be very busy: wait for a condition, never for a fixed time.
async function until(what: string, check: () => boolean, ms = 30_000): Promise<void> {
  const deadline = Date.now() + ms
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for: ${what}`)
    await sleep(50)
  }
}

/** `promise`, or a clear failure instead of a hang. */
async function within<T>(what: string, promise: Promise<T>, ms = 60_000): Promise<T> {
  let timer: NodeJS.Timeout | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out waiting for: ${what}`)), ms)
  })
  try {
    return await Promise.race([promise, timeout])
  } finally {
    clearTimeout(timer)
  }
}

function collect(): { out: Writable; data: () => Buffer } {
  const chunks: Buffer[] = []
  const out = new Writable({ write(chunk, _enc, cb) { chunks.push(chunk); cb() } })
  return { out, data: () => Buffer.concat(chunks) }
}

function pidOf(data: Buffer, packet: number): number {
  return ((data[packet * PACKET + 1] & 0x1f) << 8) | data[packet * PACKET + 2]
}

/** Stream clock values found in a TS buffer, in order. */
function clocks(data: Buffer): number[] {
  const out: number[] = []
  for (let off = 0; off + PACKET <= data.length; off += PACKET) {
    if ((data[off + 3] & 0x20) && data[off + 4] >= 7 && (data[off + 5] & 0x10)) {
      const base = data[off + 6] * 0x2000000 + (data[off + 7] << 17) + (data[off + 8] << 9) + (data[off + 9] << 1) + (data[off + 10] >> 7)
      out.push(base / 90000)
    }
  }
  return out
}

test('the parser finds the tables, the codec and one keyframe per second', () => {
  for (const [clip, codec, expected] of [[h264, 'h264', 30], [hevc, 'hevc', 12]] as const) {
    const inspector = new TsInspector()
    const scan = inspector.scan(clip)
    assert.equal(inspector.videoCodec, codec)
    assert.ok(inspector.pat && inspector.pmt, 'tables')
    assert.equal(scan.keyframes.length, expected, `${codec} keyframes`)
    assert.ok(scan.pcr !== null && scan.pcr > 1)
  }
})

test('the aligner survives odd chunk sizes and garbage in the stream', () => {
  const aligner = new TsAligner()
  const dirty = Buffer.concat([Buffer.from('garbage!'), h264.subarray(0, 188 * 500), Buffer.from([1, 2, 3, 0x47, 9]), h264.subarray(188 * 500, 188 * 1000)])
  const out: Buffer[] = []
  for (let pos = 0; pos < dirty.length; pos += 1000) out.push(aligner.push(dirty.subarray(pos, pos + 1000)))
  const data = Buffer.concat(out)
  assert.equal(data.length % PACKET, 0)
  for (let off = 0; off < data.length; off += PACKET) assert.equal(data[off], 0x47)
  assert.ok(data.length >= 188 * 995, 'almost everything kept')
  assert.ok(aligner.droppedBytes >= 13)
})

test('a viewer gets the tables first, then a keyframe, and valid packets after', async () => {
  const provider = await startFakeProvider()
  const session = new LiveSession('ch1', () => `${provider.base}/live/ch1.ts`)
  try {
    session.start()
    await session.ready()
    const viewer = collect()
    session.attach(viewer.out)
    await sleep(600)
    const data = viewer.data()
    assert.ok(data.length > 188 * 100, 'received the burst at once')
    assert.equal(data.length % PACKET, 0)
    assert.equal(pidOf(data, 0), 0, 'PAT first')
    const inspector = new TsInspector()
    const scan = inspector.scan(data)
    assert.equal(pidOf(data, 1), inspector.pmtPid, 'PMT second')
    assert.equal(scan.keyframes[0], 2 * PACKET, 'video keyframe right after the tables')
    assert.equal(session.stats().codec, 'h264')
    assert.equal(session.stats().state, 'live')
  } finally {
    await session.close()
    await provider.close()
  }
})

test('several viewers share one provider connection', async () => {
  const provider = await startFakeProvider()
  const session = new LiveSession('ch1', () => `${provider.base}/live/ch1.ts`)
  try {
    session.start()
    await session.ready()
    const a = collect(), b = collect(), c = collect()
    session.attach(a.out)
    await sleep(200)
    session.attach(b.out)
    session.attach(c.out)
    await sleep(400)
    assert.equal(provider.stats.connections, 1)
    assert.equal(provider.stats.rejected, 0)
    assert.equal(session.stats().viewers, 3)
    for (const v of [a, b, c]) assert.ok(v.data().length > 188 * 50)
  } finally {
    await session.close()
    await provider.close()
  }
})

test('a dropped line is repaired without repeating what was already sent', async () => {
  const provider = await startFakeProvider({ burstSeconds: 4 })
  const session = new LiveSession('ch1', () => `${provider.base}/live/ch1.ts`)
  try {
    session.start()
    await session.ready()
    const viewer = collect()
    session.attach(viewer.out)
    await sleep(1200)
    provider.drop()
    await sleep(2500)
    const before = viewer.data().length
    await sleep(800)
    assert.ok(viewer.data().length > before, 'stream continues after the reconnect')
    assert.ok(session.stats().reconnects >= 1)
    assert.ok(provider.stats.connections >= 2)
    assert.equal(provider.stats.rejected, 0, 'never two connections at once')
    const t = clocks(viewer.data())
    for (let i = 1; i < t.length; i++) assert.ok(t[i] >= t[i - 1] - 0.001, `clock went back at ${i}: ${t[i - 1]} -> ${t[i]}`)
    assert.ok(t[t.length - 1] - t[0] > 5, 'kept moving forward')
  } finally {
    await session.close()
    await provider.close()
  }
})

test('a silent line is treated as dead and replaced', async () => {
  const provider = await startFakeProvider()
  const session = new LiveSession('ch1', () => `${provider.base}/live/ch1.ts`, { stallMs: 700 })
  try {
    session.start()
    await session.ready()
    const viewer = collect()
    session.attach(viewer.out)
    await sleep(300)
    provider.stall(60_000)
    await sleep(1500)
    assert.ok(provider.stats.connections >= 2, 'reconnected after the silence')
    assert.equal(provider.stats.rejected, 0)
  } finally {
    await session.close()
    await provider.close()
  }
})

test('a channel the provider does not have fails fast with its status', async () => {
  const provider = await startFakeProvider()
  const session = new LiveSession('dead', () => `${provider.base}/live/dead.ts`)
  try {
    session.start()
    await assert.rejects(session.ready(), (e: unknown) => e instanceof LiveError && e.status === 404)
    assert.equal(session.state, 'failed')
  } finally {
    await session.close()
    await provider.close()
  }
})

test('the connection is kept briefly after the last viewer, then closed', async () => {
  const provider = await startFakeProvider()
  const session = new LiveSession('ch1', () => `${provider.base}/live/ch1.ts`, { lingerMs: 500 })
  try {
    session.start()
    await session.ready()
    const first = collect()
    const detach = session.attach(first.out)
    await sleep(200)
    detach()
    await sleep(250)
    assert.equal(provider.stats.active, 1, 'still connected during the grace period')
    const second = collect()
    const detachSecond = session.attach(second.out)
    await sleep(200)
    assert.ok(second.data().length > 0, 'a returning viewer is served from the buffer')
    assert.equal(provider.stats.connections, 1)
    detachSecond()
    await sleep(900)
    assert.equal(provider.stats.active, 0, 'closed once nobody came back')
    assert.equal(session.state, 'closed')
  } finally {
    await session.close()
    await provider.close()
  }
})

test('a viewer that stops reading is moved forward to a keyframe, not disconnected', async () => {
  const provider = await startFakeProvider({ speed: 6, burstSeconds: 2 })
  const session = new LiveSession('ch1', () => `${provider.base}/live/ch1.ts`, { ringMs: 400 })
  try {
    session.start()
    await session.ready()
    const slow = new PassThrough({ highWaterMark: 1024 })
    session.attach(slow)
    await sleep(1500) // not reading: the buffer rolls past it
    const chunks: Buffer[] = []
    slow.on('data', (c) => chunks.push(c))
    await sleep(600)
    const data = Buffer.concat(chunks)
    assert.equal(data.length % PACKET, 0)
    assert.ok(data.length > 188 * 200, 'reading again delivers data')
  } finally {
    await session.close()
    await provider.close()
  }
})

test('the gate lets the newest request in and closes the older one first', async () => {
  const provider = await startFakeProvider()
  const gate = new UpstreamGate(1, 50)
  const one = new LiveSession('ch1', () => `${provider.base}/live/ch1.ts`)
  const two = new LiveSession('ch2', () => `${provider.base}/live/ch2.ts`)
  try {
    await gate.acquire({ key: 'ch1', preempt: (r) => one.close(r) })
    one.start()
    await one.ready()
    const viewer = collect()
    let ended = false
    viewer.out.on('finish', () => { ended = true })
    one.attach(viewer.out)
    await sleep(200)
    await gate.acquire({ key: 'ch2', preempt: (r) => two.close(r) })
    two.start()
    await two.ready()
    assert.equal(one.state, 'closed')
    assert.ok(ended, 'the old viewer was told the stream is over')
    assert.equal(provider.stats.rejected, 0, 'the provider never saw two connections')
    assert.equal(provider.stats.maxActive, 1)
    assert.deepEqual(gate.holding(), ['ch2'])
  } finally {
    await one.close()
    await two.close()
    await provider.close()
  }
})

test('when the stream cannot be continued exactly, a viewer that asked for it is ended at the jump', async () => {
  // A one-second replay and a few seconds of outage: what the provider sends afterwards does not overlap
  // with what was relayed, so the stream's clock jumps.
  const provider = await startFakeProvider({ burstSeconds: 1 })
  const session = new LiveSession('1', () => `${provider.base}/live/u/p/1.ts`, { joinBehindMs: 500, stallMs: 5000 })
  try {
    session.start()
    await session.ready()
    const across = collect()
    const ending = collect()
    let ended = false
    ending.out.on('finish', () => { ended = true })
    session.attach(across.out)
    session.attach(ending.out, 500, { endOnJump: true })
    await sleep(700)
    provider.refuse(2500)
    provider.drop()
    await sleep(5500)
    const stats = session.stats()
    assert.equal(stats.state, 'live')
    assert.ok(stats.reconnects >= 1)
    assert.equal(stats.jumps, 1)
    // One viewer was sent across the jump and keeps receiving; the other got a clean end to reload on.
    assert.equal(ended, true)
    assert.ok(across.data().length > ending.data().length)
    assert.equal(ending.data().length % PACKET, 0)
    // A viewer that joins now starts after the jump, not in front of it.
    const late = collect()
    let lateEnded = false
    late.out.on('finish', () => { lateEnded = true })
    session.attach(late.out, 10_000, { endOnJump: true })
    await sleep(600)
    assert.equal(lateEnded, false)
    assert.ok(late.data().length > 0)
  } finally {
    await session.close()
    await provider.close()
  }
})

test('a version that sends bytes but never a picture gives way to the next one', async () => {
  const provider = await startFakeProvider()
  const junk = await startJunkSource()
  try {
    // A radio stream behind a .ts link (nothing aligns), and filler without tables (nothing to start at).
    for (const path of ['/radio.ts', '/filler.ts']) {
      const relay = new Relay({
        liveUrl: (id) => (id === 1 ? `${junk.base}${path}` : `${provider.base}/live/u/p/${id}.ts`),
        vodUrl: () => undefined,
        userAgent: 'test',
        selfBase: () => 'http://127.0.0.1:1',
        live: { lingerMs: 1500 },
      })
      try {
        const opened = await within(`${path} to give way`, relay.openFirst([1, 2], { token: 'tv' }))
        assert.equal(opened.entryId, 2, path)
        assert.deepEqual(opened.tried, [{ entryId: 1, error: 'The provider did not send a picture in time' }], path)
        assert.deepEqual(relay.gate.holding(), ['live:2'], path)
        assert.ok(relay.status().resting.some((r) => r.entryId === 1), `${path}: the version rests`)
        await until(`${path}: its connection to close`, () => junk.stats.active === 0)
      } finally {
        await relay.closeAll()
      }
    }
  } finally {
    await junk.close()
    await provider.close()
  }
})

test('only time spent receiving counts towards the first picture, and only until it arrives', async () => {
  const provider = await startFakeProvider()
  const junk = await startJunkSource()
  let attempts = 0
  // First a line that delivers a few bytes and ends, then a panel that is down for longer than the limit.
  const session = new LiveSession('1', () => (attempts++ === 0 ? `${junk.base}/short.ts` : `${provider.base}/live/u/p/1.ts`), { lingerMs: 1500 })
  let failed: LiveError | null = null
  session.on('failed', (e: LiveError) => { failed = e })
  try {
    provider.refuse(2500)
    session.start()
    await within('the first picture', session.ready())
    assert.ok(attempts >= 3, `retried while the panel was down (${attempts} attempts)`)
    const viewer = collect()
    session.attach(viewer.out)
    // With a picture in hand, a long time of receiving changes nothing, and neither does a reconnect.
    await until('the viewer to receive', () => viewer.data().length > 0)
    const since = Date.now()
    await until('twice the limit of receiving after the picture', () => failed !== null || Date.now() - since > 3000)
    assert.equal(failed, null)
    const reconnects = session.stats().reconnects
    provider.drop()
    await until('the reconnect', () => session.stats().reconnects > reconnects)
    const atDrop = viewer.data().length
    await until('stream after the reconnect', () => failed !== null || viewer.data().length > atDrop)
    const resumed = Date.now()
    const atResume = viewer.data().length
    await until('twice the limit of receiving after the reconnect', () => failed !== null || (Date.now() - resumed > 3000 && viewer.data().length > atResume))
    assert.equal(failed, null)
    assert.ok(session.active, `still running (${session.state})`)
  } finally {
    await session.close()
    await junk.close()
    await provider.close()
  }
})

test('a line that answers slowly with a few useless bytes each time is given up before any picture', async () => {
  // Every connection takes 11 s (on this clock) to answer, delivers one chunk that is not a stream, and
  // ends: long enough and with data, as a connection that recovered would be, yet nothing to show.
  let clock = 0
  let connections = 0
  const junk = Buffer.alloc(417, 0x00)
  junk[0] = 0xff
  junk[1] = 0xfb
  const fakeFetch = (async () => {
    connections++
    clock += 11_000
    return new Response(new ReadableStream({ start(ctrl) { ctrl.enqueue(new Uint8Array(junk)); ctrl.close() } }), { status: 200 })
  }) as unknown as typeof fetch
  const session = new LiveSession('k', () => 'http://fake/', { fetch: fakeFetch, now: () => clock, giveUpMs: 20_000, lingerMs: 60_000 })
  try {
    session.start()
    await assert.rejects(within('the session to give up', session.ready(), 30_000), /stopped sending/)
    assert.equal(session.state, 'failed')
    assert.ok(connections <= 3, `${connections} connections`)
  } finally {
    await session.close()
  }
})

test('after the first picture, receiving for a long time is no reason to fail', async () => {
  // 30 s of ordinary stream on a clock where the limit for the first picture is 2 s.
  const stream = Buffer.concat([h264, h264, h264])
  const line = scriptedLine(() => stream, 50)
  const session = new LiveSession('k', () => 'http://fake/', { fetch: line.fetch, now: line.now, lingerMs: 2000, stallMs: 600_000 })
  let failed: LiveError | null = null
  session.on('failed', (e: LiveError) => { failed = e })
  try {
    session.start()
    await within('the first picture', session.ready())
    const viewer = collect()
    session.attach(viewer.out)
    await until('the whole stream to arrive', () => failed !== null || line.stats.bytes >= stream.length)
    assert.equal(failed, null)
    assert.equal(session.state, 'live')
    assert.ok(line.now() > 10 * 2000, `received for ten times the limit (${line.now()} ms)`)
    assert.ok(viewer.data().length >= h264.length, 'the viewer was served all along')
  } finally {
    await session.close()
  }
})

test('a line cut in the middle of the stream after a long time of playing is reconnected, not given up', async () => {
  // A minute of stream (longer than the time after which a failing line is given up), then the line is
  // reset: the connection ends with an error instead of a clean end. The next one replays a few seconds.
  const replay = h264.subarray(Math.floor((h264.length - 100_000) / PACKET) * PACKET)
  const line = scriptedLine((n) => (n === 1 ? Buffer.concat([h264, h264]) : Buffer.concat([replay, h264])), 150)
  const session = new LiveSession('k', () => 'http://fake/', { fetch: line.fetch, now: line.now, stallMs: 600_000 })
  let failed: LiveError | null = null
  session.on('failed', (e: LiveError) => { failed = e })
  try {
    session.start()
    await within('the first picture', session.ready())
    const viewer = collect()
    session.attach(viewer.out)
    await until('a minute of stream', () => line.stats.bytes >= 2 * h264.length)
    assert.ok(line.now() > 45_000, 'played for longer than giveUpMs')
    const before = viewer.data().length
    line.cut()
    await until('the stream to continue', () => failed !== null || viewer.data().length > before)
    assert.equal(failed, null)
    assert.equal(session.state, 'live')
    assert.equal(session.stats().reconnects, 1)
    assert.equal(line.stats.connections, 2)
  } finally {
    await session.close()
  }
})

const h264Keys = new Set(new TsInspector().scan(h264).keyframes)

/** The h264 clip from `from` on, with every packet that starts a keyframe left out. */
function withoutKeyframes(from = 0): Buffer {
  const parts: Buffer[] = []
  for (let off = from; off + PACKET <= h264.length; off += PACKET) if (!h264Keys.has(off)) parts.push(h264.subarray(off, off + PACKET))
  return Buffer.concat(parts)
}

/**
 * Where a viewer's data shows its first picture from `from` on, and where its first keyframe from there
 * is: equal when it starts (or continues) cleanly.
 */
function firstPicture(data: Buffer, from = 0): { picture: number; keyframe: number | undefined } {
  const inspector = new TsInspector()
  const keyframe = inspector.scan(data).keyframes.find((k) => k >= from)
  for (let off = from; off + PACKET <= data.length; off += PACKET) {
    if (pidOf(data, off / PACKET) === inspector.videoPid && (data[off + 1] & 0x40)) return { picture: off, keyframe }
  }
  return { picture: -1, keyframe }
}

test('after the no-keyframe fallback, viewers start at a keyframe again once one is recognised', async () => {
  // A high bit rate channel whose burst starts mid-picture: more than 4 MB pass before the first keyframe
  // that can be recognised, then the stream is ordinary video with a keyframe every second.
  const noKeys = withoutKeyframes()
  const stream = Buffer.concat([...Array(6).fill(noKeys), h264, h264, h264])
  // Each chunk counts as 5 ms of stream, so the result does not depend on how busy the machine is.
  const line = scriptedLine(() => stream, 5)
  const session = new LiveSession('k', () => 'http://fake/', { fetch: line.fetch, now: line.now, lingerMs: 60_000, stallMs: 60_000 })
  try {
    session.start()
    await within('the first picture', session.ready())
    await until('the whole stream to arrive', () => session.stats().bytes >= stream.length)
    // Viewers joining at different points (the television after a play command, a second screen, a reload).
    for (const behindMs of [0, 100, 300, 700, 1500]) {
      const viewer = collect()
      session.attach(viewer.out, behindMs)()
      const { picture, keyframe } = firstPicture(viewer.data())
      assert.ok(picture >= 0, `${behindMs} ms back: received pictures`)
      assert.equal(picture, keyframe, `${behindMs} ms back: starts at a keyframe`)
    }
  } finally {
    await session.close()
  }
})

test('keyframes more than 4 MB apart do not bring the no-keyframe fallback back', async () => {
  // A channel at a high bit rate with long pictures groups: after the start, keyframes still come more
  // than 4 MB apart, yet they are recognised, so every viewer must start at one.
  const noKeys = Buffer.concat(Array(6).fill(withoutKeyframes()))
  const stream = Buffer.concat([noKeys, h264, noKeys, h264])
  const line = scriptedLine(() => stream, 5)
  const session = new LiveSession('k', () => 'http://fake/', { fetch: line.fetch, now: line.now, lingerMs: 60_000, stallMs: 60_000 })
  try {
    session.start()
    await within('the first picture', session.ready())
    await until('the whole stream to arrive', () => session.stats().bytes >= stream.length)
    // 1.5 s and 3 s back lie in the long stretch between the two clips.
    for (const behindMs of [0, 300, 1500, 3000]) {
      const viewer = collect()
      session.attach(viewer.out, behindMs)()
      const { picture, keyframe } = firstPicture(viewer.data())
      assert.ok(picture >= 0, `${behindMs} ms back: received pictures`)
      assert.equal(picture, keyframe, `${behindMs} ms back: starts at a keyframe`)
    }
  } finally {
    await session.close()
  }
})

test('a channel whose keyframes are recognised once and never again still gives new viewers a place to start', async () => {
  // The no-keyframe fallback, then one stretch with recognisable keyframes, then none for good. The
  // buffer is short, so those keyframes leave it long before the stream ends.
  const noKeys = Buffer.concat(Array(6).fill(withoutKeyframes()))
  const stream = Buffer.concat([noKeys, h264, noKeys])
  const line = scriptedLine(() => stream, 20)
  const session = new LiveSession('k', () => 'http://fake/', { fetch: line.fetch, now: line.now, ringMs: 3000, lingerMs: 600_000, stallMs: 600_000 })
  try {
    session.start()
    await within('the first picture', session.ready())
    await until('the whole stream to arrive', () => session.stats().bytes >= stream.length)
    // A television reloading, or a second screen: it must get an answer, and then the stream.
    await within('a place to start long after the last keyframe', session.ready(), 30_000)
    const viewer = collect()
    session.attach(viewer.out)
    assert.ok(viewer.data().length > 188 * 100, 'the new viewer is served from the buffer')
    assert.equal(session.state, 'live')
  } finally {
    await session.close()
  }
})

test('after a reconnect, a stream whose keyframes are not recognised continues instead of freezing', async () => {
  // Ordinary video, then the line is reset. The new connection continues the same broadcast without a
  // gap in its clock, but no keyframe in it can be recognised, and nothing of it matches what was sent.
  const half = Math.floor(h264.length / 2 / PACKET) * PACKET
  const line = scriptedLine((n) => (n === 1 ? h264.subarray(0, half) : withoutKeyframes(half)), 300)
  const session = new LiveSession('k', () => 'http://fake/', { fetch: line.fetch, now: line.now, stallMs: 600_000 })
  let failed: LiveError | null = null
  session.on('failed', (e: LiveError) => { failed = e })
  try {
    session.start()
    await within('the first picture', session.ready())
    const viewer = collect()
    session.attach(viewer.out)
    await until('the first connection to be sent', () => line.stats.bytes >= half)
    const before = viewer.data().length
    line.cut()
    await until('the viewer to receive again', () => failed !== null || viewer.data().length > before)
    assert.equal(failed, null)
    assert.equal(session.stats().jumps, 1, 'continued with a jump, which players are told about')
    assert.equal(session.state, 'live')
  } finally {
    await session.close()
  }
})

test('after a long outage, an ordinary channel still continues at a keyframe', async () => {
  // The line is reset and the provider is unreachable for half a minute: no keyframe arrives in that
  // time, but nothing does, so it says nothing about whether the stream's keyframes can be recognised.
  // The next connection starts just after a keyframe, further on in the broadcast.
  const keys = [...h264Keys]
  const line = scriptedLine((n) => (n === 1 ? h264.subarray(0, keys[5]) : h264.subarray(keys[15] + PACKET)), 5)
  const session = new LiveSession('k', () => 'http://fake/', { fetch: line.fetch, now: line.now, stallMs: 600_000 })
  try {
    session.start()
    await within('the first picture', session.ready())
    const viewer = collect()
    session.attach(viewer.out)
    await until('the first connection to be sent', () => line.stats.bytes >= keys[5])
    const before = viewer.data().length
    line.cut()
    line.wait(30_000)
    await until('the viewer to receive again', () => viewer.data().length > before)
    assert.equal(session.stats().jumps, 1)
    const { picture, keyframe } = firstPicture(viewer.data(), before)
    assert.ok(picture >= 0, 'received pictures after the outage')
    assert.equal(picture, keyframe, 'continues at a keyframe')
  } finally {
    await session.close()
  }
})

test('the packager passes a progressive picture through and redraws an interlaced one', () => {
  const plain = hlsArgs({ input: 'http://127.0.0.1:1/live/e/1.ts', dir: '/tmp/x', hevc: false, interlaced: false })
  assert.equal(plain[plain.indexOf('-c:v') + 1], 'copy')
  assert.ok(!plain.includes('-vf'))
  const hevc = hlsArgs({ input: 'http://127.0.0.1:1/live/e/1.ts', dir: '/tmp/x', hevc: true, interlaced: false })
  assert.equal(hevc[hevc.indexOf('-tag:v') + 1], 'hvc1')
  const fields = hlsArgs({ input: 'http://127.0.0.1:1/live/e/1.ts', dir: '/tmp/x', hevc: false, interlaced: true })
  assert.equal(fields[fields.indexOf('-c:v') + 1], 'libx264')
  assert.match(fields[fields.indexOf('-vf') + 1], /yadif=mode=send_frame/)
  // Every segment must start with a key frame, or a browser cannot join in the middle.
  assert.ok(fields.includes('-force_key_frames'))
  assert.ok(!fields.includes('copy'))
})
