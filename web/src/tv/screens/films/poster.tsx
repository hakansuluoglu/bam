// A poster: the provider's picture when it has loaded, and underneath it, always, a typographic
// poster made from the title (DESIGN.md 6.9: "a tile is never blank"). The typographic poster is
// what shows while the viewer is moving, for films without artwork, and when a picture fails.
import { memo, useSyncExternalStore } from 'react'
import { serverUrl } from '../../../shared/http'
import { useFontsReady } from '../../app'
import { posterType, type PosterType } from './fit'
import { posterState, posterStore } from './images'

interface Field {
  a: string
  b: string
  c: string
  ink: string
}

const LIGHT = '#f1ead8'
const DARK = '#12222b'

/** Field colours for the typographic poster. Poster colours are content, not interface tokens. */
const FIELDS: Field[] = [
  { a: '#27506f', b: '#143349', c: '#e8b650', ink: LIGHT },
  { a: '#8f3020', b: '#5e1f15', c: '#d08a76', ink: LIGHT },
  { a: '#15162c', b: '#24264a', c: '#d9a644', ink: LIGHT },
  { a: '#b4432e', b: '#8f3020', c: '#e8b07a', ink: LIGHT },
  { a: '#44294d', b: '#5c3d66', c: '#b994b5', ink: LIGHT },
  { a: '#2f6f6d', b: '#245654', c: '#bcd3cc', ink: LIGHT },
  { a: '#2a6f70', b: '#1f5a5d', c: '#7fb7b3', ink: LIGHT },
  { a: '#5d7141', b: '#3d4f2a', c: '#cfc8ae', ink: LIGHT },
  { a: '#7c3c22', b: '#1a1512', c: '#d8a25e', ink: LIGHT },
  { a: '#8a1c2a', b: '#5d1420', c: '#c9a23a', ink: LIGHT },
  { a: '#17325f', b: '#0f2244', c: '#6f95bf', ink: LIGHT },
  { a: '#6f95bf', b: '#a9c1db', c: '#17325f', ink: DARK },
  { a: '#d9b45a', b: '#c79a3a', c: '#8a1c2a', ink: DARK },
  { a: '#bcd3cc', b: '#9fbfb6', c: '#2f6f6d', ink: DARK },
  { a: '#e0a48c', b: '#d08a76', c: '#22414a', ink: DARK },
]

/** Old Chromium wants every colour stop written out: no two-position stops, no `transparent` keyword tricks. */
function background(pattern: number, f: Field): string {
  switch (pattern) {
    case 1: return `linear-gradient(180deg, ${f.a} 0%, ${f.a} 60%, ${f.b} 60%, ${f.b} 100%)`
    case 2: return `linear-gradient(90deg, ${f.a} 0%, ${f.a} 58%, ${f.b} 58%, ${f.b} 100%)`
    case 3: return `linear-gradient(118deg, ${f.a} 0%, ${f.a} 52%, ${f.b} 52%, ${f.b} 100%)`
    case 4: return `repeating-linear-gradient(90deg, ${f.a} 0px, ${f.a} 30px, ${f.b} 30px, ${f.b} 44px)`
    case 5: return `radial-gradient(circle at 64% 66%, ${f.c} 0%, ${f.c} 18%, rgba(0,0,0,0) 18.4%), linear-gradient(180deg, ${f.a} 0%, ${f.a} 66%, ${f.b} 66%, ${f.b} 100%)`
    case 6: return `repeating-linear-gradient(180deg, ${f.a} 0px, ${f.a} 21px, ${f.b} 21px, ${f.b} 24px)`
    case 7: return `linear-gradient(155deg, ${f.a} 0%, ${f.a} 46%, ${f.c} 46%, ${f.c} 50%, ${f.b} 50%, ${f.b} 100%)`
    default: return f.a
  }
}

/** A small, stable number from an id and a title, so a film always gets the same poster. */
function hash(id: number, title: string): number {
  let h = (id * 2654435761) >>> 0
  for (let i = 0; i < title.length; i++) h = ((h ^ title.charCodeAt(i)) * 16777619) >>> 0
  return h
}

interface Look {
  background: string
  ink: string
  /** The type the look asks for; posterType() steps it narrower when a word would not fit. */
  type: PosterType
  words: string[]
  /** Title at the top or the bottom of the poster. */
  place: 'top' | 'bottom'
}

const looks: Record<string, Look> = {}

function lookOf(id: number, title: string): Look {
  const cacheKey = `${id}|${title}`
  const known = looks[cacheKey]
  if (known) return known
  const h = hash(id, title)
  const field = FIELDS[h % FIELDS.length]
  const pattern = (h >>> 5) % 8
  const words = title.split(/\s+/).filter(Boolean)
  const longest = words.reduce((n, w) => Math.max(n, w.length), 0)
  let type: PosterType = 'regular'
  if (words.length <= 3 && title.length <= 14 && longest <= 9) type = (h >>> 9) % 2 ? 'tall' : 'wide'
  else if (title.length > 26 || longest > 11) type = 'long'
  // The second field of the banded patterns sits low: the title stays on the first one.
  const place: Look['place'] = pattern === 1 || pattern === 5 ? 'top' : (h >>> 11) % 2 ? 'top' : 'bottom'
  const look = { background: background(pattern, field), ink: field.ink, type, words, place }
  looks[cacheKey] = look
  return look
}

export interface PosterItem {
  id: number
  name: string
  poster: string
}

interface PosterProps {
  /** undefined: that part of the list has not arrived yet (a plain field, no title). */
  item: PosterItem | undefined
  size: 'tile' | 'plate'
}

/** The picture is mounted only once it has loaded, so the typographic poster is never covered by a broken image. */
function PosterImpl({ item, size }: PosterProps) {
  const path = item ? item.poster : ''
  // Re-renders this poster only when its own picture changed state.
  const state = useSyncExternalStore(posterStore.subscribe, () => posterState(path))
  const fontsReady = useFontsReady()
  if (!item) return <div className={`films-art films-art--${size} films-art--empty`} />
  if (state === 'ok') {
    return (
      <div className={`films-art films-art--${size} films-art--picture`}>
        <img className="films-img" src={serverUrl(path)} alt="" />
      </div>
    )
  }
  const look = lookOf(item.id, item.name)
  const type = posterType(look.type, look.words, fontsReady)
  return (
    <div className={`films-art films-art--${size}`} style={{ background: look.background }}>
      <b className={`films-art-title films-art-title--${type} films-art-title--${look.place}`} style={{ color: look.ink }}>{item.name}</b>
    </div>
  )
}

export const Poster = memo(PosterImpl, (a, b) => a.size === b.size && a.item === b.item)
