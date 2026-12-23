# Gap: a second SSAP client next to the voice assistant, and launch params into a Developer-Mode web app

Research date: 2026-12-23. Method: public sources only (GitHub issues read through the public search API and issue pages, raw source files, LG developer pages, one gist, forum threads). No provider, stream or playlist was contacted. Raw downloads are in `/private/tmp/claude-501/-Users-hakan-hakdoc/0b41559c-e1fa-40aa-92fe-028ce1b1a505/scratchpad/research/gap-ssap/`.

Markers: **[E]** = evidenced in an opened source, **[I]** = my inference from opened sources, **UNCONFIRMED** = no opened source settles it.

---

## 1. Answer

1. **Coexistence: probably yes; medium confidence at best, and unproven for two clients on one source IP. Include the SSAP module, but make it connect-per-command and switchable.**
   - No opened source documents a limit on concurrent SSAP clients, a rule that a new pairing evicts an old one, or a launch that went to the wrong client.
   - Three tracker threads show two independently paired controllers on one TV as an ordinary setup (Section 2.1). In two of them the controllers appear to run on different machines. Our server and the assistant share the Pi's IP address, and for that case there is no evidence either way, on any webOS version.
   - The only contrary statement is the gist the earlier report cited. It is one parenthetical with no log, no reproduction and no description of what "misfire" means (Section 2.2).
   - Nobody has published a test of "client A launches while client B is connected", so this is not proven for any webOS version. It needs the 5-minute test in Section 6.
2. **Params: the mechanism is documented and version-independent in every source, but the exact combination (SSAP launch, Developer-Mode web app, hosted stub) has no published per-version test. It is not load-bearing.**
   - LG documents that a Developer-Mode app launched with parameters "receives the parameter with the webOSLaunch event" (Section 3.1).
   - LG's own SDK and three client libraries send `{id, params}` to `ssap://system.launcher/launch` (Section 3.2).
   - A sideloaded webOS IPTV app documents exactly this call from Home Assistant (Section 3.3).
   - The design already works without params (launch by id, then the app asks `/session`), so an UNCONFIRMED here does not block the module.
3. **The real cross-client risks are not "misfires". They are three other things**, all avoidable in code (Section 4): a shared source IP that the TV can block after repeated bad-key attempts, pairing prompts caused by treating a transient boot error as a lost key, and a second param-less launch from the assistant arriving as `webOSRelaunch`.
4. **New version fact that neither earlier report has: webOS 26 firmware rejects the classic signed pairing manifest and breaks existing pairings** (Section 5). `lgtv2` 2.0.1+ handles it. The existing assistant may stop working after that update whatever we do.

---

## 2. Can two paired clients stay connected side by side?

### 2.1 Evidence that it is routine

