// The provider allows a fixed number of simultaneous connections (often one).
// Everything that opens a provider connection takes a slot here first. When no
// slot is free the oldest holder is told to let go: the newest request wins,
// which is what a person changing channel expects.

export interface Holder {
  key: string
  /** Must close the provider connection and resolve once it is really closed. `by` is the key that takes over. */
  preempt: (reason: string, by: string) => Promise<void> | void
  /**
   * This request is not worth serving when a newer one for something else is already waiting behind it:
   * acquire() then rejects with Superseded instead of opening and closing a connection for nothing.
   */
  supersedable?: boolean
  /** A request that was given up while it waited: at its turn it is dropped without pushing anybody out. */
  signal?: AbortSignal
}

/** A newer request for another stream was already waiting when this one's turn came. */
export class Superseded extends Error {
  readonly by: string
  constructor(by: string) {
    super(`superseded by ${by}`)
    this.by = by
  }
}

export class UpstreamGate {
  private holders: Holder[] = []
  /** Keys that asked for a slot and are still waiting for it. */
  private pending: string[] = []
  private queue: Promise<void> = Promise.resolve()
  readonly settleMs: number
  maxConnections: number

  /**
   * @param settleMs pause after closing one connection before opening the next,
   *   because panels count a closed connection as active for a moment.
   */
  constructor(maxConnections = 1, settleMs = 400) {
    this.maxConnections = Math.max(1, maxConnections)
    this.settleMs = settleMs
  }

  holding(): string[] {
    return this.holders.map((h) => h.key)
  }

  /** Keys that hold a slot or are about to: what a newcomer would have to push out. */
  claimed(): string[] {
    return [...new Set([...this.holders.map((h) => h.key), ...this.pending])]
  }

  /** Takes a slot, pushing out the oldest holders if needed. Calls are served one at a time. */
  acquire(holder: Holder): Promise<() => void> {
    this.pending.push(holder.key)
    const run = async () => {
      try {
        return await take()
      } finally {
        const i = this.pending.indexOf(holder.key)
        if (i >= 0) this.pending.splice(i, 1)
      }
    }
    const take = async () => {
      if (holder.signal?.aborted) throw new Error(`${holder.key} was given up while it waited`)
      // Everything behind the first entry of the waiting list arrived after this request.
      const newer = this.pending.slice(1).filter((k) => k !== holder.key)
      if (holder.supersedable && newer.length > 0) throw new Superseded(newer[newer.length - 1])
      let pushedOut = false
      const push = async (old: Holder) => {
        pushedOut = true
        try {
          await old.preempt(`replaced by ${holder.key}`, holder.key)
        } catch {
          // A holder that fails to close cleanly has still lost its slot.
        }
      }
      // An earlier holder of the same key is replaced too: its connection must be gone before the new one opens.
      for (const same of this.holders.filter((h) => h.key === holder.key)) {
        this.holders = this.holders.filter((h) => h !== same)
        await push(same)
      }
      while (this.holders.length >= this.maxConnections) await push(this.holders.shift()!)
      if (pushedOut && this.settleMs > 0) await new Promise((r) => setTimeout(r, this.settleMs))
      this.holders.push(holder)
      return () => this.release(holder)
    }
    const result = this.queue.then(run, run)
    this.queue = result.then(() => undefined, () => undefined)
    return result
  }

  release(holder: Holder): void {
    this.holders = this.holders.filter((h) => h !== holder)
  }
}
