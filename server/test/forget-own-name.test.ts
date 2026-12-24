// The two-week forgetting of screens nobody named, for the name an iPad gives itself. An iPad is a
// desktop to the server and registers as "iPad" (web/src/shared/device.ts ownDeviceName) each time it
// has lost its saved id; that name is no more the household's choice than "Bilgisayar".
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Hub } from '../src/control/hub.ts'
import { State } from '../src/state.ts'

const DAY = 86400_000

function home() {
  const dir = mkdtempSync(join(tmpdir(), 'bam-forget-'))
  const state = new State(join(dir, 'state.json'))
  const hub = new Hub(state)
  return { hub, state, done: () => { hub.close(); rmSync(dir, { recursive: true, force: true }) } }
}

test('records an iPad named itself are forgotten after two weeks away, like those of unnamed screens', () => {
  const { hub, state, done } = home()
  try {
    // Made the way the page makes them: a new iPad registers with its own name ...
    const first = hub.register({ kind: 'desktop', name: 'iPad' })
    const second = hub.register({ kind: 'desktop', name: 'iPad' })
    // ... and one known from before it named itself is renamed once by its next connect.
    const older = hub.register({ kind: 'desktop' })
    hub.register({ id: older.id, kind: 'desktop', name: 'iPad' })
    const laptop = hub.register({ kind: 'desktop' })
    const phone = hub.register({ kind: 'phone' })
    const kitchen = hub.register({ kind: 'desktop', name: 'Mutfak' })
    const named = hub.register({ kind: 'phone', name: 'iPad' })
    for (const id of [first.id, second.id, older.id, laptop.id, phone.id, kitchen.id, named.id]) state.data.devices[id].seenAt = Date.now() - 30 * DAY

    const today = hub.register({ kind: 'desktop', name: 'iPad' })
    const left = Object.keys(state.data.devices)
    for (const id of [first.id, second.id, older.id]) assert.ok(!left.includes(id), `the stale iPad record ${id} is forgotten (${left.join(', ')})`)
    assert.ok(!left.includes(laptop.id) && !left.includes(phone.id), 'unnamed screens are forgotten as before')
    assert.ok(left.includes(kitchen.id), 'a screen the household named is kept')
    assert.ok(left.includes(named.id), 'only a desktop names itself "iPad": a phone of that name was named by the household')
    assert.ok(left.includes(today.id), 'the iPad registering now is kept')
    assert.equal(hub.device(today.id)?.name, 'iPad')
  } finally {
    done()
  }
})

test('an iPad whose record was forgotten comes back under its saved id and is called iPad again', () => {
  const { hub, state, done } = home()
  try {
    const ipad = hub.register({ kind: 'desktop', name: 'iPad' })
    state.data.devices[ipad.id].seenAt = Date.now() - 30 * DAY
    hub.register({ kind: 'phone' })
    assert.equal(hub.device(ipad.id), undefined)
    // session.ts: the saved id with no name gets the usual name, then its own name once.
    assert.equal(hub.register({ id: ipad.id, kind: 'desktop' }).name, 'Bilgisayar')
    assert.equal(hub.register({ id: ipad.id, kind: 'desktop', name: 'iPad' }).name, 'iPad')
  } finally {
    done()
  }
})
