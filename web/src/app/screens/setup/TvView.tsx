// Putting the app on the LG television (docs/api.md "Putting the app on an LG television"). The
// owner does four things at the television once; this page finds the television, takes the
// passphrase it shows, starts the install and follows it step by step with the server's own
// sentences. The passphrase stays in this component only until the install request is on its way.
import { useEffect, useRef, useState, type Dispatch, type ReactNode, type SetStateAction } from 'react'
import { dayDate } from '../../../shared/source'
import type { TvInfo, TvInstalled, TvJob, TvJobStep, TvScanResult } from '../../../shared/types'
import { api, toast } from '../../core'
import { Act, Acts, DoneMark, FailedMark, Frame, Note, PlateButton, PlateFact, RunningMark, Say, SkippedMark } from './Frame'
import { stepStateText, text } from './text'
import { appGone } from './tvApp'

type Found = TvScanResult['found']

interface ScanState {
  busy: boolean
  /** null until a search has answered. */
  found: Found | null
  /** The page was not opened through a home-network address, so the server cannot search. */
  skipped: boolean
}

/** The server searches the network of its first plain IPv4 home address; without one it cannot. */
function canScanFrom(addresses: string[]): boolean {
  return addresses.some((a) => /^https?:\/\/\d+\.\d+\.\d+\.\d+/.test(a) && !/^https?:\/\/100\./.test(a))
}

/** The television reaches the server through a home-network address; the overlay network (100.x) does not count. */
function canInstallFrom(addresses: string[]): boolean {
  return addresses.some((a) => !/^https?:\/\/100\./.test(a))
}

function sessionLine(installed: TvInstalled): string {
  const renewal = installed.renewal
  if (!renewal) return text.sessionNone
  if (renewal.error) return renewal.error
  return typeof renewal.hoursLeft === 'number' ? text.sessionHours(renewal.hoursLeft) : text.sessionDaily
}

function StepMark({ state }: { state: TvJobStep['state'] }) {
  if (state === 'done') return <DoneMark />
  if (state === 'failed') return <FailedMark />
  if (state === 'skipped') return <SkippedMark />
  if (state === 'running') return <RunningMark />
  return null
}

function StepList({ job }: { job: TvJob }) {
  return (
    <ul className="setup-job">
      {job.steps.map((step) => (
        <li key={step.id} className={`setup-job-step setup-job-step--${step.state}`}>
          <span className="setup-job-mark">
            <StepMark state={step.state} />
          </span>
          <span className="setup-job-text">
            <span className="setup-job-label">
              {step.label}
              <span className="setup-sr">, {stepStateText[step.state]}</span>
            </span>
            {/* The failed step's sentence is already the page's message. */}
            {step.detail && !(step.state === 'failed' && step.detail === job.error) ? (
              <span className="setup-job-detail">{step.detail}</span>
            ) : null}
          </span>
        </li>
      ))}
    </ul>
  )
}

export interface Leave {
  label: string
  onClick: () => void
  /** It leads to the channels, which a plate that already says "Kanallara git" need not repeat. */
  toChannels?: boolean
}

