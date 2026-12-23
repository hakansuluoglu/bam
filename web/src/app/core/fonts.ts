// Whether Archivo has loaded. Names that pick a type step by measuring (the plate's name ladder)
// measure again once it has, because the fallback face is narrower.
import { useStore } from '../../shared/react'
import { createStore } from '../../shared/store'

const fonts = createStore<boolean>(false)

if (typeof document !== 'undefined' && document.fonts && document.fonts.ready) {
  document.fonts.ready.then(
    () => fonts.set(true),
    () => fonts.set(true),
  )
} else {
  fonts.set(true)
}

export function useFontsReady(): boolean {
  return useStore(fonts)
}
