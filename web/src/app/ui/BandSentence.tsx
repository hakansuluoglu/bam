// The band with one sentence on it and at most one action (DESIGN.md 6.14): the Kumanda layer while
// nothing is on air, the server is out of reach or a command waits for the television; the shell's
// start while the server does not answer.
import { Button } from './Button'
import './ui.css'

export function BandSentence({ text, action }: { text: string; action?: { label: string; onClick: () => void } }) {
  return (
    <div className="ui-remote ui-remote--text">
      <div className="ui-band ui-band--text">
        <p className="ui-band-text">{text}</p>
        {action ? (
          <Button kind="line" className="ui-band-action" onClick={action.onClick}>
            {action.label}
          </Button>
        ) : null}
      </div>
    </div>
  )
}