export function TvView({
  tv,
  setTv,
  onChannels,
  leave,
}: {
  tv: TvInfo
  setTv: Dispatch<SetStateAction<TvInfo | null>>
  onChannels: () => void
  leave: Leave
}) {
  // The server found Bam gone from the set it was installed on: the steps again, for that set.
  const gone = appGone(tv)
  const [stage, setStage] = useState<'intro' | 'code'>('intro')
  const [reinstall, setReinstall] = useState(false)
  const [scan, setScan] = useState<ScanState>({ busy: false, found: null, skipped: false })
  const [host, setHost] = useState(() => (gone && tv.installed ? tv.installed.host : ''))
  const [code, setCode] = useState('')
  const [sending, setSending] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  /** The install started from this page: its end is shown here, an old one from another day is not. */
  const [mine, setMine] = useState<string | null>(null)
  const [renewing, setRenewing] = useState(false)
  const hostInput = useRef<HTMLInputElement | null>(null)
  const codeInput = useRef<HTMLInputElement | null>(null)

  const job = tv.job
  const running = !!job && job.state === 'running'
  const canScan = canScanFrom(tv.addresses)
  const canInstall = canInstallFrom(tv.addresses)

  // docs/api.md: poll GET /api/tv every second while the install runs.
  useEffect(() => {
    if (!running) return
    const timer = setInterval(() => {
      api.tv().then((info) => setTv(info), () => {})
    }, 1000)
    return () => clearInterval(timer)
  }, [running, setTv])

  // After a failure the passphrase is asked again; a refused passphrase is the likely one to fix.
  const failedAt = job && job.id === mine && job.state === 'failed' ? job.steps.filter((s) => s.state === 'failed')[0] : undefined
  useEffect(() => {
    if (!failedAt) return
    if (failedAt.id === 'key' || host) codeInput.current?.focus()
    else hostInput.current?.focus()
    // Keyed on the failure itself, so typing in the fields does not pull the focus back.
  }, [failedAt ? `${job && job.id}:${failedAt.id}` : ''])

  // Once the search has answered, the next thing to type is the passphrase (or the address when
  // none was found). Runs after the frame has moved focus to the new heading.
  const codeView = stage === 'code' && !(job && (running || job.id === mine))
  useEffect(() => {
    if (!codeView) return
    if (host.trim()) codeInput.current?.focus()
    else hostInput.current?.focus()
    // Only when the passphrase view opens, not on every keystroke in it.
  }, [codeView])

  const find = () => {
    setMessage(null)
    if (!canScan) {
      setScan({ busy: false, found: null, skipped: true })
      setStage('code')
      return
    }
    setScan((s) => ({ busy: true, found: s.found, skipped: false }))
    api.tvScan().then(
      (result) => {
        setScan({ busy: false, found: result.found, skipped: false })
        const best = result.found.filter((f) => f.developerMode)[0]
        if (best) setHost(best.host)
        setStage('code')
      },
      (error: Error) => {
        setScan({ busy: false, found: [], skipped: false })
        setMessage(error.message)
        setStage('code')
      },
    )
  }

  const install = () => {
    if (sending) return
    const address = host.trim()
    const passphrase = code.trim()
    if (!address) {
      setMessage(text.needHost)
      hostInput.current?.focus()
      return
    }
    // A set Bam was installed on before may do without it: the server tries the key it kept, and
    // says so when that no longer works (docs/api.md).
    if (!passphrase && !tv.installed) {
      setMessage(text.needCode)
      codeInput.current?.focus()
      return
    }
    setCode('')
    setSending(true)
    setMessage(null)
    api.tvInstall(address, passphrase).then(
      (result) => {
        setSending(false)
        setMine(result.job.id)
        setTv((prev) => (prev ? Object.assign({}, prev, { job: result.job }) : prev))
      },
      (error: Error) => {
        setSending(false)
        setMessage(error.message)
      },
    )
  }

  const renew = () => {
    setRenewing(true)
    api.tvRenew().then(
      (info) => {
        setRenewing(false)
        // The renewal answer carries no addresses; keep the ones this page was given.
        setTv((prev) => Object.assign({}, info, { addresses: prev ? prev.addresses : info.addresses || [] }))
        const renewal = info.installed ? info.installed.renewal : null
        toast(renewal && renewal.error ? renewal.error : text.renewed(renewal ? renewal.hoursLeft : null))
      },
      (error: Error) => {
        setRenewing(false)
        toast(error.message)
      },
    )
  }

  const backToSteps = () => {
    setMine(null)
    setMessage(null)
    setStage('intro')
  }

  const leaveAct = <Act onClick={leave.onClick}>{leave.label}</Act>
  const leaveBesideChannels = leave.toChannels ? null : leaveAct

  const fields = (label: string): ReactNode => (
    <>
      <label className="setup-field setup-field--host">
        <span className="setup-label">{text.hostLabel}</span>
        <input
          ref={hostInput}
          className="setup-input"
          type="text"
          inputMode="url"
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          placeholder={text.hostPlaceholder}
          value={host}
          readOnly={sending}
          onChange={(event) => {
            setHost(event.target.value)
            if (message) setMessage(null)
          }}
        />
      </label>
      <label className="setup-field setup-field--code">
        <span className="setup-label">{text.codeLabel}</span>
        <input
          ref={codeInput}
          className="setup-input setup-input--code"
          type="text"
          name="tv-code"
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          maxLength={16}
          placeholder={text.codePlaceholder}
          value={code}
          readOnly={sending}
          data-1p-ignore=""
          onChange={(event) => {
            setCode(event.target.value)
            if (message) setMessage(null)
          }}
        />
      </label>
      <PlateButton submit busy={sending} disabled={!canInstall}>
        {sending ? text.installing : label}
      </PlateButton>
    </>
  )

  // --- an install running, or the end of the one started here ----------------------------------
  if (job && (running || job.id === mine) && !(job.state === 'failed' && !tv.toolsAvailable)) {
    if (job.state === 'running') {
      const at = job.steps.findIndex((s) => s.state === 'running')
      const index = at >= 0 ? at : Math.max(0, job.steps.findIndex((s) => s.state === 'waiting'))
      const current = job.steps[index]
      return (
        <Frame
          title={text.tvRunningHeading}
          plateKind="info"
          focusKey="tv-running"
          plate={
            <>
              <PlateFact label={`${text.tvLabel} ${job.host}`} value={current ? current.label : ''} />
              <span className="setup-counter">{text.stepCounter(index + 1, job.steps.length)}</span>
            </>
          }
        >
          <StepList job={job} />
          <Note>{text.tvRunningNote}</Note>
        </Frame>
      )
    }
    if (job.state === 'done') {
      const launch = job.steps.filter((s) => s.id === 'launch')[0]
      const launchLine = launch && launch.state === 'done' ? text.launched : launch && launch.detail ? launch.detail : ''
      return (
        <Frame
          title={text.tvDoneHeading}
          plateKind="info"
          focusKey="tv-done"
          plate={
            <>
              <PlateFact label={text.tvLabel} value={job.host} />
              <PlateButton onClick={onChannels}>{text.toChannels}</PlateButton>
            </>
          }
        >
          <Say say live>
            {launchLine} {tv.installed ? sessionLine(tv.installed) : ''}
          </Say>
          <StepList job={job} />
        </Frame>
      )
    }
    return (
      <Frame title={text.tvFailedHeading} plateKind="fields" onSubmit={install} focusKey="tv-failed" plate={fields(text.installAgain)}>
        <Say say live>
          {message || job.error || ''}
        </Say>
        <StepList job={job} />
        <Acts>
          <Act onClick={backToSteps}>{text.backToSteps}</Act>
          {leaveAct}
        </Acts>
      </Frame>
    )
  }

  // --- nothing to do from here ----------------------------------------------------------------
  if (!tv.toolsAvailable && !tv.installed) {
    return (
      <Frame
        title={text.toolsHeading}
        plateKind="info"
        focusKey="tv-tools"
        plate={
          <>
            <p className="setup-plate-text">{text.toolsPlate}</p>
            <PlateButton onClick={onChannels}>{text.toChannels}</PlateButton>
          </>
        }
      >
        <Say>{text.tools}</Say>
        {leaveBesideChannels ? <Acts>{leaveBesideChannels}</Acts> : null}
      </Frame>
    )
  }

  // --- already on the television --------------------------------------------------------------
  if (tv.installed && !reinstall && !gone) {
    const installed = tv.installed
    return (
      <Frame
        title={text.tvDoneHeading}
        plateKind="info"
        focusKey="tv-installed"
        plate={
          <>
            <PlateFact label={text.tvLabel} value={installed.host} />
            <PlateButton onClick={onChannels}>{text.toChannels}</PlateButton>
          </>
        }
      >
        <Say>
          {text.installedOn(dayDate(installed.installedAt))} {sessionLine(installed)}
        </Say>
        <Acts>
          {installed.renewal ? (
            <Act onClick={renew} busy={renewing}>
              {renewing ? text.renewing : text.renew}
            </Act>
          ) : null}
          {tv.toolsAvailable ? (
            <Act
              onClick={() => {
                setReinstall(true)
                setHost(installed.host)
                setStage('intro')
              }}
            >
              {text.reinstall}
            </Act>
          ) : null}
          {leaveBesideChannels}
        </Acts>
      </Frame>
    )
  }

  // --- the passphrase -------------------------------------------------------------------------
  if (stage === 'code') {
    const found = scan.found || []
    const ready = found.filter((f) => f.developerMode)
    let sentence = ''
    if (!canInstall) sentence = text.noHomeAddress
    else if (scan.skipped) sentence = text.cannotScan
    else if (ready.length === 1) sentence = text.found(ready[0].host)
    else if (ready.length > 1) sentence = text.foundMany
    else if (found.length) sentence = text.foundNoDevMode(found[0].host)
    else if (scan.found) sentence = text.foundNone
    return (
      <Frame title={text.tvCodeHeading} plateKind="fields" onSubmit={install} focusKey="tv-code" plate={fields(text.install)}>
        <Say say={!!message || !canInstall} live>
          {message || sentence}
        </Say>
        {ready.length > 1 && !message ? (
          <div className="setup-hosts">
            {ready.map((f) => (
              <button
                type="button"
                key={f.host}
                className={f.host === host.trim() ? 'setup-host setup-host--picked' : 'setup-host'}
                aria-pressed={f.host === host.trim()}
                onClick={() => {
                  setHost(f.host)
                  codeInput.current?.focus()
                }}
              >
                {f.host}
              </button>
            ))}
          </div>
        ) : null}
        <Note>{text.codeNote}</Note>
        <Acts>
          {canScan ? (
            <Act onClick={find} busy={scan.busy}>
              {scan.busy ? text.tvFinding : text.findAgain}
            </Act>
          ) : null}
          <Act onClick={backToSteps}>{text.backToSteps}</Act>
        </Acts>
      </Frame>
    )
  }

  // --- the four steps at the television ---------------------------------------------------------
  return (
    <Frame
      title={gone ? text.tvGoneHeading : text.tvHeading}
      plateKind="info"
      focusKey="tv-intro"
      plate={
        <>
          <p className="setup-plate-text">{text.tvIntroPlate}</p>
          <PlateButton onClick={find} busy={scan.busy}>
            {scan.busy ? text.tvFinding : text.tvFind}
          </PlateButton>
        </>
      }
    >
      {gone ? <Say say>{text.tvGone}</Say> : null}
      <ol className="setup-steps">
        {text.tvSteps.map((step, i) => (
          <li key={i} className="setup-step">
            <span className="setup-step-n" aria-hidden="true">
              {i + 1}
            </span>
            <span className="setup-step-text">{step}</span>
          </li>
        ))}
      </ol>
      <Note>{text.tvIntroNote}</Note>
      <Acts>{leaveAct}</Acts>
    </Frame>
  )
}
