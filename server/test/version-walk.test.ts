// A television that cannot play the version of a channel it was given asks for another version by
// that version's own address (/live/e/<version>), with the same token: an automatic request. It may
// move the channel only while nobody else watches the version that runs; otherwise it is refused
// (409) and the other screen keeps its picture. A deliberate start (a new token) still wins.
// The channel names here are invented.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { Relay, TakenError } from '../src/relay/manager.ts'
import { type Bam, type BamOptions, startBam } from '../src/server.ts'
import { type FakeCatalog, type FakeProvider, startFakeProvider } from './helpers/fake-provider.ts'

const catalog: FakeCatalog = {
  groups: [{ id: '1', kind: 'live', name: 'DENEME' }],
  live: [
    { id: 41, name: 'İspinoz TV HD', groupId: '1', logo: '', epgId: null },
    { id: 42, name: 'İspinoz TV FHD', groupId: '1', logo: '', epgId: null },
    { id: 51, name: 'Çalıkuşu TV HD', groupId: '1', logo: '', epgId: null },
  ],
  movies: [],
  series: [],
}

interface Setup { bam: Bam; provider: FakeProvider; dir: string; channel: string; done: () => Promise<void> }

async function setup(extra: Partial<BamOptions> = {}): Promise<Setup> {
  const provider = await startFakeProvider({ catalog })
  const dir = mkdtempSync(join(tmpdir(), 'bam-walk-'))
  const bam = await startBam({ port: 0, host: '127.0.0.1', dataDir: dir, webDir: join(dir, 'web'), hlsDir: join(dir, 'hls'), tokens: 'open', ...extra })
  const res = await fetch(`${bam.base}/api/source`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ url: `${provider.base}/get.php?username=demo&password=demo&type=m3u_plus` }),
  })
  assert.equal(res.status, 200, await res.clone().text())
  // The two versions fold into one channel; its id is the server's to choose.
  const channels = (await (await fetch(`${bam.base}/api/channels`)).json()) as { items: Array<{ id: string; variants: Array<{ id: number }> }> }
  const channel = channels.items.find((c) => c.variants.some((v) => v.id === 41))
  assert.ok(channel && channel.variants.some((v) => v.id === 42), 'both versions belong to one channel')
  return {
    bam, provider, dir, channel: channel.id,
    done: async () => {
      await bam.stop()
      await provider.close()
      rmSync(dir, { recursive: true, force: true })
    },
  }
}

/** One stream request, read until it ends or is stopped. */
function request(url: string) {
  const s = { status: 0, entry: '', bytes: 0, ended: false, body: '' }
  const abort = new AbortController()
  const finished = (async () => {
    try {
      const res = await fetch(url, { signal: abort.signal })
      s.status = res.status
      s.entry = res.headers.get('x-bam-entry') ?? ''
      if (res.status !== 200) {
        s.body = await res.text()
      } else {
        for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) s.bytes += chunk.length
      }
    } catch {
      // stopped
    }
    s.ended = true
  })()
  return { s, stop: async () => { abort.abort(); await finished } }
}

