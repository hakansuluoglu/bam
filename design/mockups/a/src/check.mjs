// Mekanik denetim: öğe sayısı, en küçük yazı, güvenli alan, yasak CSS. node src/check.mjs
import { chromium } from '/Users/hakan/bam/tools/node_modules/playwright-core/index.mjs'
import { pathToFileURL } from 'node:url'
import { readFileSync } from 'node:fs'
const dir = new URL('..', import.meta.url).pathname
const screens = [['tv-live.html',1920,1080,true],['tv-player.html',1920,1080,true],['tv-films.html',1920,1080,true],['phone-remote.html',393,852,false],['setup.html',1280,800,false]]
const prefix = process.argv[2] || ''
const browser = await chromium.launch({ channel: 'chrome', headless: true })
for (const [f,w,h,tv] of screens) {
  const css = readFileSync(dir + prefix + f, 'utf8')
  const banned = ['backdrop-filter','filter:','blur(','mix-blend-mode','box-shadow'].filter(k => css.replace(/-webkit-mask|mask:/g,'').includes(k))
  const page = await browser.newPage({ viewport: { width: w, height: h } })
  await page.goto(pathToFileURL(dir + prefix + f).href, { waitUntil: 'load' }); await page.waitForTimeout(1200)
  const r = await page.evaluate(({tv,w,h}) => {
    const all = [...document.querySelectorAll('body *')]
    const texts = []
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    let n; while ((n = walker.nextNode())) { if (!n.textContent.trim()) continue
      const el = n.parentElement; if (el.closest('[aria-hidden]')) continue
      const cs = getComputedStyle(el); const range = document.createRange(); range.selectNodeContents(n); const b = range.getBoundingClientRect()
      // ekranda görünen boy: ölçek dönüşümlerini hesaba kat
      let scale = 1, p = el; while (p && p !== document.body) { const m = new DOMMatrix(getComputedStyle(p).transform); scale *= Math.sqrt(m.a*m.a + m.b*m.b); p = p.parentElement }
      texts.push({ t: n.textContent.trim().slice(0,28), px: +(parseFloat(cs.fontSize)*scale).toFixed(1), l: Math.round(b.left), r: Math.round(b.right), top: Math.round(b.top), bot: Math.round(b.bottom) }) }
    const min = texts.reduce((a,b) => a.px < b.px ? a : b)
    const small = tv ? texts.filter(t => t.px < 22).map(t => t.t + ' ' + t.px) : []
    const out = tv ? texts.filter(t => t.l < 96 || t.r > 1824 || t.top < 54 || t.bot > 1026).map(t => `${t.t} [${t.l},${t.top},${t.r},${t.bot}]`) : texts.filter(t => t.l < 0 || t.r > w).map(t => t.t)
    const clipped = all.filter(e => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflow !== 'visible' && e.children.length === 0).map(e => e.textContent.slice(0,24))
    return { elements: all.length, minFont: min.px + ' (' + min.t + ')', under22: small, outsideSafe: out, clipped, font: document.fonts.check('800 20px Archivo') }
  }, {tv,w,h})
  console.log(f, JSON.stringify({ ...r, banned }, null, 0))
  await page.close()
}
await browser.close()
