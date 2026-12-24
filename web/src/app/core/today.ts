// The day's sports events on the phone (GET /api/today, docs/api.md): read once and kept for every
// screen that shows them (Kanallar's search finds matches by team; Bugün lists them; the strip, the
// player and the Kumanda layer name the match a channel shows). A pick made on any screen arrives as
// the `today` event and changes that one event in place. Also the words an event is said with, so
// every screen names it the same way (DESIGN.md 9, "Phone"), and the household's channel choice
// (SPEC 4.3, 4.7). The one-connection question is ./ask.ts.
import { useEffect, useState } from 'react'
import { api } from '../../shared/api'
import { clockAt } from '../../shared/format'
import { useStore } from '../../shared/react'
import { MONTHS } from '../../shared/source'
import { createStore, type ReadStore } from '../../shared/store'
import type { ChannelDetail, EventScore, PlayItem, TodayEvent, TodayView } from '../../shared/types'
import { session } from './runtime'
import { toast } from './toast'
import { capitalised } from './words'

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

/** One event's household choice changed (here, or on any screen through the `today` event). */
function patchChosen(id: string, chosen: TodayEvent['chosen']): void {
  const now = store.get()
  if (!now.view || !now.view.events.some((e) => e.id === id)) return
  const events = now.view.events.map((e) => (e.id === id ? Object.assign({}, e, { chosen }) : e))
  store.patch({ view: Object.assign({}, now.view, { events }) })
}

function follow(): void {
  if (listening) return
  listening = true
  session.on('today', (event) => patchChosen(event.id, event.chosen))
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

// --- keeping the day fresh while Bugün shows it (SPEC 11) -----------------------------------------

/** While an event is live, the day is asked for again this often; otherwise every 10 minutes. */
const LIVE_EVERY_MS = 30000
const QUIET_EVERY_MS = 10 * 60000
/** After a failed answer (what is shown stays), the next try. */
const FAILED_EVERY_MS = 60000
/** An event moves into Az sonra this long before it starts. */
const SOON_MS = 30 * 60000

/**
 * How long until the day should be asked for again: 30 s after the last answer while an event is
 * live, else 10 minutes, and no later than the next moment an event changes its section (30 minutes
 * before a start, a start, a stop), so a band moves up into Şimdi canlı at kick-off.
 */
export function nextAskIn(state: Pick<TodayState, 'view' | 'error' | 'at'>, now: number): number {
  const view = state.view
  let every = QUIET_EVERY_MS
  let edge = Infinity
  if (view) {
    // The server's clock, as this device reads it: event times are the server's.
    const skew = view.now - state.at
    for (const e of view.events) {
      if (e.state === 'live') every = LIVE_EVERY_MS
      const at = e.state === 'later' ? e.start - SOON_MS : e.state === 'soon' ? e.start : e.state === 'live' ? e.stop : Infinity
      if (at - skew > now) edge = Math.min(edge, at - skew + 2000)
    }
  }
  if (state.error) every = Math.min(every, FAILED_EVERY_MS)
  return Math.max(1000, Math.min(state.at + every, edge) - now)
}

/**
 * Keeps the day fresh while the screen that calls it is shown (Bugün): asks again on the cadence of
 * `nextAskIn`, only while the page is visible, and soon after it becomes visible again. A failed
 * answer keeps what is shown (`useToday` keeps the last view).
 */
export function useTodayRefresh(): void {
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null
    const plan = () => {
      if (timer) clearTimeout(timer)
      timer = null
      // An answer on its way plans the next ask when it lands.
      if (document.hidden || asking) return
      timer = setTimeout(ask, nextAskIn(store.get(), Date.now()))
    }
    const unsubscribe = store.subscribe(plan)
    document.addEventListener('visibilitychange', plan)
    plan()
    return () => {
      if (timer) clearTimeout(timer)
      unsubscribe()
      document.removeEventListener('visibilitychange', plan)
    }
  }, [])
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

/**
 * Channels that differ only by their number said as one: "Zirve Spor Plus 1" to "8", three or more
 * in a row, are "Zirve Spor Plus 1–8" (a rights holder that is a family of numbered channels).
 */
