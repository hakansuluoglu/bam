// Provider lines the fake provider does not offer, for the live relay tests: links that answer like a
// provider but never send anything a viewer could start at (an MP3 radio stream behind a .ts link,
// transport stream filler without any tables, a line that delivers a few bytes and then ends), and a
// line on a fake clock whose every connection plays what the test gives it.
import { createServer, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { PACKET } from '../../src/relay/ts.ts'

export interface ScriptedLine {
  /** For LiveOptions: the line itself, and its clock. */
  fetch: typeof fetch
  now: () => number
  /** Connections opened so far, and bytes sent on all of them. */
  stats: { connections: number; bytes: number }
  /** Ends the open connection with an error, as a line that is reset in the middle of the stream does. */
  cut(): void
  /** Moves the clock on without sending anything, as an outage between two connections does. */
  wait(ms: number): void
}

/**
 * Connection n (counted from 1) sends `play(n)` in chunks of 4096 bytes, each of which moves the clock
 * on by `msPerChunk`, and then stays open without sending, like a live stream waiting for more, until it
 * is cut or the relay lets go of it. How long things take on this clock does not depend on how busy
 * the machine is.
 */
export function scriptedLine(play: (connection: number) => Buffer, msPerChunk: number): ScriptedLine {
  let clock = 0
  const stats = { connections: 0, bytes: 0 }
  let open: ReadableStreamDefaultController<Uint8Array> | null = null
  const end = (ctrl: ReadableStreamDefaultController<Uint8Array>, error: Error) => {
    try {
      ctrl.error(error)
    } catch {
      // already ended
    }
  }
  const fetchFn = (async (_url: string, init?: RequestInit) => {
    const data = play(++stats.connections)
    let sent = 0
    const body = new ReadableStream<Uint8Array>({
      start(ctrl) {
        open = ctrl
        init?.signal?.addEventListener('abort', () => end(ctrl, new Error('aborted')))
      },
      pull(ctrl) {
        if (sent >= data.length) return new Promise<void>(() => {})
        const n = Math.min(4096, data.length - sent)
        clock += msPerChunk
        ctrl.enqueue(new Uint8Array(data.subarray(sent, sent + n)))
        sent += n
        stats.bytes += n
      },
    })
    return new Response(body, { status: 200 })
  }) as unknown as typeof fetch
  return {
    fetch: fetchFn,
    now: () => clock,
    stats,
    cut: () => {
      if (open) end(open, new TypeError('terminated'))
    },
    wait: (ms) => {
      clock += ms
    },
  }
}

export interface JunkSource {
  base: string
  /** Connections open right now, and made in all. */
  stats: { active: number; connections: number }
  close(): Promise<void>
}

/** An MP3 frame header followed by silence: no sync bytes 188 apart, so nothing of it aligns. */
function mp3Frame(): Buffer {
  const frame = Buffer.alloc(417, 0x00)
  frame[0] = 0xff
  frame[1] = 0xfb
  frame[2] = 0x90
  frame[3] = 0x64
  return frame
}

/** Null packets (PID 0x1fff): valid transport stream, but no PAT, no PMT and no picture. */
function filler(packets: number): Buffer {
  const out = Buffer.alloc(PACKET * packets, 0xff)
  for (let off = 0; off < out.length; off += PACKET) {
    out[off] = 0x47
    out[off + 1] = 0x1f
    out[off + 2] = 0xff
    out[off + 3] = 0x10
  }
  return out
}

/** Paths: `/radio.ts` and `/filler.ts` send without end, `/short.ts` sends one frame and ends. */
export async function startJunkSource(): Promise<JunkSource> {
  const stats = { active: 0, connections: 0 }
  const open = new Set<ServerResponse>()
  const radio = mp3Frame()
  const nulls = filler(7)
  const server = createServer((req, res) => {
    const path = new URL(req.url ?? '/', 'http://localhost').pathname
    if (path !== '/radio.ts' && path !== '/filler.ts' && path !== '/short.ts') return void res.writeHead(404).end()
    stats.connections++
    stats.active++
    open.add(res)
    res.on('close', () => {
      stats.active--
      open.delete(res)
    })
    res.writeHead(200, { 'content-type': path === '/filler.ts' ? 'video/mp2t' : 'audio/mpeg' })
    if (path === '/short.ts') return void res.end(radio)
    const data = path === '/radio.ts' ? radio : nulls
    const timer = setInterval(() => res.write(data), 25)
    res.on('close', () => clearInterval(timer))
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  return {
    base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    stats,
    close: () => new Promise((r) => {
      for (const res of open) res.destroy()
      server.close(() => r())
      server.closeAllConnections()
    }),
  }
}
