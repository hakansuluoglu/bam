// Puts the Bam app on an LG television and keeps it there.
//
// LG lets a household install its own app through "Developer Mode": the owner turns
// it on at the television once and reads a six-character passphrase off the screen.
// Everything after that happens here: fetch the television's key with the passphrase,
// pack the small app with this server's address inside, install it and start it.
// A Developer Mode session ends after 1000 hours unless it is renewed, so the server
// renews it every day through LG's own address for that.
//
// The work is done by LG's command line tools (`@webos-tools/cli`), which must be on
// the PATH or in `toolsDir`.
import { spawn } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'

export const APP_ID = 'tv.bam.app'
const DEVICE = 'bamtv'
const RENEW_EVERY_MS = 24 * 3600_000

export interface TvStep {
  id: 'reach' | 'key' | 'package' | 'install' | 'session' | 'launch'
  /** Turkish, for the setup screen. */
  label: string
  state: 'waiting' | 'running' | 'done' | 'failed' | 'skipped'
  detail?: string
}

export interface TvJob {
  id: string
  host: string
  state: 'running' | 'done' | 'failed'
  steps: TvStep[]
  /** Turkish sentence saying what went wrong and what to do. */
  error: string | null
  startedAt: number
  endedAt: number | null
}

export interface TvRecord {
  host: string
  installedAt: number
  /** Addresses of this server packed into the app. */
  addresses: string[]
  shellVersion: string
  /** Developer Mode session token read from the television; lets the session be renewed. */
  sessionToken: string | null
  renewedAt: number | null
  /** Hours LG's server says are left, after the last renewal. */
  hoursLeft: number | null
  renewError: string | null
  /**
   * Whether the app was still on the television when the server last could tell: "missing" when the
   * set answered but Developer Mode did not, twice two minutes apart, and no other set had it on (LG
   * removes the app with it), or the set's own list lacked it.
   * Absent in records written before the server looked.
   */
  app?: 'ok' | 'missing'
  appCheckedAt?: number | null
}

export interface WebosOptions {
  /** Folder for the record of the installed television and the tools' own files. */
  dataDir: string
  /** The app's files (appinfo.json, index.html, icons). */
  shellDir: string
  /** Folder that holds the `ares-*` commands, when they are not on the PATH. */
  toolsDir?: string
  log?: (message: string) => void
  /** Replaceable for tests. */
  run?: (command: string, args: string[], timeoutMs: number) => Promise<{ code: number; output: string }>
  probe?: (host: string, port: number, timeoutMs: number) => Promise<boolean>
  fetch?: typeof fetch
}

/** True when something accepts a TCP connection at host:port. */
export function tcpOpen(host: string, port: number, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ host, port })
    const done = (ok: boolean) => {
      socket.destroy()
      resolve(ok)
    }
    socket.setTimeout(timeoutMs, () => done(false))
    socket.once('connect', () => done(true))
    socket.once('error', () => done(false))
  })
}

export class WebosInstaller {
  job: TvJob | null = null
  record: TvRecord | null = null
  private readonly opt: WebosOptions
  private readonly home: string
  private readonly recordFile: string
  private timer: NodeJS.Timeout | null = null
  private readonly log: (message: string) => void
  /** The other television the owner was last told about (see the reach step). */
  private otherAsked: { host: string; at: number } | null = null

  constructor(options: WebosOptions) {
    this.opt = options
    this.log = options.log ?? (() => {})
    this.home = join(options.dataDir, 'webos')
    this.recordFile = join(this.home, 'tv.json')
    try {
      this.record = JSON.parse(readFileSync(this.recordFile, 'utf8')) as TvRecord
    } catch {
      // no television installed yet
    }
  }

  /** Whether LG's tools can be run here. */
  get toolsAvailable(): boolean {
    const dirs = [...(this.opt.toolsDir ? [this.opt.toolsDir] : []), ...(process.env.PATH ?? '').split(delimiter)]
    return this.opt.run !== undefined || dirs.some((d) => d && existsSync(join(d, 'ares-install')))
  }

