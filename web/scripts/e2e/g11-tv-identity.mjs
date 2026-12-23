// Gate G11: only the television counts as the television. The page the television app's shell
// opens (`shell=` in the address; openTv's `shell=test` here) registers as kind "tv", and stays the
// same television after a reload and after an address without the switch in the same tab. /tv
// typed into a computer's browser registers as a computer ("desktop") and does not catch a command
// sent to "tv", even when it connected after the television.
//
//   node scripts/e2e/g11-tv-identity.mjs --url http://localhost:8880
//
// The television plays through Chrome's mpegts.js fallback, so it opens without the Chromium 53
// simulation. `launch: false`: the server must never try to start a real television app from a test.
import { SIZES, api, deviceId, expect, launch, openTv, run, waitFor } from './lib.mjs'
import { deviceOf, noConsoleErrors, otherChannel } from './gate-lib.mjs'
import { playerState, until } from './tv-player-lib.mjs'

const drawn = (page) => page.waitForFunction(() => document.querySelectorAll('#stage *').length > 2, null, { timeout: 30000 })

run('G11 only the television page counts as the television', async ({ base }) => {
  const browser = await launch()
  const tv = await openTv(browser, base, { floor: false, name: 'tv (shell)' })
  const tvId = await waitFor(() => deviceId(tv.page, 'tv'), (id) => !!id, { what: 'the television page to register' })
  const listed = await waitFor(() => deviceOf(base, tvId), (d) => !!d && d.online, { what: 'the television online' })
  expect(listed.kind === 'tv', `the page the shell opened registers as kind "tv" (${tvId})`)

  // The switch is kept for the tab's life: a reload, then an address without it.
  await tv.page.reload({ waitUntil: 'load' })
  await drawn(tv.page)
  await tv.page.goto(`${base}/tv?screen=live`, { waitUntil: 'load' })
  await drawn(tv.page)
  await waitFor(() => deviceOf(base, tvId), (d) => !!d && d.online, { what: 'the television online again' })
  expect((await deviceId(tv.page, 'tv')) === tvId && (await deviceId(tv.page, 'desktop')) === null,
    'after a reload and an address without "shell=" the tab is still the same television, never a computer')

  // /tv typed into a computer's browser, connected after the television.
  const laptop = await openTv(browser, base, { shell: null, size: SIZES.desktop, name: 'tv in a computer browser' })
  const laptopId = await waitFor(() => deviceId(laptop.page, 'desktop'), (id) => !!id, { what: 'the computer page to register' })
  const asComputer = await waitFor(() => deviceOf(base, laptopId), (d) => !!d && d.online, { what: 'the computer page online' })
  expect(asComputer.kind === 'desktop' && (await deviceId(laptop.page, 'tv')) === null,
    `/tv without "shell=" in desktop Chrome registers as kind "desktop" (${laptopId}), with no television id`)
  const tvs = (await api(base, '/api/devices')).body.devices.filter((d) => d.online && d.kind === 'tv')
  expect(tvs.length === 1 && tvs[0].id === tvId, `one connected television: ${tvs.map((d) => d.id).join(', ')}`)

  // A command for "tv" goes to the television, not to the computer that connected last.
  const { channel } = await otherChannel(base, null)
  const res = await api(base, '/api/play', { method: 'POST', body: { channelId: channel.id, device: 'tv', launch: false } })
  expect(res.status === 200 && res.body.ok, `POST /api/play to "tv" answered ${res.status}`)
  expect(res.body.device && res.body.device.id === tvId && res.body.delivered === true,
    `it was delivered to the television (${res.body.device && res.body.device.id})`)
  await until(() => playerState(tv.page), (s) => !!s && s.item === channel.id && s.state !== 'idle', { what: 'the television to start it', timeout: 10000 })
  expect(true, 'the television starts it')
  await laptop.page.waitForTimeout(1500)
  const other = await deviceOf(base, laptopId)
  expect((await playerState(laptop.page)) === null && (!other.state || other.state.status === 'idle'),
    'the computer page did not get it: no player screen, nothing reported')

  await api(base, '/api/control', { method: 'POST', body: { device: tvId, action: 'stop' } })
  noConsoleErrors()
  await browser.close()
})
