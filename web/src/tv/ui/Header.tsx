import { useEffect, useState } from 'react'
import { clock } from '../../shared/format'
import { useOnAir, useShell, type BrowseScreen, type HeaderProps } from '../app'
import { focusNav, focusScreen, openFromNav } from '../app/shell'
import { Lamp } from './Lamp'
import { pointerMoved } from './pointer'
import './header.css'

/**
 * Each item has a fixed x (DESIGN.md 4: from 455 with 52 between the items as drawn), so an item
 * turning bold never pushes its neighbours (DESIGN.md 11.12).
 */
export const NAV_ITEMS: Array<{ screen: BrowseScreen; label: string; x: number }> = [
  { screen: 'live', label: 'Canlı', x: 455 },
  { screen: 'films', label: 'Filmler', x: 576 },
  { screen: 'series', label: 'Diziler', x: 714 },
  { screen: 'search', label: 'Ara', x: 846 },
  { screen: 'settings', label: 'Ayarlar', x: 942 },
]

function Clock() {
  const [text, setText] = useState(clock())
  useEffect(() => {
    const timer = setInterval(() => setText(clock()), 5000)
    return () => clearInterval(timer)
  }, [])
  return <div className="hdr-clock">{text}</div>
}

/** The names the server gives a screen nobody named. */
const DEFAULT_NAMES: Record<string, string> = { tv: 'Televizyon', phone: 'Telefon', desktop: 'Bilgisayar' }

/**
 * The chip is right-aligned and grows towards the nav: a screen's own name is used only while the whole
 * chip stays this many letters long (measured at 1920: about 50 px short of the nav).
 */
const NAMED_CHIP_LETTERS = 44

/**
 * "{kanal} {sürüm} açık" on this screen, "{kanal} telefonda açık" when another screen has the connection;
 * a screen with a name of its own (an iPad, "Salon TV") is named when it fits: "{kanal} iPad ekranında açık".
 */
function OnAirChip() {
  const onAir = useOnAir()
  if (!onAir) return null
  const label = onAir.item.kind === 'live' && onAir.item.label && onAir.item.label !== 'Standart' ? ` ${onAir.item.label}` : ''
  const name = (onAir.device.name || '').trim()
  const namedPlace = ` ${name} ekranında`
  const named = name && name !== DEFAULT_NAMES[onAir.device.kind] && (onAir.item.name + label + namedPlace + ' açık').length <= NAMED_CHIP_LETTERS
  const kindPlace = onAir.device.kind === 'phone' ? ' telefonda' : onAir.device.kind === 'desktop' ? ' bilgisayarda' : ' televizyonda'
  const where = named ? namedPlace : kindPlace
  return (
    <div className="hdr-onair" data-onair={onAir.item.id}>
      <Lamp size={16} />
      <b>{onAir.item.name}</b>
      {onAir.here ? `${label} açık` : `${where} açık`}
    </div>
  )
}

/**
 * Wordmark, nav row, on-air chip, clock. The shell draws it on every browse screen. In pointer mode
 * the plate follows the pointer onto a nav item and a click opens that screen.
 */
export function Header({ current, focused }: HeaderProps) {
  const pointer = useShell().pointer
  return (
    <div className="hdr">
      <div className="hdr-wordmark">Bam</div>
      <div
        className="hdr-nav"
        onMouseLeave={pointer && focused ? () => focusScreen() : undefined}
      >
        {NAV_ITEMS.map((item) => {
          const cls = `hdr-item${item.screen === current ? ' hdr-item--here' : ''}${item.screen === focused ? ' hdr-item--focus' : ''}`
          return (
            <span
              className={cls}
              key={item.screen}
              data-nav={item.screen}
              style={{ left: item.x - 455 }}
              onMouseMove={(event) => {
                if (pointerMoved(event) && pointer && item.screen !== focused) focusNav(item.screen, true)
              }}
              onClick={() => openFromNav(item.screen)}
            >
              {item.label}
            </span>
          )
        })}
      </div>
      <OnAirChip />
      <Clock />
    </div>
  )
}
