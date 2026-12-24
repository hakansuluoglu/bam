// How names from the provider are shown to people. Providers write in capitals, glue
// prefixes on, and name the same quality five ways; the screens show one tidy form.
// Matching what someone says or types never uses these: it works on the raw names (only PREFIX and
// ABROAD are shared, so that words the screen never shows cost little to leave unsaid).

/** Turkish letters that capital-only spelling loses, for words common in channel and group names. */
const CORRECT: Record<string, string> = {
  canli: 'Canlı', mac: 'Maç', turk: 'Türk', turkce: 'Türkçe', ulke: 'Ülke', sozcu: 'Sözcü', yildiz: 'Yıldız', cocuk: 'Çocuk',
  muzik: 'Müzik', dunya: 'Dünya', yasam: 'Yaşam', saglik: 'Sağlık', cizgi: 'Çizgi', kardes: 'Kardeş', gunes: 'Güneş',
  turkuler: 'Türküler', sali: 'Salı', tekrarlari: 'Tekrarları', genc: 'Genç', tatlises: 'Tatlıses', tarim: 'Tarım',
  bein: 'BeIN', tabii: 'Tabii', imdb: 'IMDb', max: 'Max',
}
/** Written in capitals because they are initials or brands, not shouting. */
const KEEP = new Set(['DMAX', 'DAZN', 'ESPN', 'MUBI', 'NASA', 'UEFA', 'FIFA'])
/** Short ordinary words that providers shout; other two and three letter capitals are initials (TRT, ATV, NOW). */
const SHORT_WORDS = new Set(['SKY', 'BOX', 'DAS', 'POP', 'MIX', 'SUN', 'THE', 'AND', 'TOP', 'HIT', 'FUN', 'ONE', 'DER', 'DIE', 'SUÇ', 'ET', 'LA', 'LE', 'EL'])
const VOWEL = /[AEIİOÖUÜaeıioöuü]/

function lower(word: string): string {
  // Dotted capital İ is the only capital whose default lower-casing leaves a mark behind.
  return word.replace(/İ/g, 'i').toLowerCase()
}

/** One word of a name: capitals of four letters or more become a capitalised word. */
export function tidyWord(input: string): string {
  // Providers also write capitals with a small i for effect ("MUZiK", "BiLiM"): that is still shouting.
  const dotted = input.replace(/i/g, 'İ').replace(/ı/g, 'I')
  const capitals = input.replace(/[^A-ZÇĞİÖŞÜ]/g, '').length
  const word = dotted !== input && dotted === dotted.toUpperCase() && capitals >= 2 ? dotted : input
  const plain = lower(word).replace(/ı/g, 'i')
  const shouted = word === word.toUpperCase()
  const fixed = CORRECT[plain]
  if (fixed && (shouted || plain === 'bein')) return fixed
  if (!shouted || /\d/.test(word)) return input // mixed case or a number in it: the provider meant it
  const letters = word.replace(/[^A-Za-zÇĞİÖŞÜçğıöşü]/g, '')
  const short = SHORT_WORDS.has(word)
  if (letters.length < 4 && !short) return word
  if (KEEP.has(word) || (!short && !VOWEL.test(word))) return word
  // Each part of a hyphenated word is capitalised: ANADOLU-HABER becomes Anadolu-Haber.
  const calm = word
    .split(/([-/&.])/)
    .map((part) => (part.length > 1 && (short || VOWEL.test(part)) ? part.charAt(0) + lower(part.slice(1)) : part))
    .join('')
  // "HABERTURK", "POWERTURK": the commonest lost letter.
  return calm.replace(/turk$/, 'türk').replace(/^Turk(?=[a-z])/, 'Türk')
}

/** What the shown name drops from the front. The resolver makes these words cheap to leave unsaid. */
export const PREFIX = /^(?:YEREL\s*\|\s*|TR\s*:\s*)/i
/** Another country's code after the prefix ("DE: ZDF"), shown as the country instead. */
export const ABROAD = /^([A-Z]{2,3})\s*:\s*(?=\S)/

export interface ShownName {
  name: string
  /** What the provider put in brackets after the name ("Yalnız Hafta Sonu"), shown small under it. */
  remark: string
  /** For a channel the provider marks as another country's ("DE: ZDF"): the country in Turkish, else empty. */
  country: string
}

/** The channel name as shown: prefixes dropped, capitals calmed, bracketed remarks moved aside. */
export function displayName(base: string): ShownName {
  let text = base.replace(PREFIX, '').replace(/ʜᴅ/g, ' ').trim()
  let country = ''
  const abroad = ABROAD.exec(text)
  if (abroad) {
    country = COUNTRY[abroad[1]] ?? abroad[1]
    text = text.slice(abroad[0].length)
  }
  const remarks: string[] = []
  text = text.replace(/[(\[]([^)\]]*)[)\]]/g, (_m, inner: string) => {
    const r = inner.replace(/^-|-$/g, '').trim()
    if (r) remarks.push(r)
    return ' '
  })
  const name = text.split(/\s+/).filter(Boolean).map(tidyWord).join(' ')
  // The remark stays as written, minus the shouting ("ENGLISH" becomes "English").
  const remark = remarks.map((r) => r.split(/\s+/).map(tidyWord).join(' ')).join(', ')
  return { name: name || base.trim(), remark, country }
}

/** A provider notice or a divider row dressed up as a channel. */
export function isNotice(name: string): boolean {
  const n = name.trim()
  return /^DUYURU\b/i.test(n) || /\binfo$/i.test(n) || /^:?-{2,}/.test(n) || /-{2,}:?$/.test(n)
}

