# web/: how the screens are built

For anyone who changes a Bam screen. Read `DESIGN.md` (the look) and `../docs/api.md` (the
server) first; both are binding. This file says where things live, what you may rely on, and how to
check your work. Interface text is Turkish; code, comments and file names are English. The
repository's `README.md` has the quick start.

## Commands

Run from `web/`. Never run the Vite dev server (`vite`, `vite dev`): its runtime needs a current
browser and the television page only works as the legacy build.

| Command | What it does |
|---|---|
| `npm run build -- --out <dir>` | Both pages into `<dir>` (default `web/dist`, which the server serves). Under 20 s. |
| `npm run build -- --out <dir> --only tv` (or `app`) | One page only. |
| `npm run watch -- --out <dir>` | Same, rebuilt on every change; stale hashed files are removed after each rebuild. |
| `npm run build -- --out <dir> --preview` | TV page as a modern build in seconds, for looking at it in desktop Chrome. Never a deliverable: it does not run on the set and check-tv refuses it. |
| `npm run typecheck` | `tsc` over all of `src`. The build does not type-check, so run this yourself. |
| `node src/app/screens/setup/link.check.mjs` | Table check of the setup page's link field: which account shapes are hidden, which plain lists stay readable, the link pulled out of a pasted message, and every single edit of a hidden link. Run it after changing `maskPlaylistLink`, `playlistLinkIn` or `setup/linkField.ts`. Exit 0 pass, 1 fail. |
| `npm run check:tv -- --dir <dir> [--url http://localhost:<port>/tv] [--keys ...]` | TV gate, see "Checks". Exit 0 pass, 1 fail, 2 called wrongly. |
| `node scripts/shot.mjs <url> <out.png> [--phone\|--desktop\|--size WxH] [--keys "ArrowDown,Enter"] [--wait ms] [--full]` | Screenshot after a key sequence; prints page errors. |
| `node scripts/e2e/tv-registers.mjs --url http://localhost:<port>` | The example behaviour script. PASS/FAIL, exit 0/1. |
| `npm run e2e -- --port <port> [--only g01,g05]` | The 25 behaviour gates (G1 to G11 and the named ones listed in `scripts/e2e/gates.mjs`, dock and kumanda among them; `scripts/e2e/g*.mjs`) one after another against a server already running; starts nothing, exits 1 when a gate fails or cannot run. The full run wants a demo started with `FRESH=1 STRICT=1` (G7 sets it up). |

Demo server (fake provider with a made-up catalogue, `server/dev/demo-catalog.ts`; never a real
provider), from `server/`: `PORT=<port> WEB_DIR=<dir> node dev/demo.ts` (also uses port+1 and
port+2; default port 8790). `FRESH=1` starts
without a playlist (setup screens), `STRICT=1` makes films refuse for 3.5 s after any connection.
`curl -X POST 'localhost:<port+1>/stall?ms=6000'` freezes the live feed, `.../drop` cuts it.

Output layout: `<dir>/tv.html` + `<dir>/assets/tv/**` (one legacy SystemJS bundle, its polyfill
chunk, the lazy engine chunks `mpegts-legacy` and `hls-legacy` (desktop stage only), one
stylesheet, ten font cuts) and `<dir>/index.html` + `<dir>/assets/app/**` (modern
modules, one variable font). The server serves `tv.html` for `/tv` and `/tv/...`, a file when the
path names one (`/assets/` cached for a year), and `index.html` for every other path.

## Installed libraries

Install them with `npm ci` in `web/`: versions are pinned exactly in `package.json` and
`package-lock.json`. Before adding a package that the television page loads, put it through the
legacy build and `check:tv` (see "Checks").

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

## Layout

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
  src/app/screens/<screen>/  today, live (Kanallar and its search), remote, films, series, player, setup, settings
