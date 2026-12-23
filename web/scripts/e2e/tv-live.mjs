// Live screen: group -> channel -> version -> Tamam, the plate checked against the API at each
// step; then the Back ladder, the country list, and a held Aşağı through 300 rows.
//
//   node scripts/e2e/tv-live.mjs --url http://localhost:8810
//
// Everything it expects is read from the server at run time, so it works on any demo catalogue
// that has a group with a channel of three or more versions and at least 320 channels in all.
// Tamam on a version remembers it, so the run changes that channel's household version on the demo.
// Exit code 0 when it passes, 1 when it fails.
import { api, deviceId, expect, keyDown, keyUp, launch, openTv, press, run, waitFor } from './lib.mjs'

const PINNED = ['Favoriler', 'Son izlenenler']
const ABROAD = 'Yurt dışı'
const NOT_MEASURED = 'Henüz ölçülmedi'

const squash = (text) => (text || '').replace(/\s+/g, ' ').trim()

/** The plate the screen shows (never a pointer row plate), read from its current body. */
function plate(page) {
  return page.evaluate(() => {
    const p = document.querySelector('[data-plate][data-shown="1"]:not([data-plate="row"])')
    if (!p) return null
    const bodies = p.querySelectorAll('.plate-body:not(.plate-body--out)')
    const body = bodies[bodies.length - 1]
    const text = (selector) => {
      const e = body ? body.querySelector(selector) : null
      return e ? e.textContent.replace(/\s+/g, ' ').trim() : null
    }
    return {
      kind: p.getAttribute('data-plate'),
      name: text('.plate-name') || text('.plate-label') || text('.plate-title') || text('.plate-action'),
      sub: text('.plate-sub'),
      counter: text('.plate-counter'),
      figures: body ? Array.prototype.map.call(body.querySelectorAll('.plate-fig'), (e) => e.textContent.trim()) : [],
    }
  })
}

/** A drum's index and count, and the rows it draws (index, label). */
function drum(page, kind) {
  return page.evaluate((k) => {
    const d = document.querySelector(`[data-drum="${k}"]`)
    if (!d) return null
    const rows = Array.prototype.map.call(d.querySelectorAll('.drum-row[data-i]'), (r) => ({
      i: Number(r.getAttribute('data-i')),
      label: (r.querySelector('.drum-label') || r).textContent.trim(),
    }))
    return { index: Number(d.getAttribute('data-index')), count: Number(d.getAttribute('data-count')), rows }
  }, kind)
}

const navFocus = (page) =>
  page.evaluate(() => {
    const e = document.querySelector('.hdr-item--focus')
    return e ? e.getAttribute('data-nav') : null
  })

const plateIs = (page, kind, name, what) =>
  waitFor(() => plate(page), (p) => !!p && p.kind === kind && (name === undefined || p.name === name), { what, timeout: 8000, every: 60 })

async function channelsOf(base, query, upTo) {
  const out = []
  let total = Infinity
  while (out.length < Math.min(total, upTo)) {
    const page = (await api(base, `/api/channels?${query}${query ? '&' : ''}offset=${out.length}&limit=100`)).body
    total = page.total
    if (!page.items.length) break
    out.push(...page.items)
  }
  return { total, items: out }
}

/**
 * What the plate must say for a version: three figures when measured, the note when not. A
 * measurement that saw no data rate (mbps 0) leaves the third column empty rather than say 0,0.
 */
function figuresMatch(variant, p) {
  if (variant.resting) return p.figures.length === 1 && p.figures[0] === 'Şu an açılmıyor'
  if (!variant.measured) return p.figures.length === 1 && p.figures[0] === NOT_MEASURED
  const rate = variant.measured.mbps > 0 ? /Mbit\/sn$/.test(p.figures[2]) : p.figures[2] === ''
  return p.figures.length === 3 && rate && p.figures[0].indexOf(String(variant.measured.height || '')) === 0
}

