// Pasting the playlist link: the first run, and replacing the link later (from Ayarlar). The link
// lives only in this component's memory until the server has it, and is dropped as soon as the
// server took it; on screen its account parts are bullets.
import { useEffect, useLayoutEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent } from 'react'
import { env } from '../../../shared/env'
import { sourceText } from '../../../shared/source'
import type { Counts, Status } from '../../../shared/types'
import { api, reloadStatus } from '../../core'
import { Act, Acts, Frame, Note, PlateButton, Say } from './Frame'
import { linkOf, pasteInto, shownLink, typeInto } from './linkField'
import { text } from './text'

type Phase = 'idle' | 'confirm' | 'checking' | 'downloading' | 'refused'

const NARROW = '(max-width: 759px)'

/** Under 760 wide the field is a text area that grows, so the whole pasted link (masked) can be read. */
function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(() => typeof matchMedia === 'function' && matchMedia(NARROW).matches)
  useEffect(() => {
    if (typeof matchMedia !== 'function') return
    const query = matchMedia(NARROW)
    const update = () => setNarrow(query.matches)
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])
  return narrow
}

/** A one-tap paste on touch screens. The browser offers it only on a secure page (localhost, https). */
function canPaste(): boolean {
  const touch = env.handheld || env.ipad
  return touch && typeof navigator !== 'undefined' && !!navigator.clipboard && typeof navigator.clipboard.readText === 'function'
}

type Field = HTMLInputElement | HTMLTextAreaElement