/** Waits for something to become true instead of sleeping a fixed time: a loaded machine is slow, not wrong. */
async function until(what: string, check: () => boolean | Promise<boolean>, ms = 20_000): Promise<void> {
  const deadline = Date.now() + ms
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for: ${what}`)
    await sleep(50)
  }
}

/** Waits for a request's answer. A stream that plays is stopped at once: only its status and version count here. */
async function answer(r: ReturnType<typeof request>) {
  await until('an answer', () => r.s.status !== 0 || r.s.ended)
  if (r.s.status === 200) await r.stop()
  else await until('the whole refusal', () => r.s.ended)
  return r.s
}

const check = (bam: Bam, token: string) => fetch(`${bam.base}/api/stream/check?s=${encodeURIComponent(token)}`).then((r) => r.json() as Promise<{ taken: boolean; holding: Array<{ id: string; entryId?: number }> }>)
const viewersOf = (bam: Bam, entry: number) => bam.relay.current().find((s) => s.key === String(entry) && s.state !== 'closed')?.viewers ?? -1

/** The other screen lost nothing: its stream goes on, it is not told "taken", and no provider connection was made. */
async function unharmed(t: Setup, other: { s: { bytes: number; ended: boolean } }, token: string, connections: number, entry: number) {
  const before = other.s.bytes
  await until('the other screen to keep receiving', () => other.s.bytes > before)
  assert.equal(other.s.ended, false, 'the other screen\'s stream did not end')
  assert.equal((await check(t.bam, token)).taken, false, 'the other screen is not told "taken"')
  assert.deepEqual(t.bam.relay.gate.holding(), [`live:${entry}`])
  assert.equal(t.provider.stats.connections, connections, 'no provider connection was opened or replaced')
}

test('the television walking to another version does not push out a phone that watches the version that runs', async () => {
  const t = await setup()
  try {
    const phone = request(`${t.bam.base}/live/c/${t.channel}.ts?prefer=41&s=phone-w1`)
    await until('the phone to watch', () => phone.s.bytes > 0)
    // The television is sent the same channel: its request joins the version the phone watches.
    const tv = request(`${t.bam.base}/live/c/${t.channel}.ts?prefer=41&s=tv-w1`)
    await until('the television to join', () => tv.s.bytes > 0)
    assert.equal(tv.s.entry, '41')
    // It shows no picture of that version, lets go, and asks for the other one by its own address.
    await tv.stop()
    await until('only the phone on 41', () => viewersOf(t.bam, 41) === 1)
    const connections = t.provider.stats.connections
    const walk = request(`${t.bam.base}/live/e/42.ts?s=tv-w1`)
    await answer(walk)
    assert.equal(walk.s.status, 409)
    const body = JSON.parse(walk.s.body) as { code: string; by: { id: string; entryId: number } }
    assert.deepEqual([body.code, body.by.id, body.by.entryId], ['taken', t.channel, 41])
    await unharmed(t, phone, 'phone-w1', connections, 41)
    // The television is not "taken" either: nothing took its stream, it cannot have this version here.
    assert.equal((await check(t.bam, 'tv-w1')).taken, false)
    await phone.stop()
  } finally {
    await t.done()
  }
})

test('a television alone still moves its channel to another version by that version\'s address', async () => {
  const t = await setup()
  try {
    const tv = request(`${t.bam.base}/live/c/${t.channel}.ts?prefer=41&s=tv-w2`)
    await until('the television to watch', () => tv.s.bytes > 0)
    await tv.stop()
    await until('nobody on 41', () => viewersOf(t.bam, 41) === 0)
    const walk = request(`${t.bam.base}/live/e/42.ts?s=tv-w2`)
    await until('the walk to play', () => walk.s.bytes > 0 || walk.s.ended)
    assert.deepEqual([walk.s.status, walk.s.entry], [200, '42'])
    assert.deepEqual(t.bam.relay.gate.holding(), ['live:42'])
    await walk.stop()
  } finally {
    await t.done()
  }
})

test('once the other screen has left the version that runs, the walk is not refused (its token alone is nobody watching)', async () => {
  const t = await setup()
  try {
    const phone = request(`${t.bam.base}/live/c/${t.channel}.ts?prefer=41&s=phone-w3`)
    await until('the phone to watch', () => phone.s.bytes > 0)
    const tv = request(`${t.bam.base}/live/c/${t.channel}.ts?prefer=41&s=tv-w3`)
    await until('the television to join', () => tv.s.bytes > 0)
    await phone.stop()
    await tv.stop()
    await until('nobody on 41', () => viewersOf(t.bam, 41) === 0)
    const walk = request(`${t.bam.base}/live/e/42.ts?s=tv-w3`)
    await until('the walk to play', () => walk.s.bytes > 0 || walk.s.ended)
    assert.deepEqual([walk.s.status, walk.s.entry], [200, '42'])
    await walk.stop()
  } finally {
    await t.done()
  }
})

test('a deliberate start (a new token) on another version still takes the channel from the phone', async () => {
  const t = await setup()
  try {
    const phone = request(`${t.bam.base}/live/c/${t.channel}.ts?prefer=41&s=phone-w4`)
    await until('the phone to watch', () => phone.s.bytes > 0)
    const tv = request(`${t.bam.base}/live/e/42.ts?s=tv-w4-new`)
    await until('the television to play', () => tv.s.bytes > 0 || tv.s.ended)
    assert.deepEqual([tv.s.status, tv.s.entry], [200, '42'])
    await until('the phone to be told', async () => (await check(t.bam, 'phone-w4')).taken)
    await tv.stop()
    await phone.stop()
  } finally {
    await t.done()
  }
})

test('a phone that watches through HLS keeps its channel; once it has stopped fetching, a television alone walks', async () => {
  const t = await setup()
  try {
    // The phone plays HLS: its player fetches the playlist every second or two, the server's own
    // packager reads the relayed stream (and is no viewer of its own).
    let polling = true
    const polls: number[] = []
    const poller = (async () => {
      while (polling) {
        try {
          const r = await fetch(`${t.bam.base}/hls/c/${t.channel}/index.m3u8?prefer=41&s=phone-w5`, { redirect: 'follow' })
          polls.push(r.status)
          await r.arrayBuffer()
        } catch {
          polls.push(0)
        }
        await sleep(1000)
      }
    })()
    await until('the phone\'s playlist', () => polls.includes(200), 30_000)
    const tv = request(`${t.bam.base}/live/c/${t.channel}.ts?prefer=41&s=tv-w5`)
    await until('the television to join', () => tv.s.bytes > 0)
    assert.equal(tv.s.entry, '41')
    await tv.stop()
    const connections = t.provider.stats.connections
    const pollsBefore = polls.length
    const walk = request(`${t.bam.base}/live/e/42.ts?s=tv-w5`)
    await answer(walk)
    assert.equal(walk.s.status, 409)
    await until('two more playlist fetches', () => polls.length >= pollsBefore + 2)
    assert.ok(polls.slice(pollsBefore).every((s) => s === 200), `the phone's playlist after the walk: ${polls.slice(pollsBefore)}`)
    assert.equal((await check(t.bam, 'phone-w5')).taken, false)
    assert.deepEqual(t.bam.relay.gate.holding(), ['live:41'])
    assert.equal(t.provider.stats.connections, connections)

    // The phone stops fetching (put away). The packager lingers for a while with nobody behind it.
    polling = false
    await poller
    await until('the packager to be idle', () => t.bam.relay.status().hls.some((h) => h.entryId === 41 && h.idleSeconds >= 7), 30_000)
    assert.ok(t.bam.relay.status().hls.some((h) => h.entryId === 41), 'the packager still runs')
    const again = request(`${t.bam.base}/live/e/42.ts?s=tv-w5`)
    await until('the walk to play', () => again.s.bytes > 0 || again.s.ended)
    assert.deepEqual([again.s.status, again.s.entry], [200, '42'])
    await again.stop()
  } finally {
    await t.done()
  }
})

