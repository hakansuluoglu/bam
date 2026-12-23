// The name ladder (DESIGN.md section 3): a name never changes its box; it takes the first type
// step that fits, measured once per name with canvas and cached.

interface Step {
  size: number
  family: string
  /** In em. */
  spacing: number
}

const LIVE: Step[] = [
  { size: 62, family: '"Archivo SemiExpanded"', spacing: -0.012 },
  { size: 54, family: '"Archivo"', spacing: 0 },
  { size: 48, family: '"Archivo Condensed"', spacing: 0 },
  { size: 44, family: '"Archivo ExtraCondensed"', spacing: 0 },
]

const SWITCHER: Step[] = [
  { size: 50, family: '"Archivo SemiExpanded"', spacing: -0.012 },
  { size: 44, family: '"Archivo"', spacing: 0 },
  { size: 40, family: '"Archivo Condensed"', spacing: 0 },
  { size: 36, family: '"Archivo ExtraCondensed"', spacing: 0 },
]

/** The picture-window card of the live screen (DESIGN.md 6.6): three steps, then an ellipsis. */
const CARD: Step[] = [
  { size: 44, family: '"Archivo SemiExpanded"', spacing: -0.012 },
  { size: 38, family: '"Archivo"', spacing: 0 },
  { size: 34, family: '"Archivo Condensed"', spacing: 0 },
]

/**
 * A version label on the band (38 / 800, DESIGN.md 6.4) or on a pointer row plate (34 / 800): it
 * must end before the figures at x 1290, and "HD yedek", "Feed 10k", "UHD 50 fps" do not at full width.
 */
const VERSION_BAND: Step[] = [
  { size: 38, family: '"Archivo"', spacing: 0 },
  { size: 38, family: '"Archivo Condensed"', spacing: 0 },
  { size: 34, family: '"Archivo ExtraCondensed"', spacing: 0 },
]

const VERSION_ROW_PLATE: Step[] = [
  { size: 34, family: '"Archivo"', spacing: 0 },
  { size: 34, family: '"Archivo Condensed"', spacing: 0 },
  { size: 30, family: '"Archivo ExtraCondensed"', spacing: 0 },
]

/**
 * A group's name on its plate (38 / 800 like every label on the line): the plate is 312 wide with
 * 24 inside each edge, and "Son izlenenler" or "S Sport + Plus" do not fit at full width.
 */
const GROUP: Step[] = [
  { size: 38, family: '"Archivo"', spacing: 0 },
  { size: 38, family: '"Archivo Condensed"', spacing: 0 },
  { size: 34, family: '"Archivo ExtraCondensed"', spacing: 0 },
]

const LADDERS = {
  channel: { steps: LIVE, max: 476 },
  group: { steps: GROUP, max: 264 },
  switcher: { steps: SWITCHER, max: 352 },
  card: { steps: CARD, max: 212 },
  versionBand: { steps: VERSION_BAND, max: 154 },
  versionRowPlate: { steps: VERSION_ROW_PLATE, max: 154 },
}

export type LadderName = keyof typeof LADDERS

const cache: Record<string, number> = {}
let context: CanvasRenderingContext2D | null = null

const widths: Record<string, number> = {}

/** The width of `text` set in `font` (a canvas font string), measured once and cached; 0 when nothing can measure. */
export function textWidth(text: string, font: string): number {
  const key = `${font}|${text}`
  if (widths[key] !== undefined) return widths[key]
  if (!context) context = document.createElement('canvas').getContext('2d')
  if (!context) return 0
  context.font = font
  widths[key] = context.measureText(text).width
  return widths[key]
}

/**
 * A list row's name in `max` px (DESIGN.md 3, "Rows"): 1 = 34 normal, 2 = 34 condensed, which the
 * box cuts with an ellipsis if it still does not fit. Before the fonts are loaded: 1.
 */
export function rowStep(name: string, max: number, fontsReady: boolean): 1 | 2 {
  if (!fontsReady) return 1
  return textWidth(name, '500 34px "Archivo"') <= max ? 1 : 2
}

/**
 * The ladder step (1 to 4; the card has 3) for `name` on that plate. The last step may still
 * overflow: the box then cuts it with an ellipsis. Before the fonts are loaded nothing can be
 * measured: step 1, not cached.
 */
export function ladderStep(name: string, plate: LadderName, fontsReady: boolean): 1 | 2 | 3 | 4 {
  if (!fontsReady) return 1
  const key = `${plate}:${name}`
  if (cache[key]) return cache[key] as 1 | 2 | 3 | 4
  if (!context) context = document.createElement('canvas').getContext('2d')
  const ladder = LADDERS[plate]
  let step = ladder.steps.length
  if (context) {
    for (let i = 0; i < ladder.steps.length; i++) {
      const s = ladder.steps[i]
      context.font = `800 ${s.size}px ${s.family}`
      // Canvas knows nothing of letter-spacing: add it per character.
      const width = context.measureText(name).width + s.spacing * s.size * name.length
      if (width <= ladder.max) {
        step = i + 1
        break
      }
    }
  }
  cache[key] = step
  return step as 1 | 2 | 3 | 4
}
