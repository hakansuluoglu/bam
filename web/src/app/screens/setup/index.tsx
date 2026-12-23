// The setup page (/kurulum): the page the television's QR code opens and where the owner pastes
// the playlist link once. One document in the frame of DESIGN.md 8, in three steps that share the
// same band: the link, the result, the television. Opened again later it starts at the result;
// Ayarlar opens it at `?adim=baglanti` (replace the link) or `?adim=televizyon` (the television).
import { useEffect, useState } from 'react'
import type { Counts, TvInfo } from '../../../shared/types'
import { api, nav, reloadStatus, useStatus, type AppScreenProps } from '../../core'
import { DoneView } from './DoneView'
import { LinkView } from './LinkView'
import { TvView, type Leave } from './TvView'
import { text } from './text'
import './setup.css'

type View = { name: 'link'; replace: boolean } | { name: 'done' } | { name: 'tv' }

export function SetupScreen({ params }: AppScreenProps<'setup'>) {
  const status = useStatus()
  const step = params.adim || ''
  const configured = !!status && status.configured
  const [view, setView] = useState<View>(() => {
    if (!configured) return { name: 'link', replace: false }
    if (step === 'baglanti') return { name: 'link', replace: true }
    if (step === 'televizyon') return { name: 'tv' }
    return { name: 'done' }
  })
  const [counts, setCounts] = useState<Counts | null>(null)
  const [tv, setTv] = useState<TvInfo | null>(null)
  /** GET /api/tv has answered (or failed): until then the result's next step is not known. */
  const [tvAsked, setTvAsked] = useState(false)

  useEffect(() => {
    const before = document.title
    document.title = 'Bam, kurulum'
    return () => {
      document.title = before
    }
  }, [])

  useEffect(() => {
    let live = true
    api.tv().then(
      (info) => {
        if (!live) return
        setTv(info)
        setTvAsked(true)
      },
      () => {
        if (live) setTvAsked(true)
      },
    )
    return () => {
      live = false
    }
  }, [])

  // Another screen finished the first setup while this one was open: show the result here too.
  useEffect(() => {
    if (configured && view.name === 'link' && !view.replace) setView({ name: 'done' })
  }, [configured, view])

  if (!status) return null

  const toChannels = () => {
    nav.replace('home')
    // A wide desktop window belongs on the television stage; the status check sends it there.
    void reloadStatus()
  }
  const fromSettings = step === 'baglanti' || step === 'televizyon'
  const back: Leave = fromSettings
    ? { label: text.backToSettings, onClick: () => nav.up('settings') }
    : { label: text.skipToChannels, onClick: toChannels, toChannels: true }

  if (view.name === 'link') {
    return (
      <LinkView
        key={view.replace ? 'replace' : 'first'}
        status={status}
        replace={view.replace}
        onDone={(result) => {
          setCounts(result)
          setView({ name: 'done' })
        }}
        onCancel={() => nav.up('settings')}
      />
    )
  }
  if (view.name === 'tv') {
    return tv ? <TvView tv={tv} setTv={setTv} onChannels={toChannels} leave={back} /> : null
  }
  if (!tvAsked) return null
  return (
    <DoneView
      status={status}
      counts={counts}
      tv={tv}
      onTv={() => setView({ name: 'tv' })}
      onChannels={toChannels}
      onSettings={() => nav.go('settings')}
    />
  )
}
