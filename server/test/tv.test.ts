import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import type { ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { type Command, Hub } from '../src/control/hub.ts'
import { type Bam, startBam } from '../src/server.ts'
import { State } from '../src/state.ts'
import { type TvJob, WebosInstaller } from '../src/tv/webos.ts'
import { type FakeCatalog, startFakeProvider } from './helpers/fake-provider.ts'

const shellDir = new URL('../../tv/webos/shell', import.meta.url).pathname

/** Stands in for LG's tools: records what was run and answers like them. */
function fakeTools(over: Record<string, { code: number; output: string }> = {}) {
  const calls: Array<{ command: string; args: string[] }> = []
  let packed = ''
  const run = async (command: string, args: string[]) => {
    calls.push({ command, args })
    const key = `${command} ${args.join(' ')}`
    for (const [match, answer] of Object.entries(over)) if (key.includes(match)) return answer
    if (command === 'ares-package') {
      const out = args[args.indexOf('-o') + 1]
      mkdirSync(out, { recursive: true })
      writeFileSync(join(out, 'tv.bam.app_0.1.0_all.ipk'), 'ipk')
      packed = readFileSync(join(args[1], 'server.js'), 'utf8')
    }
    if (args.includes('--run')) return { code: 0, output: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef\n' }
    return { code: 0, output: 'Success' }
  }
  return { calls, run, packed: () => packed }
}

const lg = (answers: Record<string, object>): typeof fetch => (async (url: any) => {
  const name = /secure\/(\w+)\.dev/.exec(String(url))![1]
  return new Response(JSON.stringify(answers[name]))
}) as typeof fetch

async function finished(job: TvJob): Promise<TvJob> {
  for (let i = 0; i < 100 && job.state === 'running'; i++) await sleep(20)
  return job
}

test('installing on the television: key, package with the server address, install, session, launch', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'bam-tv-test-'))
  const tools = fakeTools()
  const tv = new WebosInstaller({
    dataDir, shellDir, run: tools.run, probe: async () => true,
    fetch: lg({ ResetDevModeSession: { result: 'success', errorCode: '200', errorMsg: 'GNL' }, CheckDevModeSession: { result: 'success', errorMsg: '999:58:40' } }),
  })
  const job = await finished(tv.install('192.168.1.26', 'AB12CD', ['http://192.168.1.31:8780']))
  assert.equal(job.state, 'done', JSON.stringify(job.steps))
  assert.deepEqual(job.steps.map((s) => s.state), ['done', 'done', 'done', 'done', 'done', 'done'])
  assert.deepEqual(tools.calls.map((c) => c.command), [
    'ares-setup-device', 'ares-setup-device', 'ares-novacom', 'ares-package', 'ares-install', 'ares-novacom', 'ares-launch',
  ])
  assert.ok(tools.calls[2].args.includes('AB12CD'))
  assert.equal(tools.packed().trim(), 'window.BAM_SERVERS = ["http://192.168.1.31:8780"];')
  // What the setup screen sees: the renewal state, never the token.
  const view = tv.view()
  assert.equal(view.installed?.host, '192.168.1.26')
  assert.equal(view.installed?.renewal?.hoursLeft, 999)
  assert.ok(!JSON.stringify(view).includes('0123456789abcdef'))
  // A restart finds the television again.
  assert.equal(new WebosInstaller({ dataDir, shellDir }).record?.sessionToken?.length, 64)
  rmSync(dataDir, { recursive: true, force: true })
})

test('a television that is off or has Developer Mode off is reported in plain words', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'bam-tv-test-'))
  const tools = fakeTools()
  const tv = new WebosInstaller({ dataDir, shellDir, run: tools.run, probe: async () => false })
  const job = await finished(tv.install('192.168.1.26', 'AB12CD', ['http://192.168.1.31:8780']))
  assert.equal(job.state, 'failed')
  assert.match(job.error ?? '', /Developer Mode/)
  assert.equal(job.steps[0].state, 'failed')
  assert.equal(tools.calls.length, 0)
  assert.equal(tv.record, null)
  rmSync(dataDir, { recursive: true, force: true })
})

