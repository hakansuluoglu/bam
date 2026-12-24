// Free text -> channel. Built for speech: "beinsport 1 raw", "tv sekiz bucuk",
// "trt bir" all have to land on the right entry of a messy provider list.
import { ABROAD, PREFIX } from './display.ts'
import { VARIANT_TAGS, editDistance, fold, isEnglishNumberWord, isNumberWord, isNumeric, numberWordsToDigits, tokenize } from './text.ts'

export interface NamedItem {
  id: number | string
  name: string
  group?: string
}

export interface IndexedItem<T extends NamedItem = NamedItem> {
  item: T
  tokens: string[]
  /** Tokens without variant tags: the logical channel this entry belongs to. */
  baseKey: string
  tags: string[]
  order: number
  /** What it costs to leave each token unmatched, and the token joined with its next one or two neighbours. */
  skip: number[]
  /**
   * The same when every other word of the name was said as it is written: a "YEREL |" or "TR :" prefix,
   * which the shown name drops, then costs little. Null for a name without such a prefix.
   */
  saidSkip: number[] | null
  /**
   * The words of the name as shown: after such a prefix and another country's code, without version words
   * and remarks. `core` is that without fillers.
   */
  rest: string[]
  core: string[]
  /** Words that follow the whole of `rest` in a longer name: "ask" and "turk" for "TR: NR1" ("TR: NR1 AŞK"). */
  next: Set<string>
  /** Position of another country's code ("DE" of "DE: ZDF"), or -1. */
  country: number
  /** Skip costs for a query that is played and is only numbers (and version words); see numberSkipOf. */
  numberSkip: number[]
  join2: Array<string | null>
  join3: Array<string | null>
}

/** A searchable list: entries plus a lookup from a token's first letters to the entries that carry it. */
export interface CatalogIndex<T extends NamedItem = NamedItem> {
  entries: IndexedItem<T>[]
  anchors: Map<string, number[]>
  /** Every token of every name. */
  words: Set<string>
}

export interface VariantMatch<T extends NamedItem = NamedItem> {
  item: T
  score: number
  tags: string[]
}

export interface ChannelMatch<T extends NamedItem = NamedItem> {
  /** The entry to play. */
  item: T
  score: number
  /** Every entry of the same logical channel, best first. */
  variants: VariantMatch<T>[]
}

export interface ResolveResult<T extends NamedItem = NamedItem> {
  query: string
  best: ChannelMatch<T> | null
  alternatives: ChannelMatch<T>[]
  /** True when another channel scores about as well as the best one. */
  ambiguous: boolean
}

export interface ResolveOptions {
  limit?: number
  /** Which variant to play when the query names none. Earlier is preferred; '' is an untagged entry. */
  variantOrder?: string[]
  /** Entries known not to play right now; they are only used when nothing else is left. */
  avoid?: Set<number | string>
  /**
   * Version words said with the name but taken out of the query, so that the channel is chosen by its name
   * alone. An entry that carries one is not charged for it, and a channel that carries none of them loses
   * a little: they only tell apart names that fit the words about equally ("TV2 HD": the Danish TV2, not
   * Sinema TV 2).
   */
  versions?: string[]
  /**
   * The best answer is played at once (POST /api/play), so readings that only widen a list are left out: a
   * query of only numbers has to name a channel by that number ("2" is not TRT 2), and a query cut short
   * is charged for the name words it never reached. A list (search as you type, films) leaves it off.
   */
  play?: boolean
}

// On some providers "UHD" entries are 1080p50 and play everywhere; true 4K, HEVC and RAW feeds are
// heavier, so they are picked only when asked for by name.
export const DEFAULT_VARIANT_ORDER = ['uhd', 'fhd', 'hd', '', '50fps', '4k', 'raw', 'sd']

// Words people add around the channel name when they talk to an assistant. One that is also a word
// of some name ("göster" of "Göster TV") is tried both ways.
const QUERY_NOISE = new Set([
  'ac', 'acar', 'acsana', 'acin', 'acalim', 'acabilir', 'acarmisin', 'izle', 'izleyelim', 'izlemek', 'istiyorum',
  'oynat', 'koy', 'koyar', 'gec', 'gecer', 'gecelim', 'al', 'getir', 'goster', 'ver', 'lutfen', 'misin', 'misiniz',
  'simdi', 'hemen', 'bakalim', 'biraz', 'sunu', 'su', 'olarak', 'bana',
  // "trt 1 canlı", "show tv canlı yayın": live is how every channel plays ("TRIBUN CANLI MAC 1" keeps it).
  'canli', 'yayin', 'yayini', 'yayinini', 'yayina',
  'kanali', 'kanalini', 'kanalina', 'kanala', 'kanalda', 'televizyonu', 'televizyonda', 'televizyona', 'tvde', 'tvye',
  // A case ending written apart ("star tv ye gec"); see also DETACHED.
  'ye', 'ya', 'yi', 'yu',
  // "channel" is not here: it is a filler, which a name may carry ("Disney Channel", "Channel 5").
  'play', 'open', 'watch', 'please',
])

/** What speech recognition tends to write for a quality label that is not a Turkish word, and "+" said aloud. */
export const HEARD_AS: Record<string, string> = { ham: 'raw', rov: 'raw', rav: 'raw', row: 'raw', ro: 'raw', rof: 'raw', arti: 'plus' }

// The resolver's work grows with the words of the query; a long transcript or a pasted text would
// hold the event loop (and every live stream) for seconds. A channel name is a few words; a film title
// typed in full into a search can be a dozen.
const MAX_QUERY_CHARS = 200
const MAX_PLAY_TOKENS = 8
const MAX_LIST_TOKENS = 16
// Readings multiply (noise words that are name words, each "bir", number words, fillers); a spoken or typed
// query needs a handful, a pasted text could make hundreds, each scored against every film.
const MAX_FORMS = 24