  get shellVersion(): string {
    try {
      return String(JSON.parse(readFileSync(join(this.opt.shellDir, 'appinfo.json'), 'utf8')).version)
    } catch {
      return ''
    }
  }

  /** "ok" or "missing" as last seen on the television; "unknown" before the server could tell. */
  get app(): 'ok' | 'missing' | 'unknown' {
    return this.record?.app ?? 'unknown'
  }

  /** Starts the daily renewal of the Developer Mode session and the daily look whether the app is still there. */
  start(): void {
    if (this.timer) return
    const tick = () => {
      const r = this.record
      if (r?.sessionToken && Date.now() - (r.renewedAt ?? 0) > RENEW_EVERY_MS - 3600_000) void this.renew().catch(() => {})
      // Tried every hour until the set is on to answer, then again a day later; every hour while the app
      // looks gone, so that a wrong reading (or a set put right by hand) does not stand for a day.
      if (r && (r.app === 'missing' || Date.now() - (r.appCheckedAt ?? 0) > RENEW_EVERY_MS - 3600_000)) void this.check().catch(() => {})
    }
    this.timer = setInterval(tick, 3600_000)
    this.timer.unref?.()
    setTimeout(tick, 60_000).unref?.()
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    if (this.recheck) clearTimeout(this.recheck)
    this.recheck = null
  }

  /** What the setup screen shows. The session token never leaves the server. */
  view() {
    const r = this.record
    return {
      appId: APP_ID,
      toolsAvailable: this.toolsAvailable,
      shellVersion: this.shellVersion,
      app: this.app,
      installed: r
        ? {
            host: r.host, installedAt: r.installedAt, addresses: r.addresses, shellVersion: r.shellVersion,
            renewal: r.sessionToken ? { at: r.renewedAt, hoursLeft: r.hoursLeft, error: r.renewError } : null,
          }
        : null,
      job: this.job,
    }
  }

  /** Televisions on the same network as `likeHost` (an address such as 192.168.1.31). */
  async scan(likeHost: string): Promise<Array<{ host: string; developerMode: boolean }>> {
    const m = /^(\d+\.\d+\.\d+)\.\d+$/.exec(likeHost)
    if (!m) return []
    const probe = this.opt.probe ?? tcpOpen
    const hosts = Array.from({ length: 254 }, (_, i) => `${m[1]}.${i + 1}`)
    const found: Array<{ host: string; developerMode: boolean }> = []
    // LG televisions answer their remote-control service on 3000/3001; 9922 is open while Developer Mode is on.
    await Promise.all(hosts.map(async (host) => {
      const [a, b, dev] = await Promise.all([probe(host, 3001, 700), probe(host, 3000, 700), probe(host, 9922, 700)])
      if (dev || a || b) found.push({ host, developerMode: dev })
    }))
    return found.sort((x, y) => Number(y.developerMode) - Number(x.developerMode) || x.host.localeCompare(y.host, undefined, { numeric: true }))
  }

  /**
   * Installs the app on the television at `host`. Returns at once; follow `job`.
   * @param addresses how the television reaches this server, most likely first
   */
  install(host: string, passphrase: string, addresses: string[]): TvJob {
    if (this.job?.state === 'running') return this.job
    const steps: TvStep[] = [
      { id: 'reach', label: 'Televizyona ulaşılıyor', state: 'waiting' },
      { id: 'key', label: 'Televizyonun anahtarı alınıyor', state: 'waiting' },
      { id: 'package', label: 'Uygulama paketleniyor', state: 'waiting' },
      { id: 'install', label: 'Televizyona kuruluyor', state: 'waiting' },
      { id: 'session', label: 'Oturum yenileme ayarlanıyor', state: 'waiting' },
      { id: 'launch', label: 'Uygulama açılıyor', state: 'waiting' },
    ]
    const job: TvJob = { id: Math.random().toString(36).slice(2, 10), host, state: 'running', steps, error: null, startedAt: Date.now(), endedAt: null }
    this.job = job
    void this.runInstall(job, host.trim(), passphrase.trim(), addresses).catch((e) => {
      job.state = 'failed'
      job.error ??= 'Kurulum beklenmedik bir yerde durdu.'
      job.endedAt = Date.now()
      this.log(`tv install: ${e instanceof Error ? e.message : String(e)}`)
    })
    return job
  }

