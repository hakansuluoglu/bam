// POST /api/control's take mark: the stop a phone sends after "Telefona al" carries `take: true`, so
// the television can say where its channel went, while a plain "Durdur" reaches it unmarked.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { type Bam, startBam } from '../src/server.ts'

async function home(): Promise<{ bam: Bam; done: () => Promise<void> }> {
  const dir = mkdtempSync(join(tmpdir(), 'bam-take-'))
  const bam = await startBam({ port: 0, host: '127.0.0.1', dataDir: dir, webDir: join(dir, 'web'), hlsDir: join(dir, 'hls'), tokens: 'open' })
  return { bam, done: async () => { await bam.stop(); rmSync(dir, { recursive: true, force: true }) } }
}

const post = async (bam: Bam, path: string, body: unknown) => {
  const r = await fetch(`${bam.base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  return { status: r.status, body: await r.json() as any }
}

async function until(what: string, check: () => boolean, ms = 10_000): Promise<void> {
  const deadline = Date.now() + ms
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for: ${what}`)
    await sleep(20)
  }
}

/** The commands a screen's event stream brings, as the app reads them. */
async function commands(bam: Bam, device: string) {
  const seen: any[] = []
  let hello = false
  const abort = new AbortController()
  const res = await fetch(`${bam.base}/api/events?device=${device}`, { signal: abort.signal })
  assert.equal(res.status, 200)
  void (async () => {
    let buffer = ''
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      buffer += Buffer.from(chunk).toString('utf8')
      for (let i = buffer.indexOf('\n\n'); i >= 0; i = buffer.indexOf('\n\n')) {
        const block = buffer.slice(0, i)
        buffer = buffer.slice(i + 2)
        const event = /^event: (.*)$/m.exec(block)?.[1]
        const data = /^data: (.*)$/m.exec(block)?.[1]
        if (event === 'hello') hello = true
        if (event === 'command' && data) seen.push(JSON.parse(data))
      }
    }
  })().catch(() => {})
  await until(`the hello of ${device}`, () => hello)
  return { seen, close: () => abort.abort() }
}

test('a stop marked as a take reaches the screen with the mark; any other command never carries it', async () => {
  const t = await home()
  try {
    await post(t.bam, '/api/devices/register', { id: 'tv-salon1', kind: 'tv' })
    await post(t.bam, '/api/devices/register', { id: 'phone-elif1', kind: 'phone' })
    const tv = await commands(t.bam, 'tv-salon1')
    const sends: Array<Record<string, unknown>> = [
      { action: 'stop', take: true },
      { action: 'stop' },
      { action: 'stop', take: 'true' },
      { action: 'stop', take: 1 },
      { action: 'pause', take: true },
    ]
    for (const body of sends) {
      const sent = await post(t.bam, '/api/control', Object.assign({ device: 'tv-salon1', from: 'phone-elif1' }, body))
      assert.equal(sent.status, 200, JSON.stringify(body))
      assert.equal(sent.body.delivered, true, JSON.stringify(body))
    }
    await until('five commands', () => tv.seen.length === 5)
    assert.deepEqual(tv.seen.map((c) => [c.type, 'take' in c ? c.take : 'none']), [
      ['stop', true],
      ['stop', 'none'],
      ['stop', 'none'],
      ['stop', 'none'],
      ['pause', 'none'],
    ])
    assert.equal(tv.seen[0].from, 'phone-elif1')
    tv.close()
  } finally {
    await t.done()
  }
})
