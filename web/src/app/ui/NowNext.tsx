// Now and next on a channel from the guide (DESIGN.md 10.3), under the player's buttons and the
// Kumanda plate: the time in sis, the title in fildisi, the next one in satir. Nothing at all when
// the guide has no data.
import { clockAt } from '../../shared/format'
import { useNowNext } from '../core'
import './ui.css'

export function NowNext({ variantId }: { variantId: number | undefined }) {
  const { now, next } = useNowNext(variantId)
  if (!now) return null
  return (
    <p className="ui-guide">
      <span className="ui-guide-now">
        <span className="ui-guide-time">{clockAt(now.start)}</span>
        {now.title}
      </span>
      {next ? (
        <span className="ui-guide-next">
          <span className="ui-guide-time">{clockAt(next.start)}</span>
          {next.title}
        </span>
      ) : null}
    </p>
  )
}
