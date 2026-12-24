// What the platform itself offers around the picture: whole screen, picture in picture, AirPlay.
// Each one is shown only where the browser has it, and each hands over to the system's own UI.
import { useEffect, useState } from 'react'

type FullscreenDocument = Document & {
  webkitFullscreenElement?: Element | null
  webkitFullscreenEnabled?: boolean
  webkitExitFullscreen?: () => void
}
type FullscreenElement = HTMLElement & { webkitRequestFullscreen?: () => void }
type AppleVideo = HTMLVideoElement & {
  webkitEnterFullscreen?: () => void
  webkitSupportsFullscreen?: boolean
  webkitSupportsPresentationMode?: (mode: string) => boolean
  webkitSetPresentationMode?: (mode: string) => void
  webkitPresentationMode?: string
  webkitShowPlaybackTargetPicker?: () => void
}

const doc = () => document as FullscreenDocument

export function inFullscreen(): boolean {
  const d = doc()
  return !!(d.fullscreenElement || d.webkitFullscreenElement)
}

/** The page itself can go to the whole screen (not on an iPhone, which has only the video's own). */
function pageFullscreen(): boolean {
  const d = doc()
  return !!(d.fullscreenEnabled || d.webkitFullscreenEnabled)
}

/**
 * Whole screen. The page goes full screen with its own controls; on an iPhone, where only a video
 * can, the system's player takes over (with its own AirPlay and picture in picture).
 */
export function toggleFullscreen(video: HTMLVideoElement): void {
  const d = doc()
  if (inFullscreen()) {
    if (d.exitFullscreen) void d.exitFullscreen().catch(() => {})
    else if (d.webkitExitFullscreen) d.webkitExitFullscreen()
    return
  }
  const root = document.documentElement as FullscreenElement
  if (pageFullscreen()) {
    const lock = () => {
      // A phone turns the picture sideways in full screen where the system allows it (not iOS).
      const orientation = screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> }
      if (orientation && typeof orientation.lock === 'function' && window.innerWidth < 700) orientation.lock('landscape').catch(() => {})
    }
    if (root.requestFullscreen) void root.requestFullscreen().then(lock, () => {})
    else if (root.webkitRequestFullscreen) root.webkitRequestFullscreen()
    return
  }
  const apple = video as AppleVideo
  // An iPhone refuses (InvalidStateError) until the video has its metadata.
  if (typeof apple.webkitEnterFullscreen !== 'function' || apple.webkitSupportsFullscreen === false) return
  try {
    apple.webkitEnterFullscreen()
  } catch {
    // not ready yet: the key works once the picture is there
  }
}

/** Whether there is any whole-screen mode here. */
export function canFullscreen(video: HTMLVideoElement): boolean {
  return pageFullscreen() || typeof (video as AppleVideo).webkitEnterFullscreen === 'function'
}

export function useFullscreen(): boolean {
  const [on, setOn] = useState(inFullscreen)
  useEffect(() => {
    const changed = () => setOn(inFullscreen())
    document.addEventListener('fullscreenchange', changed)
    document.addEventListener('webkitfullscreenchange', changed)
    return () => {
      document.removeEventListener('fullscreenchange', changed)
      document.removeEventListener('webkitfullscreenchange', changed)
    }
  }, [])
  return on
}

export function canPip(video: HTMLVideoElement): boolean {
  const d = document as Document & { pictureInPictureEnabled?: boolean }
  if (d.pictureInPictureEnabled && typeof video.requestPictureInPicture === 'function' && !video.disablePictureInPicture) return true
  const apple = video as AppleVideo
  return typeof apple.webkitSupportsPresentationMode === 'function' && apple.webkitSupportsPresentationMode('picture-in-picture')
}

export function togglePip(video: HTMLVideoElement): void {
  const d = document as Document & { pictureInPictureElement?: Element | null; exitPictureInPicture?: () => Promise<void> }
  const apple = video as AppleVideo
  if (d.pictureInPictureElement && d.exitPictureInPicture) {
    void d.exitPictureInPicture().catch(() => {})
    return
  }
  if (typeof video.requestPictureInPicture === 'function' && d.pictureInPictureEnabled) {
    void video.requestPictureInPicture().catch(() => {})
    return
  }
  if (typeof apple.webkitSetPresentationMode === 'function') {
    apple.webkitSetPresentationMode(apple.webkitPresentationMode === 'picture-in-picture' ? 'inline' : 'picture-in-picture')
  }
}

/** Whether the picture is in the system's own picture-in-picture window now. */
export function inPip(video: HTMLVideoElement): boolean {
  const d = document as Document & { pictureInPictureElement?: Element | null }
  if (d.pictureInPictureElement === video) return true
  return (video as AppleVideo).webkitPresentationMode === 'picture-in-picture'
}

/** Re-renders when the picture enters or leaves the system's picture-in-picture window. */
export function usePip(video: HTMLVideoElement): boolean {
  const [on, setOn] = useState(() => inPip(video))
  useEffect(() => {
    const changed = () => setOn(inPip(video))
    const names = ['enterpictureinpicture', 'leavepictureinpicture', 'webkitpresentationmodechanged']
    for (const name of names) video.addEventListener(name, changed)
    changed()
    return () => {
      for (const name of names) video.removeEventListener(name, changed)
    }
  }, [video])
  return on
}

/** True once Safari reports an AirPlay receiver nearby; the button then opens the system's picker. */
export function useAirPlay(video: HTMLVideoElement): boolean {
  const [available, setAvailable] = useState(false)
  useEffect(() => {
    if (!(window as unknown as { WebKitPlaybackTargetAvailabilityEvent?: unknown }).WebKitPlaybackTargetAvailabilityEvent) return
    const changed = (event: Event) => setAvailable((event as Event & { availability?: string }).availability === 'available')
    video.addEventListener('webkitplaybacktargetavailabilitychanged', changed)
    return () => video.removeEventListener('webkitplaybacktargetavailabilitychanged', changed)
  }, [video])
  return available
}

export function showAirPlay(video: HTMLVideoElement): void {
  const apple = video as AppleVideo
  if (typeof apple.webkitShowPlaybackTargetPicker === 'function') apple.webkitShowPlaybackTargetPicker()
}

/**
 * How the player is laid out: `stack` on a phone held upright (picture on top, plate and keys
 * under the thumb), `full` everywhere else (picture fills the window, controls over it).
 */
export type PlayerLayout = 'stack' | 'full'

const STACK_QUERY = '(orientation: portrait) and (max-width: 699px)'

export function usePlayerLayout(): PlayerLayout {
  const read = (): PlayerLayout => (typeof matchMedia === 'function' && matchMedia(STACK_QUERY).matches ? 'stack' : 'full')
  const [layout, setLayout] = useState<PlayerLayout>(read)
  useEffect(() => {
    if (typeof matchMedia !== 'function') return
    const query = matchMedia(STACK_QUERY)
    const changed = () => setLayout(query.matches ? 'stack' : 'full')
    query.addEventListener('change', changed)
    return () => query.removeEventListener('change', changed)
  }, [])
  return layout
}
