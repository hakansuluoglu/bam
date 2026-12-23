// The address a phone at home opens to enter the playlist link, and how it is written large on the
// band so it can be typed from the sofa.
import type { Status } from '../../../shared/types'

/** The phone page's setup path (PATHS.setup of the phone shell). Written here: screens do not import that shell. */
const SETUP_PATH = '/kurulum'

/** The server's best home address (GET /api/status "addresses"), else the address this page was loaded from. */
export function homeAddress(status: Status | null): string {
  const listed = status && status.addresses ? status.addresses[0] : ''
  const own = `${location.protocol}//${location.host}`
  return (listed || own).replace(/\/+$/, '')
}

/** What the QR code opens: the setup page itself, so a phone lands on the field. */
export function setupLink(address: string): string {
  return address + SETUP_PATH
}

/**
 * What is written on the band. "http://" is left out: every phone browser adds it. Before a list is
 * there the bare address is enough, since every page then opens the setup; afterwards the path is needed.
 */
export function typedAddress(address: string, withPath: boolean): string {
  const bare = address.replace(/^http:\/\//, '')
  return withPath ? bare + SETUP_PATH : bare
}

interface Step {
  size: number
  family: string
  spacing: number
}

/** The plate-name ladder of DESIGN.md section 3, used for the one long line on this screen. */
const STEPS: Step[] = [
  { size: 62, family: '"Archivo SemiExpanded"', spacing: -0.012 },
  { size: 54, family: '"Archivo"', spacing: 0 },
  { size: 48, family: '"Archivo Condensed"', spacing: 0 },
  { size: 44, family: '"Archivo ExtraCondensed"', spacing: 0 },
]

let context: CanvasRenderingContext2D | null = null
const cache: Record<string, number> = {}

/** The first step (1 to 4) at which `text` fits in `max` px; the last step is cut with an ellipsis. */
export function addressStep(text: string, max: number, fontsReady: boolean): number {
  if (!fontsReady) return 1
  const key = `${max}:${text}`
  if (cache[key]) return cache[key]
  if (!context) context = document.createElement('canvas').getContext('2d')
  let step = STEPS.length
  if (context) {
    for (let i = 0; i < STEPS.length; i++) {
      const s = STEPS[i]
      context.font = `800 ${s.size}px ${s.family}`
      if (context.measureText(text).width + s.spacing * s.size * text.length <= max) {
        step = i + 1
        break
      }
    }
  }
  cache[key] = step
  return step
}
