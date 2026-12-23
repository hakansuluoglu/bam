// Diziler: the episodes the household was in the middle of, Listem, the newest series and the
// categories as the server lists them; a series' page with its seasons and episodes. Every episode
// has "TV'de aç"; one this browser can open is also watched here with a tap of its name.
import { useCallback, useEffect, useRef, useState } from 'react'
import { playhead, runningTime } from '../../../shared/format'
import { containerName, playableHere } from '../../../shared/playable'
import type { ContinueItem, Episode, Group, Season, Series, SeriesDetail } from '../../../shared/types'
import { api, nav, player, playEpisodeHere, session, useOnAir, useServerEvent, video, words, type AppScreenProps } from '../../core'
import { Button, GroupRow, ListHead, ListNote, TvButton } from '../../ui'
import {
  ContinueRow, Facts, LibraryHead, cannotOpen, ListSwitch, LoadError, PagedList, Poster, SeriesRowWithPoster, ratingText, takeEpisodeToShow, useKept,
  useListChanges, useScrollMemory,
} from '../films/library'
import '../films/films.css'
import './series.css'

const PINNED: Record<string, string> = { list: 'Listem', new: 'Yeni eklenenler' }

function seriesCount(n: number): string {
  return `${n} dizi`
}

function loadGroups(): Promise<Group[]> {
  return api.groups('series')
}

function loadHome() {
  return api.home()
}

// --- the tab's first page ----------------------------------------------------------------------------------

function SeriesRoot() {
  const groups = useKept('series-groups', loadGroups)
  const home = useKept('home', loadHome)
  useServerEvent('catalog', groups.reload)
  const open = (group: string) => nav.go('series', { group })
  const half = home.data ? home.data.continueWatching.filter((item) => item.kind === 'episode' && item.seriesId !== null) : []
  useScrollMemory('series:root', !!groups.data)
  return (
    <div className="lib lib--root">
      {half.length ? (
        <>
          <ListHead>Kaldığın yerden</ListHead>
          <div className="lib-rows">
            {half.map((item) => (
              <ContinueRow key={item.id} item={item} />
            ))}
          </div>
          <ListHead>Kategoriler</ListHead>
        </>
      ) : null}
      <GroupRow name="Listem" onClick={() => open('list')} />
      <GroupRow name="Yeni eklenenler" onClick={() => open('new')} />
      {groups.data ? (
        groups.data.map((group) => <GroupRow key={group.id} name={group.name} meta={seriesCount(group.count)} onClick={() => open(group.id)} />)
      ) : groups.error ? (
        <LoadError error={groups.error} onRetry={groups.reload} />
      ) : null}
    </div>
  )
}

// --- a category -------------------------------------------------------------------------------------------

function loaderFor(group: string) {
  return (offset: number, limit: number) =>
    group === 'list'
      ? api.series({ favorites: true, offset, limit })
      : group === 'new'
        ? api.series({ sort: 'added', offset, limit })
        : api.series({ group, offset, limit })
}

function Category({ group }: { group: string }) {
  const groups = useKept('series-groups', loadGroups)
  const changes = useListChanges()
  const [total, setTotal] = useState<number | null>(null)
  const known = groups.data ? groups.data.filter((g) => g.id === group)[0] : null
  const title = PINNED[group] ?? (known ? known.name : '')
  const hide = group === 'list' ? (series: Series) => changes[`series:${series.id}`] === false : undefined
  const onTotal = useCallback((n: number) => setTotal(n), [])
  return (
    <div className="lib">
      <LibraryHead title={title} meta={total !== null && group !== 'list' ? seriesCount(total) : undefined} onBack={() => nav.up('series')} />
      <PagedList<Series>
        listKey={`series:${group}`}
        load={loaderFor(group)}
        hide={hide}
        onTotal={onTotal}
        row={(series) => <SeriesRowWithPoster series={series} group={group} />}
        empty={<ListNote>{group === 'list' ? 'Listende dizi yok. Bir dizinin sayfasında "Listeme ekle"ye dokun.' : 'Bu kategoride dizi yok.'}</ListNote>}
      />
    </div>
  )
}

// --- a series ---------------------------------------------------------------------------------------------

function episodeCount(seasons: Season[]): string {
  let n = 0
  for (const season of seasons) n += season.episodes.length
  const parts = [seasons.length > 1 ? `${seasons.length} sezon` : '', n ? `${n} bölüm` : '']
  return parts.filter(Boolean).join(', ')
}

interface Pick {
  episode: Episode
  season: number
}