  private async runInstall(job: TvJob, host: string, passphrase: string, addresses: string[]): Promise<void> {
    const step = (id: TvStep['id']) => job.steps.find((s) => s.id === id)!
    /** Runs one step; a thrown string is the Turkish explanation shown to the owner. */
    const run = async (id: TvStep['id'], work: () => Promise<string | void>, optional = false): Promise<boolean> => {
      const s = step(id)
      s.state = 'running'
      try {
        const detail = await work()
        s.state = 'done'
        if (detail) s.detail = detail
        return true
      } catch (e) {
        const message = typeof e === 'string' ? e : 'Bu adım tamamlanamadı.'
        if (typeof e !== 'string') this.log(`tv install ${id}: ${e instanceof Error ? e.message : String(e)}`)
        s.detail = message
        if (optional) {
          s.state = 'skipped'
          return false
        }
        s.state = 'failed'
        job.state = 'failed'
        job.error = message
        job.endedAt = Date.now()
        throw e
      }
    }
    const secret = (text: string) => (passphrase ? text.split(passphrase).join('******') : text)
    const ares = async (command: string, args: string[], timeoutMs = 60_000) => {
      const result = await this.ares(command, args, timeoutMs)
      this.log(`tv: ${command} -> ${result.code} ${secret(result.output).trim().split('\n').slice(-2).join(' | ').slice(0, 300)}`)
      return result
    }

    /** The stored key opened the set at its new address in the reach step. */
    let keyOpened = false
    await run('reach', async () => {
      if (!/^[A-Za-z0-9.-]+$/.test(host)) throw 'Televizyonun adresi geçersiz görünüyor (örnek: 192.168.1.26).'
      if (!this.toolsAvailable) throw 'Bu sunucuda LG kurulum araçları yok. Sunucunun yeniden kurulması gerekiyor.'
      const probe = this.opt.probe ?? tcpOpen
      if (!(await probe(host, 9922, 3000))) {
        throw 'Televizyona ulaşılamadı. Televizyon açık mı? Developer Mode uygulamasında "Dev Mode Status" ve "Key Server" açık olmalı.'
      }
      const before = this.record
      if (!before || before.host === host) return
      // The same set at a new address (the router gave it another one) still opens with the stored key.
      if ((await ares('ares-setup-device', ['--modify', DEVICE, '-i', `host=${host}`], 30_000)).code === 0) {
        if ((await ares('ares-novacom', ['--device', DEVICE, '--run', 'true'], 20_000)).code === 0) {
          before.host = host
          this.save()
          keyOpened = true
          return
        }
        await ares('ares-setup-device', ['--modify', DEVICE, '-i', `host=${before.host}`], 30_000)
      }
      // The server keeps one television. Moving Bam to another one is said first; asking again goes ahead.
      const asked = this.otherAsked
      if (!(asked && asked.host === host && Date.now() - asked.at < 10 * 60_000)) {
        this.otherAsked = { host, at: Date.now() }
        throw `Bam daha önce başka bir televizyona (${before.host}) kurulmuştu. Buraya kurarsan oradaki Bam bir süre sonra çalışmaz; ` +
          'aynı LG hesabıyla Developer Mode da yalnızca bir televizyonda açık kalır. Yine de buraya kurmak için şifreyi girip yeniden dene.'
      }
    })

    await run('key', async () => {
      // The key fetched at the first install still opens this television: no passphrase, no Key Server.
      if (keyOpened) return 'Kayıtlı anahtar kullanıldı; şifre gerekmedi.'
      const same = this.record?.host === host
      if (same) {
        const tried = await ares('ares-novacom', ['--device', DEVICE, '--run', 'true'], 20_000)
        if (tried.code === 0) return 'Kayıtlı anahtar kullanıldı; şifre gerekmedi.'
      }
      if (!passphrase) {
        throw (same ? 'Kayıtlı anahtar artık geçmiyor.' : 'Bu televizyon için şifre gerekiyor.') +
          ' Developer Mode uygulamasında "Key Server"ı açıp orada yazan şifreyi gir.'
      }
      await ares('ares-setup-device', ['--remove', DEVICE]).catch(() => {})
      const added = await ares('ares-setup-device', ['--add', DEVICE, '-i', `host=${host}`, '-i', 'port=9922', '-i', 'username=prisoner'])
      if (added.code !== 0) throw 'Televizyon kaydedilemedi.'
      const key = await ares('ares-novacom', ['--device', DEVICE, '--getkey', '--passphrase', passphrase], 45_000)
      if (key.code !== 0) {
        throw /passphrase|decrypt|bad/i.test(key.output)
          ? 'Şifre kabul edilmedi. Televizyondaki Developer Mode uygulamasında yazan altı karakteri büyük-küçük harfe dikkat ederek gir.'
          : 'Televizyonun anahtarı alınamadı. Developer Mode uygulamasında "Key Server" açık mı?'
      }
    })

    const work = mkdtempSync(join(tmpdir(), 'bam-tv-'))
    let ipk = ''
    try {
      await run('package', async () => {
        const build = join(work, 'build')
        cpSync(this.opt.shellDir, build, { recursive: true })
        writeFileSync(join(build, 'server.js'), `window.BAM_SERVERS = ${JSON.stringify(addresses)};\nwindow.BAM_SHELL = ${JSON.stringify(this.shellVersion)};\n`)
        const packed = await ares('ares-package', ['--no-minify', build, '-o', join(work, 'out')])
        const file = packed.code === 0 ? readdirSync(join(work, 'out')).find((f) => f.endsWith('.ipk')) : undefined
        if (!file) throw 'Uygulama paketi hazırlanamadı.'
        ipk = join(work, 'out', file)
        return addresses.join(', ')
      })

      await run('install', async () => {
        const installed = await ares('ares-install', ['--device', DEVICE, ipk], 120_000)
        if (installed.code !== 0) {
          throw /signature verification|handshake/i.test(installed.output)
            ? 'Televizyon bağlantıyı reddetti (eski şifreleme). Bu televizyon sürümü için farklı bir kurulum aracı gerekiyor.'
            : 'Paket televizyona kurulamadı. Televizyonda yer var mı, Developer Mode hâlâ açık mı?'
        }
      })
    } finally {
      rmSync(work, { recursive: true, force: true })
    }

    let token: string | null = null
    await run('session', async () => {
      const read = await ares('ares-novacom', ['--device', DEVICE, '--run', 'cat /var/luna/preferences/devmode_enabled'], 30_000)
      const found = /[0-9a-f]{32,}/i.exec(read.output)
      if (read.code !== 0 || !found) throw 'Oturum bilgisi okunamadı: uygulama kuruldu, ama 1000 saatlik sürenin kendiliğinden yenilenmesi ayarlanamadı.'
      token = found[0]
    }, true)

    this.record = {
      host, installedAt: Date.now(), addresses, shellVersion: this.shellVersion, sessionToken: token,
      renewedAt: null, hoursLeft: null, renewError: null, app: 'ok', appCheckedAt: Date.now(),
    }
    this.onSince = null
    this.save()
    if (token) {
      await this.renew().catch(() => {})
      const s = step('session')
      s.detail = this.record.renewError ?? (this.record.hoursLeft !== null ? `${this.record.hoursLeft} saat, her gün yenilenecek` : 'her gün yenilenecek')
    }

    await run('launch', async () => {
      const launched = await ares('ares-launch', ['--device', DEVICE, APP_ID], 30_000)
      if (launched.code !== 0) throw 'Uygulama kuruldu ama açılamadı: televizyonun uygulama listesinden "Bam"i aç.'
    }, true)

    job.state = 'done'
    job.endedAt = Date.now()
  }

