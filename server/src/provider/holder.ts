// The household's current source: validates a pasted link, keeps the catalog in
// step with the provider, and knows the provider link of every item.
import { mkdirSync, readFileSync, rmSync } from 'node:fs'
import { dirname } from 'node:path'
import type { Catalog, CatalogData } from '../catalog/store.ts'
import { fromM3u, syncFromXtream } from '../catalog/sync.ts'
import { type State, writeFileSafely } from '../state.ts'
import { parseM3u } from './m3u.ts'
import { type Source, describeSource, guessedAccount, parseSource, sourceLink } from './source.ts'
import { USER_AGENT, type XtreamAccount, XtreamClient } from './xtream.ts'

export interface SyncStatus {
  running: boolean
  lastAt: number
  error: string | null
}

const REFRESH_AFTER_MS = 12 * 3600_000

const PLAYLIST_MAX = 64 * 1024 * 1024

/** A reason safe to show and store: the provider's address, which carries the account, never appears in it. */
function plain(e: unknown): string {
  return (e instanceof Error ? e.message : String(e)).replace(/[a-z][a-z0-9+.-]*:\/\/\S+/gi, '…').slice(0, 200)
}

/**
 * Downloads a plain playlist file. Refuses anything that is not one before reading much of it.
 * `channelList`: also refuse a single stream's HLS playlist, which starts like a channel list.
 */
