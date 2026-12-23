// Text folding and tokenising shared by the catalog and the name resolver.
// Both the provider's channel names and the spoken/typed query go through the
// same pipeline, so "beIN SPORTS 1", "BeIN Spor 1" and "beinsport1" converge.

/** Lowercase ASCII skeleton: Turkish letters and diacritics removed. */
export function fold(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/ı/g, 'i')
    .replace(/ß/g, 'ss')
    .replace(/æ/g, 'ae')
    .replace(/ø/g, 'o')
    .replace(/ł/g, 'l')
}

/** Tokens that describe a quality or a feed variant, not the channel itself. */
export const VARIANT_TAGS = new Set([
  'sd', 'hd', 'fhd', 'uhd', '4k', '8k', '10k', 'hevc', 'h264', 'raw', 'kutu', 'feed',
  '50fps', '60fps', 'fps', 'yedek', 'backup', 'alt2', 'alt3', 'alt4',
])

export function isNumeric(token: string): boolean {
  return /^\d+(\.\d+)?$/.test(token)
}

export function tokenize(input: string): string[] {
  let t = fold(input)
  t = t.replace(/(\d)[.,](\d)/g, '$1§$2') // keep "8.5" together
  t = t.replace(/\+/g, ' plus ')
  t = t.replace(/[^a-z0-9§]+/g, ' ')
  t = t.replace(/([a-z])(\d)/g, '$1 $2').replace(/(\d)([a-z])/g, '$1 $2')
  t = t.replace(/§/g, '.')
  t = t.replace(/\b(\d{1,2}) k\b/g, '$1k') // 4k, 8k, 10k
  t = t.replace(/\b(\d{2,3}) fps\b/g, '$1fps')
  t = t.replace(/\bh ?265\b/g, 'hevc').replace(/\bh ?264\b/g, 'h264')
  t = t.replace(/\bfull hd\b/g, 'fhd').replace(/\bultra hd\b/g, 'uhd')
  t = t.replace(/sports?(?![a-z])/g, 'spor') // sport, sports, eurosport -> spor
  return t.split(' ').filter(Boolean)
}

const UNITS: Record<string, number> = {
  sifir: 0, bir: 1, iki: 2, uc: 3, dort: 4, bes: 5, alti: 6, yedi: 7, sekiz: 8, dokuz: 9,
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
}
const TENS: Record<string, number> = {
  on: 10, yirmi: 20, otuz: 30, kirk: 40, elli: 50, altmis: 60, yetmis: 70, seksen: 80, doksan: 90,
}

/**
 * Turns Turkish (and simple English) number words into digit tokens:
 * "yirmi dort" -> "24", "uc yuz altmis" -> "360", "sekiz bucuk" -> "8.5".
 * Works on already folded tokens.
 */
export function numberWordsToDigits(tokens: string[]): string[] {
  const out: string[] = []
  let i = 0
  while (i < tokens.length) {
    let value = 0
    let used = 0
    let j = i
    if (tokens[j] in UNITS && tokens[j + 1] === 'yuz') {
      value += UNITS[tokens[j]] * 100
      j += 2
    } else if (tokens[j] === 'yuz') {
      value += 100
      j += 1
    }
    if (tokens[j] in TENS) {
      value += TENS[tokens[j]]
      j += 1
    }
    if (tokens[j] in UNITS && (j === i || value > 0)) {
      value += UNITS[tokens[j]]
      j += 1
    }
    used = j - i
    if (used === 0) {
      if (tokens[i] === 'bucuk' && out.length > 0 && /^\d+$/.test(out[out.length - 1])) {
        out[out.length - 1] += '.5'
      } else {
        out.push(tokens[i])
      }
      i += 1
      continue
    }
    out.push(String(value))
    i = j
  }
  return out
}

const ROWS = [new Int32Array(64), new Int32Array(64), new Int32Array(64)]

/** Optimal string alignment distance (a swap of neighbours is one edit), cut off above `max`. */
export function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1
  const w = b.length + 1
  if (w > 64 || a.length > 63) return a === b ? 0 : max + 1
  let [before, prev, cur] = ROWS
  for (let k = 0; k < w; k++) prev[k] = k
  for (let i = 1; i <= a.length; i++) {
    cur[0] = i
    let rowMin = i
    const ai = a.charCodeAt(i - 1)
    for (let j = 1; j < w; j++) {
      const bj = b.charCodeAt(j - 1)
      let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (ai === bj ? 0 : 1))
      if (i > 1 && j > 1 && ai === b.charCodeAt(j - 2) && a.charCodeAt(i - 2) === bj) v = Math.min(v, before[j - 2] + 1)
      cur[j] = v
      if (v < rowMin) rowMin = v
    }
    if (rowMin > max) return max + 1
    const spare = before
    before = prev
    prev = cur
    cur = spare
  }
  return prev[b.length]
}
