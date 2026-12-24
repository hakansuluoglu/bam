// Helpers for behaviour scripts: start Chrome, open the television or the phone page of a Bam
// server, press remote keys, look at the <video> element, call the API.
//
// A script is a plain Node file:
//
//   import { run, launch, openTv, press, expect } from './lib.mjs'
//   run('the plate moves down', async ({ base }) => {
//     const browser = await launch()
//     const tv = await openTv(browser, base)
//     await press(tv.page, 'ArrowDown,ArrowDown,Enter')
//     expect(tv.errors.length === 0, 'no page errors')
//     await browser.close()
//   })
//
// The server address comes from --url, then BAM_URL, then http://localhost:8790 (the demo default).
// Only ever point it at a demo server you started yourself.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright-core'

export const SIZES = {
  tv: { width: 1920, height: 1080 },
  phone: { width: 393, height: 852 },
  desktop: { width: 1440, height: 900 },
}

const IPHONE_AGENT =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'

/** --name value from the command line, or undefined. */
export function arg(name) {
  const at = process.argv.indexOf(`--${name}`)
  return at >= 0 ? process.argv[at + 1] : undefined
}

export function baseUrl() {
  return (arg('url') ?? process.env.BAM_URL ?? 'http://localhost:8790').replace(/\/+$/, '').replace(/\/tv$/, '')
}

/** Installed Google Chrome, headless, allowed to start video without a touch. */
export async function launch({ headless = true } = {}) {
  return chromium.launch({
    channel: 'chrome',
    headless,
    args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio'],
  })
}

/**
 * The Chromium 53 floor, simulated. No real webOS 4 engine is at hand, so the television page is
 * opened in current Chrome with the built-in features Chromium 53 lacks deleted before any page
 * script runs. ECMAScript features must then come back from the legacy build's polyfill chunk;
 * DOM features stay gone, so a page error here is a real gap on the oldest sets. It cannot show
 * CSS or rendering differences, and it does not undo `once` in addEventListener options (55+),
 * which Chromium 53 silently ignores. Runs inside the page: keep it self-contained.
 */
function removeWhatChromium53Lacks() {
  const removed = []
  const drop = (owner, name, label) => {
    try {
      if (owner && Object.prototype.hasOwnProperty.call(owner, name) && delete owner[name]) removed.push(label)
    } catch (error) {
      // A property the engine will not let go of is left in place.
    }
  }
  const proto = (C) => (C ? C.prototype : null)
  const g = window
  // ECMAScript (the polyfill chunk is expected to restore what the bundle uses)
  for (const name of ['entries', 'values', 'getOwnPropertyDescriptors', 'fromEntries', 'hasOwn']) drop(Object, name, `Object.${name}`)
  for (const name of ['padStart', 'padEnd', 'trimStart', 'trimEnd', 'matchAll', 'replaceAll', 'at']) drop(proto(String), name, `String.prototype.${name}`)
  for (const name of ['flat', 'flatMap', 'at', 'findLast', 'findLastIndex', 'values', 'toSorted', 'toReversed']) drop(proto(Array), name, `Array.prototype.${name}`)
  drop(proto(Promise), 'finally', 'Promise.prototype.finally')
  for (const name of ['allSettled', 'any', 'withResolvers']) drop(Promise, name, `Promise.${name}`)
  drop(proto(Symbol), 'description', 'Symbol.prototype.description')
  // globalThis (71) stays: Playwright's own evaluate wrapper needs it, and the build polyfills it on use.
  for (const name of ['queueMicrotask', 'structuredClone', 'WeakRef', 'FinalizationRegistry']) drop(g, name, name)
  if (g.Intl) {
    for (const name of ['PluralRules', 'RelativeTimeFormat', 'ListFormat', 'Segmenter', 'DisplayNames', 'Locale']) drop(g.Intl, name, `Intl.${name}`)
    drop(proto(g.Intl.DateTimeFormat), 'formatToParts', 'Intl.DateTimeFormat.prototype.formatToParts')
  }
  // DOM (nothing restores these: a use must be guarded)
  for (const name of ['AbortController', 'AbortSignal', 'ResizeObserver', 'ResizeObserverEntry', 'PointerEvent', 'customElements', 'visualViewport']) drop(g, name, name)
  for (const C of [g.Element, g.Document, g.DocumentFragment]) {
    for (const name of ['append', 'prepend', 'replaceChildren']) drop(proto(C), name, `${C.name}.prototype.${name}`)
  }
  for (const C of [g.Element, g.CharacterData, g.DocumentType]) {
    for (const name of ['before', 'after', 'replaceWith']) drop(proto(C), name, `${C.name}.prototype.${name}`)
  }
  for (const name of ['toggleAttribute', 'getAttributeNames', 'scrollTo', 'scrollBy']) drop(proto(g.Element), name, `Element.prototype.${name}`)
  for (const name of ['getRootNode', 'isConnected']) drop(proto(g.Node), name, `Node.prototype.${name}`)
  for (const name of ['clipboard', 'mediaSession', 'userActivation']) drop(proto(g.Navigator), name, `navigator.${name}`)
  drop(proto(g.Crypto), 'randomUUID', 'crypto.randomUUID')
  Object.defineProperty(window, '__bamFloor', { value: removed, enumerable: false })
}