// A Turkish case ending written after an apostrophe ("atv'yi", "trt 1'e", "360'i") is not part of
// the name. Only these endings, and only as a whole word, so "l'histoire" keeps its letters. A "bir"
// or "bi" right after one is the adverb of "atv'yi bir açsana" ("just put ATV on"): the name has
// ended, so it is not the number of "ATV 1".
const CASE_ENDING = /['’‘`´](?:y?[iu]|y?[ae]|[dt][ae]n?|n?[iu]n)(?![a-z0-9])(?:\s+bir?(?![a-z0-9]))?/g

// The same adverb anywhere else ("Star TV bir aç", "bir show tv aç", "trt haber bir daha aç"); see
// queryForms. After a case ending written apart ("atv yi bir açsana") it is dropped outright.
const ADVERB = new Set(['bir', 'bi'])
const DETACHED = new Set(['ye', 'ya', 'yi', 'yu'])
// The case endings a number word takes, by its last vowel, as speech recognition may write them apart
// ("bir i" for "biri", "dokuz a" for "dokuza"). After "bir" an "a" is a word of its own ("bir A Spor aç").
const LONE_ENDINGS: Record<string, string> = {
  bir: 'ie', uc: 'ue', dort: 'ue', bes: 'ie', sekiz: 'ie', dokuz: 'ua', on: 'ua', otuz: 'ua', kirk: 'ia',
  altmis: 'ia', yetmis: 'ie', seksen: 'ie', doksan: 'ia', yuz: 'ue',
}
const loneEnding = (t: string, before: string): boolean => t.length === 1 && Object.hasOwn(LONE_ENDINGS, before) && LONE_ENDINGS[before].includes(t)

const TAG_SYNONYMS: Record<string, string[]> = {
  '4k': ['uhd'],
  uhd: ['4k'],
  hevc: ['h265'],
  raw: ['ham'],
  // "HD yedek" is how a spare copy is shown; panels write it "HD -2".
  yedek: ['alt2', 'alt3', 'alt4', 'backup'],
}

/** "HD -2" style backup feeds: the trailing number is a copy index, not part of the name. */
function stripBackupIndex(name: string): { name: string; backup: string | null } {
  const m = name.match(/^(.*\S)\s+-\s?([2-4])\s*$/)
  return m ? { name: m[1], backup: `alt${m[2]}` } : { name, backup: null }
}

/** Whether a token may be glued to a neighbour ("bein" + "spor"). Numbers and variant tags never are. */
function joinable(token: string): boolean {
  return !isNumeric(token) && !VARIANT_TAGS.has(token)
}

function joins(tokens: string[], width: 2 | 3): Array<string | null> {
  return tokens.map((_, i) => {
    if (i + width > tokens.length) return null
    const part = tokens.slice(i, i + width)
    return part.every(joinable) ? part.join('') : null
  })
}

// Words that say nothing about which channel is meant.
const FILLER = new Set(['tv', 'channel', 'kanali', 'televizyon', 'television'])

/** Remarks in brackets, such as "(Yalnız Hafta Sonu)", describe the entry; they are not its name. */
function remarkTokens(name: string): Set<string> {
  const out = new Set<string>()
  for (const m of name.matchAll(/[\(\[]([^\)\]]*)[\)\]]/g)) for (const t of tokenize(m[1])) out.add(t)
  return out
}

/** How many leading tokens are "YEREL |" or "TR :": the shown name drops them, so nobody says them. */
function prefixLength(name: string): number {
  const m = PREFIX.exec(name)
  return m ? tokenize(m[0]).length : 0
}

/** Whether another country's code ("ES:" of "ES: #12 HD") follows the prefix: the shown name drops it too. */
function hasCountry(name: string): boolean {
  return ABROAD.test(name.replace(PREFIX, ''))
}

// Leaving out a prefix nobody says costs a little more than leaving out a version word, so that of
// "DERE TV HD" and "YEREL | DERE TV" (both shown as "Dere TV") the national channel stays ahead. Only
// when the rest of the name was said word for word: one word that merely resembles a word of a local
// name ("maçı" and "YEREL | MAVI DENIZ") must not reach it more cheaply than a national one.
const PREFIX_SKIP = 0.03

function anchorOf(token: string): string {
  return isNumeric(token) ? token : token.slice(0, 2)
}

export function indexItems<T extends NamedItem>(items: T[]): CatalogIndex<T> {
  const entries = items.map((item, order) => {
    const { name, backup } = stripBackupIndex(item.name)
    const tokens = tokenize(name)
    if (backup) tokens.push(backup)
    const remarks = remarkTokens(name)
    const prefix = prefixLength(name)
    const skip = tokens.map((t) => (remarks.has(t) && !VARIANT_TAGS.has(t) ? 0.02 : skipCandidateCost(t)))
    const saidSkip = prefix > 0 ? skip.map((cost, i) => (i < prefix ? PREFIX_SKIP : cost)) : null
    const country = hasCountry(name) ? prefix : -1
    const rest = tokens.filter((t, i) => i >= prefix && i !== country && !VARIANT_TAGS.has(t) && !remarks.has(t))
    const base = tokens.filter((t) => !VARIANT_TAGS.has(t))
    // A name made only of tag words ("4K", "HD 1") keeps them as its identity. A longer number is a
    // channel of its own ("360 HD" and "360 4K" are both the channel "360").
    const useAll = base.length === 0 || base.every((t) => isNumeric(t) && t.length < 2)
    return {
      item,
      tokens,
      baseKey: (useAll ? tokens : base).join(' '),
      tags: useAll ? [] : tokens.filter((t) => VARIANT_TAGS.has(t)),
      order,
      skip,
      saidSkip,
      rest,
      core: rest.filter((t) => !FILLER.has(t)),
      next: new Set<string>(),
      country,
      numberSkip: numberSkipOf(tokens, saidSkip ?? skip, country),
      join2: joins(tokens, 2),
      join3: joins(tokens, 3),
    }
  })
  const byRest = new Map<string, IndexedItem<T>[]>()
  for (const entry of entries) {
    const key = entry.rest.join(' ')
    const list = byRest.get(key)
    if (list) list.push(entry)
    else byRest.set(key, [entry])
  }
  for (const entry of entries) {
    for (let k = 1; k < entry.rest.length; k++) {
      for (const shorter of byRest.get(entry.rest.slice(0, k).join(' ')) ?? []) shorter.next.add(entry.rest[k])
    }
  }
  const anchors = new Map<string, number[]>()
  const words = new Set<string>()
  entries.forEach((entry, i) => {
    for (const t of entry.tokens) words.add(t)
    for (const key of new Set(entry.tokens.filter((t) => !VARIANT_TAGS.has(t)).map(anchorOf))) {
      const list = anchors.get(key)
      if (list) list.push(i)
      else anchors.set(key, [i])
    }
  })
  return { entries, anchors, words }
}

