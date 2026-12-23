// Search across channels, films and series, under the plate and the field the shell draws. Instant:
// the server is asked on every keystroke from two characters on, the last answer stays on screen
// until the next one arrives, and every row can be played here or sent to the television at once.
import { useEffect, useState } from 'react'
import type { SearchChannel, SearchResult } from '../../../shared/types'
import { api, session, useLoad, words, type AppScreenProps } from '../../core'
import { ChannelRow, ListNote, MovieRow, SeriesRow } from '../../ui'

/** Waits this long after a keystroke before asking, so a fast typist does not fire one request per letter. */
const SETTLE_MS = 90

/**
 * The version the text named, when it named one ("trt 1 4k"). The server's `match` is the entry the
 * text matched best, which for "trt 1" may be any version; only a named one should override the
 * household's choice.
 */
function namedVersion(query: string, channel: SearchChannel): number | undefined {
  const variant = channel.variants.filter((v) => v.id === channel.match)[0]
  if (!variant || !variant.tags.length) return undefined
  const words = query.toLocaleLowerCase('tr').split(/\s+/).filter(Boolean)
  const compact = words.join('')
  for (const tag of variant.tags) {
    if (words.indexOf(tag) >= 0) return variant.id
    if (/\d/.test(tag) && compact.indexOf(tag) >= 0) return variant.id
  }
  return undefined
}

function isEmpty(result: SearchResult): boolean {
  return !result.channels.length && !result.movies.length && !result.series.length
}

export function SearchScreen({ params }: AppScreenProps<'search'>) {
  const query = (params.q ?? '').trim()
  const [asked, setAsked] = useState(query)
  useEffect(() => {
    if (query === asked) return
    const timer = setTimeout(() => setAsked(query), query.length < asked.length ? 0 : SETTLE_MS)
    return () => clearTimeout(timer)
  }, [query, asked])
  const result = useLoad<SearchResult | null>(() => (asked.length >= 2 ? api.search(asked, 12) : Promise.resolve(null)), [asked])

  if (query.length < 2) return <ListNote>{words.searchHint(session.kind)}</ListNote>
  const data = result.data
  if (!data) return result.error ? <ListNote>{result.error.message}</ListNote> : null
  if (isEmpty(data)) return result.loading || asked !== query ? null : <ListNote>{words.noResults(query)}</ListNote>
  return (
    <div className="search" aria-busy={result.loading || asked !== query ? true : undefined}>
      {data.channels.map((channel) => (
        <ChannelRow key={channel.id} channel={channel} variantId={namedVersion(data.query, channel)} />
      ))}
      {data.movies.map((movie) => (
        <MovieRow key={`m${movie.id}`} movie={movie} />
      ))}
      {data.series.map((series) => (
        <SeriesRow key={`s${series.id}`} series={series} />
      ))}
    </div>
  )
}
