// What a phone needs to keep Bam on its home screen: icons, a manifest, the status bar style.
//
// index.html carries the Apple tags and icons statically, because Safari reads them before any
// script runs; each tag here is added only when index.html lacks it. The manifest is made in the
// page (a blob with this page's origin, so its start_url and scope are valid), since the build has
// no folder of files copied as they are.
import icon180 from './icons/icon-180.png'
import icon192 from './icons/icon-192.png'
import icon512 from './icons/icon-512.png'

const KADRAN = '#102A30'

function absolute(path: string): string {
  return new URL(path, location.href).href
}

function ensure(selector: string, make: () => HTMLElement): void {
  if (document.head.querySelector(selector)) return
  document.head.appendChild(make())
}

function link(rel: string, href: string, extra: Record<string, string> = {}): HTMLLinkElement {
  const element = document.createElement('link')
  element.rel = rel
  element.href = href
  for (const key of Object.keys(extra)) element.setAttribute(key, extra[key])
  return element
}

function meta(name: string, content: string): HTMLMetaElement {
  const element = document.createElement('meta')
  element.name = name
  element.content = content
  return element
}

let done = false

export function addInstallTags(): void {
  if (done || typeof document === 'undefined') return
  done = true
  ensure('link[rel="apple-touch-icon"]', () => link('apple-touch-icon', icon180, { sizes: '180x180' }))
  ensure('link[rel="icon"]', () => link('icon', icon192, { sizes: '192x192', type: 'image/png' }))
  // The page runs under the status bar (viewport-fit=cover); the shell keeps its own 54 px status area.
  ensure('meta[name="apple-mobile-web-app-status-bar-style"]', () => meta('apple-mobile-web-app-status-bar-style', 'black-translucent'))
  ensure('meta[name="mobile-web-app-capable"]', () => meta('mobile-web-app-capable', 'yes'))
  if (!document.head.querySelector('link[rel="manifest"]') && typeof Blob !== 'undefined' && typeof URL.createObjectURL === 'function') {
    const manifest = {
      name: 'Bam',
      short_name: 'Bam',
      lang: 'tr',
      dir: 'ltr',
      start_url: absolute('/'),
      scope: absolute('/'),
      display: 'standalone',
      orientation: 'portrait',
      background_color: KADRAN,
      theme_color: KADRAN,
      icons: [
        { src: absolute(icon192), sizes: '192x192', type: 'image/png', purpose: 'any' },
        { src: absolute(icon512), sizes: '512x512', type: 'image/png', purpose: 'any' },
      ],
    }
    const blob = new Blob([JSON.stringify(manifest)], { type: 'application/manifest+json' })
    document.head.appendChild(link('manifest', URL.createObjectURL(blob)))
  }
}