| Setup (two separately paired clients on one TV) | TV / version | Date | Source | What it shows |
|---|---|---|---|---|
| LGTV Companion (Windows, registers per power event) + Home Assistant `webostv` (persistent socket with subscriptions) | LG CX48, "webOS version 5.4.3-36" | 2023-09-26 | https://github.com/JPersson77/LGTVCompanion/issues/167 | Companion log shows its own `registered` + `client-key` and a successful command; reporter adds "the TV turns off and on correctly through Home Assistant". **[E]** |
| LGTV Companion on a PC + Home Assistant `webostv.command` | LG Flex (webOS version not stated) | 2024-02-22 | https://github.com/home-assistant/core/issues/111134 | Both control the same screen; the issue is about a missing endpoint, not a conflict. **[E]** |
| Home Assistant + homebridge-webos-tv (current source, v2.6.0: persistent socket with reconnect and its own key file, https://raw.githubusercontent.com/merdok/homebridge-webos-tv/master/lib/LgTvController.js) | model not stated | 2019-11-06 | https://github.com/merdok/homebridge-webos-tv/issues/184 | "I've just added Homebridge in ... because Home Assistant doesn't implement the full remote control options"; the reported problem is a power-state tile, not a conflict. **[E]** |

None of these threads reports one controller's launch being lost or misdirected because of the other. They are indirect: nobody set out to test concurrency.

Limits of this evidence:
- In the two LGTV Companion threads the two clients are, as far as the reports show, on different hosts (LGTV Companion on a Windows PC, Home Assistant elsewhere; the Home Assistant host is not named, so this is **[I]**). For the Homebridge thread the hosts are not stated. **Two paired clients from the same source IP, which is our case, is not evidenced in any opened source.**
- https://github.com/Maassoft/ColorControl/issues/601 (2026-08-25, LG C6 42", firmware 43.21.62) says "LGTV Companion is still functioning perfectly fine on the exact same PC" while ColorControl cannot pair. It shows that people install two SSAP tools on one PC, but in that report only one of them is actually connected, so it is not a coexistence observation.

Protocol reasons why interference is not expected **[I]**:
- Each client has its own WebSocket, its own `register` exchange and its own key. Responses are matched to requests by a message id that is private to the socket: `lgtv2` uses a random 8-hex prefix plus counter (`cidPrefix`, `index.js` lines 470-474), `aiowebostv` uses `self.futures[uid]` (`webos_client.py`). There is no shared id space between clients. Sources: https://raw.githubusercontent.com/hobbyquaker/lgtv2/master/index.js , https://raw.githubusercontent.com/home-assistant-libs/aiowebostv/main/aiowebostv/webos_client.py
- SSAP is the server side of LG's Connect SDK, whose API includes `joinWebApp`: "Join an active web app without launching/relaunching", that is, a second sender attaching to something a first sender started. https://raw.githubusercontent.com/ConnectSDK/connectsdk.com/master/docs/apis-cor/cor-webapplauncher.rst LG's forum answer of 2023-06-07 is that "only Connect SDK supports connecting external devices" (https://forum.webostv.developer.lge.com/t/connecting-mobile-apps-to-lg-webos-tv/3082), so raw SSAP is undocumented and unsupported by LG; behaviour per firmware is whatever the community has observed.

### 2.2 The contrary claim, weighed

Source: https://gist.github.com/mvennarini/6857f25a1526ae278af1f94152735f72 (created 2026-08-22, "LG webOS 25 (C5 / G5)", "Diagnosed and built with Claude Code in a single session").

- Full text of the claim: "One connection at a time. webOS gets unreliable when two SSAP clients are connected at once (app launches misfire). Keep this bridge as the single point of control."
- No log, no steps, no count of failures, no definition of "misfire".
- Context from the same gist: the Home Assistant integration on that TV was itself malfunctioning at the time (entity "stays off / unavailable and ignores every command"; `webostv.button` / `webostv.command` "return success but nothing happens"). So the second client in that observation was a client known to be in a bad state. **[I]** That is a weak basis for a general rule.
- The gist's own bridge is connect-per-command (open socket, register with stored key, one request, close), which is the pattern recommended below.

Which I trust: three independent coexistence reports over one unsupported sentence, with the caveat that none of the three is a same-IP setup. The claim is still the only statement about webOS 25 specifically, so it stays as a reason to test and to keep a switch.

### 2.3 Searched without result

- GitHub issue search (public API) on `home-assistant/core`, `home-assistant-libs/aiowebostv`, `hobbyquaker/lgtv2`, `chros73/bscpylgtv`, `openhab/openhab-addons`, `merdok/homebridge-webos-tv`, `JPersson77/LGTVCompanion`, `Maassoft/ColorControl` for: multiple clients, ThinQ, homebridge, "home assistant", LGTV Companion, second/another instance, pairing "every time". Zero hits in `aiowebostv` for "multiple clients" and for "launch params".
- Web search for a connection limit, "second client disconnect", "secondscreen gateway" limits: nothing.
- Not reached because of the unauthenticated API rate limit: `grzegorz914/homebridge-lgwebos-tv` issues, TiviBro issues, a second round on `home-assistant/core` for "launch params". The READMEs of `lgtv2`, `bscpylgtv`, LGTV Companion, ColorControl and homebridge-lgwebos-tv contain no statement on concurrent clients (grepped).

---

## 3. Do `{id, params}` reach a Developer-Mode web app?

### 3.1 The TV side (official)

- LG CLI guide, `ares-launch -p, --params`: "When you use a parameter, the app receives the parameter with the webOSLaunch event." Example: `ares-launch --device myTV com.example.sampleapp --params "{'url':'www.lge.com'}"`. https://webostv.developer.lge.com/develop/tools/cli-dev-guide **[E]** for the quote. That `ares-launch` reaches a retail TV only through Developer Mode, and so that the sentence covers Developer-Mode apps, is **[I]** (the CLI's device setup uses the Developer Mode app's IP and passphrase, per the youtube-webos README).
- LG lifecycle guide: for `webOSLaunch` and `webOSRelaunch` "the added event listener receives an event parameter that holds launch parameters"; the sample logs `inData.detail`. `handlesRelaunch: false` shows the app right after `webOSRelaunch`; `true` waits for `PalmSystem.activate()`. webOS TV 4.x or lower: "only `PalmSystem` is supported"; 5.0 or higher: both `PalmSystem` and `webOSSystem`. No other version difference is stated. https://webostv.developer.lge.com/develop/guides/app-lifecycle-management **[E]**
- lgtv2's maintainer (2026-08-21): "`event.detail` holds what was passed as `params`/`contentId`". https://github.com/hobbyquaker/lgtv2/issues/36 **[E]** (statement, not a test)

### 3.2 The SSAP side: which endpoint carries `params`

| Endpoint | Who sends `{id, params}` there | Source |
|---|---|---|
| `ssap://system.launcher/launch` | LG Connect SDK `launchAppWithInfo` (puts `id`, optional `contentId`, optional `params`) | https://raw.githubusercontent.com/ConnectSDK/Connect-SDK-Android-Core/master/src/com/connectsdk/service/WebOSTVService.java (lines 445-469) **[E]** |
| `ssap://system.launcher/launch` | `aiowebostv` `launch_app_with_params` (`ep.LAUNCH`) | https://raw.githubusercontent.com/home-assistant-libs/aiowebostv/main/aiowebostv/webos_client.py **[E]** |
| `ssap://system.launcher/launch` | `bscpylgtv` `launch_app_with_params`; README examples pass params to LG system apps, e.g. `launch_app_with_params com.palm.app.settings "{\"target\": \"PictureMode\"}"` | https://raw.githubusercontent.com/chros73/bscpylgtv/master/README.md , `bscpylgtv/webos_client.py` **[E]** |
| `ssap://com.webos.applicationManager/launch` | `lgtv2` README lists `{id: 'youtube.leanback.v4', params: {contentTarget: ...}}` here and `{id, contentId}` under `system.launcher/launch` | https://raw.githubusercontent.com/hobbyquaker/lgtv2/master/README.md **[E]** |
| `ssap://com.webos.applicationManager/launch` | Launch of a Developer-Mode-installed app (Kodi, `ares-install`) with `{"id":"org.xbmc.kodi"}`, no params, "WebOS 23+" 2023 set | https://blog.cuttle.af/domesticating-the-lg-webos-tv/ (2026-06-05) **[E]** |

Start from `system.launcher/launch` (LG's SDK and two libraries). A launch that drops `params` still answers `returnValue: true`, so the endpoint cannot be chosen by a runtime fallback: test step 5 in Section 6 decides it once for this TV and the result is stored in the TV's config. A runtime fallback to `com.webos.applicationManager/launch` is only for an explicit error (404 or 401). No opened source reports either endpoint dropping `params` on a specific webOS version.

`contentId` is a different thing from `params` **[I]**: apps that accept it declare a template in `appinfo.json`, e.g. youtube-webos `"deeplinkingParams": "{\"contentTarget\":\"v=$CONTENTID\"}"` (https://raw.githubusercontent.com/webosbrew/youtube-webos/main/assets/appinfo.json). Send `params`, not `contentId`.

### 3.3 Sideloaded web apps that rely on launch params

- **TiviBro** (webOS IPTV web app, installed through Homebrew Channel or Developer Mode). Its launch doc gives this Home Assistant call: `action: webostv.command`, `command: system.launcher/launch`, `payload: {id: app.tivibro.tv, params: {contentTarget: "tivibro://team/nfl:det"}}`, and says it works "when TiviBro is closed ... and when it's already running". The app reads `webOSSystem.launchParams` / `PalmSystem.launchParams` on a cold start and `webOSRelaunch` when running (`app/js/launch.js`). Its compatibility page names webOS 25 as the main target and real sets on webOS 4.10, 5.6 and 22. https://raw.githubusercontent.com/ohmybahgosh/TiviBro/main/docs/LAUNCH-API.md , https://raw.githubusercontent.com/ohmybahgosh/TiviBro/main/app/js/launch.js **[E]** that it is documented; the doc does not say on which webOS version the SSAP example was run, and it is the author's documentation, not an independent report.
- **youtube-webos** 0.5.3 (webosbrew; README install path is LG Developer Mode + Key Server): `pnpm run launch -- -p '{"contentTarget":"v=F8PGWLvn1mQ"}'` (that is `ares-launch -p`), read by `extractLaunchParams()`. https://raw.githubusercontent.com/webosbrew/youtube-webos/main/README.md , `src/utils.js` **[E]** This is the luna/ares path, not SSAP.
- Useful warning from the same code: "launches with \"contentTarget\" parameter do not respect \"handlesRelaunch\" appinfo option", so they use a custom key. Do not name our key `contentTarget`.

### 3.4 Counter-evidence

- LG forum, 2022-12-26: an app-to-app `luna://com.webos.applicationManager/launch` with `params`; the callee's `webOSLaunch` listener got `{'isTrusted':false}`. LG's reply (2023-01-03): the sample app "works without issues". No resolution. https://forum.webostv.developer.lge.com/t/pass-params-to-deeplinked-app/1488 **[E]**. `{"isTrusted":false}` is what `JSON.stringify(event)` prints for any DOM event, so the poster most likely logged the event instead of `event.detail` **[I]**. Not evidence that params are dropped.
- A native app on webOS 5.5 ignored relaunch params until it subscribed to the lifecycle event; fixed the same day. Its rule after the fix: "A launch without params leaves the current screen unchanged." https://github.com/gnacho/butaca/issues/71 (2026-10-18) **[E]**. Native, not web, but the rule is the right one for us.

### 3.5 What is still UNCONFIRMED

- SSAP launch with `params` into a **Developer-Mode** (not rooted/Homebrew) **web** app, per webOS version: no published test. Everything above points to "yes" because SSAP hands the launch to the same application manager that `ares-launch` uses **[I]**.
- The hosted stub: params arrive in the page that the app's `main` loads. Whether `webOSRelaunch` and `PalmSystem.launchParams` are also available after the stub has redirected to `http://<pi>/tv` is UNCONFIRMED. Design so it does not matter: the stub reads `PalmSystem.launchParams` before redirecting and appends it to the URL; the remote page relies on `/session` pickup, not on the relaunch event.

---

## 4. The risks that are real, and the guard for each

1. **Shared source IP.** Our server and the assistant run on the same Pi. Home Assistant's webostv maintainer (thecode), in https://github.com/home-assistant/core/issues/166971: "if you use a wrong keys to communicate with the TV too many times the TV eventually blacklist the sender IP with the same \"Connection reset by peer\" ... once something blacklist Home Assistant IP it will affect other integrations as well." One maintainer's past test, not reproduced in that thread. Guard: never retry registration in a loop; after one key rejection stop, mark the TV "needs re-pair" and surface it on the setup page.
2. **Transient boot error mistaken for a lost key.** On an LG C8 (webOS 4.x, firmware 05.50.15) the TV answered `hello` during boot and then rejected a valid key with `400 prevent registering your device with TV`; minutes later the same key worked. https://github.com/home-assistant/core/issues/193779 (2026-11-22) **[E]**. This is exactly our Wake-on-LAN-then-launch path. Guard: after WOL, treat registration errors as retryable for about 60 s with backoff, keep the stored key, send `forcePairing: false`, and never start a new pairing outside the setup page. A pairing started automatically puts a prompt on the screen.
3. **Double launch.** If our server launches with params and the assistant then launches by name, the second launch reaches the running app as `webOSRelaunch` with empty params (LG lifecycle guide). Guard: empty or unknown params are a no-op; the command id is in the server's queue, not only in the params.
4. **Permissions after webOS 26 pairing** (Section 5): keys issued for an unsigned manifest get `401 insufficient permissions` on some endpoints (firmware info, settings writes, and before lgtv2 2.0.2 the pointer socket). Launch needs only `LAUNCH`; do not make the module depend on `getCurrentSWInformation` or settings calls.

Connect-per-command versus persistent subscription:
- Persistent (Home Assistant, homebridge-webos-tv, `lgtv2` default with `reconnect: 5000` and keepalive): gives a foreground-app and power subscription. It also means a reconnect attempt every 5 s while the TV is off and registration attempts during boot (risk 2), and the open issues about unexplained drops are all on this model (https://github.com/home-assistant/core/issues/166971).
- Connect-per-command (LGTV Companion, `bscpylgtvcommand`, the gist's bridge, `lgtv2` `examples/command.js` added in 2.1.0): our socket exists for about a second per phone-initiated launch. Whatever truth there is in "two clients connected at once", this keeps the overlap near zero.
- The control-pairing verifier recommended deriving the TV's state from an SSAP subscription to `getForegroundAppInfo`, because what a hidden app's JavaScript does is undocumented. That advice assumed a standing socket. It can be kept without one: in the same per-command session send a one-shot `ssap://com.webos.applicationManager/getForegroundAppInfo` before the launch (is our app already in front?) and again after it (did it come to the front?). Between commands, the TV app's own WebSocket to our server is the state signal; when it is silent the state is "unknown" and the next command asks the TV again.
- App-missing detection fits in the same short session (`com.webos.applicationManager/listLaunchPoints`, or the error response of the launch). Whether `listLaunchPoints` is permitted for a key paired with the unsigned webOS 26 manifest is UNCONFIRMED (it needs `READ_INSTALLED_APPS`); test step 1 checks it.

---

## 5. By webOS version

Only cells with a source are filled as fact. "none found" means UNCONFIRMED.

| webOS | Transport | Pairing manifest | Two clients side by side | SSAP launch with `params` into a sideloaded web app |
|---|---|---|---|---|
| 4.x (2018-19) | `wss://:3001` answers on a C8 (`deviceOSReleaseVersion` 4.4.2) **[E]** HA #193779; `ws://:3000` is the older port | classic signed manifest (library default) **[I]** | none found | none found; TiviBro in use on 4.10 but SSAP launch not stated |
| 5.x (2020) | as above **[I]** | classic signed **[I]** | LGTV Companion + Home Assistant on CX, 5.4.3 **[E]** | none found; relaunch params need an explicit handler (native app, 5.5) **[E]** butaca #71 |
| 6.x (2021) | as above **[I]**; `system.launcher/getAppState` answers 403 on 6.0 **[E]** lgtv2 README | classic signed **[I]** | none found | none found |
| 22 (2022) | firmware 03.30.16 "requires use of secured web socket" (https://github.com/openhab/openhab-addons/issues/14309, 2023-01-31) **[E]**; lgtv2 README: "firmware from 2023 on" only wss:3001 | classic signed **[I]** | LGTV Companion + HA on an LG Flex; the webOS version is not stated in the issue, placing it in this row is **[I]** | none found |
| 23, 24 | `wss://:3001` | classic signed **[I]** | none found | Developer-Mode-installed app launched by id over `com.webos.applicationManager/launch`, no params, "WebOS 23+" **[E]** cuttle.af |
| 25 (2025) | `wss://:3001`; a webOS 25 update broke Home Assistant pairing until HA 2025.10.0 (https://github.com/home-assistant/core/issues/153151) **[E]** | classic signed **[I]** | one unsupported claim of misfires (gist) | TiviBro's main target is webOS 25; SSAP example documented, version of the test not stated |
| 26 (rolled out in 2026 to 2022-2025 sets and new models; reports name C2, C3, C5, G5, C6) | `wss://:3001` | **signed manifest rejected**: `403 Pairing rejected: blacklisted certificate detected`, no prompt; "The existing pairing broke on its own after the update"; removing the `signatures` block pairs normally. https://github.com/home-assistant/core/issues/172703 **[E]** | none found | none found |

webOS 26 details that matter here:
- `lgtv2` 2.0.1 (2026-09-05): "registration is retried with an unsigned manifest on that error. Older TVs still get the unchanged signed manifest first". 2.0.2 adds `CONTROL_INPUT_TEXT` and `CONTROL_MOUSE_AND_KEYBOARD` to the fallback. So 2.1.1 is fine. https://raw.githubusercontent.com/hobbyquaker/lgtv2/master/CHANGELOG.md **[E]**
- Home Assistant maintainer: "for the long run re-pairing is unavoidable" (issue 172703). Reports of the fix working on HA Core 2026.8.3 with firmware 43.21.71 after re-adding the integration; one report of it still failing on a C6 with the same release.
- The brief says "webOS 4.x through 25". A 2022-2025 LG set can have been moved to webOS 26 by an update, so the TV's actual firmware must be read before assuming anything.
- Consequence outside our control: if the existing assistant pairs with the signed manifest, a webOS 26 update will stop it until it is re-paired with an unsigned one. Our own SSAP module would then be the only working launch path, which is an argument for having it.

---

## 6. Recommendation and the test that settles it

**Build the SSAP module into the control plane, in its smallest form.**

- Library: `lgtv2` 2.1.1, own pairing, key in the server's data directory (mode 0600). Do not read or reuse the assistant's key.
- Mode: connect-per-command. `new LGTV({host, reconnect: false})`, wait for `connect`, one-shot `getForegroundAppInfo`, the launch request, wait for its response, `disconnect()`. No standing subscription.
- Launch: `ssap://system.launcher/launch {id: <appId>, params: {cmd: <commandId>}}`, or `ssap://com.webos.applicationManager/launch` if test step 5 shows that one carries params on this TV. Params are a fast path only; the app always asks `/session`.
- Power: `wake()` then poll the port; registration errors are retryable for about 60 s; a key rejection outside that window stops the module and raises "re-pair needed". Pairing is started only from the setup page.
- Switch: `SSAP_LAUNCH=on|off`. With it off, the phone flow degrades to "open the app first" and the voice path is unchanged, because the play API keeps returning `next_action: launch_app` for the assistant.
- The assistant is not touched: it keeps its pairing and keeps launching by display name.

**Five-minute test on the real TV** (do it before writing the module beyond a script):

1. Read the firmware before pairing: the TV's answer to the SSAP `hello` message carries `deviceOSReleaseVersion` (4.4.2 on a webOS 4.x C8 in HA #193779; 11.2.0 on webOS 26 sets in HA #172703; TiviBro's compatibility page gives 10.3.1 for webOS 25). After pairing, `ssap://com.webos.service.update/getCurrentSWInformation` gives the firmware string (it can answer 401 on webOS 26). Note the version and whether lgtv2's 403 fallback fired. Then call `listLaunchPoints` and `getForegroundAppInfo` once and confirm both answer (not 401) with our key.
2. With the assistant running, pair our client (`lgtv2` `examples/command.js`). Then ask the assistant to launch an app by voice. Pass: it still works, no new prompt.
3. Hold our socket open on `subscribe ssap://com.webos.applicationManager/getForegroundAppInfo` and have the assistant launch three different apps. Pass: three matching `appId` events, three correct apps on screen.
4. From our client, with the assistant active: launch a store app, then our app, five times each. Pass: every launch lands. This is the direct test of the "misfire" claim.
5. Our app closed: `system.launcher/launch {id, params: {cmd: "t1"}}`. The stub posts `PalmSystem.launchParams` and the `webOSLaunch` `event.detail` to the server. Repeat with `com.webos.applicationManager/launch`. Repeat with the app in the background (expects `webOSRelaunch`).
6. Launch ours with params, then one second later have the assistant launch it by name. Pass: playback of the queued command is not disturbed.

If step 3 or 4 fails with our socket held open but passes in connect-per-command mode, keep the module as recommended. If it fails in both modes, turn the switch off.

---

## 7. Open questions

1. Does the existing assistant hold a persistent SSAP socket or connect per command, and which library and pairing manifest does it use? This decides how much overlap there is and whether a webOS 26 update will break it.
2. The TV's model and firmware: is it still on its original webOS, or already on webOS 26?
3. Does the TV apply any limit or block per source IP (both clients are on the Pi)? Only one maintainer's remark exists.
4. Are `PalmSystem.launchParams` and `webOSRelaunch` available to the remote page after the hosted stub redirects?
5. Side lead, not followed: the openlgtv notes say "Any installed application can receive DIAL start requests by adding `\"dialAppName\": \"NAME\"` in its `appInfo.json`" (https://gist.github.com/Informatic/1983f2e501444cf1cbd182e50820d6c1, notes written for webOS 3.8, last active 2026-09-29). If that holds for a Developer-Mode app on current firmware, DIAL would be a launch path with no pairing at all. UNCONFIRMED; it contradicts the earlier report's assumption that a private app cannot be DIAL-launched.

---

## 8. Sources opened in this pass

- https://gist.github.com/mvennarini/6857f25a1526ae278af1f94152735f72 (raw)
- https://github.com/JPersson77/LGTVCompanion/issues/167 , https://github.com/home-assistant/core/issues/111134 , https://github.com/Maassoft/ColorControl/issues/601 , https://github.com/merdok/homebridge-webos-tv/issues/184
- https://github.com/home-assistant/core/issues/166971 , /153151 , /172703 , /193779 (bodies; 166971 and 172703 comments read from the page source)
- https://github.com/hobbyquaker/lgtv2/issues/36 ; lgtv2 `README.md`, `CHANGELOG.md`, `index.js`, `pairing.json` (raw, master, version 2.1.1)
- https://raw.githubusercontent.com/home-assistant-libs/aiowebostv/main/aiowebostv/handshake.py and `webos_client.py`
- https://raw.githubusercontent.com/chros73/bscpylgtv/master/README.md , `bscpylgtv/webos_client.py`, `bscpylgtv/endpoints.py`
- https://raw.githubusercontent.com/ConnectSDK/Connect-SDK-Android-Core/master/src/com/connectsdk/service/WebOSTVService.java , https://raw.githubusercontent.com/ConnectSDK/connectsdk.com/master/docs/apis-cor/cor-webapplauncher.rst
- https://webostv.developer.lge.com/develop/tools/cli-dev-guide , https://webostv.developer.lge.com/develop/guides/app-lifecycle-management
- https://forum.webostv.developer.lge.com/t/pass-params-to-deeplinked-app/1488 , https://forum.webostv.developer.lge.com/t/connecting-mobile-apps-to-lg-webos-tv/3082
- https://raw.githubusercontent.com/ohmybahgosh/TiviBro/main/docs/LAUNCH-API.md , `app/js/launch.js`, `docs/COMPATIBILITY.md` (copy from the earlier pass)
- https://raw.githubusercontent.com/webosbrew/youtube-webos/main/README.md , `src/utils.js`, `assets/appinfo.json`
- https://blog.cuttle.af/domesticating-the-lg-webos-tv/ , https://github.com/gnacho/butaca/issues/71 , https://gist.github.com/Informatic/1983f2e501444cf1cbd182e50820d6c1 (raw)
- https://www.home-assistant.io/integrations/webostv/ (no statement on other controllers) , https://github.com/openhab/openhab-addons/issues/14309 (body only)
- Returned 404: https://webostv.developer.lge.com/develop/guides/connect-sdk-guide , https://connectsdk.com/en/latest/guide-cor/cor-web-apps.html
