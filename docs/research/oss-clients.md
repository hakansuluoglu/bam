# oss-clients: what exists, what to reuse, and what "best in class" means in late 2026

Research date: 2026-12-23. Star counts, licences, last-push dates and release tags were read from the public GitHub API on that day; file contents were read from the default branch at HEAD. GitHub URLs below are the browser equivalents of what was read. No provider, stream or playlist was contacted.

Method limits (read first):
- Reddit could not be opened from this environment (search and fetch both refused), so user sentiment comes from App Store listings, vendor pages, the LG developer forum and GitHub issues written by end users. Where a claim rests on a search-result summary rather than an opened page it is marked SECONDARY.
- "webOS 25" is OS version 10.x (Chromium 120) and "webOS 26" is OS version 11.x (Chromium 132) in the sources below.

---

## 0. The three findings that change the design

**F1. On webOS 26, direct MPEG-TS playback breaks accounts limited to one connection. Ours is limited to one.**
The native pipeline opens one or two extra HTTP requests to a `.ts` URL to read its duration; a one-connection panel then drops the player's own request, so the stream "never starts, or plays for a few seconds and then ends". webOS 25 and earlier do not do this. `com.webos.media/load` does not avoid it.
- Root-cause report with a logging proxy, LG OLED77C5 on webOS 11.2.0, 2026-12-03: https://github.com/lennylxx/webos-iptv-player/issues/124
- Maintainer's write-up and workaround: declare the source as `video/mp2t;mediaOption=%7B%22mediaTransportType%22%3A%22PLEX%22%7D` (must be URL-encoded), which skips the duration read: https://github.com/lennylxx/webos-iptv-player/blob/main/docs/mpeg-ts.md
- The same report says a proxy that answered the probe requests from bytes it already had made native playback of the same 4K channel continuous. A Pi relay that holds the single upstream connection is therefore a second, version-independent fix.
- Independent user reports of the same symptom ("play 1-2 seconds, then freeze") on webOS 26 in other apps: LG developer forum, 2026-08-28, no LG technical answer: https://forum.webostv.developer.lge.com/t/bug-report-live-iptv-streams-freeze-after-1-2-seconds-on-webos-26/28360 and https://github.com/lennylxx/webos-iptv-player/issues/67 (2026-09-14).

**F2. On webOS, the native `<video>` pipeline is the right default; MSE players (hls.js, mpegts.js, Shaka) are the fallback, not the base.**
Measured on a 2025 OLED (webOS 10.3.1): native and hls.js both use hardware decode; native costs about 10% system CPU and 2.9 MB JS heap at 1080p, hls.js about 14% and 26 MB; 4K Dolby Vision + Atmos plays only on native because `MediaCapabilities.decodingInfo()` reports it unsupported for MSE; for MPEG-TS HLS, hls.js transmuxes every segment in JS and "at high bitrate the SoC may not keep up". Native has its own defects (wrong audio rendition among same-language tracks). Source: https://github.com/lennylxx/webos-iptv-player/blob/main/docs/native-vs-hls.js.md
Counter-evidence worth keeping: on a 2021 webOS 6.5 TV a clean 4K50 HEVC channel was "jerky" on the system player and smooth through Shaka/mpegts.js, and mpegts.js used about 250 MB at 4K: https://github.com/lennylxx/webos-iptv-player/issues/96. So the fallback must exist and be selectable per channel.

**F3. Buffer control is version-specific.** The `bufferControl` `mediaOption` changes native buffering only up to webOS 22 (Chromium 87 and lower); from webOS 23 LG's `adaptive-ng` demuxer manages buffering itself and ignores it (tested with no effect on webOS 25). Same thread: https://github.com/lennylxx/webos-iptv-player/issues/96. This is why Smart IPTV style "buffer size" settings do little on recent TVs.

---

## 1. Open-source projects: stack, licence, health

### 1a. Native LG webOS IPTV apps (the most relevant group)

