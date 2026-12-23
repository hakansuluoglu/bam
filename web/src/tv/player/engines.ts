// The three ways a stream reaches the one <video> element. Each attach returns a handle whose
// destroy() releases everything it opened (the HTTP request, the element's source, the library
// instance), so the server sees the connection end before anything new is asked for.
//
// The element itself is never created, moved, transformed or faded here: only its source changes.
import type Mpegts from 'mpegts.js'

export interface Attachment {
  readonly kind: 'native' | 'mse'
  /** The stream address this attachment loads (with its token). */
  readonly url: string
  destroy(): void
}

/**
 * Empties the element the way the research found reliable on webOS: pause, drop `src`, remove the
 * <source> children, then load() so the pipeline lets go of the old request.
 */
export function clearVideo(video: HTMLVideoElement): void {
  try {
    video.pause()
  } catch {
    // An element that never had a source refuses nothing that matters here.
  }
  video.removeAttribute('src')
  while (video.firstChild) video.removeChild(video.firstChild)
  try {
    video.load()
  } catch {
    // Same as above.
  }
}

/**
 * Live on the television's own player: a declared MPEG-TS <source>. Errors of a source child fire
 * on the <source> element (the element's own `error` stays null), including the case where this
 * browser does not even try the type.
 */
export function attachNativeLive(video: HTMLVideoElement, url: string, type: string, onSourceError: () => void): Attachment {
  clearVideo(video)
  const source = document.createElement('source')
  source.type = type
  source.src = url
  let live = true
  const onError = () => {
    if (live) onSourceError()
  }
  source.addEventListener('error', onError)
  video.appendChild(source)
  video.load()
  return {
    kind: 'native',
    url,
    destroy() {
      if (!live) return
      live = false
      source.removeEventListener('error', onError)
      clearVideo(video)
    },
  }
}

/** A film or an episode: a plain file with byte ranges, which every engine here plays natively. */
export function attachFile(video: HTMLVideoElement, url: string): Attachment {
  clearVideo(video)
  video.src = url
  video.load()
  let live = true
  return {
    kind: 'native',
    url,
    destroy() {
      if (!live) return
      live = false
      clearVideo(video)
    },
  }
}

/** What the server answered for a stream address: `status` 0 when it did not answer in time. */
export interface ProbeAnswer {
  status: number
  /** The JSON error of a refusal ({ error, code, by }), else null. */
  body: unknown
}

/**
 * Asks for the first two bytes of a film with the same token, to read the answer a <video> element
 * cannot: 404, 409, 502, 507 and their Turkish sentences. XMLHttpRequest, because it has a timeout
 * on Chromium 53 (fetch cannot be cancelled there).
 */
export function probeFile(url: string, timeoutMs: number): Promise<ProbeAnswer> {
  return new Promise((resolve) => {
    let done = false
    const finish = (status: number, body: unknown) => {
      if (done) return
      done = true
      resolve({ status, body })
    }
    try {
      const xhr = new XMLHttpRequest()
      xhr.open('GET', url)
      xhr.setRequestHeader('Range', 'bytes=0-1')
      xhr.timeout = timeoutMs
      xhr.onload = () => {
        let body: unknown = null
        if (xhr.status >= 400) {
          try {
            body = JSON.parse(xhr.responseText)
          } catch {
            body = null
          }
        }
        finish(xhr.status, body)
      }
      xhr.onerror = () => finish(0, null)
      xhr.ontimeout = () => finish(0, null)
      xhr.onabort = () => finish(0, null)
      xhr.send()
    } catch {
      finish(0, null)
    }
  })
}

// --- mpegts.js -------------------------------------------------------------------------------

type MpegtsLib = typeof Mpegts

let library: Promise<MpegtsLib> | null = null

/**
 * mpegts.js is only fetched when it is needed: a webOS 4 set never uses it, and its own chunk keeps
 * the bundle every set parses smaller. Called early (`preloadMpegts`) where it will surely be used.
 */
export function loadMpegts(): Promise<MpegtsLib> {
  if (!library) {
    library = import('mpegts.js').then((module) => {
      const lib = ((module as unknown as { default?: MpegtsLib }).default || module) as MpegtsLib
      // The library logs every buffer step to the console; errors come to us as events instead.
      const logging = lib.LoggingControl as unknown as Record<string, boolean>
      for (const key of ['enableAll', 'enableDebug', 'enableVerbose', 'enableInfo', 'enableWarn', 'enableError']) {
        try {
          logging[key] = false
        } catch {
          // An older build without that switch logs a little more.
        }
      }
      return lib
    })
    library.catch(() => {
      library = null
    })
  }
  return library
}

