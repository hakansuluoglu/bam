// Free text -> channel. Built for speech: "beinsport 1 raw", "tv sekiz bucuk",
// "trt bir" all have to land on the right entry of a messy provider list.
import { VARIANT_TAGS, editDistance, isNumeric, numberWordsToDigits, tokenize } from './text.ts'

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
  join2: Array<string | null>
  join3: Array<string | null>
}

/** A searchable list: entries plus a lookup from a token's first letters to the entries that carry it. */
export interface CatalogIndex<T extends NamedItem = NamedItem> {
  entries: IndexedItem<T>[]
  anchors: Map<string, number[]>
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
}

// On the provider this was built against, "UHD" entries are 1080p50 and play everywhere; true 4K, HEVC and RAW
// feeds are heavier, so they are picked only when asked for by name.
export const DEFAULT_VARIANT_ORDER = ['uhd', 'fhd', 'hd', '', '50fps', '4k', 'raw', 'sd']

// Words people add around the channel name when they talk to an assistant.
const QUERY_NOISE = new Set([
  'ac', 'acar', 'acsana', 'acin', 'acalim', 'izle', 'izleyelim', 'oynat', 'koy', 'gec', 'gecelim', 'lutfen',
  'kanali', 'kanalini', 'kanalina', 'televizyonda', 'televizyona', 'tvde', 'tvye', 'misin', 'bana',
  'play', 'open', 'watch', 'please', 'channel',
])

/** What speech recognition tends to write for a quality label that is not a Turkish word. */
export const HEARD_AS: Record<string, string> = { ham: 'raw', rov: 'raw', rav: 'raw', row: 'raw', ro: 'raw', rof: 'raw' }

const TAG_SYNONYMS: Record<string, string[]> = {
  '4k': ['uhd'],
  uhd: ['4k'],
  hevc: ['h265'],
  raw: ['ham'],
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

/** Remarks in brackets, such as "(Maç Saati Açık)", describe the entry; they are not its name. */
function remarkTokens(name: string): Set<string> {
  const out = new Set<string>()
  for (const m of name.matchAll(/[\(\[]([^\)\]]*)[\)\]]/g)) for (const t of tokenize(m[1])) out.add(t)
  return out
}

function anchorOf(token: string): string {
  return isNumeric(token) ? token : token.slice(0, 2)
}

export function indexItems<T extends NamedItem>(items: T[]): CatalogIndex<T> {
  const entries = items.map((item, order) => {
    const { name, backup } = stripBackupIndex(item.name)
    const tokens = tokenize(name)
    if (backup) tokens.push(backup)
    const remarks = remarkTokens(name)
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
      skip: tokens.map((t) => (remarks.has(t) && !VARIANT_TAGS.has(t) ? 0.02 : skipCandidateCost(t))),
      join2: joins(tokens, 2),
      join3: joins(tokens, 3),
    }
  })
  const anchors = new Map<string, number[]>()
  entries.forEach((entry, i) => {
    for (const key of new Set(entry.tokens.filter((t) => !VARIANT_TAGS.has(t)).map(anchorOf))) {
      const list = anchors.get(key)
      if (list) list.push(i)
      else anchors.set(key, [i])
    }
  })
  return { entries, anchors }
}

/** Entries that share a starting sound or a number with the query; everything else cannot score. */
function candidates<T extends NamedItem>(index: CatalogIndex<T>, forms: string[][]): IndexedItem<T>[] {
  const keys = new Set<string>()
  const words = forms.some((form) => form.some(joinable))
  for (const form of forms) {
    for (const t of form) {
      // A number alone ("24", "360") can be a channel; next to words it would only drag in every "… 1".
      if (VARIANT_TAGS.has(t) || (words && isNumeric(t))) continue
      keys.add(anchorOf(t))
    }
  }
  if (keys.size === 0) return index.entries
  const seen = new Set<number>()
  for (const key of keys) for (const i of index.anchors.get(key) ?? []) seen.add(i)
  return [...seen].sort((a, b) => a - b).map((i) => index.entries[i])
}

const similarityCache = new Map<string, number>()

function tokenSimilarity(q: string, c: string): number {
  if (q === c) return 1
  const key = q + '\u0000' + c
  let v = similarityCache.get(key)
  if (v === undefined) {
    v = rawSimilarity(q, c)
    if (similarityCache.size > 200_000) similarityCache.clear()
    similarityCache.set(key, v)
  }
  return v
}

function rawSimilarity(q: string, c: string): number {
  if (isNumeric(q) || isNumeric(c)) return 0
  if (VARIANT_TAGS.has(q) || VARIANT_TAGS.has(c)) {
    return TAG_SYNONYMS[q]?.includes(c) || TAG_SYNONYMS[c]?.includes(q) ? 0.75 : 0
  }
  if (q.length >= 3 && c.startsWith(q)) return 0.85
  const shorter = Math.min(q.length, c.length)
  if (shorter >= 4) {
    const max = shorter >= 8 ? 2 : 1
    const d = editDistance(q, c, max)
    if (d <= max) return d === 1 ? 0.8 : 0.7
  }
  return 0
}

