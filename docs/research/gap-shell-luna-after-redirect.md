# Gap: what a page reached by top-level redirect keeps on webOS TV (4.x to 26)

Date: 2026-12-23. Method: read the open WAM and Chromium-for-webOS sources (cloned at the commits named below, links are permalinks to the same files) and the source of shipped shells. No TV was available, so nothing here is a device measurement.

## 1. Answer

**A page reached by top-level navigation from the `file://` stub to `http://<LAN-IP>` keeps the app's platform surface. The framed page is the one that gets less.**

| Capability | Redirected top-level page | Page inside an iframe of the stub | Basis |
|---|---|---|---|
| `PalmSystem` (all versions) / `webOSSystem` (5.0+) | Yes | Yes | Source, every engine from Chromium 53 to 120; no origin or scheme check |
| `PalmServiceBridge` / `WebOSServiceBridge` | Yes in source (no origin or frame condition in the injection or in `neva/pal_service`). One field report says absent on webOS 25 for a `trustLevel: "netcast"` app, so that gap is closed TV-side behaviour | Same | Source plus Foxtended (section 4) |
| `webOSLaunch` (with launch params in `detail`) | Yes, fired again in the redirected document | No, top document only | Source |
| `webOSRelaunch` | Yes, sent to whatever document is in the main frame | No, top document only | Source plus youtube-webos and forks on real TVs |
| `webOSUserScripts/userScript.js` | Yes, re-run on every main-frame document | No in the 2018+ source (main frame only) | Source plus youtube-webos on webOS 3 to 26 |
| `disableBackHistoryAPI: true` (key 461 reaches the page) | Yes, it is a window property of the app, not of the document | Yes, but key focus must be inside the frame | Source |
| `webOS.platformBack()` | Yes where `PalmSystem` exists | Yes | Source |

