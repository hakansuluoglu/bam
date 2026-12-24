// The name ladder for category names (DESIGN.md 3: a name never changes its box; take the first
// width step that fits). The server's group names run to "2026 yeni yerli dizi tekrarları", wider than
// the category plate and the band at full width. Measured once per name with canvas, cached.

/** Fonts as the TV build names its width families (no font-stretch on Chromium 53). */
const FAMILY = {
  normal: '"Archivo", "LG Smart UI", sans-serif',
  expanded: '"Archivo Expanded", "LG Smart UI", sans-serif',
  condensed: '"Archivo Condensed", "LG Smart UI", sans-serif',
  extracondensed: '"Archivo ExtraCondensed", "LG Smart UI", sans-serif',
}

let context: CanvasRenderingContext2D | null = null
const widths: Record<string, number> = {}

function width(text: string, font: string): number {
  const cacheKey = `${font}|${text}`
  const known = widths[cacheKey]
  if (known !== undefined) return known
  if (!context) {
    const canvas = document.createElement('canvas')
    context = canvas.getContext('2d')
  }
  if (!context) return 0
  context.font = font
  const measured = context.measureText(text).width
  widths[cacheKey] = measured
  return measured
}

/** The category plate: 38 / 800 in 264 px, then 34, then 34 condensed, then 34 extra-condensed, then ellipsis. */
const PLATE_STEPS = [`800 38px ${FAMILY.normal}`, `800 34px ${FAMILY.normal}`, `800 34px ${FAMILY.condensed}`, `800 34px ${FAMILY.extracondensed}`]
const PLATE_WIDTH = 264

/** The category on the band while the plate is elsewhere: 34 / 800 in 288 px, then condensed, then extra-condensed. */
const BAND_STEPS = [`800 34px ${FAMILY.normal}`, `800 34px ${FAMILY.condensed}`, `800 34px ${FAMILY.extracondensed}`]
const BAND_WIDTH = 288

function step(text: string, steps: string[], room: number, fontsReady: boolean): number {
  // Until the fonts are in, a measurement would be of the fallback face: keep the first step.
  if (!fontsReady || !text) return 1
  for (let i = 0; i < steps.length; i++) if (width(text, steps[i]) <= room) return i + 1
  return steps.length
}

export function plateStep(text: string, fontsReady: boolean): number {
  return step(text, PLATE_STEPS, PLATE_WIDTH, fontsReady)
}

export function bandStep(text: string, fontsReady: boolean): number {
  return step(text, BAND_STEPS, BAND_WIDTH, fontsReady)
}

/** The typographic poster's type styles, as films.css sets them on a 204 px tile. */
export type PosterType = 'wide' | 'tall' | 'regular' | 'long' | 'small'

const POSTER_FONTS: Record<PosterType, string> = {
  wide: `900 26px ${FAMILY.expanded}`,
  tall: `800 54px ${FAMILY.extracondensed}`,
  regular: `800 30px ${FAMILY.normal}`,
  long: `800 28px ${FAMILY.condensed}`,
  small: `800 26px ${FAMILY.extracondensed}`,
}
/** The title box on a tile (204 less the insets), with a little room for the plate's slightly larger set. */
const POSTER_ROOM = 176 * 0.97
const POSTER_FALLBACK: Record<PosterType, PosterType[]> = {
  wide: ['wide', 'regular', 'long', 'small'],
  tall: ['tall', 'regular', 'long', 'small'],
  regular: ['regular', 'long', 'small'],
  long: ['long', 'small'],
  small: ['small'],
}

/** The first type, from the one the look asked for, in which every word of the title fits on a line: a word is never broken. */
export function posterType(preferred: PosterType, words: string[], fontsReady: boolean): PosterType {
  if (!fontsReady) return preferred
  const order = POSTER_FALLBACK[preferred]
  for (const type of order) {
    let fits = true
    for (const word of words) if (width(word, POSTER_FONTS[type]) > POSTER_ROOM) fits = false
    if (fits) return type
  }
  return order[order.length - 1]
}
