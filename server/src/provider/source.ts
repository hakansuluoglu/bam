// A "source" is whatever the owner pastes into the setup page: usually a playlist link.
// Most providers run an Xtream-compatible panel, and their playlist links carry the
// account name and password, which also unlock the much richer JSON API.

export interface XtreamSource {
  kind: 'xtream'
  /** Scheme, host and port, no trailing slash. */
  base: string
  username: string
  password: string
}

export interface M3uSource {
  kind: 'm3u'
  url: string
}

export type Source = XtreamSource | M3uSource

/**
 * Recognises the common shapes of Xtream links:
 *   http://host/playlist/USER/PASS/m3u_plus?output=ts
 *   http://host/get.php?username=USER&password=PASS&type=m3u_plus
 *   http://host/player_api.php?username=USER&password=PASS
 *   http://host/live/USER/PASS/123.ts
 *   http://host/USER/PASS/123
 * Anything else is treated as a plain playlist file, and so is every link when `as` is "m3u" (a link
 * already found to be a playlist although its shape suggests an account).
 */
export function parseSource(input: string, as?: 'm3u'): Source {
  return read(input, as).source
}

/**
 * Whether the link was taken for an Xtream account only because it has the shape of a single stream's
 * short link (/USER/PASS/123.ts). Some plain playlists have that shape too (/tr/kanallar/1.m3u).
 */
export function guessedAccount(input: string): boolean {
  return read(input).guessed
}

function read(input: string, as?: 'm3u'): { source: Source; guessed: boolean } {
  // Links copied out of a web page or a chat often carry "&amp;" for "&".
  // Also: only the first word of what was pasted, without quotes or brackets around it.
  let text = (input.trim().split(/\s+/)[0] ?? '').replace(/^["'<(]+|["'>)]+$/g, '').replace(/&amp;/g, '&')
  // "host:8080/get.php?…" copied without its beginning.
  if (text && !/^[a-z][a-z0-9+.-]*:\/\//i.test(text) && /^[a-z0-9.-]+(:\d+)?\//i.test(text)) text = `http://${text}`
  let url: URL
  try {
    url = new URL(text)
  } catch {
    throw new Error('That does not look like a link. It should start with http:// or https://')
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('Only http:// and https:// links are supported')
  }
  // "http://user:password@host/…" cannot be fetched as it is, and its text must never end up in a message.
  if (url.username || url.password) throw new Error('Links with a user name in front of the host are not supported')
  const playlist = { source: { kind: 'm3u' as const, url: text }, guessed: false }
  if (as === 'm3u') return playlist
  const account = (base: string, username: string, password: string, guessed = false) => ({ source: { kind: 'xtream' as const, base, username, password }, guessed })
  const origin = `${url.protocol}//${url.host}`
  const username = url.searchParams.get('username')
  const password = url.searchParams.get('password')
  const api = /^(.*)\/(get|player_api|xmltv|panel_api)\.php$/.exec(url.pathname)
  if (username && password && api) {
    // A panel may live under a folder: its API is next to the page the link names.
    return account(origin + api[1], username, password)
  }
  const parts = url.pathname.split('/').filter(Boolean).map((part) => {
    try {
      return decodeURIComponent(part)
    } catch {
      return part // a stray "%" in a password
    }
  })
  const file = /^\d+(\.[a-z0-9]{2,5})?$/i
  if (parts[0] === 'playlist' && ((parts.length === 3 && !/\.[a-z0-9]{2,5}$/i.test(parts[2])) || (parts.length === 4 && /^(m3u|m3u_plus|m3u8|ts|hls)$/i.test(parts[3])))) {
    return account(origin, parts[1], parts[2])
  }
  if (['live', 'movie', 'series'].includes(parts[0]) && parts.length === 4 && file.test(parts[3])) {
    return account(origin, parts[1], parts[2])
  }
  // A single stream's link in the short form: the account is in it, the playlist is not.
  if (parts.length === 3 && file.test(parts[2])) {
    return account(origin, parts[0], parts[1], true)
  }
  return playlist
}

/** The source with its password hidden, for logs and for showing back to the owner. */
export function describeSource(source: Source): string {
  if (source.kind === 'xtream') {
    // Enough of the account name to recognise it, not enough to use it.
    const name = source.username.length > 3 ? `${source.username.slice(0, 2)}…` : '…'
    return `${source.base} (account ${name})`
  }
  try {
    const url = new URL(source.url)
    return `${url.protocol}//${url.host}/…`
  } catch {
    return 'playlist'
  }
}

/** The link to keep for a source: one that parseSource reads back to the same source. */
export function sourceLink(source: Source): string {
  if (source.kind === 'm3u') return source.url
  return `${source.base}/get.php?username=${encodeURIComponent(source.username)}&password=${encodeURIComponent(source.password)}&type=m3u_plus&output=ts`
}