export function LinkView({
  status,
  replace,
  onDone,
  onCancel,
}: {
  status: Status
  /** Replacing a link that works: the page says what will happen and asks once more. */
  replace: boolean
  onDone: (counts: Counts) => void
  onCancel: () => void
}) {
  const [real, setReal] = useState('')
  const [phase, setPhase] = useState<Phase>('idle')
  const [message, setMessage] = useState<string | null>(null)
  const narrow = useNarrow()
  const field = useRef<Field | null>(null)
  const selection = useRef<[number, number]>([0, 0])
  const poll = useRef<ReturnType<typeof setInterval> | null>(null)
  const busy = phase === 'checking' || phase === 'downloading'
  const source = sourceText(status.source)
  const shown = shownLink(real)

  useEffect(
    () => () => {
      if (poll.current) clearInterval(poll.current)
    },
    [],
  )

  // The selection just before an edit tells which part of the visible text the edit replaced.
  useEffect(() => {
    const element = field.current
    if (!element) return
    const remember = () => {
      selection.current = [element.selectionStart ?? element.value.length, element.selectionEnd ?? element.value.length]
    }
    element.addEventListener('beforeinput', remember)
    element.addEventListener('keydown', remember)
    return () => {
      element.removeEventListener('beforeinput', remember)
      element.removeEventListener('keydown', remember)
    }
  }, [narrow])

  // The text area is as tall as its text.
  useLayoutEffect(() => {
    const element = field.current
    if (!narrow || !element) return
    element.style.height = 'auto'
    element.style.height = `${element.scrollHeight}px`
  }, [narrow, shown])

  const changed = (next: string) => {
    // Every way in passes here, so a pasted message never stays in the field when it holds a link.
    setReal(linkOf(next))
    if (phase === 'refused' || phase === 'confirm' || message) {
      setPhase('idle')
      setMessage(null)
    }
  }

  const onPaste = (event: ClipboardEvent<Field>) => {
    const pasted = event.clipboardData.getData('text')
    if (!pasted) return
    event.preventDefault()
    const element = event.currentTarget
    const visible = element.value
    changed(pasteInto(real, pasted.trim(), element.selectionStart ?? visible.length, element.selectionEnd ?? visible.length))
  }

  const pasteButton = () => {
    navigator.clipboard.readText().then(
      (pasted) => {
        if (pasted && pasted.trim()) changed(pasted.trim())
        else field.current?.focus()
      },
      () => field.current?.focus(),
    )
  }

  const submit = () => {
    if (busy) return
    const link = linkOf(real).trim()
    if (!link) {
      setPhase('idle')
      setMessage(text.empty)
      field.current?.focus()
      return
    }
    if (replace && phase !== 'confirm') {
      setPhase('confirm')
      setMessage(null)
      return
    }
    setPhase('checking')
    setMessage(null)
    // The server answers once the whole list is in. Meanwhile its status says when the account
    // check is over and the download has begun, which is all the progress there is to show.
    if (poll.current) clearInterval(poll.current)
    poll.current = setInterval(() => {
      api.status().then(
        (now) => {
          if (now.sync.running) setPhase((p) => (p === 'checking' ? 'downloading' : p))
        },
        () => {},
      )
    }, 600)
    api.setSource(link).then(
      (result) => {
        if (poll.current) clearInterval(poll.current)
        poll.current = null
        setReal('')
        void reloadStatus()
        onDone(result.counts)
      },
      (error: Error) => {
        if (poll.current) clearInterval(poll.current)
        poll.current = null
        setPhase('refused')
        setMessage(error.message)
      },
    )
  }

  let body = replace ? text.replaceNow(source) : text.body
  let say = false
  if (phase === 'confirm') {
    body = text.replaceConfirm(source)
    say = true
  } else if (phase === 'checking') body = text.checking
  else if (phase === 'downloading') body = text.downloading
  if (message) {
    body = message
    say = true
  }

  const showPaste = canPaste() && !busy && phase !== 'confirm'
  // Without the one-tap paste (a plain http:// page at home) the phone's own paste is the way in.
  const touchHint = (env.handheld || env.ipad) && !canPaste() && !real
  const label = busy ? text.loading : phase === 'confirm' ? text.confirm : replace ? text.submitReplace : text.submit
  const common = {
    className: narrow ? 'setup-input setup-input--area' : 'setup-input',
    autoComplete: 'off',
    autoCorrect: 'off',
    autoCapitalize: 'off',
    spellCheck: false,
    'aria-label': text.fieldLabel,
    placeholder: text.placeholder,
    value: shown,
    readOnly: busy,
    onPaste,
    onChange: (event: { target: { value: string } }) => {
      const [start, end] = selection.current
      changed(typeInto(real, event.target.value, start, end))
    },
  }

  return (
    <Frame
      title={replace ? text.headingReplace : text.heading}
      onSubmit={submit}
      plate={
        <>
          <div className="setup-entry">
            {narrow ? (
              <textarea
                {...common}
                ref={(element) => {
                  field.current = element
                }}
                rows={1}
                inputMode="url"
                enterKeyHint="go"
                onKeyDown={(event: KeyboardEvent<HTMLTextAreaElement>) => {
                  // One line of text: Enter sends, as in the single-line field.
                  if (event.key === 'Enter') {
                    event.preventDefault()
                    submit()
                  }
                }}
              />
            ) : (
              <input
                {...common}
                ref={(element) => {
                  field.current = element
                }}
                type="text"
                inputMode="url"
                enterKeyHint="go"
                autoFocus={!env.handheld}
              />
            )}
          </div>
          <div className="setup-buttons">
            {showPaste ? (
              <PlateButton kind="outline" onClick={pasteButton}>
                {text.paste}
              </PlateButton>
            ) : null}
            {phase === 'confirm' ? (
              <PlateButton kind="outline" onClick={() => setPhase('idle')}>
                {text.cancel}
              </PlateButton>
            ) : null}
            <PlateButton submit busy={busy}>
              {label}
            </PlateButton>
          </div>
        </>
      }
    >
      <Say say={say} live>
        {body}
      </Say>
      <Note>{touchHint ? `${text.touchPaste} ${text.note}` : text.note}</Note>
      {replace && !busy && phase !== 'confirm' ? (
        <Acts>
          <Act onClick={onCancel}>{text.backToSettings}</Act>
        </Acts>
      ) : null}
    </Frame>
  )
}