test('a phone that handed its channel over does not hold the television\'s walk back; its own stream ends with the move', async () => {
  const t = await setup()
  try {
    let polling = true
    const polls: number[] = []
    const poller = (async () => {
      while (polling) {
        try {
          const r = await fetch(`${t.bam.base}/hls/c/${t.channel}/index.m3u8?prefer=41&s=phone-h1`, { redirect: 'follow' })
          polls.push(r.status)
          await r.arrayBuffer()
        } catch {
          polls.push(0)
        }
        await sleep(1000)
      }
    })()
    await until('the phone\'s playlist', () => polls.includes(200), 30_000)
    const tv = request(`${t.bam.base}/live/c/${t.channel}.ts?prefer=41&s=tv-h1`)
    await until('the television to join', () => tv.s.bytes > 0)
    assert.equal(tv.s.entry, '41')
    await tv.stop()
    const play = (body: Record<string, unknown>) => fetch(`${t.bam.base}/api/play`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ channelId: t.channel, variantId: 41, device: 'tv', from: 'phone', launch: false, ...body }),
    })

    // Sent to the television without a hand-over (a remote's "TV'de aç"): the phone still holds the walk back.
    assert.equal((await play({})).status, 200)
    const refused = request(`${t.bam.base}/live/e/42.ts?s=tv-h1`)
    await answer(refused)
    assert.equal(refused.s.status, 409)
    assert.equal((await check(t.bam, 'phone-h1')).taken, false)

    // Handed over ("TV'ye gönder" from the player that shows it): the television may move the channel.
    assert.equal((await play({ handover: true })).status, 200)
    const walk = request(`${t.bam.base}/live/e/42.ts?s=tv-h1`)
    await until('the walk to play', () => walk.s.bytes > 0 || walk.s.ended)
    assert.deepEqual([walk.s.status, walk.s.entry], [200, '42'])
    assert.deepEqual(t.bam.relay.gate.holding(), ['live:42'])
    assert.equal((await check(t.bam, 'phone-h1')).taken, true, 'the phone that handed over is told its stream went')
    await walk.stop()
    polling = false
    await poller
  } finally {
    await t.done()
  }
})

