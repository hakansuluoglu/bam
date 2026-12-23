// Television entry (tv.html). Built only as a legacy bundle for Chromium 53 and newer.
import './app/base.css'
import { createRoot } from 'react-dom/client'
import { env } from '../shared/env'
import { App } from './app/App'
import { initFocus } from './app/focus'
import { fitStage } from './app/platform'
import { bootStore, video } from './app/runtime'

const stage = document.getElementById('stage') as HTMLElement
fitStage(stage, video)
initFocus()

// The ten cuts are fetched now, not at first use: a name is measured for the ladder with the real
// font, and no row appears a moment late in a fallback face.
const CUTS = [
  '500 30px "Archivo"', '600 30px "Archivo"', '700 30px "Archivo"', '800 30px "Archivo"',
  '800 30px "Archivo SemiExpanded"', '900 30px "Archivo Expanded"',
  '500 30px "Archivo Condensed"', '700 30px "Archivo Condensed"', '800 30px "Archivo Condensed"',
  '800 30px "Archivo ExtraCondensed"',
]
const fontsDone = () => bootStore.patch({ fontsReady: true })
if (document.fonts && document.fonts.load) {
  Promise.all(CUTS.map((cut) => document.fonts.load(cut))).then(fontsDone, fontsDone)
} else {
  fontsDone()
}

// A wide desktop window is sent here by the phone and desktop page (`/tv?as=desktop`) to show the
// television stage. When the window becomes narrow again, that page takes over.
if (env.query('as') === 'desktop') {
  window.addEventListener('resize', () => {
    if (window.innerWidth < 1100) location.replace('/')
  })
}

createRoot(stage).render(<App />)
