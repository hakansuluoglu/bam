# Bam

Bam is a home IPTV relay. It comes with an LG webOS television app and a phone page that also works
as a remote. It was built for one household and one provider connection.

![The television's live screen, running on the demo's made-up catalogue](docs/screenshots/tv-live.png)

## What it is

You paste your own playlist link (an Xtream-style account or a plain M3U list) into a setup page
once. From then on Bam holds the provider connection and shares it between the screens of one home:

- an LG webOS television, through a small installed app;
- phones and computers, in the browser (it can be added to an iPhone's Home Screen);
- a voice assistant or home automation, through a small HTTP API.

The server is one Node program with no npm dependencies. The screens are one web project with two
pages: a television page and a phone and desktop page.

## What it is not

- **It ships no channels and no content.** There is no real channel list, guide, stream address or
  provider account in this repository; the tests and the demo use a made-up channel list. Bam only
  relays a playlist that you already have the right to use.
- It is not a service for several households, and it has no accounts or sign-in.
- It is not an app-store app. The television app is installed through LG's Developer Mode.
- It does not record, and it has no catch-up or profiles.
- It does not get you around your provider's connection limit. It shares the connections the account
  allows: the newest deliberate play wins, and automatic retries never take over.

## How it works

- **`server/`** runs on an always-on machine at home; the author uses a Raspberry Pi 5. It needs
  Node 24, which runs the TypeScript directly, and keeps everything it knows as JSON files in
  `DATA_DIR`. There is no database.
- **Catalogue.** The server fetches the catalogue when the link is entered and twice a day after
  that. It tidies names and folds the quality variants of a channel (HD, FHD, UHD, RAW ...) into one
  channel with versions.
- **Provider connection.** Only the server talks to the provider; screens play from the server.
  - Live: one connection feeds a rolling buffer that every screen watching that channel is served
    from. After a drop it reconnects and usually carries on at the exact packet where it stopped.
  - Films: one connection reads ahead into a copy on disk, so seeking does not open a second
    connection.
  - The server takes as many connections as the account reports, and hands them out by the rule
    above.
- **Formats.** The television gets MPEG-TS. Safari and iPhone get fMP4 HLS made by ffmpeg (an
  interlaced picture is redrawn for them). Desktop Chrome and Firefox use hls.js or mpegts.js.
- **`web/` `/tv`** is the television page: React, built down to the oldest webOS engine (Chromium
  53) and driven with the remote's arrow keys.
- **`web/` `/`** is the phone and desktop page. On a phone it is also the television's remote.
- **Control.** Every screen keeps an event stream open to the server. A play command for a
  television whose app is closed waits for it, and the server can start the app itself.
- **`tv/webos/shell`** is the installed television app. It only finds the server and loads `/tv`
  from it, so the app never needs reinstalling when the screens change.
- **Install.** The setup page installs the app on the television through Developer Mode. The server
  renews the 1000-hour Developer Mode session once a day.
- **API.** The HTTP API is in [docs/api.md](docs/api.md). A voice assistant needs only
  `POST /api/play`.

## Requirements

| What | For |
|---|---|
| Node 24 or newer | everything (the server runs TypeScript by type stripping) |
| ffmpeg and ffprobe | the demo; in real use, phones (HLS), interlaced channels and measuring versions |
| Google Chrome, installed | the behaviour gates, `check:tv` and screenshots (`playwright-core` drives your installed Chrome and downloads no browser) |
| LG's `@webos-tools/cli` (`ares-*`) | installing the television app; the Docker image in `deploy/` includes it |
| An LG webOS television with Developer Mode and an LG developer account | the television app |
| Docker with the compose plugin, rsync and key-based ssh | only for the Raspberry Pi route in `deploy/` |

## Try it with the demo

The demo is the whole server running against a stand-in provider with a made-up catalogue (339
channels, 96 films, 40 series). Channels show a moving test picture, and every film is the same
two-minute test film. No real provider is contacted. Run from the repository root:

```
cd web
npm ci
npm run build
cd ../server
npm run demo
```

Then open http://localhost:8790 for the phone and desktop page, and
http://localhost:8790/tv?shell=test for the television page. `shell=test` makes the page count as
the television, as it does when LG's app opens it, so it is the screen that the phone's remote
(the strip above the tabs and its Kumanda layer) and `POST /api/play` with `"device":"tv"` control. Plain `/tv` in a desktop browser counts
as a computer ("Bilgisayar"): a play request for the television then plays nothing and answers that
it will start when the Bam app opens.

The first start is slower (11 s on the machine this README was written on) while ffmpeg makes the
test film; later starts reuse it from `server/dev/.cache/`, which git ignores. A desktop window
1100 px or wider shows the television stage; narrow the window, or use `/?layout=phone`, for the
phone layout.

Half of the demo films are marked as MKV files, to show the television-only path: on a computer or
a phone they say "Bu film yalnızca televizyonda açılır" (this film opens only on the television).
Pick another film there, or play it on the television page.

| Setting | Effect |
|---|---|
| `PORT=8800 npm run demo` | another port. The demo also takes the next two (here 8801 for the knobs below, 8802 for the stand-in provider). |
| `FRESH=1 npm run demo` | starts without a playlist link, so you can try the setup page. The link to paste is printed at start. |
| `STRICT=1 npm run demo` | the stand-in provider refuses a film for 3.5 s after any connection closed, as some single-connection panels do |
| `curl -X POST 'localhost:8791/stall?ms=6000'` | freezes the live feed for 6 s (the knobs listen on the demo's port + 1) |
| `curl -X POST localhost:8791/drop` | cuts the provider connection, to watch the reconnect |

![The phone page, on the same demo](docs/screenshots/phone.png)

## Development

Product text is Turkish. Code, comments and commit messages are English. `web/ARCHITECTURE.md`
describes the screens' code and `web/DESIGN.md` the look. Do not use the Vite dev server: the
television page only works as the legacy build.

Server tests (166 tests, about a minute; they start their own stand-in provider):

```
cd server
npm test
```

Web checks. The build does not type-check, so run both:

```
cd web
npm run typecheck
npm run build
node src/app/screens/setup/link.check.mjs
```

Behaviour gates (13 scripts in headless Chrome, about 5 minutes). Start a fresh demo in one terminal:

```
cd server
FRESH=1 STRICT=1 PORT=8880 npm run demo
```

Then, in a second terminal:

```
cd web
npm run e2e -- --port 8880
npm run check:tv -- --dir dist --url http://localhost:8880/tv
```

The gates need a demo started with `FRESH=1 STRICT=1`, because the setup gate brings the catalogue
in. Restart the demo before each full run. `check:tv` checks that the television build is fit for
Chromium 53: ES2016 syntax, banned CSS, and with `--url` the live page under a simulated Chromium 53.
Nothing in this repository is a real Chromium 53; rendering differences only show on a set.

The demo's catalogue names no picture or stream address outside the machine, and the demo never
fetches pictures. To make sure its server cannot reach out anyway, start it with outbound traffic
refused (these settings cover the Node server, not Chrome):

```
NODE_USE_ENV_PROXY=1 HTTP_PROXY=http://127.0.0.1:9 HTTPS_PROXY=http://127.0.0.1:9 NO_PROXY=127.0.0.1,localhost FRESH=1 STRICT=1 PORT=8880 npm run demo
```

Like the real server, the demo's main port listens on every network interface, so other devices at
home can open it too.

A screenshot after a few remote keys:

```
cd web
node scripts/shot.mjs "http://localhost:8790/tv?shell=test" tv.png --keys "ArrowRight,ArrowDown"
```

`npm ci` in `web/` warns that `core-js` and `fsevents` have install scripts not covered by
`allowScripts`. The build works without them.

## Running it at home

### Plain Node

On the machine that will run Bam, build the screens once (`cd web && npm ci && npm run build`), then:

```
cd server
ADDRESSES=http://192.168.1.10:8780 npm start
```

Use your server's own address in place of 192.168.1.10 (an example). Then open
`http://<server-address>:8780` on a phone at home and paste your playlist link. The link stays on
the server, in `server/data/` by default. No endpoint returns the link itself.

In the router, reserve fixed addresses for the server and the television. The television app has
the server's address built in, and the server finds the television by its address.

| Setting | Meaning |
|---|---|
| `PORT` | port to listen on (default 8780) |
| `HOST` | address to bind (default 0.0.0.0, every interface) |
| `DATA_DIR` | where the link, catalogue, state, film copy and cached pictures are kept (default `server/data`) |
| `WEB_DIR` | the built screens (default `web/dist`) |
| `ADDRESSES` | how devices at home reach the server, comma separated. It is used for the television's QR code and built into the television app. |
| `ALLOWED_HOSTS` | extra host names the server answers to, when a private domain sits in front of it. Home addresses, `.local`, `.lan`, `.home.arpa` and `.ts.net` names need no entry. |
| `SOURCE` | a playlist link to use on first start, when none is saved yet |
| `VOD_CACHE_MAX_GB` | how much of a playing film is kept on disk at most (default 16) |
| `SCORES` | a score and fixture service for Bugün; unset: none, and the day comes from the provider's guide alone. `espn` reads ESPN's public scoreboards: no key, not an official feed of any league, and it may stop working (docs/api.md, "The score service"). With Docker: `BAM_SCORES=espn` in `~/bam/.env`. |
| `WEBOS_TOOLS` | folder with LG's `ares-*` commands, when they are not on the PATH |
| `FFMPEG` | the ffmpeg to use (default `ffmpeg`; ffprobe is looked for next to it) |
| `HLS_DIR`, `VOD_DIR` | where phone HLS segments (default: a temporary folder) and the film copy (default `DATA_DIR/vod`) go |
| `APP_NAME` | the television app's name in play answers (default `Bam`) |

### Docker on a Raspberry Pi

`deploy/pi.sh [ssh-host]` is the author's own deploy script. It was not run while this README was
written, because it needs a real host. The comments at its top list what it needs and what it
creates. In short:

- it builds `web/` on your machine and copies the source to `~/bam/app` on the host;
- it writes the host's first home-network address into `~/bam/.env`;
- it builds and starts the container with `deploy/docker-compose.yml`, on port 8780, keeping its
  state in `~/bam/data`.

The default host `pi` is the author's ssh alias; pass your own. The image (`deploy/Dockerfile`, build
context the repository root) includes ffmpeg and LG's tools. The container runs as uid 1000, so
`~/bam/data` must be writable by that uid.

### Away from home

Use a VPN into your home network, such as a tailnet. Never forward port 8780 on the router.

## The television (LG webOS)

1. At the television, once: install LG's "Developer Mode" app from the LG store and sign in with an
   LG developer account. Switch "Dev Mode Status" on (the television restarts), then switch
   "Key Server" on. The app now shows the television's address and a six-character passphrase.
2. On the phone's setup page, enter that address and passphrase. The server builds the app with its
   own address inside, installs it and starts it. From then on it renews the Developer Mode session
   every day.

The server needs LG's `ares-*` tools for this. The Docker image has them. For a plain Node install,
put `@webos-tools/cli` on the PATH or point `WEBOS_TOOLS` at it. Without them the setup page says
the server cannot install. Neither the install nor a real packing was run while this README was
written.

To pack the app by hand and install it yourself with LG's tools:

```
tv/webos/build.sh http://192.168.1.10:8780
```

- Give the server's address (an example here), or several; the app tries them in order. With no
  address the script stops with a usage line.
- The address goes into `build/server.js`. The package lands in
  `tv/webos/out/tv.bam.app_0.1.0_all.ipk` (the version comes from `tv/webos/shell/appinfo.json`).
- The script fetches LG's packer with `npx` (`@webos-tools/cli@3.2.6`) unless `ARES_PACKAGE` names an
  `ares-package` command you already have.
- Installing the `.ipk` is up to LG's CLI: register the set with `ares-setup-device`, then
  `ares-install`. See LG's CLI guide: https://webostv.developer.lge.com/develop/tools/cli-dev-guide.
  This route was checked only with a stand-in for `ares-package`.

LG turns Developer Mode off when the session runs out, after some firmware updates, or when the same
LG account turns it on at another set, and the app goes with it. Bam then reports the app as gone,
and the install has to be repeated from the setup page. The app id is `tv.bam.app`; a fork that
installs next to it should change it in `tv/webos/shell/appinfo.json` and `server/src/tv/webos.ts`.

Other televisions can open `http://<server-address>:8780/tv` in their browser, but only LG webOS is
supported.

## Voice assistants and home automation

```
curl -s -X POST http://localhost:8790/api/play -H 'content-type: application/json' -d '{"query":"trt 1","device":"tv"}'
```

On the demo, keep http://localhost:8790/tv?shell=test open: that page is the television there.
The query is what the person said, unchanged. Every answer carries `say`, a ready Turkish sentence
to speak. The flags `delivered`, `launched` and `needsLaunch` say whether the television had the app
open, whether the server started it, or whether someone has to switch the set on. A 409 asks which
of several channels was meant. [docs/voice-assistant.md](docs/voice-assistant.md) is the short
guide for an assistant; [docs/api.md](docs/api.md) has every field.

## Security

- There is no sign-in, by design. Anyone who can reach port 8780 can watch, control the television
  and change the playlist link. Run Bam only on the home network or a private VPN.
- The server refuses requests from other websites' pages (`Origin`, `Referer`, `Sec-Fetch-Site`) and
  host names a home device would not use. Only this server's own screens can take the connection
  from another screen. Details are at the top of [docs/api.md](docs/api.md).
- The playlist link is kept only in `DATA_DIR`, and no endpoint returns it. `GET /api/status` shows
  only the provider's host and the first letters of the account name.
- Outbound, the server contacts:
  - your provider;
  - the picture hosts your catalogue names;
  - the home network, when it looks for or talks to the television;
  - LG's address for renewing Developer Mode, once a day after a television was installed.

## Language and region

The interface is Turkish only, and so are the voice answers. Name tidying follows Turkish provider
habits: the home country is Turkey, prefixes such as `TR:` and `YEREL |` are dropped, and spoken
Turkish numbers are understood. To adapt it to another country, start with
`server/src/catalog/display.ts` (prefixes, home country, group names) and
`server/src/catalog/resolve.ts` (spoken numbers and words).

A few words you will meet in the code and the docs:

| Word | Meaning |
|---|---|
| Canlı, Filmler, Diziler, Ara, Ayarlar | Live, Films, Series, Search, Settings |
| Bugün, Kanallar | Today (the page the phone opens on), Channels (the phone's tabs with Filmler and Diziler) |
| Kumanda | Remote (on the phone: the layer a tap on the on-air strip opens while another screen plays) |
| Tamam, Geri | OK, Back (remote keys) |
| kurulum | setup |
| sürüm | version (of a channel) |
| kadran, bant, fildisi, murekkep, satir, sis, kehribar | the colour tokens of `web/DESIGN.md` section 2 and `web/src/shared/tokens.css` (`--kadran` ...), spelled without Turkish letters (fildişi, mürekkep, satır): background, the focus band, the plate, text on the plate, row text, secondary text, the on-air lamp |

## Project layout

| Folder | What is in it |
|---|---|
| `server/` | the server (`src/`), its tests (`test/`, with a made-up channel list in `test/fixtures/`) and the demo (`dev/`) |
| `web/` | both pages (`src/tv`, `src/app`, `src/shared`), the build, `check:tv` and the behaviour scripts (`scripts/`) |
| `tv/webos/` | the installed television app (`shell/`), its icon source (`art/`) and `build.sh` |
| `deploy/` | Dockerfile, compose file and the Raspberry Pi deploy script |
| `docs/` | `api.md`, `voice-assistant.md`, and `research/` (notes written before the code; see its README) |
| `design/final/` | the reference mockups `web/DESIGN.md` points to, as HTML and PNG |
| `tools/` | a small screenshot helper for the mockups and the television icon |

## Status and limits

Verified by automation in this repository: the server tests, the 13 behaviour gates in headless
Chrome against the stand-in provider, and `check:tv` (ES2016 syntax and a simulated Chromium 53).

Verified on real devices, by the author at home:

- one LG webOS television: the install through Developer Mode, playback, a voice-style play request
  (`POST /api/play`), and the server launching the closed app;
- one real provider.

Phone and desktop: checked only in browsers.

Not verified on real devices:

- the LG Magic Remote (pointer mode);
- iPhone Safari on a real phone (live HLS, the Home Screen app);
- using a real phone as the television's remote;
- use away from home over a VPN.

Also not verified:

- other television brands and other webOS versions;
- Android phones;
- an account that allows more than one connection (one connection is the design centre);
- plain M3U playlists from real providers;
- catalogues that are not Turkish.

The programme guide is empty for most channels: Bam shows only what the provider supplies.

The notes in `web/DESIGN.md` section 12 and in `docs/research/` were written before the app first ran
on a television. Where they say nothing was tested on a set, read them with this section.

## Licence

No licence has been chosen yet. Until a `LICENSE` file is added, the code is not licensed for reuse.

Third-party parts:

- The Archivo fonts in `web/src/shared/fonts/` are under the SIL Open Font License
  (`web/src/shared/fonts/OFL.txt`).
- The packages in `web/package.json` are installed by `npm ci`, not kept here. The ones the pages
  use are bundled only into the built `web/dist`, which is not committed: React, the spatial
  navigation packages, `@tanstack/react-virtual`, `qrcode-generator` and core-js (the television
  build's polyfills, through `@vitejs/plugin-legacy`) are under MIT, and hls.js and mpegts.js under
  Apache-2.0.
- LG's `@webos-tools/cli` is fetched from npm by the Docker build and by `tv/webos/build.sh`; it is
  not part of this repository.

## Türkçe özet

Bam, bir evin IPTV bağlantısını televizyon, telefon ve bilgisayar arasında paylaştıran bir ev
sunucusudur. İçinde kanal listesi ya da içerik yoktur; kullanma hakkınız olan oynatma listesinin
bağlantısını bir kez kurulum sayfasına yapıştırırsınız. Uygulama LG webOS televizyona kurulum
sayfasından, Developer Mode ile yüklenir. Telefon kumanda olur, sesli asistan da `/api/play` ile
kanal açar. Sunucuda oturum açma yoktur; yalnızca ev ağında ya da VPN üzerinden kullanın. Arayüz
Türkçedir.