Confidence: **high** for `userScript.js` and `webOSRelaunch` on the redirected page (source and shipped apps agree, webOS 3 to 26). **Medium** for `PalmSystem` and launch events (source only; the open code is webOS OSE, and the TV's WAM is a closed fork of it). **Low to medium** for `PalmServiceBridge` on webOS 25 and 26 (source says yes, one shipped app says no under a non-default trust level).

Consequence for the build: choose the **top-level redirect shell**. It is the only shape in which the hosted page itself hears a warm relaunch by the assistant. Make the hosted page work without the service bridge, so the one uncertain item cannot break it.

## 2. What the source says

Sources read:

- `webosose/wam`, HEAD `a486711` (2024-09-30), plus the initial release `91a98e8` (2018-02-28) and tag `deprecate-chr68` (`43b1f59`, 2020-02-18) to check older behaviour.
- `webosose/chromium53` `54c144d` (2018-10-18), `chromium68` `84483d5` (2019-11-20), `chromium79` `57b2127` (2020-10-29), `chromium87` `75729b7` (2021-10-06), `chromium94` `808ee86` (2023-08-09), `chromium108` `431ed1c` (2024-04-15), `chromium120` `e6a73ff` (2024-12-15). There is no public `chromium132` repository, so webOS 26 is extrapolated.

Engine to TV mapping (LG's table, confirmed in the earlier reports): 4.x = Chromium 53, 5 = 68, 6 = 79, 22 = 87, 23 = 94, 24 = 108, 25 = 120, 26 = 132.

### 2.1 Injection of `PalmSystem` and `PalmServiceBridge`

- WAM asks for both injections once per web view, with no reference to the URL: `LoadExtension("webossystem")` and `LoadExtension("webosservicebridge")` in [`web_page_blink.cc` L957-L961](https://github.com/webosose/wam/blob/a486711e2f093723609bd76d0566bf05edae1fcb/src/platform/webengine/web_page_blink.cc#L957-L961). In 2018 it was a single `LoadExtension("palmsystem")`.
- Chromium 120: the renderer installs every requested injection on each `DidClearWindowObject`, before the main-frame check, so every new document in every frame gets them: [`app_runtime_render_frame_observer.cc` L170-L179](https://github.com/webosose/chromium120/blob/e6a73fffdbe3bcc6f7fc33316c74adc6e7c01853/src/neva/app_runtime/renderer/app_runtime_render_frame_observer.cc#L170-L179). The browser re-sends the list to every new render frame: [`webview.cc` L1196-L1201](https://github.com/webosose/chromium120/blob/e6a73fffdbe3bcc6f7fc33316c74adc6e7c01853/src/neva/app_runtime/webview.cc#L1196-L1201) and [`webapp_injection_manager.cc` L103-L112](https://github.com/webosose/chromium120/blob/e6a73fffdbe3bcc6f7fc33316c74adc6e7c01853/src/neva/app_runtime/webapp_injection_manager.cc#L103-L112). So a process or frame swap on the cross-origin navigation does not lose them.
- The install functions contain no origin, scheme or main-frame test: [`webossystem_injection.cc` L615-L646](https://github.com/webosose/chromium120/blob/e6a73fffdbe3bcc6f7fc33316c74adc6e7c01853/src/neva/injection/renderer/webossystem/webossystem_injection.cc#L615-L646), [`webosservicebridge_injection.cc` L279-L314](https://github.com/webosose/chromium120/blob/e6a73fffdbe3bcc6f7fc33316c74adc6e7c01853/src/neva/injection/renderer/webosservicebridge/webosservicebridge_injection.cc#L279-L314). `window.PalmSystem = webOSSystem` and `window.PalmServiceBridge = WebOSServiceBridge` are aliases set by the bundled scripts in `src/neva/injection/renderer/resources/`.
- The bridge identifies the caller by app id, asked from WAM, not by page URL: [`webosservicebridge_properties.cc`](https://github.com/webosose/chromium120/blob/e6a73fffdbe3bcc6f7fc33316c74adc6e7c01853/src/neva/injection/renderer/webosservicebridge/webosservicebridge_properties.cc) calls `CallFunction("identifier")`. What WAM returns for `initialize` (launch params, `deviceInfo`, `identifier`, `trustLevel`) is in [`palm_system_blink.cc` L226-L247](https://github.com/webosose/wam/blob/a486711e2f093723609bd76d0566bf05edae1fcb/src/platform/webengine/palm_system_blink.cc#L226-L247).

### 2.2 Launch events and the user script

- WAM keeps a list of user scripts per web view. It holds the `webOSLaunch` dispatcher ([`web_page_base.cc` L94-L110](https://github.com/webosose/wam/blob/a486711e2f093723609bd76d0566bf05edae1fcb/src/core/web_page_base.cc#L94-L110)) and the content of `webOSUserScripts/userScript.js` if the app folder has one ([L474-L493](https://github.com/webosose/wam/blob/a486711e2f093723609bd76d0566bf05edae1fcb/src/core/web_page_base.cc#L474-L493), default path in [`web_app_manager_config.cc` L67](https://github.com/webosose/wam/blob/a486711e2f093723609bd76d0566bf05edae1fcb/src/core/web_app_manager_config.cc#L67)).
- The list is run again for each document: a flag is cleared on `DidStartNavigation` and the scripts run on the next main-frame `DOMContentLoaded`: [`blink_web_view.cc` L32-L42, L134-L136, L186-L195](https://github.com/webosose/wam/blob/a486711e2f093723609bd76d0566bf05edae1fcb/src/platform/webengine/blink_web_view.cc#L32-L42). The 2018 release has the same logic (`m_userScriptExecuted = false` in `LoadStarted()`), so this is not new behaviour.
- The scripts run through `RunJavaScript`, which targets the primary main frame only: [`webview.cc` L400-L406](https://github.com/webosose/chromium120/blob/e6a73fffdbe3bcc6f7fc33316c74adc6e7c01853/src/neva/app_runtime/webview.cc#L400-L406); the trigger is main-frame only too ([L1378-L1386](https://github.com/webosose/chromium120/blob/e6a73fffdbe3bcc6f7fc33316c74adc6e7c01853/src/neva/app_runtime/webview.cc#L1378-L1386)). Chromium 53 is the same ([`webos/webview.cc` L259-L263, L946-L952](https://github.com/webosose/chromium53/blob/54c144dac6d3d0744792b18629f19a313df797c4/src/webos/webview.cc#L259-L263)).
- `webOSRelaunch` is evaluated the same way in the current main-frame document, after `PalmSystem.launchParams` is updated: [`web_page_base.cc` L129-L175 and L244-L261](https://github.com/webosose/wam/blob/a486711e2f093723609bd76d0566bf05edae1fcb/src/core/web_page_base.cc#L129-L175).

Result: after the redirect, the hosted document receives `webOSLaunch` again, receives `webOSRelaunch`, and has `userScript.js` run in it. A framed document receives none of the three; the stub would have to forward them with `postMessage`.

### 2.3 Back key

`disableBackHistoryAPI` is read from `appinfo.json` and applied to the app window (`_WEBOS_ACCESS_POLICY_KEYS_BACK` plus a key mask) and to the web view: [`web_app_wayland.cc` L221-L229](https://github.com/webosose/wam/blob/a486711e2f093723609bd76d0566bf05edae1fcb/src/platform/web_app_wayland.cc#L221-L229), [`web_page_blink.cc` L1241-L1244](https://github.com/webosose/wam/blob/a486711e2f093723609bd76d0566bf05edae1fcb/src/platform/webengine/web_page_blink.cc#L1241-L1244). Neither depends on the loaded URL. With the default (`false`), WAM takes the Back key whenever history can go back ([L726-L734](https://github.com/webosose/wam/blob/a486711e2f093723609bd76d0566bf05edae1fcb/src/platform/web_app_wayland.cc#L726-L734)); after a `location.href` redirect that means Back returns to the stub, which redirects again.

## 3. What differs by version

| webOS TV | Engine | Injection mechanism | Survives the stub-to-http navigation because | Framed pages get `PalmSystem` |
|---|---|---|---|---|
| 4.x | Chromium 53 | v8 extension `palmsystem`, registered on the renderer thread ([`injection_observer.cc`](https://github.com/webosose/chromium53/blob/54c144dac6d3d0744792b18629f19a313df797c4/src/content/renderer/injection/injection_observer.cc)); only `PalmSystem`/`PalmServiceBridge` names | A renderer-initiated `file:` to `http:` navigation stays in the same renderer; only non-file to file is forked ([`render_frame_impl.cc` L5127-L5160](https://github.com/webosose/chromium53/blob/54c144dac6d3d0744792b18629f19a313df797c4/src/content/renderer/render_frame_impl.cc#L5127-L5160)) | Yes (process-wide extension) |
| 5 | Chromium 68 | `webossystem` + `webosservicebridge`, install functions kept per render view, applied to each frame on `DidClearWindowObject` ([`injection_observer.cc` L76-L143](https://github.com/webosose/chromium68/blob/84483d569c3610fe2c7587802c8b602323900a88/src/neva/injection/common/renderer/injection_observer.cc#L76-L143)). `webOSSystem` appears here | Same-renderer rule ([`render_frame_host_manager.cc` L1920-L1943](https://github.com/webosose/chromium68/blob/84483d569c3610fe2c7587802c8b602323900a88/src/content/browser/frame_host/render_frame_host_manager.cc#L1920-L1943)). There is no re-send hook in this version, so this is the weakest link in the chain | Yes |
| 6, 22 | Chromium 79, 87 | Injection loader; a render-view observer installs into "all frames include iframes" ([79 `app_runtime_render_frame_observer.cc` L44-L62](https://github.com/webosose/chromium79/blob/57b21279f43f265bf0476d2ebf8fe11c8dee4bba/src/neva/app_runtime/renderer/app_runtime_render_frame_observer.cc#L44-L62)) | Browser re-sends the list on `RenderViewCreated` ([79 `webview.cc` L974-L977](https://github.com/webosose/chromium79/blob/57b21279f43f265bf0476d2ebf8fe11c8dee4bba/src/neva/app_runtime/webview.cc#L974-L977)) | Yes |
| 23, 24, 25 | Chromium 94, 108, 120 | Injection loader per render frame | Browser re-sends on every `RenderFrameCreated` ([94 `webview.cc` L1095-L1098](https://github.com/webosose/chromium94/blob/808ee86a80afd01a291a8c534827543ce7056c65/src/neva/app_runtime/webview.cc#L1095-L1098)) | Yes |
| 26 | Chromium 132 | Not public | Extrapolated from 120. UNCONFIRMED | UNCONFIRMED |

Other version facts that touch the shell:

- `webOS.platformBack()`: "On webOS TV 6.0 or higher, a popup asking whether to exit the app is displayed"; on 5.0 or lower the Home launcher opens (https://webostv.developer.lge.com/develop/references/webostvjs-webos).
- LG's own reference admits server-hosted use of webOSTV.js: for `fetchAppInfo`, "If your app is hosted by a server, the path will be the URL of the server." (same page). `fetchAppRootPath`/`fetchAppInfo` without a path "works only in the case of packaged application", so on the hosted page do not call `fetchAppInfo()` without a path.

## 4. Shipped shells

| Shell | Shape | What it uses after hand-off | Known to run on | What it proves |
|---|---|---|---|---|
| [webosbrew/youtube-webos](https://github.com/webosbrew/youtube-webos) v0.5.3 (2026-04-18; HEAD `f1b3b72`, 2026-07-19), GPL-3.0 | Stub sets `window.location.href` to `https://www.youtube.com/tv` ([`src/utils.js`](https://github.com/webosbrew/youtube-webos/blob/f1b3b72926bb0cc312b5ceddc6a5b8c8ca081914/src/utils.js)); `webOSUserScripts/userScript.js` | `userScript.js` runs on the youtube.com document and listens there for `webOSRelaunch` ([`src/userScript.ts`](https://github.com/webosbrew/youtube-webos/blob/f1b3b72926bb0cc312b5ceddc6a5b8c8ca081914/src/userScript.ts)). `disableBackHistoryAPI: true`, `trustLevel: "netcast"`. No `PalmSystem` or Luna call in its source | Changelog names webOS 3.x and 5.x fixes | User script and relaunch event reach a redirected, foreign-origin top-level document |
| [foxi69/youtube-webos](https://github.com/foxi69/youtube-webos) "YouTube Foxtended" v1.0.1 (HEAD `f757374`, 2026-12-22), same shape | Same | Same, plus Luna calls through `PalmServiceBridge` from the youtube.com page ([`src/webos-utils.js`](https://github.com/foxi69/youtube-webos/blob/f757374cf03ca661f7553f8bf89e5dad9b0d6b9e/src/webos-utils.js), `src/about.js`, `src/screensaver-fix.js`) | README: "webOS 3 to 26 ... one package for all of them"; many fixes "measured on a webOS 25 TV" | On webOS 25 the bridge is missing on the redirected page for this app: "Without the service bridge (webOS 25) the app cannot start the browser." That it works on older TVs is only implied (changelog: "Open in Browser buttons on a TV that lets the app start the browser (not webOS 25)"); no version is named where a call is confirmed. A plain relaunch "(the app icon, `ares-launch`) brings only displayAffinity" in `detail` ([`src/userScript.js`](https://github.com/foxi69/youtube-webos/blob/f757374cf03ca661f7553f8bf89e5dad9b0d6b9e/src/userScript.js)) |
| [LG HostedWebApp sample](https://github.com/webOS-TV-app-samples/HostedWebApp) (`13337c6`, 2022-08-31) | `window.location.href = "https://webostv.developer.lge.com/"` | Nothing. No `disableBackHistoryAPI`, no platform call | Not stated | Only that the redirect is the official pattern |
| [superstation `tv-apps/webos`](https://github.com/austin-72/superstation-iptv/tree/main/tv-apps/webos) (`b34c32f`, 2026-12-22) | Probes the server, then `location.replace(url + '/')`; `disableBackHistoryAPI: true` | `PalmSystem.platformBack()` in the stub only | README: "Not tried on real TVs" | Nothing on a device; useful as a stub pattern |
| [jellyfin-webos](https://github.com/jellyfin/jellyfin-webos) 1.2.2 | Iframe; stub calls `webOS.deviceInfo`, `webOS.platformBack`, injects script into the frame, frame answers by `postMessage` | Platform calls stay in the stub | LG Content Store app | The iframe shape works; it says nothing about redirect |
| Home Assistant / Emby style wrappers | Not located as open source with platform calls after hand-off | | | UNCONFIRMED. One LG forum thread shows a Home Assistant wrapper failing on a TV in both shapes without a diagnosis (https://forum.webostv.developer.lge.com/t/home-assistant-in-iframe-or-application/25399, 2025-04-27) |

The WAM source also treats "stub is `file:`, current page is not" as the definition of a hosted web app and uses YouTube as its example ([`web_page_base.cc` L177-L207](https://github.com/webosose/wam/blob/a486711e2f093723609bd76d0566bf05edae1fcb/src/core/web_page_base.cc#L177-L207)), so the redirected state is a first-class case in the platform, not an accident.

## 5. Conflicts between sources

- **User script in frames.** webosbrew's guide says the script is loaded "in app webviews / frames, including frames in origins outside of app root" (https://www.webosbrew.org/develop/guides/web-app). That sentence comes from a 2018 note about webOS 3.8 (https://gist.github.com/Informatic/1983f2e501444cf1cbd182e50820d6c1). The WAM source since 2018 runs it in the main frame only. I trust the source for webOS 4.x and later. Both agree on the case that matters here: the top-level document of a foreign origin gets it.
- **`trustLevel: "netcast"` and the bridge.** The same 2018 note says netcast "makes `window.PalmServiceBridge` unavailable". Foxtended, also netcast, uses the bridge on older TVs and reports it missing on webOS 25. The open source has no "netcast" level at all (OSE accepts only `default` and `trusted`: [`application_description.cc` L31-L40](https://github.com/webosose/wam/blob/a486711e2f093723609bd76d0566bf05edae1fcb/src/core/application_description.cc#L31-L40)), so this is closed TV-side behaviour. Whether the webOS 25 gap is caused by netcast or by the foreign origin is not decidable from public material. Our app must not set `trustLevel` at all, and must not need the bridge on the hosted page.
- **LG forum.** Staff answer "webOS TV API is for webOS TV apps" to a question about a page in the TV browser (2025-05-12, https://forum.webostv.developer.lge.com/t/using-webostv-js-api-from-web-page-opened-in-the-browser/25678). The poster's follow-up about the hosted-app case was not answered. It does not contradict the above: a browser tab is not an app web view.

## 6. Traps found while reading

1. **Never put `contentTarget` in launch params.** If the current page is not `file:`, the stub is `file:`, and the params contain `contentTarget`, WAM does not fire `webOSRelaunch`; it reloads the stub (or loads the target URL when `handledBy` is `"platform"`): [`web_page_base.cc` L177-L242](https://github.com/webosose/wam/blob/a486711e2f093723609bd76d0566bf05edae1fcb/src/core/web_page_base.cc#L177-L242). youtube-webos documents the same on real TVs: "launches with "contentTarget" parameter do not respect "handlesRelaunch" appinfo option" (comment in `src/utils.js`). Any other key name is safe. The assistant launches without params, so this only matters for our own SSAP launches.
2. **Relaunch during load is dropped.** If the page has not been shown yet, `Relaunch` returns without an event ([L160-L167](https://github.com/webosose/wam/blob/a486711e2f093723609bd76d0566bf05edae1fcb/src/core/web_page_base.cc#L160-L167)). The hosted page must still ask the Pi for the pending command on every load.
3. **Use `location.replace`, and set `disableBackHistoryAPI: true`.** Otherwise Back walks history into the stub (section 2.3).
4. **Do not copy `trustLevel: "netcast"` or `privilegedJail` from youtube-webos.** Foxtended lists side effects on webOS 25 and 26: no service bridge, and keyboard letters not delivered.
5. **Redirect only after the stub has finished loading.** The user-script run is spent once per navigation: the flag clears on any `DidStartNavigation` and is set by the next main-frame `DOMContentLoaded`. If the stub starts the navigation while it is still parsing, its own `DOMContentLoaded` can take the run and the hosted document then gets no `webOSLaunch` and no `userScript.js`. A stub that probes the Pi first and then calls `location.replace` is past that point. (Reasoned from the source; youtube-webos redirects from a script in `<head>` and works, so the window is narrow.)
6. **`webOSLaunch` replays stale params.** The dispatcher script is built once at cold launch with the params of that launch ([`web_page_base.cc` L79-L110](https://github.com/webosose/wam/blob/a486711e2f093723609bd76d0566bf05edae1fcb/src/core/web_page_base.cc#L79-L110)) and runs again on every later document, and an `lp=` value in the URL survives reloads too. The hosted page must treat launch params as a hint and dedupe by the server's command id.
7. **An iframe shell loses the events.** Launch, relaunch and user script go to the stub document only. The frame does get `PalmSystem`, so it is not helpless, but warm-relaunch detection would need a forwarding bridge.
8. **Failed load.** If the Pi is unreachable, WAM shows its own error page and retries the URL every 60 s (`kReloadTimeoutMs = 60000`, [`web_page_blink.cc` L48](https://github.com/webosose/wam/blob/a486711e2f093723609bd76d0566bf05edae1fcb/src/platform/webengine/web_page_blink.cc#L48)); OSE behaviour, TV may differ. The stub's own reachability probe (already planned) is still the right answer.

## 7. Recommendation

Build the top-level redirect shell, written so that the one uncertain item cannot hurt:

- `appinfo.json`: `disableBackHistoryAPI: true`, `handlesRelaunch: false`, no `trustLevel`, no `deeplinkingParams`.
- Stub (ES5, `file://`): call `webOS.deviceInfo()` and read `PalmSystem.launchParams` here, where they are certain; probe the Pi; then `location.replace('http://<pi>:<port>/tv/?model=...&sdk=...&fw=...&shell=<version>&lp=<encoded launch params>')`. The model-year capability gate then needs no platform call on the hosted page.
- Hosted page: listen for `webOSRelaunch`, `webOSLaunch` and `visibilitychange`, and fetch the pending command on every load and on each of those events. Treat `PalmSystem` and `PalmServiceBridge` as optional (`typeof` checks). Back: handle key 461 in-app; to leave, call `PalmSystem.platformBack()` when present.
- Optional: ship a three-line `webOSUserScripts/userScript.js` that sets `window.__shell = {version: ...}`. It is the one mechanism with field proof on webOS 3 to 26, and it gives the hosted page a way to know which IPK is installed.
- Keep the iframe plus `postMessage` shape only as a documented fallback for a TV where top-level navigation is blocked (the China-model report in the earlier research).

Day-one probe (first IPK, before any UI work). Serve `http://<pi>/tv/probe`, open it through the stub, and POST the result to the Pi so it can be read without looking at the screen:

```js
function send() { var x = new XMLHttpRequest(); x.open('POST', '/tv/probe-result', true);
  x.setRequestHeader('Content-Type', 'application/json'); x.send(JSON.stringify(r)); }
var r = { href: location.href,
  PalmSystem: typeof window.PalmSystem, webOSSystem: typeof window.webOSSystem,
  PalmServiceBridge: typeof window.PalmServiceBridge, WebOSServiceBridge: typeof window.WebOSServiceBridge,
  launchParams: window.PalmSystem && PalmSystem.launchParams,
  identifier: window.PalmSystem && PalmSystem.identifier,
  deviceInfo: window.PalmSystem && PalmSystem.deviceInfo,
  shell: window.__shell, events: [] };
['webOSLaunch','webOSRelaunch','visibilitychange','keydown'].forEach(function (n) {
  document.addEventListener(n, function (e) { r.events.push([n, e.detail || e.keyCode || document.visibilityState]); send(); }, true); });
if (typeof PalmServiceBridge === 'function') { var b = new PalmServiceBridge();
  b.onservicecallback = function (m) { r.luna = m; send(); };
  b.call('luna://com.webos.service.tv.systemproperty/getSystemInfo',
         JSON.stringify({ keys: ['modelName', 'firmwareVersion', 'sdkVersion'] })); }
send();
```

Then: press Back, launch the app again by name from the assistant while it is open (expect `webOSRelaunch` with a `detail` holding little more than `displayAffinity`), switch to another app and return. Five minutes, and it settles every row of the table in section 1 for the household's actual TV.

## 8. Still open

- No device measurement of `PalmSystem`/`PalmServiceBridge` on a redirected page for a default-trust, developer-mode app. The probe above closes it.
- Whether the missing bridge on webOS 25 (Foxtended) is tied to `netcast`, to the foreign origin, or to both.
- webOS 26 (Chromium 132): no public engine source; only Foxtended's field claim that the redirect plus user script shape works there.
- webOS 5 (Chromium 68): the source has no re-send of the injection list after a render-view swap. The same-renderer rule should make that unnecessary for a script-initiated `file:` to `http:` navigation, but it is the least protected version.
- The TV's WAM is closed. Everything in section 2 is the OSE fork's behaviour; the shipped-app evidence covers the user script and relaunch only.
- `window.close()` as an exit path and the exact content of `PalmSystem.deviceInfo` on TVs were not checked here.