export function preloadMpegts(): void {
  loadMpegts().catch(() => {})
}

/**
 * Stability over latency (docs/research/webos-playback.md, Fallback A, with its verification):
 * transmuxing in a worker, no latency chasing, the stash buffer on, never pause the download, and
 * a cleanup window well above 20 s / 10 s (a short window cuts holes before keyframes on channels
 * with long GOPs). The server sends a burst of `cushionSeconds` at the start: that is the buffer.
 */
const CONFIG: Mpegts.Config = {
  enableWorker: true,
  enableStashBuffer: true,
  stashInitialSize: 512 * 1024,
  isLive: true,
  liveBufferLatencyChasing: false,
  liveSync: false,
  lazyLoad: false,
  // Load at once, so the worker (and its Blob address) is made inside attachMse, where it is caught.
  deferLoadAfterSourceOpen: false,
  autoCleanupSourceBuffer: true,
  autoCleanupMaxBackwardDuration: 60,
  autoCleanupMinBackwardDuration: 30,
  fixAudioTimestampGap: true,
}

export interface MseCallbacks {
  /** An error the library reported: `status` is the HTTP status when the server answered one (409 taken, 502 dead). */
  onError(kind: 'network' | 'media' | 'other', detail: string, status: number): void
  /** The server ended the response (a live stream should never end on its own). */
  onEnd(): void
}

/**
 * mpegts.js 1.8.2 makes its worker from a Blob address and never revokes it, so every channel change
 * would leave the whole library in memory once more (TiviBro saw sets run out after hours of
 * zapping). The addresses made while the player is built are caught here and revoked on destroy.
 */
function catchScriptBlobs(run: () => void): string[] {
  const urls: string[] = []
  const original = URL.createObjectURL
  try {
    URL.createObjectURL = function (object: Blob | MediaSource) {
      const made = original.call(URL, object)
      if (typeof Blob !== 'undefined' && object instanceof Blob && /javascript/.test(object.type)) urls.push(made)
      return made
    } as typeof URL.createObjectURL
    run()
  } finally {
    URL.createObjectURL = original
  }
  return urls
}

/**
 * A full address for the stream: mpegts.js fetches from inside its worker, whose base is the
 * worker's Blob address, where a path like /live/c/... does not resolve.
 */
function absolute(url: string): string {
  if (/^[a-z][a-z0-9+.-]*:/i.test(url)) return url
  return `${location.protocol}//${location.host}${url.charAt(0) === '/' ? '' : '/'}${url}`
}

/** Live through mpegts.js, from the same server address (without splice=close: it copes with a clock jump). */
export function attachMse(lib: MpegtsLib, video: HTMLVideoElement, address: string, callbacks: MseCallbacks): Attachment {
  const url = absolute(address)
  clearVideo(video)
  let player: Mpegts.Player | null = null
  let live = true
  const onError = (type: string, detail: string, info: { code?: number } | undefined) => {
    if (!live) return
    const kind = type === lib.ErrorTypes.NETWORK_ERROR ? 'network' : type === lib.ErrorTypes.MEDIA_ERROR ? 'media' : 'other'
    callbacks.onError(kind, String(detail), info && typeof info.code === 'number' ? info.code : 0)
  }
  const onComplete = () => {
    if (live) callbacks.onEnd()
  }
  const blobs = catchScriptBlobs(() => {
    player = lib.createPlayer({ type: 'mpegts', isLive: true, url }, CONFIG)
    player.on(lib.Events.ERROR, onError)
    player.on(lib.Events.LOADING_COMPLETE, onComplete)
    player.attachMediaElement(video)
    player.load()
  })
  return {
    kind: 'mse',
    url,
    destroy() {
      if (!live) return
      live = false
      const p = player as Mpegts.Player | null
      player = null
      if (p) {
        try {
          p.off(lib.Events.ERROR, onError)
          p.off(lib.Events.LOADING_COMPLETE, onComplete)
        } catch {
          // Already half torn down.
        }
        // destroy() aborts the fetch (AbortController exists from Chromium 66), detaches the
        // MediaSource and ends the worker. It has thrown on null fields after errors in the field.
        try {
          p.destroy()
        } catch {
          // The element is emptied below either way.
        }
      }
      // The library leaves the MediaSource's Blob address on the element after detaching: empty it,
      // so nothing on the element still points at the old stream.
      clearVideo(video)
      for (const blob of blobs) {
        try {
          URL.revokeObjectURL(blob)
        } catch {
          // Nothing to free.
        }
      }
    },
  }
}
