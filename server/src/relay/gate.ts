// The provider allows a fixed number of simultaneous connections (often one).
// Everything that opens a provider connection takes a slot here first. When no
// slot is free the oldest holder is told to let go: the newest request wins,
// which is what a person changing channel expects.

export interface Holder {
  key: string
  /** Must close the provider connection and resolve once it is really closed. `by` is the key that takes over. */
  preempt: (reason: string, by: string) => Promise<void> | void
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
      this.holders = this.holders.filter((h) => h.key !== holder.key)
      let pushedOut = false
      while (this.holders.length >= this.maxConnections) {
        const oldest = this.holders.shift()!
        pushedOut = true
        try {
          await oldest.preempt(`replaced by ${holder.key}`, holder.key)
        } catch {
          // A holder that fails to close cleanly has still lost its slot.
        }
      }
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
