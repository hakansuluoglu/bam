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
import { type TvJob, type TvRecord, WebosInstaller } from '../src/tv/webos.ts'
import { type FakeCatalog, startFakeProvider } from './helpers/fake-provider.ts'

const shellDir = new URL('../../tv/webos/shell', import.meta.url).pathname

// Nothing here may reach a real host: an install that read a session token renews it at LG's address,
// so every request that leaves this machine is refused before it starts.
const localFetch = globalThis.fetch
globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
  const host = new URL(input instanceof Request ? input.url : String(input)).hostname
  if (host !== '127.0.0.1' && host !== 'localhost') throw new Error(`tests never leave this machine (${host})`)
  return localFetch(input, init)
}) as typeof fetch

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
    if (args.includes('--list')) return { code: 0, output: 'com.example.weather\ntv.bam.app\n' }
    return { code: 0, output: 'Success' }
  }
  const said = () => calls.map((c) => `${c.command} ${c.args.join(' ')}`)
  return { calls, run, said, packed: () => packed }
}

/** A television installed earlier, as a restarted server finds it on disk. */
function installedBefore(dataDir: string, record: Partial<TvRecord> = {}): void {
  mkdirSync(join(dataDir, 'webos'), { recursive: true })
  writeFileSync(join(dataDir, 'webos', 'tv.json'), JSON.stringify({
    host: '192.168.1.20', installedAt: 1, addresses: ['http://192.168.1.10:8780'], shellVersion: '0.1.0',
    sessionToken: null, renewedAt: null, hoursLeft: null, renewError: null, ...record,
  }))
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
  const job = await finished(tv.install('192.168.1.20', 'AB12CD', ['http://192.168.1.10:8780']))
  assert.equal(job.state, 'done', JSON.stringify(job.steps))
  assert.deepEqual(job.steps.map((s) => s.state), ['done', 'done', 'done', 'done', 'done', 'done'])
  assert.deepEqual(tools.calls.map((c) => c.command), [
    'ares-setup-device', 'ares-setup-device', 'ares-novacom', 'ares-package', 'ares-install', 'ares-novacom', 'ares-launch',
  ])
  assert.ok(tools.calls[2].args.includes('AB12CD'))
  // The shell names the version it was packed as (the television's settings compare it with the server's).
  assert.equal(tools.packed().trim(), `window.BAM_SERVERS = ["http://192.168.1.10:8780"];\nwindow.BAM_SHELL = "${tv.shellVersion}";`)
  // What the setup screen sees: the renewal state, never the token.
  const view = tv.view()
  assert.equal(view.installed?.host, '192.168.1.20')
  assert.equal(view.installed?.renewal?.hoursLeft, 999)
  assert.equal(view.app, 'ok')
  assert.ok(!JSON.stringify(view).includes('0123456789abcdef'))
  // A restart finds the television again.
  assert.equal(new WebosInstaller({ dataDir, shellDir }).record?.sessionToken?.length, 64)
  rmSync(dataDir, { recursive: true, force: true })
})

test('a television that is off or has Developer Mode off is reported in plain words', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'bam-tv-test-'))
  const tools = fakeTools()
  const tv = new WebosInstaller({ dataDir, shellDir, run: tools.run, probe: async () => false })
  const job = await finished(tv.install('192.168.1.20', 'AB12CD', ['http://192.168.1.10:8780']))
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
  const job = await finished(tv.install('192.168.1.20', 'AB12CD', ['http://192.168.1.10:8780']))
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
  const job = await finished(tv.install('192.168.1.20', 'AB12CD', ['http://192.168.1.10:8780']))
  assert.equal(job.state, 'done')
  assert.equal(job.steps.find((s) => s.id === 'session')?.state, 'skipped')
  assert.equal(tv.view().installed?.renewal, null)
  rmSync(dataDir, { recursive: true, force: true })
})

