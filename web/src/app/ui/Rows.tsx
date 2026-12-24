// Rows of the phone and desktop lists (DESIGN.md 6.14): at least 64 high, a 1 px bant rule under
// each, the name and a sub-line at the left, the action at the right. Tapping a name plays it here (a
// series opens, since an episode has to be chosen first); "TV'de aç" plays on the television. The row
// of what is on air says so where the button would be: "Telefonda açık" or "TV'de açık". Rows carry
// no mark (6.3: the mark is for the plate).
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { versionCountOrSingle, versionFacts } from '../../shared/format'
import type { Channel, Group, Movie, Series } from '../../shared/types'
import { nav, playChannelHere, playMovieHere, selfPlace, session, toggleFavorite, useFavorite, useNowNext } from '../core'
import { TvButton } from './Button'
import { useFitStep } from './fit'
import { ChevronDownGlyph, ChevronRightGlyph, StarGlyph } from './glyphs'
import './ui.css'

const join = (parts: Array<string | null | undefined | false>) => parts.filter(Boolean).join(', ')

/**
 * A section of a list: "Favoriler", "Son izlenenler", "Gruplar". `first`: the first on its page, 4
 * under what is above it. `aside`: a few words at the right end in sis ("25 Aralık" after "Yarın").
 */
export function ListHead({ children, id, first = false, aside }: { children: ReactNode; id?: string; first?: boolean; aside?: string }) {
  if (aside) {
    return (
      <div className={first ? 'ui-head-line ui-head-line--first' : 'ui-head-line'}>
        <h2 className="ui-head" id={id}>
          {children}
        </h2>
        <span className="ui-head-aside">{aside}</span>
      </div>
    )
  }
  return (
    <h2 className={first ? 'ui-head ui-head--first' : 'ui-head'} id={id}>
      {children}
    </h2>
  )
}

/** A sentence where a list has nothing to show: empty, no results, a hint. */
export function ListNote({ children }: { children: ReactNode }) {
  return <p className="ui-note">{children}</p>
}

/** The row's name: one line, normal then condensed, then an ellipsis. */
function RowName({ text }: { text: string }) {
  const [ref, step] = useFitStep<HTMLSpanElement>(text, 3)
  return (
    <span ref={ref} className={`ui-row-name ui-row-name--${step}`}>
      {text}
    </span>
  )
}

export interface ChannelRowProps {
  channel: Channel
  /** The list it was picked from ("favorites", a group id): the player's next and previous follow it. */
  groupId?: string
  /** A version the person named (search for "trt 1 4k"): both actions open that one. */
  variantId?: number
  /**
   * The sub-line says what is on now (Kanallar's favourites): `onNow`, the day's event on this
   * channel, else what the guide has, else the usual line.
   */
  guide?: boolean
  onNow?: string
}

/**
 * A channel: tap the name to play it here, "TV'de aç" for the television, the chevron for its
 * versions with their measured figures and the favourite switch.
 */
export function ChannelRow({ channel, groupId, variantId, guide = false, onNow }: ChannelRowProps) {
  const [open, setOpen] = useState(false)
  const named = variantId === undefined ? null : channel.variants.filter((v) => v.id === variantId)[0] ?? null
  // Inside a country's own list its name would only repeat on every row.
  const country = groupId && groupId.indexOf('abroad:') === 0 ? '' : channel.country
  const sub = join([country, channel.remark, named ? named.label : versionCountOrSingle(channel.variants.length)])
  const here = selfPlace(session.kind)
  return (
    <div className={open ? 'ui-row ui-row--open' : 'ui-row'} data-key={`live:${channel.id}`}>
      <div className="ui-row-line">
        <button
          type="button"
          className="ui-row-main"
          aria-label={`${channel.name}, ${here} aç`}
          onClick={() => playChannelHere(channel, named ? { variantId: named.id, groupId } : { groupId })}
        >
          <RowName text={channel.name} />
          {guide && !onNow ? <GuideSub variantId={channel.preferred} otherwise={sub} /> : <span className="ui-row-sub">{onNow || sub}</span>}
        </button>
        <button
          type="button"
          className="ui-row-more"
          aria-expanded={open}
          aria-label={open ? 'Sürümleri kapat' : 'Sürümler ve favori'}
          onClick={() => setOpen(!open)}
        >
          <ChevronDownGlyph className={open ? 'ui-row-chev ui-row-chev--open' : 'ui-row-chev'} />
        </button>
        {/* A named version is only "on the television" when that very version is. */}
        <TvButton target={named ? { channel, variantId: named.id } : { channel }} exact={!!named} here />
      </div>
      {open ? <ChannelPanel channel={channel} groupId={groupId} /> : null}
    </div>
  )
}

/** The sub-line from the guide: what is on now, else `otherwise` (most channels have no guide). */
function GuideSub({ variantId, otherwise }: { variantId: number; otherwise: string }) {
  const { now } = useNowNext(variantId)
  return <span className="ui-row-sub">{now ? now.title : otherwise}</span>
}