test('a wrong passphrase stops before anything is installed', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'bam-tv-test-'))
  const tools = fakeTools({ '--getkey': { code: 1, output: 'ares-novacom ERR! Error: bad decrypt (passphrase AB12CD)' } })
  const logged: string[] = []
  const tv = new WebosInstaller({ dataDir, shellDir, run: tools.run, probe: async () => true, log: (m) => logged.push(m) })
  const job = await finished(tv.install('192.168.1.26', 'AB12CD', ['http://192.168.1.31:8780']))
  assert.equal(job.state, 'failed')
  assert.match(job.error ?? '', /Şifre kabul edilmedi/)
  assert.ok(!tools.calls.some((c) => c.command === 'ares-install'))
  assert.ok(!logged.join('\n').includes('AB12CD'), 'the passphrase must not reach the log')
  rmSync(dataDir, { recursive: true, force: true })
})

test('the app still counts as installed when the session token cannot be read', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'bam-tv-test-'))
  const tools = fakeTools({ '--run': { code: 1, output: 'permission denied' } })
  const tv = new WebosInstaller({ dataDir, shellDir, run: tools.run, probe: async () => true })
  const job = await finished(tv.install('192.168.1.26', 'AB12CD', ['http://192.168.1.31:8780']))
  assert.equal(job.state, 'done')
  assert.equal(job.steps.find((s) => s.id === 'session')?.state, 'skipped')
  assert.equal(tv.view().installed?.renewal, null)
  rmSync(dataDir, { recursive: true, force: true })
})

test('finding televisions looks at the three ports LG sets answer on', async () => {
  const tv = new WebosInstaller({
    dataDir: tmpdir(), shellDir,
    probe: async (host, port) => (host === '192.168.1.26' && port !== 3000) || (host === '192.168.1.40' && port === 3000),
  })
  assert.deepEqual(await tv.scan('192.168.1.31'), [{ host: '192.168.1.26', developerMode: true }, { host: '192.168.1.40', developerMode: false }])
})

test('starting the app from the server: only when the television is installed and on', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'bam-tv-test-'))
  const tools = fakeTools()
  let on = true
  const tv = new WebosInstaller({ dataDir, shellDir, run: tools.run, probe: async () => on })
  assert.equal(await tv.launch(), false) // nothing installed yet
  await finished(tv.install('192.168.1.26', 'AB12CD', ['http://192.168.1.31:8780']))
  tools.calls.length = 0
  assert.equal(await tv.launch(), true)
  assert.deepEqual(tools.calls.map((c) => `${c.command} ${c.args.join(' ')}`), ['ares-launch --device bamtv tv.bam.app'])
  on = false
  tools.calls.length = 0
  assert.equal(await tv.launch(), false)
  assert.equal(tools.calls.length, 0)
  rmSync(dataDir, { recursive: true, force: true })
})

// --- commands for the television ------------------------------------------------------

const channels: FakeCatalog = {
  groups: [{ id: '1', kind: 'live', name: 'ULUSAL' }, { id: '2', kind: 'live', name: 'SİNEMA' }, { id: '3', kind: 'live', name: 'HABER' },
    { id: '4', kind: 'live', name: 'YEREL KANALLAR' }, { id: '5', kind: 'live', name: 'BG:BULGARİA' }, { id: '6', kind: 'live', name: 'ES: SPAIN' }],
  live: [
    { id: 11, name: 'TRT 1 HD', groupId: '1', logo: '', epgId: null },
    { id: 21, name: 'ATV HD', groupId: '1', logo: '', epgId: null },
    { id: 31, name: 'SİNEMA TV 2', groupId: '2', logo: '', epgId: null },
    { id: 32, name: 'YERLİ TV 2', groupId: '2', logo: '', epgId: null },
    { id: 41, name: 'ULKE TV', groupId: '3', logo: '', epgId: null },
    { id: 42, name: 'YEREL | iLKE TV ʜᴅ', groupId: '4', logo: '', epgId: null },
    { id: 51, name: 'YEREL | AGRO TV', groupId: '4', logo: '', epgId: null },
    { id: 52, name: 'BG: AGRO TV', groupId: '5', logo: '', epgId: null },
    // "ES TV" fits this one (the country's letters, then "TV") exactly as well as the channel of that name.
    { id: 61, name: 'ES: BABY TV', groupId: '6', logo: '', epgId: null },
    { id: 62, name: 'YEREL | ES TV', groupId: '4', logo: '', epgId: null },
  ],
  movies: [],
  series: [],
}