function find(detail: SeriesDetail, episodeId: string | null): Pick | null {
  if (!episodeId) return null
  for (const season of detail.seasons) for (const episode of season.episodes) if (episode.id === episodeId) return { episode, season: season.season }
  return null
}

/**
 * The episode the band offers: the one the household was in the middle of (the home list knows the
 * latest), else the last one with a saved place, else the very first.
 */
function nextOf(detail: SeriesDetail, half: ContinueItem[] | null, focus: string | null): Pick | null {
  const latest = half ? half.filter((item) => item.kind === 'episode' && item.seriesId === detail.id)[0] : null
  const known = find(detail, focus) ?? find(detail, latest ? latest.id : null)
  if (known) return known
  let saved: Pick | null = null
  for (const season of detail.seasons) for (const episode of season.episodes) if (episode.resume > 30) saved = { episode, season: season.season }
  if (saved) return saved
  const first = detail.seasons[0]
  return first && first.episodes[0] ? { episode: first.episodes[0], season: first.season } : null
}

/** Where to start an episode: today's home list wins over the position the series came with. */
function resumeOf(pick: Pick, half: ContinueItem[] | null): number {
  const item = half ? half.filter((entry) => entry.kind === 'episode' && entry.id === pick.episode.id)[0] : null
  if (item) return item.position
  return pick.episode.resume > 30 ? pick.episode.resume : 0
}

function SeriesPage({ id, group, season }: { id: number; group?: string; season?: number }) {
  const detail = useKept(`series:${id}`, () => api.seriesDetail(id))
  const home = useKept('home', loadHome)
  const back = () => nav.up('series', group ? { group } : {})
  const [focus] = useState(takeEpisodeToShow)
  if (!detail.data) {
    return (
      <div className="lib">
        <LibraryHead title="" onBack={back} />
        {detail.error ? <LoadError error={detail.error} onRetry={detail.reload} /> : <ListNote>Yükleniyor</ListNote>}
      </div>
    )
  }
  const data = detail.data
  const half = home.data ? home.data.continueWatching : null
  const next = nextOf(data, half, focus)
  const focused = find(data, focus)
  const wanted = season ?? (focused ? focused.season : next ? next.season : null)
  const shown = data.seasons.filter((s) => s.season === wanted)[0] ?? data.seasons[0] ?? null
  const pick = (n: number) => nav.replace('series', group ? { series: String(id), group, season: String(n) } : { series: String(id), season: String(n) })
  return (
    <div className="lib film series">
      <LibraryHead title="" onBack={back} />
      <h1 className="film-title">{data.name}</h1>
      <Facts className="film-facts" parts={[data.year, ratingText(data.rating), episodeCount(data.seasons), data.genre]} />
      <Band series={data} next={next} resume={next ? resumeOf(next, half) : 0} />
      <ListSwitch kind="series" item={data} />
      {data.plot ? <Plot text={data.plot} /> : null}
      {!shown ? (
        <ListNote>Bu dizinin bölümleri henüz gelmedi.</ListNote>
      ) : (
        <>
          {data.seasons.length > 1 ? (
            <div className="series-seasons" role="tablist" aria-label="Sezonlar">
              {data.seasons.map((s) => (
                <button
                  key={s.season}
                  type="button"
                  role="tab"
                  aria-selected={s.season === shown.season}
                  className={s.season === shown.season ? 'series-season series-season--on' : 'series-season'}
                  onClick={() => pick(s.season)}
                >
                  {`${s.season}. sezon`}
                </button>
              ))}
            </div>
          ) : (
            <ListHead>{`${shown.season}. sezon`}</ListHead>
          )}
          <Episodes series={data} season={shown} focus={focus} half={half} />
        </>
      )}
    </div>
  )
}

/** The poster on the band and the one episode to start: where the household stopped, or the first. */
function Band({ series, next, resume }: { series: SeriesDetail; next: Pick | null; resume: number }) {
  const onAir = useOnAir()
  const other = onAir && !onAir.here ? onAir : null
  const show = { id: series.id, name: series.name, poster: series.poster }
  const playable = !!next && playableHere(next.episode.ext, video)
  return (
    <div className="film-band">
      <Poster src={series.poster} title={series.name} seed={series.id} size="page" />
      {next ? (
        <div className="film-acts">
          {playable && other ? <p className="film-line">{words.rule(other.device, false, session.kind)}</p> : null}
          <p className="film-where">
            {`${next.season}. sezon, ${next.episode.episode}. bölüm`}
            {resume ? <span className="film-where-at">{`Kaldığın yer ${playhead(resume)}`}</span> : null}
          </p>
          {playable ? (
            <Button
              kind="line"
              className="film-btn"
              onClick={() => {
                playEpisodeHere(next.episode, show, next.season, resume)
                // The line above has said who has the connection: the tap is the decision.
                if (other) player.restart()
              }}
            >
              {resume ? 'Kaldığın yerden izle' : session.kind === 'phone' ? 'Bu telefonda izle' : 'Bu bilgisayarda izle'}
            </Button>
          ) : (
            <p className="film-line">
              Bu bölüm yalnızca televizyonda açılır.
              <span className="film-line-why">{cannotOpen(session.kind, containerName(next.episode.ext))}</span>
            </p>
          )}
          <TvButton
            className="film-btn"
            target={resume ? { episode: next.episode, series: show, season: next.season, position: resume } : { episode: next.episode, series: show, season: next.season }}
          />
        </div>
      ) : null}
    </div>
  )
}

