// What this page runs on and which switches its address carries. Read once at load.

function readQuery(): Record<string, string> {
  const out: Record<string, string> = {}
  const text = typeof location === 'undefined' ? '' : location.search.replace(/^\?/, '')
  if (!text) return out
  for (const pair of text.split('&')) {
    const at = pair.indexOf('=')
    const key = at < 0 ? pair : pair.slice(0, at)
    const value = at < 0 ? '' : pair.slice(at + 1)
    try {
      out[decodeURIComponent(key)] = decodeURIComponent(value.replace(/\+/g, ' '))
    } catch {
      // A badly encoded switch is treated as absent.
    }
  }
  return out
}

const query = readQuery()
const agent = typeof navigator === 'undefined' ? '' : navigator.userAgent
const chrome = /(?:Chrome|Chromium)\/(\d+)/.exec(agent)

export const env = {
  /** A switch from the page address, or null. */
  query: (name: string): string | null => (Object.prototype.hasOwnProperty.call(query, name) ? query[name] : null),
  /** An LG television (the user agent says "Web0S", with a zero). */
  webos: /Web0S|webOS/i.test(agent),
  /** The engine's Chromium major version (53 on webOS 4, 132 on webOS 26), or null outside Chromium. */
  chromium: chrome ? Number(chrome[1]) : null,
  /** Safari and every iPhone browser: plays HLS in a plain <video>, never MPEG-TS. */
  appleHls: /iPhone|iPad|iPod/.test(agent) || (/Safari\//.test(agent) && !chrome && !/Android/.test(agent)),
  /** A touch device held in the hand. */
  handheld: /iPhone|iPod|Android.+Mobile|Mobile.+Firefox/.test(agent),
  /** An iPad: it announces itself as a Mac, but has a touch screen and no D-pad, so it never gets the television stage. */
  ipad: /iPad/.test(agent) || (/Macintosh/.test(agent) && typeof navigator !== 'undefined' && navigator.maxTouchPoints > 1),
  /** `?engine=native|mse` forces one playback engine on the television page; null lets the player choose. */
  forcedEngine: (): 'native' | 'mse' | null => {
    const value = query.engine
    return value === 'native' || value === 'mse' ? value : null
  },
}
