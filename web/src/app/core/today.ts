// The day's sports events on the phone (GET /api/today, docs/api.md): read once and kept for every
// screen that shows them (Kanallar's search finds matches by team; Bugün lists them). A pick made on
// any screen arrives as the `today` event and changes that one event in place. Also the words an
// event is said with, so every screen names it the same way (DESIGN.md 9, "Phone").
import { useEffect, useState } from 'react'
import { api } from '../../shared/api'
import { clockAt } from '../../shared/format'
import { useStore } from '../../shared/react'
import { createStore, type ReadStore } from '../../shared/store'
import type { ChannelDetail, TodayEvent, TodayView } from '../../shared/types'
import { session } from './runtime'

/** An answer older than this is asked for again when a screen that shows events opens. */
const FRESH_MS = 60000

export interface TodayState {
  view: TodayView | null
  /** The first answer has not come yet (or a new one is on its way with none in hand). */
  loading: boolean
  error: Error | null
  /** When the last answer (or failure) came, ms; 0 before. */
  at: number
}

const store = createStore<TodayState>({ view: null, loading: false, error: null, at: 0 })

export const todayStore: ReadStore<TodayState> = store

let asking = false
let listening = false

function ask(): void {
  if (asking) return
  asking = true
  if (!store.get().view) store.patch({ loading: true })
  api.today().then(
    (view) => {
      asking = false
      store.set({ view, loading: false, error: null, at: Date.now() })
    },
    (error: unknown) => {
      asking = false
      store.patch({ loading: false, error: error instanceof Error ? error : new Error(String(error)), at: Date.now() })
    },
  )
}

function follow(): void {
  if (listening) return
  listening = true
  session.on('today', (event) => {
    const now = store.get()
    if (!now.view) return
    const events = now.view.events.map((e) => (e.id === event.id ? Object.assign({}, e, { chosen: event.chosen }) : e))
    store.patch({ view: Object.assign({}, now.view, { events }) })
  })
  // A new catalogue may name other channels: the next screen that shows events asks again.
  session.on('catalog', () => store.patch({ at: 0 }))
}

/**
 * Today's and tomorrow's events. The first call of a run asks the server (which itself waits for
 * the provider's guide the first time); later ones use what is in hand and ask again behind it when
 * it is over a minute old. Nothing here waits for the answer: a screen draws what it has.
 */
export function useToday(): TodayState {
  follow()
  const state = useStore(store)
  useEffect(() => {
    if (Date.now() - store.get().at > FRESH_MS) ask()
  }, [])
  return state
}

// --- finding events by name --------------------------------------------------------------------

