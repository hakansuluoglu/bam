// Pointer mode inside the kit (DESIGN.md 5.3). The shell decides when pointer mode starts and ends;
// this file keeps the one thing the kit's parts must agree on: whether a drum is drawing a row plate
// under the pointer right now. While one is, every band plate hides, so there is still one plate.
// It also turns wheel events into notches, for the drums and for the player screen.
import { env } from '../../shared/env'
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

/** px of wheel delta counted as one notch where events are small (a Mac trackpad sends many of a few px). */
const NOTCH_PX = 100
/** A pause this long between wheel events starts a new gesture. */
const GESTURE_MS = 400
let wheelSum = 0
let wheelAt = 0

/**
 * Wheel notches in one wheel event: positive down, negative up, 0 for nothing (DESIGN.md 5.3 turns a
 * drum 3 rows per notch). A sideways swipe is no notch. On webOS every event is one notch, until the
 * Magic Remote's delta per notch has been logged on the set; elsewhere small pixel deltas add up to
 * one notch per 100 px, so one trackpad flick is not dozens of notches.
 */
export function wheelNotches(event: { deltaX: number; deltaY: number; deltaMode: number }): number {
  const dy = event.deltaY
  if (!dy || Math.abs(event.deltaX) >= Math.abs(dy)) return 0
  if (env.webos || event.deltaMode !== 0) return dy > 0 ? 1 : -1
  const now = Date.now()
  if (now - wheelAt > GESTURE_MS || (wheelSum > 0) !== (dy > 0)) wheelSum = 0
  wheelAt = now
  wheelSum += dy
  const notches = wheelSum > 0 ? Math.floor(wheelSum / NOTCH_PX) : -Math.floor(-wheelSum / NOTCH_PX)
  wheelSum -= notches * NOTCH_PX
  return notches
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
