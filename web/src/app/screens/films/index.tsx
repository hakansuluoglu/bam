// Filmler: what the household was watching, Listem, the newest films and the categories as the
// server lists them; inside a category a long list with posters; a film's own page with its plot,
// year and rating and the honest way to watch it. A film this browser cannot open (most real films
// are MKV) gets "TV'de aç" as its main action and one line saying why, never a broken player.
import { useCallback, useState } from 'react'
import { playhead } from '../../../shared/format'
import { containerName, playableHere } from '../../../shared/playable'
import type { ContinueItem, Group, Movie } from '../../../shared/types'
import { api, nav, player, playMovieHere, session, useOnAir, useServerEvent, video, words, type AppScreenProps } from '../../core'
import { Button, GroupRow, ListHead, ListNote, TvButton } from '../../ui'
import {
  ContinueRow, Facts, FilmRow, cannotOpen, LibraryHead, ListSwitch, LoadError, PagedList, Poster, findMovie, ratingText, rememberMovies,
  rememberedMovie, useKept, useListChanges, useScrollMemory,
} from './library'
import './films.css'

const PINNED: Record<string, string> = { list: 'Listem', new: 'Yeni eklenenler' }

/** Names a film page may need before the film itself is found: the half-watched rows know only the name. */
const knownNames = new Map<number, string>()

function filmCount(n: number): string {
  return `${n} film`
}

function loadGroups(): Promise<Group[]> {
  return api.groups('movie')
}

function loadHome() {
  return api.home()
}

// --- the tab's first page ----------------------------------------------------------------------------------

function FilmsRoot() {
  const groups = useKept('movie-groups', loadGroups)
  const home = useKept('home', loadHome)
  useServerEvent('catalog', groups.reload)
  const open = (group: string) => nav.go('films', { group })
  const half = home.data ? home.data.continueWatching.filter((item) => item.kind === 'movie') : []
  for (const item of half) knownNames.set(Number(item.id), item.name)
  useScrollMemory('films:root', !!groups.data)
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
        groups.data.map((group) => <GroupRow key={group.id} name={group.name} meta={filmCount(group.count)} onClick={() => open(group.id)} />)
      ) : groups.error ? (
        <LoadError error={groups.error} onRetry={groups.reload} />
      ) : null}
    </div>
  )
}

// --- a category -------------------------------------------------------------------------------------------

function loaderFor(group: string) {
  return (offset: number, limit: number) => {
    const asked =
      group === 'list'
        ? api.movies({ favorites: true, offset, limit })
        : group === 'new'
          ? api.movies({ sort: 'added', offset, limit })
          : api.movies({ group, offset, limit })
    return asked.then((page) => {
      rememberMovies(page.items)
      return page
    })
  }
}

function Category({ group }: { group: string }) {
  const groups = useKept('movie-groups', loadGroups)
  const changes = useListChanges()
  const [total, setTotal] = useState<number | null>(null)
  const known = groups.data ? groups.data.filter((g) => g.id === group)[0] : null
  const title = PINNED[group] ?? (known ? known.name : '')
  const hide = group === 'list' ? (movie: Movie) => changes[`movie:${movie.id}`] === false : undefined
  const onTotal = useCallback((n: number) => setTotal(n), [])
  return (
    <div className="lib">
      <LibraryHead title={title} meta={total !== null && group !== 'list' ? filmCount(total) : undefined} onBack={() => nav.up('films')} />
      <PagedList<Movie>
        listKey={`movie:${group}`}
        load={loaderFor(group)}
        hide={hide}
        onTotal={onTotal}
        row={(movie) => <FilmRow movie={movie} group={group} />}
        empty={<ListNote>{group === 'list' ? 'Listende film yok. Bir filmin sayfasında "Listeme ekle"ye dokun.' : 'Bu kategoride film yok.'}</ListNote>}
      />
    </div>
  )
}

