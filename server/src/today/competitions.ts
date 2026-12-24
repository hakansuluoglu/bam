// The competitions Bugün recognises in guide titles, with the ways guides spell them. Spellings
// are written folded (lower case, no Turkish letters, punctuation as spaces), the way `words`
// reads a title. Entries outside the owner's sports are here mostly so that a longer name wins over
// a shorter one it contains: "Basketbol Şampiyonlar Ligi" is not the football Champions League.
import { fold } from '../catalog/text.ts'

export type EventKind = 'match' | 'race' | 'tennis' | 'other'
export type Sport = 'football' | 'basketball' | 'volleyball' | 'handball' | 'motor' | 'tennis'

export interface CompetitionEntry {
  key: string
  /** As shown. */
  name: string
  kind: 'match' | 'race' | 'tennis'
  sport: Sport
  /** How seasons are counted: "2026-27" for leagues, "2026" for a calendar-year championship. */
  season: 'split' | 'year'
  spellings: string[]
  /** A country written right before the spelling is allowed when it is this one ("Türkiye Süper Ligi"); any other makes it another country's competition. */
  homeCountry?: string
  /** Words that, anywhere in the title or the description, mean this is not that competition ("ABD Açık" of golf). */
  notWith?: string[]
  /** Words that, right after the spelling, make it another competition ("La Liga F", "NBA G League"). */
  notFollowedBy?: string[]
}

/** Another sport named anywhere in the text: a football competition's name in it is not that competition. */
const NOT_FOOTBALL = ['voleybol', 'basketbol', 'hentbol', 'futsal', 'darts', 'dart']
const FOOTBALL = { kind: 'match', sport: 'football', season: 'split', notWith: NOT_FOOTBALL } as const
const BASKETBALL = { kind: 'match', sport: 'basketball', season: 'split' } as const
const VOLLEYBALL = { kind: 'match', sport: 'volleyball', season: 'split' } as const
const HANDBALL = { kind: 'match', sport: 'handball', season: 'split' } as const
const TENNIS = { kind: 'tennis', sport: 'tennis', season: 'year', notWith: ['golf', 'snooker', 'bilardo', 'dart', 'darts', 'padel'] } as const