/** Under an opened row, on bant: every version with what it really is, then the favourite switch. */
function ChannelPanel({ channel, groupId }: { channel: Channel; groupId?: string }) {
  const favorite = useFavorite(channel)
  const here = selfPlace(session.kind)
  const panel = useRef<HTMLDivElement | null>(null)
  // An opened row low on the screen would end under the transport keys: bring all of it into view.
  useEffect(() => {
    const element = panel.current
    if (!element || typeof element.scrollIntoView !== 'function') return
    const still = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
    element.scrollIntoView({ block: 'nearest', behavior: still ? 'auto' : 'smooth' })
  }, [])
  return (
    <div className="ui-panel" ref={panel}>
      {channel.variants.map((variant) => (
        <div className="ui-ver" key={variant.id}>
          <button
            type="button"
            className="ui-ver-main"
            aria-label={`${channel.name} ${variant.label}, ${here} aç`}
            // A version picked by hand becomes the household's choice, as on the television.
            onClick={() => playChannelHere(channel, { variantId: variant.id, remember: true, groupId })}
          >
            <span className="ui-ver-label">{variant.label}</span>
            <VersionFacts variant={variant} />
          </button>
          <TvButton target={{ channel, variantId: variant.id, remember: true }} exact here />
        </div>
      ))}
      <button type="button" className="ui-fav" aria-pressed={favorite} onClick={() => void toggleFavorite(channel)}>
        <StarGlyph on={favorite} />
        <span>{favorite ? 'Favorilerden çıkar' : 'Favorilere ekle'}</span>
      </button>
    </div>
  )
}

/** "1080p50  H.264  8,8 Mbit/sn", or "Henüz ölçülmedi", or "Şu an açılmıyor". */
export function VersionFacts({ variant }: { variant: Channel['variants'][number] }) {
  const facts = versionFacts(variant)
  if (facts.kind === 'note') return <span className="ui-ver-facts">{facts.text}</span>
  return (
    <span className="ui-ver-facts">
      <span>{facts.resolution}</span>
      <span>{facts.codec}</span>
      {facts.bitrate ? <span>{facts.bitrate}</span> : null}
    </span>
  )
}

/**
 * A film: tap the name to watch it here (from where the household stopped; a file this browser
 * cannot open shows the player's television-only page), "TV'de aç" for the television.
 */
export function MovieRow({ movie }: { movie: Movie }) {
  return (
    <div className="ui-row" data-key={`movie:${movie.id}`}>
      <div className="ui-row-line">
        <button type="button" className="ui-row-main" onClick={() => playMovieHere(movie)}>
          <RowName text={movie.name} />
          <span className="ui-row-sub">{join(['Film', movie.year])}</span>
        </button>
        <TvButton target={{ movie }} here />
      </div>
    </div>
  )
}

/** A series: an episode has to be chosen first, so the row opens the series. */
export function SeriesRow({ series }: { series: Series }) {
  return (
    <div className="ui-row" data-key={`series:${series.id}`}>
      <div className="ui-row-line">
        <button type="button" className="ui-row-main" onClick={() => nav.go('series', { series: String(series.id) })}>
          <RowName text={series.name} />
          <span className="ui-row-sub">{join(['Dizi', series.year])}</span>
        </button>
        <span className="ui-row-go" aria-hidden="true">
          <ChevronRightGlyph />
        </span>
      </div>
    </div>
  )
}

/** A group or a country: its name, how many it holds ("38 kanal", "20 ülke"), and the way in. */
export function GroupRow({ name, meta, onClick, onAir = false }: { name: string; meta?: string; onClick: () => void; onAir?: boolean }) {
  return (
    <div className="ui-row ui-row--group">
      <button type="button" className="ui-group" onClick={onClick}>
        <span className="ui-group-name">
          {onAir ? <span className="ui-lamp ui-group-lamp" aria-hidden="true" /> : null}
          {name}
        </span>
        {meta ? <span className="ui-group-count">{meta}</span> : null}
        <ChevronRightGlyph className="ui-group-go" />
      </button>
    </div>
  )
}

export interface GroupListProps {
  groups: Group[]
  /** Called with a group id, or "recent", "abroad". */
  onPick: (groupId: string) => void
  /** Son izlenenler first (Kanallar, whose favourites are drawn above the groups). */
  pinned?: boolean
  /** The countries behind "Yurt dışı" instead of the groups. */
  abroad?: boolean
  /** Groups holding the channel on air in the house: they carry the lamp. */
  onAir?: string[]
}

/**
 * The live groups in the server's order (docs/api.md): home groups, then every country folded into
 * one "Yurt dışı" entry, then the adult group when the household shows it.
 */
export function GroupList({ groups, onPick, pinned = false, abroad = false, onAir = [] }: GroupListProps) {
  const channels = (n: number) => `${n} kanal`
  const lit = (g: Group) => onAir.indexOf(g.id) >= 0
  if (abroad) {
    return (
      <>
        {groups.filter((g) => g.abroad).map((g) => (
          <GroupRow key={g.id} name={g.name} meta={channels(g.count)} onClick={() => onPick(g.id)} onAir={lit(g)} />
        ))}
      </>
    )
  }
  const home = groups.filter((g) => !g.abroad && !g.hidden)
  const countries = groups.filter((g) => g.abroad)
  const hidden = groups.filter((g) => g.hidden && !g.abroad)
  return (
    <>
      {pinned ? <GroupRow name="Son izlenenler" onClick={() => onPick('recent')} /> : null}
      {home.map((g) => (
        <GroupRow key={g.id} name={g.name} meta={channels(g.count)} onClick={() => onPick(g.id)} onAir={lit(g)} />
      ))}
      {countries.length ? <GroupRow name="Yurt dışı" meta={`${countries.length} ülke`} onClick={() => onPick('abroad')} onAir={countries.some(lit)} /> : null}
      {hidden.map((g) => (
        <GroupRow key={g.id} name={g.name} meta={channels(g.count)} onClick={() => onPick(g.id)} onAir={lit(g)} />
      ))}
    </>
  )
}
