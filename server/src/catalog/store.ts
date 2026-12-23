// The household's catalog: what the provider offers, tidied up. Clients never see
// the provider's raw list; they page and search this one.
import { VARIANT_TAGS, fold, isNumeric, tokenize } from './text.ts'
import { type CatalogIndex, type ResolveOptions, indexItems, resolve } from './resolve.ts'

export type Kind = 'live' | 'movie' | 'series'

/** One playable provider entry. */
export interface LiveEntry {
  id: number
  name: string
  group: string
  groupId: string
  logo: string
  epgId: string | null
  /** Direct link, for playlist sources that have no stream ids. */
  url?: string
}

/** A version of a channel: the same programme in another quality or from another feed. */
export interface Variant {
  id: number
  /** "UHD", "RAW KUTU", "HD -2"; empty for an entry without any such word. */
  label: string
  tags: string[]
}

/** A channel as a person thinks of it: "BeIN Spor 1", with its versions. */
export interface Channel {
  id: string
  name: string
  logo: string
  /** Position in the provider's order; lower comes first. */
  order: number
  groups: string[]
  variants: Variant[]
}

export interface Movie {
  id: number
  name: string
  year: string
  poster: string
  groupId: string
  ext: string
  rating: number
  plot: string
  genre: string
  added: number
  url?: string
}

export interface Series {
  id: number
  name: string
  year: string
  poster: string
  backdrop: string
  groupId: string
  rating: number
  plot: string
  genre: string
  added: number
}

export interface Group {
  id: string
  kind: Kind
  name: string
  count: number
  /** Adult groups stay out of sight until the owner asks for them. */
  hidden: boolean
}

export interface CatalogData {
  syncedAt: number
  live: LiveEntry[]
  movies: Movie[]
  series: Series[]
  groups: Array<{ id: string; kind: Kind; name: string }>
}

const ADULT = /(\+\s?18|18\s?\+|adult|xxx|porn|erotik|yeti[sş]kin)/i

function slug(text: string): string {
  return fold(text).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
}

/** Splits "BeIN Spor 1 UHD 50 FPS" into the channel name and the version words. */
export function splitName(name: string): { base: string; label: string } {
  const words = name.trim().split(/\s+/)
  const keep: string[] = []
  const label: string[] = []
  for (let i = 0; i < words.length; i++) {
    const word = words[i]
    const next = words[i + 1]
    const tokens = tokenize(word)
    // "50 FPS": the number belongs to the version word that follows it.
    if (next && /^\d{2,3}$/.test(word) && tokenize(next).join('') === 'fps') {
      label.push(word, next)
      i++
    } else if (tokens.length > 0 && tokens.every((t) => VARIANT_TAGS.has(t))) {
      label.push(word.replace(/^[\[(]-?|-?[\])]$/g, '').toUpperCase())
    } else if (/^-\s?[2-4]$/.test(word) && i === words.length - 1) {
      label.push(word)
    } else if (word === '-' && next && /^[2-4]$/.test(next) && i === words.length - 2) {
      label.push(`-${next}`)
      i++
    } else {
      keep.push(word)
    }
  }
  // A name made only of version words ("4K", "HD 1") is a name, not a version.
  if (keep.length === 0 || keep.every((w) => isNumeric(w))) return { base: name.trim(), label: '' }
  return { base: keep.join(' '), label: label.join(' ') }
}

export interface Page<T> {
  total: number
  items: T[]
}

export class Catalog {
  data: CatalogData = { syncedAt: 0, live: [], movies: [], series: [], groups: [] }
  channels: Channel[] = []
  private channelById = new Map<string, Channel>()
  private channelOfEntry = new Map<number, Channel>()
  private entryById = new Map<number, LiveEntry>()
  private movieById = new Map<number, Movie>()
  private seriesById = new Map<number, Series>()
  private liveIndex: CatalogIndex<LiveEntry> = indexItems<LiveEntry>([])
  private movieIndex: CatalogIndex<Movie> = indexItems<Movie>([])
  private seriesIndex: CatalogIndex<Series> = indexItems<Series>([])
  private groupList: Group[] = []