export const COMPETITIONS: CompetitionEntry[] = [
  // Football, the owner's.
  { key: 'super-lig', name: 'Süper Lig', ...FOOTBALL, homeCountry: 'turkiye', spellings: ['super lig', 'super ligi', 'trendyol super lig', 'trendyol super ligi', 'spor toto super lig'] },
  { key: 'premier-league', name: 'Premier League', ...FOOTBALL, homeCountry: 'ingiltere', notFollowedBy: ['2'], spellings: ['premier league', 'premier lig', 'premier ligi', 'ingiltere premier lig', 'ingiltere premier ligi'] },
  { key: 'la-liga', name: 'La Liga', ...FOOTBALL, homeCountry: 'ispanya', notFollowedBy: ['f', '2'], spellings: ['la liga', 'laliga', 'laliga ea sports', 'ispanya la liga', 'ispanya laliga', 'ispanya ligi'] },
  // Football, other.
  { key: 'tff-1-lig', name: 'TFF 1. Lig', ...FOOTBALL, homeCountry: 'turkiye', spellings: ['tff 1 lig', 'tff 1 ligi', 'trendyol 1 lig', 'tff birinci lig'] },
  { key: 'turkiye-kupasi', name: 'Türkiye Kupası', ...FOOTBALL, homeCountry: 'turkiye', spellings: ['turkiye kupasi', 'ziraat turkiye kupasi', 'ztk'] },
  { key: 'serie-a', name: 'Serie A', ...FOOTBALL, homeCountry: 'italya', spellings: ['serie a', 'seri a', 'italya serie a', 'italya seri a', 'italya ligi'] },
  { key: 'bundesliga', name: 'Bundesliga', ...FOOTBALL, homeCountry: 'almanya', spellings: ['bundesliga', 'almanya bundesliga', 'almanya ligi'] },
  { key: 'ligue-1', name: 'Ligue 1', ...FOOTBALL, homeCountry: 'fransa', spellings: ['ligue 1', 'fransa ligue 1', 'fransa ligi'] },
  { key: 'champions-league', name: 'Şampiyonlar Ligi', ...FOOTBALL, spellings: ['sampiyonlar ligi', 'uefa sampiyonlar ligi', 'champions league', 'uefa champions league'] },
  { key: 'europa-league', name: 'Avrupa Ligi', ...FOOTBALL, spellings: ['avrupa ligi', 'uefa avrupa ligi', 'europa league', 'uefa europa league'] },
  { key: 'conference-league', name: 'Konferans Ligi', ...FOOTBALL, spellings: ['konferans ligi', 'uefa konferans ligi', 'avrupa konferans ligi', 'uefa avrupa konferans ligi', 'conference league', 'uefa conference league'] },
  { key: 'la-liga-2', name: 'La Liga 2', ...FOOTBALL, homeCountry: 'ispanya', spellings: ['la liga 2', 'laliga 2', 'laliga hypermotion', 'ispanya 2 ligi'] },
  { key: 'bundesliga-2', name: '2. Bundesliga', ...FOOTBALL, homeCountry: 'almanya', spellings: ['2 bundesliga', 'bundesliga 2'] },
  { key: 'coupe-de-france', name: 'Coupe de France', ...FOOTBALL, homeCountry: 'fransa', spellings: ['coupe de france', 'fransa kupasi'] },
  { key: 'fa-cup', name: 'FA Cup', ...FOOTBALL, homeCountry: 'ingiltere', spellings: ['fa cup', 'ingiltere fa cup', 'fa kupasi'] },
  { key: 'copa-del-rey', name: 'Copa del Rey', ...FOOTBALL, homeCountry: 'ispanya', spellings: ['copa del rey', 'ispanya kral kupasi', 'kral kupasi'] },
  { key: 'liga-portugal', name: 'Liga Portugal', ...FOOTBALL, homeCountry: 'portekiz', spellings: ['liga portugal', 'portekiz ligi'] },
  { key: 'eredivisie', name: 'Eredivisie', ...FOOTBALL, homeCountry: 'hollanda', spellings: ['eredivisie', 'hollanda ligi'] },
  { key: 'womens-champions-league', name: 'Kadınlar Şampiyonlar Ligi', ...FOOTBALL, spellings: ['kadinlar sampiyonlar ligi', 'uefa kadinlar sampiyonlar ligi'] },
  { key: 'womens-super-lig', name: 'Kadınlar Süper Ligi', ...FOOTBALL, homeCountry: 'turkiye', spellings: ['kadinlar super ligi', 'kadinlar super lig', 'kadin futbol super ligi', 'kadinlar futbol super ligi'] },
  // Basketball.
  { key: 'nba', name: 'NBA', ...BASKETBALL, notFollowedBy: ['g'], homeCountry: 'abd', spellings: ['nba'] },
  { key: 'euroleague', name: 'EuroLeague', ...BASKETBALL, notFollowedBy: ['women'], spellings: ['euroleague', 'thy avrupa ligi', 'turkish airlines avrupa ligi', 'turkish airlines euroleague', 'basketbol avrupa ligi'] },
  { key: 'bsl', name: 'Basketbol Süper Ligi', ...BASKETBALL, homeCountry: 'turkiye', spellings: ['bsl', 'basketbol super ligi', 'basketbol super lig', 'turkiye sigorta basketbol super ligi', 'ing basketbol super ligi'] },
  { key: 'eurocup', name: 'EuroCup', ...BASKETBALL, spellings: ['eurocup', 'bkt eurocup'] },
  { key: 'basketball-champions-league', name: 'Basketbol Şampiyonlar Ligi', ...BASKETBALL, spellings: ['basketbol sampiyonlar ligi', 'fiba sampiyonlar ligi'] },
  { key: 'kbsl', name: 'Kadınlar Basketbol Süper Ligi', ...BASKETBALL, homeCountry: 'turkiye', spellings: ['kadinlar basketbol super ligi', 'kbsl'] },
  // Other team sports whose names contain the ones above.
  { key: 'ehf-champions-league', name: 'EHF Şampiyonlar Ligi', ...HANDBALL, spellings: ['ehf sampiyonlar ligi'] },
  { key: 'cev-champions-league', name: 'CEV Şampiyonlar Ligi', ...VOLLEYBALL, spellings: ['cev sampiyonlar ligi', 'voleybol sampiyonlar ligi'] },
  { key: 'sultanlar-ligi', name: 'Sultanlar Ligi', ...VOLLEYBALL, homeCountry: 'turkiye', spellings: ['sultanlar ligi', 'kadinlar voleybol super ligi'] },
  { key: 'efeler-ligi', name: 'Efeler Ligi', ...VOLLEYBALL, homeCountry: 'turkiye', spellings: ['efeler ligi', 'erkekler voleybol super ligi'] },
  { key: 'hentbol-super-lig', name: 'Hentbol Süper Ligi', ...HANDBALL, homeCountry: 'turkiye', spellings: ['hentbol super ligi', 'hentbol super lig'] },
  // Motor racing.
  { key: 'formula-1', name: 'Formula 1', kind: 'race', sport: 'motor', season: 'year', notFollowedBy: ['academy'], spellings: ['formula 1', 'formula one', 'formula1', 'f1'] },
  // Tennis: the four Grand Slams and the tours.
  { key: 'australian-open', name: 'Avustralya Açık', ...TENNIS, spellings: ['avustralya acik', 'australian open'] },
  { key: 'roland-garros', name: 'Roland Garros', ...TENNIS, homeCountry: 'fransa', spellings: ['roland garros', 'fransa acik', 'french open'] },
  { key: 'wimbledon', name: 'Wimbledon', ...TENNIS, homeCountry: 'ingiltere', spellings: ['wimbledon'] },
  { key: 'us-open', name: 'ABD Açık', ...TENNIS, spellings: ['abd acik', 'us open'] },
  { key: 'atp', name: 'ATP', ...TENNIS, spellings: ['atp', 'atp finals', 'atp masters'] },
  { key: 'wta', name: 'WTA', ...TENNIS, spellings: ['wta', 'wta finals'] },
]

