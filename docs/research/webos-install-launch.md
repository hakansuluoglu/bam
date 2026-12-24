# webOS install, persistence, launch and wake (research, 2026-12-23)

Scope: how to get our own web app onto an LG webOS TV (webOS 4.x to webOS 25/26), keep it installed, and launch/wake it from a home server. All sources were opened on 2026-12-23 unless marked otherwise. "UNCONFIRMED" means I could not verify it in a source I opened.

Version naming used below (marketing name = internal platform): webOS 22 = 7, 23 = 8, 24 = 9, 25 = 10, 26 = 11. The SlopBro README states "webOS 25" is internal webOS 10 (https://github.com/throwaway96/slopbro). TVs from 2022 onward receive platform upgrades: caniroot data lists 2022 OTA IDs (`HE_DTV_W22H_*`) on firmware 33.31.75 = webOS 10.3.2 (https://github.com/webosbrew/caniroot, commit of 2026-12-02). So "model year" does not fix the webOS version; read it from Settings > General > TV Information.

Web engine per version, from LG's table (https://webostv.developer.lge.com/develop/specifications/web-api-and-web-engine):

| webOS TV | Year | Engine |
|---|---|---|
| 4.x | 2018-2019 | Chromium 53 |
| 5.x | 2020 | Chromium 68 |
| 6.x | 2021 | Chromium 79 |
| 22 | 2022 | Chromium 87 |
| 23 | 2023 | Chromium 94 |
| 24 | 2024 | Chromium 108 |
| 25 | 2025 | Chromium 120 |
| 26 | 2026 | Chromium 132 |

Consequence for a hosted UI: a webOS 4.x TV runs Chromium 53, which predates native ES modules and async/await (my knowledge of Chrome release history, not verified in an opened source), so the TV bundle must be transpiled to a single classic script if 4.x has to be supported.

---

## 1. Developer Mode app

**What is needed.** An LG Developer site account, the "Developer Mode" app installed from the LG content store on the TV, sign-in inside that app, then the "Dev Mode Status" toggle, which reboots the TV. For CLI access, turn on "Key Server" in the app and use the six-character, case-sensitive passphrase shown there (https://webostv.developer.lge.com/develop/getting-started/developer-mode-app).

**Session length.** 1000 hours (about 41.7 days). LG staff, 2025-12-22: "maximum Developer Mode session time is now 1000 hours" (https://forum.webostv.developer.lge.com/t/whats-the-way-to-extend-dev-time-with-webos-cli/28033). webosbrew says the same and adds: "Once expired, apps installed via Developer Mode will be removed" (https://www.webosbrew.org/devmode/). Older guides that say 50 hours are outdated.

**When Developer Mode is switched off by the TV** (apps uninstalled, back to the login screen), per LG's page: (a) the TV rebooted ten times while not connected to a network, (b) the TV reboots after the remaining session time ran out. Extension is impossible once the time has run out (https://webostv.developer.lge.com/develop/getting-started/developer-mode-app).

**Other limits.**
- One TV per developer account: logging in on a second TV logs out the first and disables its Developer Mode (https://www.webosbrew.org/devmode/). For a second TV, use a second account.
- Number of apps: no limit is stated on LG's page. UNCONFIRMED whether a hard limit exists.
- Reboots: apps survive ordinary reboots while the session is valid (implied by the two disable conditions above).
- Firmware updates: no official statement. Anecdotes: a 2026-06-05 write-up calls Developer Mode "fragile", says the Key Server toggle resets on power cycles and OTA updates can remove it (https://blog.cuttle.af/domesticating-the-lg-webos-tv/); a 2026-12-02 comment reports that after an automatic update to 43.21.96 LG's boot-time session check deleted `devmode_enabled` and unregistered all developer apps (https://github.com/JulioFerrero/own-your-glass/issues/14; that TV was rooted without a valid session, so it is not a clean data point). Treat "app disappeared" as an expected event the server must detect and repair.
- The Key Server is only needed when adding the TV to the CLI or Dev Manager (https://www.webosbrew.org/devmode/). SSH itself is port 9922, user `prisoner`, jailed to `/media/developer/apps/` (https://blog.cuttle.af/domesticating-the-lg-webos-tv/).

**Automatic renewal. Three known mechanisms:**

1. Official, CLI: `ares-launch com.palmdts.devmode -p extend=true -d DEVICE` (LG staff, 2025-12-22; `ares-extend-dev` was removed in CLI v3.0.0) (https://forum.webostv.developer.lge.com/t/whats-the-way-to-extend-dev-time-with-webos-cli/28033). This launches the Developer Mode app on screen, so run it when the TV is on and idle. UNCONFIRMED: whether it works on every webOS version, and whether the app must be closed again afterwards.
2. Unofficial HTTPS endpoint: `https://developer.lge.com/secure/ResetDevModeSession.dev?sessionToken=TOKEN`, with the token read from the TV file `/var/luna/preferences/devmode_enabled`. This is what webOS Dev Manager's "Automatic Developer Mode Renewal" dialog generates (source: https://github.com/webosbrew/dev-manager-desktop, files `src/app/info/renew-script/renew-script.component.html` and `src-tauri/src/plugins/devmode.rs`, which also uses `CheckDevModeSession.dev`). Ready-made tool: `gabe565/webos-dev-mode` (Go, MIT, v0.0.1 of 2024-12-10, repo pushed 2026-12-19, has `linux_arm64` builds and a Docker image; commands `extend`, `cron`, `check`; token via `ares-novacom --run 'cat /var/luna/preferences/devmode_enabled; echo'`) (https://github.com/gabe565/webos-dev-mode).
3. Remote-key simulation: wake the TV, open the Developer Mode app, press DOWN, DOWN, ENTER over SSAP (https://elis.nu/blog/2022/07/keeping-webos-developer-mode-alive-with-home-assistant/).

**Conflict.** The 2022-07-25 blog above reports that method 2 returned `200 OK` with plausible JSON but "the session never extended", which is why its author moved to method 3. Dev Manager (latest v1.99.21, 2026-10-31) and gabe565's tool still ship method 2 in December 2026, and webosbrew still says "Renew steps can be done automatically" (https://www.webosbrew.org/rooting/). I trust the maintained tools over one 2022 report, but the server must verify, not assume: call `check` (or `CheckDevModeSession.dev`) before and after, and fall back to method 1.

---

## 2. Rooting and Homebrew Channel

**State of exploits, late 2026.** The landscape changed sharply in the last quarter of 2026; LG is patching actively. The stable webosbrew page is stale (it still says "As of January 2025, no patched firmware exists" for faultmanager; https://www.webosbrew.org/rooting/). The current picture comes from the caniroot data set (https://github.com/webosbrew/caniroot, last commits 2026-12-02 to 2026-12-06) and the exploit repositories. My own count over `src/exploits.gen.js` (entries = OTA-ID/codename pairs; "patched" = a patched firmware is recorded):

| Exploit | Entries | Entries with a recorded patch | Notes and source |
|---|---|---|---|
| RootMyTV | 102 | 93 | webOS 3 to 6, patched 2022 (https://www.webosbrew.org/rooting/) |
| crashd / WTA | 85 / 57 | 69 / 56 | crashd patched April 2024 (same page) |
| DejaVuln | 98 | 54 | webOS 3.5+; all 2018/2019 platform entries (W18, W19) unpatched in the data |
| faultmanager | 109 | 61 | webOS 4.0+; all W18/W19 entries unpatched in the data |
| DangBro | 71 | 26 | webOS 7.x to "webOS 25", DVB-tuner models only, browser-assisted, removes the Developer Mode app (https://github.com/azoffshowy/dangbro) |
| SlopBro | 136 | 19 | jsserver bug, used on webOS 4 to 11; "not expected to work on webOS 10 and 11 firmware released since about 2026-10-10"; Python 3.8+, needs SSAP pairing; AGPL-3.0 (https://github.com/throwaway96/slopbro) |
| ManifestBro | 118 | 0 | webOS 5.3.0 to 11.2.0, no Developer Mode needed, SSDP + SSAP pairing, installs Homebrew Channel; its README already lists patched firmware 04.56.80, 33.18.15, 33.31.90; AGPL-3.0 (https://github.com/slatinsky/manifestbro) |

Reading by platform: webOS 4.x TVs (2018-2019) are rootable today with three independent exploits and no recorded patches. webOS 5 to 26 depends on the exact firmware build, and the newest method (ManifestBro) began to be patched in December 2026: a community guide logged patched builds 33.31.90 (2026-12-04), 04.56.80 = webOS 7.5.9 (2026-12-07) and 03.30.58 (2026-12-09), and advises not updating at all (https://tv.slada.sk/guides/rooting-guide). caniroot records zero ManifestBro patches, so its data lags; where the two disagree, trust the exploit author's README and the dated guide log. Check the exact model and firmware at https://cani.rootmy.tv before touching anything.

**What Homebrew Channel adds** (MIT; https://github.com/webosbrew/webos-homebrew-channel):
- Without root: an app store for homebrew IPKs with updates; a Luna service for other homebrew apps.
- With root: root exec service, startup hooks (executable scripts in `/var/lib/webosbrew/init.d` run at boot; guide at https://www.webosbrew.org/develop/guides/startup-script/), SSH (default password `alpine` until keys are set) and Telnet, telemetry blocking, a failsafe mode after a boot crash. ManifestBro's README additionally names a "Block system updates" setting.
- No 1000-hour renewal on rooted TVs (https://www.webosbrew.org/rooting/).

**Risks.**
- webosbrew: software rooting "is generally safe"; reckless system changes can brick the TV; root across firmware updates is "not guaranteed" (https://www.webosbrew.org/rooting/).
- A lost root may not be recoverable once the firmware is patched, so rooted TVs have to stay off updates (DNS-block update domains) (https://tv.slada.sk/guides/rooting-guide).
- Root and Developer Mode interact badly and inconsistently: one guide says installing the Developer Mode app while rooted removes root (https://tv.slada.sk/guides/rooting-guide); a 2026-11-29 report on firmware 43.21.87 says the opposite, that uninstalling it wiped Homebrew Channel because `/media/developer` was deleted at boot; another user on 43.21.94 saw neither (https://github.com/JulioFerrero/own-your-glass/issues/14).
- Factory reset removes root; warranty service returns the TV on the newest firmware (https://tv.slada.sk/guides/rooting-guide).

Verdict for this project: root is an optional upgrade, not the base path. It requires a firmware freeze and an exploit that may be gone by the time the TV model is known.

---

## 3. Tooling

- Package: `@webos-tools/cli`, version 3.2.6 published 2026-09-08, Apache-2.0, `engines.node >= 20.0.0`, `os: darwin, linux, win32`, no `cpu` restriction (npm registry metadata, queried with `npm view @webos-tools/cli` on 2026-12-23; page https://www.npmjs.com/package/@webos-tools/cli). Install: `npm install -g @webos-tools/cli`, verify with `ares -V` (https://webostv.developer.lge.com/develop/tools/cli-installation).
- Conflict: LG's install page still recommends Node 14.15.1 to 16.20.2 and lists only Windows 10, Ubuntu 20.04+, macOS 10.13+ "64-bit". The npm metadata of the current release says Node >= 20. Trust the npm metadata; the docs page is stale.
- macOS arm64 and Raspberry Pi (Debian arm64, Node 24): the package is JavaScript (`ssh2`, `express`, `ar-async` etc. in its dependency list) with no CPU restriction, so both should work. UNCONFIRMED by an actual run on a Pi; make it the first smoke test.
- Commands (https://webostv.developer.lge.com/develop/tools/cli-dev-guide):
  - `ares-setup-device --add tv -i "host=TV_IP" -i "port=9922" -i "username=prisoner"`
  - `ares-novacom --device tv --getkey` (Key Server on, enter passphrase)
  - `ares-package --no-minify APP_DIR` (also takes service dirs; `-o OUT_DIR`)
  - `ares-install --device tv app.ipk`; `--list`; `--remove APP_ID`
  - `ares-launch --device tv APP_ID --params "{'k':'v'}"`; `--close APP_ID`; `--running`
  - `ares-inspect --device tv --app APP_ID --open` (remote Web Inspector)
  - `ares-device -d tv -i` (system info), `-r` (resource usage)
- Alternatives: webOS Dev Manager v1.99.21 (2026-10-31, Apache-2.0) with a universal macOS DMG and Linux arm64 `.deb`/AppImage, GUI install plus renewal-script generator (https://github.com/webosbrew/dev-manager-desktop). Manual key fetch without the CLI: `curl http://TV_IP:9991/webos_rsa`, decrypt with the passphrase, then plain `ssh -p 9922 prisoner@TV_IP` with `ssh-rsa` algorithms enabled (https://blog.cuttle.af/domesticating-the-lg-webos-tv/).

So the Pi can hold the device key and (re)install, launch, inspect and renew without the Mac.

---

## 4. Hosted web app pattern

**Official support.** LG documents it as an app type: a "local dummy app" whose `index.html` redirects to a server; "content, including new feature code, can change at any time without pushing updates to devices". Template: `ares-generate -t hosted_webapp NAME`. Redirect by `<meta http-equiv="refresh" content="0;url=http://...">` or `location.href = 'http://...'`; LG's own samples use an `http://` URL (https://webostv.developer.lge.com/develop/getting-started/web-app-types; sample https://github.com/webOS-TV-app-samples/HostedWebApp). CLI hosted mode (`ares-launch --hosted`) does not support JS services (https://webostv.developer.lge.com/develop/tools/cli-dev-guide).

**Two proven shapes.**
- A. Redirect shell: the IPK's page navigates the top frame to `http://PI:PORT/tv/`. The page then has a normal HTTP origin.
- B. Iframe shell (what Jellyfin ships in the LG store): the packaged `file://` page keeps the Luna bridge, loads the server's web UI into `#contentFrame`, injects a script into `contentFrame.contentDocument`, and the UI talks back with `window.top.postMessage` (source: https://github.com/jellyfin/jellyfin-webos, `frontend/js/index.js`, `frontend/js/webOS.js`, `frontend/appinfo.json`; MPL-2.0). This also shows that a packaged `file://` app can script a cross-origin HTTP frame on webOS.

**Restrictions.**
- Packaged (`file://`) pages: `<script type="module">` fails ("Cross origin requests are only supported for protocol schemes: http, data, chrome, https"); LG staff answer, 2026-08-20: serve the HTML from a server, use a hosted app (https://forum.webostv.developer.lge.com/t/module-script-loads-blocked-under-file-origin-for-installed-webos-app-no-cors-workaround-found/28351). Keep the shell tiny and module-free.
- Cross-origin `fetch`/XHR from a packaged app: LG staff, 2026-06-18/19: packaged apps "do not have a CORS origin"; "To execute HTTP requests, please use a hosted web app" (https://forum.webostv.developer.lge.com/t/how-are-we-supposted-to-handle-cors-with-a-non-hosted-app/28241). This conflicts with Jellyfin's packaged shell, which does contact arbitrary servers. Resolution for us: do all networking from the hosted origin, same-origin to the Pi, and let the Pi send permissive CORS headers anyway.
- Cookies only work in hosted apps: "the webOS TV platform does not support cookies on packaged web apps (file scheme)" (https://webostv.developer.lge.com/develop/specifications/web-api-and-web-engine).
- Mixed content: serve the TV app over plain `http://` on the LAN. If the page were HTTPS, `fetch()`/XHR/iframes to `http:` are blocked, and `<video src>` to an `http:` IP-address host is blocked rather than upgraded (https://developer.mozilla.org/en-US/docs/Web/Security/Mixed_content). With an all-HTTP page and an HTTP provider (or the Pi as proxy) there is no mixed content. `ws://` from an HTTP page is not covered by that source but follows the same rule (UNCONFIRMED in an opened source).
- Luna / webOSTV.js from the hosted origin: LG documents that any app can include webOSTV.js (`webOS.service.request`), and LG staff, 2025-05-12, state the API is not available to pages in the TV browser: "webOS TV API is for webOS TV apps" (https://forum.webostv.developer.lge.com/t/using-webostv-js-api-from-web-page-opened-in-the-browser/25678). Whether `PalmServiceBridge` remains available after a shape-A redirect to an arbitrary LAN HTTP origin is UNCONFIRMED in an opened source. Shape B avoids the question. Our player needs no Luna call for basic playback, so start with A and keep B as the fallback if a Luna call becomes necessary.
- No resilience by default: if the Pi is down, a redirect shell shows a browser error. The shell should probe the server first and show its own "server not reachable, retry" screen.

**appinfo.json fields that matter** (https://webostv.developer.lge.com/develop/references/appinfo-json):
- `id` (reverse-DNS, lowercase; not `com.palm`, `com.webos`, `com.lge`, `com.palmdts`), `title` (the display name the voice assistant will launch by; make it unique and easy to say), `type: "web"`, `main`, `icon` 80x80, `largeIcon` 130x130, `version`.
- `disableBackHistoryAPI: true` so the app receives the Back key itself (Jellyfin sets it).
- `handlesRelaunch`: `false` (default) brings the app to the foreground immediately on relaunch; `true` lets it run code in the background first and call `PalmSystem.activate()`.
- `resolution`: `1920x1080` or `1280x720`; "UHD isn't supported for web apps". This is the UI surface; video is composited by the media pipeline. Whether 4K video plays at native resolution under a 1080p UI is a player question outside this report (UNCONFIRMED here).
- `splashBackground` 1920x1080, `iconColor`, `requiredMemory`.

---

## 5. Launch behaviour

**Events** (https://webostv.developer.lge.com/develop/guides/app-lifecycle-management, https://webostv.developer.lge.com/develop/references/webos-event, https://webostv.developer.lge.com/develop/getting-started/app-lifecycle):
- `webOSLaunch` on `document`: fired after `DOMContentLoaded` when the app starts (icon, `ares-launch`, Application Manager `launch`). Launch parameters are in `event.detail`.
- `webOSRelaunch`: fired instead when the app is already running and gets launched again; with `handlesRelaunch: false` the app is shown full screen right away.
- `visibilitychange` / `document.hidden`: hidden when another app comes to the foreground, visible when re-selected. LG recommends the standard event over `webkitvisibilitychange`.
- `webOSDev.launchParams()` returns the parameters when the events do not fire (https://webostv.developer.lge.com/develop/references/webostvjs-webosdev).
- Version difference: webOS 4.x and lower only expose `PalmSystem`; 5.0+ expose `PalmSystem` and `webOSSystem` (lifecycle-management page).
- Caveat: a forum thread reports `event.detail` undefined and `launchParams()` empty in app-to-app launches (seen only as a search-result snippet for https://forum.webostv.developer.lge.com/t/pass-params-to-deeplinked-app/1488; not opened, UNCONFIRMED).

**SSAP calls from a LAN client.**
- Transport: `wss://TV:3001` on newer TVs, `ws://TV:3000` on older ones (https://github.com/hobbyquaker/lgtv2). Omit the `Origin` header or the TV closes with "invalid origin" (https://blog.cuttle.af/domesticating-the-lg-webos-tv/).
- Pairing: every client sends `register` with a permissions manifest and `pairingType: PROMPT`; the user accepts once on the TV; the TV returns a `client-key` that is reused for later connections (https://github.com/hobbyquaker/lgtv2; manifest in https://github.com/home-assistant-libs/aiowebostv `aiowebostv/handshake.py`, permissions include `LAUNCH`, `LAUNCH_WEBAPP`, `APP_TO_APP`, `CLOSE`, `READ_INSTALLED_APPS`, `READ_RUNNING_APPS`). Without requested permissions calls answer 401 (https://blog.cuttle.af/domesticating-the-lg-webos-tv/). So all of the calls below need a paired key; none is anonymous.
- `ssap://system.launcher/launch` with `{id}`, `{id, contentId}` or `{id, params}` (aiowebostv `launch_app`, `launch_app_with_content_id`, `launch_app_with_params` in `aiowebostv/webos_client.py`).
- `ssap://com.webos.applicationManager/launch` with `{id, params}`; `listLaunchPoints` (id to title map, which is how a client resolves a display name); `getForegroundAppInfo` (subscribable) (https://github.com/hobbyquaker/lgtv2).
- `ssap://system.launcher/open` with `{target: URL}` opens the browser; `ssap://system.launcher/close` with `{id}`; `system.launcher/getAppState` returns 403 on webOS 6.0 (same source).
- A developer-mode app is launchable this way: a 2026 write-up launches dev-installed Kodi with `ssap://com.webos.applicationManager/launch {"id":"org.xbmc.kodi"}` on a webOS 23+ TV (https://blog.cuttle.af/domesticating-the-lg-webos-tv/).
- Anecdote: keep one SSAP client connected at a time; several clients "can cause app launches to misfire" (https://gist.github.com/mvennarini/6857f25a1526ae278af1f94152735f72, 2026-08-22, webOS 25). This argues for leaving SSAP to the existing assistant.
- An off TV accepts no SSAP; it needs Wake-on-LAN ("Mobile TV On") first (same gist). The assistant already handles power-on.

**Background behaviour.**
- States are Launched (foreground) and Suspended (background); a suspended app "can be suspended briefly for specific background tasks" (https://webostv.developer.lge.com/develop/getting-started/app-lifecycle).
- LG staff, 2023-09-20, on a hosted app killed after using Netflix/YouTube: background apps can be closed when memory runs short, this is "normal operation", and no API prevents it (https://forum.webostv.developer.lge.com/t/hosted-web-application-is-getting-killed-in-background/3958).
- `keepAlive` is a webOS OSE app property, seen only in a search snippet of https://www.webosose.org/docs/guides/core-topics/application-management; it is absent from the webOS TV appinfo.json reference. Do not rely on it.
- Whether JavaScript timers and an open WebSocket keep running while a webOS TV app is hidden is UNCONFIRMED (no opened source states it). Design for "paused or dead".

**Design consequence.** The assistant launches by display name without params, so the app must pull:
1. Voice or phone calls `POST /api/tv/play {channel}` on the Pi; the server stores a pending command with a short expiry.
2. The assistant powers the TV on and launches the app by name over SSAP.
3. On `webOSLaunch`, `webOSRelaunch` and `visibilitychange` (visible), the TV app (re)opens its WebSocket/SSE to the Pi and receives the pending command. While it is in the foreground the same socket delivers commands instantly.
Launch params then become an optional fast path, not a dependency.

---

## 6. No-install alternative: built-in browser over SSAP

`ssap://system.launcher/open {"target": "http://PI/tv"}` opens the TV browser at the URL (https://github.com/hobbyquaker/lgtv2; app id `com.webos.app.browser` in https://gist.github.com/mvennarini/6857f25a1526ae278af1f94152735f72). Why it is worse:
- The browser shows address bar, tabs and buttons; its full-screen button could not be triggered from the remote in a 2025-06-25 Home Assistant report, which had no answer (https://community.home-assistant.io/t/open-browser-in-fullscrean/904835).
- No webOS APIs: "webOS TV API is for webOS TV apps. Please use it only on webOS TV app" (LG staff, 2025-05-12, https://forum.webostv.developer.lge.com/t/using-webostv-js-api-from-web-page-opened-in-the-browser/25678).
- No launcher tile and no app id, so "launch by display name" is impossible; the caller must send the URL.
- Back, colour and media keys belong to the browser, not the page (UNCONFIRMED in an opened LG source; the fullscreen report above is consistent with it). Media pipeline parity between browser and app engine is UNCONFIRMED (a forum snippet says the webOS 22 browser uses the same Chromium 87; not opened).
Use it only as a zero-install demo or emergency fallback.

---

## 7. Other TV platforms (portability check only)

**Samsung Tizen.** Developer mode: Apps panel, type `12345`, set Developer mode On, enter the host PC IP, reboot; a certificate profile is required; USB installation is no longer supported (https://developer.samsung.com/smarttv/develop/getting-started/using-sdk/tv-device.html). TizenBrew (GPL-3.0) installs on Tizen 3.0+ (2017+) through TizenBrew Installer; "on Tizen 7 or above, you'll be prompted to sign in to your Samsung account" to create a Samsung certificate; the USB demo-package route is dead; CLI route is `sdb devices` and `tizen install -n app.wgt` (https://github.com/reisxd/TizenBrew, `docs/README.md`). The app is a web app (`.wgt`), so the same hosted UI is portable with a different shell and key map. Expiry behaviour and whether `sdb`/`tizen` run on a Pi are UNCONFIRMED.

**Android TV / Google TV.** Enable Developer options (Settings > About > Build, several presses), turn on USB debugging, install via adb; the APK needs a `LEANBACK_LAUNCHER` activity or it does not appear in the TV UI (https://developer.android.com/training/tv/get-started/create). No session expiry. A WebView shell would reuse the web UI; a native player (ExoPlayer/libVLC) would be a separate codebase. WebView playback quality for MPEG-TS/HEVC on TV devices is UNCONFIRMED here.

**Apple TV.** Sideloading is by Apple-ID signing with periodic refresh; `atvloadly` (AGPL-3.0) runs as a Docker service, pairs with the Apple TV and refreshes automatically; a free Apple ID allows 10 app IDs and 3 active apps; newly released tvOS versions are "generally unsupported" (https://github.com/bitxeno/atvloadly). The 7-day free-signing expiry and the absence of a public WKWebView on tvOS come from search-result snippets only (UNCONFIRMED in an opened source). If true, Apple TV needs a native app and is the one platform the web UI does not port to.

Portability summary: web UI + thin shell covers webOS and Tizen directly and Android TV via WebView; Apple TV is a separate native project.

---

## Recommendation

**Path: Developer Mode + a thin shell IPK + everything else automated from the Pi.** No root in the base design.

Why: it works on every webOS version from 4.x to 26 regardless of firmware, uses only LG's official mechanism plus a CLI that runs on the Pi, and the single recurring chore (1000-hour renewal) is automatable. Root removes the renewal but depends on an exploit that LG has been closing build by build since October 2026 and forces a firmware freeze; revisit it only once the exact model and firmware are known and https://cani.rootmy.tv shows an unpatched method.

**Shell app.** One IPK, a few files: `appinfo.json` (unique `title`, `disableBackHistoryAPI: true`, `handlesRelaunch: false`, `resolution: "1920x1080"`), icons, and an ES5 `index.html` that probes the Pi and then navigates to `http://PI:PORT/tv/` (shape A), showing a local retry screen if the Pi is unreachable. Keep the iframe + `postMessage` bridge (shape B, Jellyfin's pattern) as the fallback if Luna access is needed. The real app is served by the Pi over plain HTTP and updates without reinstalling.

**One-time steps for the household.**
1. On a phone or Mac: create an LG Developer account at https://webostv.developer.lge.com.
2. On the TV: install "Developer Mode" from the LG content store.
3. Open it, sign in with that account, switch "Dev Mode Status" on; the TV reboots.
4. Open it again, switch "Key Server" on, read the six-character passphrase.
5. On the Pi's setup page (phone or Mac browser): type the passphrase and press "Install". If the assistant is not already paired, accept the pairing prompt on the TV.
6. In the router: give the TV a fixed IP (DHCP reservation). Keep the TV on the network, since ten offline reboots disable Developer Mode.

**What the Pi automates afterwards.**
- Discovery and registration: `ares-setup-device`, `ares-novacom --getkey` with the passphrase.
- Build and install: `ares-package`, `ares-install`; later shell updates the same way (rare, because the UI is hosted).
- Renewal, daily: check remaining time, then extend via `ResetDevModeSession.dev?sessionToken=...` (token from `/var/luna/preferences/devmode_enabled`) or `gabe565/webos-dev-mode cron`; verify the remaining time actually increased; otherwise run `ares-launch com.palmdts.devmode -p extend=true` when the TV is on and idle.
- Health check, daily: `ares-install --list` contains our app id. If not (expiry, firmware update, logout), reinstall automatically when SSH still works; otherwise notify the owner to repeat steps 3 to 5.
- Remote debugging: `ares-inspect` from the Pi or Mac.
- Playback control: pending-command queue plus WebSocket/SSE as in section 5; the assistant keeps doing power-on and launch-by-name.

**Not automatable:** steps 1 to 5 (account sign-in and the Dev Mode toggle happen on the TV), and re-login if LG invalidates the session.

---

## Not confirmed

- The TV's model, webOS version and firmware; every version-dependent statement above branches on this.
- Whether `@webos-tools/cli` 3.2.6 actually runs on Raspberry Pi OS/Debian arm64 with Node 24 (metadata says it should; not executed).
- Whether the `ResetDevModeSession.dev` endpoint reliably extends sessions in December 2026 (maintained tools use it; one 2022 report says it returned 200 without effect).
- Whether `ares-launch com.palmdts.devmode -p extend=true` works on all webOS versions.
- Any hard limit on the number of Developer Mode apps; exact behaviour of Developer Mode across firmware updates; whether the SSH key and passphrase change after a re-login.
- Whether `PalmServiceBridge`/webOSTV.js works after a top-level redirect to a LAN HTTP origin, and whether `disableBackHistoryAPI` still applies after that redirect.
- Whether a hidden webOS TV app keeps JavaScript timers and WebSockets alive, and for how long.
- Whether launch `params` sent over SSAP reliably reach `event.detail` on every webOS version (one unopened thread reports failures).
- Remote-key delivery and media-pipeline parity in the built-in browser.
- 4K video under a 1920x1080 app surface (player question, out of scope here).
- The SSD Secure Disclosure advisory titled "LG webOS TV Second Screen Gateway Pairing Bypass and Unauthenticated RCE" (https://ssd-disclosure.com/lg-webos-tv-second-screen-gateway-pairing-bypass-and-unauthenticated-rce/) appeared in search results but could not be opened; its affected versions and fix status are unknown to me. It suggests the pairing requirement in section 5 may not hold on unpatched firmware and that the TV should stay on a trusted LAN.
- Latest Homebrew Channel release version and date; exact dates of the last commits to SlopBro, ManifestBro and DangBro (GitHub API rate limit).
- Whether tv.slada.sk and `slatinsky/manifestbro` are the same author.
- tvOS: 7-day free signing and lack of a public web view (snippets only). Tizen: sideload expiry and Pi-side tooling.

---

## Verification

Adversarial check of the eleven load-bearing claims, done 2026-12-23 by a second agent. Every URL below was opened today unless marked "search snippet only". "Independent" means a source the report did not rely on.

### Verdicts

| # | Claim (short) | Verdict | What changes |
|---|---|---|---|
| 1 | Developer Mode: account, 1000 h, expiry/ten offline reboots, one TV per account | Confirmed | Add a third disable condition and two 2025-2026 failure modes (below) |
| 2 | Renewal automatable two ways; verify after each renewal | Partly | The mechanisms exist; a server-side check is not end-to-end proof, the TV counter is no signal, and the 2022 "conflict" has a likely explanation |
| 3 | `@webos-tools/cli` 3.2.6 should run on macOS arm64 and on the Pi | Partly | Metadata confirmed; three open, unanswered bugs hit exactly the commands we need |
| 4 | Hosted web app is an official LG app type | Confirmed | None |
| 5 | Jellyfin iframe shell is a proven fallback | Confirmed | One independent Dec-2026 indication that framed pages get the Luna bridge on webOS 25 |
| 6 | Serve the TV app over plain HTTP; mixed-content and cookie rules | Partly | Conclusion holds; the blocking behaviour quoted from MDN applies only to the newer engines |
| 7 | Engine table Chromium 53 to 132; PalmSystem vs webOSSystem | Confirmed | None |
| 8 | Launch events, `handlesRelaunch`, SSAP launch endpoints | Confirmed | Do not depend on `webOSLaunch` firing in the redirected document |
| 9 | Every SSAP launcher call needs a paired client | Partly | True by design; two pairing-bypass vulnerabilities exist, one disclosed 2026-10-12 |
| 10 | Background apps cannot be relied on | Confirmed | "Unconfirmed" should become "assume media stops at once and JS after an unknown delay" |
| 11 | Rooting is firmware-dependent and closing | Confirmed | Counts reproduced from the data file |

### Details and corrections

**1. Developer Mode (confirmed).**
- LG's page, verbatim: Developer Mode is disabled "After the TV reboot ten times while the TV is not connected to a network" and "After the TV reboot when the remaining session time has run out"; "the installed apps that you were using on Developer Mode are uninstalled"; "If the session time runs out, you cannot extend the session time" (https://webostv.developer.lge.com/develop/getting-started/developer-mode-app). Both conditions are evaluated at reboot.
- Independent, LG forum admin `narae0.kim`, 2024-04-11 and 2024-04-16: a third condition, "After the TV reboot when you sign in to another TV with the same account", and for several TVs "Yes, you need multiple accounts" (https://forum.webostv.developer.lge.com/t/developer-mode-keeps-login-me-out-before-999h-run-out/6428). The same thread is a user report of Developer Mode signing out and deleting all dev apps with 999 h on the clock; LG's answer was "there are no more limitations and known issues". So unexplained early loss is reported and not acknowledged.
- Missed, new in 2026: the Developer Mode app itself failed to install ("Cannot install. Try again.") on an OLED77G4 with webOS 26 (11.2.0-3703), reported 2026-09-28; LG answered on 2026-12-09 that the app "has been updated to v2.1.6", with no confirmation that it fixed the problem (https://forum.webostv.developer.lge.com/t/unable-to-install-developer-mode-app-on-lg-up7500pvg-webos-6-4-0-22/19563). Owner step 2 can therefore fail on current firmware.
- Missed: a "requestLogin error" at sign-in in the Developer Mode app, opened 2025-12-23, last staff reply 2026-01-07, unresolved in the thread (https://forum.webostv.developer.lge.com/t/developer-mode-request-login-error/28037). Owner step 3 can also fail; LG's suggested workaround is to sign in on the developer website first.
- Still unverifiable: an app-count limit, and official behaviour across firmware updates.

**2. Renewal (partly).**
- Confirmed: the forum answer of 2025-12-22 is from a forum admin (`narae0.kim`, staff/admin flags set in the thread JSON) and gives `ares-launch com.palmdts.devmode -p extend=true -d DEVICE`; the removed command is spelled "ares-extended-dev" in the answer (https://forum.webostv.developer.lge.com/t/whats-the-way-to-extend-dev-time-with-webos-cli/28033.json).
- Independent, and it changes the design: webosbrew/dev-manager-desktop issue #256 (opened 2024-10-01, LG C2, webOS 8.3.0). The reporter saw `ResetDevModeSession.dev` return `{"result":"success","errorCode":"200","errorMsg":"GNL"}` while the TV's timer did not move. Maintainer `mariotaku` explained: the endpoint resets the timer on LG's server; the TV checks the token only at boot, so the on-screen counter is cosmetic until a power cycle; the app's EXTEND button does the same API call plus a display refresh. He suggested launching `com.palmdts.devmode` with `{"extend":true}`, noting that this needs the TV on while the API method does not. The reporter confirmed on 2024-10-18 that `ares-launch com.palmdts.devmode -p '{"extend":true}'` works, and said it also resets the timer while the TV sleeps with Quick Start+ enabled (https://github.com/webosbrew/dev-manager-desktop/issues/256; statements paraphrased from the thread).
- Correction 1 (hypothesis, not proven): this may explain the 2022 blog. I opened it: the author (2021 TV, webOS 5.4, 50-hour sessions at the time) got "a `200 OK` back from LG with some JSON" and wrote "the session never extended from this method", without saying how that was measured (on-screen counter, reboot, or apps removed). If it was the on-screen counter, issue #256 accounts for it. Since that is unknown, keep both methods.
- Correction 2: the report already says to call `check` / `CheckDevModeSession.dev` before and after, which is right (server-side remaining time, e.g. `"errorMsg":"999:58:40"` in the same issue). What to add: the TV's on-screen counter is not a signal, because it does not move until the next boot; and a server-side success is still not end-to-end proof, because the TV validates the token only at boot. The real test, to run once on the owner's TV, is: renew by API only, wait past the original expiry or compare before/after, reboot the TV, and confirm the app is still installed.
- Correction 3: the extend launch is known to work in the JSON form `-p '{"extend":true}'` (user-tested 2024) and is given by LG as `-p extend=true` (2025). Try the JSON form first on the real TV.
- Dev Manager v1.99.21 (31 Oct 2026) still maintains the feature: its notes list persisting developer mode renewal tokens across restarts (#436) and hardened renewal-script error handling (#445) (paraphrased); the dialog text says the script "can be executed anywhere in your local area network" (https://github.com/webosbrew/dev-manager-desktop/releases, and `renew-script.component.html` in that repo).
- `gabe565/webos-dev-mode`: README confirms `extend`, `cron`, `check`, the token command, MIT and a Docker image at `ghcr.io/gabe565/webos-dev-mode`; its issue list has only two Renovate housekeeping issues and no failure reports (https://github.com/gabe565/webos-dev-mode). I could not confirm the `linux_arm64` artefact or the v0.0.1 date from a page I opened: UNCONFIRMED by me.
- A failed automation attempt exists: a Jellyfin forum user (2024-08-31) scheduled Dev Manager's script on a NAS and reported that it did not work, no cause given (https://forum.jellyfin.org/t-lg-tv-developer-mode-renewal-automation).
- Unverifiable: whether the session token changes after a re-login, and whether either method works on webOS 4.x.

**3. CLI (partly).**
- Confirmed from the npm registry JSON: 3.2.6 published 2026-09-08T06:49:22Z, `latest` = 3.2.6, Apache-2.0, `engines.node >=20.0.0`, `os` darwin/linux/win32, no `cpu`, no `optionalDependencies`; the only install script is `scripts/postinstall.js`, which just `chmod 666`s eleven JSON files under `files/conf` (https://registry.npmjs.org/@webos-tools/cli, https://raw.githubusercontent.com/webos-tools/cli/master/scripts/postinstall.js). Nothing architecture-specific.
- Confirmed, Node 24: CHANGELOG 3.2.4 (2026-05-28) "Updated ssh2 to ensure full compatibility with Node.js 24"; issue #15 was closed that day by a collaborator stating 3.2.4 works on Node 24 (https://raw.githubusercontent.com/webos-tools/cli/master/CHANGELOG.md, https://github.com/webos-tools/cli/issues/15). Do not use any CLI older than 3.2.4 on Node 24 (`isDate is not a function`).
- Confirmed, LG's install page is stale: it still says "Node.js (Recommended versions: 14.15.1 - 16.20.2)" (https://webostv.developer.lge.com/develop/tools/cli-installation).
- Refuting evidence for "should just work", all open with no maintainer reply:
  - Issue #32: `ares-install` fails with "Handshake failed: signature verification failed" on webOS 6.5.3, and on 2026-10-03 on an OLED83C4 with webOS 25 (10.3.1) using CLI 3.2.6, Node 22.22.2, OpenSSL 3.5.8, Fedora 43. Suspected cause is the TV's old SSH server (ssh-rsa/SHA-1) against the host's crypto. My inference, not confirmed: Fedora disables SHA-1 signatures system-wide and its Node uses the system OpenSSL, so Debian 12 with a NodeSource/official Node build may not be affected (https://github.com/webos-tools/cli/issues/32).
  - Issue #51 (2026-10-02): one report on macOS with CLI 3.2.6 (Node 26, also reproduced on Node 22) of "Callback was already called" from the connection probe; the reporter says `ares-device`, `ares-install` and `ares-launch` work after a one-line guard in `lib/base/novacom.js` (https://github.com/webos-tools/cli/issues/51). A single unanswered report, CPU architecture not stated, no Linux data. It is a reason to test the Mac too before assuming it works, and a reason to prefer the Pi as the one place that talks to the TV.
  - Issue #27 (2025-04-21): `ares-novacom --getkey` "Failed to get ssh private key" on webOS 24 (9.2.1); a commenter traced a related failure to an absolute key path being joined twice (https://github.com/webos-tools/cli/issues/27). Keep the key path relative.
  - Issue #54 (2026-12-17): request to drop Node 20; backlog (https://github.com/webos-tools/cli/issues/54).
- Missed, and it makes household step 5 feasible: `ares-novacom` has an undocumented `--passphrase` (`-pass`) option, so the key fetch can be scripted with no terminal prompt: `ares-novacom --device tv --getkey --passphrase ABC123`. The CLI logs the passphrase at info level (`bin/ares-novacom.js` in https://github.com/webos-tools/cli). LG's CLI guide does not document the flag.
- Missed fallback: `webosbrew/ares-cli-rs` (Rust, Apache-2.0), single native binaries with Linux aarch64 archives and arm64 `.deb` packages, implementing `ares-setup-device`, `ares-novacom`, `ares-package`, `ares-install`, `ares-launch`, `ares-shell`, `ares-push`/`ares-pull`, and sharing the device list file with the official CLI (https://github.com/webosbrew/ares-cli-rs). No `ares-inspect`. Latest release version and date not visible: UNCONFIRMED.
- No report of anyone running the official CLI on a Raspberry Pi was found. It remains the first smoke test, with ares-cli-rs and plain `ssh -p 9922` as fallbacks.

**4. Hosted web app (confirmed).**
- LG's page, verbatim: "it is composed of a local dummy app that a user will download and install on their device"; redirect examples use `http://www.example.com/index.html`; template `ares-generate -t hosted_webapp` (https://webostv.developer.lge.com/develop/getting-started/web-app-types).
- Both forum quotes check out: 2026-06-18/19 "Packaged web apps are installed locally, so they do not have a CORS origin." / "To execute HTTP requests, please use a hosted web app."; 2026-08-20 "Please try again in a hosted web app." (URLs as in section 4). Small correction: LG's sample repo now redirects to an `https://` URL; only the docs page shows `http://`.
- The page says nothing about webOSTV.js or Luna in hosted apps. No LG source I opened settles it.

**5. Jellyfin shell (confirmed).**
- `frontend/appinfo.json` (version 1.2.2, `disableBackHistoryAPI: true`) and `frontend/js/index.js` behave as described: `contentFrame.src = url`, `injectScriptText(contentFrame.contentDocument, bundle.js)`, a `message` listener for `selectServer` and `AppHost.exit` (raw files in https://github.com/jellyfin/jellyfin-webos).
- Also checked today: `frontend/js/webOS.js` does call `window.top.postMessage({...}, '*')` with message types such as `AppHost.exit`, `selectServer`, `openUrl`, and makes no Luna call itself; the README carries an LG store badge and refers to "the store version".
- Independent indication, not a demonstration: `jasonarends/webos-url-viewer` PR #2 (merged 2026-12-18, tested on an LG C2 with webOS 25 / 10.3.1 that also runs Homebrew Channel 0.8.0) states as its main risk: "Framed pages get webOS's PalmServiceBridge" (https://github.com/jasonarends/webos-url-viewer/pull/2). This is the author's risk statement on a rooted TV, so shape B giving the framed page Luna access on a current stock TV is likely but still to be tested. It is also a security note: whatever is framed may get the bridge.
- Top-level redirect (shape A) plus Luna: still unverifiable. An open issue in another project (2026-11-28) plans the same `typeof PalmServiceBridge` test and has no hardware result (https://github.com/davideluque/otclient-web/issues/457).
- Missed third mechanism: a file `webOSUserScripts/userScript.js` inside the IPK "will be loaded as a userscript in app webviews / frames, including frames in origins outside of app root" (https://www.webosbrew.org/develop/guides/web-app). `webosbrew/youtube-webos` (GPL-3.0) is exactly shape A plus this: its shell reads `window.launchParams`, sets `window.location.href` to the remote site, and webpack emits `webOSUserScripts/userScript.js` (https://raw.githubusercontent.com/webosbrew/youtube-webos/main/webpack.config.js, `src/utils.js` in the same repo). This lets a redirect shell keep packaged code running in the hosted page without an iframe. It is a community-documented behaviour, absent from LG's appinfo reference; version coverage UNCONFIRMED.

**6. Plain HTTP (partly).**
- MDN quotes confirmed: upgradable `<img>`, `<audio>`, `<video>`; "blocked if the URL's host is an IP address"; `fetch()`, XHR, `<iframe>`, `<script>` blockable; "`http://insecure.com` loads `http://also.insecure.com` — is not a mixed content request" (https://developer.mozilla.org/en-US/docs/Web/Security/Mixed_content). Cookie sentence confirmed on LG's page.
- Version exception: MDN describes current browsers. Chromium's own doc: "Chrome will now (starting on M80) attempt to upgrade some types of mixed content (HTTP on an HTTPS site) subresources." and "Subresources that fail to load over HTTPS will not be loaded." (https://chromium.googlesource.com/chromium/src/+/master/docs/security/autoupgrade-mixed.md). So on webOS 4.x to 6.x (Chromium 53/68/79) an HTTPS page could still play `http:` video; from webOS 22 (Chromium 87) it could not. Active mixed content (fetch/XHR/script) is blocked on all of them. The recommendation, an all-HTTP page, is right for every version and is the only choice anyway with an HTTP-only provider.
- Consequence the report should state: because the TV page must be HTTP, features that need a secure context (service workers, some newer web APIs) are unavailable in the TV app. `localhost` is not an option on the TV.

**7. Engine table (confirmed).** LG's table matches row for row, including "webOS TV 26 | 2026 | Chromium 132" and "webOS TV 4.x | 2018~2019 | Chromium 53"; "In webOS TV 4.x or lower, only `PalmSystem` is supported" (same two LG URLs as the report). The sub-claim the report left unverified is now checked: native modules are "Chrome: supported since version 61" (https://v8.dev/features/modules), so Chromium 53 (webOS 4.x) cannot load `<script type="module">` and needs a classic transpiled bundle; Chromium 68 and later can load modules, but only from an HTTP origin (claim 4).

**8. Launch behaviour (confirmed).**
- LG's lifecycle page and aiowebostv source match: `LAUNCH = "system.launcher/launch"`, `OPEN = "system.launcher/open"`, `LAUNCH_APP = "com.webos.applicationManager/launch"`, `GET_APPS = "com.webos.applicationManager/listLaunchPoints"`; `launch_app_with_params` sends `{"id": app, "params": params}` (https://raw.githubusercontent.com/home-assistant-libs/aiowebostv/main/aiowebostv/endpoints.py, `webos_client.py`).
- The thread the report could not open (1488, 2022-12-26) reports that a callee app's `webOSLaunch` handler logged `{'isTrusted':false}` instead of the params; LG's reply was that its sample "works without issues". No root cause, no version (https://forum.webostv.developer.lge.com/t/pass-params-to-deeplinked-app/1488).
- Gap in the design: with a redirect shell, `webOSLaunch` is delivered to the first document (the shell). Whether it fires again in the redirected page is unverifiable; youtube-webos avoids the question by reading `window.launchParams` in the shell and passing it in the URL. So: the hosted page must also pull the pending command on plain page load, and the shell should forward `window.launchParams` as a query string.

**9. SSAP pairing (partly).**
- By design, confirmed: lgtv2 README (pairing prompt, stored key, `wss://:3001` on newer TVs, pre-2018 only `ws://:3000`); the cuttle.af post (2026-06-05, 2023 TV) launches dev-installed Kodi with `ssap://com.webos.applicationManager/launch` and gets 401 on calls outside its permissions. aiowebostv adds: "Newer firmware may reject ws:// or leave its handshake hanging after power on" and "Newer firmware rejects the signature, send the unsigned manifest".
- Not true on unpatched firmware:
  - CVE-2023-6317: the secondscreen.gateway PIN prompt can be bypassed on webOS 4 to 7 (4.9.7, 5.5.0, 6.3.3-442, 7.3.1-43); Bitdefender advisory of 2024-04-09 (https://bitdefender.com/support/security-advisories/pin-prompt-bypass-on-the-secondscreen-gateway-service-allows-access-to-the-ssap-api-without-user-interaction).
  - The advisory the report could not open: SSD Secure Disclosure, 2026-10-12, a pairing bypass on port 3001 leading to code execution from the LAN with no PIN, tested on webOS 7.5.7 firmware 04.54.40; LG has issued a fix; no CVE. I could not fetch the SSD page either; these facts are from a news article about it (https://thehackernews.com/2026/10/lg-smart-tvs-vulnerable-to-pre-auth.html), so affected-version scope beyond the two tested models is unknown.
- Consequence: this pulls against rooting advice. Staying on old firmware to keep an exploit means staying exposed to anyone on the LAN. For a Developer Mode design, keep the TV updated.
- The "dev-mode app launched by id on webOS 23+" point rests on one blog post; no second source found.

**10. Background (confirmed, and firmer than stated).**
- LG admin quotes confirmed: "if memory is insufficient, apps in the background can be terminated." / "It is normal operation, and no API is provided to prevent this." (2023-09-20). `keepAlive` and `enableBackgroundRun` are absent from LG's appinfo.json reference (property list checked today).
- Independent: the open-source Web App Manager (webOS OSE, the sibling of the TV's WAM) shows what happens on hide. `SuspendWebPageAll` hides the view, drops WebRTC peer connections, calls `SuspendWebPageMedia()` at once, then, if `ShouldStopJSOnSuspend()` is true, starts `dom_suspend_timer_` with `SuspendDelay()`; when it fires, `SuspendWebPageDOM()` stops DOM and JS. Media and DOM suspension are skipped when `enable_background_run_` is set from the app description (https://raw.githubusercontent.com/webosose/wam/master/src/platform/webengine/web_page_blink.cc). The TV build is closed source, so this is an indication, not proof; neither the delay value nor the condition behind `ShouldStopJSOnSuspend()` is in that file.
- So replace "UNCONFIRMED whether timers and WebSockets keep running" with: assume media stops immediately and JavaScript stops after an unknown delay once the app is hidden. Useful side effect for a one-connection provider: a hidden app stops pulling the stream. The app should still close the stream itself on `visibilitychange` hidden.

**11. Rooting (confirmed).**
- I re-ran the count over `src/exploits.gen.js` (downloaded today): rootmytv 102/93, crashd 85/69, wta 57/56, dejavuln 98/54, faultmanager 109/61, dangbro 71/26, slopbro 136/19, manifestbro 118/0. For W18 and W19 OTA IDs, dejavuln, faultmanager and slopbro have zero patched entries (11 and 13 entries each). Identical to the report.
- READMEs match verbatim: "SlopBro is not expected to work on webOS 10 and 11 firmware released since about 2026-10-10" (https://github.com/throwaway96/slopbro); ManifestBro "webos 5.3.0 to webos 11.2.0", patched "04.56.80, 33.18.15, 33.31.90", "Do not update to latest firmware, your TV may be the next." (https://github.com/slatinsky/manifestbro); slada log entries 2026-12-04, 12-07, 12-09 (https://tv.slada.sk/guides/rooting-guide); webosbrew page still says "As of January 2025, no patched firmware exists." and does not mention the three new exploits.
- Independent: faultmanager-autoroot README: "As of 2025-08-24, the latest firmware for essentially all LG models running webOS 5, 6, 7, and 9 is patched."; "webOS 4.0 probably won't be patched"; "I haven't seen any patched webOS 4.5 firmware yet." It also requires Developer Mode to run (https://github.com/throwaway96/faultmanager-autoroot). Consistent with the report.
- Small disagreement between sources: slada says on 2026-12-04 "33.18.15 still not verified" while the ManifestBro README lists 33.18.15 as patched. Trust the README (exploit author).

### Does the recommendation hold?

Yes. Developer Mode plus a thin shell IPK plus Pi automation is still the right base, and nothing found favours rooting first. Changes to make:

1. Renewal: run both methods, not one with a fallback. Daily: call `ResetDevModeSession.dev`, then confirm with `CheckDevModeSession.dev` (server side). Whenever the TV is on: `ares-launch com.palmdts.devmode -p '{"extend":true}'`. Never judge success by the TV's on-screen counter.
2. Shell: have the shell forward `window.launchParams` in the redirect URL, and have the hosted page pull the pending command on plain page load as well as on `webOSRelaunch` and `visibilitychange`. Evaluate `webOSUserScripts/userScript.js` as a lighter alternative to the iframe shell before committing to shape B.
3. CLI: pin `@webos-tools/cli` >= 3.2.4 on the Pi; use `ares-novacom --getkey --passphrase`; keep the key path relative; have `webosbrew/ares-cli-rs` (arm64 `.deb`) ready if the SSH handshake fails (issue #32). One macOS report (issue #51) says 3.2.6 needs a local patch there, so make the Pi the default place for device work and treat the Mac as untested.
4. Household steps: add "if the Developer Mode app will not install or sign in, update the TV firmware and sign in on the LG developer website first" (threads 19563 and 28037). Add "never sign in to Developer Mode on a second TV with the same account".
5. Security: keep the TV on current firmware and on the trusted LAN; do not freeze firmware for a root exploit while the 2026-10-12 pairing bypass is unpatched on old builds.
6. Background: design as "media stopped at once, JS stopped after an unknown delay", and release the provider connection on hide.

### Missed by the report

- `ares-novacom --passphrase` (non-interactive key fetch), which the whole "type the passphrase into the Pi page" step depends on.
- `webosbrew/ares-cli-rs` as an arm64-native replacement for the Node CLI.
- Open CLI bugs #32 (SSH handshake failure on webOS 25 with 3.2.6), #51 (macOS, 3.2.6), #27 (getkey on webOS 24).
- dev-manager-desktop issue #256: how the renewal endpoint and the TV's boot-time check really interact.
- `webOSUserScripts/userScript.js` and the youtube-webos shell pattern (redirect plus injected script, launch params via `window.launchParams`).
- Developer Mode app install failure on webOS 26 (2026-09-28) and app update v2.1.6 (2026-12-09); unresolved sign-in errors.
- The third Developer Mode disable condition (sign-in on another TV).
- WAM source evidence that hidden apps have media and then JS suspended.
- Two SSAP pairing-bypass vulnerabilities (CVE-2023-6317; SSD advisory 2026-10-12).
- `ssap://webapp/launchWebApp`: an SSAP call that opens a temporary web app from a URL with the Luna bridge and no installation. Only seen in a security research repo tested on webOS 3.4.3 (https://github.com/p0luxthr0w/mvpd-autoroot-webapp); behaviour on webOS 4+ is UNCONFIRMED. Worth one test as a no-install path that is better than the browser, but not something to build on.
- `ares-launch --hosted` ("Runs your app without installation") for development from the Pi or Mac (https://webostv.developer.lge.com/develop/tools/cli-dev-guide).
- An HTTP-only TV page has no secure context, so no service worker and no secure-context-only web APIs in the TV app.
