// Gate phone-shell: the phone's frame (DESIGN.md 6.14, 8, 10.4). The app opens on Bugün; four tabs,
// Bugün, Kanallar, Filmler, Diziler, sit at the bottom and the open one is marked; the header's
// Ayarlar button opens Ayarlar, whose buffer block changes the buffer and says so in a toast 10 above
// the tab bar; Geri comes back; Bugün shows at most four favourites and no remote row (the remote is
// the strip and its Kumanda layer: with nothing on air there is no strip, and the layer at /kumanda
// rests with every key inert); an old address lands on Bugün. No text under 15 px and no tap target under 44 px on these pages, and
// in a window wider than the phone the column is centred.
//
//   node scripts/e2e/g-phone-shell.mjs --url http://localhost:8880
//
// The favourites it adds and the buffer it changes are put back as they were.
import { api, expect, launch, openPhone, run, waitFor } from './lib.mjs'
import { noConsoleErrors, standalone } from './gate-lib.mjs'

const TABS = ['Bugün', 'Kanallar', 'Filmler', 'Diziler']

/** Visible interface text under 15 px and buttons under 44 px, as "text size" lines. A poster's stand-in letters are artwork. */
function audit(page) {
  return page.evaluate(() => {
    const small = []
    const targets = []
    const visible = (el) => {
      const r = el.getBoundingClientRect()
      const s = getComputedStyle(el)
      return r.width > 1 && r.height > 1 && s.visibility !== 'hidden' && r.bottom > 0 && r.top < innerHeight
    }
    for (const el of document.querySelectorAll('#app *, .ui-toast-wrap *')) {
      if (el.closest('.lib-poster') || !visible(el)) continue
      if ([...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) {
        const size = parseFloat(getComputedStyle(el).fontSize)
        if (size < 15) small.push(`${el.textContent.trim().slice(0, 24)} ${size}`)
      }
      if (el.tagName === 'BUTTON') {
        const r = el.getBoundingClientRect()
        if (r.width < 44 || r.height < 44) targets.push(`${(el.getAttribute('aria-label') || el.textContent.trim()).slice(0, 24)} ${Math.round(r.width)}x${Math.round(r.height)}`)
      }
    }
    return { small, targets }
  })
}

async function noSmallParts(page, where) {
  const found = await audit(page)
  expect(found.small.length === 0, `${where}: no text under 15 px${found.small.length ? ` (${found.small.slice(0, 4).join(', ')})` : ''}`)
  expect(found.targets.length === 0, `${where}: no button under 44 px${found.targets.length ? ` (${found.targets.slice(0, 4).join(', ')})` : ''}`)
}

/** The tab bar as drawn: labels in order, which one is open, its box and fill. */
function tabBar(page) {
  return page.evaluate(() => {
    const bar = document.querySelector('.app-tabs')
    if (!bar) return null
    const box = bar.getBoundingClientRect()
    const tabs = [...bar.querySelectorAll('.app-tab')].map((t) => ({
      label: t.textContent.trim(),
      here: t.getAttribute('aria-current') === 'page',
      weight: getComputedStyle(t.querySelector('.app-tab-label')).fontWeight,
      height: Math.round(t.getBoundingClientRect().height),
    }))
    const home = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--home')) || 0
    return {
      tabs,
      top: box.top,
      left: box.left,
      width: box.width,
      bottomGap: Math.round(innerHeight - box.bottom),
      height: Math.round(box.height),
      home,
      fill: getComputedStyle(bar).backgroundColor.replace(/\s/g, ''),
      innerWidth,
    }
  })
}

function openTab(bar) {
  const here = bar.tabs.filter((t) => t.here)
  return here.length === 1 ? here[0].label : `${here.length} open tabs`
}

const path = (page) => new URL(page.url()).pathname

run('phone shell: Bugün first, four tabs at the bottom, Ayarlar with the buffer, toasts above the tabs', async ({ base }) => {
  // Five favourite channels, so Bugün has more than it shows.
  const before = (await api(base, '/api/home')).body.favoriteChannels.map((c) => c.id)
  const groups = (await api(base, '/api/groups?kind=live')).body.groups.filter((g) => !g.hidden && !g.abroad && g.count >= 5)
  const pool = (await api(base, `/api/channels?group=${encodeURIComponent(groups[0].id)}&limit=8`)).body.items
  const added = pool.map((c) => c.id).filter((id) => before.indexOf(id) < 0).slice(0, Math.max(0, 5 - before.length))
  for (const id of added) await api(base, '/api/favorites', { method: 'POST', body: { kind: 'live', id, on: true } })
  const cushion = (await api(base, '/api/status')).body.settings.cushionSeconds

  const browser = await launch()
  try {
    const phone = await openPhone(browser, base)
    const page = phone.page

    // --- the frame on Bugün ---
    await page.waitForSelector('.app-tabs .app-tab')
    let bar = await tabBar(page)
    expect(path(page) === '/' && openTab(bar) === 'Bugün', `the app opens on Bugün at / (${path(page)}, open: ${openTab(bar)})`)
    expect(bar.tabs.map((t) => t.label).join(',') === TABS.join(','), `four tabs in order: ${bar.tabs.map((t) => t.label).join(', ')}`)
    expect(bar.tabs.find((t) => t.here).weight === '800' && bar.tabs.filter((t) => !t.here).every((t) => t.weight !== '800'), 'only the open tab\'s label is 800')
    expect(bar.bottomGap === 0 && bar.height === 64 + bar.home && bar.tabs.every((t) => t.height === 64), `the bar sits on the bottom edge, 64 + home high, tabs 64 (${bar.height}, gap ${bar.bottomGap})`)
    // An installed app (DESIGN.md 8, 6.14): with its 34 px home area the bar is 98 high, the tabs 64 over it.
    const installed = await openPhone(browser, base)
    await installed.page.waitForSelector('.app-tabs .app-tab')
    await standalone(installed.page)
    const tall = await tabBar(installed.page)
    expect(tall.home === 34 && tall.height === 98 && tall.bottomGap === 0 && tall.tabs.every((t) => t.height === 64), `installed, the bar is 64 + 34 = ${tall.height} high on the bottom edge, tabs 64 (home ${tall.home})`)
    await installed.context.close()
    const murekkep = await page.evaluate(() => {
      const probe = document.createElement('i')
      probe.style.color = 'var(--murekkep)'
      document.body.appendChild(probe)
      const value = getComputedStyle(probe).color.replace(/\s/g, '')
      probe.remove()
      return value
    })
    expect(bar.fill === murekkep && murekkep !== 'rgb(0,0,0)', `the bar is filled with murekkep (${bar.fill})`)
    const head = await page.evaluate(() => {
      const b = document.querySelector('.app-head-btn')
      const r = b && b.getBoundingClientRect()
      return { wordmark: !!document.querySelector('.app-head .app-wordmark'), label: b && b.getAttribute('aria-label'), w: r && Math.round(r.width), h: r && Math.round(r.height) }
    })
    expect(head.wordmark && head.label === 'Ayarlar' && head.w === 48 && head.h === 48, `the header has the wordmark and a 48 x 48 "Ayarlar" button (${head.w} x ${head.h})`)
    const today = await page.evaluate(() => ({
      events: !!document.querySelector('[data-slot="today-events"]'),
      head: (document.querySelector('#today-favorites') || {}).textContent || null,
      rows: document.querySelectorAll('[aria-labelledby="today-favorites"] .ui-row').length,
      remoteRow: /Kumanda/.test(document.querySelector('#app').innerText),
      strip: document.querySelectorAll('.strip, .strip-bed').length,
    }))
    expect(today.events, 'Bugün keeps the place of the day\'s events')
    expect(today.head === 'Favoriler' && today.rows === 4, `"Favoriler" shows the first four favourites (${today.rows})`)
    expect(!today.remoteRow, 'Bugün has no "Kumanda" row: the remote is the strip')
    expect(today.strip === 0, `with nothing on air there is no strip (${today.strip} strip parts)`)
    await noSmallParts(page, 'Bugün')

    // --- a tab moves the mark ---
    await page.locator('.app-tab', { hasText: 'Kanallar' }).click()
    await page.waitForFunction(() => location.pathname === '/kanallar')
    bar = await tabBar(page)
    expect(openTab(bar) === 'Kanallar', `Kanallar opens and its tab is marked (${openTab(bar)})`)
    await page.locator('.app-tab', { hasText: 'Bugün' }).click()
    await page.waitForFunction(() => location.pathname === '/')

    // --- Ayarlar from the header ---
    await page.click('.app-head-btn')
    await page.waitForSelector('.settings-buffer')
    bar = await tabBar(page)
    const settings = await page.evaluate(() => ({
      back: (document.querySelector('.settings-back') || {}).textContent || null,
      title: (document.querySelector('.settings-title') || {}).textContent || null,
      firstHead: (document.querySelector('.settings .ui-head') || {}).textContent || null,
      label: (document.querySelector('.settings-buffer-label') || {}).textContent || null,
      value: (document.querySelector('.settings-buffer-value') || {}).textContent || null,
      acts: [...document.querySelectorAll('.settings-buffer .ui-btn')].map((b) => b.textContent.trim()),
      header: !!document.querySelector('.app-head'),
    }))
    expect(path(page) === '/ayarlar' && openTab(bar) === 'Bugün', `Ayarlar opens at /ayarlar over Bugün, whose tab stays marked (${path(page)}, ${openTab(bar)})`)
    expect(settings.back === 'Geri' && settings.title === 'Ayarlar' && !settings.header, `Ayarlar has "Geri" and its title instead of the header ("${settings.back}", "${settings.title}")`)
    expect(settings.firstHead === 'Canlı yayın' && settings.label === 'Buffer' && settings.value === `${cushion} sn`, `the first block is the buffer: "${settings.firstHead}", "${settings.label}" ${settings.value}`)
    expect(settings.acts.join(',') === "Buffer'ı azalt,Buffer'ı artır", `its actions: ${settings.acts.join(', ')}`)
    await noSmallParts(page, 'Ayarlar')

    // --- a change of the buffer, said in a toast just above the tab bar ---
    const up = cushion < 30
    await page.locator('.settings-buffer .ui-btn', { hasText: up ? 'artır' : 'azalt' }).click()
    const toastText = () => page.evaluate(() => (document.querySelector('.ui-toast:not(.ui-toast--out) .ui-toast-text') || {}).textContent || null)
    const said = await waitFor(toastText, (t) => !!t && /^Buffer \d+ saniye oldu$/.test(t), { timeout: 8000, what: 'the buffer toast' })
    const changed = (await api(base, '/api/status')).body.settings.cushionSeconds
    expect(changed !== cushion && said === `Buffer ${changed} saniye oldu`, `the toast says "${said}" and the server keeps ${changed}`)
    // Measured once its entrance (it rises 12 px in 160 ms) is over.
    await page.waitForFunction(() => document.querySelector('.ui-toast').getAnimations().length === 0, null, { timeout: 3000 })
    const toast = await page.evaluate(() => {
      const t = document.querySelector('.ui-toast').getBoundingClientRect()
      const b = document.querySelector('.app-tabs').getBoundingClientRect()
      return { gap: Math.round(b.top - t.bottom), left: Math.round(t.left), right: Math.round(innerWidth - t.right), z: getComputedStyle(document.querySelector('.ui-toast-wrap')).zIndex }
    })
    expect(toast.gap === 10 && toast.left === 12 && toast.right === 12 && toast.z === '35', `the toast sits 10 above the tab bar, 12 from each side, over the bar (gap ${toast.gap}, ${toast.left}/${toast.right}, z ${toast.z})`)
    await noSmallParts(page, 'Ayarlar with its toast')
    await page.locator('.settings-buffer .ui-btn', { hasText: up ? 'azalt' : 'artır' }).click()
    await waitFor(toastText, (t) => t === `Buffer ${cushion} saniye oldu`, { timeout: 8000, what: 'the buffer back where it was' })
    expect((await api(base, '/api/status')).body.settings.cushionSeconds === cushion, `the buffer is back at ${cushion} s`)

    // --- Geri, then the Kumanda layer at rest ---
    await page.click('.settings-back')
    await page.waitForFunction(() => location.pathname === '/' && !!document.querySelector('[data-slot="today-events"]'))
    expect(true, 'Geri goes back to Bugün')
    await page.evaluate(() => {
      history.pushState({}, '', '/kumanda')
      dispatchEvent(new PopStateEvent('popstate'))
    })
    await page.waitForSelector('.remote .ui-keys')
    const layer = await page.evaluate(() => ({
      idle: document.querySelector('.remote').getAttribute('data-remote'),
      band: (document.querySelector('.remote .ui-band-text') || {}).textContent || null,
      keys: document.querySelectorAll('.remote .ui-key').length,
      live: document.querySelectorAll('.remote .ui-key:not([disabled])').length,
      resting: !!document.querySelector('.ui-keys--idle'),
      tabs: document.querySelectorAll('.app-tabs').length,
    }))
    expect(layer.idle === 'idle' && layer.band === 'Şu an açık yayın yok', `the layer at /kumanda with nothing on air says "${layer.band}" (${layer.idle})`)
    expect(layer.resting && layer.keys >= 4 && layer.live === 0 && layer.tabs === 0, `its ${layer.keys} keys rest, none acts, no tab bar (${layer.live} active)`)
    await noSmallParts(page, 'the Kumanda layer at rest')
    await page.locator('.ui-min').click()
    await page.waitForFunction(() => location.pathname === '/' && !!document.querySelector('.app-tabs'))
    expect(true, '"Küçült" folds the layer back to Bugün')

    // --- an old address lands on Bugün ---
    await page.goto(`${base}/eski-adres`, { waitUntil: 'load' })
    await page.waitForSelector('.app-tabs .app-tab')
    bar = await tabBar(page)
    expect(openTab(bar) === 'Bugün' && !!(await page.$('[data-slot="today-events"]')), `an unknown address opens Bugün (${path(page)}, open: ${openTab(bar)})`)
    await phone.context.close()

    // --- a window wider than the phone keeps the column in the middle ---
    const wide = await openPhone(browser, base, { size: { width: 1000, height: 800 }, name: 'phone 1000 wide' })
    await wide.page.waitForSelector('.app-tabs .app-tab')
    bar = await tabBar(wide.page)
    expect(bar.width === 480 && Math.round(bar.left) === (bar.innerWidth - 480) / 2, `at ${bar.innerWidth} wide the tab bar is 480 wide and centred (left ${Math.round(bar.left)})`)
    await wide.context.close()
  } finally {
    for (const id of added) await api(base, '/api/favorites', { method: 'POST', body: { kind: 'live', id, on: false } }).catch(() => {})
    const now = (await api(base, '/api/status')).body.settings.cushionSeconds
    if (now !== cushion) await api(base, '/api/settings', { method: 'POST', body: { cushionSeconds: cushion } })
  }
  noConsoleErrors()
})
