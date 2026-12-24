// Helpers for the behaviour gates (g01 to g10, run together by gates.mjs). They add to lib.mjs and
// tv-player-lib.mjs what more than one gate needs: the phone page as Chrome can play it, hiding the
// television page, the relay's upstream count, the console-error check every gate ends with, and
// the phone audit of SPEC 12 the phone screens' gates run on every state.
// Only ever point them at a demo server you started yourself.
import { api, expect, openPhone, unexpectedErrors, waitFor } from './lib.mjs'
import { upstreams } from './tv-player-lib.mjs'

/**
 * The phone page as an iPhone announces itself, playing through hls.js: Chrome has no native HLS,
 * so `engine=hlsjs` keeps the iPhone user agent off the Safari-only path.
 */
export function openPhonePlayer(browser, base, path = '/') {
  const glue = path.indexOf('?') >= 0 ? '&' : '?'
  return openPhone(browser, base, { path: `${path}${glue}engine=hlsjs` })
}

/** Leaves a page of its own (the player, the Kumanda layer) the way a person does: "Küçült", else back. */
export async function toTabs(page) {
  // A page just loaded may not have drawn yet: going back then would leave the app altogether.
  await page.waitForSelector('.app-tab, .ui-min', { timeout: 10000 }).catch(() => {})
  for (let i = 0; i < 3 && !(await page.locator('.app-tab').count()); i++) {
    const min = page.locator('.ui-min')
    if (await min.count()) await min.first().click()
    else await page.goBack()
    await page.locator('.app-tab').first().waitFor({ timeout: 3000 }).catch(() => {})
  }
}

/**
 * The Kumanda layer (SPEC 6.4: the plate, "Telefona al", the versions, the key row) from wherever the
 * page is: a page of its own is left first, then a tap on the strip of what another screen plays opens
 * the layer at /kumanda. The one place the scripts know how the layer is reached.
 */
export async function toKumanda(page) {
  await toTabs(page)
  const strip = page.locator('.strip-body[aria-label="Kumandayı aç"]')
  await strip.waitFor({ timeout: 15000 })
  await strip.click()
  await page.waitForSelector('.remote .ui-keys', { timeout: 10000 })
}

/**
 * What a start here led to (a row, a version, a film): 'ask' when the one-connection question
 * (SPEC 4.8) opened over the page because another screen has the stream, else the player's state
 * ('playing', 'starting', ...). Null until one of them shows.
 */
export function startedOrAsked(page) {
  return page.evaluate(() => {
    if (document.querySelector('.ui-sheet-wrap--shown .ui-ask')) return 'ask'
    const p = document.querySelector('[data-player]')
    return p ? p.getAttribute('data-player') : null
  })
}

/**
 * A start here: waits for the question or the player, and answers the question with its first
 * choice ("Telefonda aç", "Bilgisayarda aç"), which takes the connection. Returns what showed first.
 */
export async function startHere(page, { timeout = 30000 } = {}) {
  const shown = await waitFor(() => startedOrAsked(page), (s) => !!s && s !== 'empty' && s !== 'idle', { timeout, every: 150, what: 'the question or the player' })
  if (shown === 'ask') {
    await page.locator('.ui-sheet-wrap--shown .ui-ask .ui-pick').first().click()
    await page.waitForSelector('[data-player]', { timeout: 15000 })
  }
  return shown
}

/** The strip's lines as drawn: a title and a second line, or a match's two sides. */
export function stripLines(page, kind = '') {
  return page.evaluate((k) => {
    const strip = document.querySelector(`.strip${k ? `.strip--${k}` : ''}`)
    if (!strip) return null
    const text = (q) => [...strip.querySelectorAll(q)].map((e) => e.textContent.trim())
    return { title: text('.strip-title')[0] || null, sides: text('.strip-side-name'), where: text('.strip-where-text')[0] || null }
  }, kind)
}

/**
 * What the strip should name for a channel (SPEC 2.2): the match the guide puts on it now (its two
 * sides, or its name), else the channel. Read from /api/today at run time.
 */
export async function stripNameFor(base, channelId, channelName) {
  const view = (await api(base, '/api/today')).body
  const now = view && view.now
  const on = view ? view.events.filter((e) => (e.state === 'live' || (e.state === 'soon' && e.start <= now)) && e.stop > now && e.channels.some((c) => c.channelId === channelId && c.certainty === 'guide')) : []
  const event = on[0]
  if (!event) return { title: channelName, sides: [] }
  if (event.sides) return { title: null, sides: [event.sides.home, event.sides.away] }
  return { title: event.title || null, sides: [] }
}

/** The search field at the top of Kanallar (SPEC 5), focused. */
export async function toSearch(page) {
  await toTabs(page)
  await page.locator('.app-tab', { hasText: 'Kanallar' }).first().click()
  await page.waitForSelector('.ui-searchbar .ui-search-input', { timeout: 20000 })
}

/**
 * Headless Chrome cannot put a tab in the background: `document.hidden` is overridden and the
 * `visibilitychange` event webOS sends on Home or an input switch is dispatched.
 */
export function setHidden(page, hidden) {
  return page.evaluate((h) => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => h })
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (h ? 'hidden' : 'visible') })
    document.dispatchEvent(new Event('visibilitychange'))
  }, hidden)
}

export async function relay(base) {
  return (await api(base, '/api/relay/status')).body
}

/** Waits until the provider connection is free (a held channel of an earlier run lets go after its warm-up hold). */
export async function idleRelay(base, timeout = 150000) {
  const started = Date.now()
  const done = await waitFor(() => relay(base), (st) => upstreams(st) === 0, { what: 'an idle relay', timeout, every: 1000 })
  const waited = Date.now() - started
  if (waited > 1500) console.log(`  ..  waited ${Math.round(waited / 1000)} s for the provider connection to be free`)
  return done
}

