// hls.js for live channels in browsers that have no HLS of their own (Chrome, Firefox, Edge). It is
// loaded only where it is needed: Safari and the iPhone play the server's HLS natively and never
// download it.
import type Hls from 'hls.js'
import type { ErrorData, HlsConfig, LoaderResponse, RetryConfig } from 'hls.js'

export type HlsClass = typeof Hls

let loading: Promise<HlsClass> | null = null

export function loadHls(): Promise<HlsClass> {
  if (!loading) {
    loading = import('hls.js').then((module) => module.default)
    // A failed download may be tried again on the next start.
    loading.catch(() => {
      loading = null
    })
  }
  return loading
}

/** Media Source (or Apple's Managed Media Source) with H.264 and AAC: what hls.js needs. */
export function mseAvailable(): boolean {
  const scope = window as unknown as { MediaSource?: typeof MediaSource; ManagedMediaSource?: typeof MediaSource }
  const source = scope.ManagedMediaSource || scope.MediaSource
  return !!source && typeof source.isTypeSupported === 'function' && source.isTypeSupported('video/mp4; codecs="avc1.42E01E,mp4a.40.2"')
}

/**
 * A 409 means another screen has the provider connection: never ask again with this token (the
 * server would refuse every time, and must refuse, or two screens would throw each other out).
 */
const not409 = (_config: RetryConfig | null | undefined, _count: number, _timeout: boolean, response: LoaderResponse | undefined, retry: boolean) =>
  retry && !(response && response.code === 409)

function policy(firstByteMs: number, loadMs: number, timeouts: number, errors: number) {
  return {
    default: {
      maxTimeToFirstByteMs: firstByteMs,
      maxLoadTimeMs: loadMs,
      timeoutRetry: { maxNumRetry: timeouts, retryDelayMs: 0, maxRetryDelayMs: 0 },
      errorRetry: { maxNumRetry: errors, retryDelayMs: 1000, maxRetryDelayMs: 8000, shouldRetry: not409 },
    },
  }
}

/**
 * Configured for a calm picture rather than a short delay. The server's packager writes 2 s
 * segments of an endless live stream that starts with a burst of buffered video (docs/api.md):
 * hls.js starts three segments behind the newest, never jumps ahead or speeds up to catch up
 * (skipping data is exactly what a stall would cost), and keeps the memory of a phone in mind.
 */
export const HLS_CONFIG: Partial<HlsConfig> = {
  enableWorker: true,
  lowLatencyMode: false,
  liveSyncDurationCount: 3,
  liveMaxLatencyDurationCount: Infinity,
  maxLiveSyncPlaybackRate: 1,
  maxBufferLength: 30,
  maxMaxBufferLength: 60,
  backBufferLength: 20,
  startFragPrefetch: true,
  // The first playlist waits until the server has the channel and its packager has written a
  // playlist: several seconds on a cold start.
  manifestLoadPolicy: policy(30000, 40000, 1, 1),
  playlistLoadPolicy: policy(10000, 15000, 2, 3),
  fragLoadPolicy: policy(10000, 20000, 4, 6),
}

/** What the server said with an error answer (its Turkish sentence and, for 409, who has the connection). */
export function answerOf(data: ErrorData): { status: number; body: { error?: string; code?: string; by?: unknown } | null } {
  const status = data.response && typeof data.response.code === 'number' ? data.response.code : 0
  let body: { error?: string; code?: string; by?: unknown } | null = null
  const details = data.networkDetails as { responseText?: unknown } | null | undefined
  const text = details && typeof details.responseText === 'string' ? details.responseText : ''
  if (text && text.charAt(0) === '{') {
    try {
      body = JSON.parse(text)
    } catch {
      body = null
    }
  }
  return { status, body }
}
