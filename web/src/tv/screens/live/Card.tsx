import { useFontsReady } from '../../app'
import { ChannelMark, ladderStep } from '../../ui'

export interface CardProps {
  name: string
  logo?: string
  /** The version label ("4K"); "Standart" is not shown. */
  version?: string
  /** The current programme, when the guide has one. */
  programme?: string
}

/**
 * The picture window's card build (DESIGN.md 6.6), the default until the window build has passed
 * on the television: what is on air, drawn on bant in the rectangle where the picture would be.
 * The video keeps playing full size underneath the opaque page, sound included.
 */
export function PictureCard({ name, logo, version, programme }: CardProps) {
  const step = ladderStep(name, 'card', useFontsReady())
  return (
    <div className="live-card" data-card="">
      <div className="live-card-mark"><ChannelMark name={name} logo={logo} size={96} tone="murekkep" /></div>
      <div className={`live-card-name live-card-name--${step}`}>{name}</div>
      {version && version !== 'Standart' ? <div className="live-card-ver">{version}</div> : null}
      {programme ? <div className="live-card-now">{programme}</div> : null}
    </div>
  )
}
