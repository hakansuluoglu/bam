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

/** The search field's clear glyph (DESIGN.md 6.12): a disc in the text colour with a bant ×, on the bant field. */
export function ClearGlyph({ size = 22, className }: GlyphProps) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 22 22" aria-hidden="true">
      <circle cx="11" cy="11" r="9" fill="currentColor" />
      <path d="M7.5 7.5l7 7M14.5 7.5l-7 7" style={{ stroke: 'var(--bant)' }} strokeWidth="2.2" strokeLinecap="round" />
    </svg>
  )
}

/** × on the on-air strip: Durdur (22, a heavier stroke than the field's clear glyph). */
export function CloseGlyph({ size = 22, className }: GlyphProps) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 22 22" aria-hidden="true">
      <path d="M4.5 4.5l13 13M17.5 4.5l-13 13" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" />
    </svg>
  )
}

/** "Küçült": the player and the Kumanda layer fold back into the strip (22). */
export function MinimizeGlyph({ size = 22, className }: GlyphProps) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 22 22" aria-hidden="true">
      <path d="M4 8l7 7 7-7" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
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

// The tab glyphs (28): an outline when the tab is closed, filled when it is open, so the open tab is
// told by its shape and not by colour alone (DESIGN.md 6.14).
const LINE = { stroke: 'currentColor', strokeWidth: 2.4, strokeLinecap: 'round', strokeLinejoin: 'round' } as const

type TabGlyphProps = { on: boolean }

/** Bugün: a calendar page with today's square. */
export function TodayGlyph({ on }: TabGlyphProps) {
  return (
    <svg width={28} height={28} viewBox="0 0 28 28" aria-hidden="true">
      {on ? (
        <path
          fill="currentColor"
          fillRule="evenodd"
          d="M6 6.5h16a2 2 0 0 1 2 2V22a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8.5a2 2 0 0 1 2-2zM8 14.5v5.5h5.5v-5.5z"
        />
      ) : (
        <>
          <rect x="4.2" y="6.7" width="19.6" height="17.1" rx="1.8" fill="none" {...LINE} />
          <path d="M4.5 11.6h19" {...LINE} />
          <rect x="8" y="14.5" width="5.5" height="5.5" rx=".8" fill="currentColor" />
        </>
      )}
      <path d="M9.5 3.5v4.5M18.5 3.5v4.5" {...LINE} />
    </svg>
  )
}

/** Kanallar: a television set. */
export function ChannelsGlyph({ on }: TabGlyphProps) {
  return (
    <svg width={28} height={28} viewBox="0 0 28 28" aria-hidden="true">
      {on ? (
        <rect x="2.5" y="8.5" width="23" height="16" rx="2" fill="currentColor" />
      ) : (
        <rect x="3.7" y="9.7" width="20.6" height="13.6" rx="1.6" fill="none" {...LINE} />
      )}
      <path d="M9 3.5l5 5 5-5" fill="none" {...LINE} />
    </svg>
  )
}

/** Filmler: a strip of film. */
export function FilmsGlyph({ on }: TabGlyphProps) {
  return (
    <svg width={28} height={28} viewBox="0 0 28 28" aria-hidden="true">
      {on ? (
        <path
          fill="currentColor"
          fillRule="evenodd"
          d="M5.5 3h17A1.5 1.5 0 0 1 24 4.5v19a1.5 1.5 0 0 1-1.5 1.5h-17A1.5 1.5 0 0 1 4 23.5v-19A1.5 1.5 0 0 1 5.5 3zM6.4 6v3h2.4V6zm0 6.5v3h2.4v-3zm0 6.5v3h2.4v-3zM19.2 6v3h2.4V6zm0 6.5v3h2.4v-3zm0 6.5v3h2.4v-3z"
        />
      ) : (
        <>
          <rect x="5.2" y="4.2" width="17.6" height="19.6" rx="1.4" fill="none" {...LINE} />
          <path d="M10.4 4.5v19M17.6 4.5v19M5.5 10h4.6M5.5 18h4.6M17.9 10h4.6M17.9 18h4.6" stroke="currentColor" strokeWidth="2" />
        </>
      )}
    </svg>
  )
}

/** Diziler: one screen in front of the next. */
export function SeriesGlyph({ on }: TabGlyphProps) {
  return (
    <svg width={28} height={28} viewBox="0 0 28 28" aria-hidden="true">
      {on ? (
        <rect x="2.5" y="10" width="19" height="15" rx="1.8" fill="currentColor" />
      ) : (
        <rect x="3.7" y="11.2" width="16.6" height="12.6" rx="1.4" fill="none" {...LINE} />
      )}
      <path d="M8 6.2h14.3a1.5 1.5 0 0 1 1.5 1.5v10.6" fill="none" {...LINE} />
    </svg>
  )
}

/** Ayarlar, at the end of the header: three sliders (24). */
export function SlidersGlyph() {
  return (
    <svg width={24} height={24} viewBox="0 0 24 24" aria-hidden="true">
      <path d="M3.5 6.5h17M3.5 12h17M3.5 17.5h17" {...LINE} />
      <circle cx="8.5" cy="6.5" r="3" fill="currentColor" />
      <circle cx="15.5" cy="12" r="3" fill="currentColor" />
      <circle cx="10" cy="17.5" r="3" fill="currentColor" />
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
