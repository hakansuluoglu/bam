# web/: how the screens are built

The briefing for everyone who builds a Bam screen. Read `DESIGN.md` (the look, binding) and
`../docs/api.md` (the server, binding) first. This file says where things live, what you may rely
on, and how to check your work. Interface text is Turkish; code, comments and file names English.

## Commands

Run from `web/`. Never run the Vite dev server (`vite`, `vite dev`): its runtime needs a current
browser and the television page only works as the legacy build.

| Command | What it does |
|---|---|
| `npm run build -- --out <dir>` | Both pages into `<dir>` (default `web/dist`, which only the integration step writes). Under 20 s. |
| `npm run build -- --out <dir> --only tv` (or `app`) | One page only. |
| `npm run watch -- --out <dir>` | Same, rebuilt on every change; stale hashed files are removed after each rebuild. |
| `npm run build -- --out <dir> --preview` | TV page as a modern build in seconds, for looking at it in desktop Chrome. Never a deliverable: it does not run on the set and check-tv refuses it. |
| `npm run typecheck` | `tsc` over all of `src`. The build does not type-check, so run this yourself. An error in another role's file is theirs: report it, do not fix it. |
| `node src/app/screens/setup/link.check.mjs` | Table check of the setup page's link field: which account shapes are hidden, which plain lists stay readable, the link pulled out of a pasted message, and every single edit of a hidden link. Run it after changing `maskPlaylistLink`, `playlistLinkIn` or `setup/linkField.ts`. Exit 0 pass, 1 fail. |
| `npm run check:tv -- --dir <dir> [--url http://localhost:<port>/tv] [--keys ...]` | TV gate, see "Checks". Exit 0 pass, 1 fail, 2 called wrongly. |
| `node scripts/shot.mjs <url> <out.png> [--phone\|--desktop\|--size WxH] [--keys "ArrowDown,Enter"] [--wait ms] [--full]` | Screenshot after a key sequence; prints page errors. |
| `node scripts/e2e/tv-registers.mjs --url http://localhost:<port>` | The example behaviour script. PASS/FAIL, exit 0/1. |
| `npm run e2e -- --port <port> [--only g01,g05]` | The behaviour gates G1 to G11 (`scripts/e2e/g*.mjs`) one after another against a server already running; starts nothing, exits 1 when a gate fails or cannot run. The full run wants a demo started with `FRESH=1 STRICT=1` (G7 sets it up). |

Demo server (fake provider, never the real one), from `server/`:
`PORT=<port> WEB_DIR=<dir> node dev/demo.ts` (also uses port+1 and port+2). `FRESH=1` starts
without a playlist (setup screens), `STRICT=1` makes films refuse for 3.5 s after any connection.
`curl -X POST 'localhost:<port+1>/stall?ms=6000'` freezes the live feed, `.../drop` cuts it.

Output layout: `<dir>/tv.html` + `<dir>/assets/tv/**` (one legacy SystemJS bundle, its polyfill
chunk, the lazy engine chunks `mpegts-legacy` and `hls-legacy` (desktop stage only), one
stylesheet, ten font cuts) and `<dir>/index.html` + `<dir>/assets/app/**` (modern
modules, one variable font). The server serves `tv.html` for `/tv` and `/tv/...`, a file when the
path names one (`/assets/` cached for a year), and `index.html` for every other path.

## Installed libraries

Everything the team needs is already in `node_modules`, pinned exactly in `package.json`. Do not
run `npm install` (the tree is shared); if you truly cannot do without a new package, say so in
your report instead.

| Package | Version | For |
|---|---|---|
| `react`, `react-dom` | 19.3.1 | Both pages. Kept on the TV after es-check and the floor simulation; no real Chromium 53 has run it. |
| `@noriginmedia/norigin-spatial-navigation-core` / `-react` | 4.2.1 / 3.3.0 | TV focus (through `src/tv/app/focus.ts`, never directly). |
| `mpegts.js` | 1.8.2 | TV fallback engine (MSE) after native `<video>`. |
| `hls.js` | 1.7.5 | Desktop Chrome/Firefox HLS (api.md). This is the desktop pin: whether the TV uses hls.js, and which version, is for a test to decide (`../docs/research/gap-webos26-native-hls.md` reports a webOS regression after 1.6.15). The TV page loads it only on the desktop stage, never on a set. |
| `qrcode-generator` | 2.0.4 | QR codes where a TV screen needs one (pure JS, no API newer than Chromium 53). |
| `@tanstack/react-virtual` | 3.15.4 | Long phone/desktop lists. Not for the TV (the drum draws a fixed window itself). |
| `playwright-core`, `es-check` | 1.66.1, 9.9.2 | Checks and behaviour scripts (dev). |