const LETTERS: Record<string, string> = { ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u', â: 'a', î: 'i', û: 'u' }

/** Lower case, Turkish letters and accents dropped, anything else a space: "Karadağ Spor" -> "karadag spor". */
export function foldText(text: string): string {
  return text
    .toLocaleLowerCase('tr')
    .replace(/[çğıöşüâîû]/g, (c) => LETTERS[c])
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

/** The names a person searches an event by: its sides (teams, players) or its title (a race, a session). */
function namesOf(event: TodayEvent): string[] {
  const names: string[] = []
  if (event.sides) names.push(event.sides.home, event.sides.away)
  if (event.title) names.push(event.title)
  return names
}

/**
 * The events whose team, player or title the text names: every word of the text starts a word of
 * those names ("kara", "liman g"), in the server's order (live first). Under two letters, none.
 * Short club names are not known: no table of them exists yet, here or on the server.
 */
export function findEvents(events: TodayEvent[], text: string): TodayEvent[] {
  const folded = foldText(text)
  if (folded.replace(/ /g, '').length < 2) return []
  const asked = folded.split(' ')
  return events.filter((event) => {
    const words = foldText(namesOf(event).join(' ')).split(' ')
    return asked.every((part) => words.some((word) => word.indexOf(part) === 0))
  })
}

// --- how an event is said ----------------------------------------------------------------------

/** "Karadağ Spor – Liman Gücü"; a race or a session by its title. */
export function eventName(event: TodayEvent): string {
  if (event.sides) return `${event.sides.home} – ${event.sides.away}`
  return event.title || (event.competition ? event.competition.name : '')
}

/** The event on one line under a channel that shows it: "Karadağ Spor – Liman Gücü", "Formula 1, Kuzey Denizi Grand Prix". */
export function eventLine(event: TodayEvent): string {
  if (event.sides) return eventName(event)
  return [event.competition ? event.competition.name : '', event.title || ''].filter(Boolean).join(', ')
}

/** "a, b ya da c". */
function orList(names: string[]): string {
  if (names.length < 2) return names.join('')
  return `${names.slice(0, -1).join(', ')} ya da ${names[names.length - 1]}`
}

/**
 * The channel a one-tap button opens: the household's pick, else the one the guide names. None for
 * a guess ("muhtemelen") or an unknown channel: those get "Kanal seç", never a one-tap button (SPEC 4.3).
 */
export function eventChannel(event: TodayEvent): { channelId: string; name: string } | null {
  if (event.chosen) return event.chosen
  const certain = event.channels.filter((c) => c.certainty === 'guide')[0]
  return certain ? { channelId: certain.channelId, name: certain.name } : null
}

/** Whether `channelId` is one of the channels this event is on (any certainty, or the household's pick). */
export function eventOn(event: TodayEvent, channelId: string): boolean {
  return (!!event.chosen && event.chosen.channelId === channelId) || event.channels.some((c) => c.channelId === channelId)
}

/**
 * The channel words in a sub-line (SPEC 4.4): "{kanal}", "muhtemelen {a} ya da {b}", "kanal belli
 * değil". A rights holder the household's list does not have is never said as "muhtemelen".
 */
export function eventChannelWords(event: TodayEvent): string {
  const sure = eventChannel(event)
  if (sure) return sure.name
  const likely = event.channels.filter((c) => c.certainty === 'likely').map((c) => c.name)
  if (likely.length) return `muhtemelen ${orList(likely)}`
  if (event.notInList.length) return `${event.notInList[0]}, kanal listende yok`
  return 'kanal belli değil'
}

/** When, in a sub-line: "canlı", "20:00", "gece 02:30", "yarın 20:00", "bitti". There is no score service yet. */
function when(event: TodayEvent): string {
  const at = clockAt(event.start)
  if (event.state === 'live') return 'canlı'
  if (event.state === 'done') return 'bitti'
  if (event.state === 'tomorrow') return event.night ? `yarın gece ${at}` : `yarın ${at}`
  return event.night ? `gece ${at}` : at
}

/**
 * The sub-line of an event found by search: "Süper Lig, canlı, Zirve Spor 1", "NBA, gece 02:30,
 * Zirve Spor 1", "Süper Lig, yarın 13:00, …"; a finished one as Bitenler says it: "La Liga, bitti.
 * Tekrarı 23:00, Zirve Spor."
 */
export function eventSub(event: TodayEvent): string {
  const league = event.competition ? event.competition.name : ''
  if (event.state === 'done') {
    const head = league ? `${league}, bitti.` : 'Bitti.'
    return event.replay ? `${head} Tekrarı ${clockAt(event.replay.start)}, ${event.replay.name}.` : head
  }
  return [league, when(event), eventChannelWords(event)].filter(Boolean).join(', ')
}

// --- the channel behind an event's buttons --------------------------------------------------------

/** A channel read here is kept this long. */
const CHANNEL_KEEP_MS = 5 * 60000
const channels: Record<string, { data: ChannelDetail; at: number }> = {}

/**
 * The channel an event's buttons act on, read when the event is drawn: a start on an iPhone has to
 * happen inside the tap, with nothing awaited before it, so the channel must be in hand already.
 * Null until it is.
 */
export function useChannelOf(id: string | null): ChannelDetail | null {
  const [data, setData] = useState<ChannelDetail | null>(id && channels[id] ? channels[id].data : null)
  useEffect(() => {
    if (!id) {
      setData(null)
      return
    }
    const hit = channels[id]
    setData(hit ? hit.data : null)
    if (hit && Date.now() - hit.at < CHANNEL_KEEP_MS) return
    let current = true
    api.channel(id).then(
      (detail) => {
        channels[id] = { data: detail, at: Date.now() }
        if (current) setData(detail)
      },
      () => {},
    )
    return () => {
      current = false
    }
  }, [id])
  return id ? data : null
}
