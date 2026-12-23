// The household's catalog: what the provider offers, tidied up. Clients never see
// the provider's raw list; they page and search this one.
import { displayGroup, displayLabel, displayName, isNotice } from './display.ts'
import { VARIANT_TAGS, fold, isNumeric, tokenize } from './text.ts'
import { type CatalogIndex, type ResolveOptions, HEARD_AS, indexItems, resolve } from './resolve.ts'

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
  /** As shown: "UHD", "RAW", "HD yedek", "Feed 10k"; "Standart" for an entry without any version word. */
  label: string
  tags: string[]
}

/** A channel as a person thinks of it: "BeIN Spor 1", with its versions. */
export interface Channel {
  id: string
  /** As shown: "BeIN Spor 1" (see display.ts). */
  name: string
  /** What the provider wrote in brackets after the name, e.g. "Maç Saati Açık". */
  remark: string
  /** For another country's channel ("DE: ZDF" is shown as "ZDF"): the country in Turkish, else empty. */
  country: string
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
  /** The provider's id, or `abroad:<code>` for all groups of one other country together. */
  id: string
  kind: Kind
  /** As shown: "Ulusal", "BeIN Spor", "Almanya". */
  name: string
  count: number
  /** Adult groups stay out of sight until the owner asks for them. */
  hidden: boolean
  /** Channels of another country: the screens fold these under one "Yurt dışı" entry. */
  abroad: boolean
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
/** Names a provider misspells on some versions of a channel: those versions belong to the channel spelled right. */
const SAME_AS: Record<string, string> = { nov: 'now' }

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
  if (keep.length === 0 || keep.every((w) => isNumeric(w) && w.length < 2)) return { base: name.trim(), label: '' }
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
  private rawGroups = new Map<string, { id: string; kind: Kind; name: string; count: number; hidden: boolean }>()
  private abroadGroups = new Map<string, string[]>()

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
      // Provider notices and divider rows are not channels.
      if (isNotice(entry.name)) return
      const { base, label } = splitName(entry.name)
      const key = SAME_AS[indexed.baseKey] ?? indexed.baseKey
      let channel = byKey.get(key)
      if (!channel) {
        let id = slug(base) || `ch-${entry.id}`
        if (ids.has(id)) id = `${id}-${entry.id}`
        ids.add(id)
        const shown = displayName(base)
        channel = { id, name: shown.name, remark: shown.remark, country: shown.country, logo: entry.logo, order, groups: [], variants: [] }
        byKey.set(key, channel)
        this.channels.push(channel)
      }
      if (!channel.logo && entry.logo) channel.logo = entry.logo
      if (!channel.groups.includes(entry.groupId)) channel.groups.push(entry.groupId)
      channel.variants.push({ id: entry.id, label: displayLabel(label), tags: indexed.tags })
      this.channelOfEntry.set(entry.id, channel)
    })
    // Two versions of a channel must not carry the same label: the second "HD" is the spare, "HD yedek".
    for (const channel of this.channels) {
      const taken = new Set<string>()
      for (const v of channel.variants) {
        let label = v.label
        for (let n = 1; taken.has(label); n++) {
          const spare = n === 1 ? 'yedek' : `yedek ${n}`
          label = v.label === 'Standart' ? spare.charAt(0).toUpperCase() + spare.slice(1) : `${v.label} ${spare}`
        }
        taken.add(label)
        v.label = label
      }
    }
    this.channelById = new Map(this.channels.map((c) => [c.id, c]))
  }

  private buildGroups(): void {
    const count = new Map<string, number>()
    for (const c of this.channels) for (const g of c.groups) count.set(`live:${g}`, (count.get(`live:${g}`) ?? 0) + 1)
    for (const m of this.data.movies) count.set(`movie:${m.groupId}`, (count.get(`movie:${m.groupId}`) ?? 0) + 1)
    for (const s of this.data.series) count.set(`series:${s.groupId}`, (count.get(`series:${s.groupId}`) ?? 0) + 1)
    // Live groups in the order their channels come in the provider's list (its category list is in another,
    // less sensible order); film and series categories as the provider lists them.
    const firstSeen = new Map<string, number>()
    this.data.live.forEach((e, i) => {
      if (!firstSeen.has(e.groupId)) firstSeen.set(e.groupId, i)
    })
    const listed = this.data.groups
      .map((g, i) => ({ ...g, count: count.get(`${g.kind}:${g.id}`) ?? 0, hidden: ADULT.test(g.name), at: g.kind === 'live' ? (firstSeen.get(g.id) ?? 1e9) : i }))
      .filter((g) => g.count > 0)
      .sort((a, b) => (a.kind === b.kind && a.kind === 'live' ? a.at - b.at : 0))
    this.rawGroups = new Map(listed.map((g) => [`${g.kind}:${g.id}`, g]))

    // A live group whose every channel already appeared in an earlier group adds nothing ("ULUSAL 4K"
    // holds the RAW and 4K versions of the channels in "ULUSAL"): it is not listed.
    const seenChannels = new Set<Channel>()
    const covered = new Set<string>()
    for (const g of listed) {
      if (g.kind !== 'live') continue
      const members = this.channels.filter((c) => c.groups.includes(g.id))
      if (members.length > 0 && members.every((c) => seenChannels.has(c))) covered.add(g.id)
      for (const c of members) seenChannels.add(c)
    }

    // Groups of one other country are listed together, once, under the country's name.
    this.abroadGroups = new Map()
    const out: Group[] = []
    const adult: Group[] = []
    for (const g of listed) {
      if (g.kind === 'live' && covered.has(g.id)) continue
      const shown = displayGroup(g.name, g.kind)
      if (shown.code && !g.hidden) {
        const id = `abroad:${shown.code === 'USA' ? 'US' : shown.code === 'FIN' ? 'FI' : shown.code}`
        let ids = this.abroadGroups.get(id)
        if (!ids) {
          this.abroadGroups.set(id, (ids = []))
          out.push({ id, kind: 'live', name: shown.name, count: 0, hidden: false, abroad: true })
        }
        ids.push(g.id)
        continue
      }
      const group: Group = { id: g.id, kind: g.kind, name: shown.name, count: g.count, hidden: g.hidden, abroad: false }
      if (g.hidden && g.kind === 'live') adult.push(group)
      else out.push(group)
    }
    for (const g of out) {
      if (!g.abroad) continue
      const ids = this.abroadGroups.get(g.id)!
      g.count = this.channels.filter((c) => c.groups.some((x) => ids.includes(x))).length
    }
    // Home groups first, then the other countries, then (only when asked for) the adult group.
    this.groupList = [...out.filter((g) => !g.abroad), ...out.filter((g) => g.abroad), ...adult]
  }

  groups(kind: Kind, includeHidden = false): Group[] {
    return this.groupList.filter((g) => g.kind === kind && (includeHidden || !g.hidden))
  }

  /** Provider group ids behind a listed group id (`abroad:DE` stands for several). */
  private memberGroups(id: string): string[] {
    return this.abroadGroups.get(id) ?? [id]
  }

  private hiddenGroupIds(kind: Kind): Set<string> {
    return new Set([...this.rawGroups.values()].filter((g) => g.kind === kind && g.hidden).map((g) => g.id))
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
    const members = opts.group ? this.memberGroups(opts.group) : []
    const all = this.channels.filter((c) =>
      opts.group ? c.groups.some((g) => members.includes(g)) : !c.groups.every((g) => hidden.has(g)),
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
    let result = resolve(this.liveIndex, query, { ...options, limit: (options.limit ?? 5) + 10 })
    const hidden = options.includeHidden ? new Set<string>() : this.hiddenGroupIds('live')
    const wanted = tokenize(query).map((t) => HEARD_AS[t] ?? t).filter((t) => VARIANT_TAGS.has(t))
    const askedForVersion = wanted.length > 0
    // A version no entry of that name carries ("now raw") finds nothing: look for the channel alone,
    // then for the version among everything that belongs to it.
    if (!result.best && askedForVersion) {
      const bare = tokenize(query).filter((t) => !VARIANT_TAGS.has(HEARD_AS[t] ?? t)).join(' ')
      if (bare) result = resolve(this.liveIndex, bare, { ...options, limit: (options.limit ?? 5) + 10 })
    }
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
      // The version asked for may sit under a misspelt name the text did not match ("NOV 4K" for "now 4k").
      if (wanted.length > 0 && !wanted.every((t) => variant.tags.includes(t))) {
        const exact = channel.variants.find((v) => wanted.every((t) => v.tags.includes(t)) && !options.avoid?.has(v.id))
        if (exact) variant = exact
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
