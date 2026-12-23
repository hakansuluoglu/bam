import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { PassThrough, Writable } from 'node:stream'
import { setTimeout as sleep } from 'node:timers/promises'
import { PACKET, TsAligner, TsInspector } from '../src/relay/ts.ts'
import { LiveError, LiveSession } from '../src/relay/live.ts'
import { UpstreamGate } from '../src/relay/gate.ts'
import { startFakeProvider } from './helpers/fake-provider.ts'

const h264 = readFileSync(new URL('./fixtures/clip-h264.ts', import.meta.url))
const hevc = readFileSync(new URL('./fixtures/clip-hevc.ts', import.meta.url))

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