/**
 * The version label as shown, from the version words of the provider's name.
 * "HD -2" is a spare feed of HD, "RAW KUTU" is RAW, "(10k) FEED" is "Feed 10k", none is "Standart".
 */
export function displayLabel(raw: string): string {
  const words = raw.trim().split(/\s+/).filter(Boolean)
  if (words.length === 0) return 'Standart'
  let spare = ''
  let fps = ''
  let feed = false
  let rate = ''
  const main: string[] = []
  for (let i = 0; i < words.length; i++) {
    const w = words[i].toUpperCase()
    const next = (words[i + 1] ?? '').toUpperCase()
    if (/^-\s?[2-4]$/.test(w)) spare = w.replace(/\D/g, '') === '2' ? 'yedek' : `yedek ${Number(w.replace(/\D/g, '')) - 1}`
    else if (/^\d{2,3}$/.test(w) && next === 'FPS') { fps = `${w} fps`; i++ }
    else if (/^\d{2,3}FPS$/.test(w)) fps = `${w.replace('FPS', '')} fps`
    else if (w === 'FEED') feed = true
    else if (/^\d{1,2}K$/.test(w) && w !== '4K' && w !== '8K') rate = w.toLowerCase()
    else if (w === 'KUTU' || w === 'H264' || w === 'FPS') continue
    else if (w === 'YEDEK' || w === 'BACKUP') spare = 'yedek'
    else if (/^ALT[2-4]$/.test(w)) spare = `yedek ${Number(w.slice(3)) - 1}`.replace('yedek 1', 'yedek')
    else main.push(w)
  }
  // Two picture sizes on one entry ("HD FHD"): the larger one is what it is.
  const SIZE = ['SD', 'HD', 'FHD', 'UHD', '4K', '8K']
  const sizes = main.filter((w) => SIZE.includes(w))
  if (sizes.length > 1) {
    const best = sizes.reduce((a, b) => (SIZE.indexOf(b) > SIZE.indexOf(a) ? b : a))
    for (const w of sizes) if (w !== best) main.splice(main.indexOf(w), 1)
  }
  // The codec is not a quality: it only stays when nothing else names the version.
  const named = main.filter((w) => w !== 'HEVC')
  const parts = named.length || feed || fps || spare ? named : main
  const out = [...parts]
  if (fps) out.push(fps)
  if (feed) out.unshift(rate ? `Feed ${rate}` : 'Feed')
  else if (rate) out.push(rate)
  if (spare) out.push(spare)
  return out.join(' ') || 'Standart'
}

const COUNTRY: Record<string, string> = {
  DE: 'Almanya', AT: 'Avusturya', NL: 'Hollanda', FR: 'Fransa', UK: 'İngiltere', GB: 'İngiltere', BG: 'Bulgaristan', AZ: 'Azerbaycan',
  US: 'Amerika', USA: 'Amerika', RU: 'Rusya', GR: 'Yunanistan', ES: 'İspanya', BE: 'Belçika', PL: 'Polonya', PT: 'Portekiz',
  RO: 'Romanya', SE: 'İsveç', CH: 'İsviçre', DK: 'Danimarka', NO: 'Norveç', FI: 'Finlandiya', FIN: 'Finlandiya', IT: 'İtalya',
  AL: 'Arnavutluk', AR: 'Arap ülkeleri', IR: 'İran', IN: 'Hindistan', CA: 'Kanada', BR: 'Brezilya', HU: 'Macaristan', CZ: 'Çekya',
  RS: 'Sırbistan', HR: 'Hırvatistan', BA: 'Bosna Hersek', MK: 'Kuzey Makedonya', UA: 'Ukrayna', IL: 'İsrail', KU: 'Kürtçe',
}

const GROUP_NAMES: Record<string, string> = {
  'extra sinema': 'Extra sinema', 'cocuk sinema': 'Çocuk sinema', 'yerel kanallar': 'Yerel kanallar', kurdish: 'Kürtçe',
  's sport + plus': 'S Sport + Plus',
}
/** Ordinary nouns of category names; everything else in them is a brand or a proper name. */
const COMMON = new Set([
  'film', 'filmler', 'filmleri', 'dizi', 'diziler', 'dizileri', 'tekrarları', 'kanallar', 'kanalları', 'kurgu', 'eden', 'belgeselleri', 'belgeseller',
])

function foldKey(text: string): string {
  return lower(text).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ı/g, 'i').replace(/\s+/g, ' ').trim()
}

export interface ShownGroup {
  name: string
  /** For a group of another country's channels: the country, in Turkish. */
  country: string | null
  /** Two or three letter code the provider used for it. */
  code: string | null
}

/** A group or category name as shown. `kind` decides whether "XX:" marks another country. */
export function displayGroup(raw: string, kind: 'live' | 'movie' | 'series'): ShownGroup {
  const name = raw.trim()
  if (kind === 'live') {
    const abroad = /^([A-Za-z]{2,3})\s*:\s*\S/.exec(name)
    if (abroad && abroad[1].toUpperCase() !== 'TR') {
      const code = abroad[1].toUpperCase()
      return { name: COUNTRY[code] ?? code, country: COUNTRY[code] ?? code, code }
    }
  }
  if (/(\+\s?18|18\s?\+|adult)/i.test(name) && kind === 'live') return { name: 'Yetişkin', country: null, code: null }
  const known = GROUP_NAMES[foldKey(name)]
  if (known) return { name: known, country: null, code: null }
  const words = name.split(/\s+/).filter(Boolean).map((w, i) => {
    const tidy = tidyWord(w)
    return i > 0 && COMMON.has(lower(tidy)) ? lower(tidy) : tidy
  })
  return { name: words.join(' '), country: null, code: null }
}
