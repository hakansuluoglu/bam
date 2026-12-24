// Gate "kanallar": Kanallar and its search (SPEC 5).
//   1. Kanallar: the search field on top, "Takım, kanal, film ya da dizi ara", staying put while the
//      page scrolls; Favoriler first, in the household's order, with the hint under it; then Gruplar:
//      "Son izlenenler" first and no "Favoriler" group row; group rows at least 58 high. A group
//      opens with its title and closes back onto the favourites and groups without a bare frame.
//   2. Focusing the field opens /ara and moves nothing on the screen; the Kanallar tab stays marked.
//   3. A team: the first letters of the home side of a live match (read from /api/today at run time)
//      find it under "Maçlar", first: "home – away", under it the competition, "canlı" and the
//      channel, then "Telefonda aç" and "TV'de aç". Kanallar, Filmler and Diziler follow in that
//      order where they have rows, the hint last. A text nothing matches says '"…" için sonuç yok'.
//   4. "Telefonda aç" plays the match's channel here. After "Küçült" the search is back with its
//      text, the field not focused, and the match reads lamp + "Telefonda açık"; back on Kanallar the channel's favourite row reads the same where its
//      "TV'de aç" stood, names the match under the channel, and the group holding it has the lamp.
//   5. Back from the search lands on Kanallar; an old /ara?q= link opens the search with its text.
//   6. 320 wide and a desktop window (the 480 column in the middle) hold the layout.
// On every page: no text under 15 px, no tap target under 44 px, nothing but the tab bar in the
// home area (an installed app's insets are emulated), no text cut with an ellipsis, no sideways scroll.
//
//   node scripts/e2e/g-kanallar.mjs --url http://localhost:8880
//
// The favourites it adds are taken off again. The team names come from the demo's made-up events.
import { api, expect, launch, openDesktop, openPhone, run, waitFor } from './lib.mjs'
import { idleRelay, noConsoleErrors, openPhonePlayer } from './gate-lib.mjs'

/** An installed iPhone app: the status bar and the home indicator take their room (DESIGN.md 8). */
const STANDALONE = ':root{--status:54px!important;--home:34px!important}'
const PLACEHOLDER = 'Takım, kanal, film ya da dizi ara'

/**
 * The phone audit (SPEC 12) on what is visible and not covered: text under 15 px, tap targets under
 * 44 px, text below the top of the home area outside the tab bar, ellipsis-cut text (the strip's
 * apart: its lines are the strip's own business), and a page wider than the window.
 */
function audit(page) {
  return page.evaluate(() => {
    const out = { small: [], targets: [], home: [], cut: [], stripCut: [], sideways: [] }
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
        if (s.textOverflow === 'ellipsis' && el.scrollWidth > el.clientWidth + 1) (el.closest('.strip') ? out.stripCut : out.cut).push(label)
      }
      if (el.tagName === 'BUTTON' || el.tagName === 'INPUT' || el.getAttribute('role') === 'button') {
        if (r.width < 44 || r.height < 44) out.targets.push(`${label} ${Math.round(r.width)}x${Math.round(r.height)}`)
      }
    }
    if (document.documentElement.scrollWidth > innerWidth + 1) out.sideways.push(`${document.documentElement.scrollWidth} > ${innerWidth}`)
    return out
  })
}

async function audited(page, where) {
  const found = await audit(page)
  const list = (xs) => (xs.length ? ` (${xs.slice(0, 4).join(', ')})` : '')
  expect(found.small.length === 0, `${where}: no text under 15 px${list(found.small)}`)
  expect(found.targets.length === 0, `${where}: no tap target under 44 px${list(found.targets)}`)
  expect(found.home.length === 0, `${where}: nothing but the tab bar in the home area${list(found.home)}`)
  expect(found.cut.length === 0, `${where}: no text cut with an ellipsis${list(found.cut)}`)
  expect(found.sideways.length === 0, `${where}: no sideways scroll${list(found.sideways)}`)
  if (found.stripCut.length) console.log(`  ..  ${where}: the strip cuts its own line (${found.stripCut.length})`)
}

