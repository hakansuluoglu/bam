// The television's settings screen (Ayarlar). Rows turn through the band like the live screen's
// channels, grouped into sections named in a column on the left; the row on the band is the plate,
// with its label and its value on one line. Sol and Sağ change a value that has arrows beside it,
// Tamam acts (switches a value, refreshes the list, opens setup). Read-only facts for support sit at
// the end, so the things a household changes come first; the ones only a helper reads (the LG app,
// the player that opened the last channel, the browser) are one level down, behind Tamam on
// "Ayrıntılar", and Geri closes that level.
//
// The household settings belong to the server and are the same on every screen; the two settings of
// this television stay in this browser. The screen keeps its own copy of the status, so a value
// shows at once; after a save the shell's copy is read again for every other screen.
import { useEffect, useRef, useState } from 'react'
import { copy } from '../../../shared/copy'
import { env } from '../../../shared/env'
import { mseAllowed, playbackDiagnostics, setNativeTransport, type NativeTransport } from '../../../shared/playback-diagnostics'
import { reachability } from '../../../shared/reachable'
import { localSettings, saveLocalSettings, saveServerSettings, type LocalSettings } from '../../../shared/settings'
import type { ServerSettings, Status, TvInfo } from '../../../shared/types'
import {
  api, nav, reloadStatus, session, useFontsReady, useKeys, usePlayer, useScreenFocused, useServerEvent, useShell, useStatus, useStore,
  type DrumRow, type Hint, type ScreenProps,
} from '../../app'
import { Band, Drum, HintRow, toast, useRowPlate } from '../../ui'
import { longDate, refreshReason, settingsCopy, whenText } from './copy'
import { lineStep } from './fit'
import { lastEngine } from './lastEngine'
import './settings.css'

type SectionId = keyof typeof settingsCopy.sections

interface Row {
  key: string
  section: SectionId
  label: string
  /** On the plate after the label, and as the row's note. */
  value: string
  sub?: string
  /** One or two lines on the band to the right of the plate. */
  explain?: string[]
  /** A value Sol and Sağ step through (never wrapping); Tamam goes to the next one. */
  choice?: { at: number; count: number; pick: (at: number) => void }
  ok?: () => void
  hints: Hint[]
}

/** Width of the two arrows beside a value that Sol and Sağ change (settings.css). */
const ARROWS = 56
const CUSHION_MAX = 30
/** Sol / Sağ on the cushion are saved once the presses stop. */
const CUSHION_SAVE_MS = 600
/** While a refresh someone else started runs, the status is read this often. */
const POLL_TICKS = 2
const PRESS_MS = 90
const BAND_CENTRE = 560
const EXPLAIN_LINE = 38

/** The row the screen was left on, for the app's life. */
let lastKey = ''

/** The player's rule for mpegts.js (Chromium 68 or newer on a television): the choice is not offered where it cannot play. */
function clamp(n: number, low: number, high: number): number {
  return n < low ? low : n > high ? high : n
}

