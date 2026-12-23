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
 * Anything else is treated as a plain playlist file.
 */
export function parseSource(input: string): Source {
  const text = input.trim()
  let url: URL
  try {
    url = new URL(text)
  } catch {
    throw new Error('That does not look like a link. It should start with http:// or https://')
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('Only http:// and https:// links are supported')
  }
  const base = `${url.protocol}//${url.host}`
  const username = url.searchParams.get('username')
  const password = url.searchParams.get('password')
  if (username && password && /\/(get|player_api|xmltv|panel_api)\.php$/.test(url.pathname)) {
    return { kind: 'xtream', base, username, password }
  }
  const parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent)
  if (parts[0] === 'playlist' && parts.length >= 3) {
    return { kind: 'xtream', base, username: parts[1], password: parts[2] }
  }
  if (['live', 'movie', 'series'].includes(parts[0]) && parts.length === 4) {
    return { kind: 'xtream', base, username: parts[1], password: parts[2] }
  }
  return { kind: 'm3u', url: text }
}

/** The source with its password hidden, for logs and for showing back to the owner. */
export function describeSource(source: Source): string {
  if (source.kind === 'xtream') return `${source.base} (account ${source.username})`
  try {
    const url = new URL(source.url)
    return `${url.protocol}//${url.host}/…`
  } catch {
    return 'playlist'
  }
}