/**
 * Entries that share a starting sound or a number with the query; everything else cannot score. `byWord`
 * marks those that share a starting sound with a word of it.
 */
function candidates<T extends NamedItem>(index: CatalogIndex<T>, forms: QueryForm[]): { list: IndexedItem<T>[]; byWord: boolean[] } {
  const words = new Set<string>()
  const numbers = new Set<string>()
  for (const { tokens: form } of forms) {
    // Decided per form: "yirmi dort" is also the form ["24"], whose number is all there is to look up.
    const named = form.some(joinable)
    for (const t of form) {
      // A number alone ("24", "360") can be a channel; next to words it would only drag in every "… 1".
      if (VARIANT_TAGS.has(t)) continue
      if (!isNumeric(t)) words.add(anchorOf(t))
      else if (!named) numbers.add(t)
    }
  }
  if (words.size + numbers.size === 0) return { list: index.entries, byWord: index.entries.map(() => true) }
  const seen = new Map<number, boolean>()
  for (const key of words) for (const i of index.anchors.get(key) ?? []) seen.set(i, true)
  for (const key of numbers) for (const i of index.anchors.get(key) ?? []) if (!seen.has(i)) seen.set(i, false)
  const order = [...seen.keys()].sort((a, b) => a - b)
  return { list: order.map((i) => index.entries[i]), byWord: order.map((i) => seen.get(i)!) }
}

function rawSimilarity(q: string, c: string, play: boolean): number {
  if (isNumeric(q) || isNumeric(c)) return 0
  if (VARIANT_TAGS.has(q) || VARIANT_TAGS.has(c)) {
    return synonyms(q, c) ? 0.75 : 0
  }
  // Played, a number said as a word is a number: "yedi" is not a slip for "yeni", nor "dort" for "dost".
  // It may still be the first letters of a longer word ("bes" of "Besiktas"), but not of another number
  // word ("bir" of "biri"), and it is never glued to the next name word (see prepare). A list, typed into
  // letter by letter, takes it as any other word.
  const number = play && isNumberWord(q)
  if (q.length >= 3 && c.startsWith(q)) return number && isNumberWord(c) ? 0 : 0.85
  if (number) return 0
  const shorter = Math.min(q.length, c.length)
  if (shorter >= 4) {
    const max = shorter >= 8 ? 2 : 1
    const d = editDistance(q, c, max)
    if (d <= max) return d === 1 ? 0.8 : 0.7
  }
  return 0
}

function synonyms(a: string, b: string): boolean {
  return (Object.hasOwn(TAG_SYNONYMS, a) && TAG_SYNONYMS[a].includes(b)) || (Object.hasOwn(TAG_SYNONYMS, b) && TAG_SYNONYMS[b].includes(a))
}

const WORD_SKIP = 0.13
const FILLER_SKIP = 0.04
const FILLER_DROP = 0.05
const NOISE_NAMED = 0.005

function skipCandidateCost(token: string): number {
  if (VARIANT_TAGS.has(token)) return 0.02
  if (isNumeric(token)) return token === '1' ? 0.06 : 0.22
  if (FILLER.has(token)) return FILLER_SKIP
  return WORD_SKIP
}

// A word of the query left unmatched between the words a name matches ("trt spor 2" against TRT 2, "bein
// spor maks dört" against BeIN Spor 4) costs about what a name word left unsaid costs: it may be the name
// word that was misheard, and a rival that matches it should win. With a three word name this lands below
// the 0.6 a play needs, on purpose. Before or after the words a name matches it is cheaper (queryCosts).
const STRAY_WORD = 0.16
// Played, the share of a name word's skip cost that a word said in its place and near it pays (see
// scoreEntry). Half: "BeIN spr Haber" still plays, and a rival that has the word as said still wins.
const MISHEARD = 0.5
// The lowest score GET /api/search lists. In a list the names that fit the words as said come first, from
// this score on (see resolve).
const LISTED = 0.5

function skipQueryCost(token: string): number {
  // A number said as a word ("bein spor uc") costs what the digit costs: a different number is a different channel.
  if (isNumeric(token) || isNumberWord(token)) return 0.35
  if (VARIANT_TAGS.has(token)) return 0.25
  if (FILLER.has(token) || token === 'kanal') return FILLER_SKIP
  return STRAY_WORD
}

/**
 * What it costs to leave each word of a reading unmatched: between the words a name matches (`inside`),
 * and before or after them (`outside`).
 */
function queryCosts(tokens: string[], play: boolean): { inside: number[]; outside: number[] } {
  // In a list a number said as a word is any other word ("On" of "One" being typed).
  const word = (t: string) => joinable(t) && (!play || !isNumberWord(t))
  // A list shows every name that shares words with the query ("BeIN Spor 1" also lists BeIN Series 1), so
  // there a word left unmatched costs nothing, as it always did; only an answer that is played pays for it.
  const inside = tokens.map((t) => (word(t) ? (!play ? 0 : FILLER.has(t) || t === 'kanal' ? FILLER_SKIP : STRAY_WORD) : skipQueryCost(t)))
  // A plain word said before or after the name ("hadi trt 1 aç", "trt 1 tekrar", "show tv şu an aç") is
  // talk around it: it only takes its share of the score, as every stray word did before, whether or not
  // some other name carries it. A rival that needs the word matches it and gains that share. Numbers and
  // version words keep their cost, since another number or version is another channel or entry.
  // So is "bir"/"bi" there, which is as often the adverb ("bir trt haber aç", "show tv bir aç").
  // "on" is as often the English word of "turn on", "put on" or "on tv" as the number ten.
  const outside = tokens.map((t, i) => ((word(t) || ADVERB.has(t) || t === 'on') && !FILLER.has(t) && t !== 'kanal' ? 0 : inside[i]))
  // Search asks on every keystroke: a last word of one or two letters may be a word still being typed
  // ("BeIN Spor Ha"). Unmatched, it only dilutes the score.
  const last = tokens.length - 1
  const t = tokens[last]
  if (t !== undefined && t.length <= 2 && joinable(t) && !isNumberWord(t) && !FILLER.has(t)) inside[last] = outside[last] = 0
  return { inside, outside }
}