  load(data: CatalogData): void {
    this.data = data
    this.entryById = new Map(data.live.map((e) => [e.id, e]))
    this.movieById = new Map(data.movies.map((m) => [m.id, m]))
    this.seriesById = new Map(data.series.map((s) => [s.id, s]))
    this.liveIndex = indexItems(data.live)
    this.movieIndex = indexItems(data.movies)
    this.seriesIndex = indexItems(data.series)
    this.buildChannels()
    this.buildGroups()
  }

  get empty(): boolean {
    return this.data.live.length + this.data.movies.length + this.data.series.length === 0
  }

  counts(): { channels: number; entries: number; movies: number; series: number } {
    return { channels: this.channels.length, entries: this.data.live.length, movies: this.data.movies.length, series: this.data.series.length }
  }

  private buildChannels(): void {
    const byKey = new Map<string, Channel>()
    const ids = new Set<string>()
    this.channels = []
    this.channelOfEntry = new Map()
    this.liveIndex.entries.forEach((indexed, order) => {
      const entry = indexed.item
      const { base, label } = splitName(entry.name)
      let channel = byKey.get(indexed.baseKey)
      if (!channel) {
        let id = slug(base) || `ch-${entry.id}`
        if (ids.has(id)) id = `${id}-${entry.id}`
        ids.add(id)
        channel = { id, name: base, logo: entry.logo, order, groups: [], variants: [] }
        byKey.set(indexed.baseKey, channel)
        this.channels.push(channel)
      }
      if (!channel.logo && entry.logo) channel.logo = entry.logo
      if (!channel.groups.includes(entry.groupId)) channel.groups.push(entry.groupId)
      channel.variants.push({ id: entry.id, label, tags: indexed.tags })
      this.channelOfEntry.set(entry.id, channel)
    })
    this.channelById = new Map(this.channels.map((c) => [c.id, c]))
  }

  private buildGroups(): void {
    const count = new Map<string, number>()
    for (const c of this.channels) for (const g of c.groups) count.set(`live:${g}`, (count.get(`live:${g}`) ?? 0) + 1)
    for (const m of this.data.movies) count.set(`movie:${m.groupId}`, (count.get(`movie:${m.groupId}`) ?? 0) + 1)
    for (const s of this.data.series) count.set(`series:${s.groupId}`, (count.get(`series:${s.groupId}`) ?? 0) + 1)
    this.groupList = this.data.groups
      .map((g) => ({ ...g, count: count.get(`${g.kind}:${g.id}`) ?? 0, hidden: ADULT.test(g.name) }))
      .filter((g) => g.count > 0)
  }

  groups(kind: Kind, includeHidden = false): Group[] {
    return this.groupList.filter((g) => g.kind === kind && (includeHidden || !g.hidden))
  }

  private hiddenGroupIds(kind: Kind): Set<string> {
    return new Set(this.groupList.filter((g) => g.kind === kind && g.hidden).map((g) => g.id))
  }

  channel(id: string): Channel | undefined {
    return this.channelById.get(id)
  }

  channelOf(entryId: number): Channel | undefined {
    return this.channelOfEntry.get(entryId)
  }

  entry(id: number): LiveEntry | undefined {
    return this.entryById.get(id)
  }

  movie(id: number): Movie | undefined {
    return this.movieById.get(id)
  }

  seriesOne(id: number): Series | undefined {
    return this.seriesById.get(id)
  }

  listChannels(opts: { group?: string; offset?: number; limit?: number; includeHidden?: boolean } = {}): Page<Channel> {
    const hidden = opts.includeHidden ? new Set<string>() : this.hiddenGroupIds('live')
    const all = this.channels.filter((c) =>
      opts.group ? c.groups.includes(opts.group) : !c.groups.every((g) => hidden.has(g)),
    )
    return page(all, opts.offset, opts.limit)
  }