| Project | Stack | Licence | Health on 2026-12-23 | Xtream | webOS floor |
|---|---|---|---|---|---|
| [lennylxx/webos-iptv-player](https://github.com/lennylxx/webos-iptv-player) | Vanilla TypeScript, no UI framework, esbuild target `chrome53`, bundled webOS JS service (ES5 for Node 0.12) | Apache-2.0 | 204 stars, 60 forks, created 2026-03-28, v1.20.0 on 2026-12-12 (a release about every two weeks), about 740 commits of which 700 by one maintainer, IPK attached to every release plus a Homebrew Channel repository | Yes (live, VOD, series, catch-up) | webOS 4.0 (Chromium 53) through webOS 26 |
| [ohmybahgosh/TiviBro](https://github.com/ohmybahgosh/TiviBro) | Plain JavaScript without transpiling (must parse on Chromium 53), ES5 helper service, bundled FFmpeg 7.1.1 in the helper, patched hls.js 1.5.20 and mpegts.js 1.8.0, Kotlin Android phone app | MIT | 61 stars, created 2026-10-26, 1,911 commits by one author in eight weeks, tag `v0.6.0-alpha.366` on 2026-12-23 (three alpha releases that day) | Yes, plus Stalker | webOS 4 through 26, main target webOS 25 |
| [4gray/iptvnator `apps/tv`](https://github.com/4gray/iptvnator/blob/master/apps/tv/README.md) | Preact + Vite client shared by webOS and Tizen, webOS "provider service" bundled for Node 8 | MIT | Part of IPTVnator (8,165 stars, v0.26.0 on 2026-12-10); the TV edition is labelled experimental | Yes, plus Stalker | "LG webOS 5.x / Chromium 68: compatibility target"; "Later LG webOS versions: hardware testing pending"; "webOS 4.x and earlier: below the current compatibility target" |
| [miguelglopes/iptv](https://github.com/miguelglopes/iptv) | Rust server (axum, tokio, reqwest) + vanilla JS UI with no build step; the same `app/` folder is served by the server and packaged as the IPK | PolyForm Noncommercial 1.0.0 ([LICENSE](https://github.com/miguelglopes/iptv/blob/main/LICENSE)) | 1 star, v1.0.0 on 2026-05-17, last push 2026-05-18, one author | Yes (server side) | Not stated |
| [sharktie/lg-iptv](https://github.com/sharktie/lg-iptv) | JavaScript | No licence file detected by GitHub (all rights reserved by default) | 97 stars, v1.0.36 on 2026-12-20 | Yes | Not checked |
| [ZUI-WebOS/ZUI-IPTV-Player](https://github.com/ZUI-WebOS/ZUI-IPTV-Player) | React 18, Tailwind 3, Zustand, `@noriginmedia/norigin-spatial-navigation`, hls.js | MIT | 24 stars, v1.0.1 on 2026-09-21 | Yes | Not checked |
| [yavuzKomecoglu/hls-stream-player](https://github.com/yavuzKomecoglu/hls-stream-player) | Swift for macOS plus separate webOS and Tizen packages | MIT | 17 stars, v1.2.1 on 2026-12-21 | Yes | "webOS 4.x / 2018 and newer" |
| [silirim/VodMax](https://github.com/silirim/VodMax) | Go server + browser UI + Android (Media3) + LG webOS IPK | AGPL-3.0 | 89 stars, created 2026-10-29, `v0.6.26-beta.2` on 2026-12-22 | Yes | "webOS 22+ recommended" |
| [Knikt/APL-TV](https://github.com/Knikt/APL-TV) | JavaScript, Samsung/LG/Android TV/phones/desktop | PolyForm Strict 1.0.0 ([LICENSE](https://github.com/Knikt/APL-TV/blob/main/LICENSE)), not open source | 134 stars, v2.5.0 on 2026-12-23 | Yes | Not checked |

What each one teaches:

**lennylxx/webos-iptv-player** is the best-documented webOS player and the main knowledge donor.
- Playback is native: "the stream goes straight to the TV's decoder, so HDR10, HLG, Dolby Vision, and Dolby Atmos pass through untouched"; MPEG-TS plays through `<source type="video/mp2t">`; hls.js, mpegts.js and Shaka are dev dependencies used for the desktop preview and for specific DASH/DRM paths ([README](https://github.com/lennylxx/webos-iptv-player/blob/main/README.md), [package.json](https://github.com/lennylxx/webos-iptv-player/blob/main/package.json)).
- It reads `user_info.max_connections` from the Xtream panel and switches transport when it is 1 ([docs/mpeg-ts.md](https://github.com/lennylxx/webos-iptv-player/blob/main/docs/mpeg-ts.md)).
- It has "Automatic playback recovery: detect streams that fail to start or stall, reload transient failures with capped backoff, and either keep retrying (Unlimited) or stop on the channel with an error", added after a user on a single-connection account asked for it ([issue 111](https://github.com/lennylxx/webos-iptv-player/issues/111)).
- Phone setup and phone remote exist, but they are hosted by a JS service on the TV itself, and "the server listens only while the app is in the foreground" ([docs/lan-service.md](https://github.com/lennylxx/webos-iptv-player/blob/main/docs/lan-service.md)). That cannot serve "play this when the app is not open".
- Its compatibility discipline is worth copying exactly: `browserslist: ["chrome 53"]`, `eslint-plugin-compat`, `stylelint-no-unsupported-browser-features`, esbuild `chrome53`, a Chromium 53 simulation in Playwright, and a rule that modern and legacy CSS selectors never share a rule because Chromium 53 drops the whole rule ([AGENTS.md](https://github.com/lennylxx/webos-iptv-player/blob/main/AGENTS.md)).
- Known weak spots from its own tracker: out-of-memory restarts on a 1.5 GB webOS 4.10 TV ([issue 136](https://github.com/lennylxx/webos-iptv-player/issues/136), open), and earlier crashes on very large Xtream catalogs ([issue 64](https://github.com/lennylxx/webos-iptv-player/issues/64), [issue 65](https://github.com/lennylxx/webos-iptv-player/issues/65), both closed).
- Platform limits it documents, each with an LG source: no recording API, one active media element (no true multiview), `playbackRate` has no effect on live/HLS, no per-app audio delay, no refresh-rate control (the TV matches frame rate itself), no `backdrop-filter` on webOS 4 and 5, embedded MKV subtitles not officially supported ([docs/unsupported-features.md](https://github.com/lennylxx/webos-iptv-player/blob/main/docs/unsupported-features.md)).

**TiviBro** is the most feature-complete and the least stable.
- It already solves "open the app onto a channel from outside": launch params `{"open":{"action":"channel","name":"..."}}`, a `tivibro://channel?name=...` deep link via `contentTarget`, working "when TiviBro is closed (it starts and opens it once the channels are in) and when it's already running" ([docs/LAUNCH-API.md](https://github.com/ohmybahgosh/TiviBro/blob/main/docs/LAUNCH-API.md)).
- Its helper service keeps running "also when TiviBro is closed", listens on TCP 47810 and UDP 47810 and is revived by a persistent webOS activity within five minutes ([docs/wiki/Phone-app-protocol.md](https://github.com/ohmybahgosh/TiviBro/blob/main/docs/wiki/Phone-app-protocol.md)).
- It plays through hls.js and mpegts.js (patched) as well as native, and ships FFmpeg in the helper for audio conversion ([README](https://github.com/ohmybahgosh/TiviBro/blob/main/README.md)).
- Useful field note on single-session providers: opening a VOD entry URL twice (once for video, once for subtitles) created conflicting provider sessions and a playback error about every 34 seconds; sharing one resolved URL fixed it ([docs/mkv-buffering-investigation.md](https://github.com/ohmybahgosh/TiviBro/blob/main/docs/mkv-buffering-investigation.md)).
- Its per-version table matches lennylxx's: webOS 4.x Chromium 53 / Node 0.12, 5.x Chromium 68 / Node 8.12, 6.x Chromium 79, 22 Chromium 87, 23 Chromium 94, 24 Chromium 108, 25 Chromium 120, 26 Chromium 132 with `requiredACG` needed ([docs/COMPATIBILITY.md](https://github.com/ohmybahgosh/TiviBro/blob/main/docs/COMPATIBILITY.md)).
- Several headline features need a rooted TV (USB recording, DTS decoders, update install); the phone app is Android only.
- Stability signal: the tracker reached issue 508 in eight weeks, and the 30 most recent entries on 2026-12-23 are almost all in-app reports titled "... won't play" or "TiviBro closed unexpectedly" (https://github.com/ohmybahgosh/TiviBro/issues). That is an alpha with a good problem-reporting button, not a base to build on.

**Version differences across webOS 4.x to 26, as recorded by these projects**

| webOS | Chromium | Node for JS services | What changes for a player | Source |
|---|---|---|---|---|
| 4.x (2018-19) | 53 | 0.12.2 | No `async`/`await` without transpiling, no flex `gap`, no `backdrop-filter`; a 1.5 GB set restarts the app for memory; IPTVnator TV does not support it | lennylxx README, issue 136; IPTVnator `apps/tv/README.md` |
| 5.0 (2020) | 68 | 8.12.0 | No `backdrop-filter`, no flex `gap`; IPTVnator TV's validated target | same |
| 6.0 (2021) | 79 | 8.12.0 | Native HLS starts at 3 s buffered, rebuffers at 1 s; 20 MiB download queue is about 4 s of 40 Mbit/s 4K; `bufferControl` helps | issue 96 |
| 22 (2022) | 87 | 12.21.0 | Last version where `bufferControl` has an effect | issue 96 |
| 23 (2023) | 94 | 12.22.2 | `adaptive-ng` demuxer manages buffering itself | issue 96 |
| 24 (2024) | 108 | 16.19.1 | as 23 | lennylxx README |
| 25 (2025) | 120 | 16.20.2 | `bufferControl` tested with no effect; MSE cannot decode 4K Dolby Vision + Atmos, native can | issue 96; native-vs-hls.js.md |
| 26 (2026) | 132 | 20.12.2 | Native TS duration read opens extra connections (F1); `requiredACG` must be declared in `appinfo.json` | docs/mpeg-ts.md; TiviBro COMPATIBILITY.md |

On every version: one active media element, no recording API, no refresh-rate control, `playbackRate` ignored for live ([unsupported-features](https://github.com/lennylxx/webos-iptv-player/blob/main/docs/unsupported-features.md)).

**miguelglopes/iptv** is the closest architectural twin of what we want: one server that owns catalog, EPG and stream proxying, and a thin UI that is both a web page and the webOS app. Clients "just fetch JSON from `/api/*`, render the list, and point a `<video>` at `/play/<channel>.m3u8`", upstream credentials never reach the client, and variants are ranked "RAW > 4K > FHD > HD > SD" ([README](https://github.com/miguelglopes/iptv/blob/main/README.md), [docs/architecture.md](https://github.com/miguelglopes/iptv/blob/main/docs/architecture.md)). webOS quirks recorded there: `max-activated-media-players=1` (racing two sources hangs the renderer, so failover must be sequential); HLS MIME `application/x-mpegURL` works and `application/vnd.apple.mpegurl` fails; plain `video.src = url` works for `.m3u8` and `.ts`.

### 1a-bis. Samsung Tizen

| Project | Stack | Licence | Health | Notes |
|---|---|---|---|---|
| [4gray/iptvnator `apps/tv`](https://github.com/4gray/iptvnator/blob/master/apps/tv/README.md) | Same Preact client packaged as `.wgt` | MIT | Experimental; "Tizen 5.5+", community-tested on a 2023 Q60C with Tizen 9.0 | Stalker on Samsung needs the home backend because the Tizen web runtime cannot send the required cookie and User-Agent |
| [shayanline/OpenIPTV](https://github.com/shayanline/OpenIPTV) | TypeScript, Tizen + Android TV, browser demo | MIT | 22 stars, last push 2026-12-19 | M3U and Xtream live, movies, series; welcome screen with a "remote QR code" |
| [yavuzKomecoglu/hls-stream-player](https://github.com/yavuzKomecoglu/hls-stream-player) | `.wgt` beside the webOS IPK | MIT | v1.2.1 on 2026-12-21 | "Tizen 4.0 / 2018 and newer" |
| [Knikt/APL-TV](https://github.com/Knikt/APL-TV) | `.wgt`, Tizen 6+ (and a manual path for Tizen 4.0 to 5.5) | PolyForm Strict, not open source | Active | Do not copy |
| [kosmodrey/hackTV](https://github.com/kosmodrey/hackTV), [anandsimmy/react-iptv](https://github.com/anandsimmy/react-iptv), [mbulut00486/tizen-iptv-app](https://github.com/mbulut00486/tizen-iptv-app) | JavaScript / React / TypeScript | No licence file on any of the three | Last pushes 2016-03, 2022-03, 2025-05 | Dead or unlicensed; ignore |

The pattern in all living projects is one web client packaged twice (IPK and `.wgt`). Tizen needs a Samsung signing certificate per TV, which is a real install-effort difference from LG Developer Mode ([IPTVnator Tizen guide](https://github.com/4gray/iptvnator/blob/master/apps/tv/tizen/README.md), linked from the TV README; not read in full).

### 1b. Desktop and cross-platform players

| Project | Stack | Licence | Health | Notes |
|---|---|---|---|---|
| [4gray/iptvnator](https://github.com/4gray/iptvnator) | Nx monorepo: Angular 22.3.4 + Electron ^43.10.1 desktop, Express web backend, Preact TV client, Android TV shell; players Video.js 8, hls.js 1.7.5, mpegts.js 1.8.2, Shaka 5.3.9, ArtPlayer, optional embedded MPV | MIT | 8,165 stars, v0.26.0 on 2026-12-10, monthly releases, 7,779 files | Xtream, Stalker, M3U. Self-hosted PWA + backend in Docker on port 4333. Sources conflict on Electron vs Tauri; `package.json` at HEAD lists Electron and no Tauri, so Electron is correct ([package.json](https://github.com/4gray/iptvnator/blob/master/package.json)) |
| [linuxmint/hypnotix](https://github.com/linuxmint/hypnotix) | Python, GTK, libmpv | GPL-3+ ([debian/copyright](https://github.com/linuxmint/hypnotix/blob/master/debian/copyright); GitHub shows no licence because there is no top-level LICENSE) | 1,794 stars, last push 2026-12-14 | Linux desktop only. M3U and Xtream |
| yuki-iptv | Linux desktop player; stack not verified here (UNCONFIRMED) | GPL-3.0 on the surviving GitHub forks ([itachi-re/yuki-iptv](https://github.com/itachi-re/yuki-iptv), 13 stars, last push 2026-11-28) | The former GitHub repo `yuki-iptv/yuki-iptv` returns 404; the Codeberg URL named by the AUR package also returned 404 | Status UNCONFIRMED; treat as dead for our purposes |
| [Fredolx/open-tv](https://github.com/Fredolx/open-tv) ("Fred TV") | Rust app that requires external mpv, ffmpeg and yt-dlp | GPL-2.0 | 4,250 stars, latest release v1.9.1 on 2026-01-19, last push 2026-12-22, single maintainer asking for funding | Desktop only. Has "re-stream channels to friends or other devices" |
| [kodi-pvr/pvr.iptvsimple](https://github.com/kodi-pvr/pvr.iptvsimple) | C++ Kodi add-on | GPL-2.0 | 963 stars, tag `23.1.0-Q`, last push 2026-12-12 | "IPTV Simple client for Kodi PVR"; feature scope not read here (UNCONFIRMED) |

Kodi on webOS: Kodi publishes webOS IPKs (the Kodi mirror lists `org.xbmc.kodi-webos_21.0.ipk`; the wiki states webOS 4 or later) but the wiki page itself refused the fetch, so details are SECONDARY from search: https://kodi.wiki/view/HOW-TO:Install_Kodi_for_webOS. Kodi is the one webOS player that feeds the media pipeline itself, which is why it can offer an audio offset that web apps cannot ([lennylxx unsupported-features](https://github.com/lennylxx/webos-iptv-player/blob/main/docs/unsupported-features.md)).

### 1c. Media-server route

- **Jellyfin live TV + [jellyfin-webos](https://github.com/jellyfin/jellyfin-webos)** (MPL-2.0, 891 stars, latest release v1.2.2 on 2024-04-10, last push 2026-11-11). Jellyfin's live-TV documentation was not opened for this report, so its M3U tuner and XMLTV ingest are stated from general knowledge (UNCONFIRMED here). The judgement that it fits IPTV poorly is not mine alone: two independent projects were started in 2026 specifically because "Jellyfin and Plex are great for files on disk, but slow and awkward with live TV and with playlists of hundreds of thousands of titles" ([VodMax README](https://github.com/silirim/VodMax)) and because media servers have "IPTV added on the side" ([superstation README](https://github.com/austin-72/superstation-iptv)).
- **[DonutWare/Fladder](https://github.com/DonutWare/Fladder)** (GPL-3.0, Flutter, 2,798 stars, nightly on 2026-12-04): a Jellyfin frontend whose README lists Windows, macOS, Linux, iOS, Android and web (plus Docker). No webOS or Tizen package is offered. Reference for UI only.
- **Stremio add-ons**: self-hostable add-ons that expose an M3U or Xtream account as Stremio catalogs exist, for example [Inside4ndroid/M3U-XCAPI-EPG-IPTV-Stremio](https://github.com/Inside4ndroid/M3U-XCAPI-EPG-IPTV-Stremio) (176 stars, no licence file, last push 2026-04-11). They give VOD browsing inside Stremio but no zapping UX, and Stremio on LG is itself a compatibility project ([StremCompat/webos](https://github.com/StremCompat/webos), GPL-3.0). Not a base for a live-TV-first product.

### 1d. Apple platforms (iOS, tvOS, macOS)

| Project | Stack | Licence | Health | Why it matters |
|---|---|---|---|---|
| [bilipp/Lume](https://github.com/bilipp/Lume) | SwiftUI, SwiftData, five playback engines with automatic fallback (AetherEngine, own FFmpeg engine, KSPlayer, VLCKit 4, AVPlayer) | AGPL-3.0 | 225 stars, v3.6.0 on 2026-12-20 | Shows that native Apple IPTV apps need an FFmpeg/VLC engine because AVPlayer covers "HLS & MP4" only; the engine-fallback list is a good pattern |
| [jonzey231/AerioTV](https://github.com/jonzey231/AerioTV) | Swift, iOS/iPadOS/tvOS, companion Android and Roku apps | AGPL-3.0 | 168 stars, v1.8.45 on 2026-11-16 | A thin-client family built around a server API (Dispatcharr) |
| [superuser404notfound/AetherEngine](https://github.com/superuser404notfound/AetherEngine) | Swift player engine: FFmpeg demux, VideoToolbox decode, AVPlayer presentation; MPEG-TS, MKV, live with timeshift | LGPL (custom "AetherEngine License" header; exact terms not read in full) | 610 stars, 7.85.0 on 2026-12-21 | The component to use if a native iOS/tvOS app ever becomes necessary |
| [mikehouse/Apple-TV-Player](https://github.com/mikehouse/Apple-TV-Player) | Swift, iOS/iPadOS/macOS/tvOS | MIT | 191 stars, last push 2026-11-02 | M3U only, permissive, small |
| [brandomoore/Plozz](https://github.com/brandomoore/Plozz) | Swift, tvOS/iOS/macOS | GPL-3.0 | 261 stars | Not inspected beyond metadata |

### 1e. Projects that already combine a server with thin clients

| Project | What it is | Stack | Licence | Health | Connection-limit handling |
|---|---|---|---|---|---|
| [austin-72/superstation-iptv](https://github.com/austin-72/superstation-iptv) | "Self-hosted IPTV player, TV guide and DVR for your whole household", any browser incl. a TV mode, profiles, phone as remote, "Play on another device", API keys and signed webhooks "for Home Assistant and scripts (what's playing, play on a device, pause, change channel…)" | Node.js with zero npm dependencies, ffmpeg optional, arm64 Docker image; `server.js` is one 430 KB file, `web/js/player.js` 295 KB | MIT | 11 stars, created 2026-11-01, v3.0.11 on 2026-12-22, 47 releases in seven weeks, one main author | "It knows your provider's connection limit": shows who holds the connection, offers Take over, priority profiles; watch parties "share one provider connection: the server fetches the stream once" |
| [miguelglopes/iptv](https://github.com/miguelglopes/iptv) | Server + same UI as web page and webOS IPK (see 1a) | Rust + vanilla JS | PolyForm Noncommercial | Dormant since 2026-05 | Sequential failover only, because of the TV's one-player limit |
| [4gray/iptvnator](https://github.com/4gray/iptvnator/blob/master/docker/README.md) self-hosted | PWA + Express backend, shared source library, profiles; TV client can use it for phone setup | Angular + Node | MIT | Healthy | None. "Streams always play directly on the TV" ([apps/tv/README.md](https://github.com/4gray/iptvnator/blob/master/apps/tv/README.md)); favourites, history and resume "currently stay on the TV" |
| [silirim/VodMax](https://github.com/silirim/VodMax) | "A server for the home that keeps the catalog, the guide, the recordings and everyone's progress, and apps that feel like a TV decoder" | Go + SQLite full-text search; browser, Android, webOS IPK | AGPL-3.0 | Beta, eight weeks old, "written with an AI coding assistant" by its own statement | Downloads "only on a free connection (whoever watches comes first)" |
| [Dispatcharr/Dispatcharr](https://github.com/Dispatcharr/Dispatcharr) | Stream manager and proxy with web UI; outputs M3U, XMLTV, Xtream API, HDHomeRun; FFmpeg/VLC/Streamlink stream profiles, output profiles (fMP4 or MPEG-TS), failover, stats | Python (Django, Celery), Redis, Postgres | AGPL-3.0 | 4,677 stars, v0.35.0 on 2026-12-21 | Proxies and relays streams with client management; exact one-connection fan-out behaviour UNCONFIRMED |
| [m3ue/m3u-editor](https://github.com/m3ue/m3u-editor) | Playlist and EPG manager with proxy, failover, DVR | PHP (Laravel) | CC BY-NC-SA 4.0 ([LICENSE](https://github.com/m3ue/m3u-editor/blob/master/LICENSE)), not an open-source licence | 922 stars, v0.14.12 on 2026-12-22 | Not checked |
| [Threadfin/Threadfin](https://github.com/Threadfin/Threadfin) | M3U proxy emulating an HDHomeRun tuner for Plex/Jellyfin/Emby | Go | MIT | 1,793 stars; latest release 1.2.37 on 2025-09-11, last push 2025-10-03: stale | Tuner-count limit, no client UI |
| [jandersonss/xstream-player](https://github.com/jandersonss/xstream-player) | Self-hosted Next.js web player for Xtream with "TV Mode (connection sharing)" | TypeScript | AGPL-3.0 | 13 stars, v1.22.1 on 2026-11-19 | Shares one stream between devices; README warns it has no robust security checks |
| [WillinuX-Code/webos-tvheadend](https://github.com/WillinuX-Code/webos-tvheadend) | webOS client for a Tvheadend server; React with canvas 2D rendering "to improve performance on older TVs" | TypeScript | GPL-3.0 | 45 stars, last push 2026-11-30, "tested on WebOS 3, 4 and 5" | Tvheadend's tuner model; the oldest example of server + thin webOS client, and the only one claiming webOS 3 |

Dispatcharr, m3u-editor and Threadfin are playlist middleware meant to feed other players. They would add a second system (Postgres, Redis, Celery in Dispatcharr's case) without giving us the TV app, the phone remote or the voice API. They are not a fit for "fewer moving parts".

### 1f. Parsing and client libraries (TypeScript and Swift)

All versions and dates read from the npm registry on 2026-12-23.

| Library | Version, date | Licence | Use |
|---|---|---|---|
| [`iptv-playlist-parser`](https://registry.npmjs.org/iptv-playlist-parser) (freearhey) | 0.15.2, 2026-03-02 | MIT | M3U `#EXTINF` attributes (`tvg-id`, `tvg-logo`, `group-title`, catch-up). IPTVnator pins its own fork `4gray/iptv-playlist-parser#v0.15.2-iptvnator.2` |
| [`@iptv/playlist`](https://registry.npmjs.org/@iptv%2Fplaylist) (ektotv) | 1.2.1, 2025-10-10 | MIT | Alternative M3U parser |
| [`@iptv/xtream-api`](https://registry.npmjs.org/@iptv%2Fxtream-api) ([ektotv/xtream-api](https://github.com/ektotv/xtream-api), 47 stars) | 1.4.1, 2025-10-06 | MIT | Typed client for `player_api.php` |
| [`epg-parser`](https://registry.npmjs.org/epg-parser) (freearhey) | 0.5.0, 2026-02-13 | MIT | XMLTV to JSON; used by IPTVnator. Whether it streams or loads the whole document was not checked |
| [`qrcode-generator`](https://registry.npmjs.org/qrcode-generator) | 2.0.4, 2025-08-07 | MIT | QR rendering without dependencies; used by both lennylxx and TiviBro |
| [`@iptv/xmltv`](https://registry.npmjs.org/@iptv%2Fxmltv) | 1.0.1, 2023-11-27 | MIT | XMLTV, unmaintained for three years |
| [`saxes`](https://registry.npmjs.org/saxes) | 6.0.0, 2021-11-07 | ISC | Streaming SAX parser; the safe choice for large XMLTV on a Pi |
| [`mpegts.js`](https://registry.npmjs.org/mpegts.js) | 1.8.2, 2026-08-14 | Apache-2.0 | MPEG-TS over HTTP via MSE; does not recognise DVB E-AC-3 (stream type 0x06 with descriptor 0x7a), so such channels play silent ([issue 96](https://github.com/lennylxx/webos-iptv-player/issues/96)) |
| [`hls.js`](https://registry.npmjs.org/hls.js) | 1.7.5, 2026-12-08 | Apache-2.0 | HLS via MSE for desktop Chrome/Firefox and as a TV fallback |
| [`@noriginmedia/norigin-spatial-navigation`](https://registry.npmjs.org/@noriginmedia%2Fnorigin-spatial-navigation) | 3.4.0, 2026-10-23 | MIT | D-pad focus management for React/Preact TV UIs |
| lennylxx's in-repo parsers: `src/parsers/m3u-parser.ts`, `xmltv-parser.ts`, `json-array-stream.ts`, `mkv-info.ts`, `mp4-info.ts` | at HEAD | Apache-2.0 | Written for Chromium 53 and large catalogs (streaming JSON array reader for Xtream lists); copy with attribution |
| Swift: [AgentiLoop/iptvKit](https://github.com/AgentiLoop/iptvKit) | last push 2026-10-16, 12 stars | MIT | Small Swift package for Xtream clients; not inspected in depth |

For a catalog of a few thousand channels and tens of thousands of VOD items, the Xtream JSON API is small enough to parse in one go on the Pi; the streaming concern applies to XMLTV (often tens of MB) and to doing any parsing on the TV, which should be avoided entirely by parsing on the server.

---

## 2. Fork, embed or reference?

The stack decides before the licence does: only web-technology code can run on webOS, iPhone (as a web app) and Mac from one codebase. Swift, Dart, Rust-desktop, Python and Kotlin projects are reference-only whatever their licence.

This rests on one assumption that the playback research must confirm: **the iPhone and the Mac are web clients, not native apps.** The evidence that this can work is superstation-iptv's route table: HLS plays in the built-in player "on Safari, iPhone/iPad, Android, most smart TVs and current Chrome/Edge", an Xtream raw MPEG-TS channel "is also offered as HLS (`/live/user/pass/123.m3u8`)", while MKV/TS files and AC-3/E-AC-3 audio need conversion in the page (WebCodecs, Safari 16.4+) or on the server with ffmpeg ([README, "How playback works"](https://github.com/austin-72/superstation-iptv#how-playback-works)). The evidence against relying on Safari alone is that every serious native Apple IPTV app ships an FFmpeg or VLC engine (Lume lists AVPlayer as good for "HLS & MP4" only). If the web route fails for this provider's `.mkv` VOD on the iPhone, the fallback is a server remux, and only after that a native app built on AetherEngine.

| Candidate | Verdict | Reasoning |
|---|---|---|
| lennylxx/webos-iptv-player | **Embed selectively; also install unmodified as the playback benchmark** | Apache-2.0 allows copying modules into a private or public project if the licence text and attribution notices are kept. Code is disciplined (strict TypeScript, unit + E2E tests, device benchmarks, a rule that every bug fix ships with a regression test). Forking it whole is unattractive: about 12.9 MB of TypeScript including tests, a TV-centric architecture whose phone service stops when the app leaves the foreground, and someone else's UI, while the requirement is our own UI and a Pi-centric control plane. Bus factor of one. |
| TiviBro | **Reference only** | MIT, so legally easy, but 366 alpha tags in eight weeks, one author, 12.8 MB of untranspiled JavaScript, root-dependent features. Any fork diverges within days. Take the ideas: launch API, variant failover, the TiviMate parity table, the pairing protocol. |
| IPTVnator | **Reference; optional ready-made Mac desktop app** | MIT and healthy, and the only project spanning Mac, browser, webOS and Tizen. But the TV client is experimental with webOS 5 as its only validated target and webOS 4 unsupported; streams never pass through the backend; state stays on the TV; the phone remote works only against the Electron desktop app ("The PWA does not include ... Electron remote-control features"); and the monorepo (Angular + Preact + Electron + Android, 7.8k files) is heavy for an agent-maintained fork. |
| miguelglopes/iptv | **Architecture reference** | Right shape, wrong licence for reuse beyond private use (PolyForm Noncommercial is source-available, not open source), Rust adds a second language, dormant. Read `docs/architecture.md` and the README's quirks list. |
| superstation-iptv | **Trial on the Pi for an afternoon; then reference** | MIT, Node, arm64 image, already has the household features we want (connection takeover, phone remote, play-on-device API). Risks: it is a browser app with no IPK, so the assistant cannot "launch it by name" without a wrapper and playback runs in the TV browser rather than as a packaged app; seven weeks old; a 430 KB single-file server is hard to maintain as a fork. Code quality was not audited. |
| VodMax | **Reference only** | AGPL-3.0, Go, beta, webOS 22+ recommended. |
| Dispatcharr, m3u-editor, Threadfin | **Not needed** | Middleware for other players; adds services without adding our clients. |
| Lume, AerioTV, AetherEngine | **Reference; AetherEngine is the fallback component if a native iOS app is ever required** | Swift only. |
| Hypnotix, yuki-iptv, Fred TV, Kodi + IPTV Simple, Fladder, Stremio add-ons | **Reference or ignore** | Wrong platform or wrong shape. Kodi on webOS is a legitimate plan B for playback only; it has no phone/voice control surface that fits. |
| sharktie/lg-iptv, APL TV | **Do not copy code** | No licence (all rights reserved) and PolyForm Strict respectively. |

### Licence obligations for a private household deployment

- **MIT, Apache-2.0, ISC**: keep copyright and licence notices; Apache-2.0 also requires carrying NOTICE content and stating changes in modified files. No source-publication duty.
- **GPL-2.0 / GPL-3.0**: no duty to publish while nothing is distributed. The FSF FAQ: "The GPL does not require you to release your modified version, or any part of it. You are free to make modifications and use them privately, without ever releasing them." and making copies inside one organisation is not distribution (https://www.gnu.org/licenses/gpl-faq.en.html#GPLRequireSourcePostedPublic, `#InternalDistribution`). Installing our own IPK on our own TV is private use. The duty appears the moment the app or repo is given to anyone else, and then covers the whole combined work.
- **AGPL-3.0**: section 13 adds that a modified version "must prominently offer all users interacting with it remotely through a computer network ... an opportunity to receive the Corresponding Source" (https://www.gnu.org/licenses/agpl-3.0.en.html). In a household the remote users are the household, so the duty is satisfiable by a source link in the UI, but it never goes away and it would bind the whole server if AGPL code were merged in.
- **PolyForm Noncommercial, PolyForm Strict, CC BY-NC-SA**: not open source. Noncommercial private use of miguelglopes/iptv and m3u-editor appears permitted by their terms, but the full licence texts were not read here (UNCONFIRMED), and PolyForm Strict does not permit modification.
- This is an engineering reading, not legal advice. The practical rule that keeps every door open, including publishing the repo later: **depend only on MIT / Apache-2.0 / ISC / BSD / MPL code, and treat GPL, AGPL and source-available projects as things to read, not to copy.**

---

## 3. Closed-source benchmarks: what users praise and what recurs as complaints

Evidence base: vendor pages and store listings that were opened, an inventory of TiviMate's settings extracted from its APK strings by the TiviBro author, and feature requests written by end users in the lennylxx tracker (many of which name TiviMate, OTT Navigator or IPTV Smarters as the model). Reddit threads were not reachable.

### 3a. Per product

**TiviMate (Android TV only).** The reference for a guide-first layout. The TiviBro parity document lists what TiviMate actually exposes: buffer size presets (Small to Very large), "turn on last channel on app start", autoplay preview in the channel list, per-channel display mode, speed 0.5x to 2x, configurable skip steps, "show info panel at the bottom when switching channels", multiview, restart current programme, audio offset, auto frame rate, PiP, EPG sources with priority and time offset, dim past programmes, a channel-name editor for prefixes/suffixes, manage/hide groups, manual channel order, recent channels, accent colours and font size, full button remapping with short and long press, reminders, max connections and expiry display, backup/restore, recording, and parental PIN with scope ([docs/TIVIMATE-PARITY.md](https://github.com/ohmybahgosh/TiviBro/blob/main/docs/TIVIMATE-PARITY.md)). Weaknesses, from the TiviBro README's comparison table (its TiviMate column is "from its own site and public guides, October 2026", so this is a competitor's summary): "Android TV and Fire TV only"; catch-up, multiple playlists, backups, recording and multiview are Premium; playlist editing "on the TV only"; setup means "type it with the remote"; no automatic switch to another copy of a dead channel ([README](https://github.com/ohmybahgosh/TiviBro/blob/main/README.md)). Lag with large playlists on low-end devices is SECONDARY (review sites).

**UHF (iPhone, iPad, Apple TV, Mac, Vision Pro).** App Store 4.7 from 3.8K ratings, version 2.12.0, free with PRO at 1.99 USD/month, 17.99/year or 49.99 lifetime. Listed features: search across all playlists with colour-coding by source, a touch-first EPG, "Multi-views ... using connection multiplexing for playlists that allow only one connection", catch-up, resizable PiP, downloads, AirPlay and Chromecast, built-in WireGuard/OpenVPN, Trakt, PIN-locked folders, a free "UHF Server" companion for DVR on the LAN, automatic reconnect; PRO adds multi-device sync and a web console. Reviewers praise speed ("lightning fast", "no playback stutter") and frequent updates; they ask for profiles, PiP on Apple TV and better Back navigation; one reports a destructive "Clean Up Storage" with no confirmation. Source: https://apps.apple.com/us/app/uhf-love-your-iptv-player/id6443751726

**Chillio (Apple platforms + Android).** "Unified library across multiple IPTV, cloud, and add-on accounts", XMLTV EPG, AI content discovery, multiview / PiP on Apple TV, offline downloads, themes, multi-profile, continue-watching sync through iCloud. Source: https://chillio.app/

**IPTVX (Apple, Android TV, Fire OS).** Feature list includes "Multiplatform sync", "Playlist PIN lock", "Live TV search & programme reminders", "Phone pairing for TV accounts", "Playback queue", "Skip intro", "Realtime inner player switch", "Recently added", "Recording", "Last watched Live channels", "Favorites with tags", "Custom EPG assignment". Source: https://iptvx.app/

**Smart IPTV (a widely used paid player).** Device-bound: the playlist is uploaded on the vendor's site against the TV's MAC or device ID; options there include M3U URL or file, EPG, "Save online" ("ONLY if you have problems loading playlist on your TV due to low memory"), "Detect EPG", "Disable Groups", logo overrides and a PIN lock (https://siptv.app/mylist/). One-time fee of 5.49 EUR per TV/device (https://siptv.app/activation/). The FAQ offers no playback tuning for buffering beyond "make sure all your stream links work (not dead) and codecs are supported by your TV", says the ID changes between Wi-Fi and Ethernet and on factory reset, and that "since app version 3.0.0 for LG webOS TVs, there is no access to MAC address" (https://siptv.app/faq/). The upload form does offer per-URL output formats labelled m3u8, ts and mpegts. What the four vendor pages opened (mylist, activation, faq, howto) do not mention at all: a phone remote, any state shared between devices, an Xtream catalog view of movies and series, buffer or player settings, or reconnect behaviour. Those are absences on the pages, not tested behaviour of the app; the owner's own experience (dated UI, stalls) is the first-hand evidence.

**iMPlayer (Apple listing; also Android TV).** App Store 4.8 from 3.1K ratings, version 2.25.0, Premium 24.99 USD. Description lists catch-up, VOD, full EPG, customisable UI. Version history: "login to your account using QR code (tvOS) or using your browser (iOS) to activate your device"; custom channel groups are saved to the user's cloud and imported on other linked devices. Reviewers praise "no ads", easy favourites and navigation, fast playlist updates; they ask for categorised favourites lists for live TV; one reports that live streams "are frequently delayed". Source: https://apps.apple.com/us/app/implayer-iptv-player/id6695725513

**Smarters Player Lite (the Apple build of IPTV Smarters).** App Store 4.8 from 463K ratings, version 1.4.4, premium 1.99 USD. Reviewers praise smooth playback and an organised guide; complaints are about UI friction: landscape only, cropped guide preview, "two taps needed to return to the menu", black bars over HDMI, no sound when casting, no single button to refresh playlist and EPG together. Source: https://apps.apple.com/us/app/smarters-player-lite/id1628995509

**Sparkle TV (Android TV).** DVR/PVR-style player, Plus tier gates multi-playlist and multi-screen, Play rating around 3.2 to 3.7, "not the most polished interface" (SECONDARY, search summary; primary page not opened).

**OTT Navigator, Televizo.** No primary source could be opened (Play Store pages came back truncated). What is confirmed indirectly, from end users writing in another project's tracker: "In TiviMate and OTT Navigator ... I click EPG past program and it plays instantly ... I want same experience on webOS" ([issue 109](https://github.com/lennylxx/webos-iptv-player/issues/109)), and a request to keep retrying after a single-connection kick "similar to how IPTV Smarters handles stream interruptions" ([issue 111](https://github.com/lennylxx/webos-iptv-player/issues/111)). Everything else about these two is UNCONFIRMED.

### 3b. The feature set the 2026 field has converged on

Most rows are backed by what developers built in response to their users, plus the store reviews above; they are not a survey of user opinion. Rows marked (user) cite an end user's own words.

| Feature | What "good" looks like | Evidence |
|---|---|---|
| Channel zapping | CH+/CH- and number entry with on-screen digits; "last channel" toggle; open straight to the last channel on start; optional black screen vs frozen frame while switching | TiviMate parity table; lennylxx README ("Number-key channel entry", "can play the last watched channel on startup") |
| Quick switcher overlay | A channel sidebar over the playing video, grouped, with current programme; OK previews, OK again goes fullscreen | lennylxx README ("Channel sidebar"); TiviBro README ("OK previews, OK again goes fullscreen") |
| EPG grid | Multi-channel timeline plus per-channel schedule; dim past, highlight now; time-offset correction per source; cached for instant reopen | TiviMate parity table; lennylxx README |
| Favourites and recents | Favourites as a first-class group, ideally several named lists; recent channels with a configurable count; "favourite whole categories" | (user) iMPlayer reviews praise easy favourites and ask for categorised lists; TiviMate parity table; sharktie/lg-iptv README |
| Search | One box across channels, programmes, movies and series; index prebuilt and cached so it is "ready almost instantly"; typo tolerance | lennylxx README; UHF listing; superstation README |
| Grouping quality variants | One channel card with FHD/HD/SD/RAW variants; automatic move to a working variant when one dies; universal ranking "RAW > 4K > FHD > HD > SD" | TiviBro README ("Switches to a working copy"); miguelglopes README; superstation README |
| Channel-name cleanup | Strip provider prefixes/suffixes and tags, with a review step | TiviMate "channel names editor"; lennylxx "Tidy up channels"; superstation |
| Catch-up | Click a past programme in the guide and it plays instantly; "start over" for the programme on air; return to live edge | (user) lennylxx issues [109](https://github.com/lennylxx/webos-iptv-player/issues/109) and [119](https://github.com/lennylxx/webos-iptv-player/issues/119); iMPlayer listing |
| Multi-view | Valued on Android TV and Apple TV | TiviMate, UHF, Chillio. On webOS only one media element can be active; TiviBro fakes the second picture at up to 30 fps |
| Parental lock | PIN on groups, categories or titles; adult groups suggested for locking; locked items fully hidden (so adult EPG text is not readable) yet unlockable in place without a trip to Settings; configurable re-ask interval | (user) [issue 134](https://github.com/lennylxx/webos-iptv-player/issues/134); lennylxx README; IPTVX "Playlist PIN lock" |
| VOD posters and resume | Poster grids, Continue Watching rail, watchlist, next-episode countdown, mark watched, sort by added/rating/year | lennylxx README; IPTVnator features; superstation |
| Stream info | OSD readout of resolution, HDR, frame rate, codec and audio channels | lennylxx README; TiviMate "show media properties" |
| Sync across devices | Favourites, recents and resume follow the user | UHF PRO, Chillio (iCloud), IPTVX; absent in IPTVnator TV and Smart IPTV |
| Profiles | Requested repeatedly | (user) UHF review; (user) [lennylxx issue 126](https://github.com/lennylxx/webos-iptv-player/issues/126) |
| Navigation economy | One Back press returns to the guide or menu from playback | (user) UHF review; (user) Smarters review ("two taps needed to return to the menu") |

### 3c. Complaints that recur in at least two independent sources

1. **Live TV freezing after one or two seconds on new LG firmware**, across apps: LG forum thread 28360, lennylxx issues 67 and 124. Root cause for the one-connection case is known (F1).
2. **Single-connection accounts make everything fragile**: kicked streams exit playback instead of retrying (lennylxx issue 111); a second request for subtitles kills the video session (TiviBro MKV investigation); a Smarters reviewer: "You cannot watch it on more than 1 ... at the same time".
3. **Large catalogs overwhelm TV apps**: a 98 MiB playlist killed by memory reclaim ([issue 64](https://github.com/lennylxx/webos-iptv-player/issues/64)), a 450,000-item account freezing a webOS 6 TV because the app rendered "All" at startup ([issue 65](https://github.com/lennylxx/webos-iptv-player/issues/65)), restarts on a 1.5 GB webOS 4 set (issue 136); Smart IPTV's own "Save online" low-memory option.
4. **Back-button and menu friction** in playback: UHF and Smarters reviews above.
5. **Live delay or buffering blamed on the app**: iMPlayer review ("frequently delayed"); the LG forum thread; everyday experience with Smart IPTV.

### 3d. Structural weaknesses of the incumbents (facts about the products, not user complaints)

- **Setup by typing with a TV remote, or through a vendor cloud keyed to a device ID.** Every 2026 open-source project added QR or phone setup to remove it (lennylxx LAN setup, TiviBro first-run QR, IPTVnator "Add from phone", superstation "no password typing with a remote").
- **Per-device fees and premium tiers**: Smart IPTV 5.49 EUR per device; UHF PRO for sync; iMPlayer Premium; TiviMate Premium for catch-up, multiple playlists and recording (competitor's table).
- **State trapped on one device**: IPTVnator TV keeps favourites and history on the TV; Smart IPTV binds the playlist to a device ID that changes between Wi-Fi and Ethernet.
- **Connection handling sold as a feature** because the default behaviour is bad: UHF "connection multiplexing for playlists that allow only one connection", superstation "knows your provider's connection limit", TiviBro "Still watching? to free your connection".

---

## 4. "Phone controls the TV player": existing products and how pairing works

| Product | Who shows what | Transport | Notes |
|---|---|---|---|
| Smart IPTV | TV shows MAC / device ID; user enters it at siptv.app/mylist with a URL or file | Vendor cloud | Optional PIN lock of the ID; ID changes between Wi-Fi and Ethernet; no remote control (https://siptv.app/mylist/, https://siptv.app/faq/) |
| IPTVPlayer.io and similar "MAC + key" players | TV shows MAC and a device key; user opens the vendor portal | Vendor cloud | SECONDARY (App Store listing snippet); same pattern as Smart IPTV with a second factor |
| lennylxx/webos-iptv-player | TV shows a QR code carrying a URL with a 128-bit token; a four-digit code is the manual fallback | HTTP server inside a webOS JS service on the TV, port 16888, else 13579, 19999; phone long-polls `/companion/state`, posts `/companion/command` | Rate-limited `/pair` (five tries per client then lockout; global lock with doubling cooldown), Origin check, Host allow-list against DNS rebinding, token kept in `localStorage` and stripped from the address bar. Commands include `key`, `play-channel`, `search`, `volume`, `seek`, `favorite`. Only while the app is in the foreground ([docs/lan-service.md](https://github.com/lennylxx/webos-iptv-player/blob/main/docs/lan-service.md)) |
| TiviBro | TV shows a 12-character code and a QR link whose data sits after `#` so it never reaches the web server | UDP broadcast discovery on 47810, then HTTP on TCP 47810; PBKDF2-SHA256 over the code, HMAC proofs both ways, AES-256-GCM delivery of a per-phone key | Helper runs when the app is closed; Android app adds "Play on TV" and "Turn on" (Wake-on-LAN and LG Bluetooth wake); separate password-protected web editor with drafts and "Send to TV" ([Phone-app-protocol](https://github.com/ohmybahgosh/TiviBro/blob/main/docs/wiki/Phone-app-protocol.md)) |
| IPTVnator TV | TV shows a QR; phone opens a page on the self-hosted backend, submits a source; the TV must confirm "Add source" | Self-hosted backend relays between phone and TV | "QR links expire after five minutes; closing the TV setup cancels the link" ([apps/tv/README.md](https://github.com/4gray/iptvnator/blob/master/apps/tv/README.md)) |
| IPTVnator desktop remote | Desktop app serves a phone page | Electron main process HTTP server, default port 8765; REST such as `POST /api/remote-control/channel/up`, `/channel/select-number`, `/volume/up` | Desktop only ([remote-control-web README](https://github.com/4gray/iptvnator/blob/master/apps/remote-control-web/README.md)) |
| superstation-iptv | TV browser shows a code; the phone scans it to sign the TV in; any signed-in screen can be a target | Central Node server | "Play on another device: send what you're watching to any signed-in screen, or use your phone as a remote"; "Pick things to play here" mode makes the phone's Play buttons start on the TV; API keys and webhooks for automation |
| VodMax | Devices show a short code; admin enters it under Settings, Devices | Central Go server | Also OpenID Connect sign-in |
| Jellyfin Quick Connect | New device shows a 6-character code; an already signed-in device enters it | Central server | https://jellyfin.org/docs/general/server/quick-connect/ |
| iMPlayer | Apple TV shows a QR code to log in to the vendor account or register a "Management Code"; on iOS, activation through the browser | Vendor cloud | Custom groups sync through the vendor cloud (App Store version history) |
| UHF, Chillio, IPTVX | Account or iCloud sync; IPTVX lists "Phone pairing for TV accounts" | Vendor cloud / iCloud | No LAN remote described on the pages opened |

Two patterns matter for us:

1. **TV-hosted control (lennylxx, TiviBro)** needs a service on the TV, ES5 for Node 0.12 on webOS 4, keep-alive tricks, and still cannot wake a closed app without launch parameters.
2. **Server-hosted control (superstation, VodMax, IPTVnator backend, miguelglopes)** puts state and commands on the home server; the TV is a client that connects out. With a Pi that is always on and an assistant that can only launch the app by name, this is the pattern that fits: the server records "the TV should be playing channel X", the assistant launches the app by name, and the app asks the server what to play as its first action. This last step is a design inference from these projects, not something one of them documents end to end; the nearest documented equivalents are TiviBro's launch API and superstation's play-on-device API.

Because one household owns both the server and the IPK build, classical pairing can be reduced to almost nothing: the server URL is baked into the TV build (as miguelglopes does with `PROXY_BASE_URL`), the playlist is entered once in the server's web page, and a QR on the TV is only a convenience link to the phone remote page.

---

## Recommendation

### Reuse (code and libraries)

1. **Architecture from miguelglopes/iptv and superstation-iptv**: one home server owns provider credentials, catalog, EPG, variant grouping, stream URLs and the command channel; one web UI is served to phones and Macs and packaged as the webOS IPK. Credentials never reach clients.
2. **From lennylxx/webos-iptv-player (Apache-2.0, with attribution)**:
   - the Chromium 53 toolchain gate (`browserslist: chrome 53`, `eslint-plugin-compat`, `stylelint-no-unsupported-browser-features`, esbuild `chrome53`, Playwright with a Chromium 53 simulation);
   - playback knowledge as code: native `<source type="video/mp2t">` first, the `mediaTransportType: PLEX` option on webOS 26 for one-connection sources, stall and startup watchdogs, capped-backoff reconnect, `bufferControl` only on Chromium 87 and lower;
   - `m3u-parser.ts`, `xmltv-parser.ts`, `json-array-stream.ts`, virtual list and grid utilities, the focus-scope approach to D-pad navigation;
   - the pairing hardening checklist if any TV-side HTTP surface is ever exposed.
3. **npm libraries, all permissive**: `@iptv/xtream-api` or a 150-line hand-written client for `player_api.php`; `iptv-playlist-parser` for M3U import; `saxes` for streaming XMLTV on the server; `hls.js` and `mpegts.js` for desktop browsers and as the TV fallback engine; `qrcode-generator` for the on-TV QR; `@noriginmedia/norigin-spatial-navigation` only if the TV UI uses Preact/React.
4. **Install lennylxx's released IPK unmodified on the TV on day one** as the playback baseline. If a channel stalls there too, the problem is the provider or the network, not our code.

### Reference only

- **TiviBro**: launch API and deep links, variant failover, TiviMate parity table, pairing cryptography, per-version compatibility table.
- **IPTVnator**: product scope, QR setup flow with expiry and TV-side confirmation, TV UI for posters and rails; usable as-is as a Mac desktop player if a native Mac app with mpv is wanted.
- **superstation-iptv**: connection ownership and takeover UX, play-on-device and automation API, route selection ("Direct / relayed / converted"); worth a one-afternoon trial on the Pi.
- **VodMax, Dispatcharr, Lume, AerioTV, AetherEngine, Kodi, Jellyfin**: ideas only.
- **Do not copy**: sharktie/lg-iptv (no licence), APL TV (PolyForm Strict), m3u-editor (CC BY-NC-SA), any GPL/AGPL code.

### Prioritised feature list for a first version that already beats Smart IPTV

The single provider connection filters this list: anything that needs two simultaneous streams is out of V1.

**P0: must ship**
1. Playlist entered once on the home server's web page; the TV needs no typing. A QR on the TV opens the phone remote.
2. Opens straight into the last channel, list rendered instantly from the server's cached catalog.
3. Channel list with provider groups, hidden groups, virtualised scrolling for a few thousand channels, hold-to-scroll acceleration.
4. Variant grouping: one card per channel with RAW / UHD / FHD / HD / SD / HEVC / 50 FPS variants, a preferred-quality rule, and automatic sequential failover to the next variant.
5. Zapping: CH+/CH-, number entry, last-channel toggle, and an over-video channel sidebar with group switcher.
6. Instant search across live and VOD, on the TV and on the phone.
7. Favourites and recents, stored on the server so every screen shares them.
8. Playback robustness: native pipeline first; one-connection discipline (stop before start, never a second request for the same stream, PLEX transport or Pi relay on webOS 26); stall watchdog and unlimited reconnect with backoff; a stream-info overlay (resolution, fps, codec, audio) for diagnosing complaints.
9. Command channel: an HTTP endpoint "play <free text> on the TV" with tolerant matching ("a channel tunes when the request names it, give or take spacing, a country tag, or a picture quality, or when it is the one channel found"; otherwise return candidates). Two cases must both work, as TiviBro's launch API spells out ("when TiviBro is closed ... and when it's already running"): at cold start the app fetches the pending command as its first action; while running, including when the assistant "launches" an app that is merely in the background, the app holds a live connection to the server (long-poll or WebSocket) and also re-checks on becoming visible, because launching an already-running app does not reload its page. This two-case mechanism is our inference from those projects and needs a test on the real TV.
10. Phone remote page: now playing, channel search with "play on TV", D-pad, volume, and a visible "who holds the connection" state with Take over.

**P1: next**
11. EPG now/next in the list and sidebar; grid guide. Depends on what the panel serves, which has not been probed.
12. Movies and series with posters, Continue Watching, resume, next episode, sort by added.
13. PIN lock with adult groups hidden by default.
14. Audio and subtitle track selection, aspect ratio, per-channel memory of both.
15. Catch-up and "start over" where the panel advertises an archive.
16. Channel-name cleanup and manual ordering from the web page.

**Not in V1, with the reason**
- Multiview and live previews of a second channel: one provider connection, and webOS allows one active media element.
- Recording / DVR on the TV: no webOS API; on the Pi it would occupy the only connection.
- Profiles, TMDB enrichment, themes, AI search, Trakt: none of them fixes a current pain point.
- Tizen, Android TV, tvOS builds: the web client keeps the option open; Tizen is the cheapest follow-up because IPTVnator and others ship one web client for both.

---

## Not confirmed

- Reddit sentiment for every closed-source app: not reachable. User voice in section 3 is limited to the handful of reviews Apple shows on each listing and to GitHub issues; statements marked SECONDARY come from search summaries of review sites, which are weak sources. OTT Navigator, Televizo and Sparkle have no opened primary source. Whether the TiviMate companion app can push playlists is unknown. TiviMate's weaknesses are quoted from a competitor's table.
- Whether an iPhone (Safari or a home-screen web app) plays this provider's live channels and `.mkv` VOD acceptably. Section 2's "web clients everywhere" verdict depends on it; the provider's HLS output and a server remux are the two levers. Not tested here.
- Whether launching an already-running webOS app by name brings it to the foreground in a way the page can detect on every webOS version from 4.x to 26.
- Smart IPTV's actual in-app behaviour (player settings, reconnects, VOD views): only its website was read.
- yuki-iptv's current home and maintenance status (GitHub 404, Codeberg 404).
- Kodi for webOS details (minimum version, hardware-decode limits): the wiki page refused the fetch; only search-result text was seen.
- Whether lennylxx/webos-iptv-player accepts launch parameters: `appinfo.json` declares no deep-link parameters and a code search found nothing, but GitHub code search is not exhaustive.
- Whether TiviBro's multiview, timeshift and DVR claims hold on unrooted TVs as described; only documentation was read, nothing was run.
- Code quality of superstation-iptv and VodMax beyond repository structure; neither was audited or run.
- How Dispatcharr behaves with a one-connection upstream and several clients.
- Full terms of PolyForm Noncommercial 1.0.0 and the AetherEngine licence; only the headers were read.
- Whether a hosted-URL webOS app (IPK whose `main` is a remote page on the Pi) is viable across webOS 4 to 26; not researched here.
- Whether the PLEX media-transport workaround survives future webOS 26 firmware; the maintainer notes it must be rechecked per firmware.
- All measurements quoted from other projects (CPU, memory, smoothness) are theirs, on their TVs; none was reproduced.

---

## Verification

Adversarial check done on 2026-12-23 by a second agent. Method: the files cited for the nine load-bearing claims were re-read from the default branch (raw files; TiviBro's parity, phone-protocol and MKV documents and the section 3 store pages other than UHF were not re-checked), three repositories were shallow-cloned and read without running anything (lennylxx/webos-iptv-player at `3116363`, 2026-12-22; austin-72/superstation-iptv at `b34c32f`, v3.0.11; miguelglopes/iptv at `9aa22bb`, 2026-05-18), commit counts came from history-only clones, release dates from each repo's `releases.atom`, and LG's own developer pages were opened for the platform claims. The GitHub API was rate-limited, so star and fork counts were read from the repository pages. Nothing was run on a TV; no provider or stream was contacted.

**Overall: the recommendation's shape holds (own server on the Pi, one web client, no fork). Six points in it need to change or be added; they are listed after the verdicts.**

### Verdicts on the load-bearing claims

| # | Claim (short) | Verdict | What is right, what is wrong |
|---|---|---|---|
| 1 | webOS 26 opens extra requests to a TS URL; a one-connection provider then drops playback; PLEX transport or a proxy fixes it | **Partly** (mechanism confirmed, evidence base narrower than stated, one workaround missing) | See C1 |
| 2 | Native `<video>` should be the default engine on webOS, MSE the fallback | **Partly** | See C2 |
| 3 | lennylxx/webos-iptv-player is the best reuse source; its phone service runs only in the foreground | **Partly** (every fact confirmed; "reuse" is overstated) | See C3 |
| 4 | No project is a forkable base; IPTVnator and TiviBro details | **Partly** (conclusion holds, three details wrong) | See C4 |
| 5 | Server-hosted control fits; superstation and miguelglopes are precedents but not bases | **Partly** | See C5 |
| 6 | Cold-start "fetch the pending command" is our inference, not a documented design | **Confirmed**, and now better supported | See C6 |
| 7 | Licence obligations for a household; which projects are not open source | **Confirmed** | See C7 |
| 8 | One provider connection removes multiview, previews and TV-side recording | **Partly** (right for the TV, wrong reason for the other clients) | See C8 |
| 9 | webOS version differences (Chromium, Node, `backdrop-filter`, `requiredACG`, memory) | **Partly** (`requiredACG` statement is wrong) | See C9 |

**C1. webOS 26 and one-connection providers.**
- Confirmed in [docs/mpeg-ts.md](https://github.com/lennylxx/webos-iptv-player/blob/main/docs/mpeg-ts.md): extra requests without a User-Agent, "webOS 25 and earlier do not make these requests", `com.webos.media/load` makes them too, PLEX source type skips them, tested "on a webOS 26 TV against a server that allows one connection".
- [#124](https://github.com/lennylxx/webos-iptv-player/issues/124) is a pull request, not an issue (opened 2026-12-03, closed unmerged 2026-12-04 in favour of commit `a73117e`). The reporter saw the extra requests through a logging proxy on an LG OLED77C5 (firmware 43.21.96, webOS 11.2.0) with `max_connections: "1"`; each probe read about 14 KB. The maintainer reproduced it on firmware 43.21.x, Chromium 132.
- "webOS 25 and earlier do not do this" rests on the maintainer's reading of firmware binaries. The reporter wrote that older versions were not tested. Treat it as likely, not measured.
- The two "independent reports" confirm the symptom only, not the cause. [LG forum thread 28360](https://forum.webostv.developer.lge.com/t/bug-report-live-iptv-streams-freeze-after-1-2-seconds-on-webos-26/28360) never mentions a connection limit, and there HLS also failed ("No Signal") in another app; both replies only refer the poster to customer service. [#67](https://github.com/lennylxx/webos-iptv-player/issues/67) states neither stream type nor connection limit and was closed as "a firmware problem". A web search on 2026-12-23 found no other source that ties the freeze to connection limits and no firmware that fixes it. So this is one project's finding, well argued, not yet corroborated by LG or a second project.
- The affected TVs are not only 2026 models: #67 is a 2024 C4 (OLED55C44LA) "after webOS 26 update", #124 a 2025 C5. TiviBro's table also shows a 2022 C2 upgraded to webOS 25. Model year is therefore not a safe guide for 2022 to 2025 sets (no source here shows an older set upgraded); the app must decide by Chromium major version at run time.
- Missing third workaround: the same PR reports "HLS from the same TV played fine", because each segment is a short separate request. Our provider allows `m3u8` output. This conflicts with the forum post where HLS showed "No Signal"; the PR is the better source (named firmware, logging proxy), but it needs a test on our TV.
- PLEX applies only when the source is declared as TS. A stream the app cannot identify as TS "plays with no declared type, so the TV detects the format itself and still makes the extra requests" (same doc). Our client must always declare `video/mp2t` for provider TS URLs.
- A Pi relay fixes it only if it serves every request for a channel, including the probe requests, from the one upstream connection it already holds. A relay that opens a new upstream per incoming request reproduces the failure one hop further out.

**C2. Native first.**
- The cited doc compares native HLS with hls.js. It does not measure continuous MPEG-TS over HTTP against mpegts.js, which is the format measured on our provider. The CPU and heap numbers (about 10% and 2.9 MB against 14% and 26 MB) are confirmed as written, for 1080p HLS on one webOS 25 OLED.
- The doc's own bottom line is less one-sided than the claim: "hls.js is better on everything the app actually plays today (≤1080p live) — correct audio, exact subtitle sync, ~600 fewer lines. The app stays native" because of 4K Dolby Vision + Atmos ([native-vs-hls.js.md](https://github.com/lennylxx/webos-iptv-player/blob/main/docs/native-vs-hls.js.md)).
- A second maintainer chose the opposite default. TiviBro: the TV player "uses the least CPU but gives TiviBro no control over buffering, so Automatic uses it only where it is needed (Dolby Vision, codecs the browser refuses, servers that block the built-in path)" ([COMPATIBILITY.md](https://github.com/ohmybahgosh/TiviBro/blob/main/docs/COMPATIBILITY.md)). The report mentions that TiviBro uses MSE players but not that it makes them the default.
- [#96](https://github.com/lennylxx/webos-iptv-player/issues/96) confirmed (LG UP76906LE, webOS 6.5.3, opened 2026-10-26, still open): clean 4K50 HEVC, system player "jerky, and the app was killed for memory almost immediately" with firmware defaults; better but still jerky with `bufferControl` 10/5/20; Shaka and mpegts.js smooth; mpegts.js about 250 MB, Shaka 340 to 450 MB. That test was HLS with TS segments. Per-channel engine choice was never discussed there; the proposal was one global setting. The maintainer agreed to an opt-in Shaka path for live HLS and refused to ship mpegts.js in the TV app.
- Net: neither default is proven for 1080p50 H.264 TS over HTTP on our TV. Which engine is the default is a result of the first on-TV test, not something to fix in advance.

**C3. lennylxx/webos-iptv-player.**
- Confirmed: Apache-2.0 (`package.json`, LICENSE), `browserslist: ["chrome 53"]`, webOS 4.0 to 26 table in the README, v1.20.0 published 2026-12-12 (`releases.atom`), 740 commits of which 700 by `lennylxx` and 30 by dependabot (`git shortlog`), first commit 2026-03-27, 204 stars, 60 forks.
- Confirmed: "The remote works while the app is in the foreground"; on `visibilitychange → hidden` the app calls Luna `stop`, "which closes the HTTP listener and releases the keepAlive activity" ([lan-service.md](https://github.com/lennylxx/webos-iptv-player/blob/main/docs/lan-service.md)).
- Resolves a "Not confirmed" item: the app does read launch parameters. `src/app.ts` (lines 1583 to 1590 at `3116363`) reads `PalmSystem.launchParams` at cold start and listens for `webOSRelaunch`, but only to tune a reminder's channel key. There is no general "play channel by name" launch parameter.
- "Take the parsers, the stall and reconnect logic and list virtualisation" is not a copy job. At `3116363`: 295 non-test source files and about 112,600 lines; `m3u-parser.ts` is 47 KB and imports the app's types and three utility modules; `xmltv-parser.ts` is 42 KB; the stall and reconnect code lives inside `player-pipeline.ts` (110 KB) and `player.ts` (163 KB). Only small pieces lift cleanly (`json-array-stream.ts`, 4.5 KB; `utils/virtual-list.ts`, `virtual-grid.ts`, `virtual-scroll.ts`). And since the report itself parses on the Pi under Node 24, the Chromium 53 parsers are not needed at all.
- There is no `NOTICE` file in the repository (404); attribution is `LICENSE` plus `THIRD_PARTY_NOTICES.txt`. Copied files need the Apache-2.0 text and a change note, nothing more.
- The TV app is no longer purely native: it redistributes a Shaka DASH bundle (`THIRD_PARTY_NOTICES.txt`) and an opt-in Shaka live path was agreed in #96.

**C4. IPTVnator and TiviBro.**
- Confirmed in [apps/tv/README.md](https://github.com/4gray/iptvnator/blob/master/apps/tv/README.md): "experimental TV edition", webOS 5.x / Chromium 68 as "Compatibility target", later versions "Hardware testing pending", 4.x "Below the current compatibility target", "Streams always play directly on the TV". Confirmed in the main README: the PWA "does not include ... Electron remote-control features". Version 0.26.0 confirmed in `package.json`.
- Wrong: "keeps favourites and history on the TV". The same README says "Favorites optionally sync with the server's Default profile; history and resume stay local."
- Date: the releases feed shows v0.26.0 last updated 2026-12-17, not 2026-12-10 (it may have been edited after publication).
- TiviBro: first commit 2026-10-26 and tag `0.6.0-alpha.366` on 2026-12-23 confirmed. The count was 2,008 commits when checked, 1,910 by the main author and 60 by a second person, so "one author" is slightly off. MIT confirmed.
- None of this changes the conclusion that neither is a base to fork.

**C5. superstation-iptv and miguelglopes/iptv.**
- Wrong: "browser-only". The repository has `tv-apps/` with an Android TV APK and source for Tizen and webOS wrappers. The webOS one is an app titled "Superstation" (`org.superstation.tv`) that asks once for the server address and then does `location.replace(url + '/')`. Its README says the wrappers "haven't been tried on real TVs yet" and the webOS one must be built with `ares-package` ([tv-apps/README.md](https://github.com/austin-72/superstation-iptv/blob/main/tv-apps/README.md)). So the assistant could launch it by name.
- Its automation API is real and documented: `POST /api/v1/devices/{id}/play` with `{"channel": 101}` or `{"title": "…"}`, `POST /api/v1/devices/{id}/command`, `GET /api/v1/devices`, bearer key ([docs/integrations.md](https://github.com/austin-72/superstation-iptv/blob/main/docs/integrations.md)). In the code (`lib/routes-p5.js` at `b34c32f`) the play call answers 404 "That device isn't connected." when the target has no live connection, the device id is a connection id, and a channel is matched by number or by exact name ignoring case. It cannot queue a command for a closed app and it does no tolerant name matching.
- It is not a precedent for the Pi holding the single connection. Its default is "Video goes straight from the provider to the viewer whenever possible", and its relay "still uses one provider connection per viewer, as direct would"; only watch parties fetch a stream once.
- Confirmed: MIT, `server.js` is 430,556 bytes, `web/js/player.js` 294,577 bytes, arm64 image, v3.0.11 on 2026-12-22.
- miguelglopes/iptv confirmed: PolyForm Noncommercial 1.0.0, last commit 2026-05-18, one `app/` folder served by the server and packaged as the IPK, sequential failover because of `max-activated-media-players=1`, `application/x-mpegURL` works where `application/vnd.apple.mpegurl` fails.

**C6. Pending command at cold start.**
- Still an inference; no project documents it end to end. superstation refuses a command for a device that is not connected (C5), and TiviBro's launch API needs launch parameters, which our assistant cannot send.
- The warm case is documented by LG and was listed as unknown: when a running app is launched again, webOS raises `webOSRelaunch` instead of a new launch, and with `handlesRelaunch: false` (the default) the platform shows the app full screen ([app lifecycle](https://webostv.developer.lge.com/develop/guides/app-lifecycle-management), [appinfo.json](https://webostv.developer.lge.com/develop/references/appinfo-json)). The page gives no version range for this.
- The same page says hidden apps are suspended. A connection held by a backgrounded app must not be relied on; the app has to ask the server again on `webOSRelaunch` and on `visibilitychange → visible`.

**C7. Licences.** Confirmed from the texts: GPL FAQ ("You are free to make modifications and use them privately, without ever releasing them"), AGPL section 13 (applies "if you modify the Program"), PolyForm Strict for APL TV (no changes, no distribution), CC BY-NC-SA 4.0 for m3u-editor, no licence visible on sharktie/lg-iptv. One item can be upgraded from UNCONFIRMED: PolyForm Noncommercial 1.0.0 does permit changes and private use ("make changes and new works based on the software for any permitted purpose"; "private entertainment, hobby projects" are permitted purposes).

**C8. One connection.**
- Confirmed for the TV: LG's FAQ says "only one media content, either audio or video, can be played at a time" ([LG FAQ](https://webostv.developer.lge.com/faq/can-i-use-two-video-tags-at-the-same-time)).
- The cited UHF listing says the opposite of the claim's general statement: "Watch ... four streams simultaneously, even if your playlist only support one concurrent connection", through "connection multiplexing", which "needs a fast internet connection and a low-latency playlist" ([App Store](https://apps.apple.com/us/app/uhf-love-your-iptv-player/id6443751726)). So on the TV multiview is ruled out by the platform, and on the phone and Mac it is hard but not impossible. Leaving it out of version one is still right.
- A Pi relay that holds the connection can copy the channel being watched to disk without a second connection. Only recording a different channel is blocked.
- LG's statement about no recording API was read through lennylxx's doc; the LG forum page behind it was not opened.

**C9. Version table.**
- Chromium per version confirmed on LG's own page: 4.x 53, 5.x 68, 6.x 79, 22 87, 23 94, 24 108, 25 120, 26 132 ([LG web engine table](https://webostv.developer.lge.com/develop/specifications/web-api-and-web-engine)). Node versions agree between the two projects; LG's page for them was not opened.
- Wrong: "webOS 26 needs `requiredACG`". LG's guide: webOS 25 and lower do not support ACG; on webOS 26 the field is optional and enforced only if present; from webOS 27 "All apps must include the `requiredACG` field", an empty array if the app makes no Luna calls, and undeclared calls return "Denied method call" ([ACG guide](https://webostv.developer.lge.com/develop/guides/acg-guide)). Declare it from the start and test it on 26, because TVs get upgraded.
- "A 1.5 GB webOS 4 set restarts a full-featured player" is one open report ([#136](https://github.com/lennylxx/webos-iptv-player/issues/136), 2026-12-18) on a rooted TV with other apps installed, no diagnostics attached, cause not established. It is a warning, not a measured limit.

### What should change in the recommendation

1. **Build both playback paths from the first day, with a switch.** Native `<source type="video/mp2t">` and an MSE path (mpegts.js for continuous TS, hls.js for HLS). Choose the default after testing on the real TV. Keep a third lever ready: the provider's `m3u8` output, or a remux to HLS on the Pi.
2. **Redefine the day-one baseline.** "If it stalls in lennylxx's app too, it is the provider or network" does not follow: in #96 native was jerky where MSE was smooth. lennylxx's TV build has no MSE path for live TS: its build script ships only the Shaka DASH bundle and marks hls.js and mpegts.js as desktop-only (`esbuild.config.mjs` at `3116363`). So the baseline needs a second app. TiviBro's IPK is the available one, since its Automatic mode plays through mpegts.js and hls.js; it is an alpha, so use it for this comparison only. Add the account to lennylxx as an Xtream login, which gives PLEX from the first load on webOS 26; an M3U URL also works but only after one failed start, unless the playlist header carries `max-conn`. Run the two apps and VLC on the Mac one after another, since the account allows one stream at a time.
3. **Downgrade the reuse list.** From lennylxx take the build gate (browserslist, `eslint-plugin-compat`, stylelint, esbuild `chrome53`), the documented behaviour (PLEX source type, `bufferControl` only up to Chromium 87, watchdog thresholds) and at most the small utilities named in C3. Write our own player and parsers; parse on the server with npm libraries.
4. **Scope the superstation afternoon.** It can now be launched by name through its webOS wrapper, which makes the trial more useful, but it will show only connection takeover and play-on-device for an app that is already open. It cannot show cold start, tolerant channel matching or a relay that holds the single connection.
5. **Command channel details.** Use `webOSRelaunch` plus `visibilitychange` for the warm case, the pending-command fetch for cold start, and give a pending command a short lifetime so a stale one does not start playing at the next manual launch (our design point, not from a source).
6. **The iPhone path is not verified and probably differs.** "One web client for iPhone and Mac" was not tested by the report or by this check. The report's own superstation quote says the built-in player on Safari and iPhone takes HLS, not raw MPEG-TS. For the iPhone, the provider's `m3u8` output or a remux to HLS on the Pi is therefore the main path, not a spare one. Whether mpegts.js works in iPhone Safari was not checked here (UNCONFIRMED).

### Missed by the report

- **Developer Mode expiry.** LG: Developer Mode is enabled "for a limited time"; when it ends, "the apps you installed while using it are uninstalled" ([Developer Mode app](https://webostv.developer.lge.com/develop/getting-started/developer-mode-app)). The page gives no number of hours (the commonly quoted figures were not confirmed here). An app that the assistant launches by name disappears if the session lapses, so keeping the session alive is part of "installs with no effort". LG's page offers only the EXTEND button; whether renewal can be automated, and whether a rooted TV with Homebrew Channel avoids the expiry, was not checked here (UNCONFIRMED). This also applies to the day-one baseline IPK.
- **Hosted-page wrapper exists as a pattern.** superstation's webOS wrapper is a packaged page that redirects to the server's `http://` address, so the TV UI updates when the server does. Untested on real TVs by its own README; it answers part of the report's open question on hosted apps.
- **Packaged apps call the server from a `file://` origin.** IPTVnator's backend has to allow `file://com.iptvnator.tv...` in `CLIENT_URL` ([apps/tv/README.md](https://github.com/4gray/iptvnator/blob/master/apps/tv/README.md)). If our IPK ships its own pages, the Pi server needs the matching CORS rule.
- **sharktie/lg-iptv targets Chromium 38 (webOS 3) and WebKit (webOS 1 and 2)** per its README. Still unlicensed, so reference only, but it is the only living project below webOS 4 if the TV turns out to be that old.
- **No source measured our actual case**: continuous 1080p50 H.264 TS over HTTP, native against mpegts.js, on any webOS version.