`mpegts.js`, `hls.js` and `qrcode-generator` were put through the TV legacy build in a throwaway
bundle: es-check ES2016 passed, and under the floor simulation they loaded (QR drawn, MSE and
hls.js reported supported, no page errors). That is a load test, not playback on a set.

## Layout and ownership

```
web/
  tv.html, index.html        the two entries; each holds the page's one <video id="video">
  vite.configs.mjs           both build configs (not a vite.config.*: only scripts/build.mjs builds)
  scripts/                   build.mjs, check-tv.mjs, shot.mjs, make-fonts.sh, e2e/lib.mjs, e2e/*.mjs
  src/shared/                server contract, session, streams, player contract, formatters, tokens, fonts
  src/tv/main.tsx            TV entry
  src/tv/app/                TV shell: runtime, router, keys, focus, contracts, status, App
  src/tv/ui/                 TV kit (DESIGN.md 6): band, plate, drum, header, hint row, marks, version order
  src/tv/player/             TV player: engines (native first, mpegts.js fallback; HLS on the desktop stage), watchdog, commands
  src/tv/screens/<screen>/   live, player, films, series, search, settings, setup (index.tsx each)
  src/app/main.tsx           phone and desktop entry
  src/app/core/              phone/desktop shell: runtime, router, boot, contracts, App, install
  src/app/player/            phone/desktop player (native HLS on Apple, hls.js elsewhere)
  src/app/screens/<screen>/  home, live, search, films, series, player, setup, settings
```