  listMovies(opts: { group?: string; offset?: number; limit?: number; sort?: 'added' | 'name'; includeHidden?: boolean } = {}): Page<Movie> {
    const hidden = opts.includeHidden ? new Set<string>() : this.hiddenGroupIds('movie')
    let all = this.data.movies.filter((m) => (opts.group ? m.groupId === opts.group : !hidden.has(m.groupId)))
    if (opts.sort === 'added') all = [...all].sort((a, b) => b.added - a.added)
    else if (opts.sort === 'name') all = [...all].sort((a, b) => a.name.localeCompare(b.name, 'tr'))
    return page(all, opts.offset, opts.limit)
  }

  listSeries(opts: { group?: string; offset?: number; limit?: number; sort?: 'added' | 'name'; includeHidden?: boolean } = {}): Page<Series> {
    const hidden = opts.includeHidden ? new Set<string>() : this.hiddenGroupIds('series')
    let all = this.data.series.filter((s) => (opts.group ? s.groupId === opts.group : !hidden.has(s.groupId)))
    if (opts.sort === 'added') all = [...all].sort((a, b) => b.added - a.added)
    else if (opts.sort === 'name') all = [...all].sort((a, b) => a.name.localeCompare(b.name, 'tr'))
    return page(all, opts.offset, opts.limit)
  }

  /**
   * Free text to a channel and the version to play. `options.avoid` lists entries that
   * recently failed, `preferred` the version the household last chose for a channel.
   */
  findChannel(query: string, options: ResolveOptions & { preferred?: (channel: Channel) => number | undefined; includeHidden?: boolean } = {}) {
    const result = resolve(this.liveIndex, query, { ...options, limit: (options.limit ?? 5) + 10 })
    const hidden = options.includeHidden ? new Set<string>() : this.hiddenGroupIds('live')
    const askedForVersion = tokenize(query).some((t) => VARIANT_TAGS.has(t) || t === 'ham')
    const out: Array<{ channel: Channel; variant: Variant; score: number }> = []
    for (const match of [result.best, ...result.alternatives]) {
      if (!match) continue
      const channel = this.channelOfEntry.get(match.item.id)
      if (!channel || out.some((o) => o.channel === channel)) continue
      if (channel.groups.every((g) => hidden.has(g))) continue
      let variant = channel.variants.find((v) => v.id === match.item.id)!
      const sticky = options.preferred?.(channel)
      if (!askedForVersion && sticky !== undefined && !options.avoid?.has(sticky)) {
        variant = channel.variants.find((v) => v.id === sticky) ?? variant
      }
      out.push({ channel, variant, score: match.score })
    }
    const limit = options.limit ?? 5
    const best = out[0] ?? null
    return {
      query,
      best,
      alternatives: out.slice(1, limit + 1),
      ambiguous: !!best && !!out[1] && best.score - out[1].score < 0.04,
    }
  }

  searchMovies(query: string, limit = 20, includeHidden = false): Movie[] {
    const hidden = includeHidden ? new Set<string>() : this.hiddenGroupIds('movie')
    const r = resolve(this.movieIndex, query, { limit: limit + 20 })
    return [r.best, ...r.alternatives].filter((m) => m && !hidden.has(m.item.groupId)).slice(0, limit).map((m) => m!.item)
  }

  searchSeries(query: string, limit = 20, includeHidden = false): Series[] {
    const hidden = includeHidden ? new Set<string>() : this.hiddenGroupIds('series')
    const r = resolve(this.seriesIndex, query, { limit: limit + 20 })
    return [r.best, ...r.alternatives].filter((m) => m && !hidden.has(m.item.groupId)).slice(0, limit).map((m) => m!.item)
  }
}

function page<T>(all: T[], offset = 0, limit = 60): Page<T> {
  const start = Math.max(0, Math.floor(offset) || 0)
  const size = Math.min(500, Math.max(1, Math.floor(limit) || 60))
  return { total: all.length, items: all.slice(start, start + size) }
}