```

Import rules: a screen imports only from its shell
(`../../app` on TV, `../../core` on phone), the kit (`../../ui`), `src/shared` and its own
directory, never from another screen. Each screen's `index.tsx` keeps its export name
(`LiveScreen`, `FilmsScreen`, ...); the shells' `screens.ts` imports exactly those.
`src/tv/player` and `src/app/player` must never import from their shell: the player is created
while the shell module is still loading. Test fixtures are invented and small; never copy names,
lists or picture addresses from a real provider's catalogue into files.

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
  in a wide window. Phone paths: `/` (Bugün), `/kanallar`, `/filmler`, `/diziler`, `/kumanda`, `/ara`,
  `/izle`, `/kurulum`, `/ayarlar` (`PATHS`), params in the query string.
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
| `format.ts` | `decimal` (8,8), `bitrate` (8,8 Mbit/sn), `resolution` (1080p50), `codecName` (H.264), `versionFacts`, `versionCount` (3 sürüm), `versionCountOrSingle`, `counter` (2 / 12), `clock` (21:47), `clockAt`, `runningTime` (1 sa 54 dk), `playhead`, `openedSeconds`, `bufferText` (6 sn buffer), `episodeLabel` (S02 B05), `count` (1.250), `markParts` (DESIGN 6.3), `maskPlaylistLink`, `playlistLinkIn` (the link in a pasted message; both checked by `src/app/screens/setup/link.check.mjs`). Names are shown as received: never tidy them. |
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
- **Focus**: drum screens use our own index model, not Norigin. Each screen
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
- **Player** (`player: PlayerApi`, implemented in `src/tv/player/index.ts`,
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
- **Live screen**: `?group=<id>` opens that group first; `?group=all` adds "Tüm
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

Single instances and hooks: `session`, `player`, `nav`, `video` (the page's one
`<video playsinline>`, outside the React tree; see "The picture's places" below), `useRoute`, `usePlayer`,
`usePlayerProgress`, `useOnAir`, `useSession`, `useStatus`, `reloadStatus()` (after setup), `api`,
`useLoad`, `useServerEvent`, `useFontsReady`.

- **Navigation** (`nav: AppNavigation`): `go(name, params?)` pushes browser history (the back
  gesture works), `replace(name, params?)` (tabs, redirects, typing), `back()`, `up(name, params?)`
  (a back arrow on screen: history back when the parent is the page before, else in place). Screens
  `today`, `live`, `search`, `films`, `series`, `player`, `setup`, `settings`, `remote` with
  `AppScreenParams` (strings, kept in the address). The app opens on `today` (Bugün, `/`); a path the
  router does not know, an old link included, opens Bugün too. Tabs: Bugün, Kanallar, Filmler,
  Diziler; search is Kanallar's (its tab stays marked), and a screen with no tab of its own
  (Ayarlar) keeps the tab it was opened from marked. `player`, `setup` and `remote` (the Kumanda layer) get no shell frame. The header is the wordmark and a 48 x 48 Ayarlar
  button; Ayarlar draws its own top (Geri and the title) instead. `setup` takes `adim` (`baglanti` |
  `televizyon`) to open on one step from settings.
- **Bugün** (`TodayScreen`, `screens/today/`, SPEC 4): the day's events in `[data-slot="today-events"]`
  (empty until they are drawn), each section a `section.today-sec[data-section]`: Şimdi canlı
  (`today-live`, what is on air in the house first) and Az sonra (`today-soon`) as bands
  (`EventBand`, `.today-band[data-event][data-state]`: competition and state on top, the sides on the
  name ladder, the foot's channel words `EventChannelWords` and `EventActions`), then Daha sonra,
  Yarın and Bitenler as time-led rows (`EventRow`, `.today-row`); then the first four favourite
  channels and the source line (`.today-source`). Without a score service (`scores: null`) nothing
  is wrong: no alarm band; a live band says "Başlangıç 20:00", draws no score column, and the
  source line is "Maç saatleri ve kanallar sağlayıcının yayın akışından gelir." With one, scores are
  drawn from `scoreOf(event)` (`EventScore` of shared/types: a match's two numbers, tennis by sets,
  a race's first two and gap; the server fills only matches so far), the source line says so with
  the time of the last score, a match the guide lacks is listed with its likely channels
  (`families` says "Zirve Spor Plus 1–8" for a numbered family), and `.today-say[data-say="noscore"]`
  stands on top while `scores.error` is set. A day with no
  matches opens with `.today-say[data-say="quiet"]`, then five favourites, then Yarın with its date.
  `useTodayRefresh()` asks again while Bugün is shown and the page visible: every 30 s with a live
  event, else every 10 minutes, and at each section edge (30 minutes before a start, a start, a
  stop); a failed answer keeps what is shown and tries again in a minute.
- **An event's sheets** (`ui/EventSheets.tsx`, drawn once by the shell): "Kanal seç" (`PickSheet`,
  `openPick(id)`, `.ui-chpicks[data-pick]` with one `.ui-chpick[data-channel]` per channel) for a
  guessed or unknown channel: the guesses, or for an unknown one the list channels whose guide is
  empty then (`emptyChannelsAt`, from `guide.holes`); "Telefonda aç" or "TV'de aç" there opens it and
  stores it (`chooseChannel`: patched at once, `POST /api/today/<id>/channel`, put back with a toast
  on refusal). The question (`AskSheet`, `.ui-ask`, SPEC 4.8): `openEventHere(title, channel)` plays
  here through `playChannelHereOrHold`, which leaves the player holding the channel when a start
  would end another screen's stream; the sheet then asks, `answerAsk('here' | 'tv' | null)` goes
  ahead (`confirmHeldHere`), sends it to the television, or drops the held start.
- **Kanallar and its search** (`LiveScreen`, `screens/live/`, SPEC 5): `/kanallar` without a group
  and `/ara?q=` are one screen. The shell draws the field (`SearchTop`) and keeps it mounted across
  both, and the screen under it too (one React key, `live`, shared with the group pages), so the
  field keeps its focus (an iPhone its keyboard) and nothing under it reloads. Focusing the field pushes `/ara`, typing replaces
  `q`, leaving it empty and unfocused goes back up to `/kanallar`. Under two characters: Favoriler
  (the household's order; the sub-line is the live event on that channel, else the guide's now,
  `ChannelRow guide onNow`), the hint, then Gruplar (`GroupList pinned onAir`: "Son izlenenler"
  first, the lamp on the group of the channel on air). From two on, `SearchResults`
  (`screens/live/search.tsx`): Maçlar (`findEvents` over `useToday()`, drawn as `FoundEvent`), then
  Kanallar, Filmler, Diziler from `/api/search` (asked 90 ms after the last keystroke), then the
  hint; `.live-search` carries `aria-busy` until both have answered. A group's page
  (`?group=`) is the plain list with its back arrow.
- **The day's events** (`core/today.ts`): `useToday()` keeps one `/api/today` answer for the app,
  asks again when it is a minute old or the catalogue changed, and patches `chosen` from the `today`
  server event (Bugün's refresh is `useTodayRefresh`, above). `findEvents(events, text)` matches folded word prefixes (two letters at least) of
  the sides and the title; there is no table of short club names. `eventName`, `eventLine`,
  `eventSub` ("{lig}, canlı|20:00|gece 02:30|yarın 13:00, {kanal}"; a finished one "{lig}, bitti.
  Tekrarı 23:00, {kanal}."), `eventChannelWords`, `eventChannel` (the household's pick, else the
  guide's channel; none for a guess), `eventOn`, `liveLineOn`; for Bugün `eventTop`, `eventState`,
  `eventTitleLine`, `eventRowName`, `eventRowSub`, `eventChannelSentence`, `dayMonth`. `useChannelOf(id)` reads a channel ahead of the tap
  (kept 5 minutes), so a start on an iPhone happens inside the tap.
- **The on-air strip** (`OnAirStrip`, `screens/player/strip.tsx`, SPEC 2): above the tab bar on
  every page with tabs whenever something is on air, nothing otherwise. `stripKindOf(snapshot,
  onAir)` picks it: this device's own run first (starting, playing, buffering or failed here), else
  what another screen plays. Here: the picture (the page's video, docked over the strip's box), the
  name, the programme or a film's "0:10 / 2:00", the where line ("Telefonda açık", "TV'ye geçiyor"
  during a hand-over, "Duraklatıldı", "Buffer doluyor", "Yeniden bağlanıyor", "Küçük pencerede"),
  Duraklat/Sürdür for a film and × (`player.stop()`, toast "{kanal} kapatıldı" or "{film} durdu,
  kaldığın yer saklandı"); its body ("Görüntüyü büyüt") opens the player. Elsewhere: the mark or the
  poster, "Televizyonda açık", the zap pair for a channel on the television or Duraklat/Sürdür for
  a film there; its body ("Kumandayı aç") opens the Kumanda layer. The shell pads the page by the
  strip (`.app-shell--strip`) and moves the toast 10 above it.
- **The Kumanda layer** (`RemoteScreen` at `/kumanda`, SPEC 6.4): "Küçült", the plate on its band
  (where, mark or poster, name, what it really is, "Telefona al", "Sürüm: {sürüm}" opening the
  versions sheet), now and next, and the key row: [Önceki | Sonraki] Durdur [Yenile] for a channel,
  [10 sn geri | 10 sn ileri] Durdur [Duraklat | Yenile] for a film. Every key is a command to the
  screen that plays (`controlOnAir`); a ten-second move starts from the previous move's target when
  the screen has not reported since. With nothing on air its band says "Şu an açık yayın yok" and
  the keys rest; while this device plays it hands over to the player.
- **The picture's places** (SPEC 3.2): `VideoPlace` (`screens/player/place.tsx`), rendered once by
  the shell, is the only code that places the video. It sets exactly one body class or none:
  `player-on` (the player's stack), `player-on--full` (sideways or a wide window), `video-dock` (the
  strip, 128 x 72 at 16 from the left and 16 above the tab bar), none while nothing plays here and on
  setup and the Kumanda layer. The element is never copied, re-created or moved in the tree, and
  nothing on it or its ancestors may transform, round, clip, fade or frame it (the `dock` gate
  checks all of it). Leaving the player keeps a channel playing in the strip; a film pauses
  (`PlayerScreen`'s cleanup).
- **Sending to the television, one function for every screen**: `openOnTv(target, { device?, quiet? })`
  with `target` = `{ channel, variantId?, remember? }` | `{ movie, position? }` |
  `{ episode, series: { id, name }, season, position? }` | `{ item: PlayItem }`. It posts `/api/play`
  with `device: 'tv'` (or the id given) and this device as `from` (the saved id until registration
  answers), and says the answer in a toast: delivered "{X} televizyonda açılıyor", launched "Bam
  televizyonda açılıyor, {X} birazdan başlar", needsLaunch "TV kapalı. Bam'ı açınca kendiliğinden
  başlar." (the Kumanda layer's band says "{X} hazır. Televizyon kapalı görünüyor. Televizyonu açıp
  Bam'ı başlatınca kendiliğinden açılır." for the 3 minutes the command waits; while this device
  plays, the sheet "Televizyon kapalı görünüyor" asks first, `tvOffStore` and `answerTvOff`), the app gone from the
  television (all three false) "Bam televizyondan silinmiş; yeniden kur." (outcome `failed`, nothing
  waits), failed the server's sentence. A second tap on the same thing returns the same promise. Resolves to
  `{ outcome: 'delivered'|'launched'|'needsLaunch'|'failed', message, response, error }`.
  Draw it with `<TvButton target={...} exact? here?>`: "TV'de aç", "Açılıyor" while asked, lamp + "TV'de
  açık" once the television reports it, or, in a hand-over from this device, once the hand-over
  ends (`exact`: only for that version). `here` (every list row): while this device plays the
  target, lamp + "Telefonda açık" (`OnHere`, class `ui-onhere`) stands in its place; the player's
  "TV'ye gönder" sends it on. `useTvSend()` is the last
  send's phase; `useTv()`, `useTvItem()`, `useTvItemKey()` say what the television has on.
- **Playing here**: `playChannelHere(channel, options?)`, `playMovieHere(movie, position?)`,
  `playEpisodeHere(episode, series, season, position?)` start on this device and open the player.
  Call them straight from the tap handler with nothing awaited first (an iPhone starts video only
  inside a touch). `takeHere(onAir)` ("Telefona al"; the layer stops the other screen once the
  picture shows here) and `sendHereToTv()` ("TV'ye gönder" in the player). Sending what plays here to
  the television is a hand-over (`handoverStore`): this device plays on until the television reports
  that stream playing, then stops; the strip says "TV'ye geçiyor" meanwhile. A live channel is sent
  with `handover: true`: a television that cannot play this device's version may move the channel
  to another one, and this device then plays out what it holds (docs/api.md, rule 2).
- **Controls**: `controlOnAir(onAir, action, value?)` goes to this device's player when the thing is
  on air here, otherwise `POST /api/control` to that device's id (a desktop showing the television
  stage is not `'tv'`).
- **Favourites**: `useFavorite(channel)`, `toggleFavorite(channel)` (shown at once, said in a toast,
  kept in step with `favorites` events from other screens). There is no reorder endpoint.
- **State**: `useOffline()` (true after 2.5 s without the event stream), `retryConnection()`,
  `toast(text, { lamp? })` (the shell draws the one toast on every screen, player and setup
  included: `ToastHost place` puts it 10 above the tab bar, 10 above the strip when one shows,
  above the player's and the Kumanda layer's keys, or 12 above the home area on setup). When this device loses its stream to
  another screen the shell toasts "Yayın televizyona geçti" except on the player screen, which
  shows that state itself.
- **Copy**: `words` (phone sentences more than one screen says: `placeOf(device)` "televizyonda" /
  "Salon TV ekranında", the plate's lines, `takeHere(kind)` "Telefona al" / "Bilgisayara al",
  `openHere(kind)` "Telefonda aç" / "Bilgisayarda aç", `searchPlaceholder`, `channelsHint`,
  `searchHint`, `noResults`), `itemTitle(item)` ("BeIN Spor 1 RAW").
- **Player** (`AppPlayerApi` = the same `PlayerApi`, in `src/app/player/index.ts`):
  plays on this device only. The shell reports its state on every change and at every `hello`.
- **Shell geometry**: `--status` and `--home` are the safe areas in a browser tab; started from the
  Home Screen (`display-mode: standalone`) they are 54 px and 34 px or the safe area, which keeps
  DESIGN 6.14's positions valid as written on a 390 x 844 iPhone: header 54 + 52, tab bar 64 tabs
  on the home area (`--tabs: 64px`, top 746), toast 10 above it; the strip 8 above the tab bar
  (top 650, 88 high), the docked picture at 16, 658. Fixed layers: the key row of the player and
  the Kumanda layer (z 3), the sticky search field (10), the tab bar and the strip's bed (11), the
  strip (12), the docked picture (13), the status-area cover (20), the toast (35), a sheet (40).
  Over 480 wide the column, the tab bar, the strip and the toast are centred (480, the strip 464). List screens put their
  rows in a container with padding `0 12px 0 28px` (text at x 28, buttons 12 from the edge).
- **Home screen install**: icons in `core/icons/` (source `icon.html`, rendered with the bundled
  font); the Apple tags and icons are static in `index.html` (the build rewrites them to hashed
  assets), the manifest is made at start by `core/install.ts`.

Kit (`src/app/ui`, class prefix `ui-`): `Button { kind: solid|outline|line, busy?, disabled? }`,
`TvButton`, `OnTv`, `OnHere`, `Lamp { socket? }`, `ChannelMark { name, logo? }` (72 x 72),
`SearchField`, `ChannelRow { channel, groupId?, variantId?, guide?, onNow? }` (name plays here, chevron opens the
versions with their measured figures and the favourite switch; `guide`: the guide's now as the
sub-line, `onNow`: that line given), `EventActions { event }` (an event's buttons, SPEC 4.3:
"Telefonda aç" and "TV'de aç" for a live one on a sure channel, "TV'de aç" for one starting soon,
lamp + "Telefonda açık" / "TV'de açık" when on air, none for a guessed channel or a later one),
`FoundEvent { event }` (a match in the search results: name, sub-line, actions), `MovieRow { movie }` (name plays
here, DESIGN 6.14; the Filmler tab's own rows open the film page), `SeriesRow { series }`, `GroupRow { name, meta?, onClick }`, `GroupList { groups, onPick, pinned?,
abroad?, onAir? }` (countries folded behind "Yurt dışı"; `pinned`: "Son izlenenler" first; `onAir`: group ids
that carry the lamp), `ListHead { first? }`, `ListNote`, `VersionFacts { variant }`,
`Sheet { open, onClose, title, close? }`, `BandSentence { text, action? }`, `SearchTop`,
`Keys { label, idle? }` with `Key { label, onPress, enabled? }` and `KeyPair` (the key row under the
thumb), `Minimize` ("Küçült"), `VersionSheet` ("Yenile" first, then the versions), `NowNext {
variantId }` (the guide's now and next), `TvOffSheet`, `useFitStep(text, steps)` (the name ladder),
glyphs (`SearchGlyph`, `StarGlyph`, `CloseGlyph`, `MinimizeGlyph`, ...).

## CSS

Plain CSS files imported by the component that uses them. CSS is global inside each build, so every
class starts with the prefix of the part that owns it:

| Build | Prefixes |
|---|---|
| TV | shell `tv-`; kit `band`, `plate`, `drum`, `hdr`, `hint`, `cap`, `mark`, `lamp`, `toast` (new kit parts `ui-`); screens `live-`, `player-`, `films-`, `series-`, `search-`, `settings-`, `setup-` |
| Phone/desktop | shell `app-`; kit `ui-`; screens `today-`, `live-` (Kanallar and its search: `live-search`, `live-hint`, `live-pad`), `remote-` (the Kumanda layer), `film-` and `lib-` (Filmler and the shared library lists), `series-`, `player-` (the on-air strip: `strip-`), `setup-`, `settings-` |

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

## Checks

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
The gates add `gate-lib.mjs` (phone player page, `toKumanda` through the strip, `toSearch` on
Kanallar, `toTabs`, hiding the page, relay counts, `noConsoleErrors`, and the phone audit of SPEC
12: `standalone(page)` for an installed app's insets, `audited(page, where, { cutAllowed })`)
and `tv-player-lib.mjs` (player state, picture moves, relay watch). Chrome plays MPEG-TS only
through MSE, so browser tests exercise the TV fallback engine, never the native path; never
reorder engines to make a test pass. Start the demo with outbound traffic refused as well
(`NODE_USE_ENV_PROXY=1 HTTP_PROXY=http://127.0.0.1:9 HTTPS_PROXY=http://127.0.0.1:9
NO_PROXY=127.0.0.1,localhost`), since check-tv and the screenshots are not the only page loaders.
