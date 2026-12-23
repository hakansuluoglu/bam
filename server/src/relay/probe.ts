// Looks at a stream once to learn what it is (picture size, frame rate, codecs), so that the
// screens can show real numbers next to each version of a channel instead of its label.
import { spawn } from 'node:child_process'

export interface Measured {
  width: number
  height: number
  /** Frames per second, rounded to one decimal. */
  fps: number
  /** 'h264', 'hevc', 'mpeg2video', ... */
  codec: string
  /** 'aac', 'ac3', 'mp2', ... or '' when there is no sound. */
  audio: string
  /** The picture comes as two half-pictures per frame (1080i): a browser shows it combed unless it is redrawn. */
  interlaced?: boolean
  /** Megabits per second, measured while relaying. */
  mbps: number
  at: number
}

function rate(text: unknown): number {
  const [a, b] = String(text ?? '').split('/').map(Number)
  return a > 0 && b > 0 ? Math.round((a / b) * 10) / 10 : 0
}

/** Runs ffprobe on `url` (a stream of this server, so it costs no provider connection). */
export function probeStream(url: string, ffprobe = 'ffprobe', timeoutMs = 15_000): Promise<Omit<Measured, 'mbps' | 'at'> | null> {
  return new Promise((resolve) => {
    const child = spawn(ffprobe, [
      '-v', 'error', '-analyzeduration', '3000000', '-probesize', '6000000',
      '-show_entries', 'stream=codec_type,codec_name,width,height,avg_frame_rate,r_frame_rate,field_order', '-of', 'json', url,
    ], { stdio: ['ignore', 'pipe', 'ignore'] })
    let out = ''
    child.stdout.on('data', (d: Buffer) => { out += String(d) })
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs)
    child.once('error', () => {
      clearTimeout(timer)
      resolve(null)
    })
    child.once('exit', () => {
      clearTimeout(timer)
      try {
        const streams = (JSON.parse(out).streams ?? []) as Array<Record<string, unknown>>
        const video = streams.find((s) => s.codec_type === 'video' && Number(s.width) > 0)
        if (!video) return resolve(null)
        const audio = streams.find((s) => s.codec_type === 'audio')
        // An interlaced picture reports fields as frames in r_frame_rate; the average is the honest number.
        const fps = rate(video.avg_frame_rate) || rate(video.r_frame_rate)
        const interlaced = ['tt', 'bb', 'tb', 'bt'].includes(String(video.field_order ?? ''))
        resolve({ width: Number(video.width), height: Number(video.height), fps, codec: String(video.codec_name ?? ''), audio: String(audio?.codec_name ?? ''), interlaced })
      } catch {
        resolve(null)
      }
    })
  })
}
