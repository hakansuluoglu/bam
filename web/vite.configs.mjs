// The two builds behind `npm run build`. They are not a vite.config.* on purpose: nothing may run
// plain `vite` or `vite build` here, because the television page only works as a legacy build and
// the Vite dev server needs a current browser. scripts/build.mjs is the one way in.
import legacy from '@vitejs/plugin-legacy'
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const root = import.meta.dirname

/** Files in an asset folder that no build writes; they survive the pruning below. */
const KEEP = ['OFL.txt']

/**
 * After every write, removes the files in this side's asset folder that the build just written
 * does not contain. Without it a watch session leaves one stale hashed copy per change behind, and
 * scripts/check-tv.mjs (which reads every file there) would judge code that no longer exists.
 */
function pruneStale(assetsDir) {
  return {
    name: 'bam:prune-stale',
    writeBundle(options, bundle) {
      if (!options.dir) return
      const folder = join(options.dir, assetsDir)
      if (!existsSync(folder)) return
      const current = new Set(Object.keys(bundle).map((name) => name.split('\\').join('/')))
      for (const name of readdirSync(folder)) {
        if (KEEP.indexOf(name) >= 0 || current.has(`${assetsDir}/${name}`)) continue
        rmSync(join(folder, name), { recursive: true, force: true })
      }
    },
  }
}

/**
 * Vite writes the CSS of a legacy (SystemJS) chunk into the chunk itself, as a statement that adds a
 * <style> element when the chunk runs. The television should get a real stylesheet instead: the page
 * is painted before 500 kB of script has been parsed, the fonts start loading at once, and
 * scripts/check-tv.mjs has a file to read. This plugin takes that statement out of every chunk before
 * Babel sees it, and writes all of it as one file linked from tv.html.
 *
 * It matches the exact statement Vite generates. If a Vite update changes it, nothing breaks: the CSS
 * stays in the script as before, and scripts/build.mjs fails the build with a clear message because
 * no stylesheet came out.
 */
function tvStylesheet() {
  const open = "var __vite_style__ = document.createElement('style');__vite_style__.textContent = "
  const close = ';document.head.appendChild(__vite_style__);'
  /** chunk name -> css; the entry chunk goes first so its rules (tokens, fonts, reset) lead the file. */
  let entryCss = ''
  let otherCss = new Map()
  let fileName = ''
  return {
    name: 'bam:tv-stylesheet',
    enforce: 'post',
    renderStart() {
      entryCss = ''
      otherCss = new Map()
      fileName = ''
    },
    renderChunk(code, chunk) {
      const start = code.indexOf(open)
      if (start < 0) return null
      const end = code.indexOf(close, start)
      if (end < 0) return null
      let css
      try {
        css = JSON.parse(code.slice(start + open.length, end))
      } catch {
        return null
      }
      if (typeof css !== 'string') return null
      if (chunk.isEntry) entryCss += css
      else otherCss.set(chunk.name, (otherCss.get(chunk.name) ?? '') + css)
      return { code: code.slice(0, start) + code.slice(end + close.length), map: null }
    },
    generateBundle() {
      const rest = [...otherCss.keys()].sort().map((name) => otherCss.get(name)).join('')
      const css = entryCss + rest
      if (!css) return
      const id = this.emitFile({ type: 'asset', name: 'tv.css', source: css })
      fileName = this.getFileName(id)
    },
    // The stylesheet's hashed name is only known once the bundle is generated, which is after Vite
    // has finished the page, so the link is written into the emitted page here.
    writeBundle(options) {
      if (!fileName || !options.dir) return
      const page = join(options.dir, 'tv.html')
      if (!existsSync(page)) return
      const html = readFileSync(page, 'utf8')
      const link = `<link rel="stylesheet" href="/${fileName}">`
      if (!html.includes(link)) writeFileSync(page, html.replace('</head>', `${link}\n</head>`))
    },
  }
}

/** Shared by both builds. Neither empties the output directory: they write side by side into one. */
function base(outDir, watch) {
  return {
    root,
    base: '/',
    configFile: false,
    publicDir: false,
    logLevel: 'warn',
    clearScreen: false,
    build: {
      outDir,
      emptyOutDir: false,
      // Fonts and pictures always become files, so the server can cache them for good.
      assetsInlineLimit: 0,
      reportCompressedSize: false,
      chunkSizeWarningLimit: 1500,
      watch: watch ? { clearScreen: false } : null,
    },
  }
}

/**
 * Television: one legacy (SystemJS) bundle for every set, down to Chromium 53 (webOS 4).
 * build.target and build.cssTarget are deliberately absent: the plugin sets both from `targets`.
 *
 * `preview` builds the same page as modern modules instead. That takes seconds and runs in desktop
 * Chrome only; it is for looking at a screen while building it, never for the television.
 */
export function tvConfig(outDir, { watch = false, preview = false } = {}) {
  const config = base(outDir, watch)
  config.build.assetsDir = 'assets/tv'
  // The legacy transform (Babel over the whole bundle) is slow by nature; rolldown's notice about it is noise.
  config.build.rollupOptions = { input: { tv: resolve(root, 'tv.html') }, checks: { pluginTimings: false } }
  if (preview) {
    config.build.minify = false
    config.plugins = [pruneStale(config.build.assetsDir)]
    return config
  }
  // While watching, the bundle is left unminified: a rebuild is quicker and errors are readable.
  if (watch) config.build.minify = false
  config.plugins = [
    tvStylesheet(),
    legacy({
      targets: ['chrome >= 53'],
      renderModernChunks: false,
    }),
    pruneStale(config.build.assetsDir),
  ]
  return config
}

/** Phone and desktop: a modern build for current Safari and Chrome. */
export function appConfig(outDir, { watch = false } = {}) {
  const config = base(outDir, watch)
  config.build.assetsDir = 'assets/app'
  config.build.target = ['safari16.4', 'chrome111']
  config.build.rollupOptions = { input: { index: resolve(root, 'index.html') } }
  config.plugins = [pruneStale(config.build.assetsDir)]
  return config
}
