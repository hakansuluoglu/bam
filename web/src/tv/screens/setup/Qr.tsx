// A QR code as one SVG path: a div per module would spend the screen's element budget on one picture.
// Dark modules are murekkep on the fildisi plate, with the four-module quiet zone the standard asks
// for, so any phone camera reads it.
import qrcode from 'qrcode-generator'

const QUIET = 4

export interface QrShape {
  /** Modules per side, quiet zone included. */
  modules: number
  /** The dark modules as one path in module units. */
  path: string
}

const cache: Record<string, QrShape> = {}

export function qrShape(text: string): QrShape {
  if (cache[text]) return cache[text]
  const qr = qrcode(0, 'M')
  qr.addData(text)
  qr.make()
  const n = qr.getModuleCount()
  let path = ''
  for (let r = 0; r < n; r++) {
    let c = 0
    while (c < n) {
      if (!qr.isDark(r, c)) {
        c++
        continue
      }
      const start = c
      while (c < n && qr.isDark(r, c)) c++
      path += `M${start + QUIET} ${r + QUIET}h${c - start}v1h${start - c}z`
    }
  }
  const shape = { modules: n + QUIET * 2, path }
  cache[text] = shape
  return shape
}

/** Whole pixels per module, so every module edge falls on a pixel at full size. */
export function qrSize(text: string, target: number): number {
  const m = qrShape(text).modules
  return Math.max(1, Math.floor(target / m)) * m
}

export function Qr({ text, size }: { text: string; size: number }) {
  const shape = qrShape(text)
  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${shape.modules} ${shape.modules}`}
      shapeRendering="crispEdges"
      aria-hidden="true"
      style={{ display: 'block' }}
    >
      <path d={shape.path} fill="#0A1D21" />
    </svg>
  )
}