test('the server\'s own measuring of a version is nobody watching: a television alone walks while it reads', async () => {
  // A stand-in for ffprobe: it reads the stream it is given for a long while, then describes it.
  const bin = mkdtempSync(join(tmpdir(), 'bam-walk-bin-'))
  const marks = join(bin, 'marks')
  mkdirSync(marks)
  writeFileSync(join(bin, 'probe.mjs'), [
    'import { writeFileSync } from "node:fs"',
    'const url = process.argv[process.argv.length - 1]',
    'const res = await fetch(url)',
    'const reader = res.body.getReader()',
    'await reader.read()',
    `writeFileSync(${JSON.stringify(join(marks, 'reading'))}, url)`,
    'const until = Date.now() + 8000',
    'while (Date.now() < until) { const r = await reader.read(); if (r.done) break }',
    'process.stdout.write(JSON.stringify({ streams: [{ codec_type: "video", codec_name: "h264", width: 1280, height: 720, avg_frame_rate: "25/1", field_order: "progressive" }] }))',
    'process.exit(0)',
  ].join('\n'))
  writeFileSync(join(bin, 'ffprobe'), `#!/bin/sh\nexec "${process.execPath}" "${join(bin, 'probe.mjs')}" "$@"\n`)
  chmodSync(join(bin, 'ffprobe'), 0o755)
  const t = await setup({ ffmpeg: join(bin, 'ffmpeg') })
  try {
    const tv = request(`${t.bam.base}/live/c/${t.channel}.ts?prefer=41&s=tv-w6`)
    await until('the television to watch', () => tv.s.bytes > 0)
    // The first play of a version is measured a moment later, through the server's own relay.
    await until('the measuring to read the stream', () => existsSync(join(marks, 'reading')))
    await tv.stop()
    await until('only the measuring on 41', () => viewersOf(t.bam, 41) === 1)
    const walk = request(`${t.bam.base}/live/e/42.ts?s=tv-w6`)
    await until('the walk to play', () => walk.s.bytes > 0 || walk.s.ended)
    assert.deepEqual([walk.s.status, walk.s.entry], [200, '42'])
    await walk.stop()
  } finally {
    await t.done()
    rmSync(bin, { recursive: true, force: true })
  }
})

test('a program watching without a token (a media player) is somebody watching too', async () => {
  const t = await setup()
  try {
    const tv = request(`${t.bam.base}/live/c/${t.channel}.ts?prefer=41&s=tv-w7`)
    await until('the television to watch', () => tv.s.bytes > 0)
    const program = request(`${t.bam.base}/live/e/41.ts`)
    await until('the program to watch', () => program.s.bytes > 0)
    await tv.stop()
    await until('only the program on 41', () => viewersOf(t.bam, 41) === 1)
    const walk = request(`${t.bam.base}/live/e/42.ts?s=tv-w7`)
    await answer(walk)
    assert.equal(walk.s.status, 409)
    const before = program.s.bytes
    await until('the program to keep receiving', () => program.s.bytes > before)
    assert.equal(program.s.ended, false)
    await program.stop()
  } finally {
    await t.done()
  }
})

test('the television\'s own request still attached to the version it leaves does not hold its walk back', async () => {
  const t = await setup()
  try {
    const tv = request(`${t.bam.base}/live/c/${t.channel}.ts?prefer=41&s=tv-w8`)
    await until('the television to watch', () => tv.s.bytes > 0)
    // Its player has let go, but the server has not seen that connection close yet.
    const walk = request(`${t.bam.base}/live/e/42.ts?s=tv-w8`)
    await until('the walk to play', () => walk.s.bytes > 0 || walk.s.ended)
    assert.deepEqual([walk.s.status, walk.s.entry], [200, '42'])
    await walk.stop()
    await tv.stop()
  } finally {
    await t.done()
  }
})