async function standalone(page) {
  await page.addStyleTag({ content: STANDALONE })
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
}

/** Where things are on the screen, to see that focusing the field moves none of them. */
const boxes = (page) =>
  page.evaluate(() =>
    ['.ui-searchbar', '.ui-search', '.app-tabs', '#live-favorites', '[aria-labelledby="live-favorites"] .ui-row', '#live-groups', '.ui-group']
      .map((s) => {
        const e = document.querySelector(s)
        if (!e) return `${s} none`
        const b = e.getBoundingClientRect()
        return `${s} ${Math.round(b.left)},${Math.round(b.top)} ${Math.round(b.width)}x${Math.round(b.height)}`
      })
      .join(' | '),
  )

/** The results as drawn: section heads in order, the found matches, the hint and whether it comes last. */
const results = (page) =>
  page.evaluate(() => {
    const box = document.querySelector('.live-search')
    if (!box) return null
    const hint = box.querySelector('.live-hint')
    return {
      busy: box.getAttribute('aria-busy'),
      heads: [...box.querySelectorAll('.ui-head')].map((h) => h.textContent.trim()),
      found: [...box.querySelectorAll('.ui-found')].map((f) => ({
        id: f.getAttribute('data-event'),
        name: (f.querySelector('.ui-found-name') || {}).textContent || '',
        sub: (f.querySelector('.ui-found-sub') || {}).textContent || '',
        acts: [...f.querySelectorAll('.ui-found-acts button')].map((b) => b.textContent.trim()),
        here: (f.querySelector('.ui-found-acts .ui-onhere') || {}).textContent || null,
      })),
      foundBeforeRows: (() => {
        const f = box.querySelector('.ui-found')
        const r = box.querySelector('.ui-row')
        return !f || !r || !!(f.compareDocumentPosition(r) & Node.DOCUMENT_POSITION_FOLLOWING)
      })(),
      hint: hint ? hint.textContent : null,
      hintLast: !!hint && box.lastElementChild === hint,
      note: (box.querySelector('.ui-note') || {}).textContent || null,
    }
  })

const field = (page) =>
  page.evaluate(() => {
    const input = document.querySelector('.ui-searchbar .ui-search-input')
    const tab = document.querySelector('.app-tab[aria-current="page"]')
    return { value: input ? input.value : null, focused: document.activeElement === input, tab: tab ? tab.textContent.trim() : null, path: location.pathname, q: new URLSearchParams(location.search).get('q') }
  })

async function typeIn(page, text) {
  await page.fill('.ui-searchbar .ui-search-input', '')
  await page.keyboard.type(text, { delay: 40 })
  await page.waitForFunction((q) => new URLSearchParams(location.search).get('q') === q, text, { timeout: 5000 })
}

const settled = (page) => waitFor(() => results(page), (r) => !!r && r.busy !== 'true' && (r.found.length || r.heads.length || r.note), { timeout: 15000, what: 'the search results' })

