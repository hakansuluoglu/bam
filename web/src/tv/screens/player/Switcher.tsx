// The quick switcher (DESIGN.md 6.8): an opaque panel on the right with the channel drum of the
// list the channel came from, while the picture keeps playing beside it. Sol / Sağ change the
// group, Tamam (or a click) on another channel plays it (the switcher stays), Tamam on the channel
// that is on air turns the same drum into its versions. Closes on Geri or after 6 s without a key,
// the wheel, a click or the pointer moving over it.
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { api } from '../../../shared/api'
import { copy } from '../../../shared/copy'
import type { PlayerSnapshot } from '../../../shared/player'
import type { Channel, Variant } from '../../../shared/types'
import { player, useFontsReady, useKeys, type DrumRow, type Hint, type TvKeyEvent } from '../../app'
import { FAVORITES, RECENT, cachedGroups, groupRing, listFor, loadGroups, staleLists, updateChannelEverywhere, type RingEntry } from '../../player/lists'
import { Band, Drum, HintRow, Plate, toast, wheelNotches } from '../../ui'
import { playerCopy } from './copy'
import { versionFigures, versionOrder, versionRow } from './versions'

const IDLE_CLOSE_MS = 6000
const OUT_MS = 120
/** Rows a channel up / down key moves (keyCodes 33 / 34). */
const PAGE_ROWS = 5

interface SwitcherProps {
  snapshot: PlayerSnapshot
  /** The switcher asks to close (Geri on the channels, 6 s without a key); the screen unmounts it after the slide. */
  onClose: () => void
  /** false while it slides out: keys go back to the screen. */
  active: boolean
  /** The digit keys: play favourite number n. */
  onDigit: (n: number) => void
  /** Any key the switcher used: the screen keeps the banner up with it. */
  onKey: () => void
}

const HEAD_WIDTH = 400
/** The gap kept between the current group and a neighbour's name. */
const HEAD_GAP = 12
/** A neighbour's name narrower than this (with its triangle) is left out rather than cut to nothing. */
const SIDE_MIN = 64
/** The 9 px triangle and its gap, inside the name's box (padding). */
const SIDE_TRIANGLE = 24
/** DESIGN.md 6.8: a neighbour's name is at most 118 wide; its box adds the triangle. */
const SIDE_MAX = 118 + SIDE_TRIANGLE

let measureCanvas: HTMLCanvasElement | null = null

function textWidth(text: string, font: string): number {
  if (!measureCanvas) measureCanvas = document.createElement('canvas')
  const context = measureCanvas.getContext('2d')
  if (!context) return text.length * 17
  context.font = font
  return context.measureText(text).width
}

/** The header (DESIGN.md 6.8): the current group centred, its neighbours at the edges, as wide as the middle leaves them. */
function GroupHeader({ prev, current, next }: { prev: string; current: string; next: string }) {
  const fontsReady = useFontsReady()
  const width = Math.min(HEAD_WIDTH, Math.ceil(textWidth(current, `700 30px ${fontsReady ? 'Archivo' : 'sans-serif'}`)) + 2)
  const side = Math.min(SIDE_MAX, Math.floor((HEAD_WIDTH - width) / 2) - HEAD_GAP)
  return (
    <>
      {prev && side >= SIDE_MIN ? <span className="player-sw-side player-sw-prev" style={{ maxWidth: side }}>{prev}</span> : null}
      <b style={{ left: Math.floor((HEAD_WIDTH - width) / 2), width }}>{current}</b>
      {next && side >= SIDE_MIN ? <span className="player-sw-side player-sw-next" style={{ maxWidth: side }}>{next}</span> : null}
    </>
  )
}

function labelOf(channel: Channel, variantId: number | undefined): string {
  const v = channel.variants.filter((x) => x.id === variantId)[0]
  return v ? v.label : ''
}