test('finding televisions looks at the three ports LG sets answer on', async () => {
  const tv = new WebosInstaller({
    dataDir: tmpdir(), shellDir,
    probe: async (host, port) => (host === '192.168.1.20' && port !== 3000) || (host === '192.168.1.40' && port === 3000),
  })
  assert.deepEqual(await tv.scan('192.168.1.10'), [{ host: '192.168.1.20', developerMode: true }, { host: '192.168.1.40', developerMode: false }])
})

test('starting the app from the server: only when the television is installed and on', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'bam-tv-test-'))
  const tools = fakeTools()
  let on = true
  const tv = new WebosInstaller({ dataDir, shellDir, run: tools.run, probe: async () => on })
  assert.equal(await tv.launch(), false) // nothing installed yet
  await finished(tv.install('192.168.1.20', 'AB12CD', ['http://192.168.1.10:8780']))
  tools.calls.length = 0
  assert.equal(await tv.launch(), true)
  assert.deepEqual(tools.calls.map((c) => `${c.command} ${c.args.join(' ')}`), ['ares-launch --device bamtv tv.bam.app'])
  on = false
  tools.calls.length = 0
  assert.equal(await tv.launch(), false)
  assert.equal(tools.calls.length, 0)
  // Off says nothing about the app: the last thing known stays.
  assert.equal(tv.view().app, 'ok')
  rmSync(dataDir, { recursive: true, force: true })
})

test('nothing installed, or installed before the server looked: whether the app is there is unknown', () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'bam-tv-test-'))
  assert.equal(new WebosInstaller({ dataDir, shellDir }).view().app, 'unknown')
  installedBefore(dataDir)
  assert.equal(new WebosInstaller({ dataDir, shellDir }).view().app, 'unknown')
  rmSync(dataDir, { recursive: true, force: true })
})

test('the set answers but Developer Mode does not, seen again two minutes later: the app is gone, and a restart remembers it', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const dataDir = mkdtempSync(join(tmpdir(), 'bam-tv-test-'))
  installedBefore(dataDir)
  const tools = fakeTools()
  // The remote-control service answers (the set is on); 9922 is closed (Developer Mode is off).
  const tv = new WebosInstaller({ dataDir, shellDir, run: tools.run, probe: async (host, port) => host === '192.168.1.20' && port !== 9922 })
  assert.equal(await tv.launch(), false)
  assert.equal(tv.view().app, 'unknown', 'one sighting is not enough')
  t.mock.timers.tick(150_000)
  assert.equal(await tv.launch(), false)
  assert.equal(tv.view().app, 'missing')
  assert.equal(tools.calls.length, 0)
  assert.equal(new WebosInstaller({ dataDir, shellDir }).view().app, 'missing')
  rmSync(dataDir, { recursive: true, force: true })
})

test('one moment of "the set answers, Developer Mode does not" (a set just switched on) is not taken for a deleted app', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const dataDir = mkdtempSync(join(tmpdir(), 'bam-tv-test-'))
  installedBefore(dataDir, { app: 'ok', appCheckedAt: Date.now() })
  let state: 'booting' | 'off' | 'devmode' = 'booting'
  const looks = fakeTools()
  const installs = fakeTools()
  // Booting: the remote-control service answers before Developer Mode does.
  const tv = new WebosInstaller({
    dataDir, shellDir,
    run: (command, args) => (state === 'devmode' ? installs : looks).run(command, args),
    probe: async (host, port) => state === 'devmode' || (host === '192.168.1.20' && state === 'booting' && port !== 9922),
  })
  assert.equal(await tv.launch(), false)
  assert.equal(tv.app, 'ok', 'the last known state stays, so a play still asks for the app to be started')
  // Switched off again: the next boot is a first sighting again, however long after.
  t.mock.timers.tick(150_000)
  state = 'off'
  assert.equal(await tv.launch(), false)
  assert.equal(tv.app, 'ok')
  t.mock.timers.tick(150_000)
  state = 'booting'
  assert.equal(await tv.launch(), false)
  assert.equal(tv.app, 'ok')
  // A reinstall in between starts afresh too: one sighting after it is a first one.
  state = 'devmode'
  assert.equal((await finished(tv.install('192.168.1.20', '', ['http://192.168.1.10:8780']))).state, 'done')
  state = 'booting'
  t.mock.timers.tick(150_000)
  await tv.check()
  assert.equal(tv.app, 'ok')
  // Still the same two and a half minutes later: Developer Mode is off, and the app went with it.
  t.mock.timers.tick(150_000)
  await tv.check()
  assert.equal(tv.app, 'missing')
  assert.equal(looks.calls.length, 0, 'looking starts nothing and runs no tool')
  rmSync(dataDir, { recursive: true, force: true })
})

