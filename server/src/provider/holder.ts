// The household's current source: validates a pasted link, keeps the catalog in
// step with the provider, and knows the provider link of every item.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { Catalog, CatalogData } from '../catalog/store.ts'
import { fromM3u, syncFromXtream } from '../catalog/sync.ts'
import type { State } from '../state.ts'
import { parseM3u } from './m3u.ts'
import { type Source, describeSource, parseSource } from './source.ts'
import { USER_AGENT, type XtreamAccount, XtreamClient } from './xtream.ts'

export interface SyncStatus {
  running: boolean
  lastAt: number
  error: string | null
}

const REFRESH_AFTER_MS = 12 * 3600_000

export class ProviderHolder {
  source: Source | null = null
  client: XtreamClient | null = null
  account: XtreamAccount | null = null
  sync: SyncStatus = { running: false, lastAt: 0, error: null }
  private readonly state: State
  private readonly catalog: Catalog
  private readonly catalogFile: string
  private readonly onChange: () => void
  private timer: NodeJS.Timeout | null = null

  constructor(state: State, catalog: Catalog, catalogFile: string, onChange: () => void = () => {}) {
    this.state = state
    this.catalog = catalog
    this.catalogFile = catalogFile
    this.onChange = onChange
  }

  /** Loads the saved catalog and source; refreshes in the background when the catalog is old. */
  boot(): void {
    try {
      const data = JSON.parse(readFileSync(this.catalogFile, 'utf8')) as CatalogData
      this.catalog.load(data)
      this.sync.lastAt = data.syncedAt
    } catch {
      // nothing saved yet
    }
    if (this.state.data.source) {
      try {
        this.use(parseSource(this.state.data.source))
      } catch {
        // a saved link that no longer parses is ignored; the setup page will ask again
      }
    }
    this.timer = setInterval(() => {
      if (this.source && Date.now() - this.sync.lastAt > REFRESH_AFTER_MS) void this.refresh().catch(() => {})
    }, 30 * 60_000)
    this.timer.unref?.()
    if (this.source && (this.catalog.empty || Date.now() - this.sync.lastAt > REFRESH_AFTER_MS)) void this.refresh().catch(() => {})
    else if (this.client) void this.client.account().then((a) => { this.account = a }).catch(() => {})
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer)
  }

  private use(source: Source): void {
    this.source = source
    this.client = source.kind === 'xtream' ? new XtreamClient(source) : null
  }

  describe(): string {
    return this.source ? describeSource(this.source) : ''
  }

  /** Checks a pasted link against the provider, saves it and fetches the catalog. Throws with a plain reason. */
  async configure(link: string): Promise<void> {
    const source = parseSource(link)
    let account: XtreamAccount | null = null
    if (source.kind === 'xtream') {
      account = await new XtreamClient(source, 20_000).account()
      if (account.status.toLowerCase() !== 'active') throw new Error(`The account is not active (${account.status})`)
    }
    this.use(source)
    this.account = account
    this.state.data.source = link.trim()
    this.state.flush()
    await this.refresh()
  }

  async refresh(): Promise<void> {
    if (!this.source) throw new Error('No playlist link has been entered yet')
    if (this.sync.running) return
    this.sync = { ...this.sync, running: true, error: null }
    try {
      let data: CatalogData
      if (this.client) {
        this.account = await this.client.account()
        data = await syncFromXtream(this.client)
      } else {
        const res = await fetch((this.source as { url: string }).url, {
          headers: { 'user-agent': USER_AGENT }, signal: AbortSignal.timeout(120_000),
        })
        if (!res.ok) throw new Error(`The playlist link answered ${res.status}`)
        data = fromM3u(parseM3u(await res.text()))
      }
      if (data.live.length + data.movies.length + data.series.length === 0) throw new Error('The provider returned an empty list')
      this.catalog.load(data)
      mkdirSync(dirname(this.catalogFile), { recursive: true })
      const tmp = `${this.catalogFile}.tmp`
      writeFileSync(tmp, JSON.stringify(data))
      renameSync(tmp, this.catalogFile)
      this.sync = { running: false, lastAt: data.syncedAt, error: null }
      this.onChange()
    } catch (e) {
      this.sync = { ...this.sync, running: false, error: e instanceof Error ? e.message : String(e) }
      throw e
    }
  }

  liveUrl(entryId: number): string | undefined {
    const entry = this.catalog.entry(entryId)
    if (!entry) return undefined
    return entry.url ?? this.client?.liveUrl(entryId, 'ts')
  }

  vodUrl(kind: 'movie' | 'episode', id: string, ext: string): string | undefined {
    if (kind === 'movie') {
      const movie = this.catalog.movie(Number(id))
      if (!movie) return undefined
      return movie.url ?? this.client?.movieUrl(movie.id, movie.ext || ext)
    }
    return /^\d+$/.test(id) ? this.client?.episodeUrl(id, ext) : undefined
  }
}