/** A running server on the fake provider. Nothing here ever reaches for a real television. */
async function home(): Promise<{ bam: Bam; launches: () => number; done: () => Promise<void> }> {
  const provider = await startFakeProvider({ catalog: channels })
  const dir = mkdtempSync(join(tmpdir(), 'bam-tv-cmd-'))
  const bam = await startBam({ port: 0, host: '127.0.0.1', dataDir: dir, webDir: join(dir, 'web'), hlsDir: join(dir, 'hls'), tokens: 'open' })
  let launches = 0
  bam.tv.launch = async () => { launches++; return false }
  const res = await fetch(`${bam.base}/api/source`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ url: `${provider.base}/get.php?username=demo&password=demo&type=m3u_plus` }),
  })
  assert.equal(res.status, 200, await res.clone().text())
  return { bam, launches: () => launches, done: async () => { await bam.stop(); await provider.close(); rmSync(dir, { recursive: true, force: true }) } }
}

const post = async (bam: Bam, path: string, body: unknown) => {
  const r = await fetch(`${bam.base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  return { status: r.status, body: await r.json() as any }
}

/** Waits for something to become true instead of sleeping a fixed time: a loaded machine is slow, not wrong. */
async function until(what: string, check: () => boolean | Promise<boolean>, ms = 30_000): Promise<void> {
  const deadline = Date.now() + ms
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for: ${what}`)
    await sleep(50)
  }
}

/** A screen's event stream, as the app opens it. */
async function events(bam: Bam, device: string) {
  const seen: Array<{ event: string; data: any }> = []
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
        if (event && data) seen.push({ event, data: JSON.parse(data) })
      }
    }
  })().catch(() => {})
  await until(`the hello of ${device}`, () => seen.some((e) => e.event === 'hello'))
  return { seen, hello: () => seen.find((e) => e.event === 'hello')!.data, close: () => abort.abort() }
}

test('a command for "the TV" is started by whichever television opens first, and by that one only', async () => {
  const t = await home()
  try {
    // The real television, then the /tv page opened on a laptop: the laptop is the record seen last.
    await post(t.bam, '/api/devices/register', { id: 'tv-real1', kind: 'tv' })
    await post(t.bam, '/api/devices/register', { id: 'tv-laptop1', kind: 'tv' })
    const play = await post(t.bam, '/api/play', { channelId: 'trt-1', warm: false })
    assert.equal(play.status, 200)
    assert.equal(play.body.delivered, false)
    assert.equal(t.launches(), 1)
    const real = await events(t.bam, 'tv-real1')
    assert.equal(real.hello().pending?.item?.id, 'trt-1')
    const laptop = await events(t.bam, 'tv-laptop1')
    assert.equal(laptop.hello().pending, null)
    real.close()
    laptop.close()
  } finally {
    await t.done()
  }
})

test('a play for "the TV" leaves alone what waits for another television asked for by name', async () => {
  const t = await home()
  try {
    await post(t.bam, '/api/devices/register', { id: 'tv-yatak1', kind: 'tv', name: 'Yatak' })
    await post(t.bam, '/api/devices/register', { id: 'tv-salon1', kind: 'tv', name: 'Salon' })
    const salon = await events(t.bam, 'tv-salon1')
    // The bedroom television is off: its channel waits for it.
    assert.equal((await post(t.bam, '/api/play', { channelId: 'trt-1', device: 'Yatak', warm: false, launch: false })).body.delivered, false)
    // Someone else: "ATV on the TV". The living room is on, gets it and confirms it.
    const play = post(t.bam, '/api/play', { channelId: 'atv', warm: false })
    await until('the living room to get the command', () => salon.seen.some((e) => e.event === 'command'))
    const command = salon.seen.find((e) => e.event === 'command')!.data
    assert.equal(command.item.id, 'atv')
    await post(t.bam, '/api/devices/tv-salon1/ack', { command: command.id })
    assert.equal((await play).body.delivered, true)
    // The bedroom television is switched on: it still gets what was asked of it.
    const yatak = await events(t.bam, 'tv-yatak1')
    assert.equal(yatak.hello().pending?.item?.id, 'trt-1')
    salon.close()
    yatak.close()
  } finally {
    await t.done()
  }
})

