// Helpers shared by the television player scripts (tv-play, tv-taken, tv-recover, tv-zap, tv-film,
// tv-hidden). They read the player screen's data attributes, watch the server's relay, and use the
// demo's bad-weather knobs. Only ever point them at a demo server you started yourself.
import { api, videoState } from './lib.mjs'

/** The player screen's state as its root element states it, or null when the player screen is not showing. */
export function playerState(page) {
  return page.evaluate(() => {
    const e = document.querySelector('[data-player]')
    if (!e) return null
    const text = (selector) => {
      const x = document.querySelector(selector)
      return x ? x.textContent.replace(/\s+/g, ' ').trim() : null
    }
    const banner = document.querySelector('[data-banner]')
    const sw = document.querySelector('[data-switcher]')
    return {
      state: e.getAttribute('data-player'),
      item: e.getAttribute('data-item'),
      variant: e.getAttribute('data-variant'),
      engine: e.getAttribute('data-engine'),
      reloads: Number(e.getAttribute('data-reloads') || 0),
      token: e.getAttribute('data-token'),
      failure: e.getAttribute('data-failure'),
      banner: banner ? banner.getAttribute('data-banner') === '1' : false,
      how: text('[data-how]'),
      // Name and version are separate elements spaced by a margin, not by a character.
      name: (() => {
        const x = document.querySelector('[data-name]')
        return x ? Array.prototype.map.call(x.children, (c) => c.textContent.trim()).join(' ') : null
      })(),
      row: text('[data-row]'),
      switcher: sw ? sw.getAttribute('data-switcher') : null,
      group: sw ? sw.getAttribute('data-group') : null,
      toast: (() => {
        const t = document.querySelector('[data-toast="1"]')
        return t ? t.textContent.trim() : null
      })(),
    }
  })
}

/** Polls `read()` until `test` passes; resolves { value, ms } or rejects with the last value. */
export async function until(read, test, { timeout = 10000, every = 100, what = 'condition' } = {}) {
  const started = Date.now()
  let value
  while (Date.now() - started < timeout) {
    value = await read()
    if (test(value)) return { value, ms: Date.now() - started }
    await new Promise((r) => setTimeout(r, every))
  }
  throw new Error(`timed out after ${timeout} ms waiting for ${what}; last value: ${JSON.stringify(value)}`)
}

/** Resolves the ms it took for the picture to advance by `seconds` (currentTime, readyState >= 2). */
export async function pictureMoves(page, { seconds = 0.5, timeout = 10000 } = {}) {
  const started = Date.now()
  let first = null
  while (Date.now() - started < timeout) {
    const v = await videoState(page)
    if (v && v.readyState >= 2 && !v.paused) {
      if (first === null) first = v.currentTime
      else if (v.currentTime - first >= seconds) return Date.now() - started
    } else {
      first = null
    }
    await page.waitForTimeout(100)
  }
  return -1
}

/** Upstream connections the relay holds right now: live sessions that are not closed, plus a connected film. */
export function upstreams(status) {
  const live = (status.live || []).filter((s) => s.state !== 'closed')
  return live.length + (status.vod && status.vod.connected ? 1 : 0)
}

/**
 * Polls /api/relay/status every `every` ms until stop() is called. Collects the largest number of
 * upstream connections seen and every sample, so a script can check that the old channel never
 * came back.
 */
export function watchRelay(base, { every = 250 } = {}) {
  const samples = []
  let maxUp = 0
  let running = true
  const loop = (async () => {
    while (running) {
      try {
        const { body } = await api(base, '/api/relay/status')
        const up = upstreams(body)
        if (up > maxUp) maxUp = up
        samples.push({ at: Date.now(), up, holding: body.holding.slice(), live: body.live.map((s) => ({ key: s.key, state: s.state, viewers: s.viewers })), vod: body.vod })
      } catch {
        // A missed sample is not a result.
      }
      await new Promise((r) => setTimeout(r, every))
    }
  })()
  return {
    samples,
    get maxUp() {
      return maxUp
    },
    async stop() {
      running = false
      await loop
      return { samples, maxUp }
    },
  }
}

/** The demo's knobs (port + 1): 'stall?ms=6000' or 'drop'. */
export async function knob(base, path) {
  const url = new URL(base)
  url.port = String(Number(url.port) + 1)
  const res = await fetch(`${url.origin}/${path}`, { method: 'POST' })
  if (!res.ok) throw new Error(`knob ${path} answered ${res.status}`)
}

/** Plays something on one device and returns the server's answer; never starts a television app. */
export async function playOn(base, device, body) {
  const res = await api(base, '/api/play', { method: 'POST', body: Object.assign({ device, launch: false }, body) })
  if (res.status !== 200) throw new Error(`POST /api/play answered ${res.status}: ${JSON.stringify(res.body)}`)
  return res.body
}

/** The version id the relay is feeding for a live session key ("34623"), as a number. */
export function entryOf(key) {
  return Number(String(key).replace(/^live:/, ''))
}
