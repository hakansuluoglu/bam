// The films screen (DESIGN.md 6.9): the poster wall over the server's film lists. Tamam plays the
// film through the player, from where the household stopped when it stopped somewhere.
import { runningTime } from '../../../shared/format'
import type { Movie } from '../../../shared/types'
import { nav, player, type ScreenProps } from '../../app'
import { libraryCopy } from './copy'
import { films, genres, type Library } from './library'
import { Wall, type Description } from './wall'

/** Where a started film stands: position, and duration when the player reported one. */
export function resumeOf(library: Library<Movie>, movie: Movie): { position: number; duration: number } | null {
  const progress = library.progress('movie', movie.id)
  if (progress && progress.position > 0) return progress
  // Older than the server's continue-watching list: the position is known, the length is not.
  return movie.resume > 30 ? { position: movie.resume, duration: 0 } : null
}

function describe(movie: Movie): Description {
  const resume = resumeOf(films, movie)
  // The plate carries year and running time, as drawn; what is left goes to the facts row, where
  // it has room ("1 sa 50 dk kaldı" does not fit beside the year under a 216 px poster).
  const line: string[] = []
  if (movie.year) line.push(movie.year)
  if (resume && resume.duration > 0) line.push(runningTime(resume.duration))
  const facts = genres(movie.genre)
  const groups = films.cachedGroups()
  const group = groups ? groups.filter((g) => g.id === movie.group)[0] : undefined
  if (/(^|\s)4K(\s|$)/i.test(movie.name) || (group && /(^|\s)4K(\s|$)/i.test(group.name))) facts.push('4K')
  if (movie.rating > 0) facts.push(libraryCopy.rating(movie.rating))
  if (resume && resume.duration > resume.position) facts.push(libraryCopy.left(resume.duration - resume.position))
  return { line, facts, plot: movie.plot, okHint: resume ? libraryCopy.resume : libraryCopy.watch }
}

export function FilmsScreen({ params }: ScreenProps<'films'>) {
  return (
    <Wall
      library={films}
      startKey={params.groupId}
      startId={params.movieId}
      describe={describe}
      categoryHint={libraryCopy.films}
      onOpen={(movie, key) => {
        const resume = resumeOf(films, movie)
        player.playMovie(movie, { position: resume ? resume.position : 0 })
        nav.remember('films', { groupId: key, movieId: movie.id })
        // The "bam": the plate gives under the press, then the picture cuts in.
        setTimeout(() => nav.go('player'), 90)
      }}
    />
  )
}
