// Where the remote's focus is between the screen and the header's nav row, and what the nav row
// does with keys. Used by the App (Geri at a screen's root) and by the header (pointer mode).
import type { BrowseScreen, KeyHandler, TvKeyEvent } from './contracts'
import { captureKeys } from './keys'
import { platformBack } from './platform'
import { BROWSE_SCREENS, isBrowse } from './router'
import { router, shellStore } from './runtime'

/** Focus goes up to the nav row: the header draws the plate on `item` (default: the screen showing). */
export function focusNav(item?: BrowseScreen): void {
  const showing = router.current().name
  shellStore.patch({ focus: 'nav', navItem: item ?? (isBrowse(showing) ? showing : BROWSE_SCREENS[0]) })
  captureKeys(navKeys)
}

/** Focus goes back down into the screen. */
export function focusScreen(): void {
  shellStore.patch({ focus: 'screen' })
  captureKeys(null)
}

/** Opens a browse screen from the nav row and hands focus to it. */
export function openFromNav(target: BrowseScreen): void {
  if (router.current().name !== target) router.go(target)
  focusScreen()
}

/**
 * Focus is in the header's nav row: Sol and Sağ move; Tamam and Aşağı go down into the item the plate
 * is on (the screen showing, or the one Sol / Sağ moved to, which opens); Geri leaves the app.
 */
export const navKeys: KeyHandler = (event: TvKeyEvent) => {
  const at = BROWSE_SCREENS.indexOf(shellStore.get().navItem)
  switch (event.key) {
    case 'left':
      if (at > 0) shellStore.patch({ navItem: BROWSE_SCREENS[at - 1] })
      return true
    case 'right':
      if (at < BROWSE_SCREENS.length - 1) shellStore.patch({ navItem: BROWSE_SCREENS[at + 1] })
      return true
    case 'ok':
    case 'down':
      openFromNav(shellStore.get().navItem)
      return true
    case 'back':
      platformBack()
      return true
    default:
      return true
  }
}