test('a first sighting of "Developer Mode silent" is looked at again by itself, without waiting for a play', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: Date.now() })
  const dataDir = mkdtempSync(join(tmpdir(), 'bam-tv-test-'))
  installedBefore(dataDir, { app: 'ok', appCheckedAt: Date.now() })
  const tools = fakeTools()
  const tv = new WebosInstaller({ dataDir, shellDir, run: tools.run, probe: async (host, port) => host === '192.168.1.20' && port !== 9922 })
  tv.start()
  try {
    assert.equal(await tv.launch(), false)
    assert.equal(tv.app, 'ok')
    t.mock.timers.tick(150_000)
    for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r))
    assert.equal(tv.app, 'missing')
    assert.equal(tools.calls.length, 0, 'looking starts nothing on the screen')
  } finally {
    tv.stop()
    rmSync(dataDir, { recursive: true, force: true })
  }
})

test('a set that moved is followed even when something else now answers at its old address', async () => {
  // The old address went to another machine with a web service on 3000; the television is at .27 with Developer Mode on.
  const probe = async (host: string, port: number) =>
    (host === '192.168.1.20' && port === 3000) || (host === '192.168.1.27' && [9922, 3000, 3001].includes(port))
  const dataDir = mkdtempSync(join(tmpdir(), 'bam-tv-test-'))
  installedBefore(dataDir, { app: 'ok', appCheckedAt: Date.now() })
  const tools = fakeTools()
  const tv = new WebosInstaller({ dataDir, shellDir, run: tools.run, probe })
  assert.equal(await tv.launch(), true)
  assert.deepEqual(tools.said(), ['ares-setup-device --modify bamtv -i host=192.168.1.27', 'ares-launch --device bamtv tv.bam.app'])
  assert.equal(tv.record?.host, '192.168.1.27')
  assert.equal(tv.app, 'ok')
  // The look in the background follows it the same way, without starting anything on the screen.
  const dataDir2 = mkdtempSync(join(tmpdir(), 'bam-tv-test-'))
  installedBefore(dataDir2, { app: 'ok', appCheckedAt: Date.now() })
  const looking = fakeTools()
  const tv2 = new WebosInstaller({ dataDir: dataDir2, shellDir, run: looking.run, probe })
  await tv2.check()
  assert.deepEqual(looking.said(), ['ares-setup-device --modify bamtv -i host=192.168.1.27', 'ares-install --device bamtv --list'])
  assert.equal(tv2.record?.host, '192.168.1.27')
  assert.equal(tv2.app, 'ok')
  rmSync(dataDir, { recursive: true, force: true })
  rmSync(dataDir2, { recursive: true, force: true })
})

test('a look at the television that began before a reinstall does not undo what the reinstall found', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'bam-tv-test-'))
  installedBefore(dataDir, { app: 'ok', appCheckedAt: 1 })
  let answer: () => void = () => {}
  const slow = new Promise<void>((r) => { answer = r })
  let asked = false
  const tools = fakeTools()
  const tv = new WebosInstaller({
    dataDir, shellDir, probe: async () => true,
    run: async (command, args) => {
      if (!args.includes('--list')) return tools.run(command, args)
      asked = true
      await slow
      return { code: 0, output: 'com.example.weather\n' }
    },
  })
  const looking = tv.check()
  await until('the list to be asked for', () => asked)
  const job = await finished(tv.install('192.168.1.20', '', ['http://192.168.1.10:8780']))
  assert.equal(job.state, 'done', JSON.stringify(job.steps))
  assert.equal(tv.app, 'ok')
  answer()
  await looking
  assert.equal(tv.app, 'ok')
  rmSync(dataDir, { recursive: true, force: true })
})