function skipCandidateCost(token: string): number {
  if (VARIANT_TAGS.has(token)) return 0.02
  if (isNumeric(token)) return token === '1' ? 0.06 : 0.22
  if (FILLER.has(token)) return 0.04
  return 0.13
}

function skipQueryCost(token: string): number {
  if (isNumeric(token)) return 0.35
  if (VARIANT_TAGS.has(token)) return 0.25
  return 0
}

/**
 * Ordered alignment of query tokens against an entry's tokens. A match may join
 * neighbours on either side ("beinspor" = "bein" + "spor"). Returns 0..1.
 */
function scoreEntry(q: string[], q2: Array<string | null>, q3: Array<string | null>, entry: IndexedItem): number {
  const c = entry.tokens
  const n = q.length
  const m = c.length
  if (n === 0 || m === 0) return 0
  const NEG = -1e9
  const w = m + 1
  const dp = new Float64Array((n + 1) * w).fill(NEG)
  dp[0] = 0
  // A glued match must be exact or one slip away, and is worth slightly less than a plain one.
  const glued = (a: string, b: string): number => {
    const sim = tokenSimilarity(a, b)
    return sim === 1 ? 1 : sim >= 0.8 ? sim - 0.05 : 0
  }
  for (let i = 0; i <= n; i++) {
    for (let j = 0; j <= m; j++) {
      const here = dp[i * w + j]
      if (here === NEG) continue
      const put = (di: number, dj: number, gain: number) => {
        const k = (i + di) * w + j + dj
        if (here + gain > dp[k]) dp[k] = here + gain
      }
      if (i < n) put(1, 0, -skipQueryCost(q[i]))
      if (j < m) put(0, 1, -entry.skip[j])
      if (i === n || j === m) continue
      let sim = tokenSimilarity(q[i], c[j])
      if (sim > 0) put(1, 1, sim / n)
      const qa = q2[i]
      const qb = q3[i]
      const ca = entry.join2[j]
      const cb = entry.join3[j]
      if (qa && (sim = glued(qa, c[j])) > 0) put(2, 1, (sim * 2) / n)
      if (qb && (sim = glued(qb, c[j])) > 0) put(3, 1, (sim * 3) / n)
      if (ca && (sim = glued(q[i], ca)) > 0) put(1, 2, sim / n)
      if (cb && (sim = glued(q[i], cb)) > 0) put(1, 3, sim / n)
    }
  }
  return Math.max(0, Math.min(1, dp[n * w + m]))
}

/** Score of a tokenised query against a tokenised name, for callers that have no index. */
export function scoreTokens(q: string[], c: string[]): number {
  return scoreEntry(q, joins(q, 2), joins(q, 3), {
    item: { id: 0, name: '' },
    tokens: c,
    baseKey: '',
    tags: [],
    order: 0,
    skip: c.map(skipCandidateCost),
    join2: joins(c, 2),
    join3: joins(c, 3),
  })
}

function queryForms(query: string): string[][] {
  let tokens = tokenize(query)
  const trimmed = tokens.filter((t) => !QUERY_NOISE.has(t))
  if (trimmed.length > 0) tokens = trimmed
  tokens = tokens.map((t) => HEARD_AS[t] ?? t)
  const forms = [tokens]
  const digits = numberWordsToDigits(tokens)
  if (digits.join(' ') !== tokens.join(' ')) forms.push(digits)
  return forms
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

export function resolve<T extends NamedItem>(
  index: CatalogIndex<T>,
  query: string,
  options: ResolveOptions = {},
): ResolveResult<T> {
  const limit = options.limit ?? 5
  const order = options.variantOrder ?? DEFAULT_VARIANT_ORDER
  const avoid = options.avoid ?? new Set()
  const forms = queryForms(query)
  const askedForVariant = forms[0].some((t) => VARIANT_TAGS.has(t))

  const prepared = forms.map((form) => ({ q: form, q2: joins(form, 2), q3: joins(form, 3) }))
  const groups = new Map<string, Array<{ entry: IndexedItem<T>; score: number }>>()
  for (const entry of candidates(index, forms)) {
    let score = 0
    for (const f of prepared) score = Math.max(score, scoreEntry(f.q, f.q2, f.q3, entry))
    if (score < 0.45) continue
    const list = groups.get(entry.baseKey)
    if (list) list.push({ entry, score })
    else groups.set(entry.baseKey, [{ entry, score }])
  }

  const matches: Array<ChannelMatch<T> & { order: number }> = []
  for (const list of groups.values()) {
    const top = Math.max(...list.map((v) => v.score))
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
      score: top,
      variants: list.map((v) => ({ item: v.entry.item, score: v.score, tags: v.entry.tags })),
      order: Math.min(...list.map((v) => v.entry.order)),
    })
  }
  matches.sort((a, b) => (Math.abs(a.score - b.score) > 1e-9 ? b.score - a.score : a.order - b.order))

  const clean = matches.slice(0, limit + 1).map(({ order: _order, ...rest }) => rest)
  const best = clean[0] ?? null
  return {
    query,
    best,
    alternatives: clean.slice(1, limit + 1),
    ambiguous: !!best && !!clean[1] && best.score - clean[1].score < 0.04,
  }
}