/** A reading of the query made ready for scoring against many entries. */
interface PreparedForm {
  q: string[]
  /** Each token glued to its next one or two neighbours ("bein" + "spor"). */
  q2: Array<string | null>
  q3: Array<string | null>
  /** What it costs to leave each token unmatched between matched ones, and before or after them. */
  skip: number[]
  outside: number[]
  /** `outside` summed from each token to the end. */
  tail: number[]
  /** How alike each token (and glued pair, triple) is to a name token, filled in as names come up. */
  sim: Array<Map<string, number>>
  sim2: Array<Map<string, number> | null>
  sim3: Array<Map<string, number> | null>
  /**
   * Whether each token may stand for two or three name words glued ("beinspor" for "bein spor"). A number
   * word may not: as the start of a longer word it would cover the next one too ("alti" for "ALTITUDE CINE").
   */
  glues: boolean[]
  /**
   * Played, whether each token is a plain word of two letters or more that may stand where a name word was
   * misheard (see scoreEntry), and whether it is within two slips of a name token, filled in as names come
   * up. Null in a list, where a word left unmatched costs nothing anyway.
   */
  plain: boolean[] | null
  near: Array<Map<string, boolean>> | null
  /** The words of the plain reading (see skipsFor). */
  said: string[]
  /** A word said was left out of this reading (see QueryForm). */
  dropped: boolean
  /**
   * Played with a filler left out: each word must then be a name word whole or one slip away, not only its
   * first letters, and is not glued to the next ("dam tv" is not "RADYO DAMLA", "ekn türk tv" not "EKOTÜRK").
   */
  strict: boolean
  /** False for a reading of only numbers and version words (see skipsFor). */
  words: boolean
  /** The query was cut short (a list only): name words past the last one matched are not charged. */
  open: boolean
  play: boolean
  cost: number
  article: boolean
  adverbOne: boolean
}

// Similarities are kept per query string and looked up by the name token alone: one query is scored
// against thousands of names, and building a pair key for every comparison was most of the work.
function prepare(form: QueryForm, rows: Map<string, Map<string, number>>, play: boolean, said: string[]): PreparedForm {
  const tokens = form.tokens
  const row = (text: string): Map<string, number> => {
    let r = rows.get(text)
    if (!r) rows.set(text, (r = new Map()))
    return r
  }
  // Played, words that were not said next to each other (a filler between them left out) are not glued.
  // A list keeps the glue: it only adds names there, after the ones that fit the words as said.
  const apart = play ? form.apart : []
  const q2 = joins(tokens, 2).map((t, i) => (apart.includes(i) ? null : t))
  const q3 = joins(tokens, 3).map((t, i) => (apart.includes(i) || apart.includes(i + 1) ? null : t))
  const { inside, outside } = queryCosts(tokens, play)
  const tail = new Array<number>(tokens.length + 1).fill(0)
  for (let i = tokens.length - 1; i >= 0; i--) tail[i] = tail[i + 1] + outside[i]
  return {
    q: tokens,
    q2,
    q3,
    skip: inside,
    outside,
    tail,
    sim: tokens.map(row),
    sim2: q2.map((t) => (t ? row(t) : null)),
    sim3: q3.map((t) => (t ? row(t) : null)),
    glues: tokens.map((t) => !play || !isNumberWord(t)),
    plain: play ? tokens.map((t) => t.length >= 2 && joinable(t) && !isNumberWord(t) && !FILLER.has(t) && t !== 'kanal') : null,
    near: play ? tokens.map(() => new Map()) : null,
    said,
    strict: play && !!form.dropped,
    dropped: !!form.dropped,
    words: tokens.some(joinable),
    open: !play && form.cut,
    play,
    cost: form.cost,
    article: form.article,
    adverbOne: form.adverbOne,
  }
}

function similarity(row: Map<string, number>, q: string, c: string, play: boolean): number {
  let v = row.get(c)
  if (v === undefined) {
    v = q === c ? 1 : rawSimilarity(q, c, play)
    row.set(c, v)
  }
  return v
}

// A glued match must be exact or one slip away, and is worth slightly less than a plain one.
function glue(sim: number): number {
  return sim === 1 ? 1 : sim >= 0.8 ? sim - 0.05 : 0
}

// A word of the query and a word of a name that are two slips apart at most ("spr" and "spor", "sbort" and
// "spor"): too far to count as alike, near enough to be that name word misheard.
function near(row: Map<string, boolean>, q: string, c: string): boolean {
  let v = row.get(c)
  if (v === undefined) row.set(c, (v = c.length >= 2 && editDistance(q, c, 2) <= (Math.min(q.length, c.length) >= 4 ? 2 : 1)))
  return v
}

function raise(dp: Float64Array, k: number, v: number): void {
  if (v > dp[k]) dp[k] = v
}

const NEG = -1e9
let table = new Float64Array(256)

/** Whether `words` occur in `tokens` in this order, each as it is written. */
function saysInOrder(words: string[], tokens: string[]): boolean {
  let k = 0
  for (const t of tokens) if (k < words.length && t === words[k]) k++
  return words.length > 0 && k === words.length
}

