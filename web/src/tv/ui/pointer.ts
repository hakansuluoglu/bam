// Pointer mode inside the kit (DESIGN.md 5.3). The shell decides when pointer mode starts and ends;
// this file keeps the one thing the kit's parts must agree on: whether a drum is drawing a row plate
// under the pointer right now. While one is, every band plate hides, so there is still one plate.
import { useStore } from '../../shared/react'
import { createStore } from '../../shared/store'

interface RowPlateState {
  /** The drum that draws the row plate, or null. */
  owner: number | null
}

export const rowPlateStore = createStore<RowPlateState>({ owner: null })

export function claimRowPlate(owner: number): void {
  if (rowPlateStore.get().owner !== owner) rowPlateStore.set({ owner })
}

export function releaseRowPlate(owner: number): void {
  if (rowPlateStore.get().owner === owner) rowPlateStore.set({ owner: null })
}

/** true while a row plate sits under the pointer: band plates and band-only things (the live screen's star plate) step aside. */
export function useRowPlate(): boolean {
  return useStore(rowPlateStore).owner !== null
}

let lastX = -1
let lastY = -1

/**
 * true when a mousemove really moved the pointer. Chrome also sends mousemove when content slides
 * under a still pointer (a drum turning, a list reloading); focus must not follow those.
 */
export function pointerMoved(event: { screenX: number; screenY: number }): boolean {
  if (event.screenX === lastX && event.screenY === lastY) return false
  lastX = event.screenX
  lastY = event.screenY
  return true
}
