// The server contract, mirrored from docs/api.md. Where the server sends something the document
// does not spell out (a field that can be null), the type follows the server and says so.

export type DeviceKind = 'tv' | 'phone' | 'desktop'
export type CatalogKind = 'live' | 'movie' | 'series'

// --- setup and status -------------------------------------------------------------------

export interface Account {
  status: string
  expiresAt: number
  maxConnections: number
  activeConnections: number
  outputFormats: string[]
  timezone: string
  panel: string
}

export interface Counts {
  channels: number
  entries: number
  movies: number
  series: number
}

export interface SyncState {
  running: boolean
  lastAt: number | null
  error: string | null
}

export interface ServerSettings {
  /** Reveals the adult groups. */
  showHidden: boolean
  /** How far behind the newest data a live viewer starts, 0 to 30. */
  cushionSeconds: number
}

export interface Status {
  app: string
  version: string
  /** false: no playlist link has been entered, show the setup screen. */
  configured: boolean
  /** How a phone at home reaches this server, best first. May be empty. */
  addresses: string[]
  source: string | null
  /** null for a plain playlist file. */
  account: Account | null
  sync: SyncState
  counts: Counts
  settings: ServerSettings
}

export interface SourceResult {
  ok: true
  source: string | null
  account: Account | null
  counts: Counts
}

export interface SyncResult {
  ok: true
  counts: Counts
  sync: SyncState
}

// --- catalog ----------------------------------------------------------------------------

/** What a version really is, learned the first time it played. */
export interface Measured {
  width: number
  height: number
  fps: number
  /** "h264", "hevc" */
  codec: string
  /** "aac", "ac3", "" */
  audio: string
  /** The provider sends half-pictures (1080i); absent on records made before this was looked at. */
  interlaced?: boolean
  /** null: not measured yet. */
  mbps: number | null
  at: number
}

export interface Variant {
  id: number
  /** Ready to show and unique within the channel: "UHD", "RAW", "HD yedek", "Standart". */
  label: string
  /** Folded version words for logic ("uhd", "raw", "50fps"). Never shown. */
  tags: string[]
  /** Failed a moment ago and is skipped for a few minutes: "Şu an açılmıyor". */
  resting: boolean
  /** null until it has been played once: "Henüz ölçülmedi". */
  measured: Measured | null
}

export interface Channel {
  id: string
  /** Ready to show. Screens never tidy names. */
  name: string
  /** What the provider wrote in brackets ("Yalnız Hafta Sonu"); usually "". Goes to the plate sub-line. */
  remark: string
  /** "Almanya" for a channel of another country, else "". */
  country: string
  /** "/img?u=..." or "". */
  logo: string
  groups: string[]
  favorite: boolean
  /** Version id that plays by default. */
  preferred: number
  /** Sorted, default first. */
  variants: Variant[]
}

/** The relay's view of a live stream that is running now. */
export interface LiveStats {
  key: string
  state: 'idle' | 'connecting' | 'live' | 'reconnecting' | 'failed' | 'closed'
  viewers: number
  codec: string | null
  mbps: number
  bufferedSeconds: number
  reconnects: number
  jumps: number
  longestGapSeconds: number
  bytes: number
  sinceMs: number
  error: string | null
}

export type ChannelDetail = Channel & { playing: LiveStats | null }

export interface Movie {
  id: number
  name: string
  year: string
  poster: string
  group: string
  ext: string
  rating: number
  plot: string
  genre: string
  favorite: boolean
  /** Seconds watched so far; 0 when never started. */
  resume: number
}

export interface Series {
  id: number
  name: string
  year: string
  poster: string
  backdrop: string
  group: string
  rating: number
  plot: string
  genre: string
  favorite: boolean
}

export interface Episode {
  id: string
  episode: number
  title: string
  ext: string
  /** Seconds. */
  duration: number
  image: string
  plot: string
  /** "/vod/episode/<id>.<ext>" */
  src: string
  resume: number
}

export interface Season {
  season: number
  episodes: Episode[]
}

export type SeriesDetail = Series & { seasons: Season[] }

export interface Group {
  id: string
  kind: CatalogKind
  name: string
  count: number
  hidden: boolean
  /** A country's channels: shown behind the one "Yurt dışı" entry. */
  abroad: boolean
}

export interface Page<T> {
  total: number
  items: T[]
}

export interface ListQuery {
  group?: string
  offset?: number
  /** Server maximum 500. */
  limit?: number
  favorites?: boolean
}

export interface VodListQuery extends ListQuery {
  sort?: 'added' | 'name'
}

export type SearchChannel = Channel & {
  /** The version the text pointed at (for "trt 1 raw", the RAW one). */
  match: number
  score: number
}

export interface SearchResult {
  query: string
  channels: SearchChannel[]
  movies: Movie[]
  series: Series[]
}

// --- Bugün: the day's sports events (GET /api/today, docs/api.md) ---------------------------