/**
 * Whether a word said after `words` (in order in `tokens`) may be one of `next` misheard or with an ending
 * ("NR1 aşkı", "TV3 kymayı", "Bostanci Gunleri TVyi"): the name said goes on into a longer one.
 */
function goesOn(words: string[], tokens: string[], next: Set<string>): boolean {
  if (next.size === 0) return false
  let k = 0
  let end = -1
  tokens.forEach((t, i) => {
    if (k < words.length && t === words[k] && ++k === words.length) end = i + 1
  })
  if (end < 0) return false
  for (const t of tokens.slice(end)) {
    for (const w of next) if (t === w || (t.length >= 3 && (t.startsWith(w) || w.startsWith(t) || editDistance(t, w, 2) <= 2))) return true
  }
  return false
}

/** Whether `tokens` are the first of `words`, the last one perhaps only begun ("Galaksi F"). */
function begins(tokens: string[], words: string[]): boolean {
  return tokens.length > 0 && tokens.length <= words.length && tokens.every((t, i) => (i === tokens.length - 1 ? words[i].startsWith(t) : words[i] === t))
}

function sameWords(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((t, i) => t === b[i])
}

/**
 * What leaving out each word of the name costs for this reading. A number alone ("24", "yirmi dort") is a
 * channel named by that number, not any name that has it in it: unless `loose`, no word of the name may
 * then be left out. A list is loose with a number typed as digits, or with a name that also shares a
 * starting sound with a word of the query, as it always was; a channel that is just the number comes
 * first anyway.
 */
function skipsFor(f: PreparedForm, entry: IndexedItem, loose: boolean): number[] {
  // A prefix nobody says is cheap when the rest of the name was said word for word, or in a list also when
  // the query is the start of the rest ("Galaksi F"). A "bir" read as the number does not say a name of
  // a filler and a number ("şov tv bir aç" and "bir" alone are not "YEREL | TV1"); "hadi tv 83 aç" does.
  // Played, not when a word after it may be the next word of a longer name ("NR1 aşkı aç" is not "TR: NR1":
  // "TR: NR1 AŞK" goes on), in this reading or as said.
  if (!f.words && !loose) return f.play && f.adverbOne && entry.saidSkip ? numberSkipOf(entry.tokens, entry.skip, entry.country) : entry.numberSkip
  if (!entry.saidSkip) return entry.skip
  const said =
    (saysInOrder(entry.core, f.q) && (!f.adverbOne || entry.core.some(joinable)) && !(f.play && (goesOn(entry.core, f.q, entry.next) || goesOn(entry.core, f.said, entry.next)))) ||
    (!f.play && begins(f.q, entry.rest))
  return said ? entry.saidSkip : entry.skip
}

/**
 * Ordered alignment of query tokens against an entry's tokens. A match may join
 * neighbours on either side ("beinspor" = "bein" + "spor"). Returns 0..1.
 */
function scoreEntry(f: PreparedForm, entry: IndexedItem, asked?: Set<string>, loose = false): number {
  const { q, q2, q3 } = f
  const c = entry.tokens
  const n = q.length
  const m = c.length
  if (n === 0 || m === 0) return 0
  let skip = skipsFor(f, entry, loose)
  // A version word that was said, and taken out of the query, is not charged for. On an entry that has it,
  // another country's code and the other version words together cost less than a channel without the
  // version loses: "Eurosport 1 SD" is the German one, as only it has SD, and "Nickelodeon FHD" the
  // Spanish "NICKELODEON HD FHD". The other version words still cost a little, so that of two such entries
  // the one with fewer comes first ("US: HISTORY HD" before "DE: HISTORY HD FHD" for "History HD").
  if (asked && entry.tags.some((t) => asked.has(t))) {
    skip = skip.map((cost, j) => (asked.has(c[j]) ? 0 : VARIANT_TAGS.has(c[j]) ? OTHER_VERSION : j === entry.country ? COUNTRY_ASKED : cost))
  }
  // Played, another country's code is not glued to the name: "sesi" is not "SE: SF KANALEN".
  const apart = f.play ? entry.country : -1
  const w = m + 1
  const size = (n + 1) * w
  if (table.length < size) table = new Float64Array(size * 2)
  const dp = table
  dp.fill(NEG, 0, size)
  dp[0] = 0
  for (let i = 0; i <= n; i++) {
    for (let j = 0; j <= m; j++) {
      const here = dp[i * w + j]
      if (here === NEG) continue
      // Before anything of the name (column 0) a query word costs what it costs outside the name.
      if (i < n) raise(dp, (i + 1) * w + j, here - (j === 0 ? f.outside[i] : f.skip[i]))
      if (j < m) raise(dp, i * w + j + 1, here - skip[j])
      if (i === n || j === m) continue
      // Played, a plain word said where a word of the name stands and near it ("BeIN spr Haber", "Atlas sbor Plus
      // 1") is that word misheard: it costs part of what leaving the name word out costs, not that and a
      // stray word besides.
      if (f.plain && f.plain[i] && skip[j] >= WORD_SKIP && joinable(c[j]) && near(f.near![i], q[i], c[j])) raise(dp, (i + 1) * w + j + 1, here - skip[j] * MISHEARD)
      const row = f.sim[i]
      let sim = similarity(row, q[i], c[j], f.play)
      if (f.strict && q[i] !== c[j] && c[j].startsWith(q[i])) sim = 0
      if (sim > 0) raise(dp, (i + 1) * w + j + 1, here + sim / n)
      const qa = q2[i]
      const qb = q3[i]
      const ca = f.glues[i] && !(apart >= j && apart < j + 2) ? entry.join2[j] : null
      const cb = f.glues[i] && !(apart >= j && apart < j + 3) ? entry.join3[j] : null
      if (!f.strict && qa && (sim = glue(similarity(f.sim2[i]!, qa, c[j], f.play))) > 0) raise(dp, (i + 2) * w + j + 1, here + (sim * 2) / n)
      if (!f.strict && qb && (sim = glue(similarity(f.sim3[i]!, qb, c[j], f.play))) > 0) raise(dp, (i + 3) * w + j + 1, here + (sim * 3) / n)
      if (ca && (sim = glue(similarity(row, q[i], ca, f.play))) > 0) raise(dp, (i + 1) * w + j + 2, here + sim / n)
      if (cb && (sim = glue(similarity(row, q[i], cb, f.play))) > 0) raise(dp, (i + 1) * w + j + 3, here + sim / n)
    }
  }
  // After the last word of the name a query word costs what it costs outside the name. A query cut short
  // may also stop before the end of the name.
  let best = NEG
  for (let i = 0; i <= n; i++) {
    if (f.open) for (let j = 0; j < m; j++) best = Math.max(best, dp[i * w + j] - f.tail[i])
    best = Math.max(best, dp[i * w + m] - f.tail[i])
  }
  return Math.max(0, Math.min(1, best))
}

