// The top of the remote, shared by its two routes: the plate, then the search field. The shell
// keeps this one element mounted while the address moves between `/kumanda` and `/ara`, so the field
// keeps its focus (and an iPhone its keyboard): focusing the field opens search, typing replaces the
// address, leaving it empty and unfocused returns to the live list.
import { useEffect, useRef, useState } from 'react'
import { nav, useRoute } from '../core'
import { RemotePlate } from './RemotePlate'
import { SearchField } from './SearchField'
import './ui.css'

function queryOf(route: ReturnType<typeof useRoute>): string {
  return route.name === 'search' ? (route.params as { q?: string }).q ?? '' : ''
}

export function RemoteTop() {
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
      nav.up('remote')
    }, 200)
  }
  const onClear = () => {
    write('')
    input.current?.focus()
  }
  return (
    <>
      <RemotePlate />
      <div className="ui-searchbar">
        <SearchField
          value={value}
          onChange={write}
          onFocus={onFocus}
          onBlur={onBlur}
          onClear={onClear}
          inputRef={input}
          autoFocus={route.name === 'search'}
        />
      </div>
    </>
  )
}
