// Playlist parser for sources that are not an Xtream panel. Streaming-friendly:
// a provider's list can be tens of megabytes, so it is read line by line.

export interface M3uEntry {
  name: string
  url: string
  group: string
  logo: string
  tvgId: string
  /** Every key="value" attribute of the #EXTINF line, lower-cased keys. */
  attrs: Record<string, string>
  /** live for endless streams, otherwise guessed from the file extension. */
  kind: 'live' | 'movie' | 'series'
}

const ATTR = /([A-Za-z0-9_-]+)="([^"]*)"/g
const VOD_EXT = /\.(mkv|mp4|avi|mov|mpg|mpeg|wmv|flv|webm|m4v)(\?|#|$)/i
const EPISODE = /\bS\d{1,2}\s?E\d{1,3}\b/i

function parseExtinf(line: string): { name: string; attrs: Record<string, string> } {
  const attrs: Record<string, string> = {}
  let lastAttrEnd = 0
  for (const m of line.matchAll(ATTR)) {
    attrs[m[1].toLowerCase()] = m[2]
    lastAttrEnd = (m.index ?? 0) + m[0].length
  }
  // The title follows the first comma after the last attribute.
  const comma = line.indexOf(',', lastAttrEnd)
  const name = comma === -1 ? '' : line.slice(comma + 1).trim()
  return { name: name || attrs['tvg-name'] || '', attrs }
}

function kindOf(url: string, name: string): M3uEntry['kind'] {
  if (!VOD_EXT.test(url)) return 'live'
  return EPISODE.test(name) ? 'series' : 'movie'
}

export function parseM3u(text: string): M3uEntry[] {
  const out: M3uEntry[] = []
  let pending: { name: string; attrs: Record<string, string> } | null = null
  let group = ''
  let start = 0
  while (start < text.length) {
    let end = text.indexOf('\n', start)
    if (end === -1) end = text.length
    const line = text.slice(start, end).replace(/\r$/, '').trim()
    start = end + 1
    if (!line) continue
    if (line.startsWith('#EXTINF')) {
      pending = parseExtinf(line)
      group = ''
    } else if (line.startsWith('#EXTGRP:')) {
      group = line.slice(8).trim()
    } else if (line.startsWith('#')) {
      continue
    } else if (pending) {
      out.push({
        name: pending.name,
        url: line,
        group: pending.attrs['group-title'] || group,
        logo: pending.attrs['tvg-logo'] || '',
        tvgId: pending.attrs['tvg-id'] || '',
        attrs: pending.attrs,
        kind: kindOf(line, pending.name),
      })
      pending = null
    }
  }
  return out
}