export function Switcher({ snapshot, onClose, active, onDigit, onKey }: SwitcherProps) {
  const item = snapshot.item
  const onAirId = item && item.kind === 'live' ? item.id : ''
  const [key, setKey] = useState<string>(snapshot.groupId || FAVORITES)
  const list = listFor(key)
  useSyncExternalStore(list.subscribe, list.getVersion)
  const [index, setIndex] = useState<number>(() => {
    const known = list.indexOf(onAirId)
    return known >= 0 ? known : -1
  })
  const [ring, setRing] = useState<RingEntry[]>(() => groupRing(cachedGroups() || [], key))
  const [view, setView] = useState<'channels' | 'versions'>('channels')
  const [versionsOf, setVersionsOf] = useState<Channel | null>(null)
  const [versionIndex, setVersionIndex] = useState(0)
  const [still, setStill] = useState(false)
  const [pressed, setPressed] = useState(0)
  const idle = useRef<ReturnType<typeof setTimeout> | null>(null)
  /** The viewer moved since the list opened: a late answer does not move the drum back. */
  const moved = useRef(false)

  const restartIdle = () => {
    if (idle.current) clearTimeout(idle.current)
    idle.current = setTimeout(() => {
      idle.current = null
      onClose()
    }, IDLE_CLOSE_MS)
  }
  /** The viewer is still there: a key, the wheel, a click or the pointer moving over the panel. */
  const stillThere = () => {
    if (!active) return
    restartIdle()
    onKey()
  }
  // Only real pointer moves count: Chrome also sends mousemove when rows slide under a still pointer.
  const lastMove = useRef({ x: -1, y: -1 })
  const onPanelMove = (event: { screenX: number; screenY: number }) => {
    if (event.screenX === lastMove.current.x && event.screenY === lastMove.current.y) return
    lastMove.current = { x: event.screenX, y: event.screenY }
    stillThere()
  }
  useEffect(() => {
    if (active) restartIdle()
    else if (idle.current) clearTimeout(idle.current)
    return () => {
      if (idle.current) clearTimeout(idle.current)
    }
    // Only opening and closing restart the clock here; keys restart it in the handler.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active])

  useEffect(() => {
    loadGroups().then((groups) => setRing(groupRing(groups, key)), () => {})
  }, [key])

  // Find the channel on air in this list; until then the drum waits rather than showing the top.
  useEffect(() => {
    moved.current = false
    const known = list.indexOf(onAirId)
    if (known >= 0 && !list.stale) {
      setIndex(known)
      return
    }
    let alive = true
    list.find(onAirId).then((at) => {
      if (alive && !moved.current) setIndex(at >= 0 ? at : 0)
    })
    return () => {
      alive = false
    }
    // A new list (Sol / Sağ) looks for the channel on air once; following the channel is the viewer's job.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])

  useEffect(() => {
    if (index >= 0) void list.ensure(index)
  }, [list, index])

  const count = list.total >= 0 ? list.total : 0
  const focused = index >= 0 ? list.items[index] || null : null
  const focusedOnAir = !!focused && focused.id === onAirId

  const versions: Variant[] = versionsOf ? versionOrder(versionsOf.variants) : []
  const focusedVersion = view === 'versions' ? versions[versionIndex] || null : null

  const openVersions = (channel: Channel) => {
    const order = versionOrder(channel.variants)
    let at = 0
    for (let i = 0; i < order.length; i++) if (item && order[i].id === item.variantId) at = i
    setVersionsOf(channel)
    setVersionIndex(at)
    setView('versions')
    // Fresh figures and resting marks: the list's copy may be minutes old.
    api.channel(channel.id).then((fresh) => {
      setVersionsOf((current) => (current && current.id === fresh.id ? fresh : current))
    }, () => {})
  }

  const toggleFavorite = (channel: Channel) => {
    api.setFavorite('live', channel.id).then(
      (answer) => {
        updateChannelEverywhere(Object.assign({}, channel, { favorite: answer.on }))
        staleLists([FAVORITES])
        if (key === FAVORITES) void list.refresh()
        toast(answer.on ? copy.favoriteAdded(channel.name) : copy.favoriteRemoved(channel.name))
      },
      (error: Error) => toast(error.message),
    )
  }

  const move = (to: number, event: { repeat: number } | null) => {
    if (count <= 0) return
    const next = Math.max(0, Math.min(count - 1, to))
    moved.current = true
    setStill(!!event && event.repeat > 3)
    setIndex(next)
  }

  const moveVersion = (to: number, event: { repeat: number } | null) => {
    const next = Math.max(0, Math.min(versions.length - 1, to))
    setStill(!!event && event.repeat > 3)
    setVersionIndex(next)
  }

  const changeGroup = (step: number) => {
    let at = -1
    for (let i = 0; i < ring.length; i++) if (ring[i].key === key) at = i
    const target = ring[at + step]
    if (at < 0 || !target) return
    const next = listFor(target.key)
    const known = next.indexOf(onAirId)
    setStill(true)
    setIndex(known >= 0 ? known : next.total === 0 ? 0 : -1)
    setKey(target.key)
  }

  /** Tamam or a click on a version. The one already on air returns to the picture: a new start would only make it begin again. */
  const pickVersion = (channel: Channel, version: Variant) => {
    if (item && item.kind === 'live' && item.id === channel.id && item.variantId === version.id) {
      onClose()
      return
    }
    setPressed((n) => n + 1)
    player.playChannel(channel, { variantId: version.id, remember: true, groupId: key })
  }

  /** Tamam or a click on a channel: another one plays; the one on air shows its versions, or with only one returns to the picture. */
  const pickChannel = (channel: Channel) => {
    if (channel.id === onAirId) {
      if (channel.variants.length > 1) openVersions(channel)
      else onClose()
      return
    }
    setPressed((n) => n + 1)
    player.playChannel(channel, { groupId: key })
  }

  const ok = () => {
    if (view === 'versions') {
      if (versionsOf && focusedVersion) pickVersion(versionsOf, focusedVersion)
    } else if (focused) pickChannel(focused)
  }

  /** A click on the plate: Tamam, and the viewer is still there. */
  const clickPlate = () => {
    stillThere()
    ok()
  }

  /**
   * The wheel anywhere on the panel turns the drum (DESIGN.md 5.4) and keeps the switcher open. Over
   * the drum's rows the drum turns itself; this takes the rest (the plate on the band, the header).
   */
  const onPanelWheel = (event: { target: EventTarget; deltaX: number; deltaY: number; deltaMode: number }) => {
    const target = event.target as Element
    if (target.closest && target.closest('[data-drum]')) return
    const notches = wheelNotches(event)
    if (!notches) return
    stillThere()
    if (view === 'versions') moveVersion(versionIndex + notches * 3, { repeat: 9 })
    else move(index + notches * 3, { repeat: 9 })
  }

  const handle = (event: TvKeyEvent): boolean => {
    restartIdle()
    onKey()
    switch (event.key) {
      case 'up':
        if (view === 'versions') moveVersion(versionIndex - 1, event)
        else move(index - 1, event)
        return true
      case 'down':
        if (view === 'versions') moveVersion(versionIndex + 1, event)
        else move(index + 1, event)
        return true
      case 'pageUp':
        if (view === 'versions') moveVersion(versionIndex - PAGE_ROWS, null)
        else move(index - PAGE_ROWS, null)
        return true
      case 'pageDown':
        if (view === 'versions') moveVersion(versionIndex + PAGE_ROWS, null)
        else move(index + PAGE_ROWS, null)
        return true
      case 'left':
      case 'right':
        if (view === 'channels') changeGroup(event.key === 'left' ? -1 : 1)
        return true
      case 'ok':
        ok()
        return true
      case 'okLong':
        if (view === 'channels' && focused) toggleFavorite(focused)
        return true
      case 'back':
        if (view === 'versions') {
          setView('channels')
          setStill(true)
          return true
        }
        onClose()
        return true
      case 'digit':
        if (event.digit >= 1) onDigit(event.digit)
        return true
      default:
        // Every other key is the screen's; the switcher still counts it as the viewer being there.
        return false
    }
  }
  useKeys(handle, { longOk: true, active })

  // --- rows ---

  const channelRow = (i: number): DrumRow | null => {
    const c = list.items[i]
    if (!c) return null
    const onAir = c.id === onAirId
    const note = c.variants.length > 1 ? (onAir && item ? labelOf(c, item.variantId) : labelOf(c, c.preferred)) : ''
    return { key: c.id, label: c.name, note: note || undefined, lamp: onAir }
  }
  const versionRowAt = (i: number): DrumRow | null => {
    const v = versions[i]
    if (!v || !versionsOf || !item) return null
    return versionRow(v, versionsOf.id === item.id && v.id === item.variantId)
  }

  // --- the plate ---

  let plate = null
  if (view === 'versions' && versionsOf && focusedVersion) {
    const figures = versionFigures(focusedVersion)
    const onAir = !!item && versionsOf.id === item.id && focusedVersion.id === item.variantId
    plate = (
      <Plate
        kind="switcher"
        name={focusedVersion.label}
        mark={{ name: versionsOf.name, logo: versionsOf.logo }}
        onAir={onAir}
        sub={figures.left}
        counter={figures.right || undefined}
        still={still}
        pressed={pressed}
        onClick={clickPlate}
      />
    )
  } else if (view === 'channels' && focused) {
    const counter = focused.variants.length > 1 ? (focusedOnAir && item ? labelOf(focused, item.variantId) : labelOf(focused, focused.preferred)) : ''
    plate = (
      <Plate
        kind="switcher"
        name={focused.name}
        mark={{ name: focused.name, logo: focused.logo }}
        onAir={focusedOnAir}
        sub={focused.remark || undefined}
        counter={counter || undefined}
        still={still}
        pressed={pressed}
        onClick={clickPlate}
      />
    )
  }

  // --- header and hints ---

  let at = -1
  for (let i = 0; i < ring.length; i++) if (ring[i].key === key) at = i
  const current = at >= 0 ? ring[at] : null
  const prev = at > 0 ? ring[at - 1] : null
  const next = at >= 0 && at + 1 < ring.length ? ring[at + 1] : null

  const hints: Hint[] =
    view === 'versions'
      ? [{ cap: 'Tamam', text: playerCopy.open }, { cap: 'Geri', text: playerCopy.channels }]
      : focusedOnAir && focused && focused.variants.length < 2
        // One version: nothing to choose (DESIGN.md 6.4), so no "sürümler".
        ? [{ cap: 'Geri', text: playerCopy.close }]
        : [{ cap: 'Tamam', text: focusedOnAir ? playerCopy.versions : playerCopy.open }, { cap: 'Geri', text: playerCopy.close }]

  const empty = view === 'channels' && list.total === 0
  const emptyText = key === FAVORITES ? playerCopy.favoritesEmpty : key === RECENT ? playerCopy.recentEmpty : playerCopy.groupEmpty

  return (
    <div className={active ? 'player-sw' : 'player-sw player-sw--out'} data-switcher={view} data-group={key} onMouseMove={onPanelMove} onWheel={onPanelWheel}>
      <div className="player-sw-in">
        <div className="player-sw-panel" />
        <Band left={1376} width={544} />
        <div className="player-sw-head">
          {view === 'versions' && versionsOf ? (
            <GroupHeader prev="" current={versionsOf.name} next="" />
          ) : (
            <GroupHeader prev={prev ? prev.name : ''} current={current ? current.name : ''} next={next ? next.name : ''} />
          )}
        </div>
        {view === 'versions' ? (
          <div className="player-versions">
            <Drum
              kind="switcher"
              count={versions.length}
              row={versionRowAt}
              index={versionIndex}
              plateHere
              still={still}
              listKey={`v:${versionsOf ? versionsOf.id : ''}`}
              onPick={(i) => {
                stillThere()
                if (!versionsOf || !versions[i]) return
                moveVersion(i, null)
                pickVersion(versionsOf, versions[i])
              }}
              onTurn={(rows) => {
                stillThere()
                moveVersion(versionIndex + rows, { repeat: 9 })
              }}
            />
          </div>
        ) : index >= 0 ? (
          <Drum
            kind="switcher"
            count={count}
            row={channelRow}
            index={index}
            plateHere
            still={still}
            listKey={key}
            onPick={(i) => {
              stillThere()
              const channel = list.items[i]
              if (!channel) return
              move(i, null)
              pickChannel(channel)
            }}
            onTurn={(rows) => {
              stillThere()
              move(index + rows, { repeat: 9 })
            }}
          />
        ) : null}
        {empty ? <div className="player-sw-empty">{emptyText}</div> : null}
        {plate}
        <HintRow hints={hints} left={1424} top={964} />
      </div>
    </div>
  )
}

export const SWITCHER_OUT_MS = OUT_MS
