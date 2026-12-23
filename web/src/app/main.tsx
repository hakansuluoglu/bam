// Phone and desktop entry (index.html). A modern build for current Safari and Chrome.
import './core/base.css'
import { createRoot } from 'react-dom/client'
import { App } from './core/App'

createRoot(document.getElementById('app') as HTMLElement).render(<App />)
