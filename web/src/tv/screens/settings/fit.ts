// The plate's one line holds a label and its value. Both take the same type step, the first of the
// switcher ladder (DESIGN.md section 3) at which the pair fits; past the last step the label is cut.

interface Step {
  size: number
  family: string
  /** In em. */
  spacing: number
}

const STEPS: Step[] = [
  { size: 50, family: '"Archivo SemiExpanded"', spacing: -0.012 },
  { size: 44, family: '"Archivo"', spacing: 0 },
  { size: 40, family: '"Archivo Condensed"', spacing: 0 },
  { size: 36, family: '"Archivo ExtraCondensed"', spacing: 0 },
]

/** The text area of the plate: 660 wide, 24 in from each side. */
export const LINE_WIDTH = 612
/** Space kept between the label and the value. */
export const LINE_GAP = 32

let context: CanvasRenderingContext2D | null = null
const cache: Record<string, number> = {}

function width(text: string, s: Step): number {
  if (!context || !text) return 0
  context.font = `800 ${s.size}px ${s.family}`
  // Canvas knows nothing of letter-spacing: add it per character.
  return context.measureText(text).width + s.spacing * s.size * text.length
}

/**
 * The step (1 to 4) for `label` and `value` on one line; `extra` is the fixed width beside the
 * value (the arrows of a value that Sol and Sağ change). Before the fonts load: step 1, not cached.
 */
export function lineStep(label: string, value: string, extra: number, fontsReady: boolean): number {
  if (!fontsReady) return 1
  const key = `${extra}|${label}|${value}`
  if (cache[key]) return cache[key]
  if (!context) context = document.createElement('canvas').getContext('2d')
  let step = STEPS.length
  if (context) {
    for (let i = 0; i < STEPS.length; i++) {
      const s = STEPS[i]
      const need = width(label, s) + (value ? LINE_GAP + width(value, s) + extra : 0)
      if (need <= LINE_WIDTH) {
        step = i + 1
        break
      }
    }
  }
  cache[key] = step
  return step
}
