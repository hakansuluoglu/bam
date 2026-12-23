// Where the remote's focus is between the screen and the header's nav row, and what the nav row
// does with keys. Used by the App (Geri at a screen's root) and by the header (pointer mode).
import type { BrowseScreen, KeyHandler, TvKeyEvent } from './contracts'
import { captureKeys } from './keys'
import { platformBack } from './platform'
import { BROWSE_SCREENS, isBrowse } from './router'
import { router, shellStore } from './runtime'

/** The nav row has focus because the pointer moved onto it, not because of Geri. */
let navByPointer = false

/**
 * Focus goes up to the nav row: the header draws the plate on `item` (default: the screen showing).
 * `byPointer`: the pointer put it there (DESIGN.md 5.3), so it is let go when pointer mode ends.
 */
export function focusNav(item?: BrowseScreen, byPointer = false): void {
  const showing = router.current().name
  navByPointer = byPointer
  shellStore.patch({ focus: 'nav', navItem: item ?? (isBrowse(showing) ? showing : BROWSE_SCREENS[0]) })
  captureKeys(navKeys)
}

/** Focus goes back down into the screen. */
export function focusScreen(): void {
  navByPointer = false
  shellStore.patch({ focus: 'screen' })
  captureKeys(null)
}

/**
 * Pointer mode ended (an arrow, or the pointer hid): a nav plate the pointer put there goes, like a
 * row plate, and focus is back in the screen. true when there was one.
 */
export function releasePointerNav(): boolean {
  if (!navByPointer || shellStore.get().focus !== 'nav') return false
  focusScreen()
  return true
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
