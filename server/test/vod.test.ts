import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Writable } from 'node:stream'
import { setTimeout as sleep } from 'node:timers/promises'
import { VodFile, parseRange } from '../src/relay/vod.ts'
import { startFakeProvider } from './helpers/fake-provider.ts'

const dir = mkdtempSync(join(tmpdir(), 'bam-vod-test-'))
test.after(() => rmSync(dir, { recursive: true, force: true }))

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
    await sleep(50)
    assert.equal(provider.stats.active, 0)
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
