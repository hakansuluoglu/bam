// Turns what a provider returns into the catalog's own shape.
import type { M3uEntry } from '../provider/m3u.ts'
import type { XtreamClient } from '../provider/xtream.ts'
import type { CatalogData, Kind, LiveEntry, Movie, Series } from './store.ts'

const YEAR_AT_END = /\s*\((19|20)\d{2}\)\s*$/

function titleAndYear(name: string, year: unknown): { name: string; year: string } {
  const m = name.match(YEAR_AT_END)
  const fromName = m ? m[0].replace(/[^\d]/g, '') : ''
  const given = typeof year === 'string' || typeof year === 'number' ? String(year).slice(0, 4) : ''
  return { name: m ? name.replace(YEAR_AT_END, '').trim() : name.trim(), year: /^(19|20)\d{2}$/.test(given) ? given : fromName }
}

function num(value: unknown): number {
  const n = Number(value)
  return Number.isFinite(n) ? n : 0
}

export async function syncFromXtream(client: XtreamClient): Promise<CatalogData> {
  // One request at a time: some panels answer slowly or refuse parallel calls from one account.
  const liveCats = await client.liveCategories()
  const live = await client.liveStreams()
  const movieCats = await client.movieCategories().catch(() => [])
  const movies = await client.movies().catch(() => [])
  const seriesCats = await client.seriesCategories().catch(() => [])
  const series = await client.series().catch(() => [])

  const groups: CatalogData['groups'] = []
  const add = (kind: Kind, cats: Array<{ category_id: string; category_name: string }>) => {
    for (const c of cats ?? []) groups.push({ id: String(c.category_id), kind, name: String(c.category_name ?? '').trim() })
  }
  add('live', liveCats)
  add('movie', movieCats)
  add('series', seriesCats)
  const liveNames = new Map(groups.filter((g) => g.kind === 'live').map((g) => [g.id, g.name]))

  return {
    syncedAt: Date.now(),
    groups,
    live: (Array.isArray(live) ? live : []).map((s): LiveEntry => ({
      id: num(s.stream_id),
      name: String(s.name ?? '').trim(),
      groupId: String(s.category_id ?? ''),
      group: liveNames.get(String(s.category_id ?? '')) ?? '',
      logo: String(s.stream_icon ?? ''),
      epgId: s.epg_channel_id || null,
    })).filter((e) => e.id && e.name),
    movies: (Array.isArray(movies) ? movies : []).map((m): Movie => {
      const t = titleAndYear(String(m.name ?? ''), m.year)
      return {
        id: num(m.stream_id), name: t.name, year: t.year, poster: String(m.stream_icon ?? ''),
        groupId: String(m.category_id ?? ''), ext: String(m.container_extension || 'mp4').toLowerCase(),
        rating: num(m.rating), plot: String(m.plot ?? ''), genre: String(m.genre ?? ''), added: num(m.added),
      }
    }).filter((m) => m.id && m.name),
    series: (Array.isArray(series) ? series : []).map((s): Series => {
      const t = titleAndYear(String(s.name ?? ''), s.year)
      return {
        id: num(s.series_id), name: t.name, year: t.year, poster: String(s.cover ?? ''),
        backdrop: Array.isArray(s.backdrop_path) && s.backdrop_path[0] ? String(s.backdrop_path[0]) : '',
        groupId: String(s.category_id ?? ''), rating: num(s.rating), plot: String(s.plot ?? ''),
        genre: String(s.genre ?? ''), added: num(s.last_modified),
      }
    }).filter((s) => s.id && s.name),
  }
}

/** Stable small number for a link, so favourites survive a refresh of the list. */
function idOf(url: string): number {
  let h = 2166136261
  for (let i = 0; i < url.length; i++) h = Math.imul(h ^ url.charCodeAt(i), 16777619)
  return (h >>> 1) || 1
}

/** A plain playlist has no ids and no series structure: episodes are listed as films in their group. */
export function fromM3u(entries: M3uEntry[]): CatalogData {
  const groups: CatalogData['groups'] = []
  const seen = new Set<string>()
  const groupId = (kind: Kind, name: string) => {
    const id = name || 'Diğer'
    if (!seen.has(`${kind}:${id}`)) {
      seen.add(`${kind}:${id}`)
      groups.push({ id, kind, name: id })
    }
    return id
  }
  const live: LiveEntry[] = []
  const movies: Movie[] = []
  for (const e of entries) {
    if (e.kind === 'live') {
      const g = groupId('live', e.group)
      live.push({ id: idOf(e.url), name: e.name, group: g, groupId: g, logo: e.logo, epgId: e.tvgId || null, url: e.url })
    } else {
      const t = titleAndYear(e.name, '')
      const ext = (e.url.match(/\.([a-z0-9]{2,4})(?:[?#]|$)/i)?.[1] ?? 'mp4').toLowerCase()
      movies.push({
        id: idOf(e.url), name: t.name, year: t.year, poster: e.logo, groupId: groupId('movie', e.group), ext,
        rating: 0, plot: '', genre: '', added: 0, url: e.url,
      })
    }
  }
  return { syncedAt: Date.now(), groups, live, movies, series: [] }
}