test('a token whose stream ended and that joined the channel again through its address does not get to move it', async () => {
  const t = await setup({ live: { lingerMs: 300 } })
  try {
    const tv = request(`${t.bam.base}/live/c/${t.channel}.ts?prefer=41&s=tv-w9`)
    await until('the television to watch', () => tv.s.bytes > 0)
    await tv.stop()
    await until('the channel to be closed', () => t.bam.relay.gate.holding().length === 0)
    const phone = request(`${t.bam.base}/live/c/${t.channel}.ts?prefer=41&s=phone-w9`)
    await until('the phone to watch', () => phone.s.bytes > 0)
    // The television's reload through the channel's address joins the version the phone watches.
    const back = request(`${t.bam.base}/live/c/${t.channel}.ts?prefer=42&s=tv-w9`)
    await until('the television to join', () => back.s.bytes > 0 || back.s.ended)
    assert.deepEqual([back.s.status, back.s.entry], [200, '41'])
    await back.stop()
    await until('only the phone on 41', () => viewersOf(t.bam, 41) === 1)
    const connections = t.provider.stats.connections
    const walk = request(`${t.bam.base}/live/e/42.ts?s=tv-w9`)
    await answer(walk)
    assert.equal(walk.s.status, 409)
    await unharmed(t, phone, 'phone-w9', connections, 41)
    await phone.stop()
  } finally {
    await t.done()
  }
})

test('a television whose stream ended on one version is refused that version\'s address while the channel runs on another, and joins the one that runs', async () => {
  const t = await setup({ live: { lingerMs: 300 } })
  try {
    // The television plays version 42 by its own address (after a walk), and its stream ends by itself.
    const tv = request(`${t.bam.base}/live/e/42.ts?s=tv-w10`)
    await until('the television to watch', () => tv.s.bytes > 0)
    await tv.stop()
    await until('the channel to be closed', () => t.bam.relay.gate.holding().length === 0)
    // Another screen deliberately opens the channel; the server runs version 41.
    const phone = request(`${t.bam.base}/live/c/${t.channel}.ts?prefer=41&s=phone-w10`)
    await until('the phone to watch', () => phone.s.bytes > 0)
    const connections = t.provider.stats.connections
    // Not taken, and the holding names the version that runs: that is what the television goes by.
    const told = await check(t.bam, 'tv-w10')
    assert.equal(told.taken, false)
    assert.deepEqual(told.holding.map((h) => [h.id, h.entryId]), [[t.channel, 41]])
    const refused = request(`${t.bam.base}/live/e/42.ts?s=tv-w10`)
    await answer(refused)
    assert.equal(refused.s.status, 409)
    for (const url of [`${t.bam.base}/live/e/41.ts?s=tv-w10`, `${t.bam.base}/live/c/${t.channel}.ts?prefer=41&s=tv-w10`]) {
      const join = request(url)
      await until('the join to play', () => join.s.bytes > 0 || join.s.ended)
      assert.deepEqual([join.s.status, join.s.entry], [200, '41'], url)
      await join.stop()
    }
    await unharmed(t, phone, 'phone-w10', connections, 41)
    await phone.stop()
  } finally {
    await t.done()
  }
})

// --- a phone whose HLS start is still being prepared ---------------------------------------------
//
// Between a phone's playlist request and its packager being registered, the server opens the stream
// and looks once at its picture (up to 5 s for a version it has not seen). The phone is watching all
// that time. Here the relay is driven directly, and that look waits until the test lets it go.

interface Held {
  relay: Relay
  /** How many looks at the picture wait now. */
  looking: () => number
  /** Ends every look that waits now ("could not tell"). */
  release: () => void
  done: () => Promise<void>
}

async function relayWithHeldLook(): Promise<Held> {
  const provider = await startFakeProvider()
  const dir = mkdtempSync(join(tmpdir(), 'bam-walk-hls-'))
  const waiting: Array<(interlaced: boolean | null) => void> = []
  const relay = new Relay({
    liveUrl: (id) => `${provider.base}/live/u/p/${id}.ts`,
    vodUrl: () => undefined,
    userAgent: 'test',
    selfBase: () => 'http://127.0.0.1:1',
    hlsDir: join(dir, 'hls'),
    // No packager runs here (this program refuses its options and exits): only what comes before it matters.
    ffmpeg: process.execPath,
    fieldProbe: () => new Promise((resolve) => waiting.push(resolve)),
    live: { lingerMs: 60_000 },
  })
  // Entries 41 and 42 are two versions of one channel, 51 another channel.
  relay.describeKey = (key) => ({ kind: 'live', id: key === 'live:51' ? 'calikusu' : 'ispinoz' })
  return {
    relay,
    looking: () => waiting.length,
    release: () => {
      for (const resolve of waiting.splice(0)) resolve(null)
    },
    done: async () => {
      for (const resolve of waiting.splice(0)) resolve(null)
      await relay.closeAll()
      await provider.close()
      rmSync(dir, { recursive: true, force: true })
    },
  }
}

