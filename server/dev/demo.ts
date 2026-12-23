// A complete Bam server that never touches a real provider: the whole server runs
// against the stand-in panel from the tests. Channels show a moving test picture
// with a clock and a tone; every film and episode is the same short test film.
// For building and trying the screens.
//
//   node dev/demo.ts                 http://localhost:8790, already set up
//   PORT=8791 node dev/demo.ts       another port (each server needs its own)
//   FRESH=1 node dev/demo.ts         starts without a playlist link, to try the setup screen;
//                                    the link to paste is printed at start
//   STRICT=1 node dev/demo.ts        the panel refuses a film for 3.5 s after any connection
//                                    closed, as the real one was measured to do
//   WEB_DIR=../web/dist              where the built screens are (default)
//
// Things worth knowing while trying:
//   * channel "TRT 1 RAW" style dead entries: any entry whose id ends in 404 answers "not found"
//   * the panel allows one connection, like the real account
//   * POST http://localhost:<port+1>/stall?ms=6000   freezes the live feed for 6 s (buffering test)
//   * POST http://localhost:<port+1>/drop            cuts the provider connection (reconnect test)
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { join, resolve } from 'node:path'
import { startBam } from '../src/server.ts'
import { type FakeCatalog, startFakeProvider } from '../test/helpers/fake-provider.ts'

const here = import.meta.dirname
const cache = join(here, '.cache')
const port = Number(process.env.PORT ?? 8790)
const ffmpeg = process.env.FFMPEG ?? 'ffmpeg'
mkdirSync(cache, { recursive: true })

/** A private copy of a real catalog when there is one, else one made from the list of channel names. */
function demoCatalog(): FakeCatalog {
  const saved = join(cache, 'catalog.json')
  if (existsSync(saved)) return JSON.parse(readFileSync(saved, 'utf8')) as FakeCatalog
  const names = JSON.parse(readFileSync(join(here, '..', 'test', 'fixtures', 'live-names.json'), 'utf8')) as Array<{ id: number; name: string; group: string }>
  const groupIds = new Map<string, string>()
  for (const n of names) if (!groupIds.has(n.group)) groupIds.set(n.group, String(groupIds.size + 1))
  const films = ['Kış Uykusu', 'Bir Zamanlar Anadolu’da', 'Ahlat Ağacı', 'Babam ve Oğlum', 'Eşkıya', 'Vizontele', 'Uzak', 'Masumiyet', 'Kader', 'Sivas', 'Kelebeğin Rüyası', 'Organize İşler']
  const shows = ['Leyla ile Mecnun', 'Ezel', 'Behzat Ç.', 'Şahsiyet', 'Gibi', 'Bir Başkadır', 'Kulüp', 'Fi']
  return {
    groups: [
      ...[...groupIds].map(([name, id]) => ({ id, kind: 'live', name })),
      { id: 'f1', kind: 'movie', name: 'YERLİ FİLMLER' }, { id: 'f2', kind: 'movie', name: 'YENİ EKLENENLER' },
      { id: 's1', kind: 'series', name: 'YERLİ DİZİLER' },
    ],
    live: names.map((n) => ({ id: n.id, name: n.name, groupId: groupIds.get(n.group)!, logo: '', epgId: n.group === 'ULUSAL' ? n.name : null })),
    movies: Array.from({ length: 96 }, (_, i) => ({
      id: 9000 + i, name: i < films.length ? films[i] : `${films[i % films.length]} ${Math.floor(i / films.length) + 1}`, year: String(1996 + (i % 28)), poster: '',
      groupId: i % 3 ? 'f1' : 'f2', ext: i % 2 ? 'mkv' : 'mp4', rating: 6 + (i % 30) / 10, plot: 'Deneme filmi: görüntü yerine sayaçlı bir test deseni oynar.', genre: 'Dram', added: 1_700_000_000 + i * 86400,
    })),
    series: Array.from({ length: 40 }, (_, i) => ({
      id: 700 + i, name: i < shows.length ? shows[i] : `${shows[i % shows.length]} ${Math.floor(i / shows.length) + 1}`, year: String(2008 + (i % 16)), poster: '', backdrop: '',
      groupId: 's1', rating: 7 + (i % 20) / 10, plot: 'Deneme dizisi.', genre: 'Dram', added: 1_700_000_000 + i * 86400,
    })),
  }
}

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
  // The catalogue copy holds real picture addresses: a test server must never fetch them (PICTURES=1 to allow it).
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

// Knobs for trying bad weather.
const knobs = createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://x')
  res.setHeader('access-control-allow-origin', '*')
  if (req.method === 'POST' && url.pathname === '/stall') provider.stall(Number(url.searchParams.get('ms') ?? 6000))
  else if (req.method === 'POST' && url.pathname === '/drop') provider.drop()
  else return void res.writeHead(404).end()
  res.end('ok\n')
})
knobs.listen(port + 1, '127.0.0.1')

console.log(`\nBam demo:  http://localhost:${port}   (television screen: http://localhost:${port}/tv)`)
console.log(`playlist link for the setup screen:  ${link}`)
console.log(`a link the panel refuses:            ${provider.base}/get.php?username=wrong&password=wrong`)
console.log(`freeze the feed: curl -X POST 'localhost:${port + 1}/stall?ms=6000'    cut it: curl -X POST localhost:${port + 1}/drop\n`)

const stop = async () => {
  setTimeout(() => process.exit(0), 3000).unref()
  knobs.close()
  await bam.stop()
  await provider.close()
  process.exit(0)
}
process.on('SIGINT', stop)
process.on('SIGTERM', stop)