  private launching: Promise<boolean> | null = null
  /** When `follow` last looked through the network. */
  private searchedAt = 0
  /** When the set was first seen answering without Developer Mode, with no other set to follow (see `seenOn`). */
  private onSince: number | null = null
  private recheck: NodeJS.Timeout | null = null

  /**
   * Starts the app on the television, when the television is on. Used when someone asks for a channel
   * while the app is closed. False when there is no installed television or it cannot be reached (off).
   * On the way it notes whether the app is still there (`app`), and follows the set to a new address.
   * A running install has the television to itself.
   */
  launch(): Promise<boolean> {
    const r = this.record
    if (!r || this.job?.state === 'running') return Promise.resolve(false)
    this.launching ??= (async () => {
      try {
        const at = await this.reach(r.host, 500)
        if (at === 'devmode') {
          this.onSince = null
          return (await this.startApp()) === 'started'
        }
        // Developer Mode does not answer there: the set is off, the router gave it another address (what
        // answers there now may be another machine), or Developer Mode went off and took the app with it.
        if (at === 'nothing') this.onSince = null
        const followed = await this.follow(true)
        if (at === 'on' && followed === 'none') this.seenOn()
        return followed === 'started'
      } catch {
        return false
      } finally {
        this.launching = null
      }
    })()
    return this.launching
  }

