// Example behaviour script: the television page announces itself to the server as a television.
//
//   node scripts/e2e/tv-registers.mjs --url http://localhost:8800
//
// Exit code 0 when it passes, 1 when it fails.
import { api, deviceId, expect, floorRemoved, launch, openTv, run, waitFor } from './lib.mjs'

run('television page registers as a television', async ({ base }) => {
  const browser = await launch()
  // openTv simulates the Chromium 53 floor by default: the page below ran without what webOS 4 lacks.
  const tv = await openTv(browser, base)
  const removed = await floorRemoved(tv.page)
  expect(removed.length > 50, `the page started with ${removed.length} newer built-ins removed (Chromium 53 simulated)`)

  // The page keeps the id the server gave it; that very device must be listed as a connected television.
  const id = await waitFor(() => deviceId(tv.page, 'tv'), (value) => !!value, { what: 'the page to save its device id' })
  const device = await waitFor(
    async () => (await api(base, '/api/devices')).body.devices.find((d) => d.id === id),
    (d) => !!d && d.online,
    { what: `device ${id} to be online in GET /api/devices` },
  )
  expect(device.kind === 'tv', `device ${id} is of kind "tv" (got "${device.kind}")`)
  expect(device.online === true, 'it is online: its event stream is open')
  expect(tv.errors.length === 0, `no page errors (${tv.errors.join(' | ') || 'none'})`)

  // Closing the page must take it offline again: the server knows the television app is gone.
  await tv.context.close()
  const after = await waitFor(
    async () => (await api(base, '/api/devices')).body.devices.find((d) => d.id === id),
    (d) => !!d && !d.online,
    { what: 'the device to go offline after the page closed' },
  )
  expect(after.online === false, 'it goes offline when the page closes')
  await browser.close()
})
