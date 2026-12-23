// The few things only the television itself can do, and the stage's size.
import { env } from '../../shared/env'

interface PalmLike {
  platformBack?: () => void
}

/**
 * Leaves the app the way the television expects: webOS 6 and later ask "exit the app?", 5 and
 * earlier go to the Home launcher. Geri reaches the page itself (the shell's appinfo sets
 * disableBackHistoryAPI), so this is the only way out. A television page without PalmSystem or
 * webOSSystem (reported once for a hosted page) closes its window instead, which webOS treats as
 * leaving the app. Nothing happens in a desktop browser.
 */
export function platformBack(): void {
  const w = window as unknown as { webOSSystem?: PalmLike; PalmSystem?: PalmLike }
  const system = w.webOSSystem || w.PalmSystem
  try {
    if (system && system.platformBack) {
      system.platformBack()
      return
    }
    if (env.webos) window.close()
  } catch {
    // Nothing more to try: the remote's long Geri still goes Home.
  }
}

export const STAGE_WIDTH = 1920
export const STAGE_HEIGHT = 1080

/** A rectangle on the 1920 x 1080 stage. */
export interface StageRect {
  left: number
  top: number
  width: number
  height: number
}

let stageScale = 1
let stageLeft = 0
let stageTop = 0
let videoElement: HTMLVideoElement | null = null
/** The picture window (DESIGN.md 6.6, window build), or null for the whole stage. */
let pictureWindow: StageRect | null = null

function placeVideo(): void {
  if (!videoElement) return
  const r = pictureWindow || { left: 0, top: 0, width: STAGE_WIDTH, height: STAGE_HEIGHT }
  // Only left, top, width and height ever change on the video: never a transform, clip or radius.
  videoElement.style.left = `${Math.round(stageLeft + r.left * stageScale)}px`
  videoElement.style.top = `${Math.round(stageTop + r.top * stageScale)}px`
  videoElement.style.width = `${Math.round(r.width * stageScale)}px`
  videoElement.style.height = `${Math.round(r.height * stageScale)}px`
}

/**
 * Puts the picture into a rectangle of the stage (the live screen's picture window, window build
 * only), or back over the whole stage with null. One step, no animation: a cut.
 */
export function setPictureWindow(rect: StageRect | null): void {
  const same = rect && pictureWindow
    ? rect.left === pictureWindow.left && rect.top === pictureWindow.top && rect.width === pictureWindow.width && rect.height === pictureWindow.height
    : rect === pictureWindow
  if (same) return
  pictureWindow = rect
  placeVideo()
}

/**
 * The stage is authored once at 1920 x 1080 and scaled as a whole to the window: 0.6667 on the
 * 1280 x 720 graphics plane of an FHD set, and to fit (letterboxed) in a desktop window.
 * The <video> element is not inside the stage, so it never has a transformed ancestor; it is
 * given the same rectangle with plain left/top/width/height.
 */
export function fitStage(stage: HTMLElement, video: HTMLVideoElement): void {
  videoElement = video
  const apply = () => {
    const w = window.innerWidth || STAGE_WIDTH
    const h = window.innerHeight || STAGE_HEIGHT
    stageScale = Math.min(w / STAGE_WIDTH, h / STAGE_HEIGHT)
    stageLeft = Math.round((w - STAGE_WIDTH * stageScale) / 2)
    stageTop = Math.round((h - STAGE_HEIGHT * stageScale) / 2)
    if (stageScale === 1 && stageLeft === 0 && stageTop === 0) {
      // The television at full size: no transform at all.
      stage.style.transform = ''
      stage.style.left = '0'
      stage.style.top = '0'
    } else {
      stage.style.left = `${stageLeft}px`
      stage.style.top = `${stageTop}px`
      stage.style.transform = `scale(${stageScale})`
    }
    placeVideo()
  }
  apply()
  window.addEventListener('resize', apply)
}
