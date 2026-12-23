// The few hooks both shells need to read shared state. No components here.
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { PlayerApi, PlayerProgress, PlayerSnapshot } from './player'
import { onAirOf, type OnAir, type Session, type SessionState } from './session'
import type { ReadStore } from './store'
import type { ServerEvents } from './types'

/** Re-renders when the store's value changes. */
export function useStore<T>(store: ReadStore<T>): T {
  return useSyncExternalStore(store.subscribe, store.get)
}

export function useSessionState(session: Session): SessionState {
  return useStore(session.state)
}

/** What is on air in the house, or null. Changes whenever any screen reports. */
export function useOnAir(session: Session): OnAir | null {
  const state = useStore(session.state)
  return onAirOf(state.devices, state.device ? state.device.id : null)
}

/** Runs `listener` for every server event of that name while the component is mounted. */
export function useServerEvent<E extends keyof ServerEvents>(session: Session, event: E, listener: (data: ServerEvents[E]) => void): void {
  const latest = useRef(listener)
  latest.current = listener
  useEffect(() => session.on(event, (data) => latest.current(data)), [session, event])
}

/** The player's state. Changes only on transitions (start, picture, stall, stop), not every second. */
export function usePlayerSnapshot(player: PlayerApi): PlayerSnapshot {
  return useSyncExternalStore(player.subscribe, player.getSnapshot)
}

/** Position, duration and buffer. Changes about once a second: use it only in the component that draws them. */
export function usePlayerProgress(player: PlayerApi): PlayerProgress {
  return useSyncExternalStore(player.subscribeProgress, player.getProgress)
}

export interface Loaded<T> {
  /** The last answer; kept while a reload is running. */
  data: T | null
  /** The error of the last attempt (an ApiError or OfflineError: `message` is ready to show), or null. */
  error: Error | null
  loading: boolean
  reload: () => void
}

/**
 * Loads something when the component mounts and whenever `deps` change. An answer that arrives
 * after the deps changed again is dropped, so a slow list never replaces a newer one.
 */
export function useLoad<T>(load: () => Promise<T>, deps: ReadonlyArray<unknown>): Loaded<T> {
  const [state, setState] = useState<{ data: T | null; error: Error | null; loading: boolean }>({ data: null, error: null, loading: true })
  const [round, setRound] = useState(0)
  const latest = useRef(load)
  latest.current = load
  useEffect(() => {
    let current = true
    setState((s) => (s.loading ? s : { data: s.data, error: s.error, loading: true }))
    latest.current().then(
      (data) => {
        if (current) setState({ data, error: null, loading: false })
      },
      (error: unknown) => {
        if (current) setState((s) => ({ data: s.data, error: error instanceof Error ? error : new Error(String(error)), loading: false }))
      },
    )
    return () => {
      current = false
    }
    // The caller's deps decide when to load again; `round` is the manual reload.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps.concat(round))
  const reload = useCallback(() => setRound((n) => n + 1), [])
  return { data: state.data, error: state.error, loading: state.loading, reload }
}
