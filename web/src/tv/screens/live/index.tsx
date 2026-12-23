// The live screen (DESIGN.md 6.1 to 6.6): a group drum, a channel drum and a version drum turning
// through one band, the plate on the focused column, the favourite star at the end of the band,
// and the picture window showing what is on air.
//
// Focus is a column (group, channel, version, star) and an index per drum, read from keys with
// useKeys; Norigin is not involved (ARCHITECTURE.md, "TV focus").
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { copy } from '../../../shared/copy'
import { env } from '../../../shared/env'
import { counter, versionCount } from '../../../shared/format'
import { localSettings } from '../../../shared/settings'
import type { Channel, Group, Programme } from '../../../shared/types'
import {
  api, nav, player, setPictureWindow, useKeys, useOnAir, useScreenFocused, useServerEvent, useShell, useStore,
  type DrumRow, type Hint, type ScreenProps,
} from '../../app'
import { Band, Drum, HintRow, Plate, toast, useRowPlate } from '../../ui'
import { PictureCard } from './Card'
import { liveCopy } from './copy'
import {
  ALL, FAVORITES, RECENT, cachedGroups, dropAll, lastLivePlace, listFor, loadGroups, positionOf, rememberPlace,
  rememberPosition, setFavoriteEverywhere, staleAll, updateEverywhere, type ChannelList,
} from './lists'
import { drumOrder, versionRow } from './versions'
import './live.css'

type Column = 'group' | 'channel' | 'version' | 'star'

/** The group drum's entry that opens the country list; it has no channels of its own. */
const ABROAD = 'yurt-disi'

interface Entry {
  key: string
  label: string
  kind: 'favorites' | 'recent' | 'group' | 'abroad' | 'country' | 'all'
  group?: Group
}

const PINNED: Entry[] = [
  { key: FAVORITES, label: liveCopy.favorites, kind: 'favorites' },
  { key: RECENT, label: liveCopy.recent, kind: 'recent' },
]

/** Favoriler, Son izlenenler, the home groups, Yurt dışı, then the adult group when the server lists it. */
function homeEntries(groups: Group[] | null, withAll: boolean): Entry[] {
  const out = PINNED.slice()
  if (groups) {
    for (const g of groups) if (!g.abroad && !g.hidden) out.push({ key: g.id, label: g.name, kind: 'group', group: g })
    if (groups.some((g) => g.abroad)) out.push({ key: ABROAD, label: liveCopy.abroad, kind: 'abroad' })
    for (const g of groups) if (g.hidden && !g.abroad) out.push({ key: g.id, label: g.name, kind: 'group', group: g })
  }
  if (withAll) out.push({ key: ALL, label: liveCopy.all, kind: 'all' })
  return out
}

function countryEntries(groups: Group[] | null): Entry[] {
  return groups ? groups.filter((g) => g.abroad).map((g) => ({ key: g.id, label: g.name, kind: 'country' as const, group: g })) : []
}

/** The list id the player steps through with zap. */
function playerGroup(key: string | null): string | undefined {
  return key && key !== ALL ? key : undefined
}

function clamp(n: number, low: number, high: number): number {
  return n < low ? low : n > high ? high : n
}

// --- the guide: a programme title for the plate and the card, when the guide has one ------------

const guide: Record<number, { at: number; list: Programme[] }> = {}
/** Per channel and version list: the version whose guide has programmes, or -1 when none has. */
const guideSource: Record<string, { at: number; id: number }> = {}
const GUIDE_FRESH_MS = 10 * 60 * 1000

const fresh = (at: number) => Date.now() - at < GUIDE_FRESH_MS

function nowOn(list: Programme[]): string {
  const now = Date.now()
  for (const p of list) if (p.start <= now && now < p.end) return p.title
  return ''
}

function guideOf(id: number): Promise<Programme[]> {
  const cached = guide[id]
  if (cached && fresh(cached.at)) return Promise.resolve(cached.list)
  return api.epg(id).then((list) => {
    guide[id] = { at: Date.now(), list }
    return list
  })
}

