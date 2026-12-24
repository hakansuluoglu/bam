// "Televizyon kapalı görünüyor" (SPEC 4.9): a start for the television while it is off and this
// screen plays. This screen plays on either way; the question is only whether the command should
// wait for the television ("Televizyonu bekle") or be dropped ("Vazgeç"). The shell draws it on
// every route, the player's included.
import { answerTvOff, session, tvOffStore, useStore, words } from '../core'
import { Button } from './Button'
import { Sheet } from './Sheet'
import './ui.css'

export function TvOffSheet() {
  const state = useStore(tvOffStore)
  return (
    <Sheet open={state.open} onClose={() => answerTvOff(true)} title={words.tvOffTitle} close={null}>
      <p className="ui-sheet-say">
        {words.tvOffBefore}
        <b>{state.what}</b>
        {words.tvOffAfter(session.kind)}
      </p>
      <div className="ui-sheet-acts">
        <Button kind="line" onClick={() => answerTvOff(true)}>
          {words.tvWait}
        </Button>
        <Button kind="line" onClick={() => answerTvOff(false)}>
          {words.cancel}
        </Button>
      </div>
    </Sheet>
  )
}
