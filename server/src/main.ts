// Bam server: start with `node src/main.ts`. Settings come from the environment:
//   PORT       port to listen on (default 8780)
//   HOST       address to bind (default 0.0.0.0)
//   DATA_DIR   where the playlist link, catalog and cached pictures are kept (default ./data)
//   WEB_DIR    built web interface (default ../web/dist)
//   SOURCE     optional playlist link, used on first start when none is saved yet
import { readFileSync } from 'node:fs'
import { networkInterfaces } from 'node:os'
import { join, resolve } from 'node:path'
import { Catalog } from './catalog/store.ts'
import { Hub } from './control/hub.ts'
import { createApp } from './http/app.ts'
import { ProviderHolder } from './provider/holder.ts'
import { USER_AGENT } from './provider/xtream.ts'
import { Relay } from './relay/manager.ts'
import { State } from './state.ts'

const here = import.meta.dirname
const port = Number(process.env.PORT ?? 8780)
const host = process.env.HOST ?? '0.0.0.0'
const dataDir = resolve(process.env.DATA_DIR ?? join(here, '..', 'data'))
const webDir = resolve(process.env.WEB_DIR ?? join(here, '..', '..', 'web', 'dist'))
const version = (() => {
  try {
    return String(JSON.parse(readFileSync(join(here, '..', 'package.json'), 'utf8')).version ?? '0')
  } catch {
    return '0'
  }
})()

const log = (message: string) => console.log(`${new Date().toLocaleTimeString('tr-TR', { hour12: false })} ${message}`)

const state = new State(join(dataDir, 'state.json'))
const catalog = new Catalog()
const hub = new Hub(state)
const provider = new ProviderHolder(state, catalog, join(dataDir, 'catalog.json'), () => {
  log(`catalog: ${JSON.stringify(catalog.counts())}`)
  relay.gate.maxConnections = Math.max(1, provider.account?.maxConnections ?? 1)
})
const relay = new Relay({
  liveUrl: (id) => provider.liveUrl(id),
  vodUrl: (kind, id, ext) => provider.vodUrl(kind, id, ext),
  userAgent: USER_AGENT,
  selfBase: () => `http://127.0.0.1:${port}`,
  hlsDir: process.env.HLS_DIR,
  vodDir: process.env.VOD_DIR ?? join(dataDir, 'vod'),
  ffmpeg: process.env.FFMPEG,
  log,
})

if (!state.data.source && process.env.SOURCE) {
  state.data.source = process.env.SOURCE
  state.flush()
}
provider.boot()

const server = createApp({ state, catalog, hub, relay, provider, webDir, dataDir, appName: process.env.APP_NAME ?? 'Bam', version, log })
// A stream is one endless response: the default timeouts for ordinary requests must not cut it.
server.requestTimeout = 0
server.headersTimeout = 30_000
server.keepAliveTimeout = 30_000
server.listen(port, host, () => {
  const addresses = Object.values(networkInterfaces()).flat().filter((a) => a && a.family === 'IPv4' && !a.internal).map((a) => a!.address)
  log(`Bam ${version} listening on ${[`http://localhost:${port}`, ...addresses.map((a) => `http://${a}:${port}`)].join('  ')}`)
  log(provider.source ? `source: ${provider.describe()}` : 'no playlist link yet: open the page above and paste it')
})

let stopping = false
const stop = async () => {
  if (stopping) return
  stopping = true
  log('stopping')
  provider.stop()
  hub.close()
  await relay.closeAll()
  state.flush()
  server.close()
  setTimeout(() => process.exit(0), 500).unref()
}
process.on('SIGINT', stop)
process.on('SIGTERM', stop)
