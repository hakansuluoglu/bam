// Bam server: start with `node src/main.ts`. Settings come from the environment:
//   PORT       port to listen on (default 8780)
//   HOST       address to bind (default 0.0.0.0)
//   DATA_DIR   where the playlist link, catalog and cached pictures are kept (default ./data)
//   WEB_DIR    built web interface (default ../web/dist)
//   SOURCE     optional playlist link, used on first start when none is saved yet
//   HLS_DIR, VOD_DIR, FFMPEG, APP_NAME   see server.ts
import { networkInterfaces } from 'node:os'
import { join, resolve } from 'node:path'
import { startBam } from './server.ts'

const here = import.meta.dirname
const log = (message: string) => console.log(`${new Date().toLocaleTimeString('tr-TR', { hour12: false })} ${message}`)

const bam = await startBam({
  port: Number(process.env.PORT ?? 8780),
  host: process.env.HOST,
  dataDir: resolve(process.env.DATA_DIR ?? join(here, '..', 'data')),
  webDir: resolve(process.env.WEB_DIR ?? join(here, '..', '..', 'web', 'dist')),
  source: process.env.SOURCE,
  appName: process.env.APP_NAME,
  hlsDir: process.env.HLS_DIR,
  vodDir: process.env.VOD_DIR,
  ffmpeg: process.env.FFMPEG,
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
process.on('SIGINT', stop)
process.on('SIGTERM', stop)
