// Where the page's one <video> is drawn (SPEC 3.2, DESIGN.md 11.10). The element is never copied,
// re-created or moved in the document: one class on <body> places it, and this is the only code that
// sets that class. Exactly one of the three, or none:
//   * `player-on`: the player held upright, the picture under its top bar;
//   * `player-on--full`: the player filling the window (a phone on its side, a computer);
//   * `video-dock`: this device plays and the player is not open: the picture sits in the on-air strip.
// None while nothing plays here, while the stream was taken or failed (the strip then shows an empty
// box), and on the pages that have neither the player nor the strip (setup, the Kumanda layer).
import { useLayoutEffect } from 'react'
import { usePlayer, type AppScreen } from '../../core'
import { usePlayerLayout } from './system'

const PLACES = ['player-on', 'player-on--full', 'video-dock']
const ACTIVE = ['starting', 'playing', 'buffering']
const NO_PICTURE: AppScreen[] = ['setup', 'remote']

export function VideoPlace({ route }: { route: AppScreen }) {
  const snap = usePlayer()
  const layout = usePlayerLayout()
  const plays = !!snap.item && ACTIVE.indexOf(snap.state) >= 0
  let place: string | null = null
  if (plays && route === 'player') place = layout === 'full' ? 'player-on--full' : 'player-on'
  else if (plays && NO_PICTURE.indexOf(route) < 0) place = 'video-dock'
  // Before paint, in one step: the picture never shows in two places or disappears between them.
  useLayoutEffect(() => {
    const list = document.body.classList
    for (const name of PLACES) if (name !== place) list.remove(name)
    if (place) list.add(place)
  }, [place])
  return null
}