/** Countries that, written right before a competition's name, make it that country's competition. */
const COUNTRIES = new Set([
  'rusya', 'ukrayna', 'iskocya', 'misir', 'kazakistan', 'suudi', 'katar', 'irlanda', 'galler', 'israil', 'azerbaycan',
  'ermenistan', 'belarus', 'kanada', 'avustralya', 'hindistan', 'malta', 'gana', 'nijerya', 'kenya', 'brezilya',
  'arjantin', 'avusturya', 'isvicre', 'belcika', 'yunanistan', 'romanya', 'bulgaristan', 'sirbistan', 'hirvatistan',
  'polonya', 'cekya', 'macaristan', 'danimarka', 'isvec', 'norvec', 'finlandiya', 'japonya', 'kore', 'cin', 'abd',
  'ingiltere', 'ispanya', 'italya', 'almanya', 'fransa', 'portekiz', 'hollanda', 'turkiye', 'kibris', 'bosna',
  'kuveyt', 'bae', 'emirlikleri', 'umman', 'bahreyn', 'iran', 'irak', 'urdun', 'lubnan', 'tunus', 'fas', 'cezayir',
  'afrika', 'meksika', 'sili', 'kolombiya', 'peru', 'uruguay', 'paraguay', 'ekvador', 'slovakya', 'slovenya',
  'karadag', 'makedonya', 'arnavutluk', 'letonya', 'litvanya', 'estonya', 'gurcistan', 'ozbekistan', 'endonezya',
  'malezya', 'tayland', 'vietnam', 'singapur', 'arabistan', 'izlanda', 'luksemburg', 'moldova', 'kosova',
])
/**
 * Other words that, right before a competition's name, make it another competition: a confederation
 * ("AFC Şampiyonlar Ligi"), a sport or a team ("Voleybol Süper Ligi", "Kadınlar Süper Ligi", "U19 ...").
 */