export function families(names: string[]): string[] {
  const out: string[] = []
  for (let i = 0; i < names.length; ) {
    const first = /^(.*\S) (\d{1,2})$/.exec(names[i])
    let j = i + 1
    if (first) {
      while (j < names.length) {
        const next = /^(.*\S) (\d{1,2})$/.exec(names[j])
        if (!next || next[1] !== first[1]) break
        j++
      }
    }
    if (first && j - i >= 3) out.push(`${first[1]} ${first[2]}–${/(\d{1,2})$/.exec(names[j - 1])![1]}`)
    else for (let k = i; k < j; k++) out.push(names[k])
    i = j
  }
  return out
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

/**
 * Whether the event is on `channelId` for sure: the guide names that channel, or the household
 * picked it. A likely channel is a guess (a rights holder may be nine numbered channels): it is
 * offered in "Kanal seç", never said to show the match.
 */
export function eventOn(event: TodayEvent, channelId: string): boolean {
  return (!!event.chosen && event.chosen.channelId === channelId) || event.channels.some((c) => c.certainty === 'guide' && c.channelId === channelId)
}

/**
 * The channel words in a sub-line (SPEC 4.4): "{kanal}", "muhtemelen {a} ya da {b}", "kanal belli
 * değil". A rights holder the household's list does not have is never said as "muhtemelen".
 */
export function eventChannelWords(event: TodayEvent): string {
  const sure = eventChannel(event)
  if (sure) return sure.name
  const likely = event.channels.filter((c) => c.certainty === 'likely').map((c) => c.name)
  if (likely.length) return `muhtemelen ${orList(families(likely))}`
  if (event.notInList.length) return `${event.notInList[0]}, kanal listende yok`
  return 'kanal belli değil'
}

/** When, in a sub-line: "canlı", "20:00", "gece 02:30", "yarın 20:00", "bitti". */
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

/** The live event a channel shows now, said on one line (a favourite's sub-line); else undefined. */
export function liveLineOn(events: TodayEvent[], channelId: string): string | undefined {
  const event = events.filter((e) => e.state === 'live' && eventOn(e, channelId))[0]
  return event ? eventLine(event) : undefined
}

// --- the match a playing channel shows (SPEC 2.2, 6.1, 6.4) --------------------------------------

/** The event the last tap on a band, a found match or "Kanal seç" opened, and the channel it opened it on. */
let tapped: { id: string; channelId: string } | null = null

/** A start from an event (here or on the television): while that channel plays, it is that event. */
export function noteEventStart(id: string, channelId: string): void {
  tapped = { id, channelId }
}

/**
 * The event on air now on a channel, as the strip, the player and the Kumanda layer name it: the one
 * a tap opened on it, else one the guide names on it, else one the household picked it for; null for
 * a channel with no match (then they show the channel and its programme). An answer of some minutes
 * ago still counts an event that has begun since, and no longer one that is over.
 */
export function shownOnNow(view: TodayView | null, at: number, channelId: string, now: number = Date.now()): TodayEvent | null {
  if (!view) return null
  // The server's clock, as this device reads it: event times are the server's.
  const serverNow = now + (view.now - at)
  const on = view.events.filter((e) => (e.state === 'live' || (e.state === 'soon' && e.start <= serverNow)) && e.stop > serverNow && eventOn(e, channelId))
  const mark = tapped
  const fromTap = mark && mark.channelId === channelId ? on.filter((e) => e.id === mark.id)[0] : undefined
  if (fromTap) return fromTap
  const certain = on.filter((e) => e.channels.some((c) => c.certainty === 'guide' && c.channelId === channelId))[0]
  if (certain) return certain
  return on.filter((e) => !!e.chosen && e.chosen.channelId === channelId)[0] || null
}

/** The event `item` shows, for a channel; null for a film, an episode or a channel with no match. */
export function useShownOn(item: Pick<PlayItem, 'kind' | 'id'> | null | undefined): TodayEvent | null {
  const today = useToday()
  return item && item.kind === 'live' ? shownOnNow(today.view, today.at, String(item.id)) : null
}

/**
 * Live events other than `not` (SPEC 6.4, "Diğer maçlar"): up to `max`, in the server's order (live
 * first, then by start).
 */
export function otherLiveEvents(view: TodayView | null, not: string | null, max = 3): TodayEvent[] {
  if (!view) return []
  return view.events.filter((e) => e.state === 'live' && e.id !== not).slice(0, max)
}

// --- how Bugün draws an event (SPEC 4.2, 4.4) ---------------------------------------------------

export type { EventScore }

/** The event's score once it started (live, or done with its final score); null before, and without a score service. */
export function scoreOf(event: TodayEvent): EventScore | null {
  if (event.state !== 'live' && event.state !== 'done') return null
  return event.score || null
}

/** "16. Hafta" -> "16. hafta": a round inside a line. */
const lower = (text: string | null) => (text ? text.toLocaleLowerCase('tr') : '')

/**
 * The band's top line, left: "Süper Lig, 16. hafta"; a race names its Grand Prix with or without its
 * order, "Formula 1, Kuzey Denizi Grand Prix" (the session when it has no title, "Formula 1,
 * sıralama"); an event of a multi-sport channel its competition, else its title ("Kayaklı Koşu
 * Dünya Kupası").
 */
export function eventTop(event: TodayEvent): string {
  const league = event.competition ? event.competition.name : ''
  if (event.kind === 'race') return [league, event.title || lower(event.round)].filter(Boolean).join(', ')
  if (!event.sides) return league || event.title || ''
  return [league, lower(event.round)].filter(Boolean).join(', ')
}

/**
 * The band's top line, right: the score service's state while it has one; without it a live event
 * says when it began, "Başlangıç 20:00" (SPEC 4.5), and one starting soon its time, "20:30".
 */
export function eventState(event: TodayEvent): string {
  const score = scoreOf(event)
  if (event.state === 'live') return score ? score.state : `Başlangıç ${clockAt(event.start)}`
  return clockAt(event.start)
}

/**
 * The one line of an event without two sides to draw, or of a race without its order: "Kuzey Denizi
 * Grand Prix, yarış"; an event of a multi-sport channel its stage, "Kadınlar 10 km, Karlıtepe".
 */
export function eventTitleLine(event: TodayEvent): string {
  if (event.kind === 'race') return [event.title || (event.competition ? event.competition.name : ''), lower(event.round)].filter(Boolean).join(', ')
  if (event.competition) return [event.title, event.round].filter(Boolean).join(', ') || event.competition.name
  return event.round || event.title || ''
}

/**
 * A time-led row's name (SPEC 4.4): "Northbridge – Westhaven"; a finished match with its score,
 * "Sierra CF 3–1 Costa Azul" (only when a score service gave one); a race or another event by its line.
 */
export function eventRowName(event: TodayEvent): string {
  const score = scoreOf(event)
  if (event.sides && score && score.kind === 'match') return `${event.sides.home} ${score.home}–${score.away} ${event.sides.away}`
  if (event.sides) return eventName(event)
  return event.kind === 'race' ? eventTitleLine(event) : event.title || eventTitleLine(event)
}

/**
 * A time-led row's sub-line: "Süper Lig, Zirve Spor 1", "La Liga, muhtemelen A ya da B", "NBA, kanal
 * belli değil"; a finished one "La Liga, bitti. Tekrarı 23:00, Zirve Spor."
 */
export function eventRowSub(event: TodayEvent): string {
  if (event.state === 'done') return eventSub(event)
  const stage = !event.sides && event.kind === 'other' && event.title ? event.round : null
  return [event.competition ? event.competition.name : '', stage, eventChannelWords(event)].filter(Boolean).join(', ')
}

/** The channel words on a band (SPEC 4.3) when nobody picked one: "Zirve Spor 1", "Muhtemelen A ya da B", "Kanal belli değil". */
export function eventChannelSentence(event: TodayEvent): string {
  return capitalised(eventChannelWords(event))
}

/** "2026-12-25" -> "25 Aralık". */
export function dayMonth(day: string): string {
  const parts = day.split('-')
  const month = MONTHS[Number(parts[1]) - 1]
  return month ? `${Number(parts[2])} ${month}` : day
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

// --- the household's channel for an event (SPEC 4.3, 4.7) ----------------------------------------

/**
 * Stores `channel` as the household's channel for the event (null forgets it). The event changes at
 * once on this screen; the server tells every other screen (`today` event). A refusal puts the old
 * choice back and says why.
 */
export function chooseChannel(event: Pick<TodayEvent, 'id' | 'chosen'>, channel: { channelId: string; name: string } | null): Promise<void> {
  const before = event.chosen
  patchChosen(event.id, channel ? { channelId: channel.channelId, name: channel.name } : null)
  return api.chooseTodayChannel(event.id, channel ? channel.channelId : null).then(
    (answer) => patchChosen(event.id, answer.chosen),
    (error: unknown) => {
      patchChosen(event.id, before)
      toast(error instanceof Error ? error.message : String(error))
    },
  )
}

/** "Kanal seç" (SPEC 4.7): the event whose sheet is open, or null. The shell draws the sheet. */
const pick = createStore<{ id: string | null }>({ id: null })

export const pickStore: ReadStore<{ id: string | null }> = pick

export function openPick(id: string): void {
  pick.set({ id })
}

export function closePick(): void {
  if (pick.get().id !== null) pick.set({ id: null })
}
