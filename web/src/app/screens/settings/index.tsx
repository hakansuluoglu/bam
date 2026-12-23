// Ayarlar (/ayarlar): the household's settings and the facts behind them. The playlist link is
// never shown, only the server's description of it; replacing it and installing the television
// happen on the setup page, which owns those fields. Rows follow the phone kit (DESIGN.md 6.14):
// 60 high, a 1 px bant rule, a label over its value at the left, the action at the right.
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { accountStatusText, dayDate, daysUntil, sourceText, whenText } from '../../../shared/source'
import { saveServerSettings } from '../../../shared/settings'
import type { Device, TvInfo } from '../../../shared/types'
import { api, itemTitle, nav, reloadStatus, session, toast, useSession, useStatus, type AppScreenProps } from '../../core'
import { Button, ChevronLeftGlyph, Lamp, ListHead } from '../../ui'
import { text } from './text'
import './settings.css'

/** Opens the setup page at one of its steps. */
function openSetup(step: 'baglanti' | 'televizyon'): void {
  nav.go('setup', { adim: step })
}

/** A setting or a fact: a small label over its value, and at most one action. */
function Row({ label, value, action, children }: { label: string; value: ReactNode; action?: ReactNode; children?: ReactNode }) {
  return (
    <div className="settings-row">
      <div className="settings-row-line">
        <div className="settings-fact">
          <span className="settings-label">{label}</span>
          <span className="settings-value">{value}</span>
        </div>
        {action ? <div className="settings-act">{action}</div> : null}
      </div>
      {children}
    </div>
  )
}

/** The next cushion on a grid of five seconds, from any value the server holds. */
function stepCushion(value: number, up: boolean): number {
  const next = up ? Math.floor(value / 5) * 5 + 5 : Math.ceil(value / 5) * 5 - 5
  return Math.max(0, Math.min(30, next))
}

function Cushion({ saved }: { saved: number }) {
  const [value, setValue] = useState(saved)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pending = useRef(false)
  // Follows the server when another screen changes it, unless a change made here is still on its way.
  useEffect(() => {
    if (!pending.current) setValue(saved)
  }, [saved])
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current)
    },
    [],
  )
  const change = (up: boolean) => {
    const next = stepCushion(value, up)
    if (next === value) return
    setValue(next)
    pending.current = true
    // Several taps in a row are one change for the server.
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      timer.current = null
      saveServerSettings({ cushionSeconds: next }).then(
        (settings) => {
          pending.current = false
          toast(text.cushionSaved(settings.cushionSeconds))
          void reloadStatus()
        },
        (error: Error) => {
          pending.current = false
          setValue(saved)
          toast(error.message)
        },
      )
    }, 600)
  }
  return (
    <div className="settings-row">
      <div className="settings-row-line">
        <div className="settings-fact">
          <span className="settings-label">{text.cushion}</span>
          <span className="settings-value" aria-live="polite">
            {text.cushionValue(value)}
          </span>
        </div>
        <div className="settings-act settings-pair">
          <button type="button" className="settings-key" aria-label={text.less} disabled={value <= 0} onClick={() => change(false)}>
            <svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true">
              <path d="M5 11h12" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" />
            </svg>
          </button>
          <button type="button" className="settings-key" aria-label={text.more} disabled={value >= 30} onClick={() => change(true)}>
            <svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true">
              <path d="M5 11h12M11 5v12" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" />
            </svg>
          </button>
        </div>
      </div>
      <p className="settings-sentence">{text.cushionSentence(value)}</p>
    </div>
  )
}

function HiddenGroups({ saved }: { saved: boolean }) {
  const [on, setOn] = useState(saved)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!busy) setOn(saved)
  }, [saved, busy])
  const toggle = () => {
    if (busy) return
    const next = !on
    setOn(next)
    setBusy(true)
    saveServerSettings({ showHidden: next }).then(
      (settings) => {
        setBusy(false)
        setOn(settings.showHidden)
        toast(settings.showHidden ? text.hiddenSavedOn : text.hiddenSavedOff)
        void reloadStatus()
      },
      (error: Error) => {
        setBusy(false)
        setOn(!next)
        toast(error.message)
      },
    )
  }
  return (
    <Row
      label={text.hidden}
      value={on ? text.hiddenOn : text.hiddenOff}
      action={
        <Button kind="line" busy={busy} onClick={toggle} label={on ? text.hideLabel : text.showLabel}>
          {on ? text.hide : text.show}
        </Button>
      }
    />
  )
}

