import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { type TvJob, WebosInstaller } from '../src/tv/webos.ts'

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