/**
 * Skip costs for a played reading of only numbers and version words: no word and no number of the name
 * may be left out ("4k" is not "360 4K"), only fillers, prefixes, remarks and version words. Nor another
 * country's code ("DK: TV2" is not "2"), unless nothing but a number is left of the name ("ES: #12").
 */
function numberSkipOf(tokens: string[], skip: number[], country = -1): number[] {
  const bare = country >= 0 && tokens.every((t, i) => i <= country || !joinable(t))
  return skip.map((cost, i) => (i === country && bare ? cost : (joinable(tokens[i]) ? cost >= WORD_SKIP : isNumeric(tokens[i])) ? 1 : cost))
}

/** Score of a tokenised query against a tokenised name, for callers that have no index. */
export function scoreTokens(q: string[], c: string[]): number {
  const skip = c.map(skipCandidateCost)
  return scoreEntry(prepare({ tokens: q, cost: 0, cut: false, article: false, adverbOne: false, apart: [] }, new Map(), false, q), {
    item: { id: 0, name: '' },
    tokens: c,
    baseKey: '',
    tags: [],
    order: 0,
    skip,
    saidSkip: null,
    rest: c,
    core: [],
    next: new Set(),
    country: -1,
    numberSkip: numberSkipOf(c, skip),
    join2: joins(c, 2),
    join3: joins(c, 3),
  })
}

/**
 * A query cut to at most 200 characters, case endings off (unless `endings`), quality labels as speech
 * recognition writes them mapped.
 */
export function queryTokens(query: string, endings = false): string[] {
  let text = query
  if (text.length > MAX_QUERY_CHARS) {
    const head = text.slice(0, MAX_QUERY_CHARS)
    // Half a word at the cut would only be a stray token.
    text = /\s/.test(text.charAt(MAX_QUERY_CHARS)) ? head : head.replace(/\S*$/, '')
  }
  const folded = fold(text)
  // Own keys only: a query word such as "constructor" must not find Object.prototype.
  const tokens = tokenize(endings ? folded : folded.replace(CASE_ENDING, ' ')).map((t) => (Object.hasOwn(HEARD_AS, t) ? HEARD_AS[t] : t))
  // A case ending written apart after a number is the number's ("zirve spor bir i aç" is "bir'i", one).
  return tokens.filter((t, i) => !(i > 0 && ((ADVERB.has(t) && DETACHED.has(tokens[i - 1])) || loneEnding(t, tokens[i - 1]))))
}

/** One way to read a query, and what reading it that way costs. */
interface QueryForm {
  tokens: string[]
  cost: number
  /** More words were said than are read. */
  cut: boolean
  /** A "bir"/"bi" before the name was left out: the reading counts only for a name said whole. */
  article: boolean
  /** A "bir"/"bi" that may be the adverb was read as the number 1. */
  adverbOne: boolean
  /** Positions `i` where tokens `i` and `i + 1` were not said next to each other (a filler between them left out). */
  apart: number[]
  /**
   * A word said was left out: a filler ("now tv" read as "now"), or in a list a noise word that is also a
   * word of some name ("göster tv" read as "tv"). See resolve for what such a reading may do in a list.
   */
  dropped?: boolean
}

/** Whether the word at `i` is a "bir"/"bi" that is not part of a number ("yirmi bir", "bir buçuk"). */
function adverbAt(tokens: string[], i: number): boolean {
  if (!ADVERB.has(tokens[i])) return false
  const around = tokens.slice(Math.max(0, i - 1), i + 2)
  return numberWordsToDigits(around).length === around.length
}