test('a play while the television is being installed leaves the television to the install', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'bam-tv-test-'))
  installedBefore(dataDir)
  let release: () => void = () => {}
  const held = new Promise<void>((r) => { release = r })
  const tools = fakeTools()
  const tv = new WebosInstaller({
    dataDir, shellDir, probe: async () => true,
    run: async (command, args) => {
      if (command === 'ares-install' && !args.includes('--list')) await held
      return tools.run(command, args)
    },
  })
  const job = tv.install('192.168.1.20', '', ['http://192.168.1.10:8780'])
  await until('the package step', () => tools.calls.some((c) => c.command === 'ares-package'))
  const before = tools.said()
  assert.equal(await tv.launch(), false)
  await tv.check()
  assert.deepEqual(tools.said(), before)
  release()
  assert.equal((await finished(job)).state, 'done')
  rmSync(dataDir, { recursive: true, force: true })
})

test('Developer Mode answers but the app does not start: the set\'s own list decides whether it is gone', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'bam-tv-test-'))
  installedBefore(dataDir)
  const gone = fakeTools({ 'ares-launch': { code: 1, output: 'ares-launch ERR! Cannot find proper launchPoint' }, '--list': { code: 0, output: 'com.example.weather\n' } })
  const tv = new WebosInstaller({ dataDir, shellDir, run: gone.run, probe: async () => true })
  assert.equal(await tv.launch(), false)
  assert.deepEqual(gone.said(), ['ares-launch --device bamtv tv.bam.app', 'ares-install --device bamtv --list'])
  assert.equal(tv.view().app, 'missing')

  // Still there, it only failed to start this time: not called gone. A start later puts it right again.
  const there = fakeTools({ 'ares-launch': { code: 1, output: 'timeout' } })
  const again = new WebosInstaller({ dataDir, shellDir, run: there.run, probe: async () => true })
  assert.equal(await again.launch(), false)
  assert.equal(again.view().app, 'ok')
  rmSync(dataDir, { recursive: true, force: true })
})

test('the daily look at the television: the app is checked without starting it, and an off set changes nothing', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'bam-tv-test-'))
  installedBefore(dataDir)
  let list = 'tv.bam.app\n'
  let on = false
  let devMode = false
  const tools = fakeTools()
  const tv = new WebosInstaller({
    dataDir, shellDir, probe: async (_host, port) => (port === 9922 ? devMode : on),
    run: async (command, args, ms) => (args.includes('--list') ? (tools.calls.push({ command, args }), { code: 0, output: list }) : tools.run(command, args)),
  })
  await tv.check()
  assert.equal(tv.view().app, 'unknown')
  on = true
  devMode = true
  await tv.check()
  assert.equal(tv.view().app, 'ok')
  list = ''
  await tv.check()
  assert.equal(tv.view().app, 'missing')
  assert.ok(!tools.calls.some((c) => c.command === 'ares-launch'), 'looking must not start anything on the screen')
  devMode = false
  list = 'tv.bam.app\n'
  await tv.check()
  assert.equal(tv.view().app, 'missing')
  rmSync(dataDir, { recursive: true, force: true })
})

test('an app seen gone is looked at again every hour; one seen there waits a day', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
  for (const [app, looks] of [['missing', true], ['ok', false]] as const) {
    const dataDir = mkdtempSync(join(tmpdir(), 'bam-tv-test-'))
    installedBefore(dataDir, { app, appCheckedAt: Date.now() })
    const asked: string[] = []
    const tv = new WebosInstaller({ dataDir, shellDir, run: fakeTools().run, probe: async (host, port) => (asked.push(`${host}:${port}`), false) })
    tv.start()
    t.mock.timers.tick(60_000)
    assert.equal(asked.length > 0, looks, `${app}: ${asked.join(' ')}`)
    tv.stop()
    rmSync(dataDir, { recursive: true, force: true })
  }
})