function ListSection() {
  const status = useStatus()
  const [syncing, setSyncing] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  if (!status) return null
  const sync = () => {
    setSyncing(true)
    setProblem(null)
    api.sync().then(
      (result) => {
        setSyncing(false)
        toast(text.synced(result.counts))
        void reloadStatus()
      },
      (error: Error) => {
        setSyncing(false)
        setProblem(error.message)
      },
    )
  }
  const running = syncing || status.sync.running
  const last = status.sync.lastAt ? whenText(status.sync.lastAt) : text.never
  return (
    <section className="settings-section" aria-labelledby="settings-list">
      <ListHead id="settings-list">{text.list}</ListHead>
      <Row
        label={text.source}
        value={sourceText(status.source)}
        action={
          <Button kind="line" onClick={() => openSetup('baglanti')}>
            {text.change}
          </Button>
        }
      />
      <Row label={text.contents} value={text.counts(status.counts)} />
      <Row
        label={text.lastSync}
        value={running ? text.syncing : last}
        action={
          <Button kind="line" busy={running} onClick={sync}>
            {running ? text.syncing : text.sync}
          </Button>
        }
      >
        <p className={problem ? 'settings-sentence settings-sentence--say' : 'settings-sentence'} aria-live="polite">
          {problem || (status.sync.error ? text.syncFailedBefore : text.autoSync)}
        </p>
      </Row>
    </section>
  )
}

function AccountSection() {
  const status = useStatus()
  if (!status) return null
  const account = status.account
  return (
    <section className="settings-section" aria-labelledby="settings-account">
      <ListHead id="settings-account">{text.account}</ListHead>
      {account ? (
        <>
          <Row
            label={text.expires}
            value={
              !account.expiresAt
                ? text.noExpiry
                : account.expiresAt < Date.now()
                  ? text.expired(dayDate(account.expiresAt))
                  : text.expiresOn(dayDate(account.expiresAt), daysUntil(account.expiresAt))
            }
          />
          <Row label={text.limit} value={text.limitValue(account.maxConnections || 1)} />
          <Row label={text.state} value={accountStatusText(account)} />
        </>
      ) : (
        <Row label={text.plainList} value={text.plainListValue} />
      )}
    </section>
  )
}

function TvSection() {
  const [tv, setTv] = useState<TvInfo | null>(null)
  const [renewing, setRenewing] = useState(false)
  useEffect(() => {
    let live = true
    api.tv().then(
      (info) => {
        if (live) setTv(info)
      },
      () => {},
    )
    return () => {
      live = false
    }
  }, [])
  if (!tv) return null
  const installed = tv.installed
  const renew = () => {
    setRenewing(true)
    api.tvRenew().then(
      (info) => {
        setRenewing(false)
        setTv((prev) => Object.assign({}, info, { addresses: prev ? prev.addresses : [] }))
        const renewal = info.installed ? info.installed.renewal : null
        toast(renewal && renewal.error ? renewal.error : text.renewed(renewal ? renewal.hoursLeft : null))
      },
      (error: Error) => {
        setRenewing(false)
        toast(error.message)
      },
    )
  }
  // GET /api/tv `app` (docs/api.md): "missing" = the set answers but Bam is no longer on it.
  const gone = (tv as TvInfo & { app?: string }).app === 'missing'
  let body: ReactNode
  if (installed && gone) {
    body = (
      <Row
        label={text.tvGone}
        value={text.tvGoneSub}
        action={
          <Button kind="line" onClick={() => openSetup('televizyon')}>
            {text.install}
          </Button>
        }
      />
    )
  } else if (installed) {
    const renewal = installed.renewal
    const sub = !renewal
      ? text.tvNoRenewal(installed.host)
      : renewal.error
        ? renewal.error
        : typeof renewal.hoursLeft === 'number'
          ? text.tvHours(installed.host, renewal.hoursLeft)
          : text.tvDaily(installed.host)
    body = (
      <>
        <Row
          label={text.tvInstalled}
          value={sub}
          action={
            renewal ? (
              <Button kind="line" busy={renewing} onClick={renew}>
                {renewing ? text.renewing : text.renew}
              </Button>
            ) : undefined
          }
        />
        <Row
          label={text.tvReinstall}
          value={text.tvReinstallSub}
          action={
            <Button kind="line" onClick={() => openSetup('televizyon')}>
              {text.open}
            </Button>
          }
        />
      </>
    )
  } else if (tv.toolsAvailable) {
    body = (
      <Row
        label={text.tvMissing}
        value={text.tvMissingSub}
        action={
          <Button kind="line" onClick={() => openSetup('televizyon')}>
            {text.install}
          </Button>
        }
      />
    )
  } else {
    body = <Row label={text.tvNoTools} value={text.tvNoToolsSub} />
  }
  return (
    <section className="settings-section" aria-labelledby="settings-tv">
      <ListHead id="settings-tv">{text.tv}</ListHead>
      {body}
    </section>
  )
}

function deviceLine(device: Device, selfId: string | null): string {
  const kind = text.kind[device.kind] || device.kind
  // A screen nobody named is called by its kind already; saying it twice reads as a stutter.
  const parts = device.name === kind ? [] : [kind]
  if (device.id === selfId) parts.push(text.self)
  parts.push(device.online ? text.online : text.seen(whenText(device.seenAt)))
  const line = parts.join(', ')
  return line.charAt(0).toLocaleUpperCase('tr') + line.slice(1)
}

