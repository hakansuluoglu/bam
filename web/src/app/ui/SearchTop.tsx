// The search field at the top of Kanallar (SPEC 5), shared by `/kanallar` and `/ara`. The shell
// keeps this one element mounted while the address moves between the two, so the field keeps its
// focus (and an iPhone its keyboard): focusing the field opens search, typing replaces the address,
// leaving it empty and unfocused returns to Kanallar.
import { useEffect, useRef, useState } from 'react'
import { nav, useRoute } from '../core'
import { SearchField } from './SearchField'
import './ui.css'

function queryOf(route: ReturnType<typeof useRoute>): string {
  return route.name === 'search' ? (route.params as { q?: string }).q ?? '' : ''
}

export function SearchTop() {
  const route = useRoute()
  const [value, setValue] = useState(() => queryOf(route))
  const input = useRef<HTMLInputElement | null>(null)
  // The address is the truth: the back gesture, a tab or a shared link set the field.
  const fromAddress = queryOf(route)
  useEffect(() => {
    setValue((current) => (current === fromAddress ? current : fromAddress))
  }, [fromAddress, route.name])

  const write = (text: string) => {
    setValue(text)
    nav.replace('search', text ? { q: text } : {})
  }
  const onFocus = () => {
    if (nav.current().name !== 'search') nav.go('search', {})
  }
  const onBlur = () => {
    // A tap on a result or a tab is under way: let it land before deciding.
    setTimeout(() => {
      const current = nav.current()
      if (current.name !== 'search' || (current.params as { q?: string }).q) return
      if (input.current && document.activeElement === input.current) return
      nav.up('live')
    }, 200)
  }
  const onClear = () => {
    write('')
    input.current?.focus()
  }
  return (
    <div className="ui-searchbar">
      <SearchField
        value={value}
        onChange={write}
        onFocus={onFocus}
        onBlur={onBlur}
        onClear={onClear}
        inputRef={input}
        // An empty search is the field being typed into; back from the player on a found result
        // ("Küçült") the person watches, and the field waits for a tap (SPEC 5, mock-up 21).
        autoFocus={route.name === 'search' && !fromAddress}
      />
    </div>
  )
}