export type TodayState = 'live' | 'soon' | 'later' | 'tomorrow' | 'done'

export interface TodayChannel {
  channelId: string
  name: string
  /** 'guide': the provider's guide names the event on this channel. 'likely': the rights table does. */
  certainty: 'guide' | 'likely'
}

export interface TodayEvent {
  id: string
  kind: 'match' | 'race' | 'tennis' | 'other'
  competition: { key: string; name: string } | null
  /** A race, a tennis match without a pair, or an event of a multi-sport channel. */
  title: string | null
  sides: { home: string; away: string } | null
  round: string | null
  /** ms */
  start: number
  stop: number
  state: TodayState
  /** Starts between 00:00 and 06:00: "gece" goes with the time. */
  night: boolean
  liveMark: 'live' | 'replay' | 'none'
  channels: TodayChannel[]
  /** Rights holders that are not channels in the household's list. */
  notInList: string[]
  /** The channel someone in the house picked for this event. */
  chosen: { channelId: string; name: string } | null
  replay: { start: number; channelId: string; name: string } | null
  /** From the score service, once the event started; null without one, and before the start. */
  score: EventScore | null
}

/**
 * A score as the screens draw it: a match's two numbers, a tennis match's games per set (the last
 * one the set in play), a race's first two and the gap. `state` is the short line beside it, in the
 * screens' own words: "65'", "Devre arası", "3. çeyrek 4:21", "Bitti".
 */
export type EventScore =
  | { kind: 'match'; state: string; home: number; away: number }
  | { kind: 'tennis'; state: string; home: number[]; away: number[] }
  | { kind: 'race'; state: string; first: string; second: string; gap: string }

export interface TodayView {
  /** The Bugün day (06:00 to 06:00 Istanbul time), named by the date it starts on. */
  day: string
  now: number
  tomorrowDate: string
  events: TodayEvent[]
  guide: {
    available: boolean
    fetchedAt: number | null
    error: string | null
    from: number | null
    to: number | null
    holes: Array<{ channelId: string; name: string; from: string; to: string }>
  }
  /** The score service: null when none is on. `at` is its last answer; `error` is set once it has not answered for a while. */
  scores: { source: string; at: number | null; error: string | null } | null
}

/** Someone picked a channel for an event (POST /api/today/<id>/channel). */
export interface TodayChoiceEvent {
  id: string
  chosen: { channelId: string; name: string } | null
}

export interface ContinueItem {
  kind: 'movie' | 'episode'
  id: string
  name: string
  position: number
  duration: number
  /** The server sends null for films. */
  seriesId: number | null
  poster: string
  /** Where to play it from (`/vod/movie/<id>.<ext>`); null when the server cannot tell. */
  src: string | null
}

export interface Home {
  recentChannels: Channel[]
  favoriteChannels: Channel[]
  continueWatching: ContinueItem[]
  newMovies: Movie[]
}

export interface Programme {
  title: string
  description: string
  /** ms timestamps */
  start: number
  end: number
}

// --- playing ----------------------------------------------------------------------------

export interface PlayItem {
  kind: 'live' | 'movie' | 'episode'
  /** Channel id for live; numeric id as text otherwise. */
  id: string
  /** Live: the version asked for. */
  variantId?: number
  name: string
  /** Live: version label. Films: year. Episodes: "S02 B05". */
  label?: string
  logo?: string
  /** Live: "/live/c/<channel>.ts?prefer=<version>". Film, episode: "/vod/<kind>/<id>.<ext>". */
  src: string
  /** Live only: "/hls/c/<channel>/index.m3u8?prefer=<version>" for Safari and iOS. */
  hls?: string
  /** Seconds to start from (films and episodes). */
  position?: number
  seriesId?: number
}

/** A stream as the server names it in `taken` answers and events. */
export interface StreamRef {
  kind: 'live' | 'movie' | 'episode'
  /** Channel id when kind is live. */
  id: string
  entryId?: number
  name: string
}

export interface StreamCheck {
  /** true: another screen took the connection; do not retry. */
  taken: boolean
  holding: HeldStream[]
}

/** What holds the connection, as `stream/check` names it. */
export interface HeldStream extends StreamRef {
  /**
   * A live stream that runs: its viewers attached now other than the requests of the tokens asked about
   * (`s` and `also`) and the server's own readers (the packager); absent when the server does not say.
   */
  others?: number
}

export interface PlayRequest {
  /** Exactly one of query, channelId, movieId, episodeId. */
  query?: string
  channelId?: string
  variantId?: number
  /** With channelId and variantId: make that version the household's choice. */
  remember?: boolean
  movieId?: number
  episodeId?: string
  ext?: string
  name?: string
  label?: string
  seriesId?: number
  position?: number
  /** A device id, or "tv" (default) for the household's television. */
  device?: string
  /** Who asks: the screen's own device id. Left out, the command counts as the voice assistant's. */
  from?: string
  /** false: never start the television app from the server. */
  launch?: boolean
  /** false: the server does not start fetching the channel ahead of the screen (it would take the one connection at once). */
  warm?: boolean
  /**
   * true: the sender plays this very channel itself and hands it over. For a minute the target may
   * move the channel to another version although the sender still watches (docs/api.md, rule 2).
   */
  handover?: boolean
}

