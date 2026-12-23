// Builds the screens. One command, two Vite builds, one output directory:
//
//   npm run build -- --out <dir>     television page + phone/desktop page into <dir> (default: web/dist)
//   npm run watch -- --out <dir>     the same, rebuilt whenever a source file changes
//
//   --only tv | app    build just one of the two (faster while working on one side)
//   --preview          television page as a modern build: seconds instead of a minute, for looking at
//                      a screen in desktop Chrome while building it. It does NOT run on the television
//                      and scripts/check-tv.mjs refuses it. Never the build you hand over.
//
// Output:
//   <dir>/tv.html      + <dir>/assets/tv/**    television: one legacy (SystemJS, ES2016) bundle, one stylesheet
//   <dir>/index.html   + <dir>/assets/app/**   phone and desktop: modern modules
//
// The Bam server serves <dir>/tv.html for /tv and <dir>/index.html for every other path that is not
// a file, and caches everything under /assets/ for good (the names carry a content hash).
//
// Exit code: 0 on success, 1 when a build fails. Type errors do not fail the build: run
// `npm run typecheck` for those, so that someone else's half-written file never stops your build.
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { build } from 'vite'
import { appConfig, tvConfig } from '../vite.configs.mjs'

const web = resolve(import.meta.dirname, '..')
const args = process.argv.slice(2)
const flag = (name) => args.includes(name)
const value = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined)

const out = resolve(value('--out') ?? join(web, 'dist'))
const only = value('--only')
const watch = flag('--watch')
const preview = flag('--preview')
if (only && only !== 'tv' && only !== 'app') {
  console.error('--only takes "tv" or "app"')
  process.exit(1)
}
if (flag('--out') && !value('--out')) {
  console.error('--out needs a directory')
  process.exit(1)
}

const sides = [
  { name: 'tv', page: 'tv.html', assets: join('assets', 'tv'), config: () => tvConfig(out, { watch, preview }) },
  { name: 'app', page: 'index.html', assets: join('assets', 'app'), config: () => appConfig(out, { watch }) },
].filter((side) => !only || side.name === only)

/** Removes what an earlier build of this side left. Nothing else in the directory is touched. */
function clean(side) {
  rmSync(join(out, side.page), { force: true })
  rmSync(join(out, side.assets), { recursive: true, force: true })
}

function sizeOf(dir) {
  let files = []
  if (!existsSync(dir)) return files
  for (const name of readdirSync(dir)) {
    const stat = statSync(join(dir, name))
    if (stat.isFile()) files.push({ name, size: stat.size })
  }
  return files.sort((a, b) => b.size - a.size)
}

/** After each build of a side: checks that the output is what the server and the television expect. */
function finish(side) {
  const pagePath = join(out, side.page)
  if (!existsSync(pagePath)) throw new Error(`${side.page} was not written`)
  const html = readFileSync(pagePath, 'utf8')
  const assets = join(out, side.assets)
  // The licence travels with the fonts.
  copyFileSync(join(web, 'src', 'shared', 'fonts', 'OFL.txt'), join(assets, 'OFL.txt'))
  if (side.name === 'tv') {
    const mark = preview ? 'modern-preview' : 'legacy'
    // check-tv reads this to refuse a preview build.
    writeFileSync(pagePath, html.replace('</head>', `<meta name="bam-build" content="${mark}">\n</head>`))
    if (!preview) {
      if (/type="module"/.test(html)) throw new Error('tv.html contains a module script: the television cannot load it')
      if (!sizeOf(assets).some((f) => f.name.endsWith('.css'))) {
        throw new Error('the television build produced no stylesheet: the CSS extraction in vite.configs.mjs no longer matches what Vite generates')
      }
      if (!/<link rel="stylesheet" href="\/assets\/tv\/[^"]+\.css">/.test(html)) throw new Error('tv.html does not link the television stylesheet')
    }
  }
  const files = sizeOf(assets).filter((f) => !f.name.endsWith('.woff2') && f.name !== 'OFL.txt')
  const kb = (n) => `${(n / 1024).toFixed(0)} kB`
  console.log(`[${side.name}] ${side.page} + ${files.map((f) => `${f.name} ${kb(f.size)}`).join(', ')}`)
}

mkdirSync(out, { recursive: true })
console.log(`building ${sides.map((s) => s.name).join(' + ')} into ${out}${watch ? ' (watching)' : ''}${preview ? ' (television: modern preview, not for the set)' : ''}`)

let failed = false
for (const side of sides) {
  clean(side)
  const started = Date.now()
  try {
    const result = await build(side.config())
    if (watch) {
      // In watch mode Vite hands back a watcher; each finished rebuild is reported and checked.
      let since = started
      result.on('event', (event) => {
        if (event.code === 'START') since = Date.now()
        if (event.code === 'BUNDLE_END') event.result?.close()
        if (event.code === 'END') {
          try {
            finish(side)
            console.log(`[${side.name}] built in ${((Date.now() - since) / 1000).toFixed(1)} s, ${new Date().toTimeString().slice(0, 8)}`)
          } catch (error) {
            console.error(`[${side.name}] ${error.message}`)
          }
        }
        if (event.code === 'ERROR') console.error(`[${side.name}] build failed: ${event.error?.message ?? event.error}`)
      })
    } else {
      finish(side)
      console.log(`[${side.name}] built in ${((Date.now() - started) / 1000).toFixed(1)} s`)
    }
  } catch (error) {
    failed = true
    console.error(`[${side.name}] build failed: ${error.message ?? error}`)
  }
}
if (!watch) process.exit(failed ? 1 : 0)
