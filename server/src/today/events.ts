// From the provider's programme guide to sports events: which programmes are a match, a race or a
// tennis match being shown live, which are replays of one, and which are neither (summaries, talk
// shows, pre-match studios, films). Pure functions driven by tables, no clock and no I/O.
//
// Precision beats recall: a wrong "match" on the household's home screen costs more than a missing
// one. So a programme only becomes an event when the guide says so plainly:
//   * a live mark ("/ Canlı", "- CANLI", "(Canlı)") on a programme that names a pair or a known
//     race or tennis event, on a sports channel; or
//   * an unmarked pair ("Kuzeyspor - Güney FK") that passes every rule of `UNMARKED` below.
// Everything else that names a pair or event is a replay of it, or nothing.
import { tidyWord } from '../catalog/display.ts'
import { type CompetitionEntry, type EventKind, type Sport, findCompetition, seasonOf, sportNamed, words } from './competitions.ts'
import { HOUR, MINUTE, localClock, localDate, localHour } from './time.ts'
import { MAX_DESC, MAX_TITLE, type Programme } from './xmltv.ts'

export type { EventKind } from './competitions.ts'
export type LiveMark = 'live' | 'replay' | 'none'

export interface Sides {
  home: string
  away: string
}

export interface Airing {
  /** Guide channel id. */
  channel: string
  start: number
  stop: number
}

export interface GuideEvent {
  /**
   * Competition key (without one, the sport the guide names, or "x") + folded sides (or title) +
   * Istanbul date of the start: the same across fetches. Two matches left with one id both end in their
   * start time (".1300").
   */
  id: string
  kind: EventKind
  competition: { key: string; name: string } | null
  /** For events without sides (a race, a ski race): what the guide calls it. */
  title: string | null
  sides: Sides | null
  /** Week or stage, as shown: "17. Hafta", "Son 64", "Yarış", "Kadınlar Takip, Karlıtepe / Norveç". */
  round: string | null
  season: string
  start: number
  stop: number
  liveMark: LiveMark
  /** Guide channel ids showing it, the one the event was read from first. */
  channels: string[]
  /** Later airings of the same event, earliest first. */
  replays: Airing[]
  /** What replays and earlier sightings are matched by: the folded sides or title. */
  key: string
}

/** Why a programme did not become an event. */
export type Reason =
  | 'magazine' // summaries, reports, talk and studio shows, pre-match shows
  | 'no-event' // nothing in it names a match or an event
  | 'studio-live' // live, but names no match or known event (a live talk show)
  | 'not-sport-channel' // on a channel whose guide is not sport: never an event, so not read further
  | 'single-title-unmarked' // a race or event name without a live mark
  | 'unmarked-night' // unmarked pair starting between 01:00 and 09:00
  | 'unmarked-uncorroborated' // unmarked pair, nothing else in the programme says it is a match
  | 'unmarked-short' // unmarked pair shorter than a match
  | 'unmarked-repeat' // the pair was already on earlier: a replay
  | 'unmarked-has-live-airing' // the guide marks another airing of the pair as the live one
  | 'unmarked-tennis' // tennis without a live mark: classics and replays of tennis are everywhere
  | 'replay' // marked as a replay and attached to its event
  | 'replay-without-event' // a replay of something not in the guide (played before it starts)
  | 'second-half' // the second part of a match split around a half-time programme
  | 'simulcast' // the same event on another channel at the same time
  | 'during-event' // another airing that starts while the event is still on: neither its channel nor a replay

/** The rules an unmarked pair must pass to count as a live event. */
export const UNMARKED = {
  /** Not starting in these Istanbul hours: night airings of a pair are replays of the evening. */
  nightFrom: 1,
  nightTo: 9,
  /** Shorter than this (both halves together) is a summary, not a match. */
  minMinutes: 40,
}

/**
 * Two airings of a pair on one channel are the two halves of one match when the second starts this
 * soon after the first ends or sooner, with or without a half-time programme between them, each is at
 * least `HALF_SHORTEST` long, and the two together are no longer than `HALVES_LONGEST`. Back to back,
 * the first must also be shorter than `HALF_LONGEST`: a row of an hour or more with nothing after it
 * is a whole programme. The second may run longer (extra time). Two short rows (summaries, clips)
 * never add up to a match.
 */
const HALF_TIME_GAP = 30 * MINUTE
const HALVES_LONGEST = 150 * MINUTE
const HALF_LONGEST = 60 * MINUTE
const HALF_SHORTEST = 40 * MINUTE
/** Two airings of one event on two channels start within this of each other. */
const SAME_START = 15 * MINUTE
/**
 * Two live airings of one match listed apart on one day (a channel joining late, two halves around a
 * long half-time show) start no later than this after the earlier one stops.
 */
const LONG_HALF_TIME = 45 * MINUTE
/**
 * A pair remembered from an earlier fetch makes an airing a replay only when it was on this much
 * earlier: a provider that moves a programme by a few minutes between fetches has not repeated it.
 */
const REMEMBERED_EARLIER = 90 * MINUTE
/** An event is not shown as on air longer than this after its start, whatever the guide says. */
const LONGEST: Record<EventKind, number> = { match: 3 * HOUR, race: 3 * HOUR, tennis: 6 * HOUR, other: 6 * HOUR }

// --- words of the grammars ---------------------------------------------------------------

/**
 * Folded words that make a title a programme about matches, not a match: each stem with the Turkish
 * endings it takes ("Özet", "Özeti", "Özetleri", "Stüdyosu", "Klasikleri", "Haberler"). Whole words
 * only, so a club whose name starts like one of them is not taken for a show.
 */
const MAGAZINE_STEMS = [
  'ozet', 'rapor', 'gol', 'analiz', 'yorum', 'haber', 'bulten', 'bolum', 'studyo', 'magazin', 'gundem', 'program', 'belgesel',
  'highlight', 'preview', 'review', 'unutulmaz', 'efsane', 'klasik', 'tahmin', 'transfer', 'roportaj', 'sohbet', 'kulis', 'tribun',
  'nostalji', 'paddock', 'arsiv',
]
const ENDINGS = ['', 's', 'i', 'u', 'si', 'su', 'ler', 'lar', 'leri', 'lari', 'lerinden', 'larindan', 'imiz', 'umuz', 'in', 'un', 'nin', 'nun']
const MAGAZINE_WORDS = new Set([
  ...MAGAZINE_STEMS.flatMap((stem) => ENDINGS.map((end) => stem + end)),
  // Words of their own: "Özel", "Maç Öncesi", "Yarış Sonrası", "Yarışa Doğru", "Maçın Ardından", "Sezonun Yarışları".
  'ozel', 'oncesi', 'sonrasi', 'dogru', 'ardindan', 'yarislari', 'maclari',
])
const MAGAZINE_PHRASES = [
  'mac basliyor', 'mac onu', 'mac sonu', 'maca dogru', 'devre arasi', 'one cikanlar', 'one cikanlari', 'haftanin golleri',
  'sezon ozeti', 'en iyi', 'en iyileri', 'macin ardindan', 'mac gunu ozel', 'kupa da',
]
/** In the description of a pair without a mark: words of a talk show about it, not the match itself. */
const TALK_STEMS = /(^|\s)degerlendir\w*/
/**
 * In a description, the words of a programme that talks about a match rather than shows it: the show
 * nouns above ("analizi", "röportaj", "özetleri"), a match before or after which it is (`AROUND_MATCH`)
 * and "değerlendiriyor". Narrower than a title's words: in a sentence "özel", "öncesi", "sonrası",
 * "doğru" and "gol" are everyday words ("galibiyet sonrası", "gol düellosu", "zirveye doğru"), and
 * "60 dk" is a length.
 */
const TALK_WORDS = new Set([...MAGAZINE_STEMS.filter((stem) => stem !== 'gol').flatMap((stem) => ENDINGS.map((end) => stem + end)), 'goller', 'golleri'])
const TALK_PHRASES = ['mac onu', 'mac sonu', 'one cikanlar', 'one cikanlari', 'haftanin golleri', 'sezon ozeti']
/**
 * A match, a race or a stage, as a sentence inflects it, then before, after or towards it: "maç öncesi",
 * "Güney FK maçı öncesi", "karşılaşması sonrası", "derbi öncesinde", "yarışın ardından", "maça doğru".
 */
const AROUND_MATCH =
  /(^|\s)(mac|maci|macin|maca|karsilasma|karsilasmasi|karsilasmanin|karsilasmaya|musabaka|musabakasi|musabakanin|derbi|derbisi|derbinin|derbiye|yaris|yarisi|yarisin|yarisa|etap|etabi|etabin|etaba)\s(oncesi\w*|sonrasi\w*|ardindan|dogru)(\s|$)/