| Role | Owns |
|---|---|
| foundation | web/ root files (package.json, vite configs, tsconfig, index.html, tv.html), web/scripts/**, web/src/shared/**, and the first version of web/src/tv/main.tsx, web/src/tv/app/**, web/src/app/main.tsx, web/src/app/core/** |
| tv-core | web/src/tv/app/** (takes it over from foundation), web/src/tv/ui/** (band, plate, drum, header, hint row, key cap, channel mark, toast), web/src/tv/screens/live/** |
| tv-player | web/src/tv/player/** (engine, watchdog, command handling, play state), web/src/tv/screens/player/** (banner, quick switcher, film controls) |
| tv-library | web/src/tv/screens/films/**, web/src/tv/screens/series/** |
| tv-rest | web/src/tv/screens/search/**, web/src/tv/screens/settings/**, web/src/tv/screens/setup/** |
| app-core | web/src/app/core/** (takes it over), web/src/app/ui/**, web/src/app/screens/home/**, web/src/app/screens/live/**, web/src/app/screens/search/** |
| app-player | web/src/app/player/**, web/src/app/screens/player/**, web/src/app/screens/films/**, web/src/app/screens/series/** |
| app-setup | web/src/app/screens/setup/**, web/src/app/screens/settings/** |

Rules: never edit another role's files; work around it in your own directory and report what you
need. `src/shared/**` is additive only from now on (prefer a new file), re-read a file right before
editing it, and list every shared change in your report. A screen imports only from its shell
(`../../app` on TV, `../../core` on phone), the kit (`../../ui`), `src/shared` and its own
directory, never from another screen. Each screen's `index.tsx` keeps its export name
(`LiveScreen`, `FilmsScreen`, ...); the shells' `screens.ts` imports exactly those.
`src/tv/player` and `src/app/player` must never import from their shell: the player is created
while the shell module is still loading. Test fixtures are invented and small; never copy names,
lists or picture addresses from the demo catalogue into files.

## The two pages

- `/tv` registers as kind `tv` only on webOS or when the television app's shell opened it
  (`shell=` in the address, kept in sessionStorage for the tab's life; behaviour scripts open it
  with `shell=test` through `openTv`); in any other browser it registers as `desktop`. `/` registers
  as `phone` on a phone, else `desktop`; an iPad is a `desktop` that names itself "iPad" (while its
  record still has the default name) and says "iPad" where the other screens say "telefon" or
  "bilgisayar". The id is kept per kind in localStorage (`bam.device.tv`, `bam.device.desktop`, ...).
- DESIGN.md 8: a desktop window 1100 px or wider shows the television stage. `/` therefore sends
  such a window to `/tv?as=desktop` (registers as `desktop`, scaled to fit, letterboxed) and the TV
  page sends it back to `/` when it gets narrower. Phones, iPads, `/kurulum` and `/ayarlar` stay
  on `/`. Consequence: on a wide Mac the **TV player** runs in desktop Chrome or Safari (no native
  MPEG-TS there), and phone screens other than setup and settings are only seen under 1100 px. On
  that stage (session kind not `tv`) live plays the server's HLS first (Safari natively, else hls.js
  loaded lazily as the TV build's `hls-legacy` chunk; `src/app/player/stage.ts`), and a film or
  episode the browser cannot open is refused before any request. Real sets keep the TS order.
- Address switches: `/tv?screen=films` opens on that screen; `?engine=native|mse` forces the TV
  engine (`env.forcedEngine()`); `?as=desktop` see above; `/?layout=phone` keeps the phone layout
  in a wide window. Phone paths: `/`, `/kanallar`, `/ara`, `/filmler`, `/diziler`, `/izle`,
  `/kurulum`, `/ayarlar` (`PATHS`), params in the query string.
- At start each shell reads `GET /api/status`: not configured sends every screen to setup; on TV,
  no answer shows "Sunucuya ulaşılamıyor" on the band (Tamam retries). A `catalog` event re-reads it.

## Shared (`src/shared`)

Everything here runs on Chromium 53 after the legacy build. No UI.

| File | Gives you |
|---|---|
| `types.ts` | Every type of api.md: `Channel`, `Variant`, `Measured`, `Group` (`abroad`), `Movie`, `Series`, `Episode`, `PlayItem`, `Device`, `Command`, `ServerEvents`, `TakenEvent` (sides may be null), `PlayNotFound`, `TvJob`, ... |
| `api.ts` | `api.<endpoint>()` for every endpoint, typed promises. Pictures and streams are relative: wrap with `serverUrl(path)`. |
| `http.ts` | `ApiError` (`.message` is the server's Turkish sentence), `TakenError` (409 `taken`, `.by`), `OfflineError` ("Sunucuya ulaşılamıyor"), `errorFromAnswer(status, body)`, `serverUrl`. |
| `session.ts` | `createSession(kind)`: registers, keeps `/api/events` open (re-registers after any drop, backoff 1 to 15 s), `on(event, fn)` (commands deduplicated, `hello.pending` delivered as a command), `play()`/`control()` with `from` filled in, `report()` (in order, each given 4 s before the next goes; one that failed is sent again), `refresh()` (re-reads the devices and this one's record, e.g. after a rename), `renew()` (a fresh `hello`). `onAirOf(devices, selfId)` (the television first when several screens play). |
| `stream.ts` | The "Who gets the connection" rules: `newPlayToken()`, `streamUrl(item, token, 'ts-native'\|'ts'\|'hls'\|'file')`, `versionStreamUrl(variantId, token, form)` (`/live/e/`, no fallback), `mayRetry(token)`, `isSameStream(ref, item)`, `liveItem`, `movieItem`, `episodeItem`. |
| `player.ts` | `PlayerApi` and its snapshot types (below), `originOfCommand`, `reportPlayback` (the shells call it; players do not report). |
| `played-files.ts` | `rememberFile(item)` (the TV player keeps the file address of every film it starts, last 60, in localStorage) and `startedFileType(id)`: continue-watching entries carry no file type, and search returns one entry per title, so the TV's "Kaldığın yerden" builds a film started here from it when search cannot find it. |
| `playback-diagnostics.ts` | What the TV engine reports for the settings screen (`playbackDiagnostics` store, `describeEngine`), `mseAllowed()` (the one MSE gate both the player and settings read), the webOS native transport choice (`nativeTransport`, `setNativeTransport`). |
| `format.ts` | `decimal` (8,8), `bitrate` (8,8 Mbit/sn), `resolution` (1080p50), `codecName` (H.264), `versionFacts`, `versionCount` (3 sürüm), `versionCountOrSingle`, `counter` (2 / 12), `clock` (21:47), `clockAt`, `runningTime` (1 sa 54 dk), `playhead`, `openedSeconds`, `bufferText` (6 sn tampon), `episodeLabel` (S02 B05), `count` (2.169), `markParts` (DESIGN 6.3), `maskPlaylistLink`, `playlistLinkIn` (the link in a pasted message; both checked by `src/app/screens/setup/link.check.mjs`). Names are shown as received: never tidy them. |
| `copy.ts` | Sentences more than one screen says (toasts, taken, provenance line). Screen copy lives with its screen. |
| `settings.ts` | Household settings via `saveServerSettings(patch)` (read them from status); this screen's own via `localSettings` / `saveLocalSettings` (`engine`, `pictureWindow`). |
| `env.ts` | `env.webos`, `env.chromium` (major), `env.appleHls`, `env.handheld`, `env.ipad`, `env.query(name)`, `env.forcedEngine()`. |
| `react.ts`, `store.ts` | `useLoad(fn, deps)` (`{ data, error, loading, reload }`; a late answer for old deps is dropped), `useStore`, `createStore`. Screens take `useServerEvent(event, fn)` from their shell, which binds the session. |
| `tokens.css`, `fonts/` | DESIGN.md 2 colours and 7 easings as custom properties; Archivo (ten static cuts for TV, one variable file for phone/desktop, `OFL.txt`). |

### Playing: the token rules in code

```ts
const token = newPlayToken()                      // a person pressed, tapped, or a play command arrived
                                                  // (carries the server's key; session.ts sets it from registration and hello)
video.src = streamUrl(item, token, 'ts-native')   // TV native: adds splice=close; mpegts.js: 'ts'; Safari/hls.js: 'hls'
// automatic reload, reconnect, version change after failure: SAME token, and ask first
if (!(await mayRetry(token)).retry) { /* state 'taken': stop, show "{by.name} başka ekranda açıldı" */ }
// "Burada devam et" = restart() = a new deliberate start = a new token
```

A `taken` event whose `lost` `isSameStream` with the current item is checked with `mayRetry(token)`
before stopping: the event names a channel, not a start (stepping A, B, A quickly broadcasts "A
lost" for the first A, and another screen switching versions of the same channel reports the
channel too), so only the token says whether this very start lost. Confirmed: stop now, no retry.
`fetch` of a stream answering 409 gives `TakenError` via `errorFromAnswer`. TV engine order is
fixed: native `<video>` with `<source type="video/mp2t">` first, mpegts.js 1.8.2 only as fallback
(on a set; the desktop stage starts live with HLS, see "The two pages").

## TV contracts (import from `../../app` and `../../ui`)

Single instances: `session`, `player`, `nav`, `video` (the `<video>`, for geometry only).

```tsx
import { useState } from 'react'
import { api, nav, player, useKeys, useLoad, useScreenFocused, useServerEvent, type ScreenProps } from '../../app'
import { Band, Drum, Plate, toast } from '../../ui'
import { copy } from '../../../shared/copy'