  /** Looks whether the app is still on the television, without starting anything on its screen. */
  async check(): Promise<void> {
    const r = this.record
    if (!r || this.job?.state === 'running') return
    const at = await this.reach(r.host, 3000)
    if (at === 'devmode') {
      this.onSince = null
      await this.look()
    } else if (at === 'on') {
      if ((await this.follow(false)) === 'none') this.seenOn()
    } else {
      this.onSince = null
    }
  }

  /**
   * The set answers at its address, Developer Mode does not, and no other set on the network has it on:
   * LG turned Developer Mode off and removed the app with it. A set just switched on can look like that
   * for a moment, so it counts only when seen again two minutes later with nothing else seen in between;
   * until then the last known state stays. While the server runs, it looks again by itself.
   */
  private seenOn(): void {
    if (this.onSince === null) {
      this.onSince = Date.now()
      if (this.timer && !this.recheck) {
        this.recheck = setTimeout(() => {
          this.recheck = null
          void this.check().catch(() => {})
        }, 150_000)
        this.recheck.unref?.()
      }
    } else if (Date.now() - this.onSince >= 120_000) {
      this.noteApp('missing')
    }
  }

  /** What answers at `host`: Developer Mode (9922), only the set's remote-control service (3000/3001), or nothing. */
  private async reach(host: string, timeoutMs: number): Promise<'devmode' | 'on' | 'nothing'> {
    const probe = this.opt.probe ?? tcpOpen
    const [dev, a, b] = await Promise.all([probe(host, 9922, timeoutMs), probe(host, 3001, timeoutMs), probe(host, 3000, timeoutMs)])
    return dev ? 'devmode' : a || b ? 'on' : 'nothing'
  }

  /**
   * Starts the app over Developer Mode; when that fails, the set's own list says whether the app is gone.
   * "answered": not started, but the set gave its list (so the stored key opens it).
   */
  private async startApp(): Promise<'started' | 'answered' | 'silent'> {
    const result = await this.ares('ares-launch', ['--device', DEVICE, APP_ID], 15_000)
    this.log(`tv: launch -> ${result.code}`)
    if (result.code === 0) {
      this.noteApp('ok')
      return 'started'
    }
    return (await this.look()) ? 'answered' : 'silent'
  }

  /** Asks the television for its list of apps. False when it did not answer (or our key does not open it). */
  private async look(): Promise<boolean> {
    const r = this.record
    const list = await this.ares('ares-install', ['--device', DEVICE, '--list'], 30_000)
    if (list.code !== 0) return false
    // A reinstall that finished while the list was on its way knows better than the list.
    if (this.record === r) this.noteApp(list.output.includes(APP_ID) ? 'ok' : 'missing')
    return true
  }

