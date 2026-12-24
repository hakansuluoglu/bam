// Helpers for the behaviour gates (g01 to g10, run together by gates.mjs). They add to lib.mjs and
// tv-player-lib.mjs what more than one gate needs: the phone page as Chrome can play it, hiding the
// television page, the relay's upstream count, and the console-error check every gate ends with.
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
