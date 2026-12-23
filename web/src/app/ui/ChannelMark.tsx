// The channel's block on the phone plate (DESIGN.md 6.3): its logo when there is one and it loads,
// otherwise two lines made from the name. 72 x 72, murekkep, never changes size.
import { useState } from 'react'
import { markParts } from '../../shared/format'
import { serverUrl } from '../../shared/http'
import './ui.css'

export function ChannelMark({ name, logo }: { name: string; logo?: string }) {
  const [loaded, setLoaded] = useState('')
  const [failed, setFailed] = useState('')
  const parts = markParts(name)
  const showLogo = !!logo && failed !== logo
  const ready = showLogo && loaded === logo
  return (
    <span className="ui-mark" aria-hidden="true">
      {showLogo ? (
        <img
          className={ready ? 'ui-mark-logo' : 'ui-mark-logo ui-mark-logo--loading'}
          src={serverUrl(logo)}
          alt=""
          onLoad={() => setLoaded(logo)}
          onError={() => setFailed(logo)}
        />
      ) : null}
      {ready ? null : (
        <>
          {parts.stem ? <span className="ui-mark-stem">{parts.stem}</span> : null}
          <span className={`ui-mark-fig ui-mark-fig--${parts.step}${parts.stem ? '' : ' ui-mark-fig--alone'}`}>{parts.figure}</span>
        </>
      )}
    </span>
  )
}
