// Kanallar's search results (SPEC 5), under the field the shell draws: Maçlar, Kanallar, Filmler,
// Diziler, then the hint. Instant: the server is asked on every keystroke from two characters on and
// the last answer stays on screen until the next one arrives. Matches are today's and tomorrow's
// events (GET /api/today, read once) whose team, player or title the text names, found here.
import { useEffect, useState } from 'react'
import type { SearchChannel, SearchResult } from '../../../shared/types'
import { api, findEvents, session, useLoad, useToday, words } from '../../core'
import { ChannelRow, FoundEvent, ListHead, ListNote, MovieRow, SeriesRow } from '../../ui'

/** Waits this long after a keystroke before asking, so a fast typist does not fire one request per letter. */
const SETTLE_MS = 90
/** At most this many matches: a busy evening has a dozen events, a search names one or two. */
const MATCHES = 6

/**
 * The version the text named, when it named one ("trt 1 4k"). The server's `match` is the entry the
 * text matched best, which for "trt 1" may be any version; only a named one should override the
 * household's choice.
 */
function namedVersion(query: string, channel: SearchChannel): number | undefined {
  const variant = channel.variants.filter((v) => v.id === channel.match)[0]
  if (!variant || !variant.tags.length) return undefined
  const said = query.toLocaleLowerCase('tr').split(/\s+/).filter(Boolean)
  const compact = said.join('')
  for (const tag of variant.tags) {
    if (said.indexOf(tag) >= 0) return variant.id
    if (/\d/.test(tag) && compact.indexOf(tag) >= 0) return variant.id
  }
  return undefined
}

export function SearchResults({ query }: { query: string }) {
  const [asked, setAsked] = useState(query)
  useEffect(() => {
    if (query === asked) return
    const timer = setTimeout(() => setAsked(query), query.length < asked.length ? 0 : SETTLE_MS)
    return () => clearTimeout(timer)
  }, [query, asked])
  const result = useLoad<SearchResult | null>(() => (asked.length >= 2 ? api.search(asked, 12) : Promise.resolve(null)), [asked])
  const today = useToday()
  const matches = today.view ? findEvents(today.view.events, query).slice(0, MATCHES) : []

  const data = result.data
  const busy = result.loading || asked !== query || today.loading
  const channels = data ? data.channels : []
  const movies = data ? data.movies : []
  const series = data ? data.series : []
  const none = !matches.length && !channels.length && !movies.length && !series.length
  if (none) {
    if (busy) return <div className="live-search" aria-busy={true} />
    return (
      <div className="live-search live-pad">
        <ListNote>{result.error && !data ? result.error.message : words.noResults(query)}</ListNote>
      </div>
    )
  }
  return (
    <div className="live-search" aria-busy={busy ? true : undefined}>
      {matches.length ? (
        <section aria-labelledby="search-matches">
          <div className="live-pad">
            <ListHead id="search-matches" first>
              Maçlar
            </ListHead>
          </div>
          {matches.map((event) => (
            <FoundEvent key={event.id} event={event} />
          ))}
        </section>
      ) : null}
      {channels.length ? (
        <section className="live-pad" aria-labelledby="search-channels">
          <ListHead id="search-channels" first={!matches.length}>
            Kanallar
          </ListHead>
          {channels.map((channel) => (
            <ChannelRow key={channel.id} channel={channel} variantId={namedVersion(data!.query, channel)} />
          ))}
        </section>
      ) : null}
      {movies.length ? (
        <section className="live-pad" aria-labelledby="search-movies">
          <ListHead id="search-movies" first={!matches.length && !channels.length}>
            Filmler
          </ListHead>
          {movies.map((movie) => (
            <MovieRow key={movie.id} movie={movie} />
          ))}
        </section>
      ) : null}
      {series.length ? (
        <section className="live-pad" aria-labelledby="search-series">
          <ListHead id="search-series" first={!matches.length && !channels.length && !movies.length}>
            Diziler
          </ListHead>
          {series.map((item) => (
            <SeriesRow key={item.id} series={item} />
          ))}
        </section>
      ) : null}
      <p className="live-hint live-hint--results">{words.searchHint(session.kind)}</p>
    </div>
  )
}
