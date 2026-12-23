import { test } from 'node:test'
import assert from 'node:assert/strict'
import { closeSync, fstatSync, fsyncSync, mkdtempSync, openSync, readdirSync, rmSync, writeFileSync, writeSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Writable } from 'node:stream'
import { setTimeout as sleep } from 'node:timers/promises'
import { VodFile, parseRange } from '../src/relay/vod.ts'
import { startFakeProvider } from './helpers/fake-provider.ts'

const dir = mkdtempSync(join(tmpdir(), 'bam-vod-test-'))
test.after(() => rmSync(dir, { recursive: true, force: true }))

/** Waits for something to become true instead of sleeping a fixed time: a loaded machine is slow, not wrong. */
async function until(what: string, check: () => boolean, ms = 20_000): Promise<void> {
  const deadline = Date.now() + ms
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for: ${what}`)
    await sleep(20)
  }
}

/**
 * A film of random bytes, for the fake provider's `filmFile`. Its usual film repeats every 64 KB, so a
 * piece put in the wrong place by a multiple of that would still compare equal.
 */
function randomFilm(name: string, size: number): string {
  const path = join(dir, `film-${name}.bin`)
  writeFileSync(path, randomBytes(size))
  return path
}

/** Bytes a file really takes on disk once it is written out: its blocks, not the length of a sparse file. */
function allocated(path: string): number {
  const fd = openSync(path, 'r')
  try {
    fsyncSync(fd)
    return fstatSync(fd).blocks * 512
  } finally {
    closeSync(fd)
  }
}

/** Whether this file system leaves a hole of `bytes` in a file unallocated (APFS fills in holes under 16 MB). */
function keepsHoles(bytes: number): boolean {
  const path = join(dir, 'hole-probe.bin')
  const fd = openSync(path, 'w')
  try {
    writeSync(fd, randomBytes(64 * 1024), 0, 64 * 1024, bytes)
  } finally {
    closeSync(fd)
  }
  try {
    return allocated(path) < bytes / 2
  } finally {
    rmSync(path, { force: true })
  }
}

async function read(file: VodFile, start: number, end: number): Promise<Buffer> {
  const chunks: Buffer[] = []
  const out = new Writable({ write(chunk, _enc, cb) { chunks.push(chunk); cb() } })
  await file.serve(start, end, out, new AbortController().signal)
  return Buffer.concat(chunks)
}

test('range headers', () => {
  assert.deepEqual(parseRange(undefined, 1000), { start: 0, end: 999, partial: false })
  assert.deepEqual(parseRange('bytes=0-', 1000), { start: 0, end: 999, partial: true })
  assert.deepEqual(parseRange('bytes=100-199', 1000), { start: 100, end: 199, partial: true })
  assert.deepEqual(parseRange('bytes=900-5000', 1000), { start: 900, end: 999, partial: true })
  assert.deepEqual(parseRange('bytes=-100', 1000), { start: 900, end: 999, partial: true })
  assert.equal(parseRange('bytes=1000-', 1000), null)
})

test('a film is delivered byte for byte over one provider connection', async () => {
  const provider = await startFakeProvider({ filmCooldownMs: 300 })
  const file = new VodFile('m1', `${provider.base}/movie/1.mkv`, 'mkv', join(dir, 'm1.part'), { userAgent: 'test' })
  try {
    assert.equal(await file.size(new AbortController().signal), provider.film.length)
    const all = await read(file, 0, provider.film.length - 1)
    assert.ok(all.equals(provider.film))
    assert.equal(provider.stats.filmOpens, 1)
    assert.equal(file.type, 'video/x-matroska')
  } finally {
    await file.close()
    await provider.close()
  }
})

test('the way players start a film (start, end of file, start again) costs no failed request', async () => {
  const provider = await startFakeProvider({ filmCooldownMs: 600, filmBytesPerSecond: 4 * 1024 * 1024, filmSize: 6 * 1024 * 1024 })
  // Small read-ahead so the connection is still at the start when the player asks for the end.
  const file = new VodFile('m2', `${provider.base}/movie/2.mkv`, 'mkv', join(dir, 'm2.part'), {
    userAgent: 'test', readAheadBytes: 512 * 1024, waitAheadBytes: 256 * 1024,
  })
  try {
    const total = await file.size(new AbortController().signal)
    const head = await read(file, 0, 64 * 1024 - 1)
    assert.ok(head.equals(provider.film.subarray(0, 64 * 1024)))
    const tail = await read(file, total - 4096, total - 1) // far away: the connection has to move
    assert.ok(tail.equals(provider.film.subarray(total - 4096)))
    const again = await read(file, 0, 200 * 1024 - 1) // partly on disk already, the rest needs the connection back
    assert.ok(again.equals(provider.film.subarray(0, 200 * 1024)))
    assert.equal(provider.stats.maxActive, 1, 'never two provider connections')
    assert.ok(provider.stats.filmRefused > 0, 'the provider did refuse while it was still counting the old connection')
    assert.ok(file.opens <= 3)
  } finally {
    await file.close()
    await provider.close()
  }
})

test('a short jump forward waits for the connection instead of reopening it', async () => {
  const provider = await startFakeProvider({ filmCooldownMs: 2000, filmBytesPerSecond: 8 * 1024 * 1024 })
  const file = new VodFile('m3', `${provider.base}/movie/3.mkv`, 'mkv', join(dir, 'm3.part'), { userAgent: 'test' })
  try {
    await read(file, 0, 1023)
    const part = await read(file, 1024 * 1024, 1024 * 1024 + 9999)
    assert.ok(part.equals(provider.film.subarray(1024 * 1024, 1024 * 1024 + 10000)))
    assert.equal(provider.stats.filmOpens, 1)
  } finally {
    await file.close()
    await provider.close()
  }
})

test('two requests at once are both answered from the one connection', async () => {
  const provider = await startFakeProvider({ filmCooldownMs: 300, filmBytesPerSecond: 20 * 1024 * 1024 })
  const file = new VodFile('m4', `${provider.base}/movie/4.mkv`, 'mkv', join(dir, 'm4.part'), { userAgent: 'test' })
  try {
    const [a, b] = await Promise.all([read(file, 0, 500_000), read(file, 300_000, 900_000)])
    assert.ok(a.equals(provider.film.subarray(0, 500_001)))
    assert.ok(b.equals(provider.film.subarray(300_000, 900_001)))
    assert.equal(provider.stats.filmOpens, 1)
  } finally {
    await file.close()
    await provider.close()
  }
})

test('two requests far apart do not fight over the connection', async () => {
  const provider = await startFakeProvider({ filmCooldownMs: 400, filmBytesPerSecond: 3 * 1024 * 1024, filmSize: 6 * 1024 * 1024 })
  const file = new VodFile('m7', `${provider.base}/movie/7.mkv`, 'mkv', join(dir, 'm7.part'), {
    userAgent: 'test', readAheadBytes: 256 * 1024, waitAheadBytes: 128 * 1024,
  })
  try {
    const total = await file.size(new AbortController().signal)
    // An older request still wants the start while a newer one asks for the end.
    const older = read(file, 1_000_000, 1_400_000)
    await sleep(30)
    const newer = read(file, total - 300_000, total - 1)
    const [a, b] = await Promise.all([older, newer])
    assert.ok(a.equals(provider.film.subarray(1_000_000, 1_400_001)))
    assert.ok(b.equals(provider.film.subarray(total - 300_000)))
    assert.ok(file.opens <= 4, `opened ${file.opens} times`)
    assert.equal(provider.stats.maxActive, 1)
  } finally {
    await file.close()
    await provider.close()
  }
})

test('pausing gives the connection back and a later request picks the film up again', async () => {
  const provider = await startFakeProvider({ filmCooldownMs: 300, filmBytesPerSecond: 2 * 1024 * 1024 })
  let closed = 0
  const file = new VodFile('m5', `${provider.base}/movie/5.mkv`, 'mkv', join(dir, 'm5.part'), {
    userAgent: 'test', afterClose: () => { closed++ },
  })
  try {
    await read(file, 0, 9999)
    await file.pause()
    await until('the provider to see the connection close', () => provider.stats.active === 0)
    assert.ok(closed >= 1)
    const later = await read(file, 2_500_000, 2_510_000)
    assert.ok(later.equals(provider.film.subarray(2_500_000, 2_510_001)))
  } finally {
    await file.close()
    await provider.close()
  }
})

test('a film the provider does not have fails with a clear status', async () => {
  const provider = await startFakeProvider()
  const file = new VodFile('m6', `${provider.base}/nothing/6.mkv`, 'mkv', join(dir, 'm6.part'), { userAgent: 'test', openPatienceMs: 500 })
  try {
    await assert.rejects(file.size(new AbortController().signal), (e: any) => e.status === 404)
  } finally {
    await file.close()
    await provider.close()
  }
})

/** A player that takes `perChunkMs` over every piece it is sent (a full buffer, playing at the film's bit rate). */
function slowPlayer(perChunkMs: number, onChunk: () => void = () => {}) {
  const chunks: Buffer[] = []
  const out = new Writable({ highWaterMark: 16 * 1024, write(chunk, _enc, cb) { chunks.push(chunk); onChunk(); setTimeout(cb, perChunkMs) } })
  return { out, bytes: () => Buffer.concat(chunks) }
}

test('a film closed under a player ends its response with an error at once, not short of its length', async () => {
  const provider = await startFakeProvider({ filmSize: 4 * 1024 * 1024, filmBytesPerSecond: 256 * 1024 })
  const file = new VodFile('c1', `${provider.base}/movie/11.mkv`, 'mkv', join(dir, 'c1.part'), { userAgent: 'test' })
  try {
    const player = slowPlayer(0)
    const serving = file.serve(0, provider.film.length - 1, player.out, new AbortController().signal)
    await until('the player to get the start of the film', () => player.bytes().length > 0)
    await file.close() // another film replaced it, or the source changed
    await assert.rejects(serving, (e: any) => e.status === 410)
    await assert.rejects(file.size(new AbortController().signal), (e: any) => e.status === 410)
  } finally {
    await file.close()
    await provider.close()
  }
})

test('waiting for the size opens the connection again when it ended before any answer', async () => {
  const provider = await startFakeProvider({ filmCooldownMs: 1500 })
  // A connection that just closed: the provider refuses the next one for a while.
  const before = new VodFile('s0', `${provider.base}/movie/12.mkv`, 'mkv', join(dir, 's0.part'), { userAgent: 'test' })
  await read(before, 0, 1023)
  await before.close()
  const file = new VodFile('s1', `${provider.base}/movie/12.mkv`, 'mkv', join(dir, 's1.part'), { userAgent: 'test' })
  try {
    const size = file.size(new AbortController().signal)
    await until('the first refusal', () => provider.stats.filmRefused > 0)
    // Pushed out (or paused) while the provider still refused: no answer and no failure.
    await file.pause()
    assert.equal(await size, provider.film.length)
  } finally {
    await file.close()
    await provider.close()
  }
})

test('answers that are not the film never become its size', async () => {
  const film = Buffer.alloc(1024 * 1024, 9)
  const answers: Array<(range: string) => Response> = []
  let calls = 0
  const fakeFetch = (async (_url: string, init: RequestInit) => {
    const range = String((init.headers as Record<string, string>).range)
    calls++
    const next = answers.shift()
    if (!next) throw new Error('no more answers')
    return next(range)
  }) as typeof fetch
  // In pieces, as a network sends it, so that the read-ahead limit applies.
  const pieces = (bytes: Buffer) => {
    let at = 0
    return new ReadableStream<Uint8Array>({
      pull(controller) {
        if (at >= bytes.length) return controller.close()
        controller.enqueue(new Uint8Array(bytes.subarray(at, at + 16 * 1024)))
        at += 16 * 1024
      },
    })
  }
  const part = (range: string) => {
    const start = Number(/bytes=(\d+)-/.exec(range)![1])
    return new Response(pieces(film.subarray(start)), {
      status: 206, headers: { 'content-type': 'video/x-matroska', 'content-range': `bytes ${start}-${film.length - 1}/${film.length}` },
    })
  }
  const page = () => new Response('<html>too many connections</html>', { status: 200, headers: { 'content-type': 'text/html', 'content-length': '33' } })
  // A provider that sends the whole file without saying how long it is would be downloaded again and again.
  answers.push(() => new Response(film, { status: 200, headers: { 'content-type': 'video/x-matroska' } }))
  const noLength = new VodFile('t0', 'http://provider.invalid/movie/1.mkv', 'mkv', join(dir, 't0.part'), { userAgent: 'test', fetch: fakeFetch })
  try {
    await assert.rejects(noLength.size(new AbortController().signal), (e: any) => e.status === 502 && /how long/.test(e.message))
    assert.equal(calls, 1)
  } finally {
    await noLength.close()
  }

  // A page of text with a success status is a refusal, retried, and then the film comes.
  calls = 0
  answers.push(page, part)
  const file = new VodFile('t1', 'http://provider.invalid/movie/1.mkv', 'mkv', join(dir, 't1.part'), {
    userAgent: 'test', fetch: fakeFetch, openPatienceMs: 300, readAheadBytes: 64 * 1024, waitAheadBytes: 32 * 1024,
  })
  try {
    assert.equal(await file.size(new AbortController().signal), film.length)
    assert.equal(calls, 2)
    assert.ok((await read(file, 0, 999)).equals(film.subarray(0, 1000)))
    // Later reopens answered with a page, or with a different size, leave the size alone.
    answers.push(page, page, page, page, page, page)
    await assert.rejects(read(file, 900_000, 900_999), (e: any) => e.status === 502)
    answers.length = 0
    answers.push((range) => {
      const start = Number(/bytes=(\d+)-/.exec(range)![1])
      return new Response(Buffer.alloc(27), { status: 206, headers: { 'content-type': 'video/x-matroska', 'content-range': `bytes ${start}-${start + 26}/27` } })
    })
    await assert.rejects(read(file, 900_000, 900_999), (e: any) => e.status === 502)
    // A whole file from the start, when a part from the middle was asked for.
    answers.push(() => new Response(pieces(Buffer.alloc(27)), { status: 200, headers: { 'content-type': 'video/x-matroska', 'content-length': '27' } }))
    await assert.rejects(read(file, 900_000, 900_999), (e: any) => e.status === 416)
    assert.equal(file.total, film.length)
    assert.equal(await file.size(new AbortController().signal), film.length)
    answers.push(part)
    assert.ok((await read(file, 900_000, 900_999)).equals(film.subarray(900_000, 901_000)))
  } finally {
    await file.close()
  }
})

test('a provider connection that drops in the middle of the film is picked up at the same byte', async () => {
  const provider = await startFakeProvider({ filmCooldownMs: 300, filmBytesPerSecond: 1024 * 1024, filmFile: randomFilm('d1', 3 * 1024 * 1024) })
  const file = new VodFile('d1', `${provider.base}/movie/13.mkv`, 'mkv', join(dir, 'd1.part'), { userAgent: 'test' })
  try {
    const all = read(file, 0, provider.film.length - 1)
    await until('part of the film to arrive', () => file.bytesFetched > 512 * 1024)
    provider.drop()
    assert.ok((await all).equals(provider.film))
    assert.equal(provider.stats.filmOpens, 2)
    const resumed = provider.stats.rangeRequests[provider.stats.rangeRequests.length - 1]
    assert.notEqual(resumed, 'bytes=0-', 'reopened where it stopped, not at the start')
  } finally {
    await file.close()
    await provider.close()
  }
})

test('an older request gets the connection while a newer one only waits on a full read-ahead', async () => {
  const provider = await startFakeProvider({ filmCooldownMs: 300, filmBytesPerSecond: 4 * 1024 * 1024, filmSize: 6 * 1024 * 1024 })
  const file = new VodFile('o1', `${provider.base}/movie/14.mkv`, 'mkv', join(dir, 'o1.part'), {
    userAgent: 'test', readAheadBytes: 256 * 1024, waitAheadBytes: 128 * 1024,
  })
  try {
    const total = await file.size(new AbortController().signal)
    let olderDone = 0
    let newerDone = 0
    // The television plays from the start; then the phone opens the same film far ahead and plays it slowly.
    const older = read(file, 0, 3 * 1024 * 1024 - 1).then((b) => { olderDone = Date.now(); return b })
    await until('the older request to be reading', () => file.bytesFetched > 64 * 1024)
    const player = slowPlayer(1200)
    const newer = file.serve(4 * 1024 * 1024, total - 1, player.out, new AbortController().signal).then(() => { newerDone = Date.now() })
    const a = await older
    assert.equal(newerDone, 0, 'the older request finished while the newer one was still playing')
    assert.ok(a.equals(provider.film.subarray(0, 3 * 1024 * 1024)))
    await newer
    assert.ok(olderDone > 0 && olderDone < newerDone)
    assert.ok(player.bytes().equals(provider.film.subarray(4 * 1024 * 1024)))
    assert.equal(provider.stats.maxActive, 1)
  } finally {
    await file.close()
    await provider.close()
  }
})

test('past its size limit the copy on disk is compacted, and the film plays on byte for byte', async (t) => {
  const MB = 1024 * 1024
  const limit = 2 * MB
  // Far longer than the limit, so that what is given up in front of the players is one hole of many MB.
  const provider = await startFakeProvider({ filmCooldownMs: 300, filmBytesPerSecond: 32 * MB, filmFile: randomFilm('k1', 40 * MB) })
  const logs: string[] = []
  const file = new VodFile('k1', `${provider.base}/movie/15.mkv`, 'mkv', join(dir, 'k1.part'), {
    userAgent: 'test', cacheMaxBytes: limit, log: (m) => logs.push(m),
  })
  const copies = () => readdirSync(dir).filter((n) => n.startsWith('k1.'))
  // What the copy and a compaction's fresh file hold together, sampled at every piece a player gets and in between.
  let most = 0
  const measure = () => { most = Math.max(most, file.onDisk) }
  const sampler = setInterval(measure, 5)
  try {
    const total = await file.size(new AbortController().signal)
    // Read in small pieces, as a player does, so that compactions happen in the middle of reads.
    const player = slowPlayer(1, measure)
    await file.serve(0, total - 1, player.out, new AbortController().signal)
    assert.ok(player.bytes().equals(provider.film), 'every byte as the provider sent it')
    assert.ok(logs.filter((m) => /compacted/.test(m)).length >= 5, logs.join('\n'))
    // The bytes a piece of the connection's answer adds while the limit is checked.
    assert.ok(most <= limit + 64 * 1024, `the copies held ${most} bytes, limit ${limit}`)

    // What that really takes on disk: no copy of an earlier compaction is left, and the one that is
    // left is sparse. Where the file system fills in holes the size of the given-up part, its blocks say nothing.
    await until('the copy to be one file again', () => copies().length === 1)
    const blocks = allocated(join(dir, copies()[0]))
    if (keepsHoles(24 * MB)) assert.ok(blocks <= limit + 64 * 1024, `the copy takes ${blocks} bytes on disk, limit ${limit}`)
    else t.diagnostic(`this file system fills in holes of 24 MB, so the copy's ${blocks} bytes of blocks were not checked`)

    // Seeking back into a part that was given up fetches it again.
    assert.equal(file.has(5 * MB), false)
    const back = await read(file, 5 * MB, 7 * MB - 1)
    assert.ok(back.equals(provider.film.subarray(5 * MB, 7 * MB)), 'the part fetched again, byte for byte')
    measure()
    assert.ok(most <= limit + 64 * 1024, `the copies held ${most} bytes, limit ${limit}`)
  } finally {
    clearInterval(sampler)
    await file.close()
    await provider.close()
  }
  assert.deepEqual(copies(), [], 'nothing left behind')
})