test('"stop" drops a play that is still waiting for the television', async () => {
  const t = await home()
  try {
    await post(t.bam, '/api/devices/register', { id: 'tv-real1', kind: 'tv' })
    assert.equal((await post(t.bam, '/api/play', { channelId: 'trt-1', warm: false })).body.delivered, false)
    assert.equal((await post(t.bam, '/api/control', { action: 'stop' })).body.delivered, false)
    const first = await events(t.bam, 'tv-real1')
    assert.equal(first.hello().pending, null)
    // Sent to the television by its id while its connection looks open but nothing answers (switched
    // off at the wall), then "stop" to "the TV": the next hello must not bring the channel back.
    const play = await post(t.bam, '/api/play', { channelId: 'atv', device: 'tv-real1', warm: false })
    assert.equal(play.body.delivered, false)
    assert.equal((await post(t.bam, '/api/control', { action: 'stop', device: 'TV' })).body.delivered, true)
    first.close()
    const online = async () => ((await (await fetch(`${t.bam.base}/api/devices`)).json()) as any).devices.find((d: any) => d.id === 'tv-real1').online
    await until('the television to look closed', async () => !(await online()))
    const again = await events(t.bam, 'tv-real1')
    assert.equal(again.hello().pending, null)
    again.close()
  } finally {
    await t.done()
  }
})

test('a screen named in any case is found; one that does not exist is refused before anything starts', async () => {
  const t = await home()
  const abort = new AbortController()
  try {
    await post(t.bam, '/api/devices/register', { id: 'tv-real1', kind: 'tv', name: 'Salon' })
    // The phone is watching ATV.
    const phone = await fetch(`${t.bam.base}/live/c/atv.ts?s=phone-1`, { signal: abort.signal })
    assert.equal(phone.status, 200)
    let bytes = 0
    void (async () => { for await (const chunk of phone.body as unknown as AsyncIterable<Uint8Array>) bytes += chunk.length })().catch(() => {})
    await until('the phone to be watching', () => bytes > 0)

    const unknown = await post(t.bam, '/api/play', { query: 'trt 1', device: 'Mutfak TV' })
    assert.equal(unknown.status, 404)
    assert.equal(unknown.body.code, 'unknown-device')
    assert.match(unknown.body.say, /Mutfak TV/)
    assert.equal((await post(t.bam, '/api/control', { action: 'pause', device: 'Mutfak TV' })).status, 404)
    await sleep(500) // only gives a wrongly started stream a chance to show
    assert.deepEqual(t.bam.relay.status().holding, ['live:21'])
    assert.equal(t.bam.relay.taken('phone-1').taken, false)
    assert.equal(t.launches(), 0)

    // "TV" is the kind, whatever the case; "salon" is the television's name.
    for (const device of ['TV', ' tv ', 'salon']) {
      const sent = await post(t.bam, '/api/play', { channelId: 'trt-1', device, warm: false, launch: false })
      assert.equal(sent.status, 200, device)
      assert.equal(sent.body.device?.id, 'tv-real1', device)
    }
    const tv = await events(t.bam, 'tv-real1')
    assert.equal(tv.hello().pending?.item?.id, 'trt-1')
    tv.close()
  } finally {
    abort.abort()
    await t.done()
  }
})

test('"seek" to the start arrives as 0, and a missing value as none', async () => {
  const t = await home()
  try {
    await post(t.bam, '/api/devices/register', { id: 'tv-real1', kind: 'tv' })
    const tv = await events(t.bam, 'tv-real1')
    const seeks = () => tv.seen.filter((e) => e.event === 'command' && e.data.type === 'seek').map((e) => e.data)
    for (const value of [0, null, '30', '']) assert.equal((await post(t.bam, '/api/control', { action: 'seek', value })).body.delivered, true)
    await until('four seek commands', () => seeks().length === 4)
    assert.deepEqual(seeks().map((c) => ('value' in c ? c.value : 'none')), [0, 'none', 30, 'none'])
    tv.close()
  } finally {
    await t.done()
  }
})

