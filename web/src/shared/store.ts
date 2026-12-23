// The smallest store that works with React's useSyncExternalStore: a value, a setter, listeners.

export interface ReadStore<T> {
  get(): T
  subscribe(listener: () => void): () => void
}

export interface Store<T> extends ReadStore<T> {
  /** Replaces the value. Listeners run only when the value is a different object. */
  set(next: T): void
  /** Shallow-merges into an object value. */
  patch(part: Partial<T>): void
}

export function createStore<T>(initial: T): Store<T> {
  let value = initial
  const listeners: Array<() => void> = []
  const store: Store<T> = {
    get: () => value,
    set(next) {
      if (next === value) return
      value = next
      // A copy, so a listener that unsubscribes while being called does not skip its neighbour.
      for (const listener of listeners.slice()) listener()
    },
    patch(part) {
      const current = value as unknown as Record<string, unknown>
      const incoming = part as unknown as Record<string, unknown>
      let changed = false
      for (const key of Object.keys(incoming)) if (current[key] !== incoming[key]) changed = true
      if (changed) store.set(Object.assign({}, value, part))
    },
    subscribe(listener) {
      listeners.push(listener)
      return () => {
        const at = listeners.indexOf(listener)
        if (at >= 0) listeners.splice(at, 1)
      }
    },
  }
  return store
}