/** A long plot would push the episodes off the screen: three lines, and the rest on a tap. */
function Plot({ text }: { text: string }) {
  const [open, setOpen] = useState(false)
  const long = text.length > 160
  return (
    <>
      <p className={open || !long ? 'film-plot' : 'film-plot film-plot--short'}>{text}</p>
      {long && !open ? (
        <button type="button" className="film-more" onClick={() => setOpen(true)}>
          Devamını oku
        </button>
      ) : null}
    </>
  )
}

function Episodes({ series, season, focus, half }: { series: SeriesDetail; season: Season; focus: string | null; half: ContinueItem[] | null }) {
  const onAir = useOnAir()
  const other = onAir && !onAir.here ? onAir : null
  const anyHere = season.episodes.some((e) => playableHere(e.ext, video))
  return (
    <>
      {anyHere ? null : <p className="series-line">Bu sezonun bölümleri yalnızca televizyonda açılır.</p>}
      <div className="lib-rows series-episodes">
        {season.episodes.map((episode) => (
          <EpisodeRow
            key={episode.id}
            episode={episode}
            series={series}
            season={season.season}
            resume={resumeOf({ episode, season: season.season }, half)}
            confirmed={!!other}
            focus={episode.id === focus}
          />
        ))}
      </div>
    </>
  )
}

interface EpisodeRowProps {
  episode: Episode
  series: SeriesDetail
  season: number
  resume: number
  /** Someone else has the connection and the band has said so: a tap here is the decision. */
  confirmed: boolean
  focus: boolean
}

function EpisodeRow({ episode, series, season, resume, confirmed, focus }: EpisodeRowProps) {
  const row = useRef<HTMLDivElement | null>(null)
  const playable = playableHere(episode.ext, video)
  const show = { id: series.id, name: series.name, poster: series.poster }
  useEffect(() => {
    if (focus && row.current && typeof row.current.scrollIntoView === 'function') row.current.scrollIntoView({ block: 'center' })
  }, [focus])
  // Providers often title an episode "3. Bölüm": the row already says that.
  const plain = (text: string) => text.toLocaleLowerCase('tr').replace(/[^0-9a-zçğıöşü]/g, '')
  const title = episode.title && episode.title !== series.name && plain(episode.title) !== plain(`${episode.episode}. bölüm`) && plain(episode.title) !== String(episode.episode) ? episode.title : ''
  const facts = [title, runningTime(episode.duration), resume ? `Kaldığın yer ${playhead(resume)}` : '', playable ? '' : 'Yalnızca televizyonda']
  const text = (
    <span className="lib-row-text">
      <span className="lib-row-name">{`${episode.episode}. bölüm`}</span>
      <Facts className="lib-row-sub" parts={facts} />
    </span>
  )
  return (
    <div ref={row} className={focus ? 'series-ep series-ep--focus' : 'series-ep'} data-key={`episode:${episode.id}`}>
      {playable ? (
        <button
          type="button"
          className="series-ep-main"
          aria-label={`${episode.episode}. bölüm, ${session.kind === 'phone' ? 'bu telefonda' : 'bu bilgisayarda'} izle`}
          onClick={() => {
            playEpisodeHere(episode, show, season, resume)
            if (confirmed) player.restart()
          }}
        >
          {text}
        </button>
      ) : (
        <div className="series-ep-main">{text}</div>
      )}
      <TvButton target={resume ? { episode, series: show, season, position: resume } : { episode, series: show, season }} />
    </div>
  )
}

export function SeriesScreen({ params }: AppScreenProps<'series'>) {
  const id = params.series ? Number(params.series) : 0
  if (id > 0) return <SeriesPage key={id} id={id} group={params.group} season={params.season ? Number(params.season) : undefined} />
  if (params.group) return <Category key={params.group} group={params.group} />
  return <SeriesRoot />
}
