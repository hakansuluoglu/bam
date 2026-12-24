// Bam server: start with `node src/main.ts`. Settings come from the environment:
//   PORT       port to listen on (default 8780)
//   HOST       address to bind (default 0.0.0.0)
//   DATA_DIR   where the playlist link, catalog and cached pictures are kept (default ./data)
//   WEB_DIR    built web interface (default ../web/dist)
//   SOURCE     optional playlist link, used on first start when none is saved yet
//   ADDRESSES  how devices at home reach this server, comma separated (http://192.168.1.10:8780);
//              shown as the QR code and packed into the television app
//   ALLOWED_HOSTS  extra host names this server answers to, comma separated (a private domain in front of it);
//              addresses on the home network and names ending in .local or .ts.net need no entry
//   WEBOS_TOOLS  folder with LG's ares-* commands, when not on the PATH
//   VOD_CACHE_MAX_GB  how much of a playing film is kept on disk at most (default 16)
//   SCORES     a score and fixture service for Bugün; unset: none. "espn": ESPN's public scoreboards,
//              which need no key and are no league's official feed (see src/today/espn.ts)
//   HLS_DIR, VOD_DIR, FFMPEG, APP_NAME   see server.ts
import { networkInterfaces } from 'node:os'
import { join, resolve } from 'node:path'
import { startBam } from './server.ts'
import { espn } from './today/espn.ts'

const here = import.meta.dirname
const log = (message: string) => console.log(`${new Date().toLocaleTimeString('tr-TR', { hour12: false })} ${message}`)

const scores = (process.env.SCORES ?? '').trim().toLowerCase()
if (scores && scores !== 'espn') log(`SCORES=${scores.slice(0, 20)} is not a score service this server knows ("espn"): Bugün runs without scores`)

const bam = await startBam({
  scores: scores === 'espn' ? espn() : undefined,
  port: Number(process.env.PORT ?? 8780),
  host: process.env.HOST,
  dataDir: resolve(process.env.DATA_DIR ?? join(here, '..', 'data')),
  webDir: resolve(process.env.WEB_DIR ?? join(here, '..', '..', 'web', 'dist')),
  source: process.env.SOURCE,
  appName: process.env.APP_NAME,
  hlsDir: process.env.HLS_DIR,
  vodDir: process.env.VOD_DIR,
  ffmpeg: process.env.FFMPEG,
  addresses: (process.env.ADDRESSES ?? '').split(',').filter(Boolean),
  allowedHosts: (process.env.ALLOWED_HOSTS ?? '').split(',').filter(Boolean),
  webosToolsDir: process.env.WEBOS_TOOLS,
  vod: Number(process.env.VOD_CACHE_MAX_GB) > 0 ? { cacheMaxBytes: Math.round(Number(process.env.VOD_CACHE_MAX_GB) * 1024 ** 3) } : undefined,
  log,
})

const addresses = Object.values(networkInterfaces()).flat().filter((a) => a && a.family === 'IPv4' && !a.internal).map((a) => a!.address)
log(`Bam listening on ${[`http://localhost:${bam.port}`, ...addresses.map((a) => `http://${a}:${bam.port}`)].join('  ')}`)
log(bam.provider.source ? `source: ${bam.provider.describe()}` : 'no playlist link yet: open the page above and paste it')

const stop = async () => {
  log('stopping')
  setTimeout(() => process.exit(0), 3000).unref()
  await bam.stop()
  process.exit(0)
}
// One request gone wrong must never take the television's picture down with it.
process.on('uncaughtException', (e) => log(`unexpected error: ${e instanceof Error ? e.stack ?? e.message : e}`))
process.on('unhandledRejection', (e) => log(`unexpected error: ${e instanceof Error ? e.stack ?? e.message : e}`))
process.on('SIGINT', stop)
process.on('SIGTERM', stop)
