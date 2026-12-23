import { useEffect, useState } from 'react'
import { createStore } from '../../shared/store'
import { useStore } from '../../shared/react'
import type { ToastHostProps, ToastOptions } from '../app'
import { Lamp } from './Lamp'
import './parts.css'

interface ToastState {
  /** Changes with every toast, so the same sentence twice still restarts the 4 s. */
  id: number
  text: string
  lamp: boolean
  /** When it was asked for: a host drawn later shows only what is left of the 4 s. */
  at: number
}

const SHOWN_MS = 4000
const store = createStore<ToastState | null>(null)
let counter = 0

/** Shows one line for 4 s. A new toast replaces the one showing. Not for errors that need a decision. */
export function toast(text: string, options: ToastOptions = {}): void {
  counter += 1
  store.set({ id: counter, text, lamp: !!options.lamp, at: Date.now() })
}

/** Where toasts appear (DESIGN.md 6.13). The shell renders exactly one, above everything else. */
export function ToastHost({ place }: ToastHostProps) {
  const current = useStore(store)
  const [on, setOn] = useState(false)
  useEffect(() => {
    if (!current) return
    const left = SHOWN_MS - (Date.now() - current.at)
    if (left <= 0) {
      setOn(false)
      return
    }
    setOn(true)
    const timer = setTimeout(() => setOn(false), left)
    return () => clearTimeout(timer)
  }, [current])
  if (!current) return null
  return (
    <div className={`toast toast--${place}${on ? ' toast--on' : ''}`} data-toast={on ? '1' : '0'}>
      {current.lamp ? <Lamp size={16} /> : null}
      {current.text}
    </div>
  )
}
