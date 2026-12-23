// The series screen: the same poster wall as the films, and Tamam on a series opens its page
// (seasons and episodes) in place. Geri on the page returns to the wall on that series.
//
// The wall, the poster and the lists live in ../films and are imported from there: films and
// series browse with one component, so a change to the wall reaches both screens.
import { useRef, useState } from 'react'
import type { Series } from '../../../shared/types'
import type { ScreenProps } from '../../app'
import { libraryCopy } from '../films/copy'
import { ADDED, genres, series } from '../films/library'
import { Wall, type Description } from '../films/wall'
import { SeriesPage } from './page'

/** The episode the household is in the middle of, from the server's continue-watching list. */
function inProgress(item: Series): { position: number; duration: number } | null {
  for (const entry of series.resumeItems) {
    if (entry.kind === 'episode' && entry.seriesId === item.id) return { position: entry.position, duration: entry.duration }
  }
  return null
}

function describe(item: Series): Description {
  const line: string[] = []
  if (item.year) line.push(item.year)
  const facts = genres(item.genre)
  if (item.rating > 0) facts.push(libraryCopy.rating(item.rating))
  const progress = inProgress(item)
  if (progress && progress.duration > progress.position) facts.push(libraryCopy.left(progress.duration - progress.position))
  return { line, facts, plot: item.plot, okHint: libraryCopy.episodes }
}

export function SeriesScreen({ params }: ScreenProps<'series'>) {
  const [open, setOpen] = useState<{ id: number; key: string } | null>(
    params.seriesId ? { id: params.seriesId, key: params.groupId || (series.lastPlace ? series.lastPlace.key : ADDED) } : null,
  )
  /** The series the page was opened on, so the wall comes back on it. */
  const back = useRef<{ id: number; key: string } | null>(null)
  const opening = useRef<ReturnType<typeof setTimeout> | null>(null)

  if (open) {
    return (
      <SeriesPage
        key={open.id}
        seriesId={open.id}
        groupKey={open.key}
        startEpisode={params.seriesId === open.id ? params.episodeId : undefined}
        onClose={() => {
          back.current = open
          setOpen(null)
        }}
      />
    )
  }
  const returning = back.current
  return (
    <Wall
      library={series}
      startKey={returning ? returning.key : params.groupId}
      startId={returning ? returning.id : params.seriesId}
      describe={describe}
      categoryHint={libraryCopy.series}
      onOpen={(item, key) => {
        // The plate gives under the press first, then the page opens.
        if (opening.current) clearTimeout(opening.current)
        opening.current = setTimeout(() => setOpen({ id: item.id, key }), 90)
      }}
    />
  )
}