/** The guide is kept per version and only some versions carry one (RAW and 4K entries often have none), so the versions are asked in order until one has programmes. */
function guideFor(key: string, ids: number[]): Promise<Programme[]> {
  const next = (i: number): Promise<Programme[]> => {
    if (i >= ids.length) {
      guideSource[key] = { at: Date.now(), id: -1 }
      return Promise.resolve([])
    }
    return guideOf(ids[i]).then((list) => {
      if (!list.length) return next(i + 1)
      guideSource[key] = { at: Date.now(), id: ids[i] }
      return list
    })
  }
  return next(0)
}

/**
 * The programme on a channel now, `ids` being its versions with the one that plays first. Asked
 * only once focus has rested for `delay` ms, never per held-key step.
 */
function useProgramme(channelId: string | null, ids: number[], delay: number): string {
  const [title, setTitle] = useState('')
  const key = channelId ? `${channelId}:${ids.join(',')}` : ''
  useEffect(() => {
    if (!key) {
      setTitle('')
      return
    }
    const known = guideSource[key]
    if (known && fresh(known.at)) {
      const cached = known.id >= 0 ? guide[known.id] : null
      if (known.id < 0 || (cached && fresh(cached.at))) {
        setTitle(cached ? nowOn(cached.list) : '')
        return
      }
    }
    setTitle('')
    let alive = true
    const timer = setTimeout(() => {
      const idText = key.slice(key.lastIndexOf(':') + 1)
      guideFor(key, idText ? idText.split(',').map(Number) : []).then(
        (list) => {
          if (alive) setTitle(nowOn(list))
        },
        () => {},
      )
    }, delay)
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [key, delay])
  return title
}

/** A channel's version ids, `first` leading. */
function versionIds(channel: Channel | null | undefined, first?: number): number[] {
  if (!channel) return first !== undefined ? [first] : []
  const ids = first !== undefined ? [first] : []
  for (const v of channel.variants) if (ids.indexOf(v.id) < 0) ids.push(v.id)
  return ids
}

// --- the channel that is on air, for the lamp in the group drum ---------------------------------

const onAirChannels: Record<string, Channel> = {}

function useOnAirChannel(id: string | null): Channel | null {
  const [channel, setChannel] = useState<Channel | null>(id ? onAirChannels[id] || null : null)
  useEffect(() => {
    if (!id) {
      setChannel(null)
      return
    }
    if (onAirChannels[id]) {
      setChannel(onAirChannels[id])
      return
    }
    let alive = true
    api.channel(id).then(
      (c) => {
        onAirChannels[id] = c
        if (alive) setChannel(c)
      },
      () => {},
    )
    return () => {
      alive = false
    }
  }, [id])
  return channel
}

const noSubscribe = () => () => {}
const noVersion = () => 0

const PICTURE_WINDOW = { left: 1444, top: 118, width: 380, height: 214 }
/** How soon a group list that could not be fetched is asked again (the shell's status uses the same). */
const GROUPS_RETRY_MS = 5000

interface Place {
  /** The group drum's entry on the band. */
  entry: string
  /** The group drum shows the country list. */
  countries: boolean
  /** The channel drum's index in that entry's list. */
  channel: number
}

/**
 * Where the screen opens: on the channel this television plays, else where it was left, else
 * Favoriler. `first`: none of those applied (the app's first open, or a cold start), so an empty
 * Favoriler gives way to the first group that has channels (see `landingEntry`).
 */
function startingPlace(params: ScreenProps<'live'>['params']): { place: Place; find: string | null; first: boolean } {
  const snapshot = player.getSnapshot()
  const live = snapshot.item && snapshot.item.kind === 'live' && snapshot.state !== 'idle' ? snapshot.item : null
  let entry: string | null = null
  let find: string | null = null
  if (params.groupId) {
    entry = live && snapshot.groupId ? snapshot.groupId : params.groupId
    find = live ? live.id : params.channelId || null
  } else if (live && snapshot.groupId) {
    // A channel this television plays (a phone or the voice assistant started it, or the viewer
    // left the player): the screen opens on it, in the list it was started from.
    entry = snapshot.groupId
    find = live.id
  } else {
    const switched = env.query('group')
    const last = lastLivePlace()
    if (last) entry = last.entry
    else if (switched) entry = switched
  }
  const first = !entry
  if (!entry) entry = FAVORITES
  const countries = entry.indexOf('abroad:') === 0
  const position = positionOf(entry)
  return { place: { entry, countries, channel: position ? position.index : 0 }, find, first }
}

/**
 * The first open lands on Favoriler; while Favoriler is empty, on the first group that has
 * channels instead: Son izlenenler, else the first home group with channels. undefined while the
 * answers it needs are still coming; null to stay on Favoriler.
 */
function landingEntry(favorites: ChannelList, recent: ChannelList, groups: Group[] | null): string | null | undefined {
  if (favorites.total < 0 && !favorites.error) return undefined
  if (favorites.total !== 0) return null
  if (recent.total < 0 && !recent.error) return undefined
  if (recent.total > 0) return RECENT
  if (!groups) return undefined
  const group = groups.filter((g) => !g.abroad && !g.hidden && g.count > 0)[0]
  return group ? group.id : null
}

export function LiveScreen({ params }: ScreenProps<'live'>) {
  const start = useRef<ReturnType<typeof startingPlace> | null>(null)
  if (!start.current) start.current = startingPlace(params)
  const withAll = env.query('group') === ALL

  const [groups, setGroups] = useState<Group[] | null>(cachedGroups())
  /** The group list could not be fetched (none known from before): the band says so, Tamam retries. */
  const [groupsFailed, setGroupsFailed] = useState(false)
  const [place, setPlace] = useState<Place>(start.current.place)
  const [column, setColumn] = useState<Column>('channel')
  const [versionIndex, setVersionIndex] = useState(0)
  const [still, setStill] = useState(false)
  const [pressed, setPressed] = useState(0)
  const [findId, setFindId] = useState<string | null>(start.current.find)
  const lastCountry = useRef<string | null>(null)
  const lastPointed = useRef<{ column: Column; index: number } | null>(null)

  const focused = useScreenFocused()
  const pointer = useShell().pointer
  const rowPlate = useRowPlate()
  const settings = useStore(localSettings)
  const onAir = useOnAir()
  const onAirLive = onAir && onAir.item.kind === 'live' ? onAir.item : null
  const onAirId = onAirLive ? onAirLive.id : null
  const onAirChannel = useOnAirChannel(onAirId)

  // --- what the drums hold ---------------------------------------------------------------------

  const entries = place.countries ? countryEntries(groups) : homeEntries(groups, withAll)
  let groupIndex = -1
  for (let i = 0; i < entries.length; i++) if (entries[i].key === place.entry) groupIndex = i
  // Until the groups have arrived, an entry that is a group is not in the drum yet: draw nothing for it.
  const waitingForGroups = groupIndex < 0 && !groups
  if (groupIndex < 0) groupIndex = 0
  const entry: Entry | undefined = waitingForGroups ? undefined : entries[groupIndex]
  const listKey = entry && entry.kind !== 'abroad' ? entry.key : null
  const list = listKey ? listFor(listKey) : null
  useSyncExternalStore(list ? list.subscribe : noSubscribe, list ? list.getVersion : noVersion)
  const total = list && list.total >= 0 ? list.total : 0
  const loaded = !!list && list.total >= 0
  const channelIndex = total ? clamp(place.channel, 0, total - 1) : 0
  const channel: Channel | undefined = list && total ? list.items[channelIndex] : undefined

  const versions = channel ? drumOrder(channel.variants) : []
  let preferredIndex = 0
  if (channel) for (let i = 0; i < versions.length; i++) if (versions[i].id === channel.preferred) preferredIndex = i

  // The column the plate can really be on: a list with nothing in it, or not answered yet, keeps the
  // plate on the group. A Sağ pressed before the answer is kept: the plate moves over when it comes.
  let col: Column = column
  if (col !== 'group' && (!entry || entry.kind === 'abroad' || !loaded || total === 0 || (list && list.error && !channel))) col = 'group'
  const versionAt = col === 'version' ? clamp(versionIndex, 0, Math.max(0, versions.length - 1)) : preferredIndex
  const version = versions[versionAt]

  // --- loading -----------------------------------------------------------------------------------

  const fetchGroups = () => {
    setGroupsFailed(false)
    loadGroups().then(setGroups, () => setGroupsFailed(true))
  }

  useEffect(() => {
    staleAll()
    fetchGroups()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useServerEvent('catalog', () => {
    dropAll()
    fetchGroups()
  })

  // A group list that failed is asked again every few seconds, and at once when the event stream is
  // back after a drop.
  useEffect(() => {
    if (!groupsFailed) return
    const timer = setTimeout(fetchGroups, GROUPS_RETRY_MS)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groupsFailed])
  useServerEvent('hello', () => {
    if (groupsFailed) fetchGroups()
  })

  // First open (startingPlace): an empty Favoriler gives way to the first group that has channels,
  // with the plate on that group. Only until the viewer acts: a key, a click or the wheel first keeps
  // everything where it is.
  const landing = useRef(start.current.first)
  const favorites = listFor(FAVORITES)
  const recent = listFor(RECENT)
  useSyncExternalStore(favorites.subscribe, favorites.getVersion)
  useSyncExternalStore(recent.subscribe, recent.getVersion)
  useEffect(() => {
    if (landing.current) recent.ensure(0)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const landOn = landing.current ? landingEntry(favorites, recent, groups) : null
  useEffect(() => {
    if (!landing.current || landOn === undefined) return
    landing.current = false
    if (!landOn || place.entry !== FAVORITES) return
    const position = positionOf(landOn)
    setColumn('group')
    moveTo({ entry: landOn, countries: false, channel: position ? position.index : 0 }, true)
    // Runs when the answers are in, once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [landOn])
  const acted = () => {
    landing.current = false
  }

  // An empty Favoriler or Son izlenenler is no dead end: Tamam or Sağ goes on to the first group that
  // has channels (Son izlenenler from Favoriler when it has some, else the first home group).
  const emptyPinned = !!entry && (entry.kind === 'favorites' || entry.kind === 'recent') && loaded && total === 0
  let fullEntry: string | null = null
  if (emptyPinned && entry && !(entry.kind === 'favorites' && recent.total < 0 && !recent.error)) {
    const group = groups ? groups.filter((g) => !g.abroad && !g.hidden && g.count > 0)[0] : undefined
    fullEntry = entry.kind === 'favorites' && recent.total > 0 ? RECENT : group ? group.id : null
  }
  useEffect(() => {
    if (emptyPinned && listKey === FAVORITES) recent.ensure(0)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [emptyPinned, listKey])
  useEffect(() => {
    if (!landing.current) return
    document.addEventListener('click', acted, true)
    document.addEventListener('wheel', acted, true)
    return () => {
      document.removeEventListener('click', acted, true)
      document.removeEventListener('wheel', acted, true)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useServerEvent('favorites', (event) => {
    if (event.kind !== 'live') return
    setFavoriteEverywhere(String(event.id), event.on)
    if (listKey === FAVORITES) listFor(FAVORITES).refresh()
  })

  // A list is fetched once the group drum has rested on it; one already known shows at once.
  const [restKey, setRestKey] = useState<string | null>(listKey)
  useEffect(() => {
    if (restKey === listKey) return
    const known = list && list.total >= 0
    const timer = setTimeout(() => setRestKey(listKey), known ? 0 : 150)
    return () => clearTimeout(timer)
  }, [listKey, restKey, list])
  useEffect(() => {
    if (list && restKey === listKey) list.ensure(channelIndex)
  }, [list, restKey, listKey, channelIndex])

  // Back from the player: land on the channel that is on air, wherever it sits in the list.
  useEffect(() => {
    if (!findId || !list || !loaded) return
    const here = list.items[channelIndex]
    if (here && here.id === findId) {
      setFindId(null)
      return
    }
    let alive = true
    list.find(findId).then((at) => {
      if (!alive) return
      setFindId(null)
      if (at >= 0) {
        setStill(true)
        setPlace((p) => (p.entry === list.key ? { entry: p.entry, countries: p.countries, channel: at } : p))
      }
    })
    return () => {
      alive = false
    }
  }, [findId, list, loaded, channelIndex])

  // Where the viewer is, for the next visit and for each list.
  useEffect(() => {
    rememberPlace({ entry: place.entry, countries: place.countries })
    if (listKey && channel) rememberPosition(listKey, channelIndex, channel.id)
  }, [place.entry, place.countries, listKey, channelIndex, channel])

  // The version column shows the newest figures: a version measured a moment ago on another screen.
  const channelId = channel ? channel.id : null
  useEffect(() => {
    if (col !== 'version' || !channelId) return
    let alive = true
    api.channel(channelId).then((detail) => {
      if (alive) updateEverywhere(detail)
    }, () => {})
    return () => {
      alive = false
    }
  }, [col, channelId])

  const programme = useProgramme(channel && col !== 'group' ? channel.id : null, versionIds(channel, channel ? channel.preferred : undefined), 400)
  // The card waits for the on-air channel's versions, so a version without a guide does not blank it.
  const cardChannel = onAirChannel && onAirLive && onAirChannel.id === onAirLive.id ? onAirChannel : null
  const cardProgramme = useProgramme(cardChannel ? cardChannel.id : null, versionIds(cardChannel, onAirLive ? onAirLive.variantId : undefined), 0)

  // The window build (behind its switch): the picture itself in the rectangle while it plays here.
  const windowBuild = settings.pictureWindow
  const pictureHere = windowBuild && !!onAirLive && !!onAir && onAir.here
  useEffect(() => {
    setPictureWindow(pictureHere ? PICTURE_WINDOW : null)
  }, [pictureHere])
  useEffect(() => () => setPictureWindow(null), [])

  // --- actions -------------------------------------------------------------------------------------

  const moveTo = (next: Place, isStill: boolean) => {
    setStill(isStill)
    setPlace(next)
  }

  const selectEntry = (index: number, isStill: boolean) => {
    const target = entries[clamp(index, 0, entries.length - 1)]
    if (!target || target.key === place.entry) return
    if (place.countries) lastCountry.current = target.key
    const position = positionOf(target.key)
    moveTo({ entry: target.key, countries: place.countries, channel: position ? position.index : 0 }, isStill)
  }

  const openCountries = () => {
    const countries = countryEntries(groups)
    if (!countries.length) return
    const key = lastCountry.current || countries[0].key
    const position = positionOf(key)
    setColumn('group')
    moveTo({ entry: key, countries: true, channel: position ? position.index : 0 }, true)
  }

  const closeCountries = () => {
    setColumn('group')
    moveTo({ entry: ABROAD, countries: false, channel: 0 }, true)
  }

  const play = (target: Channel, at: number, variantId?: number, remember?: boolean) => {
    // Tamam on what this television already plays goes back to the picture; a new start would make
    // the stream begin again for nothing.
    const now = player.getSnapshot()
    const wanted = variantId !== undefined ? variantId : target.preferred
    const already = !!now.item && now.item.kind === 'live' && now.item.id === target.id && now.item.variantId === wanted &&
      (now.state === 'playing' || now.state === 'buffering' || now.state === 'starting')
    if (!already) player.playChannel(target, { variantId, remember, groupId: playerGroup(listKey) })
    if (remember && variantId !== undefined && target.preferred !== variantId) updateEverywhere(Object.assign({}, target, { preferred: variantId }))
    if (listKey) {
      rememberPosition(listKey, at, target.id)
      nav.remember('live', { groupId: listKey, channelId: target.id })
    }
    // The "bam": the plate gives under the press, then the picture cuts in.
    setPressed((n) => n + 1)
    setTimeout(() => nav.go('player'), 90)
  }

  const toggleFavorite = (target: Channel) => {
    api.setFavorite('live', target.id).then(
      (answer) => {
        setFavoriteEverywhere(target.id, answer.on)
        if (listKey === FAVORITES) listFor(FAVORITES).refresh()
        toast(answer.on ? copy.favoriteAdded(target.name) : copy.favoriteRemoved(target.name))
      },
      (error: Error) => toast(error.message),
    )
  }

  const playFavorite = (n: number) => {
    const favorites = listFor(FAVORITES)
    const known = favorites.items[n - 1]
    if (known && !favorites.stale) {
      player.playChannel(known, { groupId: FAVORITES })
      nav.go('player')
      return
    }
    api.channels({ favorites: true }).then((page) => {
      const c = page.items[n - 1]
      if (c) {
        player.playChannel(c, { groupId: FAVORITES })
        nav.go('player')
      }
    }, () => {})
  }

  const turn = (at: Column, rows: number, isStill: boolean) => {
    if (at === 'group') selectEntry(groupIndex + rows, isStill)
    else if (at === 'channel') {
      if (!total) return
      const next = clamp(channelIndex + rows, 0, total - 1)
      if (next !== channelIndex) moveTo({ entry: place.entry, countries: place.countries, channel: next }, isStill)
    } else if (at === 'version') {
      const next = clamp(versionAt + rows, 0, Math.max(0, versions.length - 1))
      if (next !== versionAt) {
        setStill(isStill)
        setVersionIndex(next)
      }
    }
  }

  const right = (at: Column) => {
    setStill(false)
    if (at === 'group') {
      if (entry && entry.kind === 'abroad') openCountries()
      else if (channel || (list && !list.error && !(loaded && total === 0))) setColumn('channel')
      else if (fullEntry) {
        // An empty Favoriler or Son izlenenler leads on to the first group that has channels.
        const position = positionOf(fullEntry)
        setColumn('channel')
        moveTo({ entry: fullEntry, countries: false, channel: position ? position.index : 0 }, true)
      }
    } else if (at === 'channel') {
      if (!channel) return
      setVersionIndex(preferredIndex)
      setColumn('version')
    } else if (at === 'version') setColumn('star')
  }

  const left = (at: Column) => {
    setStill(false)
    if (at === 'channel') setColumn('group')
    else if (at === 'version') setColumn('channel')
    else if (at === 'star') {
      setVersionIndex(preferredIndex)
      setColumn('version')
    }
  }

  const ok = (at: Column) => {
    if (at === 'group') {
      if (list && list.error && !channel) list.retry()
      else if (groupsRetry) fetchGroups()
      else right('group')
    } else if (at === 'channel') {
      if (channel) play(channel, channelIndex)
    } else if (at === 'version') {
      if (channel && version) play(channel, channelIndex, version.id, true)
    } else if (channel) toggleFavorite(channel)
  }

  useKeys((event) => {
    // A row plate under the pointer: the click acts, not a key that may come with it.
    if (rowPlate && event.key === 'ok') return true
    // Tamam on "Sunucuya ulaşılamıyor" fetches the groups; the first landing may still follow it.
    if (!(event.key === 'ok' && groupsRetry)) acted()
    if (col !== column) setColumn(col)
    const isStill = event.repeat > 0
    switch (event.key) {
      case 'up':
      case 'down':
        turn(col, event.key === 'down' ? 1 : -1, isStill)
        return true
      case 'pageUp':
      case 'pageDown':
        turn(col, event.key === 'pageDown' ? 5 : -5, true)
        return true
      case 'right':
        right(col)
        return true
      case 'left':
        left(col)
        return true
      case 'ok':
        ok(col)
        return true
      case 'okLong':
        if (channel && col !== 'group') toggleFavorite(channel)
        return true
      case 'digit':
        if (event.digit >= 1) playFavorite(event.digit)
        return true
      case 'back':
        // Versions and the star belong to the channel; the country list belongs to Yurt dışı.
        if (col === 'version' || col === 'star') {
          setColumn('channel')
          return true
        }
        if (place.countries) {
          closeCountries()
          return true
        }
        return false
      default:
        return false
    }
  }, { longOk: true })

  // Leaving pointer mode: the last pointed item comes onto the band, and the plate with it.
  const wasPointer = useRef(pointer)
  useEffect(() => {
    const pointed = lastPointed.current
    if (wasPointer.current && !pointer && pointed) {
      lastPointed.current = null
      if (pointed.column === 'group') selectEntry(pointed.index, true)
      else if (pointed.column === 'channel') moveTo({ entry: place.entry, countries: place.countries, channel: pointed.index }, true)
      else if (pointed.column === 'version') {
        setStill(true)
        setVersionIndex(pointed.index)
      }
      setColumn(pointed.column)
    }
    wasPointer.current = pointer
    // Runs on the change of pointer mode only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pointer])

  // Remembered only while that row is pointed at: a pointer that left the drums (or rows that moved
  // under it) leaves nothing to jump to.
  const pointAt = (at: Column) => (index: number | null) => {
    if (index !== null) lastPointed.current = { column: at, index }
    else if (lastPointed.current && lastPointed.current.column === at) lastPointed.current = null
  }

  // --- rows ------------------------------------------------------------------------------------------

  const onAirAbroad = !!onAirChannel && !!onAirChannel.country
  const groupRow = (i: number): DrumRow | null => {
    const e = entries[i]
    if (!e) return null
    let lamp = false
    if (onAirChannel) {
      if (e.kind === 'group' && e.group) lamp = onAirChannel.groups.indexOf(e.group.id) >= 0
      else if (e.kind === 'abroad') lamp = onAirAbroad
      else if (e.kind === 'country' && e.group) lamp = onAirChannel.country === e.group.name
    }
    return { key: e.key, label: e.label, glyph: e.kind === 'favorites' ? 'star' : e.kind === 'recent' ? 'clock' : undefined, lamp }
  }

  const favoritesOpen = listKey === FAVORITES
  const channelRow = (i: number): DrumRow | null => {
    const c = list ? list.items[i] : undefined
    if (!c) return null
    const open = c.id === onAirId
    const n = c.variants.length
    return {
      key: c.id,
      label: c.name,
      lamp: open,
      note: open ? liveCopy.onAirNote : n > 1 ? versionCount(n) : undefined,
      digit: favoritesOpen && i < 9 ? i + 1 : undefined,
    }
  }

  const versionRowAt = (i: number): DrumRow | null => (versions[i] ? versionRow(versions[i]) : null)

  // --- what is drawn ---------------------------------------------------------------------------------

  const channelOnAir = !!channel && channel.id === onAirId
  const versionOnAir = channelOnAir && !!version && !!onAirLive && onAirLive.variantId === version.id
  const versionFacts = version ? versionRow(version) : null
  const starred = !!channel && channel.favorite

  // Without the group list there is nothing to choose from: the band says so while no channel shows.
  const groupsRetry = groupsFailed && !groups && !channel
  let empty: string | null = null
  if (entry && entry.kind === 'abroad') empty = liveCopy.countries(countryEntries(groups).length)
  else if (list && list.error && !channel) empty = list.error.message || copy.serverUnreachable
  else if (groupsRetry) empty = copy.serverUnreachable
  // While the first landing is decided, an empty Favoriler says nothing: it is about to give way.
  else if (loaded && total === 0 && landOn !== undefined) empty = listKey === FAVORITES ? liveCopy.favoritesEmpty : listKey === RECENT ? liveCopy.recentEmpty : liveCopy.groupEmpty

  let hints: Hint[] = []
  if (col === 'group') {
    if (entry && entry.kind === 'abroad') hints = [{ cap: 'Tamam', text: liveCopy.countriesHint }]
    else if ((list && list.error && !channel) || groupsRetry) hints = [{ cap: 'Tamam', text: copy.retryHint }]
    else if (channel || fullEntry) hints = [{ cap: 'Tamam', text: liveCopy.channels }]
    if (place.countries) hints = hints.concat([{ cap: 'Geri', text: liveCopy.groups }])
  } else if (col === 'channel' && channel) {
    hints = [
      { cap: 'Tamam', text: liveCopy.open },
      { cap: 'Uzun bas', text: starred ? liveCopy.removeFavorite : liveCopy.addFavorite },
      { cap: 'Sağ', text: liveCopy.versions },
    ]
  } else if (col === 'version') {
    hints = [{ cap: 'Tamam', text: liveCopy.open }, { cap: 'Sol', text: liveCopy.channels }]
  } else if (col === 'star' && channel) {
    hints = [{ cap: 'Tamam', text: starred ? liveCopy.removeFavorite : liveCopy.addFavorite }, { cap: 'Sol', text: liveCopy.versions }]
  }

  const plateOn = (at: Column) => focused && col === at
  const starPlate = plateOn('star') && !rowPlate

  return (
    <>
      {windowBuild ? (
        <>
          <div className="live-bg" style={{ left: 0, top: 0, width: 1920, height: PICTURE_WINDOW.top }} />
          <div className="live-bg" style={{ left: 0, top: PICTURE_WINDOW.top, width: PICTURE_WINDOW.left, height: PICTURE_WINDOW.height }} />
          <div className="live-bg" style={{ left: PICTURE_WINDOW.left + PICTURE_WINDOW.width, top: PICTURE_WINDOW.top, width: 1920 - PICTURE_WINDOW.left - PICTURE_WINDOW.width, height: PICTURE_WINDOW.height }} />
          <div className="live-bg" style={{ left: 0, top: PICTURE_WINDOW.top + PICTURE_WINDOW.height, width: 1920, height: 1080 - PICTURE_WINDOW.top - PICTURE_WINDOW.height }} />
          {pictureHere ? null : <div className="live-bg" style={PICTURE_WINDOW} />}
        </>
      ) : null}
      <Band />
      <div className="live-block" />

      <Drum
        kind="group"
        count={waitingForGroups ? 0 : entries.length}
        row={groupRow}
        index={groupIndex}
        plateHere={plateOn('group')}
        still={still}
        listKey={place.countries ? 'countries' : 'groups'}
        onPoint={pointAt('group')}
        onPick={(i) => {
          const target = entries[i]
          setColumn('group')
          if (target && target.kind === 'abroad') openCountries()
          else selectEntry(i, true)
        }}
        onTurn={(rows) => turn('group', rows, true)}
      />
      <Drum
        kind="channel"
        count={total}
        row={channelRow}
        index={channelIndex}
        plateHere={plateOn('channel')}
        still={still}
        listKey={listKey || ''}
        onPoint={pointAt('channel')}
        onPick={(i) => {
          const c = list ? list.items[i] : undefined
          if (!c) return
          moveTo({ entry: place.entry, countries: place.countries, channel: i }, true)
          setColumn('channel')
          play(c, i)
        }}
        onTurn={(rows) => turn('channel', rows, true)}
      />
      {/* The star plate covers the band's figures from x 1432: they step aside while it is up. */}
      <div className={starPlate ? 'live-versions live-versions--star' : 'live-versions'}>
        <Drum
          kind="version"
          count={versions.length}
          row={versionRowAt}
          index={versionAt}
          plateHere={plateOn('version')}
          still={still}
          listKey={channel ? channel.id : ''}
          onPoint={pointAt('version')}
          onPick={(i) => {
            if (channel && versions[i]) play(channel, channelIndex, versions[i].id, true)
          }}
          onTurn={(rows) => turn('version', rows, true)}
        />
      </div>

      {empty ? <div className="live-empty" data-empty="">{empty}</div> : null}

      {channel && !starPlate ? (
        <svg
          className="live-star"
          viewBox="0 0 40 40"
          role="img"
          aria-label={starred ? liveCopy.starLabelOn : liveCopy.starLabelOff}
          onMouseMove={() => {
            if (pointer && col !== 'star') setColumn('star')
          }}
          onClick={() => toggleFavorite(channel)}
        >
          <path
            d="M20 4l4.9 10.6 11.6 1.3-8.6 7.9 2.4 11.4L20 29.4 9.7 35.2l2.4-11.4-8.6-7.9 11.6-1.3z"
            fill={starred ? '#F3EEDF' : 'none'}
            stroke="#F3EEDF"
            strokeWidth="3"
            strokeLinejoin="round"
          />
        </svg>
      ) : null}

      {entry ? (
        <Plate kind="group" name={entry.label} shown={plateOn('group')} still={still} onClick={() => ok('group')} />
      ) : null}
      {channel ? (
        <Plate
          kind="channel"
          name={channel.name}
          mark={{ name: channel.name, logo: channel.logo }}
          sub={programme || channel.remark}
          onAir={channelOnAir}
          counter={counter(channelIndex + 1, total)}
          shown={plateOn('channel')}
          still={still}
          pressed={col === 'channel' ? pressed : 0}
          onClick={() => ok('channel')}
        />
      ) : null}
      {channel && version && versionFacts ? (
        <Plate
          kind="version"
          name={version.label}
          figures={versionFacts.figures}
          figuresNote={versionFacts.figuresNote}
          onAir={versionOnAir}
          shown={plateOn('version')}
          still={still}
          pressed={col === 'version' ? pressed : 0}
          onClick={() => ok('version')}
        />
      ) : null}
      {channel ? (
        <Plate
          kind="star"
          name={starred ? liveCopy.starRemove : liveCopy.starAdd}
          starred={starred}
          shown={plateOn('star')}
          onClick={() => toggleFavorite(channel)}
        />
      ) : null}

      {onAirLive && !pictureHere ? (
        <PictureCard name={onAirLive.name} logo={onAirLive.logo} version={onAirLive.label} programme={cardProgramme} />
      ) : null}

      {focused && hints.length ? <HintRow hints={hints} left={1128} top={964} /> : null}
    </>
  )
}
