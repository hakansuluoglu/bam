// Screenshot of a page after an optional key sequence. Prints the page's errors.
//
//   node scripts/shot.mjs <url> <out.png> [options]
//
//   --size 1920x1080     window size (default 1920x1080; --phone sets 393x852, --desktop 1440x900)
//   --phone              open as an iPhone (touch, phone user agent), 393x852
//   --desktop            1440x900
//   --keys "ArrowDown,ArrowDown,Enter"
//                        keys to press before the picture is taken: ArrowUp/Down/Left/Right, Enter,
//                        Back (the television's 461), Red, Green, Yellow, Blue, ChannelUp, ChannelDown,
//                        0-9, "Hold:Enter:700" (long press), "Wait:500"
//   --key-delay 120      ms between keys
//   --wait 800           ms to wait after loading and again after the keys
//   --full               whole page instead of the window (phone lists)
//
// Exit code: 0 when the picture was written (page errors are printed, they do not fail it), 1 otherwise.
import { resolve } from 'node:path'
import { guardPictures, launch, press } from './e2e/lib.mjs'

const args = process.argv.slice(2)
const positional = []
const options = {}
for (let i = 0; i < args.length; i++) {
  const a = args[i]
  if (a === '--phone' || a === '--desktop' || a === '--full') options[a.slice(2)] = true
  else if (a.startsWith('--')) options[a.slice(2)] = args[++i]
  else positional.push(a)
}
const [url, out] = positional
if (!url || !out) {
  console.error('usage: node scripts/shot.mjs <url> <out.png> [--size WxH] [--phone] [--desktop] [--keys "..."] [--wait ms] [--key-delay ms] [--full]')
  process.exit(1)
}
const [w, h] = (options.size ?? (options.phone ? '393x852' : options.desktop ? '1440x900' : '1920x1080')).split('x').map(Number)
const wait = Number(options.wait ?? 800)

const browser = await launch()
let code = 0
try {
  const context = await browser.newContext({
    viewport: { width: w, height: h },
    deviceScaleFactor: 1,
    hasTouch: !!options.phone,
    isMobile: !!options.phone,
    userAgent: options.phone
      ? 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'
      : undefined,
  })
  // A demo started with PICTURES=1 and a DEMO_CATALOG file would fetch from that catalogue's picture hosts.
  await guardPictures(context)
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(`exception: ${error.message}`))
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`)
  })
  await page.goto(url, { waitUntil: 'load' })
  await page.evaluate(() => (document.fonts ? document.fonts.ready : null))
  await page.waitForTimeout(wait)
  if (options.keys) {
    await press(page, options.keys, { delay: Number(options['key-delay'] ?? 120) })
    await page.waitForTimeout(wait)
  }
  await page.screenshot({ path: resolve(out), fullPage: !!options.full })
  console.log(`saved ${resolve(out)} (${w}x${h})`)
  console.log(errors.length ? `page errors:\n  ${errors.join('\n  ')}` : 'no page errors')
} catch (error) {
  console.error(`failed: ${error.message}`)
  code = 1
} finally {
  await browser.close()
}
process.exit(code)