export interface PlayResponse {
  ok: true
  playing: PlayItem
  /** null when no such screen has ever registered (the server sends this; api.md shows an object). */
  device: Pick<Device, 'id' | 'name' | 'kind' | 'online'> | null
  /** false: the screen's app is not running; the command waits for it (3 minutes). */
  delivered: boolean
  /** true: the television is off or cannot be started from here. */
  needsLaunch: boolean
  launched: boolean
  app: string
  alternatives: string[]
  ambiguous: boolean
  say: string
}

/** `ApiError.body` of a 404 from POST /api/play: no channel matches the text. */
export interface PlayNotFound {
  ok: false
  /** Turkish, ready to show. */
  error: string
  /** A sentence for the voice assistant. */
  say: string
  /** Channel names that came close. */
  alternatives: string[]
}

export type ControlAction = 'stop' | 'pause' | 'resume' | 'toggle' | 'seek' | 'next' | 'prev' | 'reload'

export interface ControlRequest {
  device?: string
  action: ControlAction
  /** Seconds, for seek. */
  value?: number
  /** Stop only: the sender plays that screen's item itself now ("Telefona al"). */
  take?: true
  from?: string
}

export interface ControlResponse {
  ok: true
  delivered: boolean
  /** The server sends only id and name here. */
  device: Pick<Device, 'id' | 'name'> | null
}

// --- screens (devices) ------------------------------------------------------------------

export type DeviceStatus = 'idle' | 'loading' | 'playing' | 'buffering' | 'paused' | 'error'

export interface PlaybackState {
  status: DeviceStatus
  item: PlayItem | null
  position?: number
  duration?: number
  info?: { width?: number; height?: number; [key: string]: string | number | undefined }
  error?: string
}

export interface Device {
  id: string
  name: string
  kind: DeviceKind
  online: boolean
  seenAt: number
  state: (PlaybackState & { at: number }) | null
}

export interface RegisterResult {
  device: Device
  devices: Device[]
  /** What this screen's play tokens must start with (see stream.ts). Absent on a server that takes any token. */
  key?: string
}

export interface Command {
  id: string
  type: 'play' | ControlAction
  item?: PlayItem
  /** Seconds, for seek. */
  value?: number
  /** Stop only: the sender plays this screen's item itself now ("Telefona al"); a plain "Durdur" has none. */
  take?: true
  at: number
  /** A device id, or "voice" for the voice assistant. */
  from: string
}

export interface HelloEvent {
  device: Device
  devices: Device[]
  /** A play command that arrived while the app was closed: start it now. */
  pending: Command | null
  /** What this screen's play tokens must start with (see stream.ts). */
  key?: string
}

export interface FavoriteEvent {
  kind: CatalogKind
  id: string | number
  on: boolean
}

/** Either side is null when the server cannot name that stream any more (the catalog changed under it). */
export interface TakenEvent {
  lost: StreamRef | null
  by: StreamRef | null
}

/** Every event of GET /api/events, by `event:` name. */
export interface ServerEvents {
  hello: HelloEvent
  command: Command
  devices: Device[]
  favorites: FavoriteEvent
  catalog: Counts
  taken: TakenEvent
  today: TodayChoiceEvent
}

// --- the television app -----------------------------------------------------------------

export interface TvJobStep {
  id: 'reach' | 'key' | 'package' | 'install' | 'session' | 'launch'
  /** Turkish, ready to show. */
  label: string
  state: 'waiting' | 'running' | 'done' | 'failed' | 'skipped'
  detail?: string
}

export interface TvJob {
  id: string
  host: string
  state: 'running' | 'done' | 'failed'
  /** Turkish: what to do. */
  error: string | null
  startedAt: number
  endedAt: number | null
  steps: TvJobStep[]
}

export interface TvInstalled {
  host: string
  installedAt: number
  addresses: string[]
  shellVersion: string
  /** null: the daily renewal could not be set up. */
  renewal: { at: number; hoursLeft: number; error: string | null } | null
}

export interface TvInfo {
  appId: string
  /** false: this server cannot install; nothing the owner can fix from the page. */
  toolsAvailable: boolean
  shellVersion: string
  addresses: string[]
  installed: TvInstalled | null
  job: TvJob | null
}

export interface TvScanResult {
  found: Array<{ host: string; developerMode: boolean }>
}

// --- stream health ----------------------------------------------------------------------

export interface RelayStatus {
  /** Who has the provider connection: "live:<version>", "vod:movie:<id>". */
  holding: string[]
  live: Array<LiveStats & { name: string }>
  vod: unknown | null
  hls: unknown[]
  resting: Array<{ entryId: number; reason: string; seconds: number }>
  account: Account | null
}