test('a set that is off is not searched for on every play: the network is looked through at most every two minutes', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'bam-tv-test-'))
  installedBefore(dataDir)
  const asked: string[] = []
  const tv = new WebosInstaller({ dataDir, shellDir, run: fakeTools().run, probe: async (host, port) => (asked.push(`${host}:${port}`), false) })
  assert.equal(await tv.launch(), false)
  assert.ok(asked.length > 254, `the first play looks through the network (${asked.length})`)
  asked.length = 0
  assert.equal(await tv.launch(), false)
  assert.deepEqual(asked.sort(), ['192.168.1.20:3000', '192.168.1.20:3001', '192.168.1.20:9922'])
  rmSync(dataDir, { recursive: true, force: true })
})

test('reinstalling the same television uses the key the server already has: no passphrase needed', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'bam-tv-test-'))
  installedBefore(dataDir)
  const tools = fakeTools()
  const tv = new WebosInstaller({ dataDir, shellDir, run: tools.run, probe: async () => true })
  const job = await finished(tv.install('192.168.1.20', '', ['http://192.168.1.10:8780']))
  assert.equal(job.state, 'done', JSON.stringify(job.steps))
  assert.equal(tools.said()[0], 'ares-novacom --device bamtv --run true')
  assert.ok(!tools.said().some((c) => /--remove|--getkey|--add/.test(c)), tools.said().join('\n'))
  assert.ok(tools.calls.some((c) => c.command === 'ares-install' && c.args[0] === '--device'))
  assert.ok(tv.record!.installedAt > 1)
  assert.equal(tv.view().app, 'ok')
  rmSync(dataDir, { recursive: true, force: true })
})

test('a stored key that no longer works asks for the passphrase and leaves the television as it was', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'bam-tv-test-'))
  installedBefore(dataDir)
  const dead = { '--run true': { code: 1, output: 'Permission denied (publickey)' } }
  const tools = fakeTools(dead)
  const tv = new WebosInstaller({ dataDir, shellDir, run: tools.run, probe: async () => true })
  const job = await finished(tv.install('192.168.1.20', '', ['http://192.168.1.10:8780']))
  assert.equal(job.state, 'failed')
  assert.equal(job.steps.find((s) => s.state === 'failed')?.id, 'key')
  assert.match(job.error ?? '', /Key Server/)
  assert.match(job.error ?? '', /şifre/)
  assert.deepEqual(tools.said(), ['ares-novacom --device bamtv --run true'])
  assert.equal(tv.record?.installedAt, 1)
  // With the passphrase it goes the long way round.
  const withCode = fakeTools(dead)
  const again = new WebosInstaller({ dataDir, shellDir, run: withCode.run, probe: async () => true })
  assert.equal((await finished(again.install('192.168.1.20', 'AB12CD', ['http://192.168.1.10:8780']))).state, 'done')
  assert.ok(withCode.said().some((c) => c.includes('--getkey')))
  rmSync(dataDir, { recursive: true, force: true })
})

test('POST /api/tv/install: the passphrase may be left out once a television is installed (the job tries the stored key)', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'bam-tv-http-'))
  installedBefore(dataDir)
  const bam = await startBam({ port: 0, host: '127.0.0.1', dataDir, webDir: join(dataDir, 'web'), hlsDir: join(dataDir, 'hls'), tokens: 'open', addresses: ['http://192.168.1.10:8780'] })
  try {
    const asked: Array<[string, string]> = []
    bam.tv.install = (host: string, passphrase: string) => {
      asked.push([host, passphrase])
      return { id: 'j1', host, state: 'running', steps: [], error: null, startedAt: Date.now(), endedAt: null }
    }
    assert.equal((await post(bam, '/api/tv/install', { host: '192.168.1.20' })).status, 202)
    // The same set at a new address opens with the stored key; the job finds out which it is.
    assert.equal((await post(bam, '/api/tv/install', { host: '192.168.1.27' })).status, 202)
    const record = bam.tv.record
    bam.tv.record = null
    const first = await post(bam, '/api/tv/install', { host: '192.168.1.40' })
    bam.tv.record = record
    assert.equal(first.status, 400)
    assert.match(first.body.error, /şifre/)
    assert.deepEqual(asked, [['192.168.1.20', ''], ['192.168.1.27', '']])
    const info = await (await fetch(`${bam.base}/api/tv`)).json() as any
    assert.equal(info.app, 'unknown')
  } finally {
    await bam.stop()
    rmSync(dataDir, { recursive: true, force: true })
  }
})

