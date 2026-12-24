// What a channel's guide says is on now and next (DESIGN.md 10.3): the player's now / next lines,
// the on-air strip's second line and the Kumanda layer. Guide data is a bonus: most channels have
// none, and then nothing is said at all.
import { useEffect, useState } from 'react'
import { api } from '../../shared/api'
import type { Programme } from '../../shared/types'

/** A guide read once is kept this long; the strip and the player ask for the same version in turn. */
const KEEP_MS = 5 * 60000
const kept: Record<number, { list: Programme[]; at: number }> = {}

export interface NowNext {
  now: Programme | null
  next: Programme | null
}

/** The programme on at `at` and the one after it. */
export function nowNextOf(list: Programme[], at: number = Date.now()): NowNext {
  for (let i = 0; i < list.length; i++) if (list[i].start <= at && list[i].end > at) return { now: list[i], next: list[i + 1] ?? null }
  return { now: null, next: null }
}

/** Now and next on a channel version; both null while unknown or when its guide is empty. Re-read every 30 s. */
export function useNowNext(variantId: number | undefined): NowNext {
  const [list, setList] = useState<Programme[]>(() => (variantId !== undefined && kept[variantId] ? kept[variantId].list : []))
  const [, tick] = useState(0)
  useEffect(() => {
    const timer = setInterval(() => tick((n) => n + 1), 30000)
    return () => clearInterval(timer)
  }, [])
  useEffect(() => {
    if (variantId === undefined) {
      setList([])
      return
    }
    const hit = kept[variantId]
    setList(hit ? hit.list : [])
    if (hit && Date.now() - hit.at < KEEP_MS) return
    let current = true
    api.epg(variantId).then(
      (programmes) => {
        kept[variantId] = { list: programmes, at: Date.now() }
        if (current) setList(programmes)
      },
      () => {},
    )
    return () => {
      current = false
    }
  }, [variantId])
  return nowNextOf(list)
}
