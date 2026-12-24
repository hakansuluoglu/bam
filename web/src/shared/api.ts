// One function for every endpoint in docs/api.md. No state, no caching: screens decide what to keep.
import { get, post, type RequestOptions } from './http'
import type {
  CatalogKind, Channel, ChannelDetail, ControlRequest, ControlResponse, Device, Group, Home, ListQuery, Movie, Page,
  PlaybackState, PlayRequest, PlayResponse, Programme, RegisterResult, RelayStatus, SearchResult, Series, SeriesDetail,
  ServerSettings, SourceResult, Status, StreamCheck, SyncResult, TodayView, TvInfo, TvJob, TvScanResult, VodListQuery, DeviceKind,
} from './types'

export const api = {
  // --- setup and status ---
  status: (): Promise<Status> => get('/api/status'),
  /** Checks and saves the playlist link, then fetches the catalog (2 to 10 s). 422: `ApiError.message` is the reason to show. */
  setSource: (url: string): Promise<SourceResult> => post('/api/source', { url }, { timeout: 90000 }),
  sync: (): Promise<SyncResult> => post('/api/sync', {}, { timeout: 90000 }),
  saveSettings: (patch: Partial<ServerSettings>): Promise<{ ok: true; settings: ServerSettings }> => post('/api/settings', patch),

  // --- catalog ---
  groups: (kind: CatalogKind): Promise<Group[]> => get<{ groups: Group[] }>('/api/groups', { kind }).then((r) => r.groups),
  /** Without `group`: all channels. `favorites`: the household's favourites in their order. */
  channels: (query: ListQuery = {}): Promise<Page<Channel>> =>
    get('/api/channels', { group: query.group, offset: query.offset, limit: query.limit, favorites: query.favorites }),
  channel: (id: string): Promise<ChannelDetail> => get(`/api/channels/${encodeURIComponent(id)}`),
  movies: (query: VodListQuery = {}): Promise<Page<Movie>> =>
    get('/api/movies', { group: query.group, offset: query.offset, limit: query.limit, sort: query.sort, favorites: query.favorites }),
  series: (query: VodListQuery = {}): Promise<Page<Series>> =>
    get('/api/series', { group: query.group, offset: query.offset, limit: query.limit, sort: query.sort, favorites: query.favorites }),
  /** Seasons and episodes come from the provider on first use: allow a few seconds. */
  seriesDetail: (id: number): Promise<SeriesDetail> => get(`/api/series/${id}`, undefined, { timeout: 30000 }),
  /** Fast enough for every keystroke. Under 2 characters the answer is empty. */
  search: (q: string, limit = 12): Promise<SearchResult> => get('/api/search', { q, limit }),
  home: (): Promise<Home> => get('/api/home'),
  /** Empty for most channels: guide data is a bonus. */
  epg: (variantId: number): Promise<Programme[]> =>
    get<{ programmes: Programme[] }>(`/api/epg/${variantId}`).then((r) => r.programmes || []),
  /** Toggles when `on` is left out. Every connected screen gets a `favorites` event. */
  setFavorite: (kind: CatalogKind, id: string | number, on?: boolean): Promise<{ ok: true; on: boolean }> =>
    post('/api/favorites', on === undefined ? { kind, id } : { kind, id, on }),
  setPreferred: (channelId: string, variantId: number): Promise<{ ok: true; channel: Channel }> =>
    post('/api/preferred', { channelId, variantId }),

  // --- Bugün ---
  /** Today's and tomorrow's sports events. The first request of a run waits for the provider's guide: allow a few seconds. */
  today: (): Promise<TodayView> => get('/api/today', undefined, { timeout: 30000 }),
  /** The household's channel for an event (any channel of the list); null forgets it. Every connected screen gets a `today` event. */
  chooseTodayChannel: (id: string, channelId: string | null): Promise<{ ok: true; id: string; chosen: { channelId: string; name: string } | null }> =>
    post(`/api/today/${encodeURIComponent(id)}/channel`, { channelId }),

  // --- playing on a screen ---
  /** "Play this on that screen." Screens pass their device id as `from` (Session.play does it for you). */
  play: (body: PlayRequest): Promise<PlayResponse> => post('/api/play', body, { timeout: 20000 }),
  control: (body: ControlRequest): Promise<ControlResponse> => post('/api/control', body),
  /** `also`: an earlier token of this screen whose request may still be open at the server; `others` leaves it out too. */
  streamCheck: (token: string, also?: string): Promise<StreamCheck> => get('/api/stream/check', also ? { s: token, also } : { s: token }),

  // --- screens (devices) ---
  registerDevice: (body: { id?: string; kind: DeviceKind; name?: string }): Promise<RegisterResult> =>
    post('/api/devices/register', body),
  devices: (): Promise<Device[]> => get<{ devices: Device[] }>('/api/devices').then((r) => r.devices),
  reportState: (deviceId: string, state: PlaybackState, options?: RequestOptions): Promise<{ ok: true }> =>
    post(`/api/devices/${encodeURIComponent(deviceId)}/state`, state, options),
  /** "The play command arrived": the server stops trying to start the television app for it. */
  ackCommand: (deviceId: string, commandId: string): Promise<{ ok: true }> =>
    post(`/api/devices/${encodeURIComponent(deviceId)}/ack`, { command: commandId }),

  // --- the television app ---
  tv: (): Promise<TvInfo> => get('/api/tv'),
  tvScan: (): Promise<TvScanResult> => post('/api/tv/scan'),
  /** 202: poll `tv()` every second and show `job.steps`. 409 (an ApiError, not "taken"): home address unknown. */
  tvInstall: (host: string, passphrase: string): Promise<{ job: TvJob }> => post('/api/tv/install', { host, passphrase }),
  tvRenew: (): Promise<TvInfo> => post('/api/tv/renew', {}, { timeout: 60000 }),

  // --- stream health ---
  relayStatus: (): Promise<RelayStatus> => get('/api/relay/status'),
}

export type Api = typeof api
