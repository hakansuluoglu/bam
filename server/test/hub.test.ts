// The control plane on its own: which screens exist, what each one is doing, and the commands
// waiting for them. Screens are stand-ins for event streams; nothing here opens a port.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import type { ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { type Command, type Device, Hub, type PlayItem } from '../src/control/hub.ts'
import { startBam } from '../src/server.ts'
import { State } from '../src/state.ts'

/** Stands in for a screen's event stream: records what is written and can be closed. */
function stream() {
  const written: string[] = []
  const closers: Array<() => void> = []
  const res = {
    destroyed: false, writableEnded: false, writableLength: 0,
    writeHead: () => res, write: (chunk: string) => { written.push(chunk); return true },
    on: (event: string, fn: () => void) => { if (event === 'close') closers.push(fn); return res },
    end: () => { res.writableEnded = true },
  }
  const sent = (event: string) => written.filter((w) => w.startsWith(`event: ${event}\n`)).map((w) => JSON.parse(w.slice(w.indexOf('data: ') + 6)))
  return {
    res: res as unknown as ServerResponse,
    sent,
    hello: () => sent('hello')[0] as { pending: Command | null; device: Device },
    devices: () => sent('devices') as Device[][],
    close: () => { res.destroyed = true; for (const fn of closers) fn() },
  }
}