const QUALIFIERS = new Set([
  'afc', 'caf', 'concacaf', 'conmebol', 'ofc', 'asya', 'kadin', 'kadinlar', 'women', 'womens', 'bayanlar',
  'voleybol', 'basketbol', 'hentbol', 'futsal', 'plaj', 'genc', 'gencler', 'amator', 'bolgesel',
])
const isQualifier = (word: string): boolean => COUNTRIES.has(word) || QUALIFIERS.has(word) || /^u\d{2}$/.test(word)
/** After a number right behind the spelling, these words make the number a week, not a name ("Premier League 2. Hafta"). */
const ROUND_WORDS = new Set(['hafta', 'haftasi', 'tur', 'turu', 'mac', 'maci'])

/** The folded words of a text: "SÜPER LİG (26-27) 16.Hafta" -> ["super", "lig", "26", "27", "16", "hafta"]. */
export function words(text: string): string[] {
  return fold(text).replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean)
}

interface Indexed { entry: CompetitionEntry; tokens: string[] }
const BY_FIRST = new Map<string, Indexed[]>()
for (const entry of COMPETITIONS) {
  for (const spelling of entry.spellings) {
    const tokens = spelling.split(' ')
    const list = BY_FIRST.get(tokens[0]) ?? []
    list.push({ entry, tokens })
    BY_FIRST.set(tokens[0], list)
  }
}

export interface CompetitionMatch {
  entry: CompetitionEntry
  /** Word positions of the spelling in `words(text)`: [first, last + 1). */
  from: number
  to: number
}

/**
 * The competition a text names: the first one named, and of names starting at the same word the
 * longest ("Basketbol Süper Ligi" over "Süper Lig", which starts a word later anyway). `context` (the
 * description of the same programme) is only searched for words that rule a competition out. A
 * name ruled out that way takes its words with it: "Kadınlar EHF Şampiyonlar Ligi" is not read
 * again from "Şampiyonlar Ligi".
 */
export function findCompetition(text: string, context = ''): CompetitionMatch | null {
  const list = words(text)
  const present = new Set(context ? [...list, ...words(context)] : list)
  let ruledOutUntil = 0
  for (let i = 0; i < list.length; i++) {
    let best: CompetitionMatch | null = null
    const inside = i < ruledOutUntil
    for (const { entry, tokens } of BY_FIRST.get(list[i]) ?? []) {
      const end = i + tokens.length
      if (end > list.length || !tokens.every((t, k) => list[i + k] === t)) continue
      const next = list[end]
      const ruledOut =
        inside ||
        !!entry.notWith?.some((w) => present.has(w)) ||
        (i > 0 && isQualifier(list[i - 1]) && list[i - 1] !== entry.homeCountry) ||
        (next !== undefined && !!entry.notFollowedBy?.includes(next) && !(/^\d+$/.test(next) && ROUND_WORDS.has(list[end + 1])))
      if (ruledOut) {
        ruledOutUntil = Math.max(ruledOutUntil, end)
        continue
      }
      if (!best || tokens.length > best.to - best.from) best = { entry, from: i, to: end }
    }
    if (best) return best
  }
  return null
}

/** The sport a text names in so many words ("Voleybol maçında ..."), when no competition says it. */
export function sportNamed(text: string): Sport | null {
  for (const w of words(text)) {
    if (w === 'futbol') return 'football'
    if (w === 'basketbol' || w === 'basket') return 'basketball'
    if (w === 'voleybol') return 'volleyball'
    if (w === 'hentbol') return 'handball'
  }
  return null
}

export function competitionByKey(key: string): CompetitionEntry | undefined {
  return COMPETITIONS.find((c) => c.key === key)
}

/**
 * The season an event belongs to: "2026-27" for a league (July to June), "2026" for a championship
 * counted by calendar year. A season mark in the title ("(26-27)") wins.
 */
export function seasonOf(entry: CompetitionEntry | null, localDate: string, mark?: string | null): string {
  if (mark) return mark
  const year = Number(localDate.slice(0, 4))
  const month = Number(localDate.slice(5, 7))
  if (entry?.season === 'year') return String(year)
  const first = month >= 7 ? year : year - 1
  return `${first}-${String((first + 1) % 100).padStart(2, '0')}`
}