export function LiveScreen({ params }: ScreenProps<'live'>) {
  const groupId = params.groupId ?? 'favorites'
  const channels = useLoad(() => api.channels(groupId === 'favorites' ? { favorites: true } : { group: groupId, limit: 60 }), [groupId])
  useServerEvent('catalog', channels.reload)
  const items = channels.data ? channels.data.items : []
  const [index, setIndex] = useState(0)
  const [still, setStill] = useState(false)
  const focused = useScreenFocused()          // false while focus is in the header's nav row
  const channel = items[index]
  useKeys((e) => {
    if (e.key === 'down') { setStill(e.repeat > 0); setIndex((i) => Math.min(items.length - 1, i + 1)); return true }
    if (e.key === 'ok' && channel) { player.playChannel(channel, { groupId }); nav.remember('live', { groupId, channelId: channel.id }); nav.go('player'); return true }
    if (e.key === 'okLong' && channel) { api.setFavorite('live', channel.id).then((r) => toast(r.on ? copy.favoriteAdded(channel.name) : copy.favoriteRemoved(channel.name))); return true }
    return false                              // true = used; false passes it on (Geri reaches the shell)
  }, { longOk: true })
  return <>
    <Band />
    <Drum kind="channel" count={items.length} index={index} still={still} plateHere={focused}
      row={(i) => (items[i] ? { key: items[i].id, label: items[i].name } : null)} />
    {channel ? <Plate kind="channel" name={channel.name} mark={{ name: channel.name, logo: channel.logo }} shown={focused} /> : null}
  </>
}
```

- **Navigation** (`nav: Navigation`): `go(name, params?)` (a browse screen replaces the stack,
  `player` goes on top, `setup` replaces all), `back()`, `remember(name, params)` (store where you
  are so you get it back as `params` after the player), `current()`. Screens: `live`, `player`,
  `films`, `series`, `search`, `settings`, `setup`; params in `ScreenParams`. A screen is
  re-created on every entry. `useRoute()` reads the route.
- **Keys**: one capturing keydown listener; `useKeys(handler, { longOk?, active? })`, newest
  handler first, so an overlay mounted later sees keys before the screen. `TvKeyEvent.key`:
  `up down left right ok okLong back red green yellow blue pageUp pageDown digit play pause
  playPause stop rewind forward`; `digit` (0 to 9), `repeat` (0 first press; after the third repeat
  at most one event per 90 ms: draw repeats without transition). Codes: arrows, Enter, Back 461
  (Escape, Backspace on desktop), 403 to 406 (F1 to F4), 33/34 (Page Up/Down), 48 to 57 and the
  number pad, 415 19 413 412 417 (and keyboard media keys). `longOk`: `ok` arrives on release, `okLong`
  after 600 ms. Unused keys: Geri leaves the player, then moves focus to the nav row (`useShell().focus
  === 'nav'`), then leaves the app (`platformBack`). A digit sets `useShell().digitsSeen`.
- **Focus** (decided by tv-core): drum screens use our own index model, not Norigin. Each screen
  keeps one index per drum and a current column (live: group, channel, version, star) and reads
  keys with `useKeys`; the plate is wherever the column is, so nothing on the stage is focusable
  in the DOM sense and the 60-focusable budget is untouched (check-tv counts 0 on the live screen).
  Reason: a drum's focus never moves on screen (the strip moves under a fixed plate), so spatial
  navigation has nothing to compute, and a held key must stay one state update per step on
  Chromium 53. Free-form screens (settings, setup) may use Norigin through `useTvFocusable()`
  (stamps `data-focusable`, which check-tv counts), `FocusContext`, `setFocus`; keys reach Norigin
  only when no `useKeys` handler used them.
- **Geri, in order**: an overlay or the player (`nav.back()`); the screen's own inner levels (live:
  versions or star → channel, country list → groups with Yurt dışı on the band; return `false`
  from the handler at the screen's top level); the nav row (`focusNav()` in `app/shell.ts`, the
  header draws the plate on "Canlı"); `platformBack()` (webOS `webOSSystem`/`PalmSystem.platformBack`,
  on webOS without them `window.close()`, nothing on a desktop browser).
- **Pointer mode** (DESIGN 5.3): the shell enters it on webOS `cursorStateChange` (visible) or a
  real mousemove, and leaves it on the next arrow key or when the pointer hides. The arrow is
  consumed only while a row plate is up (it then only brings the plate back); otherwise it acts.
  A nav item the pointer moved focus to (`focusNav(item, true)`) is let go the same way
  (`releasePointerNav()` in `app/shell.ts`): focus returns to the screen and the arrow is consumed.
  In pointer mode a drum draws a row plate under the pointer (`useRowPlate()` tells the
  screen one is up; the band plate hides meanwhile), a click picks the row (`onPick`; Tamam while
  a row plate is up is that click), the wheel turns by three rows per notch (`onTurn`), and
  leaving pointer mode puts the pointed row (`onPoint`) on the band. `onPoint(null)` (the pointer
  left the drum, or the rows moved under it) means there is no pointed row any more: forget it.
  Synthetic mousemoves (same position, fired by scrolling content) are ignored. On the player a
  click on the picture is Tamam (also on the taken and failed screens) and the wheel Yukarı / Aşağı.
- **Picture window** (live, DESIGN 6.6): the card is the build that ships (DESIGN 12), so the
  settings row for it is shown only where `localSettings.pictureWindow` is already on (set by
  hand for trying); that setting switches to the window build, where the live screen calls `setPictureWindow({ left, top, width,
  height })` (stage pixels) while the channel plays on this screen and `setPictureWindow(null)` on
  leaving. Only the video's left/top/width/height change; the page is transparent and kadran
  pieces cover everything but the window.
- **One plate**: while `useScreenFocused()` is false the header draws the focused nav item as
  the plate, so the screen must hide its own (`<Plate shown={focused}>`).
- **Player** (`player: PlayerApi`, implemented by tv-player in `src/tv/player/index.ts`,
  `createPlayer({ video, session })`): `playChannel(channel, { variantId?, remember?, groupId? })`,
  `playMovie(movie, { position? })`, `playEpisode(episode, series, season, { position? })`,
  `playItem(item, { origin?, groupId? })`, `stop`, `pause`, `resume`, `toggle`, `seek(s)`,
  `seekBy(d)`, `zap(1|-1)`, `restart()` (the one action in `taken` / `failed`),
  `handleCommand(cmd)` (the shell passes every server command and opens the player on `play`).
  `usePlayer()` → `PlayerSnapshot { state: idle|starting|playing|buffering|taken|failed, item,
  paused, origin, groupId, engine, startedAt, openedInMs, video, fallback, takenBy, error }`;
  `usePlayerProgress()` → `{ position, duration, bufferSeconds }` (about once a second; use it only
  where it is drawn).
- **On air in the house** (any screen): `useOnAir()` → `{ item, device, here, status } | null`.
  Also `useStatus()` (counts, settings, addresses), `useSession()`, `useFontsReady()` (measure
  names only after it is true).
- **Kit** (`src/tv/ui`, props in `src/tv/app/contracts.ts`): `Band { left?, width? }`,
  `Plate { kind: channel|group|version|star|switcher|search, name, mark?, sub?, onAir?, counter?,
  figures?, figuresNote?, starred?, shown?, pressed? }` (`PLATE_BOXES`), `Drum { kind:
  group|channel|version|category|switcher, count, row(i) → DrumRow|null, index, plateHere, still?,
  onPoint?, onPick? }` (`DRUM_GEOMETRY`), `Header { current, focused }` (drawn by the shell on
  browse screens; nav items at fixed x from 455 with 52 between (DESIGN 4), so a bold neighbour never shifts
  them), `HintRow { hints: { cap, text }[] (max 3), left, top }`, `KeyCap { children:
  'Tamam'|'Geri'|'Sol'|'Sağ'|'Yukarı'|'Aşağı'|'Uzun bas' }`, `ChannelMark { name, logo?, size: 112|96,
  tone: murekkep|bant }`, `Lamp { size: 16|30 }`, `toast(text, { lamp? })` (`ToastHost` is drawn
  by the shell). Optional extras: `Drum.listKey` (a new list jumps to its row instead
  of sliding), `Drum.onTurn(rows)` (wheel), `Plate.still` (no content crossfade, for held keys),
  `Plate.onClick` (pointer); `useRowPlate()`, `ladderStep(name, 'channel'|'group'|'switcher'|'card'|
  'versionBand'|'versionRowPlate', fontsReady)` (the group plate applies its own: 38 normal, 38
  condensed, 34 extra-condensed in 264 px), `versionOrder(variants)` (DESIGN 6.4, the one
  order of the version drum and the switcher's versions view); from `../../app`: `setPictureWindow`,
  `platformBack`, `reloadStatus()` (after a settings change of the playlist), `STAGE_WIDTH`,
  `STAGE_HEIGHT`.
- **How the kit moves** (all transform and opacity, Chromium 53 safe):
  - Drum: the whole strip turns, never single rows. Rows are drawn relative to the new index,
    the strip is set to `translateY(±pitch)` without transition, then slides to 0 in 140 ms
    (`cubic-bezier(.2,0,0,1)`); a turn interrupted mid-way starts from where the strip is. Only
    the visible rows plus one each side are in the DOM (keyed by item index), so a list of 2000
    costs the same as a list of 12. `still` (a held key) and `listKey` changes jump without the
    slide. No wrap at either end. A row whose item is not loaded draws empty; the screen keeps
    pages ahead of the index (live: pages of 60, the next asked 40 rows before the end).
  - Plate: one per column, always mounted; it never moves vertically. Moving between columns
    crossfades plates in 100 ms; a new name inside a plate crossfades unless `still`; Tamam gives
    the "bam" press on `pressed`.
  - ChannelMark asks for a logo only after 150 ms of rest and remembers failures, so a held key
    requests no pictures; until a logo loads the letter mark shows.
  - Toast: 4 s from when it was raised, whoever draws it; a remounted host shows only the rest.
  - Version labels too wide for the band (38 / 800 before the figures at x 1290) step to
    condensed, then extra-condensed 34, then ellipsis (`ladderStep(..., 'versionBand')`).
- **Live screen** (tv-core): `?group=<id>` opens that group first; `?group=all` adds "Tüm
  kanallar" (every channel, for long-list testing) to the group drum. Positions per list and the
  last place live in module memory for the app's life; the first open lands on Favoriler, or while
  it is empty on the first group with channels (DESIGN 6.1); coming back from the player, or opening
  while this television plays a channel (a voice or phone command), lands on the channel on air
  (the player's `groupId`), found with one larger page if it is not loaded. Tamam on the version
  already playing here only returns to the player (no new start, no new token). Version order is
  `versionOrder` from the kit, sorted in the client because the server sends the play-default order. The programme line (plate and card) asks the guide of the
  version that plays first, then the channel's other versions, since RAW and 4K entries often
  have no guide. Checked by `scripts/e2e/tv-live.mjs`.

## Phone and desktop contracts (import from `../../core` and `../../ui`)

Owned by app-core. Single instances and hooks: `session`, `player`, `nav`, `video` (the page's
`<video playsinline>`, hidden until the player screen shows it), `useRoute`, `usePlayer`,
`usePlayerProgress`, `useOnAir`, `useSession`, `useStatus`, `reloadStatus()` (after setup), `api`,
`useLoad`, `useServerEvent`, `useFontsReady`.

- **Navigation** (`nav: AppNavigation`): `go(name, params?)` pushes browser history (the back
  gesture works), `replace(name, params?)` (tabs, redirects, typing), `back()`, `up(name, params?)`
  (a back arrow on screen: history back when the parent is the page before, else in place). Screens
  `home`, `live`, `search`, `films`, `series`, `player`, `setup`, `settings` with `AppScreenParams`
  (strings, kept in the address). Tabs: Kumanda (`home`, also lit on `search`), Kanallar, Filmler,
  Diziler. `player` and `setup` get no shell frame. The wordmark row ends in an "Ayarlar" link
  (DESIGN 6.14 has no tab for it). `setup` takes `adim` (`baglanti` | `televizyon`) to open on one
  step from settings.
- **Kumanda is two routes**: `/` (HomeScreen: favourites, recent, groups) and `/ara?q=`
  (SearchScreen: results). The shell draws their common top (`RemoteTop`: plate on the band, search
  field) and the transport keys itself and keeps them mounted across both, so the field keeps its
  focus (an iPhone its keyboard). Focusing the field pushes `/ara`, typing replaces `q`, leaving it
  empty and unfocused goes back.
- **Sending to the television, one function for every screen**: `openOnTv(target, { device?, quiet? })`
  with `target` = `{ channel, variantId?, remember? }` | `{ movie, position? }` |
  `{ episode, series: { id, name }, season, position? }` | `{ item: PlayItem }`. It posts `/api/play`
  with `device: 'tv'` (or the id given) and this device as `from` (the saved id until registration
  answers), and says the answer in a toast: delivered "{X} televizyonda açılıyor", launched "Bam
  televizyonda açılıyor, {X} birazdan başlar", needsLaunch "TV kapalı. Bam'ı açınca kendiliğinden
  başlar." (the plate's band says "{X} hazır. Televizyon kapalı görünüyor. Televizyonu açıp Bam'ı
  başlatınca kendiliğinden açılır." for the 3 minutes the command waits), the app gone from the
  television (all three false) "Bam televizyondan silinmiş; yeniden kur." (outcome `failed`, nothing
  waits), failed the server's sentence. A second tap on the same thing returns the same promise. Resolves to
  `{ outcome: 'delivered'|'launched'|'needsLaunch'|'failed', message, response, error }`.
  Draw it with `<TvButton target={...} exact?>`: "TV'de aç", "Açılıyor" while asked, lamp + "TV'de
  açık" once the television reports it (`exact`: only for that version). `useTvSend()` is the last
  send's phase; `useTv()`, `useTvItem()`, `useTvItemKey()` say what the television has on.
- **Playing here**: `playChannelHere(channel, options?)`, `playMovieHere(movie, position?)`,
  `playEpisodeHere(episode, series, season, position?)` start on this device and open the player.
  Call them straight from the tap handler with nothing awaited first (an iPhone starts video only
  inside a touch). `takeHere(onAir)` ("Telefona al"; the plate stops the other screen once the
  picture shows here) and `sendHereToTv()` ("TV'ye gönder", stops this device once the television
  has it) are the plate's two actions.
- **Controls**: `controlOnAir(onAir, action, value?)` goes to this device's player when the thing is
  on air here, otherwise `POST /api/control` to that device's id (a desktop showing the television
  stage is not `'tv'`).
- **Favourites**: `useFavorite(channel)`, `toggleFavorite(channel)` (shown at once, said in a toast,
  kept in step with `favorites` events from other screens). There is no reorder endpoint.
- **State**: `useOffline()` (true after 2.5 s without the event stream), `retryConnection()`,
  `toast(text, { lamp? })` (the shell draws the one toast on every screen, player and setup
  included). When this device loses its stream to another screen the shell toasts "Yayın
  televizyona geçti" except on the player screen, which shows that state itself.
- **Copy**: `words` (phone sentences more than one screen says: `placeOf(device)` "televizyonda" /
  "Salon TV ekranında", the plate's lines, `takeHere(kind)` "Telefona al" / "Bilgisayara al",
  `searchHint`, `noResults`), `itemTitle(item)` ("BeIN Spor 1 RAW").
- **Player** (`AppPlayerApi` = the same `PlayerApi`, in `src/app/player/index.ts` by app-player):
  plays on this device only. The shell reports its state on every change and at every `hello`.
- **Shell geometry**: `--status` and `--home` are the safe areas in a browser tab; started from the
  Home Screen (`display-mode: standalone`) they are 54 px and 34 px or the safe area, which keeps
  DESIGN 6.14's positions valid as written: wordmark at 60, plate at 104, band at 124, search at
  368, transport at 676, tab bar 82 high. Fixed layers: sticky search field, transport and tab bar
  (z 10), the status-area cover (20), the toast (30), a sheet (40). List screens put their rows in a
  container with padding `0 12px 0 28px` (text at x 28, buttons 12 from the edge).
- **Home screen install**: icons in `core/icons/` (source `icon.html`, rendered with the bundled
  font); the Apple tags and icons are static in `index.html` (the build rewrites them to hashed
  assets), the manifest is made at start by `core/install.ts`.

Kit (`src/app/ui`, class prefix `ui-`): `Button { kind: solid|outline|line, busy?, disabled? }`,
`TvButton`, `OnTv`, `Lamp { socket? }`, `ChannelMark { name, logo? }` (72 x 72),
`SearchField`, `ChannelRow { channel, groupId?, variantId? }` (name plays here, chevron opens the
versions with their measured figures and the favourite switch), `MovieRow { movie }` (name plays
here, DESIGN 6.14; the Filmler tab's own rows open the film page), `SeriesRow { series }`, `GroupRow { name, meta?, onClick }`, `GroupList { groups, onPick, pinned?,
abroad? }` (countries folded behind "Yurt dışı"), `ListHead`, `ListNote`, `VersionFacts { variant }`,
`Sheet { open, onClose, title }`, `BandSentence { text, action? }`, `RemotePlate`, `RemoteTop`,
`Transport`, `useFitStep(text, steps)` (the name ladder), glyphs (`SearchGlyph`, `StarGlyph`, ...).

## CSS

Plain CSS files imported by the component that uses them. CSS is global inside each build, so every
class starts with its owner's prefix:

| Build | Prefixes |
|---|---|
| TV | shell `tv-`; kit `band`, `plate`, `drum`, `hdr`, `hint`, `cap`, `mark`, `lamp`, `toast` (new kit parts `ui-`); screens `live-`, `player-`, `films-`, `series-`, `search-`, `settings-`, `setup-` |
| Phone/desktop | shell `app-`; kit `ui-`; screens `home-`, `live-`, `search-`, `films-`, `series-`, `player-`, `setup-`, `settings-` |

Tokens: `var(--kadran)` ... `var(--kehribar)`, `var(--ease-out)`, `var(--ease-in)`. TV type widths
are families: `var(--font)`, `--font-semiexpanded`, `--font-expanded`, `--font-condensed`,
`--font-extracondensed` (weights 500 to 900 as DESIGN 3 lists). Phone/desktop: `font-stretch`.

TV rules (check-tv enforces the CSS ones on the built stylesheet):
- Everything is absolutely placed in px on the 1920 x 1080 stage; the shell scales the stage as a
  whole. The `<video>` is not inside the stage: never transform, clip, fade, round or border it or
  an ancestor, and never create another media element.
- Banned: flex/grid `gap`, `display: grid`, `inset`, `aspect-ratio`, `:is()` `:where()` `:has()`,
  `clamp()` `min()` `max()`, `:focus-visible` `:focus-within`, nesting, `font-stretch`, variable
  fonts, `filter`, `backdrop-filter`, `mix-blend-mode`, `box-shadow`, `text-shadow`, `mask`,
  `clip-path`, `position: sticky`, `display: contents`, `@container`, `@layer`, `color-mix()`.
  Transitions, animations and `will-change` only on `transform` and `opacity`.
- JS: language features are polyfilled automatically when Babel can see them; DOM features newer
  than Chromium 53 are not (`append`, `getRootNode`, `ResizeObserver`, `AbortController`,
  `PointerEvent`, ...): guard them. `addEventListener(..., { once: true })` is ignored there
  (Chromium 55): remove listeners yourself. No more than 400 elements and 60 focusables per screen.

## Checks before you hand over

```
npm run typecheck
npm run build -- --out <dir>
npm run check:tv -- --dir <dir> --url http://localhost:<port>/tv    # TV work
node scripts/shot.mjs http://localhost:<port>/tv shot.png --keys "ArrowRight,Enter"
```

`check:tv` fails on: a preview build; script syntax above ES2016 (es-check); banned CSS in the
built TV stylesheet; and with `--url`, a page that throws, draws nothing, exceeds 400 elements or
60 focusables, has other than one `<video>`, or touches the video's geometry. The live check runs
with the **Chromium 53 floor simulated**: about 70 newer built-ins are deleted before the page runs
(`removeWhatChromium53Lacks` in `scripts/e2e/lib.mjs`). Nothing here is a real Chromium 53; CSS
and rendering differences only show on the set.

Behaviour scripts: copy `scripts/e2e/tv-registers.mjs`. `lib.mjs` gives `run`, `launch`,
`openTv(browser, base, { query, floor, shell })` (opens `tvAddress(base, query)`, which carries
`shell=test` so the page registers as the television; `shell: null` opens /tv as a computer's browser
does; floor simulated by default; pass `floor: false` only for
a path that never runs on Chromium 53, such as mpegts.js; it fails at once if the page throws),
`openPhone`, `openDesktop` (each returns `{ page, context, errors, unexpected, exceptions }`:
`exceptions` are uncaught page exceptions, `errors` also holds console errors, including the
browser's "Failed to load resource" line for a logo or poster that answers 404, which the page
survives by design; `unexpected` is `errors` minus such designed answers), `watchPage(page, name)`
for a page a script opens itself, `unexpectedErrors()` over every page of the script,
`guardPictures(context)` (every `/img` request answers 404 in the browser: the demo's picture
proxy would otherwise fetch from the catalogue's real picture hosts; the open helpers install it),
`press(page, "ArrowDown,Enter,Back,Hold:Enter:700,Wait:500")`, `videoState`, `waitForPlaying`,
`api(base, path, { method, body })`, `deviceId`, `waitFor`, `domCounts`, `floorRemoved`, `expect`.
The gates add `gate-lib.mjs` (phone player page, hiding the page, relay counts, `noConsoleErrors`)
and `tv-player-lib.mjs` (player state, picture moves, relay watch). Chrome plays MPEG-TS only
through MSE, so browser tests exercise the TV fallback engine, never the native path; never
reorder engines to make a test pass. Start the demo with outbound traffic refused as well
(`NODE_USE_ENV_PROXY=1 HTTP_PROXY=http://127.0.0.1:9 HTTPS_PROXY=http://127.0.0.1:9
NO_PROXY=127.0.0.1,localhost`), since check-tv and the screenshots are not the only page loaders.