/** Ways to read a query; an entry scores by the best of them. The first is the plain reading. */
function queryForms(query: string, names: Set<string>, play: boolean): QueryForm[] {
  const most = play ? MAX_PLAY_TOKENS : MAX_LIST_TOKENS
  const forms: QueryForm[] = []
  const read = (tokens: string[], cost = 0, dropped = false) =>
    forms.push({ tokens: tokens.slice(0, most), cost, cut: tokens.length > most, article: false, adverbOne: false, apart: [], dropped })
  const all = queryTokens(query)
  const kept = all.filter((t) => !QUERY_NOISE.has(t))
  // A noise word that is also a word of some name ("göster" of "Göster TV", "canli" of "TRIBUN CANLI MAC 1")
  // is also read as said, each such word alone ("göster tv canlı" is Göster TV) and all of them together.
  // Leaving it out then costs a trace, so that of two names that fit as well the one that has it wins
  // ("Polsat Play HD" is "PL: POLSAT PLAY HD", not "PL: POLSAT HD").
  const named = [...new Set(all.filter((t) => QUERY_NOISE.has(t) && names.has(t)))]
  // Fillers alone ("tv aç") would be any "... TV": then the words as said.
  // A list also reads them without the noise, as a reading that leaves a word said out ("göster tv" also lists
  // the other "... TV"s, after Göster TV).
  if (kept.some((t) => !FILLER.has(t))) read(kept, named.length > 0 ? NOISE_NAMED : 0)
  else {
    read(all)
    if (!play && kept.length > 0) read(kept, NOISE_NAMED, true)
  }
  if (kept.length > 0 && kept.length < all.length) {
    const keeps = named.length > 1 ? [...named.map((t) => new Set([t])), new Set(named)] : [new Set(named)]
    for (const keep of keeps) if (keep.size > 0) read(all.filter((t) => !QUERY_NOISE.has(t) || keep.has(t)))
  }
  // "tvye" and "tvde" ("to/on the television") may also be a name's "TV" with its case ending glued on
  // ("Bostanci Gunleri TVye geç"): also read them as "tv".
  const glued = (t: string) => t === 'tvye' || t === 'tvde'
  if (names.has('tv') && all.some(glued)) {
    const asTv = all.filter((t) => !QUERY_NOISE.has(t) || glued(t) || names.has(t)).map((t) => (glued(t) ? 'tv' : t))
    if (asTv.some((t) => !FILLER.has(t))) read(asTv)
  }
  // What follows an apostrophe may be part of a title ("Charlie'nin Çikolata Fabrikası"): also read it so.
  const written = queryTokens(query, true)
  if (written.length > all.length) read(written.filter((t) => !QUERY_NOISE.has(t) || names.has(t)))
  // "bir"/"bi" is also the adverb of "Star TV bir aç", "bir show tv aç" or "trt haber bir daha aç" ("just
  // put it on", "once more"). Each is read left out as well, for what a filler costs, unless it is part of a
  // number ("yirmi bir", "bir buçuk") or only fillers would be left. The reading with it stays, so where a
  // name has it as a word ("BİR Kanal", "Bi TV") or as its number ("trt bir" is TRT 1) that name wins.
  // Before the name it is as often the article ("bir film aç", "bir haber aç": put a film, the news on),
  // and is read as the adverb only before a name said whole, word for word ("bi kanal d aç", "bir show tv
  // aç"), not before a word of one ("film" of "TNT FILM", "sinema" of "Sinema TV").
  for (const form of [...forms]) {
    form.tokens.forEach((t, i) => {
      if (!adverbAt(form.tokens, i)) return
      // "bir daha" (once more) goes as a whole.
      const end = form.tokens[i + 1] === 'daha' ? i + 2 : i + 1
      const rest = form.tokens.filter((_, k) => k < i || k >= end)
      if (!rest.some((x) => !FILLER.has(x) && !VARIANT_TAGS.has(x))) return
      forms.push({ tokens: rest, cost: form.cost + FILLER_SKIP, cut: form.cut, article: form.article || i === 0, adverbOne: false, apart: [] })
    })
  }
  for (const form of [...forms]) {
    const digits = numberWordsToDigits(form.tokens)
    if (digits.join(' ') === form.tokens.join(' ')) continue
    // An English number word that is also a word of some name ("BBC One", "One") is that name before it
    // is a number: reading it as a digit costs what a name word left unsaid costs.
    const named = form.tokens.some((t) => isEnglishNumberWord(t) && names.has(t))
    const adverbOne = form.tokens.some((_, i) => adverbAt(form.tokens, i))
    forms.push({ tokens: digits, cost: form.cost + (named ? WORD_SKIP : 0), cut: form.cut, article: form.article, adverbOne, apart: [] })
  }
  // "now tv" for "NOW": a filler word the name may not carry. Leaving it out costs a little more than a
  // filler left out of a name, so that the name that carries it stays ahead: "Kahkaha Komedi TV 2" of
  // "Kahkaha Komedi 2", and "SUNDANCE TV HD FHD" of "SUNDANCE" with its two version words. Played, only while a
  // word is left: "tv 9" is not the number 9 alone. A list, where such a reading only adds names after the
  // ones that fit the words as said (see resolve), reads it at no cost and with a number alone left too.
  for (const form of [...forms]) {
    // "channel" said around a name that carries another filler ("Sport TV 1 channel") is also left out alone,
    // so that the name with that filler is not beaten by a rival without it ("BeIN Spor 1").
    const drops = [(t: string) => FILLER.has(t)]
    if (form.tokens.includes('channel') && form.tokens.some((t) => t !== 'channel' && FILLER.has(t))) drops.push((t) => t === 'channel')
    for (const drop of drops) {
      const bare = form.tokens.filter((t) => !drop(t))
      if (bare.length < form.tokens.length && (play ? bare.some((t) => joinable(t) && !isNumberWord(t)) : bare.length > 0)) {
        // The words on either side of a filler left out were not said next to each other: "Dans" and the
        // ending of "Bostanci Gunleri TV i aç" are not glued into "gunlerii".
        const apart: number[] = []
        let kept = 0
        form.tokens.forEach((t) => {
          if (!drop(t)) kept++
          else if (kept > 0 && !apart.includes(kept - 1)) apart.push(kept - 1)
        })
        forms.push({ tokens: bare, cost: form.cost + (play ? (form.tokens.length - bare.length) * FILLER_DROP : 0), cut: form.cut, article: form.article, adverbOne: form.adverbOne, apart, dropped: true })
      }
    }
  }
  // The same words reached two ways are read once, the cheapest and least bound way; in a list first a way
  // that leaves no word said out, as only that one places its names (see resolve).
  const flags = (f: QueryForm) => Number(f.article) + Number(f.adverbOne)
  const unique = new Map<string, QueryForm>()
  for (const form of forms) {
    const key = form.tokens.join(' ')
    const had = unique.get(key)
    const whole = !play && !!had && !!had.dropped !== !!form.dropped
    if (!had || (whole ? !form.dropped : form.cost < had.cost || (form.cost === had.cost && flags(form) < flags(had)))) unique.set(key, form)
  }
  return [...unique.values()].slice(0, MAX_FORMS)
}

/**
 * How well an entry's version words answer the ones asked for: 1 for each one it carries,
 * 0.75 for a synonym ("UHD" for "4k", "HD -2" for "yedek").
 */
export function versionFit(wanted: string[], tags: string[]): number {
  let fit = 0
  for (const w of wanted) fit += tags.includes(w) ? 1 : tags.some((t) => synonyms(w, t)) ? 0.75 : 0
  return fit
}