/** A year written in the text: a year well before the programme's is an old match shown again. */
const YEAR = /(?:^|\D)((?:19|20)\d{2})(?!\d)/g
/** "55 DK", "20 DK": the length of a studio show, written into its title. */
const DURATION_MARK = /(?:^|\s)\d{1,3}\s?DK(?:\s|$|\/|-)/i

// Marks. "Kayıttan" (from a recording), "Ertelenmiş" (a deferred broadcast) and "Arşiv" say replay.
// "Naklen" says only that it is broadcast, and "Ertelenen Maç" is a postponed fixture being played:
// neither is a mark.
const MARK_WORD = '(?:canl[ıiIİ]|bant|banttan|tekrar[ıiIİ]?|live|replay|kay[ıiIİ]ttan|ertelenmi[sş]|ar[sş]iv)'
/** The mark words as `words` folds them, for the end of a title. */
const MARK_WORDS = new Set(['canli', 'bant', 'banttan', 'tekrar', 'tekrari', 'live', 'replay', 'kayittan', 'ertelenmis', 'arsiv'])
const START_MARKER = new RegExp(`^[\\s\\-–—/|(]*${MARK_WORD}(?:[\\s\\-–—/|):]+|$)`, 'i')
/** The multi-sport grammar puts the mark in brackets at the end of the description: "(Canlı)", "(Tekrar)". */
const BRACKET_MARK = /\(\s*(canl[ıiIİ]|tekrar[ıiIİ]?|bant|live|kay[ıiIİ]ttan|ertelenmi[sş]\s+yay[ıiIİ]n)\s*\)\s*$/i

const LIVE_WORDS = new Set(['canli', 'live'])
const REPLAY_WORDS = new Set(['bant', 'banttan', 'tekrar', 'tekrari', 'replay', 'kayittan', 'ertelenmis', 'arsiv', 'arsivden'])
/** A description sentence that calls the airing the replay of a match or race: "… oynanan maçın tekrarı". */
const REPLAY_OF_MATCH = /(^|\s)(macin|karsilasmanin|musabakanin|derbinin|yarisin|etabin)\stekrari(\s|$)/
/** Brackets at the end of a title that say which part of a match it is, or that it was postponed: left out. */
const PART_WORDS = new Set(['1', '2', 'ilk', 'ikinci', 'devre', 'yari', 'ertelenen', 'mac', 'maci', 'naklen'])

