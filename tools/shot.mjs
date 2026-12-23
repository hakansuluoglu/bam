// Screenshot helper: node tools/shot.mjs <url-or-file> <out.png> [width] [height] [--wait ms]
import { chromium } from 'playwright-core'
import { pathToFileURL } from 'node:url'
import { existsSync } from 'node:fs'
const [target, out, w = '1920', h = '1080'] = process.argv.slice(2)
const wait = process.argv.includes('--wait') ? Number(process.argv[process.argv.indexOf('--wait') + 1]) : 600
const url = existsSync(target) ? pathToFileURL(target).href : target
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const page = await browser.newPage({ viewport: { width: Number(w), height: Number(h) }, deviceScaleFactor: 1 })
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
await page.goto(url, { waitUntil: 'load' })
await page.waitForTimeout(wait)
await page.screenshot({ path: out })
await browser.close()
if (errors.length) console.log('page errors:\n' + errors.join('\n'))
console.log('saved', out)
