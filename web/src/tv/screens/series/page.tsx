// One series: its seasons on the category drum, its episodes on a channel-sized drum, the plate on
// the episode the household is up to. The episode number is the plate's mark. After an episode
// has ended, the next one is on the plate with a countdown that says when it starts.
import { useEffect, useRef, useState } from 'react'
import { copy } from '../../../shared/copy'
import { runningTime } from '../../../shared/format'
import { useStore } from '../../../shared/react'
import type { Episode, Series, SeriesDetail } from '../../../shared/types'
import { api, nav, player, useKeys, useScreenFocused, useServerEvent, type DrumRow, type Hint } from '../../app'
import { Band, Drum, HintRow, Plate, toast, useRowPlate } from '../../ui'
import { libraryCopy } from '../films/copy'
import { genres, series as library } from '../films/library'
import { Poster } from '../films/poster'
import { Headline } from '../films/wall'
import { after, endedStore, find, hasEndedHere, isStarted, isWatched, nextUp, takeEnded, watchEpisode, type EpisodeProgress, type Spot } from './next'
import './series.css'

/** Seconds of warning before the next episode starts by itself. */
const COUNTDOWN_S = 10

/** Kept for the app's life, so a series opened again shows its episodes at once while they are asked again. */
const details: Record<number, SeriesDetail> = {}

type Column = 'season' | 'episode'

function clamp(n: number, low: number, high: number): number {
  return n < low ? low : n > high ? high : n
}

export interface SeriesPageProps {
  seriesId: number
  /** The category the series was opened from, for the way back and for the player's return. */
  groupKey: string
  /** Opened from Ara with this query: Geri returns to the results, and the player's return keeps it. */
  query?: string
  /** Back from the player: the season and episode that played. */
  startEpisode?: string
  onClose: () => void
}

