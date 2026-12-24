// A complete Bam server that never touches a real provider: the whole server runs
// against the stand-in panel from the tests, with a made-up catalogue (demo-catalog.ts).
// Channels show a moving test picture with a clock and a tone; every film and episode is
// the same short test film. For building and trying the screens.
//
//   node dev/demo.ts                 http://localhost:8790, already set up
//   PORT=8791 node dev/demo.ts       another port (each server needs its own)
//   FRESH=1 node dev/demo.ts         starts without a playlist link, to try the setup screen;
//                                    the link to paste is printed at start
//   STRICT=1 node dev/demo.ts        the panel refuses a film for 3.5 s after any connection
//                                    closed, as some single-connection panels do
//   WEB_DIR=../web/dist              where the built screens are (default)
//   DEMO_CATALOG=<file>              a catalogue of your own instead of the made-up one (see
//                                    demo-catalog.ts); never commit such a file
//
// Things worth knowing while trying:
//   * dead entries: any entry whose id ends in 404 answers "not found" (the demo has a few)
//   * the panel allows one connection, as many accounts do
//   * POST http://localhost:<port+1>/stall?ms=6000   freezes the live feed for 6 s (buffering test)
//   * POST http://localhost:<port+1>/drop            cuts the provider connection (reconnect test)
//   * POST http://localhost:<port+1>/scores/on       turns on a stand-in score service for Bugün (see the knobs below)
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { type IncomingMessage, createServer } from 'node:http'
import { join, resolve } from 'node:path'
import { startBam } from '../src/server.ts'
import { espn } from '../src/today/espn.ts'
import { startFakeProvider } from '../test/helpers/fake-provider.ts'
import { demoCatalog } from './demo-catalog.ts'

const here = import.meta.dirname
const cache = join(here, '.cache')
const port = Number(process.env.PORT ?? 8790)
const ffmpeg = process.env.FFMPEG ?? 'ffmpeg'
mkdirSync(cache, { recursive: true })

/** Two minutes of test picture with a running clock, made once. */
function demoFilm(): string {
  const file = join(cache, 'film.mp4')
  if (!existsSync(file)) {
    console.log('making the test film (once)…')
    execFileSync(ffmpeg, [
      '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=25', '-f', 'lavfi', '-i', 'sine=frequency=330:sample_rate=48000',
      '-t', '120', '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-g', '50', '-b:v', '1500k', '-c:a', 'aac', '-b:a', '128k', '-ac', '2',
      '-movflags', '+faststart', '-y', file,
    ])
  }
  return file
}

const provider = await startFakeProvider({
  port: port + 2,
  catalog: demoCatalog(),
  filmFile: demoFilm(),
  encoder: process.env.CLIP ? undefined : { ffmpeg },
  burstSeconds: 10,
  filmCooldownMs: process.env.STRICT ? 3500 : 0,
  filmBytesPerSecond: 12 * 1024 * 1024,
})
const link = `${provider.base}/get.php?username=demo&password=demo&type=m3u_plus&output=ts`

const dataDir = join(cache, `data-${port}`)
rmSync(dataDir, { recursive: true, force: true })
const bam = await startBam({
  port,
  dataDir,
  imgDir: join(cache, 'img'),
  // A catalogue of your own (DEMO_CATALOG) may hold real picture addresses: a test server never fetches
  // them (PICTURES=1 to allow it).
  picturesFromCacheOnly: process.env.PICTURES !== '1',
  webDir: resolve(process.env.WEB_DIR ?? join(here, '..', '..', 'web', 'dist')),
  hlsDir: join(dataDir, 'hls'),
  ffmpeg,
  log: (m) => console.log(m),
})
if (!process.env.FRESH) {
  const res = await fetch(`${bam.base}/api/source`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url: link }) })
  if (!res.ok) console.log(`setup failed: ${await res.text()}`)
}

// A stand-in for the score service (today/espn.ts), on the knobs' port: scoreboards in the service's
// shape, set by whoever tries it. Off until `POST /scores/on`; the demo never asks the real service.
const boards = new Map<string, unknown[]>()
let scoresFail = 0
const usDate = (event: unknown): string => {
  const start = Date.parse(String((event as { date?: unknown })?.date ?? ''))
  return Number.isFinite(start) ? new Date(start - 5 * 3600_000).toISOString().slice(0, 10).replace(/-/g, '') : ''
}
const bodyOf = (req: IncomingMessage): Promise<string> =>
  new Promise((done) => {
    const parts: Buffer[] = []
    req.on('data', (part: Buffer) => parts.push(part))
    req.on('end', () => done(Buffer.concat(parts).toString('utf8')))
    req.on('error', () => done(''))
  })

// Knobs for trying bad weather.
const knobs = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://x')
  res.setHeader('access-control-allow-origin', '*')
  const board = /^\/scores\/sports\/(.+)\/scoreboard$/.exec(url.pathname)
  if (req.method === 'GET' && board) {
    if (scoresFail) return void res.writeHead(scoresFail).end('no\n')
    const events = (boards.get(board[1]) ?? []).filter((e) => usDate(e) === url.searchParams.get('dates'))
    return void res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ events }))
  }
  if (req.method === 'POST' && url.pathname === '/stall') provider.stall(Number(url.searchParams.get('ms') ?? 6000))
  else if (req.method === 'POST' && url.pathname === '/drop') provider.drop()
  else if (req.method === 'POST' && url.pathname === '/scores/on') bam.today.useScores(espn({ base: `http://127.0.0.1:${port + 1}/scores/sports` }))
  else if (req.method === 'POST' && url.pathname === '/scores/off') bam.today.useScores(null)
  else if (req.method === 'POST' && url.pathname === '/scores/fail') scoresFail = Number(url.searchParams.get('status') ?? 503)
  else if (req.method === 'POST' && url.pathname === '/scores/board') {
    // { "soccer/tur.1": [ …events as the service sends them… ], … }: replaces every board.
    let next: unknown
    try {
      next = JSON.parse(await bodyOf(req))
    } catch {
      return void res.writeHead(400).end('not JSON\n')
    }
    boards.clear()
    for (const [path, events] of Object.entries((next ?? {}) as Record<string, unknown>)) if (Array.isArray(events)) boards.set(path, events)
  } else return void res.writeHead(404).end()
  res.end('ok\n')
})
knobs.listen(port + 1, '127.0.0.1')

console.log(`\nBam demo:  http://localhost:${port}   (television screen: http://localhost:${port}/tv)`)
console.log(`playlist link for the setup screen:  ${link}`)
console.log(`a link the panel refuses:            ${provider.base}/get.php?username=wrong&password=wrong`)
console.log(`freeze the feed: curl -X POST 'localhost:${port + 1}/stall?ms=6000'    cut it: curl -X POST localhost:${port + 1}/drop`)
console.log(`a stand-in score service for Bugün:  curl -X POST localhost:${port + 1}/scores/on   (boards: POST /scores/board, down: POST '/scores/fail?status=503', off: POST /scores/off)\n`)

const stop = async () => {
  setTimeout(() => process.exit(0), 3000).unref()
  knobs.close()
  await bam.stop()
  await provider.close()
  process.exit(0)
}
process.on('SIGINT', stop)
process.on('SIGTERM', stop)