/** Applies the Chromium 53 floor simulation to every page later opened in this browser context. */
export async function installFloor(context) {
  await context.addInitScript(removeWhatChromium53Lacks)
}

/**
 * Pictures never reach the server from a script. The made-up demo catalogue names no picture, and the
 * demo serves only cached ones, but a demo started with PICTURES=1 and a DEMO_CATALOG file would fetch
 * from that catalogue's picture hosts, which a script must never cause; the page answers a 404 with
 * its typographic stand-in by design. Installed on the context before any page of it loads.
 */
export async function guardPictures(context) {
  await context.route(
    (url) => url.pathname === '/img',
    (route) => route.fulfill({ status: 404, contentType: 'application/json', body: '{"error":"no picture in tests"}' }),
  )
}

/**
 * Console lines that are designed answers, not faults, by the address and status the browser
 * reports: a picture that answers 404 (the typographic stand-in follows), and a stream request
 * answering 409 after another screen took the connection (docs/api.md, "Who gets the connection").
 */
const EXPECTED = [
  { path: /^\/img$/, status: /status of 404/ },
  { path: /^\/(live|vod|hls)\//, status: /status of 409/ },
]

function expectedLine(text, url) {
  if (!/^Failed to load resource/.test(text) || !url) return false
  let path = ''
  try {
    path = new URL(url).pathname
  } catch {
    return false
  }
  return EXPECTED.some((rule) => rule.path.test(path) && rule.status.test(text))
}

/** Every page any script opens; `logErrors` writes their console errors where the gate runner reads them. */
const openedPages = []

/**
 * Collects a page's uncaught exceptions and console errors. `errors` has all of them as text,
 * including the browser's own "Failed to load resource" lines; `unexpected` the same minus the
 * designed answers listed in EXPECTED (a picture 404, a stream 409 after a take-over); `exceptions`
 * the uncaught exceptions only. Pages opened with openTv, openPhone and openDesktop are watched
 * already; call this for a page a script opens itself (context.newPage()).
 */
export function watchPage(page, name = 'page') {
  const errors = []
  const unexpected = []
  const exceptions = []
  page.on('pageerror', (error) => {
    exceptions.push(error.message)
    errors.push(`exception: ${error.message}`)
    unexpected.push(`exception: ${error.message}`)
  })
  page.on('console', (message) => {
    if (message.type() !== 'error') return
    const where = message.location() ? message.location().url : ''
    const line = `console: ${message.text()}${where ? ` (${where})` : ''}`
    errors.push(line)
    if (!expectedLine(message.text(), where)) unexpected.push(line)
  })
  const watched = { errors, unexpected, exceptions, name }
  openedPages.push(watched)
  return watched
}

async function open(browser, url, { viewport, userAgent, touch = false, wait = 'load', floor = false, name = '' }) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 1, userAgent, hasTouch: touch, isMobile: touch })
  if (floor) await installFloor(context)
  await guardPictures(context)
  const page = await context.newPage()
  const opened = Object.assign({ page, context }, watchPage(page, name || url))
  await page.goto(url, { waitUntil: wait })
  return opened
}

/** Console errors and exceptions, minus the designed answers, of every page this script opened. */
export function unexpectedErrors() {
  const out = []
  for (const o of openedPages) for (const line of o.unexpected) out.push(`${o.name}: ${line}`)
  return out
}

/**
 * The gate runner sets BAM_E2E_LOG to a directory; each script leaves the console errors of its
 * pages there (one JSON file per script), and G10 fails if any script left one.
 */
function logErrors(name) {
  const dir = process.env.BAM_E2E_LOG
  if (!dir) return
  mkdirSync(dir, { recursive: true })
  const file = join(dir, `${name.replace(/[^a-z0-9]+/gi, '-').slice(0, 60)}.json`)
  writeFileSync(file, JSON.stringify({ script: name, errors: unexpectedErrors() }, null, 2))
}

