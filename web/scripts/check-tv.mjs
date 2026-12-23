// Is this television build fit for the oldest set (Chromium 53, webOS 4)?
//
//   node scripts/check-tv.mjs [--dir <build dir>] [--url <television page>] [--keys "..."] [--wait ms] [--no-floor]
//
//   --dir       the directory `npm run build -- --out` wrote (default: web/dist)
//   --url       also open this page (http://localhost:<port>/tv...) at 1920 x 1080 and check it live
//   --keys      keys to press before the live check, as in scripts/shot.mjs ("ArrowDown,Enter")
//   --wait      ms to let the page settle before counting (default 1500)
//   --no-floor  open the page without the Chromium 53 simulation (see below)
//
// The live check opens the page with the Chromium 53 floor simulated (scripts/e2e/lib.mjs,
// removeWhatChromium53Lacks): what that engine lacks is deleted before the page runs, so the
// polyfills must restore the language features the bundle uses and DOM features must be guarded.
//
// It fails (exit code 1) when:
//   1. the build is not the legacy television build (a --preview build, a module script in tv.html);
//   2. any script under assets/tv is not ES2016 (es-check): Chromium 53 would stop at the first
//      newer piece of syntax and show nothing;
//   3. the built television CSS contains something DESIGN.md section 11 bans or Chromium 53 lacks:
//      flex/grid gap, CSS grid, inset, aspect-ratio, :is(), :where(), :has(), clamp()/min()/max(),
//      :focus-visible, :focus-within, nesting, font-stretch, font-variation-settings, filter,
//      backdrop-filter, mix-blend-mode, box-shadow, text-shadow, mask, clip-path, position:sticky,
//      display:contents, @container, @layer, color-mix(), or a transition, animation or will-change
//      of anything but transform and opacity;
//   4. with --url: the page throws (under the floor simulation), draws nothing, has more than 400
//      elements or more than 60 focusable elements ([data-focusable], which useTvFocusable stamps,
//      plus any native link, button, field or tabindex element on the stage), does not have exactly
//      one media element, or the <video> element or one of its ancestors is transformed, faded,
//      rounded, bordered, clipped or filtered.
//
// Exit code: 0 every check passed, 1 at least one failed (each failure is listed), 2 called wrongly
// or no television build in --dir.
// Nothing here is a real Chromium 53: syntax is checked by es-check, the runtime by the simulation.
// A missing API that is neither polyfilled nor in the simulation's list only shows on the set; the
// script prints a note when the bundle names one of the usual suspects.
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const web = resolve(import.meta.dirname, '..')
const args = process.argv.slice(2)
const value = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined)
const dir = resolve(value('--dir') ?? join(web, 'dist'))
const url = value('--url')
const assets = join(dir, 'assets', 'tv')

const failures = []
const notes = []
const fail = (text) => failures.push(text)

// --- 1. the right kind of build --------------------------------------------------------------

