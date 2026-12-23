// The phone toast (DESIGN.md 6.13): one line on bant under the status area, 4 s, the newest wins.
import { toastStore, useStore } from '../core'
import { Lamp } from './Button'
import './ui.css'

export function ToastHost() {
  const state = useStore(toastStore)
  if (!state.id) return null
  return (
    <div className="ui-toast-wrap" aria-live="polite" role="status">
      <div key={state.id} className={state.shown ? 'ui-toast' : 'ui-toast ui-toast--out'}>
        {state.lamp ? <Lamp /> : null}
        <span className="ui-toast-text">{state.text}</span>
      </div>
    </div>
  )
}