/** Position of an entry in the order of preference; lower plays first. */
export function variantRank(tags: string[], order: string[]): number {
  let best = order.length + 1
  if (tags.length === 0) {
    const i = order.indexOf('')
    return i === -1 ? order.length : i
  }
  for (const tag of tags) {
    const i = order.indexOf(tag)
    if (i !== -1 && i < best) best = i
  }
  // HEVC copies, backup copies and odd feeds go after the plain entry of the same quality.
  let penalty = 0
  if (tags.includes('hevc')) penalty += 0.4
  if (tags.some((t) => t.startsWith('alt') || t === 'feed' || t === 'yedek' || t === 'backup')) penalty += 0.5
  return best + penalty
}

// What a channel that carries none of the versions asked for loses: more than another country's code costs
// on a name that has the version, and less than any word, so that it never outweighs the name ("trt raw"
// is TRT, not TRT 1 RAW, which leaves out its number). In a list only when some name found has one: else
// it would only push names under what is listed ("TVP Ro", "ro" heard as RAW, still lists TVP 3 Warszawa).
const VERSION_MISSING = 0.03
const COUNTRY_ASKED = 0.01
const OTHER_VERSION = 0.002

export function resolve<T extends NamedItem>(
  index: CatalogIndex<T>,
  query: string,
  options: ResolveOptions = {},
): ResolveResult<T> {
  const limit = options.limit ?? 5
  const order = options.variantOrder ?? DEFAULT_VARIANT_ORDER
  const avoid = options.avoid ?? new Set()
  const play = options.play ?? false
  const forms = queryForms(query, index.words, play)
  const askedForVariant = forms[0].tokens.some((t) => VARIANT_TAGS.has(t))

  const versions = options.versions ?? []
  // The version words of the names that answer the ones asked for, synonyms included ("uhd" for "4k").
  const asked = versions.length > 0 ? new Set([...VARIANT_TAGS].filter((t) => versionFit(versions, [t]) > 0)) : undefined

  const rows = new Map<string, Map<string, number>>()
  const prepared = forms.map((form) => prepare(form, rows, play, forms[0].tokens))
  const groups = new Map<string, Array<{ entry: IndexedItem<T>; score: number; typed: number; wide: number }>>()
  const { list, byWord } = candidates(index, forms)
  const typedNumber = !forms[0].tokens.some(joinable)
  list.forEach((entry, k) => {
    const loose = !play && (typedNumber || byWord[k])
    // `typed` is the best of the readings that leave no word said out. In a list a number that a filler left
    // out leaves alone ("channel 4" read as "4") also finds every name with that number, as the number
    // typed alone does (`wide`).
    let score = 0
    let typed = 0
    let wide = 0
    for (const f of prepared) {
      if (f.article && !sameWords(f.q, entry.rest)) continue
      const s = scoreEntry(f, entry, asked, loose) - f.cost
      score = Math.max(score, s)
      if (!f.dropped) typed = Math.max(typed, s)
      else if (!play && !f.words && !loose) wide = Math.max(wide, scoreEntry(f, entry, asked, true) - f.cost)
    }
    if (Math.max(score, wide) < 0.45) return
    const group = groups.get(entry.baseKey)
    if (group) group.push({ entry, score, typed, wide })
    else groups.set(entry.baseKey, [{ entry, score, typed, wide }])
  })

  const matches: Array<ChannelMatch<T> & { order: number; tier: number }> = []
  const someHas = play || [...groups.values()].some((list) => list.some((v) => versionFit(versions, v.entry.tags) > 0))
  for (const list of groups.values()) {
    // In a list a reading that leaves a word said out ("sport tv" read as "sport", "göster tv" as "tv") only
    // adds names, after the ones that fit the words as said: those keep the score and the place they have
    // without it ("Sport TV 2" stays ahead of A Spor). The names that only have the number come last ("tv 1"
    // lists Limanaki TV1 before Eurosport 1). Played, the best reading wins as it is.
    const best = (pick: (v: { score: number; typed: number; wide: number }) => number) => Math.max(...list.map(pick))
    const tier = play || best((v) => v.typed) >= LISTED ? 0 : best((v) => v.score) >= LISTED ? 1 : 2
    if (!play) for (const v of list) v.score = tier === 0 ? v.typed : tier === 2 ? Math.max(v.score, v.wide) : v.score
    const top = Math.max(...list.map((v) => v.score))
    const lacks = someHas && versions.length > 0 && !list.some((v) => versionFit(versions, v.entry.tags) > 0)
    list.sort((a, b) => {
      const avoidA = avoid.has(a.entry.item.id) ? 1 : 0
      const avoidB = avoid.has(b.entry.item.id) ? 1 : 0
      if (avoidA !== avoidB) return avoidA - avoidB
      if (askedForVariant) {
        // The query named a variant: the closest-scoring entry wins.
        if (Math.abs(a.score - b.score) > 1e-9) return b.score - a.score
      } else {
        // No variant named: entries of one channel differ only by tag noise, so use the preference order.
        const nearA = top - a.score <= 0.06 ? 0 : 1
        const nearB = top - b.score <= 0.06 ? 0 : 1
        if (nearA !== nearB) return nearA - nearB
      }
      const rank = variantRank(a.entry.tags, order) - variantRank(b.entry.tags, order)
      return rank !== 0 ? rank : a.entry.order - b.entry.order
    })
    matches.push({
      item: list[0].entry.item,
      score: lacks ? top - VERSION_MISSING : top,
      variants: list.map((v) => ({ item: v.entry.item, score: v.score, tags: v.entry.tags })),
      order: Math.min(...list.map((v) => v.entry.order)),
      tier,
    })
  }
  matches.sort((a, b) => a.tier - b.tier || (Math.abs(a.score - b.score) > 1e-9 ? b.score - a.score : a.order - b.order))

  const clean = matches.slice(0, limit + 1).map(({ order: _order, tier: _tier, ...rest }) => rest)
  const best = clean[0] ?? null
  return {
    query,
    best,
    alternatives: clean.slice(1, limit + 1),
    ambiguous: !!best && !!clean[1] && best.score - clean[1].score < 0.04,
  }
}