const pagePath = join(dir, 'tv.html')
if (!existsSync(pagePath) || !existsSync(assets)) {
  console.error(`no television build in ${dir} (tv.html and assets/tv expected). Build first: npm run build -- --out <dir>`)
  process.exit(2)
}
const html = readFileSync(pagePath, 'utf8')
if (/name="bam-build" content="modern-preview"/.test(html)) fail('tv.html is a --preview build: it does not run on the television. Build without --preview.')
if (/<script[^>]+type="module"/.test(html)) fail('tv.html loads a module script: Chromium 53 cannot.')
if (!/<link rel="stylesheet" href="\/assets\/tv\//.test(html)) fail('tv.html does not link a stylesheet under /assets/tv/.')
if ((html.match(/<video[\s>]/g) || []).length !== 1) fail('tv.html must contain exactly one <video> element.')

const scripts = readdirSync(assets).filter((name) => name.endsWith('.js'))
const sheets = readdirSync(assets).filter((name) => name.endsWith('.css'))
if (!scripts.length) fail('no scripts under assets/tv')
if (!sheets.length) fail('no stylesheet under assets/tv')

// --- 2. syntax: ES2016 -------------------------------------------------------------------------

if (scripts.length) {
  const bin = join(web, 'node_modules', '.bin', 'es-check')
  const run = spawnSync(bin, ['es2016', ...scripts.map((name) => join(assets, name)), '--noColor', '--noCache'], { encoding: 'utf8' })
  if (run.status !== 0) {
    // es-check prints a parser stack trace after each error; the file, position and message are what matters.
    const lines = (run.stdout + run.stderr).split('\n').map((line) => line.trim())
    const useful = lines.filter((line) => /erroring file|· error:|^error:|ES-Check Error/.test(line) && !/ES-Check Error:$/.test(line))
    fail(`es-check es2016 failed (Chromium 53 would stop at this syntax and show nothing):\n      ${(useful.length ? useful : lines.slice(0, 12)).join('\n      ')}`)
  } else {
    console.log(`syntax   ok  ${scripts.length} scripts are ES2016 (es-check)`)
  }
  // APIs without a polyfill in this build. Libraries often guard them, so this is a note, not a failure.
  const risky = [
    ['crypto.randomUUID', /\.randomUUID\(/],
    ['ResizeObserver', /new ResizeObserver\(/],
    ['AbortController', /new AbortController\b/],
    ['Element.replaceChildren', /\.replaceChildren\(/],
    ['Element.toggleAttribute', /\.toggleAttribute\(/],
    ['Intl.RelativeTimeFormat / ListFormat / PluralRules', /Intl\.(RelativeTimeFormat|ListFormat|PluralRules)\b/],
    ['navigator.clipboard', /navigator\.clipboard\b/],
  ]
  for (const name of scripts) {
    const code = readFileSync(join(assets, name), 'utf8')
    const found = risky.filter(([, pattern]) => pattern.test(code)).map(([label]) => label)
    if (found.length) notes.push(`${name} mentions APIs Chromium 53 lacks and this build does not polyfill: ${found.join(', ')}. Make sure every use is guarded.`)
  }
}

// --- 3. CSS ------------------------------------------------------------------------------------------

const BANNED_PROPERTIES = [
  [/^(gap|row-gap|column-gap|grid-gap|grid-row-gap|grid-column-gap)$/, 'flex/grid gap'],
  [/^grid(-|$)/, 'CSS grid'],
  [/^inset(-|$)/, 'inset'],
  [/^aspect-ratio$/, 'aspect-ratio'],
  [/^font-stretch$/, 'font-stretch'],
  [/^font-variation-settings$/, 'variable fonts'],
  [/^(-webkit-)?filter$/, 'filter'],
  [/^(-webkit-)?backdrop-filter$/, 'backdrop-filter'],
  [/^mix-blend-mode$/, 'mix-blend-mode'],
  [/^(-webkit-)?box-shadow$/, 'box-shadow'],
  [/^text-shadow$/, 'text-shadow'],
  [/^(-webkit-)?mask(-|$)/, 'mask'],
  [/^(-webkit-)?clip-path$/, 'clip-path'],
]
const BANNED_VALUES = [
  [/(^|[^a-z-])clamp\(/, 'clamp()'],
  [/(^|[^a-z-])(min|max)\(/, 'min() / max()'],
  [/(^|[^a-z-])color-mix\(/, 'color-mix()'],
]
const BANNED_SELECTORS = [
  [/:is\(/, ':is()'],
  [/:where\(/, ':where()'],
  [/:has\(/, ':has()'],
  [/:focus-visible/, ':focus-visible'],
  [/:focus-within/, ':focus-within'],
  [/&/, 'nesting'],
]
const MOVABLE = ['transform', 'opacity']

/** Splits a declaration block into [property, value] pairs, respecting brackets and quotes. */
function declarations(body) {
  const out = []
  let depth = 0
  let quote = ''
  let start = 0
  for (let i = 0; i <= body.length; i++) {
    const c = body[i]
    if (quote) {
      if (c === quote && body[i - 1] !== '\\') quote = ''
      continue
    }
    if (c === '"' || c === "'") quote = c
    else if (c === '(') depth++
    else if (c === ')') depth--
    else if ((c === ';' && depth === 0) || i === body.length) {
      const piece = body.slice(start, i)
      const colon = piece.indexOf(':')
      if (colon > 0) out.push([piece.slice(0, colon).trim().toLowerCase(), piece.slice(colon + 1).trim()])
      start = i + 1
    }
  }
  return out
}

/** Property names a transition or will-change value names (durations, easings and delays removed). */
function movedProperties(value) {
  const names = []
  for (const part of value.split(/,(?![^(]*\))/)) {
    const words = part.trim().replace(/(cubic-bezier|steps)\([^)]*\)/g, ' ').split(/\s+/).filter(Boolean)
    for (const word of words) {
      if (/^[\d.+-]/.test(word)) continue
      if (/^(ease|ease-in|ease-out|ease-in-out|linear|step-start|step-end|var\(.*|normal|allow-discrete)$/.test(word)) continue
      names.push(word.toLowerCase())
    }
  }
  return names
}

function checkDeclaration(where, property, valueText, inKeyframes) {
  const lower = valueText.toLowerCase()
  const say = (what) => fail(`${where}  ${what}:  ${property}: ${valueText.slice(0, 90)}`)
  if (property.startsWith('--')) return
  for (const [pattern, what] of BANNED_PROPERTIES) if (pattern.test(property)) say(what)
  // Strings (font names, urls) are not code: look at the value without them.
  const bare = lower.replace(/"[^"]*"|'[^']*'|url\([^)]*\)/g, ' ')
  for (const [pattern, what] of BANNED_VALUES) if (pattern.test(bare)) say(what)
  if (property === 'display' && /(^|\s)(inline-)?grid(\s|$)/.test(bare)) say('CSS grid')
  if (property === 'display' && /contents/.test(bare)) say('display: contents (Chromium 65)')
  if (property === 'position' && /sticky/.test(bare)) say('position: sticky (Chromium 56)')
  if (property === 'transition' || property === 'transition-property' || property === 'will-change') {
    const moved = movedProperties(bare).filter((n) => n !== 'none' && n !== 'auto')
    const wrong = moved.filter((n) => MOVABLE.indexOf(n) < 0)
    // A transition without a property name animates everything.
    if (property === 'transition' && !moved.length && bare !== 'none') say('transition of "all" (only transform and opacity may change over time)')
    else if (wrong.length) say(`${property} of ${wrong.join(', ')} (only transform and opacity may change over time)`)
  }
  if (inKeyframes && MOVABLE.indexOf(property) < 0 && property !== 'animation-timing-function') {
    say('keyframes change something other than transform and opacity')
  }
}

function checkCss(file, source) {
  const css = source.replace(/\/\*[\s\S]*?\*\//g, '')
  let i = 0
  /** Stack of what the parser is inside: { type: 'at' | 'rule' | 'keyframes', name } */
  const stack = []
  let chunk = ''
  let quote = ''
  let parens = 0
  const where = () => `${file}${stack.length ? ` (${stack.map((s) => s.name).join(' > ').slice(0, 80)})` : ''}`
  const flush = () => {
    // Declarations that sit directly in the current block.
    const top = stack[stack.length - 1]
    if (top && (top.type === 'rule' || top.type === 'frame' || top.type === 'face')) {
      for (const [property, text] of declarations(chunk)) checkDeclaration(where(), property, text, top.type === 'frame')
    }
    chunk = ''
  }
  for (; i < css.length; i++) {
    const c = css[i]
    if (quote) {
      chunk += c
      if (c === quote && css[i - 1] !== '\\') quote = ''
      continue
    }
    if (c === '"' || c === "'") {
      quote = c
      chunk += c
    } else if (c === '(') {
      parens++
      chunk += c
    } else if (c === ')') {
      parens--
      chunk += c
    } else if (c === '{' && parens === 0) {
      // Everything since the last ; or } is this block's prelude; what came before it are declarations.
      const cut = Math.max(chunk.lastIndexOf(';'), -1)
      const prelude = chunk.slice(cut + 1).trim()
      chunk = chunk.slice(0, cut + 1)
      flush()
      const parent = stack[stack.length - 1]
      if (prelude.startsWith('@')) {
        const name = prelude.split(/[\s(]/)[0].toLowerCase()
        if (name === '@container' || name === '@layer') fail(`${where()}  ${name} (not on Chromium 53)`)
        if (name === '@supports' && /selector\(/.test(prelude)) fail(`${where()}  @supports selector() (not on Chromium 53)`)
        const type = /keyframes$/.test(name) ? 'keyframes' : name === '@font-face' ? 'face' : 'at'
        stack.push({ type, name: prelude.slice(0, 40) })
      } else if (parent && parent.type === 'keyframes') {
        stack.push({ type: 'frame', name: prelude })
      } else {
        if (parent && (parent.type === 'rule' || parent.type === 'frame')) fail(`${where()}  nesting: "${prelude.slice(0, 60)}" inside a rule`)
        for (const [pattern, what] of BANNED_SELECTORS) if (pattern.test(prelude)) fail(`${where()}  ${what} in selector: ${prelude.slice(0, 90)}`)
        stack.push({ type: 'rule', name: prelude })
      }
    } else if (c === '}' && parens === 0) {
      flush()
      stack.pop()
    } else {
      chunk += c
    }
  }
}

for (const name of sheets) {
  const before = failures.length
  checkCss(name, readFileSync(join(assets, name), 'utf8'))
  if (failures.length === before) console.log(`css      ok  ${name} contains nothing banned`)
}

// --- 4. the live page ------------------------------------------------------------------------------------

if (url) {
  const { launch, press, installFloor, floorRemoved, guardPictures } = await import('./e2e/lib.mjs')
  const floor = !args.includes('--no-floor')
  const browser = await launch()
  try {
    const context = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 })
    if (floor) await installFloor(context)
    // The demo's picture proxy would fetch from the catalogue's real picture hosts.
    await guardPictures(context)
    const page = await context.newPage()
    const thrown = []
    page.on('pageerror', (error) => thrown.push(error.message))
    await page.goto(url, { waitUntil: 'load' })
    await page.waitForTimeout(Number(value('--wait') ?? 1500))
    if (value('--keys')) {
      await press(page, value('--keys'))
      await page.waitForTimeout(600)
    }
    const removed = floor ? await floorRemoved(page) : []
    const live = await page.evaluate(() => {
      const media = document.querySelectorAll('video, audio')
      const problems = []
      let node = media[0]
      while (node && node.nodeType === 1 && node !== document.documentElement) {
        const s = getComputedStyle(node)
        const tag = node.id ? `#${node.id}` : node.tagName.toLowerCase()
        if (s.transform !== 'none') problems.push(`${tag} is transformed`)
        if (s.opacity !== '1') problems.push(`${tag} has opacity ${s.opacity}`)
        if (parseFloat(s.borderTopLeftRadius) > 0) problems.push(`${tag} has rounded corners`)
        if (s.filter !== 'none') problems.push(`${tag} has a filter`)
        if (s.clipPath && s.clipPath !== 'none') problems.push(`${tag} has a clip-path`)
        if (parseFloat(s.borderTopWidth) > 0) problems.push(`${tag} has a border`)
        node = node.parentElement
      }
      // Slabs in the plate's colour: there may be one focused thing on a television screen.
      const plates = []
      for (const el of document.querySelectorAll('#stage *')) {
        const s = getComputedStyle(el)
        if (s.backgroundColor !== 'rgb(243, 238, 223)') continue
        const r = el.getBoundingClientRect()
        if (r.width < 96 || r.height < 60) continue
        let shown = true
        for (let p = el; p && p.nodeType === 1; p = p.parentElement) if (getComputedStyle(p).opacity === '0' || getComputedStyle(p).visibility === 'hidden') shown = false
        if (shown) plates.push(el.className)
      }
      const focusable = document.querySelectorAll(
        '[data-focusable], #stage a[href], #stage button, #stage input, #stage select, #stage textarea, #stage [tabindex]:not([tabindex="-1"])',
      )
      return {
        elements: document.querySelectorAll('body *').length,
        drawn: document.querySelectorAll('#stage *').length,
        focusable: focusable.length,
        media: media.length,
        problems,
        plates,
        build: (document.querySelector('meta[name="bam-build"]') || { content: '' }).content,
      }
    })
    if (live.build !== 'legacy') fail(`${url} is not serving the legacy television build (bam-build: "${live.build}")`)
    if (thrown.length) fail(`the page threw${floor ? ' (Chromium 53 simulated)' : ''}: ${thrown.slice(0, 5).join(' | ')}`)
    if (live.drawn < 3) fail('the page drew nothing on the stage')
    if (live.elements > 400) fail(`${live.elements} DOM elements on screen (budget 400)`)
    if (live.focusable > 60) fail(`${live.focusable} focusable elements on screen (budget 60)`)
    if (live.media !== 1) fail(`${live.media} media elements on the page (there must be exactly one <video>)`)
    for (const problem of live.problems) fail(`video: ${problem} (the <video> element and its ancestors must stay untouched)`)
    if (live.plates.length > 1) notes.push(`${live.plates.length} fildisi slabs are visible (${live.plates.join(', ')}): a television screen has one plate.`)
    console.log(`floor    ${floor ? `Chromium 53 simulated: ${removed.length} newer built-ins removed before the page ran` : 'not simulated (--no-floor)'}`)
    console.log(`page     ${live.elements} elements (max 400), ${live.focusable} focusable (max 60), ${live.media} media element, ${live.plates.length} plate`)
  } catch (error) {
    fail(`could not check ${url}: ${error.message}`)
  } finally {
    await browser.close()
  }
}

for (const note of notes) console.log(`note     ${note}`)
if (failures.length) {
  console.log(`\ncheck-tv FAILED (${failures.length}):`)
  for (const failure of failures) console.log(`  - ${failure}`)
  process.exit(1)
}
console.log('check-tv passed')
