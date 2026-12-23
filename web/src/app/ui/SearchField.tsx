// The phone search field (DESIGN.md 6.12): bant, 52 high, glyph, the text, a clear glyph with a
// 44 x 44 target.
import type { KeyboardEvent, RefObject } from 'react'
import { words } from '../core'
import { ClearGlyph, SearchGlyph } from './glyphs'
import './ui.css'

export interface SearchFieldProps {
  value: string
  onChange: (value: string) => void
  onFocus?: () => void
  onBlur?: () => void
  /** Clears the text; focus stays in the field. */
  onClear: () => void
  inputRef?: RefObject<HTMLInputElement | null>
  autoFocus?: boolean
}

export function SearchField({ value, onChange, onFocus, onBlur, onClear, inputRef, autoFocus }: SearchFieldProps) {
  const onKey = (event: KeyboardEvent<HTMLInputElement>) => {
    // Return closes the keyboard so the results show; the search itself is already instant.
    if (event.key === 'Enter') event.currentTarget.blur()
    else if (event.key === 'Escape') {
      if (value) onClear()
      else event.currentTarget.blur()
    }
  }
  return (
    <div className="ui-search" role="search">
      <SearchGlyph className="ui-search-glyph" />
      <input
        ref={inputRef}
        className="ui-search-input"
        type="search"
        inputMode="search"
        enterKeyHint="search"
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="off"
        spellCheck={false}
        placeholder={words.searchPlaceholder}
        aria-label={words.searchPlaceholder}
        value={value}
        autoFocus={autoFocus}
        onChange={(event) => onChange(event.target.value)}
        onFocus={onFocus}
        onBlur={onBlur}
        onKeyDown={onKey}
      />
      {value ? (
        <button
          type="button"
          className="ui-search-clear"
          aria-label={words.clearSearch}
          // Keeps the keyboard up: the tap must not take focus away from the field.
          onMouseDown={(event) => event.preventDefault()}
          onClick={onClear}
        >
          <ClearGlyph />
        </button>
      ) : null}
    </div>
  )
}
