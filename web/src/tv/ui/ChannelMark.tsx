import { useEffect, useState } from 'react'
import { markParts } from '../../shared/format'
import { serverUrl } from '../../shared/http'
import type { ChannelMarkProps } from '../app'
import './parts.css'

/** Logos already tried in this session: drawn at once when they loaded before, never asked again when they failed. */
const tried: Record<string, 'ok' | 'bad'> = {}

/** A logo not seen before is asked for only once the mark has rested on it this long: a held key asks for none. */
const ASK_AFTER_MS = 150

/** The channel's block: its logo when there is one and it loads, otherwise two lines made from the name. */
export function ChannelMark({ name, logo, size, tone }: ChannelMarkProps) {
  // The address that may be drawn now, and the one that finished loading.
  const [asked, setAsked] = useState(logo && tried[logo] === 'ok' ? logo : '')
  const [loaded, setLoaded] = useState(logo && tried[logo] === 'ok' ? logo : '')
  useEffect(() => {
    if (!logo || tried[logo] === 'bad') {
      setAsked('')
      return
    }
    if (tried[logo] === 'ok') {
      setAsked(logo)
      setLoaded(logo)
      return
    }
    setAsked('')
    const timer = setTimeout(() => setAsked(logo), ASK_AFTER_MS)
    return () => clearTimeout(timer)
  }, [logo])
  const parts = markParts(name)
  const showLogo = !!logo && asked === logo && tried[logo] !== 'bad'
  const logoReady = showLogo && loaded === logo
  return (
    <div className={`mark mark--${size} mark--${tone}`}>
      {showLogo && logo ? (
        <img
          className={logoReady ? 'mark-logo' : 'mark-logo mark-logo--loading'}
          src={serverUrl(logo)}
          alt=""
          onLoad={() => {
            tried[logo] = 'ok'
            setLoaded(logo)
          }}
          onError={() => {
            tried[logo] = 'bad'
            setAsked('')
          }}
        />
      ) : null}
      {logoReady ? null : (
        <>
          {parts.stem ? <span className="mark-stem">{parts.stem}</span> : null}
          <span className={`mark-fig mark-fig--${parts.step}${parts.stem ? '' : ' mark-fig--alone'}`}>{parts.figure}</span>
        </>
      )}
    </div>
  )
}