async function fetchPlaylist(url: string, channelList = false): Promise<string> {
  const res = await fetch(url, { headers: { 'user-agent': USER_AGENT }, signal: AbortSignal.timeout(120_000) })
  if (!res.ok || !res.body) {
    await res.body?.cancel().catch(() => {})
    throw new Error(`The playlist link answered ${res.status}`)
  }
  const parts: Buffer[] = []
  let size = 0
  let checked = false
  const reader = (res.body as unknown as AsyncIterable<Uint8Array>)[Symbol.asyncIterator]()
  try {
    for (;;) {
      const { value, done } = await reader.next()
      if (done) break
      parts.push(Buffer.from(value))
      size += value.length
      // A link to a video stream instead of a list would otherwise be downloaded for minutes,
      // holding the provider's only connection.
      if (!checked && size >= 7) {
        checked = true
        const head = Buffer.concat(parts).subarray(0, 64).toString('utf8').replace(/^\uFEFF/, '').trimStart()
        if (!head.startsWith('#EXTM3U') && !head.startsWith('#EXTINF')) throw new Error('This link is not a playlist')
      }
      if (size > PLAYLIST_MAX) throw new Error('This playlist is too large')
    }
  } finally {
    await reader.return?.().catch(() => {})
  }
  if (!checked) throw new Error('This link is not a playlist')
  const text = Buffer.concat(parts).toString('utf8')
  if (channelList && /^#EXT-X-(TARGETDURATION|MEDIA-SEQUENCE|STREAM-INF)/m.test(text)) throw new Error('This link is not a playlist')
  return text
}

/** The account check got an answer, just not a panel's: the link may be a plain playlist after all. */
const notAPanel = (e: unknown): boolean => /answered \d+|did not answer with JSON|rejected the account/.test(e instanceof Error ? e.message : String(e))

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
  /** Syncs and changes of source run one after another, never side by side. */
  private chain: Promise<unknown> = Promise.resolve()
  private refreshing: Promise<void> | null = null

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
      if (!Array.isArray(data?.live) || !Array.isArray(data.movies) || !Array.isArray(data.series) || !Array.isArray(data.groups)) throw new Error('not a catalog')
      this.catalog.load(data)
      this.sync.lastAt = Number(data.syncedAt) || 0
    } catch {
      // nothing saved yet, or a damaged file: the sync below fetches it again
      this.catalog.load({ syncedAt: 0, live: [], movies: [], series: [], groups: [] })
    }
    if (this.state.data.source) {
      try {
        this.use(parseSource(this.state.data.source, this.state.data.sourceKind === 'm3u' ? 'm3u' : undefined))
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

  /** Tells one source from another. Not for showing: it names the account. */
  identity(): string {
    if (!this.source) return ''
    return this.source.kind === 'xtream' ? `${this.source.base}|${this.source.username}` : this.source.url
  }

  private serial<T>(job: () => Promise<T>): Promise<T> {
    const result = this.chain.then(job, job)
    this.chain = result.catch(() => {})
    return result
  }

  private async download(source: Source, client: XtreamClient | null, previous?: CatalogData, channelList = false): Promise<CatalogData> {
    const data = client ? await syncFromXtream(client, previous) : fromM3u(parseM3u(await fetchPlaylist((source as { url: string }).url, channelList)))
    if (data.live.length + data.movies.length + data.series.length === 0) throw new Error('The provider returned an empty list')
    return data
  }

  /** Puts a fetched catalogue in place. False when it could not be kept on disk. */
  private accept(data: CatalogData): boolean {
    this.catalog.load(data)
    let kept = true
    try {
      mkdirSync(dirname(this.catalogFile), { recursive: true })
      // Private like the settings file: a plain playlist's entries carry the account in their links.
      writeFileSafely(this.catalogFile, JSON.stringify(data))
    } catch {
      // The catalogue is in memory; a full disk only costs a fresh download at the next start.
      kept = false
    }
    this.sync = { running: false, lastAt: data.syncedAt, error: null }
    this.onChange()
    return kept
  }

  /**
   * Checks a pasted link against the provider and fetches its catalogue; only when that worked, and the
   * link is saved, does it replace the current one. A link that fails leaves everything as it was.
   * Throws with a plain reason.
   */
  async configure(link: string): Promise<void> {
    let source = parseSource(link)
    let account: XtreamAccount | null = null
    // Why the account check failed, for a link that turned out to be neither an account nor a playlist.
    let refused: unknown = null
    if (source.kind === 'xtream') {
      try {
        account = await new XtreamClient(source, 20_000).account()
      } catch (e) {
        // Only the shape of the link said "account" (/tr/kanallar/1.m3u), and what answered was no panel.
        if (!guessedAccount(link) || !notAPanel(e)) throw e
        refused = e
        source = parseSource(link, 'm3u')
      }
      if (account && account.status.toLowerCase() !== 'active') throw new Error(`The account is not active (${account.status})`)
    }
    const client = source.kind === 'xtream' ? new XtreamClient(source) : null
    await this.serial(async () => {
      this.sync = { ...this.sync, running: true, error: null }
      try {
        let data: CatalogData
        try {
          data = await this.download(source, client, undefined, refused !== null)
        } catch (e) {
          throw new Error(plain(refused ?? e))
        }
        // The new link must be on disk before anything switches to it: one that cannot be saved changes nothing.
        const before = { source: this.state.data.source, sourceKind: this.state.data.sourceKind }
        this.state.data.source = sourceLink(source)
        this.state.data.sourceKind = source.kind
        try {
          this.state.flush()
        } catch {
          Object.assign(this.state.data, before)
          throw new Error('The settings could not be saved')
        }
        this.source = source
        this.client = client
        this.account = account
        if (!this.accept(data)) {
          // The catalogue left on disk belongs to the previous link: a restart must fetch the new one instead.
          try {
            rmSync(this.catalogFile, { force: true })
          } catch {
            // the switch is done; at worst a restart shows the old list until the next refresh (12 hours at most)
          }
        }
      } finally {
        if (this.sync.running) this.sync = { ...this.sync, running: false }
      }
    })
  }

  /** Fetches the catalogue of the current source again. Calls made while one is running share it. */
  refresh(): Promise<void> {
    if (!this.source) return Promise.reject(new Error('No playlist link has been entered yet'))
    if (this.refreshing) return this.refreshing
    const run = this.serial(async () => {
      const source = this.source
      const client = this.client
      if (!source) return
      this.sync = { ...this.sync, running: true, error: null }
      try {
        if (client) this.account = await client.account()
        const data = await this.download(source, client, this.catalog.empty ? undefined : this.catalog.data)
        this.accept(data)
      } catch (e) {
        this.sync = { ...this.sync, running: false, error: plain(e) }
        throw new Error(plain(e))
      }
    }).finally(() => {
      if (this.refreshing === run) this.refreshing = null
    })
    this.refreshing = run
    return run
  }

  /**
   * The provider's programme guide as XMLTV text, or null when the source has none (a plain playlist,
   * or no source yet). Throws with a plain reason.
   */
  async guide(): Promise<string | null> {
    const client = this.client
    if (!client) return null
    try {
      return await client.guide()
    } catch (e) {
      throw new Error(plain(e))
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