test('a television that got a new address is followed there, when it is the only one Developer Mode answers on', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'bam-tv-test-'))
  installedBefore(dataDir)
  const tools = fakeTools()
  const tv = new WebosInstaller({ dataDir, shellDir, run: tools.run, probe: async (host, port) => host === '192.168.1.27' && port === 9922 })
  assert.equal(await tv.launch(), true)
  assert.deepEqual(tools.said(), ['ares-setup-device --modify bamtv -i host=192.168.1.27', 'ares-launch --device bamtv tv.bam.app'])
  assert.equal(tv.record?.host, '192.168.1.27')
  assert.equal(new WebosInstaller({ dataDir, shellDir }).record?.host, '192.168.1.27')
  rmSync(dataDir, { recursive: true, force: true })
})

test('a new address is not followed to a guess: two sets answering, or a set our key does not open', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'bam-tv-test-'))
  installedBefore(dataDir)
  const two = fakeTools()
  const both = new WebosInstaller({ dataDir, shellDir, run: two.run, probe: async (host, port) => (host === '192.168.1.27' || host === '192.168.1.41') && port === 9922 })
  assert.equal(await both.launch(), false)
  assert.equal(two.calls.length, 0)
  assert.equal(both.record?.host, '192.168.1.20')

  // Another family's set (or a reset one): the stored key opens nothing there, so the old address stays.
  const locked = fakeTools({ 'ares-launch': { code: 1, output: 'Permission denied' }, '--list': { code: 1, output: 'Permission denied' } })
  const other = new WebosInstaller({ dataDir, shellDir, run: locked.run, probe: async (host, port) => host === '192.168.1.41' && port === 9922 })
  assert.equal(await other.launch(), false)
  assert.deepEqual(locked.said(), [
    'ares-setup-device --modify bamtv -i host=192.168.1.41', 'ares-launch --device bamtv tv.bam.app',
    'ares-install --device bamtv --list', 'ares-setup-device --modify bamtv -i host=192.168.1.20',
  ])
  assert.equal(other.record?.host, '192.168.1.20')
  assert.equal(new WebosInstaller({ dataDir, shellDir }).record?.host, '192.168.1.20')
  rmSync(dataDir, { recursive: true, force: true })
})

test('installing on a second television first says what happens to the first one; asking again goes ahead', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'bam-tv-test-'))
  installedBefore(dataDir)
  // The stored key does not open the other set: it is another television.
  const tools = fakeTools({ '--run true': { code: 1, output: 'Permission denied (publickey)' } })
  const tv = new WebosInstaller({ dataDir, shellDir, run: tools.run, probe: async () => true })
  const first = await finished(tv.install('192.168.1.40', 'AB12CD', ['http://192.168.1.10:8780']))
  assert.equal(first.state, 'failed')
  assert.equal(first.steps[0].state, 'failed')
  assert.match(first.error ?? '', /192\.168\.1\.20/)
  assert.match(first.error ?? '', /yeniden dene/i)
  assert.deepEqual(tools.said(), [
    'ares-setup-device --modify bamtv -i host=192.168.1.40', 'ares-novacom --device bamtv --run true',
    'ares-setup-device --modify bamtv -i host=192.168.1.20',
  ])
  assert.equal(tv.record?.host, '192.168.1.20')
  // Asked again without the passphrase: it is asked for, without claiming a key that never was this set's.
  const bare = await finished(tv.install('192.168.1.40', '', ['http://192.168.1.10:8780']))
  assert.equal(bare.state, 'failed')
  assert.equal(bare.steps.find((s) => s.state === 'failed')?.id, 'key')
  assert.match(bare.error ?? '', /şifre/)
  assert.doesNotMatch(bare.error ?? '', /Kayıtlı anahtar/)
  assert.equal(tv.record?.host, '192.168.1.20')
  const second = await finished(tv.install('192.168.1.40', 'AB12CD', ['http://192.168.1.10:8780']))
  assert.equal(second.state, 'done', JSON.stringify(second.steps))
  assert.equal(tv.record?.host, '192.168.1.40')
  rmSync(dataDir, { recursive: true, force: true })
})