export function SeriesPage({ seriesId, groupKey, query, startEpisode, onClose }: SeriesPageProps) {
  const [detail, setDetail] = useState<SeriesDetail | null>(details[seriesId] || null)
  const [error, setError] = useState<Error | null>(null)
  const [round, setRound] = useState(0)
  const [column, setColumn] = useState<Column>('episode')
  const [spot, setSpot] = useState<Spot | null>(null)
  /** Per season index: the episode index last on the band. */
  const remembered = useRef<Record<number, number>>({})
  const [still, setStill] = useState(false)
  const [pressed, setPressed] = useState(0)
  const [countdown, setCountdown] = useState<{ left: number; to: Spot } | null>(null)
  const [, setProgressVersion] = useState(0)
  const focused = useScreenFocused()
  const rowPlate = useRowPlate()
  const ended = useStore(endedStore)
  const head: Series | SeriesDetail | undefined = detail || library.byId[seriesId]

  // --- loading -----------------------------------------------------------------------------------------

  useEffect(() => {
    let alive = true
    setError(null)
    api.seriesDetail(seriesId).then(
      (answer) => {
        details[seriesId] = answer
        if (alive) setDetail(answer)
      },
      (failure: Error) => {
        if (alive) setError(failure)
      },
    )
    // Durations of started episodes, when the provider gave none.
    library.home(true).then(() => {
      if (alive) setProgressVersion((n) => n + 1)
    }, () => {})
    return () => {
      alive = false
    }
  }, [seriesId, round])

  useServerEvent('favorites', (event) => {
    if (event.kind === 'series') library.setFavorite(Number(event.id), event.on)
  })

  const seasons = detail ? detail.seasons.filter((s) => s.episodes.length > 0) : []

  const progressOf = (episode: Episode): EpisodeProgress => {
    const known = library.progress('episode', episode.id)
    const duration = episode.duration || (known ? known.duration : 0)
    if (duration && hasEndedHere(episode.id)) return { position: duration, duration }
    return { position: episode.resume, duration }
  }

  // Where the plate starts, once the episodes are known: after an episode ended, on the next one
  // with the countdown; back from the player, on the episode that played; otherwise on the one the
  // household is up to.
  useEffect(() => {
    if (!detail || spot || !seasons.length) return
    const done = takeEnded(seriesId)
    const endedAt = done ? find(seasons, done.episodeId) : null
    const next = endedAt ? after(seasons, endedAt) : null
    if (endedAt) {
      setSpot(next || endedAt)
      if (next) setCountdown({ left: COUNTDOWN_S, to: next })
      return
    }
    const back = startEpisode ? find(seasons, startEpisode) : null
    setSpot(back || nextUp(seasons, progressOf) || { s: 0, e: 0 })
    // Only the first answer decides where the plate starts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detail])

  // An episode of this series ended while the page was showing (it played on under the browse screens).
  useEffect(() => {
    if (!ended || ended.seriesId !== seriesId || !seasons.length) return
    const done = takeEnded(seriesId)
    const endedAt = done ? find(seasons, done.episodeId) : null
    const next = endedAt ? after(seasons, endedAt) : null
    if (next) {
      setStill(true)
      setColumn('episode')
      setSpot(next)
      setCountdown({ left: COUNTDOWN_S, to: next })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ended])

  // --- what is focused -----------------------------------------------------------------------------------

  const at: Spot | null = spot && seasons.length ? { s: clamp(spot.s, 0, seasons.length - 1), e: 0 } : null
  if (at && spot) at.e = clamp(spot.e, 0, seasons[at.s].episodes.length - 1)
  const season = at ? seasons[at.s] : undefined
  const episode = at && season ? season.episodes[at.e] : undefined
  const progress = episode ? progressOf(episode) : null
  const started = !!progress && isStarted(progress)

  useEffect(() => {
    if (at) remembered.current[at.s] = at.e
  })

  // --- actions --------------------------------------------------------------------------------------------

  const play = (target: Spot) => {
    if (!detail) return
    const s = seasons[target.s]
    const ep = s ? s.episodes[target.e] : undefined
    if (!s || !ep) return
    setCountdown(null)
    setSpot(target)
    const p = progressOf(ep)
    player.playEpisode(ep, { id: detail.id, name: detail.name, poster: detail.poster }, s.season, { position: isStarted(p) ? p.position : 0 })
    watchEpisode(ep.id, detail.id)
    nav.remember('series', { groupId: groupKey, seriesId: detail.id, season: s.season, episodeId: ep.id, query })
    // The "bam": the plate gives under the press, then the picture cuts in.
    setPressed((n) => n + 1)
    setTimeout(() => nav.go('player'), 90)
  }

  // The countdown: one second at a time, said on the plate; at zero the next episode starts.
  useEffect(() => {
    if (!countdown) return
    if (countdown.left <= 0) {
      play(countdown.to)
      return
    }
    const timer = setTimeout(() => setCountdown((c) => (c ? { left: c.left - 1, to: c.to } : c)), 1000)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [countdown])

  const toggleList = () => {
    if (!head) return
    api.setFavorite('series', head.id).then(
      (answer) => {
        library.setFavorite(head.id, answer.on)
        toast(answer.on ? copy.listAdded(head.name) : copy.listRemoved(head.name))
      },
      (failure: Error) => toast(failure.message),
    )
  }

  const moveEpisode = (by: number, isStill: boolean) => {
    if (!at || !season) return
    const e = clamp(at.e + by, 0, season.episodes.length - 1)
    if (e === at.e) return
    setStill(isStill)
    setSpot({ s: at.s, e })
  }

  const moveSeason = (by: number, isStill: boolean) => {
    if (!at) return
    const s = clamp(at.s + by, 0, seasons.length - 1)
    if (s === at.s) return
    const back = remembered.current[s]
    const up = nextUp([seasons[s]], progressOf)
    setStill(isStill)
    setSpot({ s, e: back !== undefined ? back : up ? up.e : 0 })
  }

  useKeys((event) => {
    if (rowPlate && event.key === 'ok') return true
    if (countdown) {
      // The countdown asks one thing: start now, or not at all. Any other key takes over from it.
      if (event.key === 'ok') {
        play(countdown.to)
        return true
      }
      setCountdown(null)
      if (event.key === 'back') return true
    }
    const isStill = event.repeat > 0
    switch (event.key) {
      case 'up':
      case 'down': {
        const by = event.key === 'down' ? 1 : -1
        if (column === 'season') moveSeason(by, isStill)
        else moveEpisode(by, isStill)
        return true
      }
      case 'pageUp':
      case 'pageDown': {
        const by = event.key === 'pageDown' ? 5 : -5
        if (column === 'season') moveSeason(by, true)
        else moveEpisode(by, true)
        return true
      }
      case 'left':
        if (column === 'episode' && seasons.length) {
          setStill(false)
          setColumn('season')
        }
        return true
      case 'right':
        if (column === 'season' && episode) {
          setStill(false)
          setColumn('episode')
        }
        return true
      case 'ok':
        if (error && !detail) setRound((n) => n + 1)
        else if (column === 'season') {
          if (episode) setColumn('episode')
        } else if (at) play(at)
        return true
      case 'okLong':
        toggleList()
        return true
      case 'back':
        onClose()
        return true
      default:
        return false
    }
  }, { longOk: true })

  // --- what is drawn ------------------------------------------------------------------------------------------

  /** The row's note: its length, after the progress mark when it was started or watched. */
  const episodeNote = (ep: Episode): string | undefined => {
    const p = progressOf(ep)
    const length = p.duration ? runningTime(p.duration) : ''
    let mark = ''
    if (isWatched(p)) mark = libraryCopy.watched
    else if (isStarted(p) && p.duration > p.position) mark = libraryCopy.left(p.duration - p.position)
    if (mark && length) return libraryCopy.markAndLength(mark, length)
    return mark || length || undefined
  }

  /** Number and title; a title that already opens with its number ("3. Bölüm") keeps it once. */
  const label = (ep: Episode) => {
    const title = ep.title.trim()
    if (!title) return libraryCopy.episodeFallback(ep.episode)
    return new RegExp(`^0*${ep.episode}(?!\\d)`).test(title) ? title : libraryCopy.episodeTitle(ep.episode, title)
  }

  const seasonRow = (i: number): DrumRow | null => (seasons[i] ? { key: String(seasons[i].season), label: libraryCopy.season(seasons[i].season) } : null)
  const episodeRow = (i: number): DrumRow | null => {
    const ep = season ? season.episodes[i] : undefined
    return ep ? { key: ep.id, label: label(ep), note: episodeNote(ep) } : null
  }

  const facts: string[] = []
  if (head) {
    if (head.year) facts.push(head.year)
    for (const g of genres(head.genre)) facts.push(g)
    if (head.rating > 0) facts.push(libraryCopy.rating(head.rating))
  }
  if (seasons.length) facts.push(libraryCopy.seasons(seasons.length))

  let note: string | null = null
  if (!detail && error) note = error.message || copy.serverUnreachable
  else if (!detail) note = libraryCopy.episodesLoading
  else if (!seasons.length) note = libraryCopy.noEpisodes

  let sub = ''
  if (countdown && episode) sub = libraryCopy.startsIn(countdown.left)
  else if (progress && started && progress.duration > progress.position) sub = libraryCopy.left(progress.duration - progress.position)
  else if (progress && isWatched(progress)) sub = libraryCopy.watched
  else if (progress && progress.duration) sub = runningTime(progress.duration)

  const backTo = query ? libraryCopy.search : libraryCopy.series
  let hints: Hint[] = []
  if (countdown) hints = [{ cap: 'Tamam', text: libraryCopy.watchNow }, { cap: 'Geri', text: libraryCopy.cancel }]
  else if (!detail && error) hints = [{ cap: 'Tamam', text: copy.retryHint }, { cap: 'Geri', text: backTo }]
  else if (column === 'episode' && episode) {
    hints = [
      { cap: 'Tamam', text: started ? libraryCopy.resume : libraryCopy.watch },
      { cap: 'Sol', text: libraryCopy.toSeasons },
      { cap: 'Geri', text: backTo },
    ]
  } else if (column === 'season' && episode) hints = [{ cap: 'Tamam', text: libraryCopy.episodes }, { cap: 'Geri', text: backTo }]
  else hints = [{ cap: 'Geri', text: backTo }]

  const plot = (episode && episode.plot) || (head ? head.plot : '')
  const col: Column = column === 'season' && seasons.length ? 'season' : 'episode'

  return (
    <>
      <Band />
      {head ? <Headline title={head.name} facts={facts} plot={plot} /> : null}
      {focused ? <HintRow hints={hints} left={455} top={320} /> : null}

      {head ? (
        <div className="series-poster" data-poster="">
          <Poster item={head} size="tile" />
        </div>
      ) : null}

      <Drum
        kind="category"
        count={seasons.length}
        row={seasonRow}
        index={at ? at.s : 0}
        plateHere={focused && col === 'season'}
        still={still}
        listKey={`seasons:${seriesId}`}
        onPick={(i) => {
          setColumn('season')
          if (at && i !== at.s) moveSeason(i - at.s, true)
        }}
        onTurn={(by) => moveSeason(by, true)}
      />
      {/* The headline holds the place of the rows above the band: one row of the list shows there. */}
      <div className="series-episodes">
        <div className="series-episodes-stage">
          <Drum
            kind="channel"
            count={season ? season.episodes.length : 0}
            row={episodeRow}
            index={at ? at.e : 0}
            plateHere={focused && col === 'episode'}
            still={still}
            listKey={at ? `episodes:${seriesId}:${at.s}` : ''}
            onPick={(i) => {
              if (!at) return
              setColumn('episode')
              play({ s: at.s, e: i })
            }}
            onTurn={(by) => moveEpisode(by, true)}
          />
        </div>
      </div>
      <div className={`series-scrim${at && at.e > 1 ? ' series-scrim--on' : ''}`} />

      {note ? <div className="films-note" data-note="">{note}</div> : null}

      {season ? (
        <Plate kind="group" name={libraryCopy.season(season.season)} shown={focused && col === 'season'} still={still} onClick={() => setColumn('episode')} />
      ) : null}
      {episode && at ? (
        <Plate
          kind="channel"
          name={label(episode)}
          mark={{ name: libraryCopy.episodeMark(episode.episode) }}
          sub={sub}
          counter={`${at.e + 1} / ${season ? season.episodes.length : 0}`}
          shown={focused && col === 'episode'}
          still={still}
          pressed={pressed}
          onClick={() => play(at)}
        />
      ) : null}
    </>
  )
}