run('kanallar: the search field on top, favourites and groups; search finds teams, channels, films', async ({ base }) => {
  await idleRelay(base)
  // The match: live, two sides, on a channel the guide is sure of. Picked at run time.
  const today = (await api(base, '/api/today')).body
  const match = (today.events || []).find((e) => e.state === 'live' && e.sides && (e.chosen || e.channels.some((c) => c.certainty === 'guide')))
  expect(!!match, `/api/today has a live match on a sure channel (${today.events ? today.events.length : 0} events)`)
  const sure = match.chosen || match.channels.find((c) => c.certainty === 'guide')
  const prefix = match.sides.home.slice(0, 4).toLocaleLowerCase('tr')
  const detail = (await api(base, `/api/channels/${encodeURIComponent(sure.channelId)}`)).body
  const groups = (await api(base, '/api/groups?kind=live')).body.groups

  // Favourites: four channels of a home group and the match's channel, so Kanallar has them to show.
  const before = (await api(base, '/api/channels?favorites=1&limit=500')).body.items.map((c) => c.id)
  const pool = (await api(base, `/api/channels?group=${encodeURIComponent(groups.filter((g) => !g.hidden && !g.abroad)[0].id)}&limit=8`)).body.items
  const seed = pool.slice(0, 4).map((c) => c.id).concat([sure.channelId]).filter((id, i, all) => all.indexOf(id) === i)
  const added = seed.filter((id) => before.indexOf(id) < 0)
  for (const id of added) await api(base, '/api/favorites', { method: 'POST', body: { kind: 'live', id, on: true } })

  const browser = await launch()
  try {
    const favorites = (await api(base, '/api/channels?favorites=1&limit=500')).body.items.map((c) => `live:${c.id}`)
    const phone = await openPhonePlayer(browser, base, '/kanallar')
    const page = phone.page
    await page.waitForSelector('[aria-labelledby="live-favorites"] .ui-row', { timeout: 20000 })
    await page.waitForSelector('.ui-group', { timeout: 20000 })
    await standalone(page)

    // --- 1. Kanallar ---
    const home = await page.evaluate(() => {
      const main = document.querySelector('.app-main')
      const input = document.querySelector('.ui-searchbar .ui-search-input')
      const favRows = [...document.querySelectorAll('[aria-labelledby="live-favorites"] .ui-row')]
      const hint = document.querySelector('[aria-labelledby="live-favorites"] .live-hint')
      const lastRow = favRows[favRows.length - 1]
      return {
        placeholder: input ? input.placeholder : null,
        heads: [...main.querySelectorAll('.ui-head')].map((h) => h.textContent.trim()),
        favorites: favRows.map((r) => r.getAttribute('data-key')),
        hint: hint ? hint.textContent : null,
        hintAfterRows: !!hint && !!lastRow && hint.getBoundingClientRect().top >= lastRow.getBoundingClientRect().bottom - 1,
        groups: [...document.querySelectorAll('.ui-group .ui-group-name')].map((g) => g.textContent.trim()),
        groupHeights: [...document.querySelectorAll('.ui-group')].map((g) => Math.round(g.getBoundingClientRect().height)),
        barTop: Math.round(document.querySelector('.ui-searchbar').getBoundingClientRect().top),
        mainTop: Math.round(main.getBoundingClientRect().top),
        fieldBottom: Math.round(document.querySelector('.ui-searchbar').getBoundingClientRect().bottom),
        firstHeadTop: Math.round(main.querySelector('.ui-head').getBoundingClientRect().top),
      }
    })
    expect(home.placeholder === PLACEHOLDER, `the field on top of Kanallar says "${home.placeholder}"`)
    expect(home.fieldBottom <= home.firstHeadTop, `the field sits above the list (field ends ${home.fieldBottom}, first head ${home.firstHeadTop})`)
    expect(home.heads.join(',') === 'Favoriler,Gruplar', `Favoriler first, then Gruplar (${home.heads.join(', ')})`)
    expect(home.favorites.join(',') === favorites.join(','), `the favourites in the household's order (${home.favorites.length} of ${favorites.length})`)
    expect(home.hint === 'Ada dokunursan bu telefonda açılır.' && home.hintAfterRows, `under them the hint: "${home.hint}"`)
    expect(home.groups[0] === 'Son izlenenler' && home.groups.indexOf('Favoriler') < 0, `the groups start with "Son izlenenler", no "Favoriler" group row (${home.groups.slice(0, 3).join(', ')}, …)`)
    expect(home.groupHeights.every((h) => h >= 58), `every group row is at least 58 high (lowest ${Math.min(...home.groupHeights)})`)
    await audited(page, 'Kanallar')

    // The field stays on top while the list scrolls under it.
    const scrolled = await page.evaluate(async () => {
      scrollTo(0, 400)
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      const bar = document.querySelector('.ui-searchbar').getBoundingClientRect()
      const status = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--status')) || 0
      const out = { y: Math.round(scrollY), top: Math.round(bar.top), status, covered: document.elementFromPoint(innerWidth / 2, bar.top + bar.height / 2).closest('.ui-searchbar') !== null }
      scrollTo(0, 0)
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      return out
    })
    expect(scrolled.y >= 100 && scrolled.top === scrolled.status && scrolled.covered, `scrolled ${scrolled.y} px, the field stays on top under the status bar (top ${scrolled.top}, status ${scrolled.status})`)

    // A group opens and closes over what Kanallar has loaded: its title from the first frame, the
    // favourites and the groups from the first frame back.
    await page.evaluate(() => {
      const frames = []
      window.__groupFrames = frames
      const look = () => {
        frames.push({
          group: location.search.indexOf('group=') >= 0,
          title: (document.querySelector('.live-title') || {}).textContent || '',
          favorites: document.querySelectorAll('[aria-labelledby="live-favorites"] .ui-row').length,
          groups: document.querySelectorAll('.ui-group').length,
        })
        if (frames.length < 600) requestAnimationFrame(look)
      }
      requestAnimationFrame(look)
    })
    await page.locator('.ui-group').nth(1).click()
    await page.waitForSelector('.live-title', { timeout: 8000 })
    await page.waitForTimeout(300)
    await page.goBack()
    await page.waitForFunction(() => location.pathname === '/kanallar' && !location.search.includes('group='), null, { timeout: 8000 })
    await page.waitForTimeout(300)
    const walk = await page.evaluate(() => {
      const frames = window.__groupFrames.splice(0)
      const opened = frames.findIndex((f) => f.group)
      const inside = frames.filter((f) => f.group)
      const back = frames.slice(opened).filter((f) => !f.group)
      return { inside: inside.length, untitled: inside.filter((f) => !f.title).length, back: back.length, bare: back.filter((f) => !f.favorites || !f.groups).length }
    })
    expect(walk.inside > 0 && walk.untitled === 0, `a group opens with its title from the first frame (${walk.untitled} of ${walk.inside} frames without)`)
    expect(walk.back > 0 && walk.bare === 0, `back on Kanallar the favourites and groups are there from the first frame (${walk.bare} of ${walk.back} frames without)`)

    // --- 2. focusing the field ---
    const still = await boxes(page)
    await page.tap('.ui-searchbar .ui-search-input')
    await page.waitForFunction(() => location.pathname === '/ara', null, { timeout: 5000 })
    await page.waitForTimeout(300)
    const moved = await boxes(page)
    expect(moved === still, `focusing the field opens /ara and moves nothing${moved === still ? '' : `:\n      before ${still}\n      after  ${moved}`}`)
    let f = await field(page)
    expect(f.focused && f.tab === 'Kanallar', `the field keeps the focus and the Kanallar tab stays marked (${f.tab})`)
    await audited(page, 'Kanallar, the field focused')

    // --- 3. a team ---
    await typeIn(page, prefix)
    let r = await settled(page)
    const name = `${match.sides.home} – ${match.sides.away}`
    const sub = `${match.competition ? `${match.competition.name}, ` : ''}canlı, ${sure.name}`
    const first = r.found[0]
    expect(r.heads[0] === 'Maçlar' && !!first && first.id === match.id && r.foundBeforeRows, `"${prefix}" finds the match under "Maçlar", first (${r.heads.join(', ')})`)
    expect(first.name === name, `its name line is "home – away" (${first.name === name ? 'yes' : first.name.length + ' letters, not the sides'})`)
    expect(first.sub === sub, `its sub-line names the competition, "canlı" and the channel (${first.sub === sub ? 'yes' : 'got another line'})`)
    expect(first.acts.join(',') === "Telefonda aç,TV'de aç", `its actions: ${first.acts.join(', ')}`)
    const order = r.heads.slice(1)
    const kinds = ['Kanallar', 'Filmler', 'Diziler']
    expect(order.every((h, i) => kinds.indexOf(h) >= 0 && (i === 0 || kinds.indexOf(h) > kinds.indexOf(order[i - 1]))), `then ${order.join(', ') || 'nothing else'}, in that order`)
    expect(r.hint === 'Ada dokunursan bu telefonda açılır. "TV\'de aç" televizyona yollar.' && r.hintLast, `the hint comes last: "${r.hint}"`)
    await audited(page, 'search for a team')

    // A text nothing matches.
    await typeIn(page, 'qxzvw')
    r = await settled(page)
    expect(r.note === '"qxzvw" için sonuç yok' && !r.heads.length, `a text nothing matches says "${r.note}"`)
    await audited(page, 'search with no result')

    // --- 4. "Telefonda aç" ---
    await typeIn(page, prefix)
    r = await settled(page)
    await page.locator(`.ui-found[data-event="${match.id}"] .ui-found-acts button`, { hasText: 'Telefonda aç' }).click()
    const playerState = () => page.evaluate(() => {
      const e = document.querySelector('[data-player]')
      return e ? e.getAttribute('data-player') : null
    })
    const opened = await waitFor(playerState, (s) => !!s && s !== 'empty' && s !== 'idle', { timeout: 10000, what: 'the player' })
    if (opened === 'hold') await page.getByRole('button', { name: 'Telefonda aç' }).click()
    await page.waitForFunction(() => document.getElementById('video').currentTime > 1.5, null, { timeout: 30000 })
    const versions = detail.variants.map((v) => `live:${v.id}`)
    const holding = (await api(base, '/api/relay/status')).body.holding || []
    expect(holding.length === 1 && versions.indexOf(holding[0]) >= 0, `the phone plays the match's channel (the server holds ${holding.length} stream, one of the channel's ${versions.length} versions: ${versions.indexOf(holding[0]) >= 0})`)
    await page.locator('.ui-min').click()
    await page.waitForSelector('.strip.strip--here', { timeout: 8000 })
    await page.waitForFunction(() => location.pathname === '/ara', null, { timeout: 5000 })
    r = await waitFor(() => results(page), (x) => !!x && x.found.length > 0 && x.found[0].here === 'Telefonda açık', { timeout: 8000, what: 'the match reading "Telefonda açık"' })
    expect(r.found[0].acts.length === 0, `after "Küçült" the match reads "Telefonda açık", no buttons (${r.found[0].acts.join(', ') || 'none'})`)
    f = await field(page)
    expect(f.value === prefix && !f.focused, `the search is back with its text, the field waiting for a tap, not focused (${f.focused ? 'focused' : 'not focused'})`)
    await audited(page, 'search, the match on air here')

    // --- 5. back to Kanallar ---
    await page.goBack()
    await page.waitForFunction(() => location.pathname === '/kanallar' && !!document.querySelector('[aria-labelledby="live-favorites"] .ui-row'), null, { timeout: 8000 })
    f = await field(page)
    expect(f.value === '' && f.tab === 'Kanallar', `back from the search lands on Kanallar with an empty field (${f.path})`)
    const row = `[aria-labelledby="live-favorites"] .ui-row[data-key="live:${sure.channelId}"]`
    await page.waitForSelector(`${row} .ui-onhere`, { timeout: 8000 })
    const fav = await page.$eval(row, (el) => ({
      here: (el.querySelector('.ui-onhere') || {}).textContent || null,
      buttons: el.querySelectorAll('.ui-tvbtn').length,
      sub: (el.querySelector('.ui-row-sub') || {}).textContent || null,
    }))
    expect(fav.here === 'Telefonda açık' && fav.buttons === 0, `the channel's favourite row reads "Telefonda açık" where "TV'de aç" stood (${fav.here}, ${fav.buttons} TV buttons)`)
    expect(fav.sub === name, `and names the match under the channel (${fav.sub === name ? 'yes' : 'another line'})`)
    const homeGroups = groups.filter((g) => !g.hidden && !g.abroad)
    const expected = homeGroups.filter((g) => detail.groups.indexOf(g.id) >= 0).map((g) => g.name)
    if (groups.some((g) => g.abroad && detail.groups.indexOf(g.id) >= 0)) expected.push('Yurt dışı')
    const lit = await page.evaluate(() => [...document.querySelectorAll('.ui-group')].filter((g) => g.querySelector('.ui-group-lamp')).map((g) => g.querySelector('.ui-group-name').textContent.trim()))
    expect(expected.length > 0 && lit.join(',') === expected.join(','), `the lamp marks the group that holds it, and only that (${lit.length} lit of ${expected.length})`)
    await audited(page, 'Kanallar, the channel on air here')
    await page.locator('.strip-key[aria-label="Durdur"]').click()
    await page.waitForFunction(() => !document.querySelector('.strip'), null, { timeout: 8000 })

    // An old link to the search.
    await page.goto(`${base}/ara?q=${encodeURIComponent(prefix)}&engine=hlsjs`, { waitUntil: 'load' })
    await page.waitForSelector('.ui-searchbar .ui-search-input', { timeout: 20000 })
    await standalone(page)
    r = await settled(page)
    f = await field(page)
    expect(f.value === prefix && f.tab === 'Kanallar' && r.found.length > 0 && r.found[0].id === match.id, `an old /ara?q= link opens Kanallar searching, the text in the field (${f.path}, tab ${f.tab})`)
    await phone.context.close()

    // --- 6. 320 wide, and a desktop window ---
    const narrow = await openPhone(browser, base, { path: '/kanallar', size: { width: 320, height: 640 }, name: 'phone 320 wide' })
    await narrow.page.waitForSelector('[aria-labelledby="live-favorites"] .ui-row', { timeout: 20000 })
    await standalone(narrow.page)
    await audited(narrow.page, 'Kanallar at 320')
    await narrow.page.goto(`${base}/ara?q=${encodeURIComponent(prefix)}`, { waitUntil: 'load' })
    await narrow.page.waitForSelector('.ui-searchbar .ui-search-input', { timeout: 20000 })
    await standalone(narrow.page)
    await settled(narrow.page)
    const tight = await narrow.page.evaluate(() => {
      const acts = [...document.querySelectorAll('.ui-found-acts button')].map((b) => b.getBoundingClientRect())
      return { right: Math.round(Math.max(...acts.map((a) => a.right))), rows: new Set(acts.map((a) => Math.round(a.top))).size }
    })
    expect(tight.right <= 320 && tight.rows === 1, `at 320 the match's two buttons fit on one line (right edge ${tight.right})`)
    await audited(narrow.page, 'search at 320')
    await narrow.context.close()

    const desk = await openDesktop(browser, base, { path: '/kanallar', size: { width: 1000, height: 800 }, name: 'desktop 1000 wide' })
    await desk.page.waitForSelector('[aria-labelledby="live-favorites"] .ui-row', { timeout: 20000 })
    const column = await desk.page.evaluate(() => {
      const tabs = document.querySelector('.app-tabs').getBoundingClientRect()
      const bar = document.querySelector('.ui-searchbar').getBoundingClientRect()
      return { width: Math.round(tabs.width), left: Math.round(tabs.left), barLeft: Math.round(bar.left), barWidth: Math.round(bar.width), inner: innerWidth }
    })
    expect(column.width === 480 && column.left === (column.inner - 480) / 2 && column.barLeft === column.left && column.barWidth === 480, `at ${column.inner} wide the column is 480 and centred, the field in it (left ${column.left}, field ${column.barLeft} + ${column.barWidth})`)
    await audited(desk.page, 'Kanallar on a desktop')
    await desk.page.goto(`${base}/ara?q=${encodeURIComponent(prefix)}`, { waitUntil: 'load' })
    await desk.page.waitForSelector('.ui-searchbar .ui-search-input', { timeout: 20000 })
    r = await settled(desk.page)
    expect(r.found.length > 0 && r.found[0].id === match.id, 'on a desktop the search finds the match too')
    await audited(desk.page, 'search on a desktop')
    await desk.context.close()
  } finally {
    for (const id of added) await api(base, '/api/favorites', { method: 'POST', body: { kind: 'live', id, on: false } }).catch(() => {})
    await browser.close()
  }
  const after = (await api(base, '/api/channels?favorites=1&limit=500')).body.items.map((c) => c.id)
  expect(after.join(',') === before.join(','), `the favourites are as they were (${after.length})`)
  noConsoleErrors()
})