function bare(address: string): string {
  return address.replace(/^https?:\/\//, '').replace(/\/+$/, '')
}

export function SettingsScreen({ params }: ScreenProps<'settings'>) {
  const focused = useScreenFocused()
  const shell = useShell()
  const rowPlate = useRowPlate()
  const fontsReady = useFontsReady()
  const snapshot = usePlayer()
  const local = useStore(localSettings)
  const diag = useStore(playbackDiagnostics)
  const reach = reachability(session)
  const lost = useStore(reach.lost)

  // The shell's status draws the first frame; the screen's own read replaces it.
  const boot = useStatus()
  const [status, setStatus] = useState<Status | null>(boot)
  const [tv, setTv] = useState<TvInfo | null>(null)
  /** Household settings changed here and not yet confirmed by the server. */
  const [draft, setDraft] = useState<Partial<ServerSettings>>({})
  /** When this screen asked for a refresh, or first saw one running; 0: none. */
  const [syncSince, setSyncSince] = useState(0)
  const [syncError, setSyncError] = useState<string | null>(null)
  const [now, setNow] = useState(Date.now())
  const [index, setIndex] = useState(0)
  /** The level of facts for support is open (Tamam on "Ayrıntılar"; Geri closes it). */
  const [details, setDetails] = useState(false)
  const [still, setStill] = useState(true)
  const [pressed, setPressed] = useState(0)
  const alive = useRef(true)
  const pending = useRef<{ patch: Partial<ServerSettings>; timer: ReturnType<typeof setTimeout> | null }>({ patch: {}, timer: null })
  /** The row to land on once the rows are known: a section asked for, or the row left last time. */
  const wanted = useRef<string>(params.section ? `section:${params.section}` : lastKey)
  const pointed = useRef<number | null>(null)
  /** true while this screen's own refresh request is out. */
  const asked = useRef(false)

  // --- the server's facts ------------------------------------------------------------------------

  const readStatus = () => {
    api.status().then(
      (next) => {
        if (alive.current) setStatus(next)
      },
      () => {
        // The lost-connection state speaks for an unreachable server; the last status stays.
      },
    )
  }

  useEffect(() => {
    alive.current = true
    readStatus()
    // Only the read: renewing, scanning or installing is the phone's setup page's business.
    api.tv().then(
      (info) => {
        if (alive.current) setTv(info)
      },
      () => {},
    )
    return () => {
      alive.current = false
      // A change still waiting for its debounce is sent anyway: leaving must not undo it.
      const p = pending.current
      if (p.timer) {
        clearTimeout(p.timer)
        p.timer = null
        void saveServerSettings(p.patch).catch(() => {})
      }
    }
    // Once per visit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useServerEvent('catalog', readStatus)

  const running = syncSince > 0 || !!(status && status.sync.running)

  // While a refresh runs: a clock for its seconds, and polls for one this screen did not start.
  useEffect(() => {
    if (!running) return
    if (!syncSince) setSyncSince(Date.now())
    let ticks = 0
    const timer = setInterval(() => {
      setNow(Date.now())
      ticks += 1
      if (!asked.current && ticks % POLL_TICKS === 0) readStatus()
    }, 1000)
    return () => clearInterval(timer)
    // The interval lives as long as the refresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [running])

  // A refresh another screen started ends without an answer here: the status says so.
  useEffect(() => {
    if (syncSince && !asked.current && status && !status.sync.running) setSyncSince(0)
  }, [status, syncSince])

  const refresh = () => {
    if (running) return
    asked.current = true
    setSyncError(null)
    setSyncSince(Date.now())
    setNow(Date.now())
    api.sync().then(
      (result) => {
        asked.current = false
        if (!alive.current) return
        setSyncSince(0)
        setStatus((s) => (s ? { ...s, counts: result.counts, sync: result.sync } : s))
        toast(settingsCopy.done(result.counts.channels, result.counts.movies, result.counts.series))
        readStatus()
      },
      (e: Error) => {
        asked.current = false
        if (!alive.current) return
        setSyncSince(0)
        setSyncError(refreshReason(e.message || ''))
        readStatus()
      },
    )
  }

  // --- changing settings -------------------------------------------------------------------------

  const saveNow = () => {
    const p = pending.current
    p.timer = null
    const patch = p.patch
    p.patch = {}
    saveServerSettings(patch).then(
      (settings) => {
        // The shell's status follows, so every screen reading useStatus() sees the change.
        reloadStatus()
        if (!alive.current) return
        setStatus((s) => (s ? { ...s, settings } : s))
        setDraft((d) => {
          const next: Partial<ServerSettings> = { ...d }
          if (next.cushionSeconds === settings.cushionSeconds) delete next.cushionSeconds
          if (next.showHidden === settings.showHidden) delete next.showHidden
          return next
        })
      },
      (e: Error) => {
        if (!alive.current) return
        setDraft({})
        toast(settingsCopy.saveFailed(e.message))
      },
    )
  }

  const changeServer = (patch: Partial<ServerSettings>, delay: number) => {
    setDraft((d) => ({ ...d, ...patch }))
    const p = pending.current
    p.patch = { ...p.patch, ...patch }
    if (p.timer) clearTimeout(p.timer)
    p.timer = setTimeout(saveNow, delay)
  }

  // --- the rows ----------------------------------------------------------------------------------

  const rows: Row[] = []
  const settings: ServerSettings | null = status ? { ...status.settings, ...draft } : null

  if (settings) {
    const cushion = settings.cushionSeconds
    rows.push({
      key: 'cushion',
      section: 'play',
      label: settingsCopy.cushion,
      value: settingsCopy.seconds(cushion),
      sub: settingsCopy.cushionSub,
      explain: settingsCopy.cushionExplain,
      choice: { at: cushion, count: CUSHION_MAX + 1, pick: (at) => changeServer({ cushionSeconds: at }, CUSHION_SAVE_MS) },
      hints: [{ cap: 'Sol', text: settingsCopy.hints.less }, { cap: 'Sağ', text: settingsCopy.hints.more }],
    })
    const shown = settings.showHidden
    rows.push({
      key: 'adult',
      section: 'play',
      label: settingsCopy.adult,
      value: shown ? settingsCopy.adultShown : settingsCopy.adultHidden,
      sub: settingsCopy.adultSub,
      explain: settingsCopy.adultExplain,
      choice: { at: shown ? 1 : 0, count: 2, pick: (at) => changeServer({ showHidden: at === 1 }, 0) },
      hints: [{ cap: 'Tamam', text: settingsCopy.hints.change }],
    })
  }

  const engines: LocalSettings['engine'][] = mseAllowed() || local.engine === 'mse' ? ['auto', 'native', 'mse'] : ['auto', 'native']
  const forced = env.forcedEngine()
  rows.push({
    key: 'engine',
    section: 'tv',
    label: settingsCopy.engine,
    value: settingsCopy.engines[local.engine],
    sub: forced ? settingsCopy.engineForced[forced] : settingsCopy.tvSub,
    explain: settingsCopy.engineExplain[local.engine],
    choice: { at: Math.max(0, engines.indexOf(local.engine)), count: engines.length, pick: (at) => saveLocalSettings({ engine: engines[at] }) },
    hints: [{ cap: 'Tamam', text: settingsCopy.hints.change }],
  })
  // The webOS 26 transport for the television's own player (SYNTHESIS 2.2): only where it applies.
  if (env.webos && (env.chromium || 0) >= 132) {
    const transports: NativeTransport[] = ['uri', 'plex']
    rows.push({
      key: 'transport',
      section: 'tv',
      label: settingsCopy.transport,
      value: settingsCopy.transports[diag.transport],
      sub: settingsCopy.tvSub,
      explain: settingsCopy.transportExplain,
      choice: { at: transports.indexOf(diag.transport), count: 2, pick: (at) => setNativeTransport(transports[at]) },
      hints: [{ cap: 'Tamam', text: settingsCopy.hints.change }],
    })
  }
  // DESIGN.md 12: the picture-window build ships only after it has passed on the set. The row is
  // there only for a television where it was switched on by hand, so it can be switched off.
  if (local.pictureWindow) rows.push({
    key: 'picture',
    section: 'tv',
    label: settingsCopy.picture,
    value: local.pictureWindow ? settingsCopy.pictures.window : settingsCopy.pictures.card,
    sub: settingsCopy.tvSub,
    explain: settingsCopy.pictureExplain,
    choice: { at: local.pictureWindow ? 1 : 0, count: 2, pick: (at) => saveLocalSettings({ pictureWindow: at === 1 }) },
    hints: [{ cap: 'Tamam', text: settingsCopy.hints.change }],
  })

  if (status) {
    const c = status.counts
    const lastAt = status.sync.lastAt
    // The server's own error text is not written for the household; a request of this screen's is.
    const failed = syncError || (status.sync.error ? settingsCopy.refreshFailed : null)
    const seconds = syncSince ? Math.max(0, Math.round((now - syncSince) / 1000)) : 0
    rows.push({
      key: 'refresh',
      section: 'list',
      label: settingsCopy.refresh,
      value: running ? settingsCopy.refreshing : lastAt ? whenText(lastAt, now) : settingsCopy.neverSynced,
      sub: running ? settingsCopy.elapsed(seconds) : failed || settingsCopy.catalogCounts(c.channels, c.movies, c.series),
      explain: settingsCopy.refreshExplain,
      ok: refresh,
      hints: running ? [] : [{ cap: 'Tamam', text: settingsCopy.hints.refresh }],
    })
    rows.push({
      key: 'link',
      section: 'list',
      label: settingsCopy.link,
      value: '',
      sub: settingsCopy.linkSub,
      explain: settingsCopy.linkExplain,
      ok: () => nav.go('setup'),
      hints: [{ cap: 'Tamam', text: settingsCopy.hints.change }],
    })

    const account = status.account
    if (account) {
      const state = settingsCopy.accountStates[String(account.status || '').toLowerCase()] || account.status
      if (state) rows.push({ key: 'account', section: 'account', label: settingsCopy.accountState, value: state, hints: [] })
      const days = account.expiresAt ? Math.ceil((account.expiresAt - now) / 86400000) : 0
      rows.push({
        key: 'expiry',
        section: 'account',
        label: settingsCopy.expiry,
        value: account.expiresAt ? longDate(account.expiresAt) : settingsCopy.expiryNever,
        sub: account.expiresAt ? settingsCopy.daysLeft(days) : undefined,
        hints: [],
      })
      const max = Math.max(1, account.maxConnections || 1)
      rows.push({
        key: 'limit',
        section: 'account',
        label: settingsCopy.limit,
        value: settingsCopy.screens(max),
        explain: settingsCopy.limitExplain(max),
        hints: [],
      })
    }

    const home = status.addresses && status.addresses[0] ? bare(status.addresses[0]) : ''
    rows.push({
      key: 'server',
      section: 'support',
      label: settingsCopy.server,
      value: location.host,
      sub: home && home !== location.host ? settingsCopy.serverHome(home) : undefined,
      hints: [],
    })
    rows.push({ key: 'app', section: 'support', label: settingsCopy.app, value: status.version || settingsCopy.unknown, hints: [] })
  }

  // The facts only support asks for: one level down, opened with Tamam on the last row.
  const inner: Row[] = []
  const back: Hint[] = [{ cap: 'Geri', text: settingsCopy.hints.back }]
  const shellVersion = env.query('shell')
  const offered = tv && tv.shellVersion ? tv.shellVersion : ''
  inner.push({
    key: 'shell',
    section: 'details',
    label: settingsCopy.shell,
    value: shellVersion || settingsCopy.shellNone,
    sub: !shellVersion ? settingsCopy.shellBrowser : offered && offered !== shellVersion ? settingsCopy.shellNewer(offered) : settingsCopy.shellApp,
    hints: back,
  })
  const before = lastEngine()
  inner.push({
    key: 'playing',
    section: 'details',
    label: settingsCopy.playing,
    value: snapshot.engine
      ? settingsCopy.playingEngines[snapshot.engine]
      : before ? settingsCopy.playingEngines[before.engine] : settingsCopy.playingNone,
    sub: snapshot.engine && snapshot.item
      ? settingsCopy.playingNow(snapshot.item.name)
      : before ? settingsCopy.playedLast(before.name) : undefined,
    hints: back,
  })
  inner.push({
    key: 'browser',
    section: 'details',
    label: settingsCopy.browser,
    value: env.chromium ? settingsCopy.chromium(env.chromium) : settingsCopy.unknown,
    sub: env.webos ? settingsCopy.onWebos : settingsCopy.onDesktop,
    hints: back,
  })

  const installed = tv ? tv.installed : null
  if (installed) {
    const renewal = installed.renewal
    if (!renewal) {
      rows.push({ key: 'dev', section: 'support', label: settingsCopy.devMode, value: settingsCopy.devNoRenewal, explain: settingsCopy.devNoRenewalExplain, hints: [] })
    } else {
      // hoursLeft is what LG said at the last renewal; the time since then is taken off.
      const left = typeof renewal.hoursLeft === 'number'
        ? Math.max(0, Math.floor(renewal.hoursLeft - (now - (renewal.at || now)) / 3600000))
        : null
      rows.push({
        key: 'dev',
        section: 'support',
        label: settingsCopy.devMode,
        value: left === null ? settingsCopy.unknown : settingsCopy.hours(left),
        sub: renewal.error || settingsCopy.devRenewing,
        explain: settingsCopy.devExplain,
        hints: [],
      })
    }
  }

  const openDetails = () => {
    setDetails(true)
    setStill(true)
    setIndex(0)
  }
  rows.push({
    key: 'details',
    section: 'support',
    label: settingsCopy.details,
    value: '',
    explain: settingsCopy.detailsExplain,
    ok: openDetails,
    hints: [{ cap: 'Tamam', text: settingsCopy.hints.show }],
  })

  const closeDetails = () => {
    setDetails(false)
    setStill(true)
    setIndex(rows.length - 1)
  }

  const list = details ? inner : rows
  const count = list.length
  const row: Row | undefined = list[clamp(index, 0, count - 1)]

  // Land on the wanted row once it exists (the account rows come with the status).
  useEffect(() => {
    const want = wanted.current
    if (!want) return
    const at = want.indexOf('section:') === 0
      ? list.map((r) => r.section as string).indexOf(want.slice(8))
      : list.map((r) => r.key).indexOf(want)
    if (at >= 0) {
      wanted.current = ''
      setStill(true)
      setIndex(at)
    } else if (status) {
      wanted.current = ''
    }
  })

  useEffect(() => {
    if (index > count - 1) setIndex(count - 1)
  }, [index, count])

  const rowKey = row ? row.key : ''
  useEffect(() => {
    // The level of facts is closed on every visit: coming back lands on its row.
    if (rowKey && !wanted.current) lastKey = details ? 'details' : rowKey
  }, [rowKey, details])

  // --- keys ----------------------------------------------------------------------------------------

  const moveTo = (next: number, held: boolean) => {
    setStill(held)
    setIndex(clamp(next, 0, count - 1))
  }

  const step = (r: Row, by: number): boolean => {
    const choice = r.choice
    if (!choice) return false
    const next = choice.at + by
    if (next >= 0 && next < choice.count) choice.pick(next)
    return true
  }

  const act = (r: Row) => {
    if (r.ok) {
      setPressed((n) => n + 1)
      setTimeout(r.ok, PRESS_MS)
      return
    }
    // Tamam on a value with arrows goes to the next one, so a switch of two flips. The cushion has Sol and Sağ.
    if (r.choice && r.key !== 'cushion') {
      setPressed((n) => n + 1)
      r.choice.pick(r.choice.at + 1 < r.choice.count ? r.choice.at + 1 : 0)
    }
  }

  useKeys(
    (event) => {
      if (!row) return false
      switch (event.key) {
        case 'down':
          if (index < count - 1) moveTo(index + 1, event.repeat > 0)
          return true
        case 'up':
          if (index > 0) moveTo(index - 1, event.repeat > 0)
          return true
        case 'pageDown':
          moveTo(index + 5, true)
          return true
        case 'pageUp':
          moveTo(index - 5, true)
          return true
        case 'left':
          return step(row, -1)
        case 'right':
          return step(row, 1)
        case 'ok':
          act(row)
          return true
        case 'back':
          if (!details) return false
          closeDetails()
          return true
        default:
          return false
      }
    },
    { active: !lost },
  )

  // Leaving pointer mode puts the last pointed row on the band.
  useEffect(() => {
    if (!shell.pointer && pointed.current !== null) {
      moveTo(pointed.current, true)
      pointed.current = null
    }
    // Only the end of pointer mode matters here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shell.pointer])

  // --- the server out of reach --------------------------------------------------------------------

  useKeys(
    (event) => {
      if (event.key === 'ok') {
        reach.retry()
        readStatus()
        return true
      }
      return event.key !== 'back'
    },
    { active: lost },
  )

  if (lost) {
    return (
      <>
        <Band />
        <div className="settings-state">{copy.serverUnreachable}</div>
        <div className="settings-note">{settingsCopy.unreachableBody}</div>
        <HintRow hints={[{ cap: 'Tamam', text: settingsCopy.hints.retry }]} left={1128} top={964} />
      </>
    )
  }

  if (!row) return <Band />

  // --- drawing -------------------------------------------------------------------------------------

  const drumRow = (i: number): DrumRow | null => {
    const r = list[i]
    return r ? { key: r.key, label: r.label, note: r.value || undefined } : null
  }

  // The first row of every other section carries the section's name; the band's section is drawn
  // by the screen itself, so a step inside one section does not cross-fade the same word.
  const sectionRow = (i: number): DrumRow | null => {
    const r = list[i]
    if (!r || i === index || r.section === row.section || (i > 0 && list[i - 1].section === r.section)) return null
    return { key: `section:${r.section}`, label: settingsCopy.sections[r.section] }
  }

  const plateShown = focused && !rowPlate
  const choice = row.choice
  const lineClass = `settings-line settings-line--${lineStep(row.label, row.value, choice ? ARROWS : 0, fontsReady)}`
  const explain = row.explain || []
  const listKey = details ? 'settings-details' : 'settings'

  return (
    <>
      <Band />
      <div className="settings-section" key={row.section}>{settingsCopy.sections[row.section]}</div>
      <Drum kind="group" count={count} index={index} row={sectionRow} plateHere={false} still={still} listKey={listKey} />
      <Drum
        kind="channel"
        count={count}
        index={index}
        row={drumRow}
        plateHere={focused}
        still={still}
        listKey={listKey}
        onPoint={(i) => {
          if (i !== null) pointed.current = i
        }}
        onPick={(i) => {
          moveTo(i, true)
          if (list[i]) act(list[i])
        }}
        onTurn={(n) => moveTo(index + n, true)}
      />

      <div className={plateShown ? 'settings-plate' : 'settings-plate settings-plate--off'} data-plate="setting" data-shown={plateShown ? '1' : '0'} data-row={row.key}>
        <div className={pressed ? 'settings-face settings-face--press' : 'settings-face'} key={pressed}>
          <div className="settings-body" key={row.key}>
            <div className={lineClass}>
              <span className="settings-label">{row.label}</span>
              {row.value ? (
                <span className="settings-value" data-value="">
                  {choice ? (
                    <span
                      className={choice.at > 0 ? 'settings-arrow settings-arrow--left' : 'settings-arrow settings-arrow--left settings-arrow--end'}
                      onClick={() => step(row, -1)}
                    />
                  ) : null}
                  {row.value}
                  {choice ? (
                    <span
                      className={choice.at < choice.count - 1 ? 'settings-arrow settings-arrow--right' : 'settings-arrow settings-arrow--right settings-arrow--end'}
                      onClick={() => step(row, 1)}
                    />
                  ) : null}
                </span>
              ) : null}
            </div>
            {row.sub ? <div className="settings-sub">{row.sub}</div> : null}
          </div>
        </div>
      </div>

      {focused && explain.length ? (
        <div className="settings-explain" key={`explain:${row.key}`} style={{ top: BAND_CENTRE - (explain.length * EXPLAIN_LINE) / 2 }}>
          {explain.map((line) => <div key={line}>{line}</div>)}
        </div>
      ) : null}
      {focused && row.hints.length ? <HintRow hints={row.hints} left={1128} top={964} /> : null}
    </>
  )
}