/** The device as the server lists it. */
export async function deviceOf(base, id) {
  return ((await api(base, '/api/devices')).body.devices || []).find((d) => d.id === id) || null
}

/** Every gate ends with this: no page threw, and no console error that is not a designed answer. */
export function noConsoleErrors() {
  const left = unexpectedErrors()
  expect(left.length === 0, `no console errors or exceptions on any page of this gate${left.length ? `: ${left.slice(0, 5).join(' | ')}` : ''}`)
}

/** A channel of a home group other than `not`, with a working version: read from the server at run time. */
export async function otherChannel(base, not, { group } = {}) {
  const groups = (await api(base, '/api/groups?kind=live')).body.groups.filter((g) => !g.hidden && !g.abroad && g.count >= 3)
  const from = group ? groups.find((g) => g.id === group) || groups[0] : groups[0]
  const list = (await api(base, `/api/channels?group=${encodeURIComponent(from.id)}&limit=30`)).body.items
  const found = list.find((c) => c.id !== not && c.variants.some((v) => !v.resting && !String(v.id).endsWith('404')))
  return { group: from, channel: found }
}

// --- the phone audit (SPEC 12) -------------------------------------------------------------------

/** An installed iPhone app: the status bar and the home indicator take their room (DESIGN.md 8). */
const STANDALONE = ':root{--status:54px!important;--home:34px!important}'

/** Emulates an installed iPhone app's insets on a page already open. */
export async function standalone(page) {
  await page.addStyleTag({ content: STANDALONE })
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
}

/**
 * The phone audit (SPEC 12) on what is visible and not covered: text under 15 px, tap targets under
 * 44 px, text below the top of the home area outside the tab bar, ellipsis-cut text, and a page wider
 * than the window. Cut text is kept apart where it is allowed: the strip's names end their ladder in
 * an ellipsis (its where line does not), and `cutAllowed` names elements whose ellipsis the SPEC asks
 * for (a band's competition).
 */
export function phoneAudit(page, cutAllowed = '') {
  return page.evaluate((allowed) => {
    const out = { small: [], targets: [], home: [], cut: [], stripCut: [], allowedCut: [], sideways: [] }
    const H = innerHeight
    const homeH = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--home')) || 0
    const visible = (el) => {
      const r = el.getBoundingClientRect()
      if (r.width < 1 || r.height < 1) return false
      const s = getComputedStyle(el)
      return s.visibility !== 'hidden' && s.display !== 'none' && r.bottom > 0 && r.top < H
    }
    const covered = (el) => {
      const r = el.getBoundingClientRect()
      const x = Math.min(innerWidth - 1, Math.max(0, r.left + Math.min(r.width / 2, 20)))
      const y = Math.min(H - 1, Math.max(0, r.top + r.height / 2))
      const top = document.elementFromPoint(x, y)
      return !!top && !el.contains(top) && !top.contains(el) && top.id !== 'video'
    }
    for (const el of document.querySelectorAll('#app *, .ui-toast-wrap *')) {
      if (el.closest('.lib-poster') || el.closest('svg') || !visible(el) || covered(el)) continue
      const s = getComputedStyle(el)
      const r = el.getBoundingClientRect()
      const label = (el.getAttribute('aria-label') || el.textContent.trim()).slice(0, 28)
      if ([...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) {
        if (parseFloat(s.fontSize) < 15) out.small.push(`${label} ${s.fontSize}`)
        if (homeH && r.bottom > H - homeH + 1 && !el.closest('.app-tabs')) out.home.push(`${label} ${Math.round(r.bottom)}`)
        if (s.textOverflow === 'ellipsis' && el.scrollWidth > el.clientWidth + 1) {
          // The strip's names run their ladder to an ellipsis (SPEC 2.2); its where line has a
          // ladder of its own and is never cut.
          if (el.closest('.strip') && !el.matches('.strip-where-text')) out.stripCut.push(label)
          else if (allowed && el.matches(allowed)) out.allowedCut.push(label)
          else out.cut.push(label)
        }
      }
      if (el.tagName === 'BUTTON' || el.tagName === 'INPUT' || el.getAttribute('role') === 'button') {
        if (r.width < 44 || r.height < 44) out.targets.push(`${label} ${Math.round(r.width)}x${Math.round(r.height)}`)
      }
    }
    if (document.documentElement.scrollWidth > innerWidth + 1) out.sideways.push(`${document.documentElement.scrollWidth} > ${innerWidth}`)
    return out
  }, cutAllowed)
}

/** The audit as checks: each rule passes or the gate fails, naming what broke it. */
export async function audited(page, where, { cutAllowed = '' } = {}) {
  const found = await phoneAudit(page, cutAllowed)
  const list = (xs) => (xs.length ? ` (${xs.slice(0, 4).join(', ')})` : '')
  expect(found.small.length === 0, `${where}: no text under 15 px${list(found.small)}`)
  expect(found.targets.length === 0, `${where}: no tap target under 44 px${list(found.targets)}`)
  expect(found.home.length === 0, `${where}: nothing but the tab bar in the home area${list(found.home)}`)
  expect(found.cut.length === 0, `${where}: no text cut with an ellipsis${list(found.cut)}`)
  expect(found.sideways.length === 0, `${where}: no sideways scroll${list(found.sideways)}`)
  if (found.stripCut.length) console.log(`  ..  ${where}: the strip cuts its own line (${found.stripCut.length})`)
  if (found.allowedCut.length) console.log(`  ..  ${where}: cut where the SPEC asks for an ellipsis${list(found.allowedCut)}`)
}