/** "(26-27)": the season mark of the broadcaster family's titles. */
const SEASON_MARK = /\(\s*(\d{2})\s*[-–/]\s*(\d{2})\s*\)/
/** "16. HAFTA", "13.Hafta" at the start of what follows the season mark. */
const WEEK_AT_START = /^\s*(\d{1,2})\s*\.\s*(hafta|haftası|tur|turu)(?=$|[\s\-–—/|:])/i
/** A stage instead of a week: "Son 64", "Çeyrek Final", "5. Eleme Turu", "Grup A", "Play-Off", "1. Maç" of a series. */
const STAGE_AT_START = /^\s*(son\s*\d{1,3}(?:\s*tur[uı]?)?|çeyrek\s*final|ceyrek\s*final|yarı\s*final|yari\s*final|final|play-?off|grup\s+[a-hA-H](?=$|[\s\-–—/|:])|\d{1,2}\s*\.\s*eleme\s*turu|\d{1,2}\s*\.\s*tur(?:u)?|\d{1,2}\s*\.\s*ma[çc](?:ı|i)?)(?=$|[\s\-–—/|:])/i
/** A week or stage named anywhere in a description sentence ("... 5. Eleme Turu'nda ..."). */
const ROUND_IN_TEXT = /(\d{1,2})\s*\.\s*(eleme turu|tur|hafta|ma[çc](?:ı|i)?(?=$|[\s,.;:)!?'’]))|(son\s*\d{1,3}(?:\s*turu)?|çeyrek final|yarı final)/i
/** Words that say a description is about a match being played. */
const MATCH_WORDS = /(^|\s)(mac|maci|macinda|macta|macin|karsilasma\w*|musabaka\w*|derbi\w*|karsi karsiya)(\s|$)/
/** Words after a pair in a description sentence that are not part of the away side's name. */
const DESC_TAIL = new Set(['mac', 'maci', 'macinda', 'karsilasma', 'karsilasmasi', 'karsilasmasinda', 'mucadele', 'mucadelesi', 'derbi', 'derbisi', 'canli', 'yayin', 'yayini', 'ile', 've'])

/**
 * Formula 1 session words, folded, with the session they name. A number before or after "Antrenman"
 * belongs to it ("1. Antrenman", "Antrenman 3"); "Turları", "Turu" and "Seansı" after a session word
 * add nothing. Read on whole words, never inside one ("Yarışa", "Yarışları" are no session).
 */
const SESSION_WORDS: Record<string, string> = {
  antrenman: 'Antrenman', antrenmani: 'Antrenman', siralama: 'Sıralama', siralamasi: 'Sıralama', sprint: 'Sprint', yaris: 'Yarış', yarisi: 'Yarış',
}
const SESSION_FILLERS = new Set(['turlari', 'turu', 'seansi', 'seans'])

/**
 * The kinds of programme a sports channel shows about a club or an event besides its matches, folded,
 * as the last word of a name takes them: in Turkish the kind is the head of the phrase ("… Basın
 * Toplantısı", "… Tanıtım Filmi", "… Kamp Günlüğü"). A side whose last word is one is that kind of
 * programme, not a team; a title without a description says nothing else (see `isPart`). No word that
 * also writes a round ("2. Tur") or ends a team's name ("Kuzey Gala") is one: a live pair stays a pair.
 */
const PROGRAMME_KINDS = new Set([
  'toplanti', 'toplantisi', 'tanitim', 'tanitimi', 'film', 'filmi', 'gunluk', 'gunlugu', 'toren', 'toreni', 'kura', 'kurasi',
  'cekilis', 'cekilisi', 'gecit', 'gecidi', 'yuruyus', 'yuruyusu', 'soylesi', 'soylesisi',
])

/** A word of a channel's name that makes it a sports channel: "Spor", "Sports", a brand written as one word with it, "NBA". */
const SPORT_WORD = /^(spor|sport)|(spor|sports?)(tv)?$/
const NOT_SPORT_WORDS = new Set(['transport', 'passport'])
const SPORT_NAME_WORDS = new Set(['nba', 'f1', 'tenis', 'tennis', 'golf'])
const isSportWord = (w: string): boolean => SPORT_NAME_WORDS.has(w) || (SPORT_WORD.test(w) && !NOT_SPORT_WORDS.has(w))

// --- small readers -----------------------------------------------------------------------

// The trims below walk the text from its ends by hand: a regular expression anchored at the end
// ("[-/ ]+$") retries a long run of dashes from every position, and one broken title of dashes
// would then hold the server for minutes.
const EDGE = /[\s\-–—/|:]/
const MARK_TAIL = /[\s\-–—/|)\]]/
const MARK_BEFORE = /[\s\-–—/|(:[]/

/** `text` without the separators at both ends. */
function trimEdges(text: string, edge: RegExp = EDGE): string {
  let a = 0
  let b = text.length
  while (a < b && edge.test(text[a])) a++
  while (b > a && edge.test(text[b - 1])) b--
  return text.slice(a, b)
}

/** "KUZEY - GUNEY - BANT -" -> "KUZEY - GUNEY": a mark word at the end, after a separator, is cut off. */
function cutEndMarker(text: string): string {
  let b = text.length
  while (b > 0 && MARK_TAIL.test(text[b - 1])) b--
  let a = b
  while (a > 0 && /\p{L}/u.test(text[a - 1])) a--
  if (a === b || !MARK_WORDS.has(words(text.slice(a, b)).join(' '))) return text
  if (a > 0 && !MARK_BEFORE.test(text[a - 1])) return text
  return text.slice(0, a > 0 && (text[a - 1] === '[' || text[a - 1] === '(') ? a - 1 : a)
}

/** "KUZEYSPOR - GUNEY FK (2. Devre)", "... (Ertelenen Maç)": a bracket at the end saying which part it is goes. */
function cutPartBracket(text: string): string {
  const m = /[([]([^()[\]]{1,30})[)\]]\s*$/.exec(text)
  if (!m || !words(m[1]).every((w) => PART_WORDS.has(w))) return text
  return text.slice(0, m.index)
}

export function stripMarkers(text: string): string {
  let t = text.trim()
  for (let i = 0; i < 3; i++) {
    const before = t
    t = cutPartBracket(cutEndMarker(t.replace(BRACKET_MARK, ''))).replace(START_MARKER, '').trim()
    if (t === before) break
  }
  return trimEdges(t).trim()
}

function marks(title: string, desc: string): LiveMark {
  const t = words(title)
  const bracket = BRACKET_MARK.exec(desc)?.[1]
  const inDesc = bracket ? words(bracket)[0] : ''
  const replay = t.some((w) => REPLAY_WORDS.has(w)) || REPLAY_WORDS.has(inDesc) || REPLAY_OF_MATCH.test(words(desc).join(' '))
  if (replay) return 'replay'
  const live = t.some((w) => LIVE_WORDS.has(w)) || LIVE_WORDS.has(inDesc)
  return live ? 'live' : 'none'
}

function isMagazine(text: string): boolean {
  if (DURATION_MARK.test(text)) return true
  const w = words(text)
  if (w.some((x) => MAGAZINE_WORDS.has(x))) return true
  const joined = ` ${w.join(' ')} `
  return MAGAZINE_PHRASES.some((p) => joined.includes(` ${p} `))
}

/** A description talks about a match (see `TALK_WORDS`). */
function talksAbout(desc: string): boolean {
  const w = words(desc)
  if (w.some((x) => TALK_WORDS.has(x))) return true
  const joined = ` ${w.join(' ')} `
  if (TALK_STEMS.test(joined) || TALK_PHRASES.some((p) => joined.includes(` ${p} `))) return true
  // Within a clause: "… Kupası maçı; ardından Formula 1" is a match, then another programme. (Only
  // a text that has the words side by side somewhere is split.)
  return AROUND_MATCH.test(joined) && desc.split(/[.;:!?,()]/).some((clause) => AROUND_MATCH.test(words(clause).join(' ')))
}

/**
 * "Kuzeyov - Güneyev. Maç öncesi ...": the text up to the end of its first sentence (a full stop after
 * a word of two letters or more, then a capital). An initial ("F. Kuzey") is no sentence end.
 */
function firstSentence(text: string): string {
  const end = /(?<=\p{L}\p{L})\.\s+(?=\p{Lu})/u.exec(text)
  return end ? text.slice(0, end.index) : text
}

/** The text names a year well before `year` ("2008 Tek Erkekler Finali"): an old match shown again. */
function namesOldYear(text: string, year: number): boolean {
  for (const m of text.matchAll(YEAR)) if (Number(m[1]) < year - 1) return true
  return false
}

const SIDE_CHARS = /^[\p{L}\p{N} .'’&-]+$/u

function cleanSide(raw: string): string | null {
  let s = raw.replace(/\s+/g, ' ')
  let a = 0
  while (a < s.length && /[\s.\-–—]/.test(s[a])) a++
  s = trimEdges(s.slice(a), /[\s\-–—]/)
  // A women's or age-group team written in brackets after the name: "Kuzeyspor (K)", "Kuzeyspor (U19)".
  const team = /\s*\(\s*(k|u\d{2})\s*\)$/i.exec(s)
  if (team) s = s.slice(0, team.index)
  if (s.length < 2 || s.length > 40 || !/\p{L}/u.test(s) || !SIDE_CHARS.test(s)) return null
  if (s.split(' ').length > 5) return null
  return team ? `${s} (${team[1].toUpperCase()})` : s
}

/**
 * "Kuzeyspor - Güney FK", "Kuzeyspor-Güney FK", "Kuzey Basket -Güney Koleji": two sides. A dash with
 * a space next to it splits first; a bare hyphen only when it is the only one ("Mont-Kuzey Ovası
 * - Dere FC" keeps its hyphenated name, "Kuzey-Ovası / Belçika" is no pair).
 */
export function splitPair(text: string): Sides | null {
  const t = text.trim()
  if (!t) return null
  const spaced = [...t.matchAll(/\s+[-–—]\s*|\s*[-–—]\s+/g)]
  let at: number
  let length: number
  if (spaced.length === 1) {
    at = spaced[0].index!
    length = spaced[0][0].length
  } else if (spaced.length === 0) {
    const bare = [...t.matchAll(/(?<=[\p{L}\p{N}.])[-–](?=[\p{L}\p{N}])/gu)]
    if (bare.length !== 1) return null
    at = bare[0].index!
    length = 1
  } else {
    return null
  }
  const home = cleanSide(t.slice(0, at))
  const away = cleanSide(t.slice(at + length))
  if (!home || !away || isPart(home) || isPart(away)) return null
  return { home, away }
}

/**
 * A side that is only a week, a stage or a session ("17. Hafta", "Final", "2. Antrenman", "Yarış"), or
 * that ends in a kind of programme ("Basın Toplantısı", see `PROGRAMME_KINDS`), is a part of the
 * programme, not a team: the dash before it separates an event or a club from its part.
 */
function isPart(side: string): boolean {
  const last = words(side).at(-1)
  if (last && PROGRAMME_KINDS.has(last)) return true
  const round = takeRound(side)
  if (round.round && !round.rest) return true
  const session = readSession(side)
  return !!session.session && !trimEdges(session.rest)
}

/** A description's words, folded, each with whether it starts with a capital there. */
type Written = Array<{ word: string; capital: boolean }>

/**
 * How a description writes a side: 'name' when a word of it starts with a capital there at least
 * once, 'phrase' when its words are there only in small letters, null when it is not there.
 */
function writtenAs(side: string, desc: Written): 'name' | 'phrase' | null {
  const own = new Set(ownWords(side))
  if (own.size === 0) return null
  let found: 'phrase' | null = null
  for (const w of desc) {
    if (!own.has(w.word)) continue
    if (w.capital) return 'name'
    found = 'phrase'
  }
  return found
}

/**
 * The description writes one side as a name and the other in small letters, as an ordinary phrase
 * ("Kuzeyspor'un kulüp gecesi"): that side is no team, so the title is no pair.
 */
function writesOneAsPhrase(sides: Sides, desc: string): boolean {
  if (!desc) return false
  const written: Written = Array.from(desc.matchAll(/[\p{L}\p{N}]+/gu), (m) => ({ word: words(m[0]).join(''), capital: /^\p{Lu}/u.test(m[0]) }))
  const home = writtenAs(sides.home, written)
  const away = writtenAs(sides.away, written)
  return (home === 'name' && away === 'phrase') || (home === 'phrase' && away === 'name')
}

/**
 * Capitals calmed side by side ("KUZEYSPOR" -> "Kuzeyspor"); mixed case is kept as written. A word
 * with a letter only Turkish writes (Ş, Ğ, İ, ı) is lowered the Turkish way, so a capital I becomes ı
 * ("KASIRGAŞEHİR" -> "Kasırgaşehir"); other words keep the catalogue's rule, which writes I as i
 * (foreign names, and Turkish ones a guide wrote without Turkish letters).
 */
function calm(side: string): string {
  if (/\p{Ll}/u.test(side)) return side
  return side
    .split(' ')
    .map((word) => (/[ŞĞİ]/.test(word) ? word.split(/([-'’])/).map((part) => (part.length > 1 ? part.charAt(0) + part.slice(1).toLocaleLowerCase('tr') : part)).join('') : tidyWord(word)))
    .join(' ')
}

/** Words of a side that tell teams apart: initials, "FK", "SK" and the like left out. */
const CLUB_AFFIXES = new Set(['fk', 'sk', 'fc', 'bk', 'jk', 'as', 'ac', 'cf', 'sc', 'cd', 'us', 'the'])
export function sideWords(side: string): string[] {
  return words(side).filter((w) => w.length >= 3 && !CLUB_AFFIXES.has(w))
}

/**
 * The description names the title's side, the same or in full: every word of the title's side is in
 * it ("KUZEY KOLEJI" and "Kuzey Koleji", "KK Çınar" and "Kuzeykent Çınar").
 */
function sameNames(titleSide: string, descSide: string): boolean {
  const t = sideWords(titleSide)
  const d = sideWords(descSide)
  return t.length > 0 && t.every((w) => d.includes(w))
}

/** "Güney FK maçı", "Batı FK karşılaşması": the sentence words after a pair in a description go. */
function cutTail(side: string): string {
  const parts = side.split(' ')
  while (parts.length > 1 && DESC_TAIL.has(words(parts[parts.length - 1]).join(''))) parts.pop()
  return parts.join(' ')
}

// --- the same team, the same pair --------------------------------------------------------

/** Words that make a team another team of the same club: women's, an age group, a sport section. */
const TEAM_MARKERS: Record<string, string> = {
  kadin: 'kadin', kadinlar: 'kadin', women: 'kadin', womens: 'kadin', bayan: 'kadin', bayanlar: 'kadin',
  basket: 'basketbol', basketbol: 'basketbol', voleybol: 'voleybol', hentbol: 'hentbol', futsal: 'futsal',
}
/** Words many club names share: on their own they tell no team apart ("Kuzey City" is not "Kuzey United"). */
const GENERIC_WORDS = new Set([
  'spor', 'sport', 'sports', 'kulubu', 'club', 'futbol', 'united', 'city', 'real', 'sporting', 'athletic', 'atletico', 'genclik',
  'belediye', 'belediyesi', 'belediyespor', 'koleji', 'kolej', 'olimpik', 'idman', 'yurdu', 'birlik', 'birligi', 'rovers', 'town', 'county',
])

interface Identity {
  /** Folded words of the name: initials, "FK" and the like, and the markers left out. */
  core: string[]
  /** Women's, age group, sport section: "kadin", "u19", "basketbol". */
  markers: string
  joined: string
}

function identity(side: string): Identity {
  const markers = new Set<string>()
  if (/\(\s*k\s*\)/i.test(side)) markers.add('kadin')
  const core: string[] = []
  for (const w of words(side)) {
    const marker = TEAM_MARKERS[w] ?? (/^u\d{2}$/.test(w) ? w : null)
    if (marker) markers.add(marker)
    else if (w.length >= 3 && !CLUB_AFFIXES.has(w)) core.push(w)
  }
  return { core, markers: [...markers].sort().join(' '), joined: core.join('') }
}

/**
 * Two programmes name the same team: the same women's, age-group and sport words, and the same name
 * (written together or apart, "Kuzeyspor" and "Kuzey Spor") or one name wholly inside the other with
 * a word of its own ("Kuzeyspor" and "Kuzeyspor Kulübü"). Never by a shared beginning of a word, and
 * never by a word as common as "City" alone.
 */
export function sameSide(a: string, b: string): boolean {
  return sameTeam(identity(a), identity(b))
}

/**
 * Nothing in the two names says they are different teams: the same women's, age-group and sport
 * words, and every word of the shorter name is in the longer one, a word as common as "City"
 * included, and a "-spor" written or not ("M. City" and "Manchester City", "Kuzeyspor" and
 * "Kuzey"; never "Kuzeyspor" and "Güneyspor"). Not enough to call
 * them the same team: for a caller that already knows the match from its other side.
 */
export function sideMayBe(a: string, b: string): boolean {
  const x = identity(a)
  const y = identity(b)
  if (x.markers !== y.markers) return false
  // "Kuzeyspor" and "Kuzey": a club's "-spor" is written by one source and left out by another.
  const stem = (w: string) => (w.length >= 8 && w.endsWith('spor') ? w.slice(0, -4) : w)
  const [short, long] = x.core.length <= y.core.length ? [x.core.map(stem), y.core.map(stem)] : [y.core.map(stem), x.core.map(stem)]
  return short.every((w) => long.includes(w))
}

/**
 * The two names share a word that tells a team from others ("Mavi Kuzeyspor" and "Kuzey Belediye":
 * a sponsor before the name in one source, the town's full name in the other), "-spor" written or
 * not, and the same women's, age-group and sport words. Two clubs of one town share such a word too
 * ("Kuzey United", "Kuzey City" share none; "Real Kuzey", "Atletik Kuzey" do), so alone it proves
 * nothing: for a caller that has the other side as well.
 */
export function sidesShareWord(a: string, b: string): boolean {
  const x = identity(a)
  const y = identity(b)
  if (x.markers !== y.markers) return false
  const own = (id: Identity) => id.core.filter((w) => !GENERIC_WORDS.has(w)).map((w) => (w.length >= 8 && w.endsWith('spor') ? w.slice(0, -4) : w)).filter((w) => w.length >= 4)
  const other = own(y)
  return own(x).some((w) => other.includes(w))
}

function sameTeam(x: Identity, y: Identity): boolean {
  if (x.markers !== y.markers || !x.joined || !y.joined) return false
  if (x.joined === y.joined) return true
  const [short, long] = x.core.length <= y.core.length ? [x, y] : [y, x]
  return short.core.some((w) => !GENERIC_WORDS.has(w)) && short.core.every((w) => long.core.includes(w))
}

/** The same pair, home and away as written: a reversed fixture is another match. */
export function sameSides(a: Sides, b: Sides): boolean {
  return sameSide(a.home, b.home) && sameSide(a.away, b.away)
}

/** Keys a team can be found by: any team it is the same as shares one (see `sameSide`). */
function teamKeys(id: Identity): string[] {
  if (!id.joined) return []
  return [`j:${id.joined}`, ...id.core.filter((w) => !GENERIC_WORDS.has(w)).map((w) => `w:${w}`)]
}

const teamsOf = (sides: Sides): [Identity, Identity] => [identity(sides.home), identity(sides.away)]

/** The words of a side that tell its team from others: no "FK", no sport or women's word, and words as common as "City" only when it has no other. */
function ownWords(side: string): string[] {
  const core = identity(side).core
  const own = core.filter((w) => !GENERIC_WORDS.has(w))
  return own.length ? own : core
}

function slug(text: string, max = 40): string {
  return words(text).join('-').slice(0, max).replace(/-+$/, '')
}

function sideKey(side: string): string {
  const own = sideWords(side)
  if (/\(\s*k\s*\)/i.test(side) && !own.includes('kadin')) own.push('kadin')
  return own.join('-') || slug(side)
}

export function pairKey(sides: Sides): string {
  return `${sideKey(sides.home)}.${sideKey(sides.away)}`
}

function titleKey(title: string, round: string | null): string {
  return `${slug(title, 60)}.${slug(round ?? '', 60)}`
}

// --- sports channels ---------------------------------------------------------------------

/**
 * Guide channels whose guide is sport. A channel counts when its guide id, a name the guide gives it
 * or the name of a catalogue channel carrying its id has a sports word in it ("Spor", "Sports",
 * a brand name ending in one, "NBA"), or when its own guide holds three or more titles in the broadcaster family's
 * grammar (a known competition followed by a season mark). A general channel never counts, so a
 * film called "X - Y" there is never a match, and neither is a national-team match on a general
 * channel (the price of precision).
 */
export function sportChannels(programmes: Programme[], names: Map<string, string[]> = new Map()): Set<string> {
  const out = new Set<string>()
  const grammar = new Map<string, number>()
  const ids = new Set<string>()
  for (const p of programmes) {
    ids.add(p.channel)
    const m = SEASON_MARK.exec(p.title)
    if (m && findCompetition(p.title.slice(0, m.index))) grammar.set(p.channel, (grammar.get(p.channel) ?? 0) + 1)
  }
  for (const id of new Set([...ids, ...names.keys()])) {
    const all = [id, ...(names.get(id) ?? [])]
    if (all.some((n) => words(n).some(isSportWord)) || (grammar.get(id) ?? 0) >= 3) out.add(id)
  }
  return out
}

// --- reading one programme ---------------------------------------------------------------

interface Reading {
  p: Programme
  kind: EventKind
  competition: CompetitionEntry | null
  sides: Sides | null
  title: string | null
  round: string | null
  seasonMark: string | null
  mark: LiveMark
  /** The programme's own text backs up the pair: a short description naming it, a known competition, match words. */
  corroborated: boolean
  key: string
  /** Read from the description's pair, the nicer casing. */
  fromDesc: boolean
  /** The competition's sport, or the sport the text names ("Voleybol maçında ..."). */
  sport: Sport | null
  /** The two sides as teams, worked out once (see `sameSide`). */
  teams: [Identity, Identity] | null
}

type Read = { reading: Reading } | { reason: Reason }

function roundText(raw: string): string {
  const week = /^(\d{1,2})\s*\.\s*(hafta|haftası|tur|turu)$/i.exec(raw.trim())
  if (week) return `${week[1]}. ${week[2].toLowerCase().startsWith('haf') ? 'Hafta' : 'Tur'}`
  const stage = raw.trim().replace(/\s+/g, ' ').replace(/\s*\.\s*/g, '. ').replace(/\.\s*$/, '')
  // Capitals calmed ("SON 16 TURU" -> "Son 16 Turu"), a single letter kept ("Grup A").
  const calmed = stage.split(' ').map((w) => (/^[\p{Lu}-]+$/u.test(w) && w.length > 1 ? w.charAt(0) + w.slice(1).toLocaleLowerCase('tr') : w))
  return calmed.map((w, i) => (i === 0 || /^\d/.test(w) ? w.charAt(0).toUpperCase() + w.slice(1) : w)).join(' ')
}

function roundIn(text: string): string | null {
  const m = ROUND_IN_TEXT.exec(text)
  if (!m) return null
  // "serinin 2. maçı": the game of a series, as "2. Maç".
  if (m[1] && /^ma/i.test(m[2])) return `${m[1]}. Maç`
  if (m[1]) return `${m[1]}. ${m[2].split(' ').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ')}`
  return roundText(m[3])
}

/** What follows a competition's name in a title, when the title starts with it. */
function afterCompetition(title: string, found: ReturnType<typeof findCompetition>): string | null {
  if (!found || found.from !== 0) return null
  // Walk the raw words until as many folded words as the spelling has are passed.
  const raw = title.split(/(\s+)/)
  let seen = 0
  let cut = 0
  for (let i = 0; i < raw.length && seen < found.to; i++) {
    cut += raw[i].length
    seen += words(raw[i]).length
  }
  if (seen !== found.to) return null
  // "NBA: Kuzey - Güney": the colon written onto the name is a separator, not part of it.
  while (cut > 0 && /[:\-–—|/]/.test(title[cut - 1])) cut--
  return title.slice(cut)
}

/** A week or a stage at the start ("16. Hafta", "Play-Off 1. Maç"), up to two of them, as one round. */
function takeRound(rest: string): { round: string | null; rest: string } {
  const found: string[] = []
  for (let i = 0; i < 2; i++) {
    const m = WEEK_AT_START.exec(rest) ?? STAGE_AT_START.exec(rest)
    if (!m) break
    found.push(roundText(m[0]))
    rest = trimEdges(rest.slice(m[0].length))
  }
  return { round: found.length ? found.join(' ') : null, rest }
}

/**
 * The Formula 1 session a text names, and the text without it: "Kuzeyland GP Yarışı" -> "Yarış",
 * "Kuzeyland GP"; "Kuzeyland GP Antrenman 3" -> "3. Antrenman", "Kuzeyland GP".
 */
export function readSession(text: string): { session: string | null; rest: string } {
  const tokens = text.split(' ').filter(Boolean)
  const folded = tokens.map((t) => words(t).join(''))
  const keep: string[] = []
  const found: string[] = []
  let number: string | null = null
  for (let i = 0; i < tokens.length; i++) {
    const f = folded[i]
    const session = SESSION_WORDS[f]
    if (session) {
      if (session === 'Antrenman') {
        const before = i > 0 && /^\d$/.test(folded[i - 1]) && keep.length && keep[keep.length - 1] === tokens[i - 1] ? folded[i - 1] : null
        const after = /^\d$/.test(folded[i + 1] ?? '') ? folded[i + 1] : null
        if (before) keep.pop()
        if (after) i++
        number = before ?? after
      }
      found.push(session)
      while (SESSION_FILLERS.has(folded[i + 1] ?? '')) i++
      continue
    }
    keep.push(tokens[i])
  }
  if (found.length === 0) return { session: null, rest: text }
  let session: string
  if (found.includes('Sprint')) session = found.includes('Sıralama') ? 'Sprint Sıralama' : 'Sprint'
  else if (found.includes('Sıralama')) session = 'Sıralama'
  else if (found.includes('Antrenman')) session = number ? `${number}. Antrenman` : 'Antrenman'
  else session = 'Yarış'
  return { session, rest: keep.join(' ') }
}

/**
 * "Kuzeyland GP Basın Toplantısı" -> "Kuzeyland GP", "Basın Toplantısı": the text up to the Grand
 * Prix's name, and what follows it (a year left out).
 */
function atGrandPrix(text: string): [string, string] {
  const tokens = text.split(' ').filter(Boolean)
  const folded = tokens.map((t) => words(t).join(''))
  let end = -1
  folded.forEach((f, i) => {
    if (f === 'gp' || f === 'gpsi' || ((f === 'prix' || f === 'prixsi') && folded[i - 1] === 'grand')) end = i
  })
  if (end === -1) return [text, '']
  const tail = tokens.slice(end + 1).filter((t, i) => !/^\d+$/.test(folded[end + 1 + i]))
  return [tokens.slice(0, end + 1).join(' '), trimEdges(tail.join(' '))]
}

/** A Grand Prix named in so many words: "Kuzeyland GP", "Kuzeyland Grand Prix", "Kuzeyland GP'si". */
function namesGrandPrix(text: string): boolean {
  const w = words(text)
  return w.includes('gp') || w.includes('gpsi') || (w.includes('grand') && (w.includes('prix') || w.includes('prixsi')))
}

export function readProgramme(p: Programme, sport: boolean): Read {
  // Fields longer than any guide writes are broken: the title drops the programme, the description is ignored.
  if (p.title.length > MAX_TITLE) return { reason: 'no-event' }
  const title = p.title.replace(/\s+/g, ' ').trim()
  const desc = p.desc.length > MAX_DESC ? '' : p.desc.replace(/\s+/g, ' ').trim()
  if (isMagazine(title)) return { reason: 'magazine' }
  const mark = marks(title, desc)
  const season = SEASON_MARK.exec(title)
  const seasonMark = season ? `20${season[1]}-${season[2]}` : null
  const bracket = BRACKET_MARK.test(desc)

  // The pair, from the title: a leading competition, week and stage are not part of it.
  let competition: CompetitionEntry | null = null
  let round: string | null = null
  /** What the title says besides its competition, season mark, round and mark. */
  let rest: string
  if (season) {
    competition = findCompetition(title.slice(0, season.index), desc)?.entry ?? null
    const taken = takeRound(stripMarkers(title.slice(season.index + season[0].length)))
    round = taken.round
    rest = stripMarkers(taken.rest)
  } else {
    competition = findCompetition(title, desc)?.entry ?? null
    rest = stripMarkers(title)
    const after = afterCompetition(rest, findCompetition(rest))
    if (after !== null) {
      const taken = takeRound(stripMarkers(after))
      round = taken.round
      rest = stripMarkers(taken.rest)
    }
  }
  // What the title says, and what the description says on its own: an unmarked pair needs more than
  // the title's competition (see `corroborated` below).
  const titleRound = round
  const titleCompetition = competition
  const descCompetition = desc ? (findCompetition(desc, title)?.entry ?? null) : null
  const descRound = roundIn(desc)
  competition ??= descCompetition
  round ??= descRound
  let sportOf = competition?.sport ?? sportNamed(`${title} ${desc}`)
  // A race is never a pair: a dash in "Formula 1 Kuzeyland GP - Yarış" separates the Grand Prix from
  // its session or part, not two sides. The title decides: a race named only in the description
  // ("Maçın ardından Formula 1 …") does not stop the title's pair.
  const racing = competition?.kind === 'race'
  const titleSides = titleCompetition?.kind === 'race' ? null : splitPair(rest)
  // Talk words in the description ("analizi", "maç öncesi", "değerlendiriyor") make it a programme
  // about the event, unless the guide marks it live and names the event itself (a pair names it; see
  // below for the rest). The competition and round it names do not outrank them: a panel on the cup's
  // fifth round names both.
  const talking = talksAbout(desc)
  const talk = mark !== 'live' && talking

  // The pair, from a short description that is just the pair ("Kuzeyspor - Güney FK"), maybe with a
  // sentence word after it ("... maçı").
  const shortDesc = firstSentence(stripMarkers(desc))
  const split = !racing && shortDesc.length <= 60 ? splitPair(shortDesc) : null
  const descSides = split ? { home: split.home, away: cutTail(split.away) } : null

  let sides: Sides | null = null
  let fromDesc = false
  if (titleSides && descSides && sameNames(titleSides.home, descSides.home) && sameNames(titleSides.away, descSides.away)) {
    sides = descSides
    fromDesc = true
  } else if (titleSides) {
    sides = titleSides
  } else if (descSides && (season || competition) && !rest) {
    // The title is only the competition, week and mark ("Süper Lig 17. Hafta / Canlı"); a title with
    // anything more ("Süper Lig Stüdyosu", "BSL Maçın Öyküsü") is a show about the pair in its description.
    sides = descSides
    fromDesc = true
  }
  // Both sides must be teams. Without a live mark, a side the description writes as an ordinary phrase
  // while it writes the other as a name is none. A live mark outranks the description's casing: an
  // everyday word in it ("güney tribünü") says nothing against a pair the guide marks live.
  if (sides && !fromDesc && mark !== 'live' && writesOneAsPhrase(sides, desc)) sides = null

  if (sides) {
    if (!sport) return { reason: 'not-sport-channel' }
    // Nor is such a race the pair's competition. (A tournament is: the pair is then a tennis match,
    // which never counts without a live mark.)
    if (competition?.kind === 'race') {
      competition = null
      sportOf = sportNamed(`${title} ${desc}`)
    }
    const folded = ` ${words(desc).join(' ')} `
    const named = (s: string) => sideWords(s).some((w) => folded.includes(` ${w}`))
    // A description that talks about the pair ("... değerlendiriyor", "özel sohbet") backs up a talk show, not a match.
    // The title's competition alone backs up nothing: "Süper Lig Kuzeyspor - Basın Toplantısı" splits
    // at its dash like a match. A week or stage in the title does (the broadcaster family writes both
    // with the season mark), and so does a description that is the pair, names both sides, names a
    // competition or a round, or says it is a match. A description that names one side and not the
    // other is about that club ("Güney FK maçı için Kuzeyspor taraftarları …"), not a match of the pair:
    // it backs nothing. The title's own week or stage still does.
    const mentions = (s: string) => ownWords(s).some((w) => folded.includes(` ${w}`))
    const oneSided = !fromDesc && mentions(sides.home) !== mentions(sides.away)
    const said = fromDesc || (named(sides.home) && named(sides.away)) || !!descCompetition || !!descRound || MATCH_WORDS.test(folded)
    const corroborated = !talk && (!!titleRound || (said && !oneSided))
    const kind: EventKind = competition?.kind === 'tennis' ? 'tennis' : 'match'
    const shown = { home: calm(sides.home), away: calm(sides.away) }
    return { reading: { p, kind, competition, sides: shown, title: null, round, seasonMark, mark, corroborated, key: pairKey(shown), fromDesc, sport: sportOf, teams: teamsOf(shown) } }
  }

  // No pair: a race, a tennis event or a single-title event of the multi-sport grammar. In that grammar
  // the description's first sentence names the programme and its stage ("Kuzeyland Grand Prix , Yarış
  // (Canlı)"), so a show word there makes it a show, as in a title, marked or not. An old year in the
  // text makes it an archive programme, marked or not. Talk in the description makes it a programme
  // about the event unless the guide marks it live and names the event itself: the session of a race,
  // the pair of a tennis match. Without them a live mark says only that a studio is live.
  const first = firstSentence(stripMarkers(desc))
  const stage = first.split(/\s*,\s*/).map((x) => x.trim()).filter(Boolean)
  const year = Number(localDate(p.start).slice(0, 4))
  const shownAsShow = (bracket && isMagazine(first)) || namesOldYear(`${title} ${desc}`, year)
  const chat = (named: boolean) => talking && !(mark === 'live' && named)
  if (competition?.kind === 'race' || competition?.kind === 'tennis') {
    if (!sport) return { reason: 'not-sport-channel' }
    if (shownAsShow) return { reason: 'magazine' }
    let name = stripMarkers(title).replace(/^\s*(19|20)\d{2}\s+/, '')
    if (competition.kind === 'race') {
      // "Formula 1 Kuzeyland GP Yarış": the Grand Prix is the title; a tennis title keeps its name whole ("ATP Finals").
      const after = afterCompetition(name, findCompetition(name))
      if (after !== null) name = trimEdges(after)
      // Session words count in the title; in the description only in the multi-sport grammar, where
      // the stage and the mark live ("Kuzeyland Grand Prix , Yarış (Canlı)"). A dash in the title
      // separates the Grand Prix from its session ("Kuzeyland GP - Yarış"). Without a session, a part
      // that is neither ("Kuzeyland GP - Basın Toplantısı"), or words after the Grand Prix's name
      // ("Kuzeyland GP Basın Toplantısı"), make it a programme about the race.
      let session: string | null = null
      let grandPrix: string | null = null
      const others: string[] = []
      const tails: string[] = []
      const parts = name.split(/\s+[-–—]\s*|\s*[-–—]\s+/).map((x) => trimEdges(x)).filter(Boolean)
      for (const part of parts) {
        const own = readSession(part)
        const rest = trimEdges(own.rest)
        if (own.session) session ??= own.session
        if (!rest) continue
        if (!namesGrandPrix(rest)) {
          others.push(rest)
          continue
        }
        const [gp, tail] = atGrandPrix(rest)
        grandPrix ??= gp
        if (tail) tails.push(tail)
      }
      if (!session && (tails.length > 0 || (parts.length > 1 && others.length > 0))) return { reason: 'magazine' }
      name = grandPrix ?? others[0] ?? ''
      if (!session && bracket) {
        // A stage part is a session only when nothing but the session, or the Grand Prix, is left of it.
        for (const part of stage) {
          const s = readSession(part)
          const left = trimEdges(s.rest)
          if (s.session && (!left || namesGrandPrix(left))) {
            session = s.session
            if (!name && left) name = left
          } else if (!name && namesGrandPrix(part)) {
            name = part
          }
        }
      }
      if (chat(!!session)) return { reason: 'magazine' }
      const shownTitle = name || competition.name
      // Without a mark, only a session of a Grand Prix named as such backs it up.
      const corroborated = !!session && namesGrandPrix(shownTitle)
      return { reading: { p, kind: 'race', competition, sides: null, title: shownTitle, round: session, seasonMark, mark, corroborated, key: titleKey(shownTitle, session), fromDesc: false, sport: sportOf, teams: null } }
    }
    const pair = stage.map(splitPair).find(Boolean) ?? null
    const roundOf = stage.filter((x) => !splitPair(x)).join(', ') || null
    if (chat(!!pair)) return { reason: 'magazine' }
    if (pair) {
      const shown = { home: calm(pair.home), away: calm(pair.away) }
      return { reading: { p, kind: 'tennis', competition, sides: shown, title: name || competition.name, round: roundOf, seasonMark, mark, corroborated: true, key: pairKey(shown), fromDesc: true, sport: sportOf, teams: teamsOf(shown) } }
    }
    const shownTitle = name || competition.name
    return { reading: { p, kind: 'tennis', competition, sides: null, title: shownTitle, round: roundOf, seasonMark, mark, corroborated: false, key: titleKey(shownTitle, roundOf), fromDesc: false, sport: sportOf, teams: null } }
  }
  if (bracket && sport) {
    const name = stripMarkers(title)
    const stageText = stage.join(', ') || null
    if (!name) return { reason: 'no-event' }
    if (shownAsShow || chat(false)) return { reason: 'magazine' }
    return { reading: { p, kind: 'other', competition, sides: null, title: name, round: stageText, seasonMark, mark, corroborated: false, key: titleKey(name, stageText), fromDesc: false, sport: sportOf, teams: null } }
  }
  return { reason: mark === 'live' ? 'studio-live' : 'no-event' }
}

// --- the whole guide ---------------------------------------------------------------------

/** An airing of a pair or a titled event (a race session), kept across fetches. */
export interface Sighting {
  /** The pair or title key (see `pairKey`). */
  key: string
  start: number
  /** The guide channel it was on; '' when not known (a file written before channels were kept). */
  channel: string
  /** Competition key, and the sport, season and round the airing named: another match when they differ. */
  competition: string | null
  sport: Sport | null
  season: string | null
  round: string | null
}

/** The span each guide channel's programmes cover in a guide: what it says about that channel's day. */
export type Coverage = Map<string, { from: number; to: number }>

export function coverageOf(programmes: Programme[]): Coverage {
  const out: Coverage = new Map()
  for (const p of programmes) {
    const c = out.get(p.channel)
    if (!c) out.set(p.channel, { from: p.start, to: p.stop })
    else {
      if (p.start < c.from) c.from = p.start
      if (p.stop > c.to) c.to = p.stop
    }
  }
  return out
}

/** The guide covers this moment on this channel: if something was on there then, the guide shows it. */
export function covers(coverage: Coverage, channel: string, at: number): boolean {
  const c = coverage.get(channel)
  return !!c && c.from <= at && at < c.to
}

/** Sightings of one match, kept one per competition, season and round (the earliest). */
export function sightingId(s: Sighting): string {
  return `${s.competition ?? s.sport ?? '-'}|${s.season ?? '-'}|${s.round ? slug(s.round) : '-'}|${s.key}`
}

export interface RecognizeOptions {
  /** Guide channel id -> names (the guide's display names, catalogue names) for telling sports channels. */
  channelNames?: Map<string, string[]>
  /**
   * Airings seen in earlier fetches (see `Recognition.seen`): an unmarked pair or race session shown
   * before is a replay, even when that first airing has scrolled out of the guide. A plain number is
   * the start of a sighting of the pair key it is stored under, on a channel not known.
   */
  history?: Map<string, Sighting | number>
  /** Keep a line per programme saying what became of it (for measuring on a real guide). */
  explain?: boolean
}

export interface Recognition {
  events: GuideEvent[]
  rejected: Partial<Record<Reason, number>>
  /** Every airing read, the earliest of each match (by `sightingId`): for the caller's history. */
  seen: Map<string, Sighting>
  /** Guide channels that carry match, race or event programmes (events or replays). */
  eventChannels: Set<string>
  sport: Set<string>
  decisions?: Array<{ programme: Programme; outcome: string }>
}

interface Candidate {
  r: Reading
  start: number
  stop: number
  parts: number
}

/** Not the same competition, or not the same sport (a volleyball and a football match of the same clubs). */
function compatible(a: Reading, b: Reading): boolean {
  if (a.competition && b.competition) return a.competition.key === b.competition.key
  return !a.sport || !b.sport || a.sport === b.sport
}

function sameThing(a: Reading, b: Reading): boolean {
  if (!compatible(a, b)) return false
  if (a.teams && b.teams) return sameTeam(a.teams[0], b.teams[0]) && sameTeam(a.teams[1], b.teams[1])
  if (!a.sides && !b.sides) return a.key === b.key
  return false
}

/** The same two teams in the same sport, whatever competition either names. */
function sameClubs(a: Reading, b: Reading): boolean {
  if (!a.teams || !b.teams || (a.sport && b.sport && a.sport !== b.sport)) return false
  return sameTeam(a.teams[0], b.teams[0]) && sameTeam(a.teams[1], b.teams[1])
}

/**
 * The same pair in another match: another season ("(25-26)" against this season) or another round
 * ("2. Hafta" against "17. Hafta", "Final" against "5. Eleme Turu"). Such an airing is never this
 * match's replay, nor a sign that this match was shown before.
 */
function otherMatch(a: Reading, b: Reading): boolean {
  if (a.seasonMark || b.seasonMark) {
    const competition = a.competition ?? b.competition
    const seasonA = a.seasonMark ?? seasonOf(competition, localDate(a.p.start))
    const seasonB = b.seasonMark ?? seasonOf(competition, localDate(b.p.start))
    if (seasonA !== seasonB) return true
  }
  return !!a.round && !!b.round && slug(a.round) !== slug(b.round)
}

/**
 * Keys a reading can be found by: any reading that may be the same thing shares one. A pair is kept
 * under a key of its home team joined with one of its away team, so that a club playing many
 * opponents in one guide is never compared with all of them (`sameThing` asks for both teams).
 */
function keysOf(r: Reading): string[] {
  if (!r.teams) return [`t:${r.key}`]
  const away = teamKeys(r.teams[1])
  return teamKeys(r.teams[0]).flatMap((home) => away.map((a) => `${home}|${a}`))
}

/** Items kept under keys, so that "the same thing as" is asked of a few items, never of the whole guide. */
class Near<T> {
  private readonly map = new Map<string, T[]>()
  add(keys: string[], item: T): void {
    for (const key of new Set(keys)) {
      const list = this.map.get(key)
      if (list) list.push(item)
      else this.map.set(key, [item])
    }
  }
  of(keys: string[]): T[] {
    if (keys.length === 1) return this.map.get(keys[0]) ?? []
    const out = new Set<T>()
    for (const key of keys) for (const item of this.map.get(key) ?? []) out.add(item)
    return [...out]
  }
}

function sightingOf(r: Reading): Sighting {
  const season = r.seasonMark ? seasonOf(r.competition, localDate(r.p.start), r.seasonMark) : null
  return { key: r.key, start: r.p.start, channel: r.p.channel, competition: r.competition?.key ?? null, sport: r.sport, season, round: r.round }
}

/** A sighting from an earlier fetch that makes this airing a replay: the same match, well before it. */
function shownBefore(r: Reading, start: number, s: Sighting): boolean {
  if (s.start >= start - REMEMBERED_EARLIER) return false
  if (r.competition && s.competition) {
    if (r.competition.key !== s.competition) return false
  } else if (r.sport && s.sport && r.sport !== s.sport) return false
  if (s.season && s.season !== seasonOf(r.competition, localDate(start), r.seasonMark)) return false
  return !r.round || !s.round || slug(r.round) === slug(s.round)
}

/** Competition key (or, without one, the sport the guide names, or "x"), the sides or title and round, and the Istanbul date. */
function idOf(r: Reading, start: number): string {
  const comp = r.competition?.key ?? r.sport ?? 'x'
  const date = localDate(start)
  if (r.sides) return `${comp}.${pairKey(r.sides)}.${date}`
  return `${comp}.${slug(r.title ?? '', 48)}${r.round ? `.${slug(r.round, 32)}` : ''}.${date}`
}

export function recognize(programmes: Programme[], options: RecognizeOptions = {}): Recognition {
  const sport = sportChannels(programmes, options.channelNames)
  const rejected: Partial<Record<Reason, number>> = {}
  const decisions: Array<{ programme: Programme; outcome: string }> | undefined = options.explain ? [] : undefined
  const reject = (p: Programme, reason: Reason, note = '') => {
    rejected[reason] = (rejected[reason] ?? 0) + 1
    decisions?.push({ programme: p, outcome: note ? `${reason} (${note})` : reason })
  }
  const seen = new Map<string, Sighting>()
  const eventChannels = new Set<string>()
  // What earlier fetches saw, by key. A sighting at a time this guide covers on its own channel is
  // not used: the guide shows that airing again (and it counts from the guide), or the provider moved
  // or dropped it, and then it was never a first airing.
  const coverage = coverageOf(programmes)
  const remembered = new Map<string, Sighting[]>()
  for (const [id, value] of options.history ?? []) {
    const s: Sighting = typeof value === 'number' ? { key: id, start: value, channel: '', competition: null, sport: null, season: null, round: null } : value
    if (!Number.isFinite(s.start) || covers(coverage, s.channel, s.start)) continue
    const list = remembered.get(s.key)
    if (list) list.push(s)
    else remembered.set(s.key, [s])
  }

  // 1. Read every programme.
  const readings: Reading[] = []
  for (const p of [...programmes].sort((a, b) => a.start - b.start || a.channel.localeCompare(b.channel))) {
    // Nothing on a channel whose guide is not sport becomes an event (a film called "X - Y" there is
    // never a match): such programmes are not read, which keeps a guide of thousands of channels quick.
    if (!sport.has(p.channel)) {
      reject(p, 'not-sport-channel')
      continue
    }
    const read = readProgramme(p, true)
    if ('reason' in read) {
      reject(p, read.reason)
      continue
    }
    readings.push(read.reading)
    eventChannels.add(p.channel)
    const sighting = sightingOf(read.reading)
    const id = sightingId(sighting)
    const known = seen.get(id)
    if (!known || sighting.start < known.start) seen.set(id, sighting)
  }

  // 2. On one channel, the two halves of a match are one airing (see `HALF_TIME_GAP`), and so are rows
  // of it that overlap. Two whole airings, back to back or with a break between, are two.
  const candidates: Candidate[] = []
  const lastOn = new Map<string, Candidate>()
  const halves = (before: Candidate, p: Programme, gap: number): boolean => {
    if (gap < 0) return true
    if (gap > HALF_TIME_GAP || p.stop - before.start > HALVES_LONGEST) return false
    if (before.r.p.stop - before.r.p.start < HALF_SHORTEST || p.stop - p.start < HALF_SHORTEST) return false
    return gap > 0 || before.stop - before.start < HALF_LONGEST
  }
  for (const r of readings) {
    const before = lastOn.get(r.p.channel)
    const gap = before ? r.p.start - before.stop : 0
    if (before && r.sides && before.r.sides && before.r.mark === r.mark && sameThing(before.r, r) && !otherMatch(before.r, r) && halves(before, r.p, gap)) {
      before.stop = Math.max(before.stop, r.p.stop)
      before.parts++
      reject(r.p, 'second-half')
      continue
    }
    const c: Candidate = { r, start: r.p.start, stop: r.p.stop, parts: 1 }
    candidates.push(c)
    lastOn.set(r.p.channel, c)
  }
  const near = new Near<Candidate>()
  for (const c of candidates) near.add(keysOf(c.r), c)

  // 3. Live, replay or nothing.
  const events: Candidate[] = []
  const replays: Candidate[] = []
  for (const c of candidates) {
    const r = c.r
    if (r.mark === 'live') {
      events.push(c)
      continue
    }
    if (r.mark === 'replay') {
      replays.push(c)
      continue
    }
    // Unmarked. Only pairs, and Formula 1 sessions of a Grand Prix named as such, may count; never
    // other single titles, and never tennis.
    if (r.kind === 'tennis') {
      reject(r.p, 'unmarked-tennis')
      continue
    }
    const raceSession = r.kind === 'race' && r.corroborated
    if (!r.sides && !raceSession) {
      reject(r.p, 'single-title-unmarked')
      continue
    }
    const others = near.of(keysOf(r)).filter((o) => o !== c && sameThing(o.r, r))
    const earlier = others.some((o) => o.start < c.start - SAME_START && !otherMatch(o.r, r))
    const before = remembered.get(r.key)?.some((s) => shownBefore(r, c.start, s))
    if (earlier || before) {
      replays.push(c)
      continue
    }
    // The guide marks another airing of the pair live that day; or the same two teams are live in the
    // same sport when this airing starts, whatever competition either names: two clubs play one match at
    // a time, so this is that match on another channel.
    const liveNow = (o: Candidate) => o.r.mark === 'live' && o.start <= c.start && c.start < o.stop && sameClubs(o.r, r)
    if (others.some((o) => o.r.mark === 'live' && localDate(o.start) === localDate(c.start)) || near.of(keysOf(r)).some(liveNow)) {
      reject(r.p, 'unmarked-has-live-airing')
      continue
    }
    const hour = localHour(c.start)
    if (hour >= UNMARKED.nightFrom && hour < UNMARKED.nightTo) {
      reject(r.p, 'unmarked-night')
      continue
    }
    if (!r.corroborated) {
      reject(r.p, 'unmarked-uncorroborated')
      continue
    }
    if (c.stop - c.start < UNMARKED.minMinutes * MINUTE) {
      reject(r.p, 'unmarked-short')
      continue
    }
    events.push(c)
  }

  // 4. One event on several channels is one event: airings that start together, and a live airing
  // that starts while another live airing of it is on (a channel joining half an hour late).
  const groups: Candidate[][] = []
  const nearGroups = new Near<Candidate[]>()
  /** Airings folded into another one's event: they have their reason already. */
  const folded = new Set<Candidate>()
  const joins = (g: Candidate[], c: Candidate) =>
    Math.abs(g[0].start - c.start) <= SAME_START || (c.r.mark === 'live' && g.some((o) => o.r.mark === 'live' && o.start <= c.start && c.start < o.stop))
  for (const c of events) {
    const group = nearGroups.of(keysOf(c.r)).find((g) => g[0].r.kind === c.r.kind && sameThing(g[0].r, c.r) && joins(g, c))
    if (group) {
      group.push(c)
      folded.add(c)
      reject(c.r.p, 'simulcast')
    } else {
      const fresh = [c]
      groups.push(fresh)
      nearGroups.add(keysOf(c.r), fresh)
    }
  }

  // Groups of the same pair or title on one day are one event when they are one match listed twice:
  // the same competition or sport, and the later one starting while the earlier is on or within a long
  // half-time show after it (on two channels half an hour apart, or two halves around a 35-minute
  // show). The same pair hours later, or in another sport, is another match and another event, unless
  // both name the same competition, season and round: then the later listing is a re-air.
  interface Entry { id: string; group: Candidate[]; first: Candidate; competition: CompetitionEntry | null; sport: Sport | null; stop: number }
  const entries: Entry[] = []
  const byDay = new Map<string, Entry[]>()
  for (const group of groups) {
    const first = [...group].sort((a, b) => a.start - b.start || a.r.p.channel.localeCompare(b.r.p.channel))[0]
    const competition = group.map((c) => c.r.competition).find(Boolean) ?? null
    const sport = competition?.sport ?? group.map((c) => c.r.sport).find(Boolean) ?? null
    const stop = Math.max(...group.map((c) => c.stop))
    const day = idOf({ ...first.r, competition, sport: null }, first.start)
    const list = byDay.get(day) ?? []
    const known = list.find((e) => (!e.sport || !sport || e.sport === sport) && first.start <= e.stop + LONG_HALF_TIME && e.first.start <= first.start + SAME_START)
    // The same competition's match of the pair, in the same season and round, marked live again hours
    // later: one fixture is played once, so the later listing is a re-air of the earlier one (step 5).
    const again =
      !known && !!competition && !!first.r.round &&
      list.some((e) => e.competition?.key === competition.key && !!e.first.r.round && e.first.start < first.start && !otherMatch(e.first.r, first.r))
    if (again) {
      for (const c of group) if (!folded.has(c)) replays.push(c)
      continue
    }
    if (!known) {
      const entry = { id: day, group: [...group], first, competition, sport, stop }
      entries.push(entry)
      byDay.set(day, [...list, entry])
      continue
    }
    for (const c of group) {
      if (folded.has(c)) continue
      folded.add(c)
      reject(c.r.p, c.r.p.channel === known.first.r.p.channel ? 'second-half' : 'simulcast')
    }
    known.group.push(...group)
    if (first.start < known.first.start) known.first = first
    known.competition ??= competition
    known.sport ??= sport
    known.stop = Math.max(known.stop, stop)
  }
  // Ids: the sport the guide names stands for a competition it does not ("volleyball.kuzeyspor..."),
  // so that two sports' matches of the same clubs never share one. Two matches still left with one id
  // (the same pair hours apart, nothing else telling them apart) both carry their start time: neither
  // takes the other's id when one of them is no longer in the guide.
  const withId = new Map<string, Entry[]>()
  for (const e of entries) {
    e.id = idOf({ ...e.first.r, competition: e.competition, sport: e.sport }, e.first.start)
    withId.set(e.id, [...(withId.get(e.id) ?? []), e])
  }
  for (const [id, list] of withId) if (list.length > 1) for (const e of list) e.id = `${id}.${localClock(e.first.start).replace(':', '')}`

  const out: GuideEvent[] = []
  /** For each event, the reading replays are matched against (its first airing, with the group's competition). */
  const leads: Reading[] = []
  const nearEvents = new Near<number>()
  for (const { id, group, first, competition, sport } of entries) {
    // The casing comes from a description's pair when one has it; the id from the earliest airing.
    const shown = group.find((c) => c.r.fromDesc) ?? first
    const start = first.start
    const kind = first.r.kind
    const stop = Math.min(Math.max(...group.map((c) => c.stop)), start + LONGEST[kind])
    const date = localDate(start)
    const round = group.map((c) => c.r.round).find(Boolean) ?? null
    const seasonMark = group.map((c) => c.r.seasonMark).find(Boolean) ?? null
    out.push({
      id,
      kind,
      competition: competition ? { key: competition.key, name: competition.name } : null,
      title: shown.r.title,
      sides: shown.r.sides,
      round,
      season: seasonOf(competition, date, seasonMark),
      start,
      stop,
      liveMark: group.some((c) => c.r.mark === 'live') ? 'live' : 'none',
      channels: [first.r.p.channel, ...new Set(group.map((c) => c.r.p.channel).filter((ch) => ch !== first.r.p.channel))],
      replays: [],
      key: first.r.key,
    })
    leads.push({ ...first.r, competition, round, seasonMark, sport })
    nearEvents.add(keysOf(first.r), out.length - 1)
    for (const c of group) if (!folded.has(c)) decisions?.push({ programme: c.r.p, outcome: `event ${id}${c.parts > 1 ? ` (${c.parts} parts)` : ''}` })
  }

  // 5. Replays go to the event they repeat: the latest one that has ended before they start. An
  // airing that starts while the event is still on is not a replay of it.
  for (const c of replays) {
    let best = -1
    let during = false
    for (const i of nearEvents.of(keysOf(c.r))) {
      const e = out[i]
      if (e.start >= c.start - SAME_START || c.start - e.start > 2 * 24 * HOUR) continue
      if (!sameThing(leads[i], c.r) || otherMatch(leads[i], c.r)) continue
      if (e.stop > c.start) {
        during = true
        continue
      }
      if (best === -1 || e.start > out[best].start) best = i
    }
    if (best !== -1) {
      out[best].replays.push({ channel: c.r.p.channel, start: c.start, stop: c.stop })
      reject(c.r.p, 'replay', out[best].id)
    } else {
      reject(c.r.p, during ? 'during-event' : 'replay-without-event')
    }
  }
  for (const e of out) e.replays.sort((a, b) => a.start - b.start)
  out.sort((a, b) => a.start - b.start || a.id.localeCompare(b.id))
  return { events: out, rejected, seen, eventChannels, sport, decisions }
}
