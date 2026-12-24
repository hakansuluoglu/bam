// The phone toast (DESIGN.md 6.13): at the bottom, 10 above the tab bar, on bant with a satir edge,
// up to two lines, 4 s, the newest wins. Taps go through it to whatever is under it.
import { toastStore, useStore } from '../core'
import { Lamp } from './Button'
import './ui.css'

/**
 * Where the shell draws it: `tabs` 10 above the tab bar; `remote` 10 above the remote's transport
 * keys; `player` just above the player's keys (home + 150 from the bottom); `bare` on a page with no
 * bar (setup), 12 above the home area.
 */
export type ToastPlace = 'tabs' | 'remote' | 'player' | 'bare'

export function ToastHost({ place }: { place: ToastPlace }) {
  const state = useStore(toastStore)
  if (!state.id) return null
  return (
    <div className={`ui-toast-wrap ui-toast-wrap--${place}`} aria-live="polite" role="status">
      <div key={state.id} className={state.shown ? 'ui-toast' : 'ui-toast ui-toast--out'}>
        {state.lamp ? <Lamp /> : null}
        <span className="ui-toast-text">{state.text}</span>
      </div>
    </div>
  )
}