/**
 * The address of the television page as the television opens it. The page counts as the television
 * only on webOS or when the television app's shell opened it (`shell=` in the address); in desktop
 * Chrome it would register as a computer. `shell=test` is the scripts' switch for it, and the page
 * keeps it for the tab's life (a reload or a later address without it in the same tab still counts).
 * `query` is appended, e.g. 'screen=films'. Pass `shell: null` for the page as a computer's browser
 * opens it by hand.
 */
export function tvAddress(base = baseUrl(), query = '', { shell = 'test' } = {}) {
  const parts = [shell === null ? '' : `shell=${shell}`, query].filter(Boolean)
  return `${base}/tv${parts.length ? `?${parts.join('&')}` : ''}`
}

/**
 * Opens the television page at 1920 x 1080 (at tvAddress) and waits until the shell has drawn.
 * `query` is appended to /tv, e.g. 'screen=films' or 'engine=mse'.
 * `floor` (default true) opens it with what Chromium 53 lacks removed (see removeWhatChromium53Lacks).
 * Pass `floor: false` only for a path that never runs on Chromium 53, such as the mpegts.js fallback.
 * `shell: null` opens /tv the way a computer's browser does when someone types it: it registers as a
 * computer ("desktop"), not as the television.
 */
export async function openTv(browser, base = baseUrl(), { query = '', size = SIZES.tv, ready = true, floor = true, name = '', shell = 'test' } = {}) {
  const opened = await open(browser, tvAddress(base, query, { shell }), { viewport: size, floor, name: name || `tv${query ? `?${query}` : ''}` })
  if (ready) await waitForStage(opened)
  return opened
}

/**
 * Waits until the television shell has drawn; a page that threw instead fails at once with its
 * exception. Console errors (a missing logo, say) do not stop it.
 */
async function waitForStage(opened, timeout = 30000) {
  const until = Date.now() + timeout
  while (Date.now() < until) {
    if (opened.exceptions.length) throw new Error(`the television page threw: ${opened.exceptions.join(' | ')}`)
    const drawn = await opened.page.evaluate(() => document.querySelectorAll('#stage *').length)
    if (drawn > 2) return
    await opened.page.waitForTimeout(100)
  }
  throw new Error('the television page drew nothing within 30 s')
}

/** The features the floor simulation removed in this page (empty when it ran without it). */
export async function floorRemoved(page) {
  return page.evaluate(() => (window.__bamFloor ? window.__bamFloor.slice() : []))
}

/** Opens the phone page at 393 x 852 as an iPhone would announce itself (it registers as a phone). */
export async function openPhone(browser, base = baseUrl(), { path = '/', size = SIZES.phone, ready = true, name = '' } = {}) {
  const opened = await open(browser, `${base}${path}`, { viewport: size, userAgent: IPHONE_AGENT, touch: true, name: name || `phone ${path}` })
  if (ready) await opened.page.waitForFunction(() => document.querySelectorAll('#app *').length > 1, null, { timeout: 30000 })
  return opened
}

/** Opens the phone and desktop page in a desktop window (1440 x 900). At that width it moves to the television stage. */
export async function openDesktop(browser, base = baseUrl(), { path = '/', size = SIZES.desktop, name = '' } = {}) {
  return open(browser, `${base}${path}`, { viewport: size, name: name || `desktop ${path}` })
}

/** Remote keys that have no keyboard name, by the keyCode the television sends. */
const REMOTE = {
  Back: 461, Red: 403, Green: 404, Yellow: 405, Blue: 406,
  ChannelUp: 33, ChannelDown: 34, Play: 415, Pause: 19, Stop: 413, Rewind: 412, Forward: 417,
}
const ALIAS = { OK: 'Enter', Tamam: 'Enter', Up: 'ArrowUp', Down: 'ArrowDown', Left: 'ArrowLeft', Right: 'ArrowRight', Geri: 'Back' }

async function remoteKey(page, code, type) {
  const session = await page.context().newCDPSession(page)
  await session.send('Input.dispatchKeyEvent', { type, windowsVirtualKeyCode: code, nativeVirtualKeyCode: code })
  await session.detach()
}

export async function keyDown(page, key) {
  const name = ALIAS[key] ?? key
  if (REMOTE[name]) return remoteKey(page, REMOTE[name], 'rawKeyDown')
  return page.keyboard.down(name)
}

export async function keyUp(page, key) {
  const name = ALIAS[key] ?? key
  if (REMOTE[name]) return remoteKey(page, REMOTE[name], 'keyUp')
  return page.keyboard.up(name)
}