// --- a film -----------------------------------------------------------------------------------------------

/** Where the household stopped: today's home list wins over the position the film was listed with. */
function resumeOf(movie: Movie, half: ContinueItem[] | null): number {
  const item = half ? half.filter((entry) => entry.kind === 'movie' && Number(entry.id) === movie.id)[0] : null
  if (item) return item.position
  return movie.resume > 30 ? movie.resume : 0
}

function FilmPage({ id, group }: { id: number; group?: string }) {
  const remembered = rememberedMovie(id)
  const name = knownNames.get(id) ?? (remembered ? remembered.name : '')
  const found = useKept(`movie:${id}`, () => findMovie(id, { group: group && !PINNED[group] ? group : undefined, name }))
  const home = useKept('home', loadHome)
  const movie = found.data ?? remembered
  const back = () => nav.up('films', group ? { group } : {})

  if (!movie) {
    return (
      <div className="lib">
        <LibraryHead title={name} onBack={back} />
        {found.error ? (
          <LoadError error={found.error} onRetry={found.reload} />
        ) : found.done ? (
          <ListNote>Bu film artık listede yok.</ListNote>
        ) : (
          <ListNote>Yükleniyor</ListNote>
        )}
      </div>
    )
  }
  return <Film movie={movie} resume={resumeOf(movie, home.data ? home.data.continueWatching : null)} onBack={back} />
}

function Film({ movie, resume, onBack }: { movie: Movie; resume: number; onBack: () => void }) {
  const onAir = useOnAir()
  const playable = playableHere(movie.ext, video)
  const other = onAir && !onAir.here ? onAir : null
  const target = resume ? { movie, position: resume } : { movie }
  // Once the line above the buttons has said who has the connection, the tap is the decision: the player does not ask again.
  const watch = (position: number) => {
    playMovieHere(movie, position)
    if (other) player.restart()
  }
  return (
    <div className="lib film">
      <LibraryHead title="" onBack={onBack} />
      <h1 className="film-title">{movie.name}</h1>
      <Facts className="film-facts" parts={[movie.year, ratingText(movie.rating), movie.genre]} />
      <div className="film-band">
        <Poster src={movie.poster} title={movie.name} seed={movie.id} size="page" />
        <div className="film-acts">
          {playable ? (
            <>
              {other ? <p className="film-line">{words.rule(other.device, false, session.kind)}</p> : null}
              {resume ? <p className="film-where">Kaldığın yer {playhead(resume)}</p> : null}
              {resume ? (
                <>
                  <Button kind="line" className="film-btn" onClick={() => watch(resume)}>
                    Kaldığın yerden izle
                  </Button>
                  <Button kind="line" className="film-btn" onClick={() => watch(0)}>
                    Baştan izle
                  </Button>
                </>
              ) : (
                <Button kind="line" className="film-btn" onClick={() => watch(0)}>
                  {session.kind === 'phone' ? 'Bu telefonda izle' : 'Bu bilgisayarda izle'}
                </Button>
              )}
              <TvButton className="film-btn" target={target} />
            </>
          ) : (
            <>
              <p className="film-line">
                Bu film yalnızca televizyonda açılır.
                <span className="film-line-why">{cannotOpen(session.kind, containerName(movie.ext))}</span>
              </p>
              {resume ? <p className="film-where">Kaldığın yer {playhead(resume)}</p> : null}
              <TvButton className="film-btn" target={target} />
            </>
          )}
        </div>
      </div>
      <ListSwitch kind="movie" item={movie} />
      {movie.plot ? <p className="film-plot">{movie.plot}</p> : null}
    </div>
  )
}

export function FilmsScreen({ params }: AppScreenProps<'films'>) {
  const film = params.film ? Number(params.film) : 0
  if (film > 0) return <FilmPage key={film} id={film} group={params.group} />
  if (params.group) return <Category key={params.group} group={params.group} />
  return <FilmsRoot />
}
