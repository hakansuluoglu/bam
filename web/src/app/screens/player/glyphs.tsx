// Glyphs only the player draws. Like the kit's, they take the colour of their text (currentColor).

type GlyphProps = { size?: number }

/** Ten seconds back: an open arc turning left with "10" inside. */
export function BackTenGlyph({ size = 26 }: GlyphProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 26 26" aria-hidden="true">
      <path d="M5.2 9.5A8.6 8.6 0 1 1 4.4 15" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
      <path d="M3.6 4.4v6.2h6.2z" fill="currentColor" />
      <text x="13.4" y="17.4" textAnchor="middle" fontSize="8.6" fontWeight="800" fill="currentColor" fontFamily="inherit">10</text>
    </svg>
  )
}

/** Ten seconds forward. */
export function ForwardTenGlyph({ size = 26 }: GlyphProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 26 26" aria-hidden="true">
      <path d="M20.8 9.5A8.6 8.6 0 1 0 21.6 15" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
      <path d="M22.4 4.4v6.2h-6.2z" fill="currentColor" />
      <text x="12.6" y="17.4" textAnchor="middle" fontSize="8.6" fontWeight="800" fill="currentColor" fontFamily="inherit">10</text>
    </svg>
  )
}

/** Whole screen: four corners pointing out. */
export function FullscreenGlyph({ size = 26 }: GlyphProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 26 26" aria-hidden="true">
      <path d="M4 10V4h6M16 4h6v6M22 16v6h-6M10 22H4v-6" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

/** Leave the whole screen: four corners pointing in. */
export function ExitFullscreenGlyph({ size = 26 }: GlyphProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 26 26" aria-hidden="true">
      <path d="M10 4v6H4M22 10h-6V4M16 22v-6h6M4 16h6v6" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

/** Picture in picture: a frame with a small filled frame in its corner. */
export function PipGlyph({ size = 26 }: GlyphProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 26 26" aria-hidden="true">
      <rect x="3" y="5" width="20" height="16" rx="1.5" fill="none" stroke="currentColor" strokeWidth="2.4" />
      <rect x="12.5" y="12" width="7.5" height="6" rx="1" fill="currentColor" />
    </svg>
  )
}

/** AirPlay: a screen with a triangle rising into it. */
export function AirPlayGlyph({ size = 26 }: GlyphProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 26 26" aria-hidden="true">
      <path d="M8 18H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-3" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
      <path d="M13 15l6 7H7z" fill="currentColor" />
    </svg>
  )
}

/** The television, for "TV'ye gönder" where only a glyph fits. */
export function TvGlyph({ size = 26 }: GlyphProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 26 26" aria-hidden="true">
      <rect x="3" y="5" width="20" height="13" rx="1.5" fill="none" stroke="currentColor" strokeWidth="2.4" />
      <path d="M9 22h8" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
    </svg>
  )
}