run('live screen: group -> channel -> version -> Tamam, Back, countries, a held key', async ({ base }) => {
  const groups = (await api(base, '/api/groups')).body.groups
  const home = groups.filter((g) => !g.abroad && !g.hidden)
  const countries = groups.filter((g) => g.abroad)
  const entries = PINNED.concat(home.map((g) => g.name), countries.length ? [ABROAD] : [])

  // A channel with three or more versions; one with measured versions is preferred, so the plate's
  // figures and the bitrate order are checked too.
  let target = null
  const measuredOf = (c) => c.variants.filter((v) => v.measured).length
  for (const g of home) {
    const list = await channelsOf(base, `group=${encodeURIComponent(g.id)}`, 100)
    list.items.forEach((c, at) => {
      if (c.variants.length < 3) return
      if (!target || measuredOf(c) > measuredOf(target.channel)) target = { group: g, list, at, channel: c }
    })
  }
  expect(!!target, 'the catalogue has a group with a channel of three or more versions')

  const browser = await launch()
  const tv = await openTv(browser, base)
  const { page } = tv
  await waitFor(() => drum(page, 'group'), (d) => !!d && d.count === entries.length, { what: 'the group drum to fill', timeout: 15000 })

  // Groups: the drum opens on Favoriler, or while Favoriler is empty on the first group with channels
  // (Son izlenenler, then the provider groups); from the top each step down shows the next group.
  const favorites = (await api(base, '/api/channels?favorites=true')).body.total
  const recent = (await api(base, '/api/home')).body.recentChannels.length
  const opens = favorites ? entries[0] : recent ? entries[1] : home.filter((g) => g.count > 0)[0].name
  await waitFor(() => plate(page), (x) => !!x && (favorites ? x.kind === 'channel' : x.kind === 'group' && x.name === opens), { what: `the screen to open on "${opens}"`, timeout: 10000 })
  await press(page, 'ArrowLeft')
  let p = await plateIs(page, 'group', undefined, 'a group plate')
  expect(p.name === opens, `the group plate starts on "${opens}" (got "${p.name}")`)
  for (let i = entries.indexOf(opens); i > 0; i--) await press(page, 'ArrowUp', { delay: 60 })
  p = await plateIs(page, 'group', entries[0], `group plate "${entries[0]}"`)
  const groupAt = entries.indexOf(target.group.name)
  for (let i = 1; i <= groupAt; i++) {
    await press(page, 'ArrowDown', { delay: 60 })
    p = await plateIs(page, 'group', entries[i], `group plate "${entries[i]}"`)
  }
  expect(p.name === target.group.name, `the group plate reached "${target.group.name}" after ${groupAt} steps, naming every group on the way`)

  // Channels: Sağ moves onto the first channel of that group; the counter counts the group.
  await press(page, 'ArrowRight')
  p = await plateIs(page, 'channel', target.list.items[0].name, 'the first channel on the plate')
  expect(squash(p.counter) === `1 / ${target.list.total}`, `the channel plate counts "1 / ${target.list.total}" (got "${p.counter}")`)
  for (let i = 1; i <= target.at; i++) {
    await press(page, 'ArrowDown', { delay: 60 })
    p = await plateIs(page, 'channel', target.list.items[i].name, `channel plate "${target.list.items[i].name}"`)
    expect(squash(p.counter) === `${i + 1} / ${target.list.total}`, `"${p.name}" is ${i + 1} / ${target.list.total}`)
  }

  // Versions: Sağ opens the household's version on the plate; stepping visits every version once,
  // measured ones first by bitrate (DESIGN.md 6.4).
  const channel = (await api(base, `/api/channels/${encodeURIComponent(target.channel.id)}`)).body
  const full = channel.channel || channel
  const byLabel = {}
  for (const v of full.variants) byLabel[v.label] = v
  const preferred = full.variants.find((v) => v.id === full.preferred) || full.variants[0]
  await press(page, 'ArrowRight')
  p = await plateIs(page, 'version', preferred.label, `the version plate on "${preferred.label}"`)
  expect(figuresMatch(preferred, p), `"${preferred.label}" shows ${preferred.measured ? 'its measured figures' : `"${NOT_MEASURED}"`} (${p.figures.join(' | ')})`)
  for (let i = 0; i < full.variants.length; i++) await press(page, 'ArrowUp', { delay: 40 })
  const seen = []
  for (let i = 0; i < full.variants.length; i++) {
    if (i) await press(page, 'ArrowDown', { delay: 60 })
    p = await waitFor(() => plate(page), (x) => !!x && x.kind === 'version' && x.name !== seen[seen.length - 1], { what: 'the next version', every: 60 })
    const v = byLabel[p.name]
    expect(!!v && figuresMatch(v, p), `version ${i + 1}: "${p.name}" with ${v && v.measured ? p.figures.join(' ') : p.figures[0]}`)
    seen.push(p.name)
  }
  expect(new Set(seen).size === full.variants.length, `all ${full.variants.length} versions appear once`)
  const rates = seen.map((label) => byLabel[label]).filter((v) => v.measured).map((v) => v.measured.mbps)
  expect(rates.every((r, i) => i === 0 || rates[i - 1] >= r), `measured versions come by bitrate, highest first (${rates.join(', ') || 'none measured'})`)

  // Each list keeps its own position: another group and back lands on the same channel.
  await press(page, 'ArrowLeft')
  p = await plateIs(page, 'channel', full.name, 'the channel plate again')
  await press(page, 'ArrowLeft')
  await plateIs(page, 'group', target.group.name, 'the group plate')
  await press(page, 'ArrowDown', { delay: 300 })
  await press(page, 'ArrowRight')
  await plateIs(page, 'channel', undefined, 'a channel of the next group')
  await press(page, 'ArrowLeft,ArrowUp', { delay: 200 })
  await plateIs(page, 'group', target.group.name, 'the group plate again')
  await press(page, 'ArrowRight')
  p = await plateIs(page, 'channel', full.name, `"${full.name}" again`)
  expect(squash(p.counter) === `${target.at + 1} / ${target.list.total}`, `back in "${target.group.name}" the plate is on "${full.name}" again (${p.counter})`)
  await press(page, 'ArrowRight')
  await plateIs(page, 'version', preferred.label, 'the version plate again')
  for (let i = 0; i < full.variants.length; i++) await press(page, 'ArrowDown', { delay: 40 })

  // Tamam on a version plays exactly that version on this screen.
  await press(page, 'ArrowUp')
  p = await plateIs(page, 'version', seen[seen.length - 2], 'the second-to-last version')
  const chosen = byLabel[p.name]
  const self = await waitFor(() => deviceId(page, 'tv'), (id) => !!id, { what: 'the page to save its device id' })
  await press(page, 'Enter')
  const state = await waitFor(
    async () => ((await api(base, '/api/devices')).body.devices.find((d) => d.id === self) || {}).state,
    (s) => !!s && !!s.item && s.item.id === full.id && s.item.variantId === chosen.id,
    { what: `this screen to report ${full.name} ${chosen.label}`, timeout: 15000 },
  )
  expect(state.item.variantId === chosen.id, `Tamam plays ${full.name} ${chosen.label} on this screen (state ${state.status})`)
  await waitFor(() => drum(page, 'channel'), (d) => !d, { what: 'the live screen to make way for the player' })
  expect(true, 'the live screen made way for the player')

  // Back from the player lands on the channel that was opened.
  await press(page, 'Back')
  p = await plateIs(page, 'channel', full.name, `the plate back on "${full.name}"`)
  expect(p.name === full.name, `Geri from the player comes back to "${full.name}"`)

  // The Back ladder: versions -> channel -> nav row -> (root: the platform; on a desktop, nothing).
  await press(page, 'ArrowRight')
  await plateIs(page, 'version', undefined, 'the version plate')
  await press(page, 'Back')
  p = await plateIs(page, 'channel', full.name, 'the channel plate after Geri')
  expect(p.name === full.name, 'Geri from the versions returns to the channel')
  await press(page, 'Back')
  const nav = await waitFor(() => navFocus(page), (n) => n === 'live', { what: 'the nav row to take focus' })
  expect(nav === 'live' && (await plate(page)) === null, 'Geri from the channel puts focus on "Canlı" in the nav row; no plate on the screen')
  await press(page, 'Back')
  expect((await navFocus(page)) === 'live' && tv.exceptions.length === 0, 'Geri at the root leaves the page standing (desktop: nothing to close)')
  await press(page, 'ArrowDown')
  p = await plateIs(page, 'channel', full.name, 'focus back on the screen')
  expect(true, 'Aşağı from the nav row returns to the same channel')

  // The country list: Yurt dışı -> Tamam -> countries -> Geri -> Yurt dışı.
  if (countries.length) {
    await press(page, 'ArrowLeft')
    for (let i = 0; i < entries.length; i++) await press(page, 'ArrowDown', { delay: 30 })
    p = await plateIs(page, 'group', ABROAD, 'Yurt dışı on the group plate')
    const sentence = await page.evaluate(() => (document.querySelector('[data-empty]') || {}).textContent || '')
    expect(sentence === `${countries.length} ülke`, `Yurt dışı says "${sentence}" in the channel column`)
    await press(page, 'Enter')
    p = await plateIs(page, 'group', countries[0].name, 'the first country')
    const c = await drum(page, 'group')
    expect(c.count === countries.length, `Tamam opens ${countries.length} countries, starting with "${p.name}"`)
    await press(page, 'Back')
    p = await plateIs(page, 'group', ABROAD, 'Yurt dışı again')
    expect(true, 'Geri from the countries returns to Yurt dışı')
  }
  expect(tv.exceptions.length === 0, `no page exceptions so far (${tv.exceptions.join(' | ') || 'none'})`)
  await tv.context.close()

  // A held Aşağı through 300 rows of the whole list: the plate always names the channel the drum is
  // on, no step is skipped, and the rows the drum draws are contiguous and never blank.
  const all = await channelsOf(base, '', 340)
  expect(all.total >= 320, `the whole list has ${all.total} channels`)
  const long = await openTv(browser, base, { query: 'group=all' })
  const lp = long.page
  await waitFor(() => drum(lp, 'group'), (d) => !!d && d.count > 0, { what: 'the group drum', timeout: 15000 })
  await press(lp, 'ArrowLeft')
  await plateIs(lp, 'group', 'Tüm kanallar', '"Tüm kanallar" chosen by ?group=all')
  await press(lp, 'ArrowRight')
  await plateIs(lp, 'channel', all.items[0].name, 'the first channel of the whole list')
  await press(lp, 'ArrowUp')
  expect((await drum(lp, 'channel')).index === 0, 'Yukarı on the first channel stays there (no wrap)')

  let last = 0
  let samples = 0
  let worst = ''
  const until = Date.now() + 90000
  while (last < 300 && Date.now() < until) {
    // The first press, then the remote's repeats (keydown again without a keyup): one sample after each.
    await keyDown(lp, 'ArrowDown')
    const [d, q] = await Promise.all([drum(lp, 'channel'), plate(lp)])
    if (d.index - last > 1) worst = worst || `jumped from ${last} to ${d.index}`
    last = d.index
    samples++
    const want = all.items[d.index]
    if (!q || q.name !== want.name) worst = worst || `at ${d.index} the plate said "${q ? q.name : 'nothing'}", the list "${want.name}"`
    // The band item sits in both strips (it is each strip's overscan row on the band side).
    const rows = d.rows.slice().sort((a, b) => a.i - b.i).filter((r, k, list) => k === 0 || r.i !== list[k - 1].i)
    if (!rows.some((r) => r.i === d.index)) worst = worst || `the band row ${d.index} is not drawn`
    for (let k = 0; k < rows.length; k++) {
      if (!rows[k].label) worst = worst || `blank row ${rows[k].i} while on ${d.index}`
      if (k && rows[k].i !== rows[k - 1].i + 1) worst = worst || `gap before row ${rows[k].i} while on ${d.index}`
    }
    await lp.waitForTimeout(25)
  }
  await keyUp(lp, 'ArrowDown')
  expect(last >= 300, `holding Aşağı reached row ${last + 1} (${samples} samples)`)
  expect(!worst, `every sample was right: one row per step, the plate named the band's channel, no gaps or blank rows${worst ? ` (${worst})` : ''}`)
  await lp.waitForTimeout(400)
  const rest = await plate(lp)
  const at = (await drum(lp, 'channel')).index
  expect(rest && rest.name === all.items[at].name && squash(rest.counter) === `${at + 1} / ${all.total}`, `at rest the plate says "${rest && rest.name}", ${rest && rest.counter}`)
  expect(long.exceptions.length === 0, `no page exceptions (${long.exceptions.join(' | ') || 'none'})`)
  await browser.close()
})