/** Waits for something to become true instead of sleeping a fixed time: a loaded machine is slow, not wrong. */
async function until(what: string, check: () => boolean, ms = 10_000): Promise<void> {
  const deadline = Date.now() + ms
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for: ${what}`)
    await sleep(20)
  }
}

function home(options?: ConstructorParameters<typeof Hub>[1]) {
  const dir = mkdtempSync(join(tmpdir(), 'bam-hub-'))
  const state = new State(join(dir, 'state.json'))
  const hub = new Hub(state, options)
  return { hub, state, done: () => { hub.close(); rmSync(dir, { recursive: true, force: true }) } }
}

const trt: PlayItem = { kind: 'live', id: 'trt-1', name: 'TRT 1', src: '/live/c/trt-1.ts' }
const atv: PlayItem = { kind: 'live', id: 'atv', name: 'ATV', src: '/live/c/atv.ts' }

// --- what a screen is doing ---------------------------------------------------------------------

test('a screen that stops repeating what it plays counts as doing nothing after a while, and every screen is told', async () => {
  const { hub, done } = home({ stateMaxAgeMs: 400 })
  try {
    hub.register({ id: 'tv-quiet1', kind: 'tv' })
    hub.register({ id: 'phone-one1', kind: 'phone' })
    const tv = stream()
    hub.connect('tv-quiet1', tv.res)
    const phone = stream()
    hub.connect('phone-one1', phone.res)
    const tvOnPhone = () => phone.devices().at(-1)?.find((d) => d.id === 'tv-quiet1')
    hub.report('tv-quiet1', { status: 'playing', item: trt })
    assert.equal(tvOnPhone()?.state?.status, 'playing')
    // A screen that keeps reporting (every few seconds, as screens do) stays on air.
    for (let i = 0; i < 4; i++) {
      await sleep(150)
      hub.report('tv-quiet1', { status: 'playing', item: trt })
    }
    assert.equal(hub.device('tv-quiet1')?.state?.status, 'playing')
    // Then nothing more: its report of stopping was lost, or it went quiet with its connection open.
    await until('the phone to be told the television plays nothing', () => tvOnPhone() !== undefined && tvOnPhone()!.state === null)
    assert.equal(hub.device('tv-quiet1')?.state, null)
    assert.equal(hub.device('tv-quiet1')?.online, true)
    // The same for a film left paused, loading or waiting for data.
    for (const status of ['paused', 'loading', 'buffering'] as const) {
      hub.report('tv-quiet1', { status, item: trt })
      await until(`a ${status} report to run out`, () => tvOnPhone()?.state === null)
    }
    // What a screen said when it stopped or failed is not a claim to be on air: it stays.
    hub.report('tv-quiet1', { status: 'error', item: trt, error: 'Bu kanal şu an açılmıyor' })
    await sleep(800)
    assert.equal(hub.device('tv-quiet1')?.state?.status, 'error')
    tv.close()
    phone.close()
  } finally {
    done()
  }
})

// --- commands handed over in a hello ------------------------------------------------------------

test('a play handed over in a hello comes again in that screen\'s next hellos until it confirms, and to no other screen', () => {
  const { hub, done } = home()
  try {
    hub.register({ id: 'tv-real1', kind: 'tv' })
    hub.register({ id: 'tv-laptop1', kind: 'tv' })
    // The television is off: the command waits.
    const sent = hub.send(hub.target('tv')!, { type: 'play', from: 'voice', item: trt })
    assert.equal(sent.delivered, false)
    const first = stream()
    hub.connect('tv-real1', first.res)
    assert.equal(first.hello().pending?.id, sent.command.id)
    // The app threw that stream away before it read the hello (webOS brought it to the front twice).
    first.close()
    const second = stream()
    hub.connect('tv-real1', second.res)
    assert.equal(second.hello().pending?.id, sent.command.id)
    // Another television never gets it.
    const laptop = stream()
    hub.connect('tv-laptop1', laptop.res)
    assert.equal(laptop.hello().pending, null)
    // Confirmed: it is not handed over again.
    hub.confirm('tv-real1', sent.command.id)
    second.close()
    const third = stream()
    hub.connect('tv-real1', third.res)
    assert.equal(third.hello().pending, null)
    third.close()
    laptop.close()

    // A report of the very channel it asked for confirms it as well.
    const next = hub.send(hub.target('tv')!, { type: 'play', from: 'voice', item: atv })
    const a = stream()
    hub.connect('tv-real1', a.res)
    assert.equal(a.hello().pending?.id, next.command.id)
    hub.report('tv-real1', { status: 'loading', item: atv })
    a.close()
    const b = stream()
    hub.connect('tv-real1', b.res)
    assert.equal(b.hello().pending, null)
    b.close()
  } finally {
    done()
  }
})

test('a play handed over in a hello is not handed over again once it is stopped, replaced or three minutes old', () => {
  const { hub, done } = home()
  try {
    hub.register({ id: 'tv-real1', kind: 'tv' })
    const hello = () => {
      const s = stream()
      hub.connect('tv-real1', s.res)
      s.close()
      return s.hello().pending
    }
    // Stopped.
    const one = hub.send(hub.target('tv')!, { type: 'play', from: 'voice', item: trt })
    assert.equal(hello()?.id, one.command.id)
    hub.send(hub.target('tv')!, { type: 'stop', from: 'voice' })
    assert.equal(hello(), null)
    // Replaced by a newer play that the screen got and confirmed while connected.
    const two = hub.send(hub.target('tv')!, { type: 'play', from: 'voice', item: trt })
    assert.equal(hello()?.id, two.command.id)
    const live = stream()
    hub.connect('tv-real1', live.res)
    const three = hub.send(hub.target('tv')!, { type: 'play', from: 'phone-1', item: atv })
    assert.equal(three.delivered, true)
    hub.confirm('tv-real1', three.command.id)
    live.close()
    assert.equal(hello(), null)
    // Too old.
    const four = hub.send(hub.target('tv')!, { type: 'play', from: 'voice', item: trt })
    assert.equal(hello()?.id, four.command.id)
    four.command.at -= 3 * 60_000 + 1000
    assert.equal(hello(), null)
  } finally {
    done()
  }
})

// --- names and records --------------------------------------------------------------------------

test('renaming a screen tells every screen; registering again under the same name does not', () => {
  const { hub, done } = home()
  try {
    hub.register({ id: 'phone-ayse1', kind: 'phone' })
    hub.register({ id: 'phone-other1', kind: 'phone' })
    const other = stream()
    hub.connect('phone-other1', other.res)
    const before = other.devices().length
    hub.register({ id: 'phone-ayse1', kind: 'phone', name: 'Ayşe' })
    assert.equal(other.devices().length, before + 1)
    assert.equal(other.devices().at(-1)!.find((d) => d.id === 'phone-ayse1')?.name, 'Ayşe')
    // Every connect registers again, with the same name or none: nobody needs to hear of that.
    hub.register({ id: 'phone-ayse1', kind: 'phone', name: 'Ayşe' })
    hub.register({ id: 'phone-ayse1', kind: 'phone' })
    assert.equal(other.devices().length, before + 1)
    other.close()
  } finally {
    done()
  }
})

test('screens unseen for two weeks are forgotten, but never a connected one or one the server keeps', () => {
  const { hub, state, done } = home()
  try {
    const day = 86400_000
    const now = Date.now()
    state.data.devices['phone-gone1'] = { name: 'Telefon', kind: 'phone', seenAt: now - 15 * day }
    state.data.devices['tv-second1'] = { name: 'Televizyon', kind: 'tv', seenAt: now - 20 * day }
    state.data.devices['tv-holiday1'] = { name: 'Televizyon', kind: 'tv', seenAt: now - 30 * day }
    state.data.devices['phone-recent1'] = { name: 'Telefon', kind: 'phone', seenAt: now - 13 * day }
    state.data.devices['desk-open1'] = { name: 'Bilgisayar', kind: 'desktop', seenAt: now - 15 * day }
    // Connected for weeks on end: it was seen when it connected, and it is still there.
    const open = stream()
    hub.connect('desk-open1', open.res)
    state.data.devices['desk-open1'].seenAt = now - 15 * day
    hub.keep = () => ['tv-holiday1']
    hub.register({ id: 'phone-new1', kind: 'phone' })
    assert.deepEqual(Object.keys(state.data.devices).sort(), ['desk-open1', 'phone-new1', 'phone-recent1', 'tv-holiday1'])
    // A screen that was connected for weeks counts as seen when it leaves, so it is not forgotten at once.
    open.close()
    hub.register({ id: 'phone-new1', kind: 'phone' })
    assert.ok(Object.keys(state.data.devices).includes('desk-open1'))
  } finally {
    done()
  }
})

test('a screen the household named is not forgotten however long it is away; one with a usual name is', () => {
  const { hub, state, done } = home()
  try {
    const day = 86400_000
    hub.register({ id: 'phone-kitchen1', kind: 'phone' })
    hub.register({ id: 'phone-kitchen1', kind: 'phone', name: 'Mutfak' })
    state.data.devices['phone-kitchen1'].seenAt = Date.now() - 15 * day
    state.data.devices['phone-plain1'] = { name: 'Telefon', kind: 'phone', seenAt: Date.now() - 15 * day }
    // A /tv page on a laptop that was a "tv" once and registers as a computer now keeps the name it had.
    state.data.devices['desk-wastv1'] = { name: 'Televizyon', kind: 'desktop', seenAt: Date.now() - 15 * day }
    hub.register({ id: 'phone-other1', kind: 'phone' })
    assert.deepEqual(Object.keys(state.data.devices).sort(), ['phone-kitchen1', 'phone-other1'])
    // Back home, it is still "Mutfak", and a command by that name still finds it.
    assert.equal(hub.register({ id: 'phone-kitchen1', kind: 'phone' }).name, 'Mutfak')
    assert.equal(hub.target('Mutfak')?.device?.id, 'phone-kitchen1')
  } finally {
    done()
  }
})

test('the television the app is installed on is never forgotten, however long it stays off', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bam-keep-'))
  const bam = await startBam({ port: 0, host: '127.0.0.1', dataDir: dir, webDir: join(dir, 'web'), tokens: 'open' })
  const other = new AbortController()
  try {
    const day = 86400_000
    bam.state.data.devices['tv-holiday1'] = { name: 'Televizyon', kind: 'tv', seenAt: Date.now() - 30 * day }
    bam.state.data.devices['tv-older1'] = { name: 'Televizyon', kind: 'tv', seenAt: Date.now() - 40 * day }
    const register = async (body: object = { kind: 'phone' }) => {
      const res = await fetch(`${bam.base}/api/devices/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
      return ((await res.json()) as { devices: Device[] }).devices.map((d) => d.id)
    }
    // The app is installed on a television.
    const view = bam.tv.view.bind(bam.tv)
    bam.tv.view = () => ({ ...view(), installed: { host: '192.168.1.26', installedAt: 1, addresses: [], shellVersion: '0', renewal: null } })
    // Another "tv" record is connected right now (a second set, or the same set under another address).
    await register({ id: 'tv-other1', kind: 'tv' })
    const events = await fetch(`${bam.base}/api/events?device=tv-other1`, { signal: other.signal })
    assert.equal(events.status, 200)
    await until('the other record to be connected', () => bam.hub.device('tv-other1')?.online === true)
    // The one seen last of the televisions that are off stays; an older second record does not.
    const kept = await register()
    assert.ok(kept.includes('tv-holiday1'), `${kept}`)
    assert.ok(kept.includes('tv-other1'))
    assert.ok(!kept.includes('tv-older1'))
    // Without an installed app nothing is kept back.
    bam.tv.view = view
    assert.ok(!(await register()).includes('tv-holiday1'))
  } finally {
    other.abort()
    await bam.stop()
    rmSync(dir, { recursive: true, force: true })
  }
})
