// Runs the behaviour gates G1 to G11 against a server that is already running, one script after
// another, and exits non-zero when any gate fails or could not run. It starts nothing itself.
//
//   (cd server && FRESH=1 STRICT=1 PORT=8880 node dev/demo.ts)
//   npm run e2e -- --port 8880                 every gate
//   npm run e2e -- --url http://localhost:8880 --only g01,g05
//
// The full run wants a demo server started with FRESH=1 STRICT=1: G7 sets up the playlist link (on
// a server that already has one it cannot run and counts as failed), the gates after it use the
// catalogue it brought in, and G8 needs the provider's film refusal after a live connection. Each
// gate leaves its console errors in a temporary directory; G10 runs last and fails on any of them.
// Only point this at a demo server you started yourself.
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const GATES = [
  { id: 'g07', file: 'g07-setup.mjs', what: 'first run: setup from the phone' },
  { id: 'g01', file: 'g01-voice-play.mjs', what: 'voice command plays within 5 s' },
  { id: 'g02', file: 'g02-pending-play.mjs', what: 'waiting command plays when the app opens' },
  { id: 'g03', file: 'g03-phone-takes.mjs', what: 'the phone takes the connection; the TV never takes it back' },
  { id: 'g04', file: 'g04-phone-remote.mjs', what: 'phone search opens and stops the TV' },
  { id: 'g05', file: 'g05-zapping.mjs', what: 'ten quick zaps, one upstream' },
  { id: 'g06', file: 'g06-recover.mjs', what: 'frozen then cut feed recovers by itself' },
  { id: 'g08', file: 'g08-film.mjs', what: 'film plays, seeks, resumes; starts after live' },
  { id: 'g09', file: 'g09-hidden.mjs', what: 'hiding frees the connection, showing resumes' },
  { id: 'g11', file: 'g11-tv-identity.mjs', what: 'only the television page counts as the television' },
  { id: 'film-reload', file: 'g-film-reload.mjs', what: 'a film reloaded automatically keeps its place and resume entry' },
  { id: 'cannot-open', file: 'g-cannot-open.mjs', what: 'a film or channel that cannot open ends in a message' },
  { id: 'version-walk', file: 'g-version-walk.mjs', what: 'the TV cannot play the version a phone watches: the phone keeps it, the TV says so' },
  { id: 'version-handoff', file: 'g-version-handoff.mjs', what: 'the phone hands over a version the TV cannot play and stops: the TV plays another' },
  { id: 'version-join', file: 'g-version-join.mjs', what: 'the TV joins another screen\'s version it cannot play either: it says so, no reloads' },
  { id: 'tv-gone', file: 'g-tv-gone.mjs', what: 'after "Bam is gone from the television" the phone\'s TV buttons work again' },
  { id: 'phone-words', file: 'g-phone-words.mjs', what: 'an iPad is called "iPad", also on the television; setup without LG tools goes to the channels' },
  { id: 'server-back', file: 'g-server-back.mjs', what: 'a start cut off from the server comes back by itself, never taking the connection back' },
  { id: 'cut-off', file: 'g-cut-off.mjs', what: 'a start that never reached the server comes back only into a free connection' },
  { id: 'cut-version', file: 'g-cut-version.mjs', what: 'a start cut off on a channel the server still holds: a version counts only while another screen is on it' },
  { id: 'take-words', file: 'g-take-words.mjs', what: 'the television and a phone name who took their channel; a plain Durdur stays silent' },
  { id: 'handover', file: 'g-handover.mjs', what: 'the phone hands a match to the television without going dark; with the television off it plays on' },
  { id: 'kumanda', file: 'g-kumanda.mjs', what: 'the strip and the Kumanda layer drive the television: zap, versions, Yenile, a film\'s keys, Durdur' },
  { id: 'dock', file: 'g-dock.mjs', what: 'one media element: the picture docks in the strip and comes back, same stream; × frees the connection' },
  { id: 'phone-shell', file: 'g-phone-shell.mjs', what: 'the phone opens on Bugün; four tabs at the bottom; Ayarlar and its buffer; toasts above the tabs' },
  { id: 'kanallar', file: 'g-kanallar.mjs', what: 'Kanallar: the search field on top, favourites, groups; search finds a team\'s match, channels, films' },
  { id: 'today', file: 'g-today.mjs', what: 'Bugün lists the day in page order; one tap plays and the strip shows it; a chosen channel is remembered and reaches every screen' },
  { id: 'scores', file: 'g-scores.mjs', what: 'Bugün with a score service: the score on a live band, a match the guide lacks, the band when the service is down' },
  { id: 'g10', file: 'g10-budgets.mjs', what: 'budgets on every screen; no console errors in the other gates' },
]

function option(name) {
  const i = process.argv.indexOf(`--${name}`)
  return i >= 0 ? process.argv[i + 1] : undefined
}

const base = (option('url') ?? `http://localhost:${option('port') ?? '8880'}`).replace(/\/$/, '')
const only = option('only') ? option('only').split(',').map((s) => s.trim().toLowerCase()) : null
const chosen = GATES.filter((g) => !only || only.indexOf(g.id) >= 0 || only.indexOf(g.id.replace('g0', 'g')) >= 0)

async function status() {
  try {
    const res = await fetch(`${base}/api/status`)
    return res.ok ? await res.json() : null
  } catch {
    return null
  }
}

function runGate(gate, logDir, ranBefore) {
  return new Promise((resolve) => {
    const started = Date.now()
    const child = spawn(process.execPath, [join(import.meta.dirname, gate.file), '--url', base], {
      stdio: 'inherit',
      env: Object.assign({}, process.env, { BAM_E2E_LOG: logDir, BAM_E2E_GATES_RUN: String(ranBefore) }),
    })
    child.on('exit', (code) => resolve({ code: code ?? 1, ms: Date.now() - started }))
  })
}

const first = await status()
if (!first) {
  console.log(`no Bam server answers at ${base}: start the demo server first (this runner starts nothing)`)
  process.exit(1)
}

const logDir = mkdtempSync(join(tmpdir(), 'bam-e2e-'))
const results = []
for (const gate of chosen) {
  console.log(`\n=== ${gate.id.toUpperCase()}  ${gate.what}`)
  if (gate.id === 'g07' && first.configured) {
    console.log('NOT RUN  the server already has a playlist link: start the demo server with FRESH=1 for G7')
    results.push({ gate, outcome: 'not run', ms: 0 })
    continue
  }
  if (gate.id !== 'g07' && !(await status())?.configured) {
    console.log('NOT RUN  the server has no playlist link (G7 sets it up on a FRESH=1 server)')
    results.push({ gate, outcome: 'not run', ms: 0 })
    continue
  }
  const ranBefore = results.filter((r) => r.outcome !== 'not run').length
  const { code, ms } = await runGate(gate, logDir, ranBefore)
  results.push({ gate, outcome: code === 0 ? 'pass' : 'FAIL', ms })
}
rmSync(logDir, { recursive: true, force: true })

console.log('\ngate  result    time    what')
for (const r of results) {
  console.log(`${r.gate.id.toUpperCase().padEnd(5)} ${r.outcome.padEnd(9)} ${`${Math.round(r.ms / 1000)} s`.padStart(5)}   ${r.gate.what}`)
}
const bad = results.filter((r) => r.outcome !== 'pass')
console.log(bad.length ? `\n${bad.length} of ${results.length} gates did not pass` : `\nall ${results.length} gates passed`)
process.exit(bad.length ? 1 : 0)