test('text that fits two channels exactly as well starts nothing and asks which one', async () => {
  const t = await home()
  try {
    await post(t.bam, '/api/devices/register', { id: 'tv-real1', kind: 'tv' })
    const asked = await post(t.bam, '/api/play', { query: 'tv iki' })
    assert.equal(asked.status, 409)
    assert.equal(asked.body.code, 'ambiguous')
    assert.deepEqual(asked.body.choices, [{ channelId: 'sinema-tv-2', name: 'Sinema TV 2' }, { channelId: 'yerli-tv-2', name: 'Yerli TV 2' }])
    assert.equal(asked.body.say, 'Hangisini açayım: Sinema TV 2 ya da Yerli TV 2?')
    assert.equal(t.launches(), 0)
    await sleep(500) // only gives a wrongly started stream a chance to show
    assert.deepEqual(t.bam.relay.status().holding, [])
    const tv = await events(t.bam, 'tv-real1')
    assert.equal(tv.hello().pending, null)
    tv.close()
    // A small lead is still a lead (as before): "İlke TV" plays Ülke TV and says it was a close call.
    const close = await post(t.bam, '/api/play', { query: 'İlke TV', warm: false, launch: false })
    assert.equal(close.status, 200)
    assert.equal(close.body.ambiguous, true)
    // Two channels of the very same name are no choice anybody can make by naming one: the first plays.
    const same = await post(t.bam, '/api/play', { query: 'agro tv', warm: false, launch: false })
    assert.equal(same.status, 200)
    assert.equal(same.body.playing.id, 'yerel-agro-tv')
  } finally {
    await t.done()
  }
})

test('a channel asked for by its very name plays, even when another fits the text exactly as well', async () => {
  const t = await home()
  try {
    // The Spanish channel comes first in the list, so it is the one the text matched best; asking which
    // one, and then again after "ES TV" is said in full, would never end.
    for (const query of ['ES TV', 'es tv.', 'ES TV aç']) {
      const r = await post(t.bam, '/api/play', { query, warm: false, launch: false })
      assert.equal(r.status, 200, JSON.stringify(r.body))
      assert.equal(r.body.playing.id, 'yerel-es-tv')
      assert.equal(r.body.ambiguous, true)
      assert.deepEqual(r.body.alternatives, ['Baby TV'])
    }
    // A text that is neither one's name still asks.
    const asked = await post(t.bam, '/api/play', { query: 'tv 2', launch: false })
    assert.equal(asked.status, 409)
  } finally {
    await t.done()
  }
})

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
    hello: () => sent('hello')[0] as { pending: Command | null },
    close: () => { res.destroyed = true; for (const fn of closers) fn() },
  }
}

test('a play handed over again in the hello of a reconnect is confirmed by the screen that got it', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bam-hub-'))
  const hub = new Hub(new State(join(dir, 'state.json')))
  try {
    hub.register({ id: 'tv-real1', kind: 'tv' })
    hub.register({ id: 'tv-real2', kind: 'tv' })
    const first = stream()
    hub.connect('tv-real1', first.res)
    const trt = { kind: 'live' as const, id: 'trt-1', name: 'TRT 1', src: '/live/c/trt-1.ts' }
    const sent = hub.send(hub.target('tv')!, { type: 'play', from: 'voice', item: trt })
    assert.equal(sent.delivered, true)
    let answered: boolean | null = null
    const answer = hub.confirmed(sent.command.id, 60_000).then((ok) => (answered = ok))
    // The app returns to the foreground and opens a new stream before it read the old one.
    first.close()
    const second = stream()
    hub.connect('tv-real1', second.res)
    assert.equal(second.hello().pending?.id, sent.command.id)
    // A report that was on its way before the command arrived (what played until then, or nothing) proves nothing.
    hub.report('tv-real1', { status: 'idle', item: null })
    hub.report('tv-real1', { status: 'playing', item: { ...trt, id: 'atv', name: 'ATV' } })
    await new Promise((r) => setTimeout(r, 20))
    assert.equal(answered, null)
    // The screen reporting the very channel that was asked for does.
    hub.report('tv-real1', { status: 'loading', item: trt })
    assert.equal(await answer, true)

    // A command for "the TV" taken by another television: that one's answer counts.
    const other = hub.send(hub.target('tv')!, { type: 'play', from: 'voice' })
    const otherAnswer = hub.confirmed(other.command.id, 60_000)
    second.close()
    const tv2 = stream()
    hub.connect('tv-real2', tv2.res)
    assert.equal(tv2.hello().pending?.id, other.command.id)
    hub.confirm('tv-real2', other.command.id)
    assert.equal(await otherAnswer, true)
    // And nobody gets it a second time.
    const back = stream()
    hub.connect('tv-real1', back.res)
    assert.equal(back.hello().pending, null)
  } finally {
    hub.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