function DevicesSection({ rename }: { rename: string | null }) {
  const state = useSession()
  const selfId = state.device ? state.device.id : null
  const devices = state.devices
  return (
    <section className="settings-section" aria-labelledby="settings-devices">
      <ListHead id="settings-devices">{text.devices}</ListHead>
      {devices.length ? (
        devices.map((device) => {
          const playing =
            device.online && device.state && device.state.item && (device.state.status === 'playing' || device.state.status === 'buffering' || device.state.status === 'paused')
              ? device.state.item
              : null
          const name = device.id === selfId && rename ? rename : device.name
          return (
            <div className="settings-row" key={device.id}>
              <div className="settings-row-line">
                <div className="settings-fact">
                  <span className="settings-value settings-value--name">{name}</span>
                  <span className="settings-sub">{deviceLine(device, selfId)}</span>
                  {playing ? (
                    <span className="settings-onair">
                      <Lamp />
                      {text.onAir(itemTitle(playing))}
                    </span>
                  ) : null}
                </div>
              </div>
            </div>
          )
        })
      ) : (
        <p className="settings-sentence">{text.noDevices}</p>
      )}
    </section>
  )
}

function NameSection({ onSaved }: { onSaved: (name: string) => void }) {
  const state = useSession()
  const current = state.device ? state.device.name : ''
  const [name, setName] = useState(current)
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(current)
  // The field starts from the server's name once registration has answered.
  useEffect(() => {
    if (current && !saved) {
      setName(current)
      setSaved(current)
    }
  }, [current, saved])
  const trimmed = name.trim()
  const unchanged = !trimmed || trimmed === saved
  const save = () => {
    const id = session.deviceId()
    if (unchanged || busy || !id) return
    setBusy(true)
    api.registerDevice({ id, kind: session.kind, name: trimmed }).then(
      (result) => {
        setBusy(false)
        setSaved(result.device.name)
        setName(result.device.name)
        onSaved(result.device.name)
        toast(text.nameSaved(result.device.name))
        // The session re-reads this device and the list, so the new name stays when Ayarlar is
        // opened again and every part of this app says it.
        Promise.resolve(session.refresh()).catch(() => {})
      },
      (error: Error) => {
        setBusy(false)
        toast(error.message)
      },
    )
  }
  return (
    <section className="settings-section" aria-labelledby="settings-name">
      <ListHead id="settings-name">{text.name}</ListHead>
      <form
        className="settings-name"
        onSubmit={(event) => {
          event.preventDefault()
          save()
        }}
      >
        <input
          className="settings-input"
          type="text"
          maxLength={40}
          autoComplete="off"
          aria-label={text.nameLabel}
          value={name}
          onChange={(event) => setName(event.target.value)}
          enterKeyHint="done"
        />
        <button type="submit" className="ui-btn ui-btn--line settings-save" disabled={unchanged} aria-busy={busy ? true : undefined}>
          {text.save}
        </button>
      </form>
      <p className="settings-sentence">{text.nameNote}</p>
    </section>
  )
}

function ServerSection() {
  const status = useStatus()
  if (!status) return null
  const addresses = status.addresses.length ? status.addresses : [location.origin]
  const canCopy = typeof navigator !== 'undefined' && !!navigator.clipboard && typeof navigator.clipboard.writeText === 'function'
  return (
    <section className="settings-section" aria-labelledby="settings-server">
      <ListHead id="settings-server">{text.server}</ListHead>
      {addresses.map((address, i) => (
        <Row
          key={address}
          label={!status.addresses.length ? text.addressHere : i === 0 ? text.addressBest : text.addressOther}
          value={address}
          action={
            canCopy ? (
              <Button
                kind="line"
                onClick={() => {
                  navigator.clipboard.writeText(address).then(
                    () => toast(text.copied),
                    () => {},
                  )
                }}
              >
                {text.copy}
              </Button>
            ) : undefined
          }
        />
      ))}
      <p className="settings-sentence settings-version">{text.version(status.version)}</p>
    </section>
  )
}

export function SettingsScreen(_props: AppScreenProps<'settings'>) {
  const status = useStatus()
  const [rename, setRename] = useState<string | null>(null)
  useEffect(() => {
    const before = document.title
    document.title = 'Bam, ayarlar'
    return () => {
      document.title = before
    }
  }, [])
  if (!status) return null
  return (
    <div className="settings">
      <div className="settings-head">
        <button type="button" className="settings-back" aria-label={text.back} onClick={() => nav.back()}>
          <ChevronLeftGlyph />
        </button>
        <h1 className="settings-title">{text.title}</h1>
      </div>
      <ListSection />
      <AccountSection />
      <section className="settings-section" aria-labelledby="settings-live">
        <ListHead id="settings-live">{text.live}</ListHead>
        <Cushion saved={status.settings.cushionSeconds} />
        <HiddenGroups saved={status.settings.showHidden} />
      </section>
      <TvSection />
      <DevicesSection rename={rename} />
      <NameSection onSaved={setRename} />
      <ServerSection />
    </div>
  )
}