test('the same television at a new address is reinstalled with the stored key: not called another set, no passphrase', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'bam-tv-test-'))
  installedBefore(dataDir, { app: 'ok', appCheckedAt: Date.now() })
  const tools = fakeTools()
  const tv = new WebosInstaller({ dataDir, shellDir, run: tools.run, probe: async () => true })
  const job = await finished(tv.install('192.168.1.27', '', ['http://192.168.1.10:8780']))
  assert.equal(job.state, 'done', JSON.stringify(job))
  assert.deepEqual(tools.said().slice(0, 2), ['ares-setup-device --modify bamtv -i host=192.168.1.27', 'ares-novacom --device bamtv --run true'])
  assert.ok(!tools.said().some((c) => /--remove|--getkey|--add/.test(c)), tools.said().join('\n'))
  assert.equal(job.steps.find((s) => s.id === 'key')?.detail, 'Kayıtlı anahtar kullanıldı; şifre gerekmedi.')
  assert.equal(tv.record?.host, '192.168.1.27')
  assert.equal(new WebosInstaller({ dataDir, shellDir }).record?.host, '192.168.1.27')
  rmSync(dataDir, { recursive: true, force: true })
})

// --- commands for the television ------------------------------------------------------

const channels: FakeCatalog = {
  groups: [{ id: '1', kind: 'live', name: 'ULUSAL KANALLAR' }, { id: '2', kind: 'live', name: 'SİNEMA KANALLARI' }, { id: '3', kind: 'live', name: 'HABER KANALLARI' },
    { id: '4', kind: 'live', name: 'YEREL YAYINLAR' }, { id: '5', kind: 'live', name: 'BG: BULGARİSTAN' }, { id: '6', kind: 'live', name: 'UK: İNGİLTERE' }],
  live: [
    { id: 11, name: 'TRT 1 HD', groupId: '1', logo: '', epgId: null },
    { id: 21, name: 'ATV HD', groupId: '1', logo: '', epgId: null },
    { id: 31, name: 'SİNEMA TV 2', groupId: '2', logo: '', epgId: null },
    { id: 32, name: 'DİZİ TV 2', groupId: '2', logo: '', epgId: null },
    { id: 41, name: 'ULKE TV', groupId: '3', logo: '', epgId: null },
    { id: 43, name: 'İNCE TV', groupId: '3', logo: '', epgId: null },
    { id: 42, name: 'YEREL | ELKE TV ʜᴅ', groupId: '4', logo: '', epgId: null },
    { id: 44, name: 'YEREL | iNCi TV', groupId: '4', logo: '', epgId: null },
    { id: 51, name: 'YEREL | LİMAN TV', groupId: '4', logo: '', epgId: null },
    { id: 52, name: 'BG: LIMAN TV', groupId: '5', logo: '', epgId: null },
    // "UK TV" fits this one (the country's letters, then "TV") exactly as well as the channel of that name.
    { id: 61, name: 'UK: BABY TV', groupId: '6', logo: '', epgId: null },
    { id: 62, name: 'YEREL | UK TV', groupId: '4', logo: '', epgId: null },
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

test('a play for the television promises no start once Bam is gone from it', async () => {
  const t = await home()
  try {
    await post(t.bam, '/api/devices/register', { id: 'tv-real1', kind: 'tv' })
    // Nothing known about the app (no install from this server): as before, the app has to be started.
    const before = await post(t.bam, '/api/play', { channelId: 'trt-1', warm: false })
    assert.equal(before.body.needsLaunch, true)
    assert.match(before.body.say, /açılınca başlayacak/)
    t.bam.tv.record = {
      host: '192.168.1.20', installedAt: 1, addresses: ['http://192.168.1.10:8780'], shellVersion: '0.1.0',
      sessionToken: null, renewedAt: null, hoursLeft: null, renewError: null, app: 'missing', appCheckedAt: 1,
    }
    const gone = await post(t.bam, '/api/play', { channelId: 'trt-1', warm: false })
    assert.equal(gone.status, 200)
    assert.deepEqual([gone.body.delivered, gone.body.launched, gone.body.needsLaunch], [false, false, false])
    assert.equal(gone.body.say, 'Bam televizyondan silinmiş; telefondan yeniden kurmak gerekiyor.')
    // The server still tries: a set put right by hand starts again without anyone telling the server.
    assert.equal(t.launches(), 2)
    const info = await (await fetch(`${t.bam.base}/api/tv`)).json() as any
    assert.equal(info.app, 'missing')
    // A phone's own play is not the television's business.
    await post(t.bam, '/api/devices/register', { id: 'phone-1', kind: 'phone' })
    assert.equal((await post(t.bam, '/api/play', { channelId: 'trt-1', device: 'phone-1', warm: false })).body.needsLaunch, true)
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
    assert.deepEqual(asked.body.choices, [{ channelId: 'sinema-tv-2', name: 'Sinema TV 2' }, { channelId: 'dizi-tv-2', name: 'Dizi TV 2' }])
    assert.equal(asked.body.say, 'Hangisini açayım: Sinema TV 2 ya da Dizi TV 2?')
    assert.equal(t.launches(), 0)
    await sleep(500) // only gives a wrongly started stream a chance to show
    assert.deepEqual(t.bam.relay.status().holding, [])
    const tv = await events(t.bam, 'tv-real1')
    assert.equal(tv.hello().pending, null)
    tv.close()
    // A name said exactly is no close call, however alike its neighbour sounds: it plays, and the neighbour is offered.
    const close = await post(t.bam, '/api/play', { query: 'Elke TV', warm: false, launch: false })
    assert.equal(close.status, 200)
    assert.equal(close.body.playing.id, 'yerel-elke-tv', JSON.stringify(close.body))
    assert.deepEqual(close.body.alternatives, ['Ülke TV'])
    // The same with a dotted capital İ said and a small i written in capitals by the panel ("iNCi").
    const dotted = await post(t.bam, '/api/play', { query: 'İnci TV', warm: false, launch: false })
    assert.equal(dotted.status, 200)
    assert.equal(dotted.body.playing.id, 'yerel-inci-tv', JSON.stringify(dotted.body))
    assert.deepEqual(dotted.body.alternatives, ['İnce TV'])
    // Two channels of the very same name are no choice anybody can make by naming one: the first plays.
    const same = await post(t.bam, '/api/play', { query: 'liman tv', warm: false, launch: false })
    assert.equal(same.status, 200)
    assert.equal(same.body.playing.id, 'yerel-liman-tv')
  } finally {
    await t.done()
  }
})

test('a channel asked for by its very name plays, even when another fits the text exactly as well', async () => {
  const t = await home()
  try {
    // The British channel comes first in the list, so it is the one the text matched best; asking which
    // one, and then again after "UK TV" is said in full, would never end.
    for (const query of ['UK TV', 'uk tv.', 'UK TV aç']) {
      const r = await post(t.bam, '/api/play', { query, warm: false, launch: false })
      assert.equal(r.status, 200, JSON.stringify(r.body))
      assert.equal(r.body.playing.id, 'yerel-uk-tv')
      assert.deepEqual(r.body.alternatives, ['Baby TV'], JSON.stringify(r.body))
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