  /**
   * Developer Mode does not answer at the set's address. When exactly one other set on the network has
   * it on, and the stored key opens it (so it is this television), its new address is kept; `start`
   * starts the app there, otherwise only its list is read. "none": the network was looked through and no
   * other set has Developer Mode on. "other": not looked (at most every two minutes), several sets, or
   * not this television.
   */
  private async follow(start: boolean): Promise<'started' | 'none' | 'other'> {
    const r = this.record!
    const old = r.host
    // Mostly the set is simply off: the network is looked through at most every two minutes.
    if (Date.now() - this.searchedAt < 120_000) return 'other'
    this.searchedAt = Date.now()
    const found = (await this.scan(old)).filter((f) => f.developerMode && f.host !== old)
    if (found.length === 0) return 'none'
    // No guessing between two sets; an install that began meanwhile has the device entry to itself.
    if (found.length !== 1 || this.record !== r || this.job?.state === 'running') return 'other'
    const host = found[0].host
    if ((await this.ares('ares-setup-device', ['--modify', DEVICE, '-i', `host=${host}`], 30_000)).code !== 0) return 'other'
    const outcome = start ? await this.startApp() : (await this.look()) ? 'answered' : 'silent'
    if (outcome === 'silent') {
      await this.ares('ares-setup-device', ['--modify', DEVICE, '-i', `host=${old}`], 30_000)
      return 'other'
    }
    r.host = host
    this.onSince = null
    this.save()
    this.log(`tv: the television moved to ${host}`)
    return outcome === 'started' ? 'started' : 'other'
  }

  private noteApp(app: 'ok' | 'missing'): void {
    const r = this.record
    // A running install writes the record itself.
    if (!r || this.job?.state === 'running') return
    if (r.app !== app) this.log(`tv: app ${app === 'ok' ? 'is on the television' : 'is gone from the television'}`)
    r.app = app
    r.appCheckedAt = Date.now()
    this.save()
  }

  /** Asks LG's server to restart the 1000 hours of the Developer Mode session. */
  async renew(): Promise<void> {
    const r = this.record
    if (!r?.sessionToken) return
    const get = async (name: string) => {
      const res = await (this.opt.fetch ?? fetch)(`https://developer.lge.com/secure/${name}.dev?sessionToken=${encodeURIComponent(r.sessionToken!)}`, {
        signal: AbortSignal.timeout(20_000),
      })
      return (await res.json()) as { result?: string; errorCode?: string; errorMsg?: string }
    }
    try {
      const reset = await get('ResetDevModeSession')
      if (reset.result !== 'success') throw new Error(reset.errorMsg ?? 'refused')
      // The check answers with the time left as "999:58:40".
      const check = await get('CheckDevModeSession')
      const hours = /^(\d+):\d+:\d+$/.exec(check.errorMsg ?? '')
      r.hoursLeft = hours ? Number(hours[1]) : null
      r.renewedAt = Date.now()
      r.renewError = null
      this.log(`tv: developer session renewed, ${r.hoursLeft ?? '?'} hours left`)
    } catch (e) {
      r.renewError = 'Oturum yenilenemedi; yarın yeniden denenecek.'
      this.log(`tv: renewal failed: ${e instanceof Error ? e.message : String(e)}`)
    }
    this.save()
  }

  private save(): void {
    mkdirSync(this.home, { recursive: true })
    const tmp = `${this.recordFile}.tmp`
    writeFileSync(tmp, JSON.stringify(this.record, null, 2), { mode: 0o600 })
    renameSync(tmp, this.recordFile)
  }

  /** Runs one of LG's tools with its own home folder, so its device list and keys stay in dataDir. */
  private ares(command: string, args: string[], timeoutMs: number): Promise<{ code: number; output: string }> {
    if (this.opt.run) return this.opt.run(command, args, timeoutMs)
    mkdirSync(this.home, { recursive: true })
    return new Promise((resolve) => {
      const path = [this.opt.toolsDir, process.env.PATH].filter(Boolean).join(delimiter)
      const child = spawn(command, args, { env: { ...process.env, HOME: this.home, PATH: path }, stdio: ['ignore', 'pipe', 'pipe'] })
      let output = ''
      const add = (d: Buffer) => { output = (output + String(d)).slice(-8000) }
      child.stdout.on('data', add)
      child.stderr.on('data', add)
      const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs)
      child.once('error', (e) => {
        clearTimeout(timer)
        resolve({ code: 127, output: String(e) })
      })
      child.once('exit', (code) => {
        clearTimeout(timer)
        resolve({ code: code ?? 1, output })
      })
    })
  }
}
