// The television stage in a desktop browser. DESIGN.md 8 sends a wide desktop window to the
// television page, so the television's player (web/src/tv/player) runs in Chrome or Safari there.
// That is not a set: it gets what this browser can play, the way the phone and desktop player does
// (docs/api.md "Playing", SYNTHESIS 2.8), and the set's own order (native MPEG-TS, then mpegts.js)
// stays for the set:
//   * live: the server's HLS, natively where the element plays it (Safari), else through hls.js
//     with the phone's settings (AAC sound, where raw MPEG-TS through mpegts.js would play AC-3
//     channels silent);
//   * films and episodes: only a container this browser opens (../../shared/playable.ts); any other
//     never reaches the element, so nothing is asked of the provider and nothing is taken from the
//     television.
// Imported by the television's player only; nothing here may import from a shell.
import type Hls from 'hls.js'
import { env } from '../../shared/env'
import { playableHere } from '../../shared/playable'
import type { PlayItem } from '../../shared/types'
import { HLS_CONFIG, answerOf, loadHls, mseAvailable } from './hls'

export interface StageAttachment {
  readonly kind: 'native' | 'hlsjs'
  readonly url: string
  destroy(): void
}

export interface StageCallbacks {
  /** The source is on the element: start it (the television's player handles a refused start). */
  play(): void
  /** The stream cannot go on: `status` is the server's answer when there was one (409 taken, 502 dead). */
  fail(reason: string, status: number): void
}

/** The sentence for a film or an episode this browser cannot open; null when it can. */
export function stageCannotOpen(item: PlayItem, video: HTMLVideoElement): string | null {
  if (item.kind === 'live' || playableHere(item.src, video)) return null
  return item.kind === 'episode' ? 'Bu bölüm yalnızca televizyonda açılır' : 'Bu film yalnızca televizyonda açılır'
}

function empty(video: HTMLVideoElement): void {
  try {
    video.pause()
  } catch {
    // nothing to pause
  }
  video.removeAttribute('src')
  try {
    video.load()
  } catch {
    // an element without a source has nothing to reset
  }
}

/**
 * Live on the stage from the server's HLS address (with its token). null when this browser has no
 * way to play HLS: the television's own engines then try as before.
 */
export function attachStageLive(video: HTMLVideoElement, url: string, callbacks: StageCallbacks): StageAttachment | null {
  const nativeHls = video.canPlayType('application/vnd.apple.mpegurl') !== ''
  const engine = env.appleHls && nativeHls ? 'native' : mseAvailable() ? 'hlsjs' : nativeHls ? 'native' : null
  if (!engine) return null
  let live = true
  if (engine === 'native') {
    video.src = url
    callbacks.play()
    return {
      kind: 'native',
      url,
      destroy() {
        if (!live) return
        live = false
        empty(video)
      },
    }
  }
  let hls: Hls | null = null
  let recoveries = 0
  loadHls().then(
    (HlsCtor) => {
      if (!live) return
      const instance = new HlsCtor(HLS_CONFIG)
      hls = instance
      instance.on(HlsCtor.Events.ERROR, (_event, data) => {
        if (!live || hls !== instance || !data.fatal) return
        if (data.type === HlsCtor.ErrorTypes.MEDIA_ERROR && recoveries < 2) {
          recoveries += 1
          instance.recoverMediaError()
          return
        }
        callbacks.fail(`hls.js ${data.type} ${data.details}`, answerOf(data).status)
      })
      instance.attachMedia(video)
      instance.loadSource(url)
      callbacks.play()
    },
    () => {
      if (live) callbacks.fail('hls.js did not load', 0)
    },
  )
  return {
    kind: 'hlsjs',
    url,
    destroy() {
      if (!live) return
      live = false
      const instance = hls
      hls = null
      if (instance) {
        try {
          instance.destroy()
        } catch {
          // already gone
        }
      }
      empty(video)
    },
  }
}