const refusedBy = (by: string) => (e: unknown) => e instanceof TakenError && e.by === by

test('a phone whose HLS start is still being prepared is somebody watching: the walk is refused, and allowed once that is over', async () => {
  const h = await relayWithHeldLook()
  try {
    const tv = await h.relay.openFirst([41, 42], { token: 'tv-h1' })
    assert.equal(tv.entryId, 41)
    // The phone deliberately starts the same channel over HLS; the server looks at the picture first.
    const starting = h.relay.ensureHls(41, { token: 'phone-h1' })
    await until('the look at the picture', () => h.looking() === 1)
    await assert.rejects(h.relay.openFirst([42], { token: 'tv-h1' }), refusedBy('live:41'))
    assert.equal(h.relay.taken('phone-h1').taken, false, 'the phone was not pushed out')
    assert.deepEqual(h.relay.gate.holding(), ['live:41'])
    // The look ends; the packager cannot run here and is gone at once. Nothing is left behind.
    h.release()
    await starting
    await until('no packager', () => h.relay.status().hls.length === 0)
    const walk = await h.relay.openFirst([42], { token: 'tv-h1' })
    assert.equal(walk.entryId, 42)
  } finally {
    await h.done()
  }
})

test('two HLS starts prepared at once leave nothing behind when both are over', async () => {
  const h = await relayWithHeldLook()
  try {
    await h.relay.openFirst([41, 42], { token: 'tv-h2' })
    // Two players start at the same moment: one registers the packager, the other finds it there.
    const first = h.relay.ensureHls(41, { token: 'phone-h2' })
    const second = h.relay.ensureHls(41, {})
    await until('both looks at the picture', () => h.looking() === 2)
    await assert.rejects(h.relay.openFirst([42], { token: 'tv-h2' }), refusedBy('live:41'))
    h.release()
    await Promise.all([first, second])
    await until('no packager', () => h.relay.status().hls.length === 0)
    assert.equal((await h.relay.openFirst([42], { token: 'tv-h2' })).entryId, 42)
  } finally {
    await h.done()
  }
})

test('the walking screen\'s own HLS start being prepared does not hold its walk back', async () => {
  const h = await relayWithHeldLook()
  try {
    await h.relay.openFirst([41, 42], { token: 'tv-h3' })
    const own = h.relay.ensureHls(41, { token: 'tv-h3' })
    await until('the look at the picture', () => h.looking() === 1)
    assert.equal((await h.relay.openFirst([42], { token: 'tv-h3' })).entryId, 42)
    h.release()
    await own.catch(() => {})
  } finally {
    await h.done()
  }
})

test('stream/check counts the viewers of a held version besides the asking screen\'s own tokens', async () => {
  const t = await setup()
  try {
    // A television's request from before a cut, still open here (its earlier token), another screen, and a
    // player without a token, all on version 41.
    const old = request(`${t.bam.base}/live/c/${t.channel}.ts?prefer=41&s=tv-c1`)
    await until('the earlier request to watch', () => old.s.bytes > 0)
    const other = request(`${t.bam.base}/live/c/${t.channel}.ts?prefer=41&s=phone-c1`)
    await until('the other screen to watch', () => other.s.bytes > 0)
    const vlc = request(`${t.bam.base}/live/c/${t.channel}.ts?prefer=41`)
    await until('the player without a token to watch', () => vlc.s.bytes > 0)
    const held = async (query: string) => {
      const body = (await fetch(`${t.bam.base}/api/stream/check?${query}`).then((r) => r.json())) as { holding: Array<{ entryId?: number; others?: number }> }
      return body.holding.find((h) => h.entryId === 41)
    }
    // The television asks with its new token and the earlier one: only the other two count.
    assert.equal((await held('s=tv-c2&also=tv-c1'))?.others, 2)
    assert.equal((await held('s=tv-c2'))?.others, 3)
    assert.equal((await held('s=phone-c1&also=tv-c1'))?.others, 1)
    await other.stop()
    await vlc.stop()
    await until('only the earlier request on 41', () => viewersOf(t.bam, 41) === 1)
    assert.equal((await held('s=tv-c2&also=tv-c1'))?.others, 0, 'the screen\'s own request still open here is nobody else')
    assert.equal((await held('s=tv-c2'))?.others, 1)
    await old.stop()
  } finally {
    await t.done()
  }
})