/**
 * Presses keys one after another. `keys` is an array or a comma-separated list of: ArrowUp,
 * ArrowDown, ArrowLeft, ArrowRight, Enter (or OK), Back (the television's 461), Red, Green, Yellow,
 * Blue, ChannelUp, ChannelDown, Play, Pause, Stop, Rewind, Forward, 0 to 9, Escape, and
 * "Hold:Enter:700" (key held for that many ms: the long Tamam) or "Wait:500".
 */
export async function press(page, keys, { delay = 120 } = {}) {
  const list = Array.isArray(keys) ? keys : String(keys).split(',').map((k) => k.trim()).filter(Boolean)
  for (const key of list) {
    if (key.startsWith('Wait:')) {
      await page.waitForTimeout(Number(key.split(':')[1]))
      continue
    }
    if (key.startsWith('Hold:')) {
      const [, name, ms] = key.split(':')
      await keyDown(page, name)
      await page.waitForTimeout(Number(ms ?? 700))
      await keyUp(page, name)
    } else {
      await keyDown(page, key)
      await page.waitForTimeout(30)
      await keyUp(page, key)
    }
    await page.waitForTimeout(delay)
  }
}

/** What the page's <video> element is doing right now. */
export async function videoState(page) {
  return page.evaluate(() => {
    const v = document.querySelector('video')
    if (!v) return null
    const b = v.buffered
    return {
      currentTime: v.currentTime,
      readyState: v.readyState,
      networkState: v.networkState,
      paused: v.paused,
      ended: v.ended,
      width: v.videoWidth,
      height: v.videoHeight,
      duration: v.duration,
      bufferedEnd: b.length ? b.end(b.length - 1) : 0,
      src: v.currentSrc || v.src,
      error: v.error ? v.error.code : 0,
    }
  })
}

/** Resolves true when the picture really moves: currentTime grows by `seconds` within `timeout` ms. */
export async function waitForPlaying(page, { seconds = 1, timeout = 20000 } = {}) {
  const until = Date.now() + timeout
  let first = null
  while (Date.now() < until) {
    const state = await videoState(page)
    if (state && state.readyState >= 2) {
      if (first === null) first = state.currentTime
      else if (state.currentTime - first >= seconds) return true
    }
    await page.waitForTimeout(250)
  }
  return false
}

/** Calls the server's API from Node. Returns { status, body }. */
export async function api(base, path, { method = 'GET', body } = {}) {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await res.text()
  let json = null
  try {
    json = text ? JSON.parse(text) : null
  } catch {
    json = text
  }
  return { status: res.status, body: json }
}

/** The device id this page saved for itself ('tv', 'phone' or 'desktop'), or null. */
export async function deviceId(page, kind) {
  return page.evaluate((k) => localStorage.getItem(`bam.device.${k}`), kind)
}

/** Polls `read` until `test(value)` is true; returns the value, or throws after `timeout` ms. */
export async function waitFor(read, test, { timeout = 10000, every = 200, what = 'condition' } = {}) {
  const until = Date.now() + timeout
  let value
  while (Date.now() < until) {
    value = await read()
    if (test(value)) return value
    await new Promise((r) => setTimeout(r, every))
  }
  throw new Error(`timed out waiting for ${what}; last value: ${JSON.stringify(value)}`)
}

/** Element counts of the television page: the budgets are 400 elements and 60 focusable ones. */
export async function domCounts(page) {
  return page.evaluate(() => ({
    elements: document.querySelectorAll('body *').length,
    focusable: document.querySelectorAll('[data-focusable]').length,
    media: document.querySelectorAll('video, audio').length,
  }))
}

export function expect(condition, message) {
  if (!condition) throw new Error(`expected: ${message}`)
  console.log(`  ok  ${message}`)
}

/**
 * Runs one script: prints PASS or FAIL with the reason and sets the exit code (0 pass, 1 fail).
 * `fn` gets { base }. Close what you open; a browser left open is closed here.
 */
export async function run(name, fn) {
  const base = baseUrl()
  console.log(`${name}  (${base})`)
  const opened = []
  const original = chromium.launch.bind(chromium)
  chromium.launch = async (...options) => {
    const browser = await original(...options)
    opened.push(browser)
    return browser
  }
  let failed = false
  try {
    await fn({ base })
    console.log('PASS')
  } catch (error) {
    failed = true
    console.log(`FAIL  ${error.message}`)
  } finally {
    for (const browser of opened) await browser.close().catch(() => {})
    logErrors(name)
  }
  process.exit(failed ? 1 : 0)
}
