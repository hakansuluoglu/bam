// The few drawn glyphs of the phone and desktop app. They take the colour of their text
// (currentColor), so a glyph is always the colour of the words beside it.

type GlyphProps = { size?: number; className?: string }

export function SearchGlyph({ size = 22, className }: GlyphProps) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 22 22" aria-hidden="true">
      <circle cx="9.5" cy="9.5" r="6.5" fill="none" stroke="currentColor" strokeWidth="2.5" />
      <path d="M14.5 14.5L20 20" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
    </svg>
  )
}

export function ClearGlyph({ size = 20, className }: GlyphProps) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 20 20" aria-hidden="true">
      <path d="M4 4l12 12M16 4L4 16" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
    </svg>
  )
}

export function PrevGlyph({ size = 26 }: GlyphProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 26 26" aria-hidden="true">
      <path d="M21 4v18L8 13z" fill="currentColor" />
      <path d="M5.5 4v18" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  )
}

export function NextGlyph({ size = 26 }: GlyphProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 26 26" aria-hidden="true">
      <path d="M5 4v18l13-9z" fill="currentColor" />
      <path d="M20.5 4v18" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  )
}

export function StopGlyph({ size = 26 }: GlyphProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 26 26" aria-hidden="true">
      <rect x="5" y="5" width="16" height="16" rx="1" fill="currentColor" />
    </svg>
  )
}

export function PauseGlyph({ size = 26 }: GlyphProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 26 26" aria-hidden="true">
      <rect x="6" y="4" width="5" height="18" rx="1" fill="currentColor" />
      <rect x="15" y="4" width="5" height="18" rx="1" fill="currentColor" />
    </svg>
  )
}

export function PlayGlyph({ size = 26 }: GlyphProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 26 26" aria-hidden="true">
      <path d="M7 4v18l15-9z" fill="currentColor" />
    </svg>
  )
}

/** Reload: an open circle with its arrow head. */
export function ReloadGlyph({ size = 26 }: GlyphProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 26 26" aria-hidden="true">
      <path d="M20.5 13a7.5 7.5 0 1 1-2.2-5.3" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" />
      <path d="M21.5 3.5v6.5H15z" fill="currentColor" />
    </svg>
  )
}

export function ChevronDownGlyph({ size = 18, className }: GlyphProps) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 18 18" aria-hidden="true">
      <path d="M4 7l5 5 5-5" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

export function ChevronRightGlyph({ size = 18, className }: GlyphProps) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 18 18" aria-hidden="true">
      <path d="M7 4l5 5-5 5" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

export function ChevronLeftGlyph({ size = 22, className }: GlyphProps) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 22 22" aria-hidden="true">
      <path d="M14 4l-7 7 7 7" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

/** Favourite: filled when on, drawn as an outline when off (never colour alone). */
export function StarGlyph({ size = 20, on, className }: GlyphProps & { on: boolean }) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 20 20" aria-hidden="true">
      <path
        d="M10 2.2l2.4 5 5.4.6-4 3.7 1.1 5.4L10 14.2l-4.9 2.7 1.1-5.4-4-3.7 5.4-.6z"
        fill={on ? 'currentColor' : 'none'}
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
    </svg>
  )
}
