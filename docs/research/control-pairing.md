# Control plane: pairing, remote commands, voice API, name-to-channel resolution

Research date: 2026-12-23. All URLs below were opened on that date unless a claim is marked UNCONFIRMED. No provider, stream, or playlist was contacted. Provider credentials are written as `<user>` / `<pass>` / `<host>` throughout.

Reading guide: "verified" means the statement is in the cited page or source file. "Inference" means I derived it from verified facts and it still needs a device test. Section 6 relies on the source of XC_VM, an open-source AGPL panel "based on Xtream Codes" with a documented XUI.one migration path. It is the closest readable code to the provider's XUI.one 1.5.13, but it is not that code, so every Section 6 behaviour is "verified in XC_VM, likely in XUI.one, to be confirmed against the real panel during implementation".

---

## 1. Second-screen patterns that work on a home LAN and over Tailscale

### 1.1 Device-code pairing (TV shows a code / QR, phone binds)

- The standard shape is RFC 8628 (OAuth 2.0 Device Authorization Grant). The TV asks the server for a `device_code` (long, secret, never shown) and a `user_code` (short, shown), plus `verification_uri`, optional `verification_uri_complete`, `expires_in`, and `interval` (default 5 s). The TV polls; the server answers `authorization_pending`, `slow_down`, `access_denied`, or `expired_token` until the user confirms on a second device. https://datatracker.ietf.org/doc/html/rfc8628
- QR: section 3.3.1 allows presenting `verification_uri_complete` (the URI with the code embedded) "with QR codes or NFC", while still showing the text URI and code. Same URL.
- Code format: section 6.1 suggests the 20-letter set `BCDFGHJKLMNPQRSTVWXZ` (no vowels, no digits, so no accidental words and no 0/O confusion), 8 characters such as `WDJB-MJHT`; the server strips dashes and upper-cases before comparing. Section 5.1 asks for rate limiting on user-code attempts. Same URL.
- For this project the flow can be simpler than OAuth because the server is the household's own and both networks (LAN, tailnet) are already private. What is worth keeping from the RFC: the two-code split, a short expiry, the QR carrying the complete URL, and polling replaced by the device's command channel.

### 1.2 Discovery: mDNS/Bonjour, SSDP, DIAL

- LG TVs are discoverable from the server by SSDP: openHAB's binding states "TVs are auto discovered through SSDP in the local network" and that Docker needs host or macvlan networking for it. https://www.openhab.org/addons/bindings/lgwebos/ This matters only for the server finding the TV (for SSAP), once, at setup.
- The reverse direction (TV web app finding the server) cannot use SSDP or mDNS from JavaScript: a webOS web app has no UDP socket API. Inference from the platform being a Chromium web runtime (engine table: https://webostv.developer.lge.com/develop/specifications/web-api-and-web-engine). The practical answer is to bake the server's LAN address into the TV app at build time (this app is built for one household) and offer a manual override screen.
- DIAL on LG: Connect SDK shows that DIAL launches use names from the DIAL registry (`YouTube`) while webOS launches use app ids (`youtube.leanback.v4`). https://connectsdk.com/en/latest/guide-cor/cor-launch-app.html A private sideloaded app has no DIAL registry name, so DIAL is not a usable launch path here; SSAP is. (That a non-registered app cannot be DIAL-launched on webOS is an inference, UNCONFIRMED.)
- mDNS does not cross Tailscale. Issue "Support mDNS for name and service resolution" (tailscale/tailscale #1013) has been open since 2020-12-13; the last official statement (2021-11-05) is that it is "in the engineering backlog". https://github.com/tailscale/tailscale/issues/1013 So Bonjour discovery works only at home; away from home the phone must use the MagicDNS name or the 100.x address.
- On iOS, any Bonjour browse needs `NSBonjourServices` plus `NSLocalNetworkUsageDescription`, and triggers the Local Network alert (Section 2.1). For a single known server that cost buys nothing. Recommendation: no discovery protocol at all. The QR code carries the server URL.

### 1.3 Command channel: WebSocket or SSE from each client to the home server

- webOS web engines: 3.x Chromium 38, 4.x Chromium 53, 5.x Chromium 68, 6.x Chromium 79, 22 Chromium 87, 23 Chromium 94, 24 Chromium 108, 25 Chromium 120, 26 Chromium 132. https://webostv.developer.lge.com/develop/specifications/web-api-and-web-engine WebSocket and EventSource both predate Chromium 38, so either transport is available on every webOS version in scope (inference from Chromium versions; LG's page does not list these APIs).
- WebSocket is the better fit because commands need acknowledgements and the client reports state on the same connection. One JSON message per frame, application-level ping every 20 to 25 s, reconnect with backoff, and on reconnect the server replays the newest unexpired unacknowledged command.
- Node side: `ws` 8.23.4, MIT (npm registry, 2026-12-18).

### 1.4 "The TV app is not running": pending command picked up at app start

- A webOS app is in one of three states: not launched, launched (foreground), suspended (background). A hidden app "enters the suspended state". https://webostv.developer.lge.com/develop/guides/app-lifecycle-management
- LG staff, 2023-09-20: "if memory is insufficient, apps in the background can be terminated. It is normal operation, and no API is provided to prevent this." https://forum.webostv.developer.lge.com/t/hosted-web-application-is-getting-killed-in-background/3958
- Consequence: the server can never assume the TV's socket is alive. Every command to the TV must be stored server-side with an expiry, and the TV app must ask for it at three moments: cold start, `webOSRelaunch`, and `visibilitychange` back to visible.
- Launch parameters exist as a second delivery path. `webOSLaunch` and `webOSRelaunch` events carry the launch parameters in `event.detail`; when an already-running app is launched again, webOS raises `webOSRelaunch` instead of restarting it. With `handlesRelaunch: false` (default) the app is brought to the foreground automatically; with `true` it must call `PalmSystem.activate()` (webOS 4.x and lower only have `PalmSystem`; 5.0+ also have `webOSSystem`). https://webostv.developer.lge.com/develop/guides/app-lifecycle-management and https://webostv.developer.lge.com/develop/references/appinfo-json
- Because the existing voice assistant launches by display name with no params, the design must work with no launch params at all. Launch params are an optimisation when our own server does the launch.

### 1.5 State sync

Each client sends a `state` message on every playback transition and every 10 s while playing. The server keeps the last state per device in memory and broadcasts a compact `state_sync` to all connected clients, which is what lets the phone show "TV: beIN Sports 1, playing". No source needed; this is design.

---

## 2. Constraints

### 2.1 iOS local-network permission and Bonjour declarations (native app only)

Source for this whole subsection: Apple TN3179. https://developer.apple.com/tutorials/data/documentation/technotes/tn3179-understanding-local-network-privacy.json (JSON form of https://developer.apple.com/documentation/technotes/tn3179-understanding-local-network-privacy)

- "Outgoing traffic to a local network address requires local network access." That includes outgoing TCP and any API built on sockets, including URLSession.
- "Traffic originating from WKWebView, SFSafariViewController, and Safari doesn't require local network access." A web app in Safari, or a native shell that is only a WKWebView, never shows the alert.
- "A local network is an IP network associated with a broadcast-capable network interface. Such interfaces include Wi-Fi and Ethernet, but not cellular (WWAN) or VPN." Traffic to the Pi's Tailscale address is therefore not local-network traffic and needs no permission. Traffic to `192.168.x.x` from native networking code does.
- "All Bonjour operations require local network access." Info.plist needs `NSLocalNetworkUsageDescription`, and `NSBonjourServices` listing each service type browsed or registered.
- Multicast or broadcast (which a hand-rolled SSDP client needs) additionally requires the `com.apple.developer.networking.multicast` entitlement on iOS.
- The first operation may be denied before the user answers the alert, so native code needs `waitsForConnectivity` or a retry. The simulator does not implement local network privacy; test on a device.
- Native video caveat: the WKWebView exemption covers web content. Whether a native AVPlayer or libVLC session fetching from `192.168.x.x` triggers the alert follows from the first bullet (yes: it is outgoing TCP from the app), so a native player app should declare `NSLocalNetworkUsageDescription` regardless.

### 2.2 App Transport Security and plain HTTP

- ATS "requires that all HTTP connections made with the URL loading system, typically using the URLSession class, use HTTPS." Keys: `NSAllowsArbitraryLoads` (all connections), `NSAllowsArbitraryLoadsForMedia` (AV Foundation requests), `NSAllowsArbitraryLoadsInWebContent` (web views), `NSAllowsLocalNetworking`, `NSExceptionDomains`. https://developer.apple.com/tutorials/data/documentation/bundleresources/information-property-list/nsapptransportsecurity.json
- `NSAllowsLocalNetworking` "controls whether ATS allows your app to connect to unqualified domains, `.local` domains, and IP addresses using IPv4 or IPv6". Version history from the same page: iOS 10 to 16 allowed all three by default; "In iOS 17, iPadOS 17, and macOS 14, ATS no longer allows connections to IP addresses by default. Add individual IP addresses and CIDR ranges in the `NSExceptionDomains` dictionary", or set `NSAllowsLocalNetworking`. https://developer.apple.com/tutorials/data/documentation/bundleresources/information-property-list/nsapptransportsecurity/nsallowslocalnetworking.json
- What a native iOS/macOS client needs: `NSAllowsLocalNetworking = YES` for `http://192.168.x.x` and `http://pi.local`. For the provider (plain HTTP on a public domain) either an `NSExceptionDomains` entry with `NSExceptionAllowsInsecureHTTPLoads`, or `NSAllowsArbitraryLoadsForMedia`, or (the route I recommend) no direct provider access at all because the Pi proxies every stream.
- Whether `NSAllowsLocalNetworking` covers a Tailscale `100.x` literal or a `*.ts.net` name over plain HTTP is UNCONFIRMED. The key's text covers IP literals generally; a `ts.net` name is a fully qualified public-suffix domain and is not covered by that text, so plan an explicit `NSExceptionDomains` entry for the tailnet name or use HTTPS for the tailnet path.
- ATS only applies to the URL loading system; a libVLC/mpv-based player uses its own sockets. (Apple's text scopes ATS to the URL loading system; the consequence for libVLC is an inference.)

### 2.3 Mixed content: page over Tailscale HTTPS, streams over plain HTTP

- `tailscale serve` terminates HTTPS for a local port: "Tailscale Serve requires you to enable HTTPS certificates in your tailnet" and can "proxy requests to a web server running at `http://127.0.0.1:3000`". https://tailscale.com/kb/1312/serve Flags: `--bg`, `--https=<port>`, `--http=<port>` ("Expose an HTTP server at the specified port"), `--set-path`, `--tcp`, `--tls-terminated-tcp`; "HTTP servers are accessible using short MagicDNS names like `http://my-node`". https://tailscale.com/kb/1242/tailscale-serve
- Certificates cover `<machine>.<tailnet>.ts.net`, need MagicDNS and "Enable HTTPS", come from Let's Encrypt with 90-day expiry, and the machine name is published in Certificate Transparency logs. https://tailscale.com/kb/1153/enabling-https The certificate does not cover the 100.x address or the LAN address (the page only describes the DNS name; treat IP coverage as not available).
- Once the page is HTTPS, browsers block plain-HTTP subresources. MDN: `fetch()` and `XMLHttpRequest` are blockable mixed content; `<video src>` is "upgradable" (rewritten to https, which fails for an HTTP-only provider), and "Mixed content requests that would otherwise be upgraded are blocked if the URL's host is an IP address". Safari blocks all mixed content by default. https://developer.mozilla.org/en-US/docs/Web/Security/Defenses/Mixed_content
- `ws://` from an HTTPS page: Chrome exempts it only when the host is an IP literal, `localhost`, or a `.local` name, and tells developers to use `wss://` for any other hostname. https://developer.chrome.com/docs/modern-web-guidance/guides/security/local-network-access Safari refuses it (reported for `ws://127.0.0.1` from an https page: https://developer.apple.com/forums/thread/672992, found via search, not opened; treat as UNCONFIRMED detail of a well-known behaviour).
- Two clean ways out, both verified by the rules above:
  1. Serve the UI and the command channel over plain HTTP on both networks (`http://<lan-ip>:<port>` at home, `http://<pi-magicdns-name>:<port>` on the tailnet). No HTTPS page means no mixed content. Tailscale already encrypts the tailnet hop. Cost: no secure context, so no service worker and no installable-PWA features.
  2. Serve HTTPS on the tailnet name with `tailscale serve --bg --https=443 <port>` and make every stream same-origin by proxying it through the Pi (`/stream/...`), with `wss://` on the same origin. This costs nothing extra if the Pi proxies streams anyway.
  Either way the client must never be handed a raw `http://<provider>/...` URL while it is on an HTTPS page.

### 2.4 webOS apps talking http:// and ws:// to a LAN host

- Two app types exist. A packaged app ships its files; a hosted app is a stub whose `index.html` redirects (`location.href = 'http://www.example.com/index.html'`) to content on a server, created with `ares-generate -t hosted_webapp`. LG's own example uses an `http://` URL. https://webostv.developer.lge.com/develop/getting-started/web-app-types
- Packaged apps run from a `file:` origin: no cookies ("the webOS TV platform does not support cookies on packaged web apps (file scheme)", https://webostv.developer.lge.com/develop/specifications/web-api-and-web-engine), and LG staff state "Packaged web apps are installed locally, so they do not have a CORS origin" and "To execute HTTP requests, please use a hosted web app" (2026-06-18/19). https://forum.webostv.developer.lge.com/t/how-are-we-supposted-to-handle-cors-with-a-non-hosted-app/28241 The reporter observed no `Origin` header at all from an installed app. Our own server can simply answer `Access-Control-Allow-Origin: *` on the LAN, so this is workable either way, but the hosted model removes the question.
- Hosted model consequences for this project (inference from the above, needs one device test): the page origin is `http://<pi>:<port>`, so same-origin `fetch`, `ws://<pi>:<port>/ws`, and same-origin proxied streams have no CORS and no mixed-content issue on any webOS version; and the TV UI updates when the Pi is redeployed, with no reinstall. The stub must show a clear "server unreachable" screen with retry, because a failed redirect otherwise leaves a blank app.
- `appinfo.json` has no documented field for network, CORS, or mixed-content policy. https://webostv.developer.lge.com/develop/references/appinfo-json Relevant fields: `title` ("the app title to be shown on the Launcher and the app window": this is the display name the voice assistant will launch by, so pick a unique, easily spoken one), `id`, `handlesRelaunch`, `disableBackHistoryAPI`.
- Whether older LG firmware trusts current Let's Encrypt chains is UNCONFIRMED; it is another reason to keep the TV on plain HTTP to the LAN address.

### 2.5 Private Network Access / Local Network Access in Chromium

- Private Network Access (CORS-preflight based) was put on hold and replaced by Local Network Access (LNA), a permission prompt. Timeline: opt-in flag in Chrome 138, "The permission prompt is launching in Chrome 142" (update dated 2025-09-29). https://developer.chrome.com/blog/local-network-access
- What is gated: "any request from the public network to a local network or loopback destination". Permission can be requested only from secure contexts; "Local Network Access permissions are denied automatically in insecure (`http://`) top-level contexts." Checks apply "only when a request crosses from a less private address space into a more private address space". Two permissions exist, `local-network` and `loopback-network`. https://developer.chrome.com/blog/local-network-access and https://developer.chrome.com/docs/modern-web-guidance/guides/security/local-network-access
- The WICG draft lists `100.64.0.0/10` (Carrier-Grade NAT, the range Tailscale uses) as address space "local", and notes Chromium "does not enforce the permission for cross-origin local requests". https://wicg.github.io/local-network-access/
- What this means here:
  - Mac Chrome opening `http://192.168.x.x:<port>` or `http://<pi>.ts.net` (resolves to 100.x): the page itself is in the local address space; its requests to the Pi are local-to-local (not gated) and its requests to the public provider go toward a more public space (not gated). No prompt. (Inference from the quoted rules.)
  - A page hosted on the public internet that tries to reach the Pi would hit the prompt, and would be denied outright if served over http. So never host the UI on a public origin.
  - webOS TVs are unaffected: the newest engine is Chromium 132 (webOS 26), older than the Chrome 142 rollout. (Inference from the two version facts.)

---

## 3. Driving the TV from the server (LG SSAP)

### 3.1 Libraries

| Library | Version (date) | Lang | License | Notes | Source |
|---|---|---|---|---|---|
| `aiowebostv` | 2.0.3 (2026-12-12), Python >= 3.12 | Python asyncio | Apache-2.0 per repo (PyPI metadata field empty) | Used by Home Assistant. Tries `wss://host:3001` first, falls back to `ws://host:3000`, TLS verification off ("webOS uses self-signed certificates"). | https://pypi.org/project/aiowebostv/ , https://raw.githubusercontent.com/home-assistant-libs/aiowebostv/main/aiowebostv/webos_client.py |
| `lgtv2` | 2.1.1 (npm modified 2026-11-25) | Node (20.19+, 22.12+, 24+) | MIT | Tries `wss://<tv>:3001` then `ws://<tv>:3000` and remembers what worked. Key file per host, `clientKey`/`saveKey` options, `LGTV2_KEY_DIR`. `request`, `subscribe`, `getSocket`. | https://github.com/hobbyquaker/lgtv2 , npm registry |
| `bscpylgtv` | 0.5.5 (2026-09-30) | Python | MIT | CLI `bscpylgtvcommand <ip> launch_app_with_params <id> "<json>"`; sqlite key store (`.aiopylgtv.sqlite`), `-k` key, `-p` key path, `-w` to connect without SSL; pairing types PROMPT/PIN/COMBINED. Calibration-oriented. | https://github.com/chros73/bscpylgtv , PyPI |
| `PyWebOSTV` | 0.8.9 (2023-02-21), stale | Python sync | MIT | `client.register(store)` yields `PROMPTED` then `REGISTERED`; `secure=True` for newer firmware; author states no unit tests. | https://github.com/supersaiyanmode/PyWebOSTV , PyPI |

The license cell for aiowebostv is from memory of the repository and is UNCONFIRMED; check `LICENSE` before vendoring.

Recommendation: `lgtv2` 2.1.1, because the server is Node 24 and one language means one codebase. `aiowebostv` is the reference to read when behaviour is unclear, since Home Assistant exercises it on the widest set of TVs.

### 3.2 Pairing and key storage

- First connection sends a registration message; the TV answers `pairingType: "PROMPT"` and shows an on-screen prompt; on acceptance the TV returns a `client-key` which must be stored and sent on every later connection. aiowebostv waits up to `PAIRING_TIMEOUT = 130` s and raises `WebOsTvPairError` on failure. https://raw.githubusercontent.com/home-assistant-libs/aiowebostv/main/aiowebostv/webos_client.py
- "LG Connect Apps" must be enabled in the TV's Network settings or pairing fails (older models: "Mobile App" in general settings). https://www.home-assistant.io/integrations/webostv/ and https://www.openhab.org/addons/bindings/lgwebos/
- Transport by generation: firmware from 2023 on "only accept secure websocket connections on port 3001"; TVs before 2018 only offer `ws://<tv>:3000`. https://github.com/hobbyquaker/lgtv2 openHAB says of `useTLS`: "This is required by latest firmware versions and should work with older versions as well." https://www.openhab.org/addons/bindings/lgwebos/
- Our server pairs as its own SSAP client with its own key; that is independent of the voice assistant's existing pairing. (That a TV accepts several paired clients at once is standard behaviour but I did not open a source stating it: UNCONFIRMED.) Store the key in the server's data directory, mode 0600, never in the repository.

### 3.3 Power on

- SSAP is unreachable when the TV is off, so power-on is Wake-on-LAN: openHAB "will attempt to power on the TV by broadcasting a Wake on Lan packet" using the TV's MAC; Home Assistant's `async_turn_on` calls `client.turn_on(macs)` with an optional broadcast address. https://www.openhab.org/addons/bindings/lgwebos/ and https://raw.githubusercontent.com/home-assistant/core/dev/homeassistant/components/webostv/media_player.py
- Settings (Home Assistant docs): 2017+ models "Settings > General > Mobile TV On > Turn On Via WiFi"; 2025+ models "Settings > Support > IP control settings > Wake on LAN"; "The exact setting name can vary by model and webOS version." "This usually only works if the TV is connected to the same network." https://www.home-assistant.io/integrations/webostv/ A user-reported path on a newer set is "General > Devices > External Devices > TV On With Mobile > Turn on via Wi-Fi" (forum anecdote, found via search, UNCONFIRMED).
- Docker: WOL broadcast and SSDP need host networking or macvlan (openHAB page above). Run the server container with `network_mode: host`, or send WOL from a host-network helper.
- `system/turnOn` exists as an SSAP endpoint in aiowebostv (`POWER_ON = "system/turnOn"`), usable only when the TV's network stack is still up. https://raw.githubusercontent.com/home-assistant-libs/aiowebostv/main/aiowebostv/endpoints.py Whether "Quick Start+" / "Always Ready" keep SSAP reachable in standby on this TV is UNCONFIRMED.
- The existing assistant already powers the TV on. Our server only needs WOL as a fallback for phone-initiated "play on TV" when the TV is off.

### 3.4 Launch by id with params, foreground detection

All endpoint strings below are verbatim from https://raw.githubusercontent.com/home-assistant-libs/aiowebostv/main/aiowebostv/endpoints.py (prefix `ssap://`):

- Launch: `system.launcher/launch` with payload `{"id": "<appId>", "params": {...}}` (`launch_app_with_params`) or `{"id", "contentId"}` (`launch_app_with_content_id`). Also `com.webos.applicationManager/launch`. lgtv2's README shows `{id: 'youtube.leanback.v4', params: {contentTarget: '...'}}`. https://github.com/hobbyquaker/lgtv2
- LG's Application Manager reference: `launch` takes `id` (required) and `params` (object "that contains the parameters for the target application"). https://webostv.developer.lge.com/develop/references/application-manager The app reads them from `webOSLaunch` / `webOSRelaunch` `event.detail` (Section 1.4).
- Close: `system.launcher/close` with `{"id"}`.
- Foreground app: `com.webos.applicationManager/getForegroundAppInfo` returns `appId`; it can be subscribed (`subscribe_current_app`). Installed apps with titles: `com.webos.applicationManager/listLaunchPoints` (returns `launchPoints`, each with id and title). This is how to translate our display name to our app id once, at setup.
- Toast: `system.notifications/createToast`. Useful for "beIN Sports 1 opening" feedback before the app is up.
- That SSAP `params` reach a developer-mode sideloaded app the same way they reach store apps is an inference from the generic launch contract; verify on the real TV with one `launch` call and a `console.log(event.detail)`.

---

## 4. HTTP API meant to be called by an LLM voice assistant

Sources for the conventions used: IETF `draft-ietf-httpapi-idempotency-key-header-09` (2026-11-21, active): repeat of a completed key gets "a response consistent with the request being completed", a reused key with a different payload gets 422, a retry while the first is in flight gets 409. https://datatracker.ietf.org/doc/draft-ietf-httpapi-idempotency-key-header/ The rest of this section is design.

Principles:

1. One call does the whole job: resolve text, pick the device, deliver or queue, and say what happened.
2. Domain outcomes (ambiguous, not found, TV offline) return HTTP 200 with a `status` field and a ready-to-speak `speech` string. Tool-calling LLMs often discard the body of a non-2xx response, and these outcomes are answers, not failures. 4xx is reserved for malformed requests, 401 for a bad token, 5xx for server faults.
3. Every response states what was matched and what else was close, so the LLM can ask a follow-up without a second call.
4. Accept both POST with JSON and GET with query parameters, because some assistant tool runtimes only do GET.

```
POST /api/v1/play
Authorization: Bearer <assistant-token>
Idempotency-Key: <uuid>            (optional; request_id in the body is equivalent)

{ "query": "beinsport 1 raw",      free text as heard
  "device": "tv",                  device id, name, alias, or "default"
  "kind": "live",                  live | movie | series | any   (default: live, then any)
  "on_ambiguous": "ask",           ask | best                    (default: ask)
  "dry_run": false,
  "lang": "tr" }

200
{ "status": "playing",             playing | queued | ambiguous | not_found | device_unknown | busy
  "speech": "beIN Sports 1 RAW salon televizyonunda aciliyor.",
  "matched": { "item_id": "live:1234", "name": "BEIN SPORTS 1 RAW",
               "base": "bein spor 1", "tags": ["raw"], "score": 0.97, "why": "exact base + requested tag" },
  "alternatives": [ { "item_id": "live:1230", "name": "BEIN SPORTS 1 FHD", "tags": ["fhd"], "score": 0.90 }, ... ],
  "device": { "id": "tv-salon", "name": "Salon TV", "state": "foreground" },
  "command": { "id": "cmd_01J...", "state": "delivered", "expires_at": "..." },
  "next_action": null }
```

When the TV app is not connected:

```
{ "status": "queued",
  "speech": "beIN Sports 1 RAW hazir, televizyonda uygulama acilinca baslayacak.",
  "command": { "id": "cmd_...", "state": "pending", "expires_at": "<now + 120 s>" },
  "next_action": { "type": "launch_app", "app_name": "<our display title>", "app_id": "<our app id>" },
  "device": { "id": "tv-salon", "state": "app_closed" } }
```

`next_action` is the only thing the assistant has to act on, and it is exactly what it can already do (power on, launch by display name). If our own SSAP launch succeeded, `next_action` is null and `device.state` is `launching`.

Other endpoints:

| Endpoint | Purpose |
|---|---|
| `GET /api/v1/play?q=...&device=tv` | Same as POST, for GET-only callers |
| `GET /api/v1/resolve?q=...&kind=live&limit=5` | Dry run: ranked matches, nothing plays |
| `POST /api/v1/devices/{id}/command` `{ "type": "pause" \| "resume" \| "stop" \| "seek" \| "next_variant" \| "channel_up" \| "channel_down" }` | Transport control |
| `GET /api/v1/now` | What is playing where; who holds the provider connection |
| `GET /api/v1/devices` | Devices, names, aliases, online state |
| `GET /api/v1/commands/{id}` | State of a command: pending, delivered, acked, failed, superseded, expired |
| `GET /api/v1/health` | Server, catalogue age, provider reachability from the last refresh |

Idempotency and duplicate speech events:

- Same `Idempotency-Key`/`request_id` within 10 minutes returns the stored response and creates no new command.
- No key: the same normalised query for the same device within 5 s is treated as a duplicate (speech pipelines fire twice often enough to matter).
- A new play command for a device supersedes any pending one for that device (latest wins).
- Pending commands expire (default 120 s). An expired command is never executed, so "play X" said last night does not start when the app is opened the next day.

Error wording rules: `speech` is one sentence, in the request language, names the thing and the device, and contains no ids, URLs, or stack traces. A separate `detail` field carries the technical reason for logs. Examples: `ambiguous`: "Iki kanal buldum: beIN Sports 1 ve beIN Sports Max 1. Hangisi?"; `not_found`: "'X' diye bir kanal bulamadim. En yakini: A, B."; `device_unknown`: "'yatak odasi' diye bir cihaz yok. Kayitli cihazlar: Salon TV, iPhone, Mac."

---

## 5. Free text to channel matching for Turkish names from speech recognition

### 5.1 What other projects do

- Home Assistant `webostv` (live TV channels): case-insensitive exact name match wins; else exact channel-number match; else the last case-insensitive substring match; if nothing matches, nothing happens. No scoring, no alternatives. https://raw.githubusercontent.com/home-assistant/core/dev/homeassistant/components/webostv/media_player.py
- Home Assistant Assist: media players can implement `MediaEntityFeature.SEARCH_MEDIA` / `async_search_media`; the matching itself is left to each integration. https://contributors.home-assistant.io/blog/2025/04/17/search-media-play/ The `HassMediaSearchAndPlay` intent is described in a public dataset as "Searches for media and plays the first result" (seen in search results only, UNCONFIRMED).
- Kodi voice skill (`m0ngr31/kodi-voice`, used by Kanzi): `matchHeard()` first tries a case-insensitive exact match, then an ASCII-sanitised exact match (NFKD, drop non-ASCII, strip symbols), and only then fuzzy matching with fuzzywuzzy `process.extractBests(..., scorer=fuzz.UQRatio, score_cutoff=75)`, run over up to five variants of the heard phrase: as-is, `digits2roman`, `words2roman`, `words2digits`, `digits2words`. https://raw.githubusercontent.com/m0ngr31/kodi-voice/master/kodi_voice/kodi.py
- Take-aways: exact-after-normalisation first, fuzzy second, a fixed cutoff, and generating digit/word variants of the query. None of these projects model quality variants of the same channel, which is the main extra problem here.

### 5.2 Normalisation (Turkish specifics)

- JavaScript's default lowercasing is wrong for Turkish: `"İ".toLocaleLowerCase("tr") === "i"` is true while with `en-US` it is false (it yields `i` plus a combining dot). https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/String/toLocaleLowerCase
- Dotless `ı` (U+0131) has no Unicode decomposition, so `normalize('NFD')` plus stripping combining marks folds `ş ğ ü ö ç â î` but leaves `ı` alone. Checked locally on 2026-12-23, not from a URL: Python `unicodedata.decomposition('ı')` returns an empty string while `İ` decomposes to `0049 0307` and `ş` to `0073 0327`; in Node 24 `'ı'.normalize('NFD').length` is 1, `'İ'.toLowerCase().length` is 2 (i plus combining dot), and `'I'.toLocaleLowerCase('tr')` is `ı`. So map the i-forms explicitly.
- Pipeline, applied identically to catalogue names at index time and to queries:
  1. `normalize('NFKC')`.
  2. Explicit map before any lowercasing: `İ -> i`, `I -> i`, `ı -> i`. Folding both i-forms to `i` is deliberate: speech recognisers and playlist authors mix them freely (`BEIN`, `beın`, `BEİN`).
  3. Lowercase, then `normalize('NFD')` and remove `\p{M}` (this handles `ş ğ ü ö ç â`).
  4. Strip catalogue decoration: leading country/group prefixes (`tr:`, `tr |`, `[tr]`, `tr -`), bracketed notes, emoji, and separators `| : - _ . / ( ) [ ]` become spaces.
  5. Split letter/digit boundaries (`beinsport1` -> `beinsport 1`, `trt1` -> `trt 1`), after first protecting known alphanumeric tokens (`4k`, `8k`, `h264`, `h265`, `50fps`, `60fps`, `a2`, `s1e2`).
  6. Number words to digits, Turkish and English: `bir 1, iki 2, uc 3, dort 4, bes 5, alti 6, yedi 7, sekiz 8, dokuz 9, on 10`; `one, two, ...`.
  7. Token synonyms to one canonical form: `sport | sports | spor -> spor`; `beinsport | beinsports | beinspor -> bein spor`; `be in | bien | bayn | bein -> bein`; `haber | news` kept distinct; `tv`, `kanal`, `channel`, `kanali` dropped when other tokens remain.
  8. Extract quality/variant tags into a separate set and remove them from the base: `sd`, `hd`, `fhd | full hd | 1080 | 1080p`, `uhd | 4k | 2160`, `hevc | h265 | h 265`, `50fps | 50 fps | 60fps`, `raw`, `yedek | backup | alt`, and trailing duplicate markers such as `-2`, `(2)`, `#2`.
  9. Collapse whitespace. The result is `base` (for example `bein spor 1`), `numbers` (`[1]`), and `tags` (`{raw}`).
- The synonym and tag lists are data files, not code, because they will grow from real mis-hearings. Log every query with what was matched so the lists can be extended. The specific mis-hearing variants listed in step 7 are my own starting guesses, not taken from a source.
- Caveat on trailing numbers: `bein spor 1 -2` (second copy of channel 1) and `bein spor 2` must not be confused. Only treat a number as a duplicate marker when it follows a tag or an explicit separator in the original string; otherwise it is part of the channel identity.

### 5.3 Grouping and ranking quality variants

- At index time, group catalogue rows by `(kind, base)`. A group is a logical channel; its rows are variants with tags.
- Matching a query is two decisions that must stay separate: which logical channel, then which variant.
- Which logical channel:
  1. Hard filter: every number in the query must be in the candidate's numbers, and the reverse when the query has numbers. "bein spor 1" may never resolve to "bein spor 2" however similar the strings are. If the query has no number and candidates differ only by number, that is an ambiguity, not a guess.
  2. Tier A, exact: query base equals group base. Score 1.0.
  3. Tier B, token containment: all query tokens are in the group base (query `bein 1` -> `bein spor 1`) or the reverse. Score 0.90 minus 0.03 per extra token.
  4. Tier C, fuzzy: per-token edit distance (each query token within 1 edit for length 4 to 7, 2 edits for 8+, none for shorter), then a whole-string token-set ratio. Score is the ratio scaled into 0.60 to 0.85. Cutoff 0.75, the same figure the Kodi skill uses.
  5. Tie-breakers: user favourites, recently watched, then catalogue order.
- Which variant, inside the chosen group:
  1. Tags in the query are requirements. `raw` in the query means only RAW variants; if none exist, fall back to the default order and say so in `speech`.
  2. No tags in the query: use the device's preference order filtered by its capabilities. A sensible starting order is `fhd, hd, raw, 50fps, uhd/4k, hevc, sd`, with `hevc` and `uhd` removed for devices that cannot decode them. This order is a starting assumption; what RAW, UHD and HEVC variants actually carry has not been probed yet.
  3. Sticky choice: remember per device and group the last variant that played for more than 60 s without a stall, and prefer it.
  4. Health: a variant that failed to start, or stalled repeatedly, in the last 10 minutes is demoted. Backup variants (`yedek`, `-2`) are used only after primaries fail.
  5. The ordered variant list is sent with the play command so the client can fall through to the next variant on a start failure without another round trip, reporting each failure.
- Ambiguity rule: if the best two different groups are within 0.05 of each other and neither is Tier A, return `status: "ambiguous"` with both (unless `on_ambiguous: "best"`).
- Worked example: "beinsport 1 raw" -> steps 2 to 8 give base `bein spor 1`, numbers `[1]`, tags `{raw}` -> Tier A match on group `bein spor 1` -> variant filter `raw` -> `BEIN SPORTS 1 RAW`. The same result follows from "be in sports bir raw" and "BEİN SPORT 1 RAW".

### 5.4 Libraries

| Library | Version (npm/PyPI, date) | License | What it is | Fit |
|---|---|---|---|---|
| MiniSearch | 7.3.0 (2026-12-22) | MIT | In-memory inverted index; prefix, exact and fuzzy match (`fuzzy: 0.2` = edit distance 0.2 x term length, `maxFuzzy` default 6), field boosting, `combineWith` AND/OR, BM25+ scoring, custom `tokenize` / `processTerm`, zero dependencies | Best single choice: one index for the 34k-item catalogue serves both the typed search UI and the voice resolver's Tier B/C. Plug the Section 5.2 normaliser into `processTerm`. https://github.com/lucaong/minisearch , https://lucaong.github.io/minisearch/types/MiniSearch.SearchOptions.html |
| Fuse.js | 7.5.0 stable (2026-12-12); site shows 7.6.0-beta.7 | Apache-2.0 | Bitap fuzzy over whole strings; `ignoreDiacritics` (default false), `threshold` 0.6, `distance` 100, `ignoreLocation` false | Works, but whole-string scoring makes number-exactness and tag handling harder to control; scans every record per query. https://www.fusejs.io/fuzzy-search.html |
| fuzzysort | 4.1.0 (2026-12-19) | MIT | "Fast SublimeText-like fuzzy search"; normalises Unicode and strips diacritics; score 0 to 1 | Good for a type-to-filter box. The README does not mention typo tolerance, so it is a poor fit for mis-heard words. https://github.com/farzher/fuzzysort |
| fuzzball | 2.2.6 (2026-04-30) | MIT | JS port of TheFuzz/RapidFuzz: `ratio`, `partial_ratio`, `token_sort_ratio`, `token_set_ratio`, `WRatio`, `extract()` with `scorer`, `processor`, `limit`, `cutoff` | Optional second stage if a whole-string token-set ratio is wanted for Tier C. https://github.com/nol13/fuzzball.js |
| RapidFuzz | 4.0.1 (2026-12-18) | MIT (per project, PyPI field empty: UNCONFIRMED) | Python/C++ | Only relevant if the server were Python. It is not. https://pypi.org/project/rapidfuzz/ |

Recommendation: write the normaliser and the number/tag logic ourselves (about 150 lines plus data files; this is where correctness comes from), and use MiniSearch 7.3.0 for candidate retrieval. Add fuzzball only if Tier C quality proves insufficient in real use. The relative ranking of these libraries for Turkish speech input is my judgement from their documented matching models; nobody has benchmarked it on this catalogue.

---

## 6. Xtream Codes / XUI.one API as actually implemented

Primary source for this section: XC_VM source at commit `62d8197` (2026-12-21), https://github.com/Vateron-Media/XC_VM (AGPL-3.0, "an open-source IPTV platform based on Xtream Codes", "not affiliated with or endorsed by XUI.one", ships an XUI migration guide: https://raw.githubusercontent.com/Vateron-Media/XC_VM/main/README.md). Files read: `src/bin/nginx/conf/nginx.conf`, `src/Public/Controllers/Api/PlayerApiController.php`, `src/Public/stream/auth.php`, `src/Public/stream/live.php`, `src/Streaming/Protection/ConnectionLimiter.php`, `src/Streaming/Lifecycle/ShutdownHandler.php`, `src/Domain/Stream/PlaylistGenerator.php`. Everything here needs one confirmation pass against the real XUI.one 1.5.13 panel during implementation.

### 6.1 `player_api.php` actions

`GET http://<host>/player_api.php?username=<user>&password=<pass>[&action=...]`

- No action: `user_info` (`username`, `password`, `message`, `auth`, `status`, `exp_date`, `is_trial`, `active_cons`, `created_at`, `max_connections`, `allowed_output_formats`) and `server_info` (`url`, `port`, `https_port`, `server_protocol`, `rtmp_port`, `timestamp_now`, `time_now`, `timezone`). `active_cons` is the live count of this line's open connections and is the cheapest way to see whether the single slot is in use.
- Valid actions (verbatim list): `get_live_categories`, `get_live_streams`, `get_vod_categories`, `get_vod_streams`, `get_vod_info`, `get_series_categories`, `get_series`, `get_series_info`, `get_short_epg`, `get_simple_data_table`, `get_epg`.
- `get_live_streams` row fields: `num`, `name`, `stream_type`, `stream_id`, `stream_icon`, `epg_channel_id`, `added`, `custom_sid`, `tv_archive`, `direct_source`, `tv_archive_duration`, `category_id`, `category_ids`, `thumbnail`. Optional `category_id` filter.
- `get_vod_info&vod_id=<id>` returns `movie_data` including `stream_id` and the container; `get_series_info&series_id=<id>` returns `episodes[season][]` with `id`, `episode_num`, `title`, `container_extension`.
- `get_short_epg&stream_id=<id>[&limit=N]`: default limit 4 in this source (community docs say other defaults; trust the code and pass `limit` explicitly). `title` and `description` are base64-encoded; entries carry `start`, `start_timestamp`, `stop_timestamp`. `get_simple_data_table&stream_id=<id>` returns the full listing with `now_playing` and `has_archive` flags.
- Path-style aliases also exist: `/player_api/<user>/<pass>[/<action>]`.

Community references disagree with each other on details such as the `get_short_epg` parameter name and default limit (search results from https://drm-free.duckdns.org/thegame_1980/xtream-codes-api-documentation and others, not opened). I trust the source code over them.

### 6.2 Stream URL shapes (nginx rewrites, verbatim patterns)

| Content | URL |
|---|---|
| Live, MPEG-TS | `/live/<user>/<pass>/<stream_id>.ts` (also `/live/<user>/<pass>/<stream_id>` and bare `/<user>/<pass>/<stream_id>`, both default to ts) |
| Live, HLS | `/live/<user>/<pass>/<stream_id>.m3u8` |
| Movie | `/movie/<user>/<pass>/<stream_id>.<container_extension>` |
| Series episode | `/series/<user>/<pass>/<episode_id>.<container_extension>` |
| Catch-up | `/timeshift/<user>/<pass>/<duration_minutes>/<start>/<stream_id>.<ext>` |
| Catch-up, query form | any live URL with `?utc=<start>` becomes a timeshift request of 360 minutes |
| Playlist | `/playlist/<user>/<pass>/<type>` or `/get.php?username=..&password=..&type=m3u_plus&output=ts` |
| XMLTV | `/xmltv.php?username=..&password=..` or `/epg/<user>/<pass>` (`/epg/<user>/<pass>/gz` for gzip) |
| Encrypted playlist entries | `/play/<token>.<ext>`, `/play/<token>/<ext>`, `/play/<token>` (ts) |

- Catch-up is only available where `tv_archive = 1` and `tv_archive_duration > 0` for the channel; the `<start>` format is not shown in the rewrite and varies by panel (commonly `YYYY-MM-DD:HH-MM`): UNCONFIRMED, read it from a real EPG entry's `start` field and test.
- Request flow for every stream URL: `/stream/auth` validates, then answers `302 Location: <server>/auth/<token>` (or `/auth/<stream_id>.ts?token=...` in CDN mode). The redirect token is short-lived: `$rExpiresAt = $rActivityStart + $rCreateExpiration + ...` with `create_expiration` defaulting to 5 seconds. So: always start from the canonical URL, follow the redirect immediately, and never store or reuse the redirect target.
- Use `player_api.php` ids to build `/live/...` URLs ourselves. Do not parse the M3U for playback: it is larger, slower, and may contain `/play/<token>` entries instead of ids.

### 6.3 How `/play/<token>` URLs in `m3u_plus` behave

- When the panel's `encrypt_playlist` setting is on, each playlist entry is `play/<token>.<ext>` where the token is the encrypted string `<type>/<username>/<password>/<stream_id>/<ext>` under the panel's `live_streaming_pass` (`PlaylistGenerator.php`). The plaintext built there contains no expiry.
- On use, `auth.php` decrypts it back into exactly those fields and proceeds as a normal credentialed request. An optional sixth field is treated as an expiry (`TOKEN_EXPIRED` if past), and MAG-device tokens carry a device token instead.
- So a `/play/` token is the account credentials plus one stream id in an envelope: it is not bound to an IP, a device, or a user agent by the token itself, and (as generated for playlists) does not expire until the password or the panel key changes. Treat such URLs as secrets equal to the password.
- If a line has a 32-character `access_token`, URLs take the form `/<type>/<access_token>/<id>.<ext>` instead.

### 6.4 User-agent and other request checks

Checked in `auth.php` before a stream starts, each with its own error code: blocked user agents (`BLOCKED_USER_AGENT`, unless the line has `bypass_ua`), empty user agent when `disallow_empty_user_agents` is set (`EMPTY_USER_AGENT`), per-line `allowed_ua` list (`NOT_IN_ALLOWED_UAS`), per-line `allowed_ips`, country allow-list and forced country, ISP lock (`ISP_BLOCKED`), hosting/proxy ASN detection (`HOSTING_DETECT`, `PROXY_DETECT`, `ASN_BLOCKED`), restream detection (`RESTREAM_DETECT`), allowed output format per line (`USER_DISALLOW_EXT`), panel-wide `disable_hls` / `disable_ts` (`HLS_DISABLED`, `TS_DISABLED`), bouquet membership.

Consequences: always send a non-empty, stable, ordinary player user agent; use the same one for probing and for playback; keep all provider traffic leaving from the home connection (a residential IP) and not from a datacentre or a VPN exit. Which user agents this particular provider blocks is UNCONFIRMED and must be found by testing during implementation.

### 6.5 How connections are counted and released

- A connection is a row in `lines_live` (or a Redis key) created by the stream handler, keyed by a per-request `uuid`. API calls to `player_api.php` and playlist downloads do not create one.
- MPEG-TS: one long HTTP response equals one connection. On client disconnect the PHP shutdown handler marks the row `hls_end = 1`. With `monitor_connection_status` on, the loop checks the connection about every 5 s; the legacy relay also ends after about 16 s with no data. So the slot is normally freed within seconds of closing the socket, but not instantly.
- HLS: one logical connection per viewer (deterministic key, repeated playlist requests reuse the row), kept alive by `hls_last_read` updates on each playlist/segment fetch and reaped after a period of silence. The source comments say this reaper "clears only slowly", so an HLS session holds the slot for longer after you stop than a TS session does. The exact timeout is UNCONFIRMED.
- Over the limit: `ConnectionLimiter::closeConnections` closes the line's oldest connections until the count fits, "preferring ones from the requesting device (same IP + user agent), then the same IP, then any". The new request wins; the old stream is cut.
- A separate panel setting, `disallow_2nd_ip_con`, refuses a second connection from a different IP while one is active and serves the "already connected" clip instead (`USER_ALREADY_CONNECTED`).
- What this means with `max_connections = 1`:
  - Channel zapping on one device from one IP with one user agent is the case the panel handles most gracefully, and MPEG-TS frees the slot faster than HLS.
  - Two devices can never play at once. "Play on TV" while the phone is playing must stop the phone first.
  - A phone on mobile data fetching directly from the provider is a different IP than the house. Depending on `disallow_2nd_ip_con` it is either refused or it cuts the TV. If the Pi proxies all streams, the provider only ever sees the home IP and one user agent.
  - ffprobe checks, thumbnail grabs, and "is this variant alive" tests each consume the single slot. Never run them while something is playing.
  - Whether XUI.one 1.5.13 kicks the oldest connection (as this source does) or refuses the new one is UNCONFIRMED; design for the stricter case by always releasing before acquiring.

---

## Recommendation: concrete control-plane design

### R0. Shape

One Node 24 server on the Pi (Docker, host networking for WOL/SSDP), one web client codebase served by that server for TV, phone and Mac, one WebSocket endpoint. The TV app is a webOS hosted-app stub that redirects to `http://<pi-lan-ip>:<port>/tv`. The server alone holds the provider credentials. No mDNS, SSDP-from-client, or DIAL.

Network addressing: at home everything uses `http://<pi-lan-ip>:<port>`. Away, phone and Mac use the tailnet: either `http://<pi-magicdns-name>:<port>` or, if a secure context is wanted, `https://<pi>.<tailnet>.ts.net` via `tailscale serve --bg --https=443 <port>`. With HTTPS every stream must be same-origin through the Pi.

### R1. Entities

| Entity | Fields | Notes |
|---|---|---|
| `Source` | id, base_url, username, password, user_agent, refreshed_at, max_connections | Stored server-side only, never sent to clients |
| `Item` | id (`live:<stream_id>`, `movie:<id>`, `episode:<id>`), kind, raw_name, base, numbers, tags, category, icon, epg_id, container | From `player_api.php`, refreshed on a schedule |
| `Group` | key (`kind` + `base`), item ids ordered by default preference | The logical channel |
| `Device` | id, name, aliases[], kind (`webos`, `ios`, `mac`, `web`), capabilities {hevc, uhd, fps50}, token, last_seen, conn_state (`foreground`, `background`, `app_closed`, `off`, `unknown`), is_default | TV row also has ssap {host, mac, client_key, app_id, app_title} |
| `Playback` | device_id, item_id, variant tags, state, position, started_at, last_error | In memory, last value per device |
| `Lease` | holder device_id, item_id, since | Models the provider's single connection |
| `Command` | id, device_id, type, payload, request_id, created_at, expires_at, state (`pending`, `delivered`, `acked`, `failed`, `superseded`, `expired`) | Persisted (SQLite) so a server restart does not lose a pending play |
| `PairingCode` | user_code, device_secret, device_kind, expires_at, claimed_by | 10-minute lifetime |
| `QueryLog` | heard, normalised, matched item, score, tier, device, outcome | Feeds the synonym lists |

### R2. Pairing and setup flow

1. TV app first start: `POST /api/v1/pair/start {kind:"webos", name_hint}` returns `{user_code:"WDJB-MJHT", device_secret, qr_url:"http://<pi>/pair?code=WDJBMJHT", expires_in:600}`. The TV shows the QR and the code, and opens the WebSocket with `device_secret` in a "pending" role.
2. Phone scans the QR (camera app opens the page; no app install needed). The page shows "Name this TV" and, if no `Source` exists yet, a field to paste the playlist link. The server parses host, username and password out of the pasted link and validates it with one `player_api.php` call.
3. `POST /api/v1/pair/claim {code, name, aliases, is_default}`. The server creates the `Device`, issues its long-lived token, and pushes `paired {device_id, token}` down the TV's socket. The TV stores the token in `localStorage` (available because the hosted app has an http origin) and goes to the home screen.
4. Phone and Mac register themselves without a code: opening the site creates a `Device` after one "name this device" prompt. Being on the LAN or the tailnet is the trust boundary; the server binds only to the LAN and tailnet interfaces, never to a public one.
5. The voice assistant gets one static bearer token from the setup page.
6. One-time SSAP setup from the setup page: discover the TV (SSDP, or type the IP), press "Pair", accept the prompt on the TV, the server stores the client key, reads the TV's MAC, calls `listLaunchPoints`, and records our app's id by matching `title`. The page also shows a checklist: enable "LG Connect Apps", enable the turn-on-via-network setting for this model, reserve the TV's IP in the router.

User codes: 8 characters from `BCDFGHJKLMNPQRSTVWXZ`, case-insensitive, dashes ignored, 5 wrong attempts per minute per IP.

### R3. HTTP endpoints

```
Voice / automation (Bearer assistant token)
  POST /api/v1/play                      Section 4
  GET  /api/v1/play?q=&device=
  GET  /api/v1/resolve?q=&kind=&limit=
  POST /api/v1/devices/{id}/command
  GET  /api/v1/now
  GET  /api/v1/devices
  GET  /api/v1/commands/{id}

Clients (Bearer device token)
  GET  /api/v1/session                   device record, pending command if any, server time, lease
  GET  /api/v1/catalog/...               categories, groups, items, search
  GET  /api/v1/epg/short?item=
  POST /api/v1/playback/url {item_id}    returns a playable URL for this device (proxied /stream/<opaque>), acquires the lease
  POST /api/v1/playback/release

Pairing / setup (LAN or tailnet only)
  POST /api/v1/pair/start
  POST /api/v1/pair/claim
  POST /api/v1/source                    paste playlist link or host/user/pass
  POST /api/v1/tv/ssap/pair
  GET  /api/v1/health

Streams
  GET  /stream/<opaque>                  the Pi fetches from the provider and relays; the client never sees credentials
WebSocket
  GET  /ws?token=<device token>
```

### R4. WebSocket messages (JSON, one per frame, every message has `t`)

Client to server:

| `t` | Payload | When |
|---|---|---|
| `hello` | device_id, app_version, capabilities, visibility, launch_params | On connect |
| `state` | playback {item_id, variant, state: `idle`, `loading`, `playing`, `paused`, `stalled`, `error`; position, buffer_ms}, visibility | On change, and every 10 s while playing |
| `ack` | command_id, ok, error | After executing a command |
| `event` | kind: `start_failed`, `stall`, `ended`, `variant_fallback`; item_id, detail | Feeds variant health |
| `ping` | | Every 20 s |

Server to client:

| `t` | Payload | When |
|---|---|---|
| `welcome` | server_time, device, pending command (if any), lease, devices snapshot | Reply to `hello` |
| `command` | id, type, payload, expires_at | Types: `play {item_id, variants[], url}`, `stop`, `pause`, `resume`, `seek {position}`, `next_variant`, `show_toast {text}`, `navigate {route}`, `reload` |
| `lease_revoked` | reason, taken_by | Another device took the provider connection: stop now |
| `state_sync` | devices [{id, name, conn_state, playback}] , lease | On any change, throttled to 1 per second |
| `paired` | device_id, token | End of pairing |
| `pong` | | |

Delivery rules: a command is `pending` until sent, `delivered` when written to a socket, `acked` when the client confirms. On every `hello` the server sends the newest unexpired, un-acked command for that device and marks older ones `superseded`. The TV app also calls `GET /api/v1/session` on cold start, on `webOSRelaunch`, and when `visibilitychange` reports visible, before the socket is up, so a pending play starts as early as possible.

### R5. "Play X on the TV" end to end

1. Assistant (or phone) calls `POST /api/v1/play {query, device:"tv"}`.
2. Server resolves the query (R6). On `ambiguous` or `not_found` it returns immediately; nothing is queued.
3. Server creates the `Command` (120 s expiry), superseding older pending ones for the TV.
4. Lease: if another device holds the provider connection, the server sends it `lease_revoked`, waits for its `state: idle` or 1.5 s, and closes that device's proxied stream on the Pi so the provider-side socket is really closed.
5. Delivery by TV state:
   - Socket open and visible: send `command`, answer `status: "playing"` after the ack (wait up to 2 s, otherwise answer `queued` with `command.state: "delivered"`).
   - Socket closed, SSAP reachable: `system.launcher/launch {id: <app_id>, params: {cmd: <command_id>}}`; answer `status: "queued"`, `device.state: "launching"`, `next_action: null`. The app, on start, reads `launch_params.cmd` or simply asks `/session`, and plays.
   - SSAP unreachable (TV off): send WOL to the stored MAC, retry SSAP for up to 20 s in the background, and answer straight away with `status: "queued"` and `next_action: {type:"launch_app", app_name}` so the assistant, which can already power on and launch by name, does it too. Launching twice is harmless: the second launch is a `webOSRelaunch` and the command has one id.
6. The TV app plays, acks, and reports `state`. The phone sees it through `state_sync`.
7. If the first variant fails to start within the client's timeout, the client moves to the next entry of `variants[]` and sends `event: variant_fallback`; the server records variant health.

The design is order-independent: "assistant launches app, then calls play" and "assistant calls play, then launches app" both work, which is what lets the assistant stay unchanged.

### R6. Matching algorithm

```
index time (catalogue refresh):
  for each item: (base, numbers, tags) = normalise(raw_name)        # Section 5.2
  group by (kind, base); order variants by default preference
  MiniSearch index over groups: fields base (boost 3), raw names (boost 1); processTerm = token normaliser

query time: resolve(text, device, kind):
  q = normalise(text)                                               # same function
  if q.base empty -> not_found
  candidates:
     A = groups where base == q.base                                -> score 1.00
     B = groups where tokens(q.base) is a subset of tokens(base), or the reverse
                                                                    -> 0.90 - 0.03 * extra_tokens
     C = MiniSearch(q.base, {combineWith:'AND', prefix:true, fuzzy:0.2})
                                                                    -> 0.60 .. 0.85 scaled from rank score
  drop any candidate whose numbers differ from q.numbers            # hard rule
  if q has no numbers and the top candidates differ only by number  -> ambiguous
  boost: +0.03 favourite, +0.02 watched in the last 7 days; kind preference live > series > movie unless kind given
  sort; best = first
  if best.score < 0.75 -> not_found, with the top 3 as alternatives
  if second is another group and best.score - second.score < 0.05 and best is not tier A -> ambiguous
  variant:
     if q.tags not empty -> variants having all q.tags; if none, fall back and flag "requested quality not available"
     else -> device preference order, filtered by device capabilities
     move the sticky variant (last good on this device) to the front
     move variants with failures in the last 10 minutes to the back; backups last
  return best group, ordered variants, alternatives (other groups, and other variants of the same group)
```

Every call writes a `QueryLog` row. A small admin page listing low-score and not-found queries is how the synonym file gets better over time.

### R7. Build order

1. `Source` + catalogue refresh + normaliser + `GET /resolve`, with a test file of spoken variants ("beinsport 1 raw", "be in sports bir", "trt bir", "TRT 1 HD").
2. WebSocket, `Device`, `Command`, `POST /play` against a browser tab as the first "device".
3. Pairing page and QR.
4. webOS hosted stub, `/session` pickup, relaunch handling: first test of the whole chain on the real TV.
5. SSAP: pairing, `listLaunchPoints`, launch with params, WOL.
6. Lease handling and variant fallback, tested with two devices.

---

## Not confirmed

1. That XUI.one 1.5.13 behaves like the XC_VM source read for Section 6: the 302 redirect with a roughly 5 s token, "oldest connection is closed" on exceeding `max_connections`, the `disallow_2nd_ip_con` refusal, HLS slot release timing, `get_short_epg` default limit, and the `/play/<token>` plaintext layout. All need one confirmation pass on the real panel.
2. Which user agents this provider blocks or requires, and whether it runs hosting/proxy ASN detection.
3. The `<start>` format for `/timeshift/...` and whether this provider has catch-up enabled on any channel.
4. That SSAP launch `params` reach a developer-mode sideloaded app in `webOSLaunch` / `webOSRelaunch` `event.detail` on this TV, and that one TV accepts our SSAP client alongside the assistant's.
5. The TV's webOS version, hence port (3000 or 3001), event object (`PalmSystem` or `webOSSystem`), and the exact menu path for the turn-on-via-network setting. Also whether SSAP stays reachable in standby (Quick Start+ / Always Ready).
6. That a hosted webOS app loading `http://<lan-ip>` content works without restriction on every webOS version from 4.x to 25 (LG documents the model with an http example; I found no per-version statement), and whether old firmware trusts current Let's Encrypt chains.
7. WebSocket and EventSource availability per webOS version: inferred from Chromium versions, not stated by LG. Behaviour of an open socket when the app is suspended is not documented.
8. Whether `NSAllowsLocalNetworking` covers Tailscale `100.x` literals or `*.ts.net` names over plain HTTP in a native iOS app.
9. Safari's exact handling of `ws://` and `http://` media from an HTTPS page on current iOS: MDN says Safari blocks all mixed content by default; I did not open a WebKit primary source.
10. That an unregistered private app cannot be launched through DIAL on webOS.
11. The Turkish i-folding facts in 5.2 were checked by running Python and Node locally, not against a published source.
12. Licenses of `aiowebostv` and `RapidFuzz` (PyPI metadata fields were empty).
13. The starting synonym list for mis-heard "beIN" forms and the default quality order are my own starting points, not sourced, and the RAW / UHD / HEVC variants have not been probed.
14. Samsung Tizen, Android TV and Apple TV control paths were not researched in this report.

---

## Verification

Adversarial pass, 2026-12-23. Method: registry JSON (`registry.npmjs.org`, `pypi.org/pypi/<pkg>/json`), the published `lgtv2-2.1.1.tgz` tarball, and raw source files were read directly and grepped; documentation pages were re-opened. No provider, stream or playlist was contacted. "OSE" below means the open-source webOS OSE web app manager (`webosose/wam`), which is the nearest readable code to the closed TV runtime and is evidence by analogy only.

### Verdicts

| # | Claim (short) | Verdict | What I checked, and corrections |
|---|---|---|---|
| 1 | webOS apps are foreground or suspended, can be killed in background; commands must be stored server-side and fetched on cold start, `webOSRelaunch`, `visibilitychange` | **confirmed** | LG lifecycle guide and forum thread 3958 (2023-09-20) say what is quoted. The replying account (`narae0.kim`) carries no staff label on the page; it is the account that answers for LG across the forum. Supporting evidence by analogy: OSE `web_page_blink.cc` `SuspendWebPageAll()` suspends media and painting at once and, when `ShouldStopJSOnSuspend()` is true and background running is not enabled for the app, starts a timer that suspends DOM and JS execution. I did not read the condition's definition and this is OSE, not the TV, so whether a hidden app on the TV keeps running JS is untested. The safe rule either way: time out the TV socket on missed pings and do not treat an open TCP connection as "app reachable". |
| 2 | SSAP launch with `{id, params}`; params arrive in `webOSLaunch`/`webOSRelaunch` `event.detail`; foreground app and launch points via SSAP | **partly** | Endpoint strings confirmed in aiowebostv `endpoints.py` (`LAUNCH = "system.launcher/launch"`, `LAUNCH_APP = "com.webos.applicationManager/launch"`, `GET_CURRENT_APP_INFO`, `GET_APPS = ".../listLaunchPoints"`) and `launch_app_with_params` sends `{"id", "params"}`. Two corrections: (a) the lgtv2 README shows the `params` example under `ssap://com.webos.applicationManager/launch` and `contentId` under `ssap://system.launcher/launch`; aiowebostv sends params to `system.launcher/launch`. Try both on the TV. (b) LG's Application Manager reference documents only `launch` and `getAppLoadStatus`; `getForegroundAppInfo` and `listLaunchPoints` come from the libraries, not from LG documentation. New from OSE `web_page_base.cc`: `webOSLaunch` is delivered by a user script added at load (`SetupLaunchEvent` then `AddUserScript`), and a hosted app has a special relaunch path, `DoHostedWebAppRelaunch`: when the stub is `file:` and the current page is remote, launch params containing `contentTarget` make the platform reload the default URL (or load `contentTarget` directly when `handledBy` is `"platform"`) instead of firing `webOSRelaunch`. So never use the key `contentTarget` by accident; `{cmd: ...}` as proposed is safe. Delivery of params to a developer-mode sideloaded app, and to the redirected remote page, remains untested. |
| 3 | lgtv2 2.1.1 for Node 24; wss:3001 then ws:3000; key per host; aiowebostv 2.0.3 as reference; PyWebOSTV stale | **confirmed** | npm: `lgtv2` latest 2.1.1, published 2026-11-25, MIT, `engines.node` `^20.19.0 \|\| ^22.12.0 \|\| >=24`, one dependency `ws ^8.21.0`, ESM. Tarball `index.js`: `PORT_SECURE = 3001`, `PORT_INSECURE = 3000`, wss first with fallback, `rejectUnauthorized` default false, `keyfile-<host>`, `LGTV2_KEY_DIR`. PyPI: aiowebostv 2.0.3 uploaded 2026-12-12, `license_expression` Apache-2.0 (so the report's "UNCONFIRMED" on that licence is resolved), Python >= 3.12; PyWebOSTV 0.8.9 uploaded 2023-02-21. Repos not archived. Cautions: the year cut-offs ("2023 on" wss only, "before 2018" ws only) are single-sourced to the lgtv2 README, which the report itself cited; the other sources give no years (aiowebostv: "Newer firmware may reject ws://... while older webOS versions only support ws://"; openHAB: "required by latest firmware versions"). The direction is corroborated, the years are not. Rely on the automatic fallback, not on the years. lgtv2 went from 1.9.0 to 2.1.1 between 2026-08-21 and 2026-11-25 (a rewrite to ESM and `ws`), so pin the exact version. The report missed that lgtv2 already ships `wake()`, learns the TV's wired and Wi-Fi MACs after pairing, and exposes power state; no separate Wake-on-LAN package is needed. |
| 4 | One-time pairing prompt and client key; "LG Connect Apps"; Wake-on-LAN with model-specific setting; same network; Docker host networking | **confirmed** | Home Assistant docs give exactly the two menu paths (2017+ and 2025+), "The exact setting name can vary by model and webOS version", and "This usually only works if the TV is connected to the same network". The lgtv2 README repeats the 2025+ path. openHAB: host or macvlan networking in Docker, "LG CONNECT APPS" under network settings. aiowebostv: `PAIRING_TIMEOUT = 130`, `pairingType == "PROMPT"`, `client-key`. Useful measured figure from the lgtv2 README (one webOS 6.0 OLED): socket closes about 4 s after `turnOff`, port 3001 about 10 s later, TV reachable about 2 s after `wake()`. Whether the TV accepts our client next to the assistant's is still unconfirmed; I found no source either way. |
| 5 | Hosted stub redirecting to `http://<pi>` is documented, gives an http origin, removes CORS and mixed content, updates without reinstall | **partly** | Documented parts confirmed: the web-app-types page uses `http://www.example.com/index.html` in both redirect examples; forum thread 28241 (2026-06-18 and 2026-06-19) says packaged apps "do not have a CORS origin" and "To execute HTTP requests, please use a hosted web app"; the engine table lists webOS 4.x Chromium 53 through webOS 26 Chromium 132 as stated. I found no report that names plain HTTP as the cause of a hosted-app failure, and no LG statement per version, so the central inference is still untested. I did find two unresolved LG forum reports of hosted apps that show a black screen on a real TV while working in the simulator or in the TV's own browser (thread 5053, 2024-01-11, webOS 6.0 or lower; thread 8571, 2024-07-23, version not given); neither states a cause. That is enough to keep a packaged-app variant ready as plan B: the same client bundled in the IPK, talking to the Pi with `Access-Control-Allow-Origin: *`, at the cost of a reinstall per UI change. Two things the claim leaves out change how it should be used: the developer-mode expiry below, and the engine level (Chromium 53 on webOS 4.x has no async/await, no ES modules, no optional chaining), which the "one web client codebase" must be transpiled for if webOS 4.x or 5.x is the TV. |
| 6 | HTTPS page cannot load plain-HTTP streams; serve UI over HTTP, or HTTPS with same-origin proxied streams | **confirmed** | MDN (last modified 2026-08-15): `fetch`/XHR blockable, `<video src>` upgradable, "blocked if the URL's host is an IP address". Chrome guide confirms the `ws://` exemption for IP literals, `localhost` and `.local` and tells other hostnames to use `wss://`. Tailscale Serve page (last validated 2026-01-20) confirms the HTTPS-certificate requirement and `https://<device>.<tailnet>.ts.net`. Corrections: MDN's Safari statement is one passing sentence, not a specification. On Tailscale addresses the sources differ: the WICG draft's table marks `100.64.0.0/10` (Carrier-Grade NAT) as address space "local", as the report says, while the Chrome guide's own list of local ranges, as I read it, names RFC 1918, link-local, unique-local IPv6 and `.local` only. I trust the draft for the address-space definition, but whether Chrome applies the `ws://` mixed-content exemption to a `100.x` literal is untested, so use `wss://` on the HTTPS origin. New in 2026 and not in the report: Google announced that Chrome 154 (October 2026) turns on "Always Use Secure Connections" for public sites by default, with private sites ("local IP addresses like 192.168.0.1", "single-label hostnames") exempt. Chromium's adoption guide says the same: "Non-unique hostnames, local IP addresses, and single-label hostnames will also not show warnings", and a server "using a public hostname" without HTTPS "may see the Ask-before-HTTP warning". Applied here (my inference from those rules): `http://<pi-lan-ip>:<port>` and `http://<short-magicdns-name>:<port>` load silently, while `http://<pi>.<tailnet>.ts.net:<port>` is a public hostname and can show a click-through warning in Chrome on the Mac. I confirmed the announcement and the guide, not that the rollout happened on schedule, and not how Chrome classifies a `100.x` literal. |
| 7 | iOS: Safari and WKWebView exempt from Local Network permission; native sockets are not; VPN interfaces are not "local"; ATS and IP addresses since iOS 17 | **confirmed** | TN3179 JSON: "Traffic originating from WKWebView, SFSafariViewController, and Safari doesn't require local network access"; "Such interfaces include Wi-Fi and Ethernet, but not cellular (WWAN) or VPN"; "All Bonjour operations require local network access". `NSAllowsLocalNetworking` page: "In iOS 17, iPadOS 17, and macOS 14, ATS no longer allows connections to IP addresses by default." The same page also says ATS "doesn't block local loads by default in newer versions" and recommends setting the key "as a declaration of intent"; the two sentences pull in different directions, so set `NSAllowsLocalNetworking` regardless. Missed: TN3179's platform table lists macOS as supported from macOS 15. On the Mac, Safari is exempt but Chrome and other browsers need the Local Network permission (Mozilla bug 1919889: "Chrome and -ium browsers will ask for this permission on first launch"), and TN3179 warns that unsigned or ad hoc signed Mac programs are tracked unreliably, which matters for any locally built Mac app. |
| 8 | mDNS does not cross Tailscale; webOS web app cannot do SSDP/mDNS; DIAL not usable; skip client discovery | **partly** | tailscale/tailscale #1013 is still open (created 2020-12-13). The Connect SDK page only shows that DIAL uses registry names; it does not say an unregistered app cannot be launched (the report already marks this). "A webOS app cannot do SSDP" is true of the web page only; a packaged app with a JS service could, but a hosted stub has no reason to. The conclusion (no client discovery, QR plus baked-in address) holds. Consequence not stated in the report: the stub hard-codes the Pi's LAN IP, so a DHCP reservation for the Pi is a prerequisite, on a par with the one for the TV. |
| 9 | XC_VM URL shapes, 302 to `/auth/<token>` with about 5 s lifetime, `player_api.php` actions | **partly** | Everything attributed to XC_VM is in the source at commit `62d8197` (2026-12-21): nginx rewrites for `/live`, `/movie`, `/series`, `/timeshift`, `/play`, `/epg`, `/player_api`; `live.php:45` `$rCreateExpiration = ($rSettings["create_expiration"] ?: 5)`; `auth.php` `header('Location: ' . $rURL . '/auth/' . $rToken)`; the eleven valid actions; `get_short_epg` default limit 4; base64 titles. What does not hold is the degree of kinship: the README states "All backend systems, core logic, and infrastructure of XC_VM have been independently developed without using source code from XUI.one". So this is a compatible reimplementation, not XUI.one's code, and nothing here is evidence about XUI.one 1.5.13 beyond API compatibility. I found no public source that documents XUI.one's own redirect or token behaviour. Treat the URL shapes as reliable (they are the de facto Xtream contract) and the timings as unknown. |
| 10 | Connection counting and release; oldest connection closed; second-IP refusal; single lease and proxy | **partly** | Confirmed in XC_VM: `ConnectionLimiter::closeConnections` sorts oldest first and kills in the order same IP + user agent, same IP, any; `live.php:301` `disallow_2nd_ip_con` logs `USER_ALREADY_CONNECTED` and shows the connected video; shutdown handler sets `hls_end = 1`; `monitor_connection_status` check every 5 s; comment that the HLS reaper "clears only slowly". None of it is verifiable for XUI.one 1.5.13. One correction in the report's favour: in XC_VM `RESTREAM_DETECT` fires only when the request carries an `X-XC_VM-DETECT` header (panel-to-panel), so a home proxy is not caught by that path there. The design conclusion (one lease, release before acquire, never probe while playing, proxy through the Pi) is the conservative choice under either behaviour and stands. |
| 11 | Home Assistant and Kodi matching are weak; proposed Turkish resolver | **partly** | The survey is accurate: HA `media_player.py` lines 353 to 384 (exact name, else number, else last substring); `kodi.py` `matchHeard` (exact, ASCII-sanitised exact, then `process.extractBests(... scorer=fuzz.UQRatio, score_cutoff=75)` over five digit/word/roman variants). kodi-voice's last commit is 2020-01-15, so it is history, not current practice. The proposed resolver has defects as written. I implemented Section 5.2 literally in Node and ran it on typical names (my own test, not a published source): see below. |

### Defects found in the proposed resolver (local test of Section 5.2 as written)

1. Stripping the country prefix merges different channels into one group: `DE: EUROSPORT 1 HD`, `TR: EUROSPORT 1 HD` and `UK: EUROSPORT 1` all become base `eurosport 1`. With 2,382 live channels this will be common. Keep the prefix or category as a field of the group key and use it for ranking (prefer the household's country), not as decoration to delete.
2. Dropping `tv` and `kanal` at index time merges `TV4` with `Kanal 4`, `Kanal 7` with `TV 7`, and reduces `Kanal D` to `d`, `Show TV` to `show`. Drop these words only on the query side as a second attempt, never in the stored identity.
3. Number words stop at ten while numbers are hard constraints, so compound numbers fail outright: "yirmi dört" gives numbers `[4]` (cannot match `24`), "on dört" gives `[10, 4]`, "tv yüz" gives none, "tv sekiz buçuk" gives `[8]` against `TV 8,5`'s `[8, 5]`. A full Turkish cardinal parser (onlar, yüz, buçuk) is required, or numbers must be compared after both sides are rendered to digits by the same parser.
4. `4K` handling: "bein sports dört k" becomes base `bein spor 4 k`, numbers `[4]`, no tag, which points at beIN Sports 4 rather than the 4K channel. Conversely `TRT 4K` loses its identity (base `trt`, tag `uhd`). A digit followed by `k` must be joined before number extraction, and channels whose name is the quality label need an explicit exception list.
5. Tag words are matched exactly, but the tag in the owner's own test phrase is the most likely word to be mis-heard by Turkish speech recognition: "rov" stays in the base (`bein spor 1 rov`) and Tier A fails. Tags need the same synonym treatment as base tokens (`raw`: rov, rav, row, ro).
6. `A2` is protected at index time but "a iki" normalises to `a 2`. Protected alphanumeric names need a spoken form in the synonym file.
7. `on` is mapped to 10 on both sides, which is harmless for symmetry but turns the name `ON 4` into `10 4`.

None of this changes the architecture (normalise, group, hard number rule, tag-selected variant, MiniSearch for recall). It changes the data model of a group (country or category is part of identity) and makes a spoken-variant test file a build-step-1 deliverable, as the report already proposes.

### Does the recommendation hold?

Yes, with the changes below. No verified fact contradicts the shape (one Node server, persisted command queue, WebSocket plus `/session` pickup, lgtv2, hosted stub, provider lease).

1. **Developer Mode expiry is not addressed and it undermines "launch by name".** LG's Developer Mode page: when the session ends "the installed apps that you were using on Developer Mode are uninstalled", extension is a manual EXTEND button, and an expired session cannot be extended. webosbrew: "Developer Mode has a time limit of 1000 hours", and one developer account can be logged in on one TV at a time. Community renewal scripts exist (a request carrying the TV's session token). Their reliability is disputed: a 2022 write-up, from the time the limit was 50 hours, reports that "the session never extended from this method" and falls back to simulating remote-control presses; more recent failure reports appeared in search results that I did not open. The control plane needs: a scheduled renewal job on the Pi, a daily check that our app id is still in `listLaunchPoints`, an `app_missing` device state so the API never returns `next_action: launch_app` for an app that is gone, and a one-command reinstall. Rooting (Homebrew Channel) removes the limit only on firmware that can be rooted; that depends on the still-unknown model.
2. **Add a no-install fallback.** SSAP `system.launcher/open {target}` opens the TV's browser at a URL (listed in the lgtv2 README). When the app is missing, the server can open `http://<pi>/tv` there. Playback quality in the TV browser is untested, so this is a fallback, not the plan.
3. **Fix the resolver** as listed above before it is trusted with voice input.
4. **Decide the addresses once.** TV: `http://<pi-lan-ip>:<port>` (the TV is not on the tailnet). Phone and Mac: with plain HTTP use the LAN IP or the short MagicDNS name, not `http://<pi>.<tailnet>.ts.net`, because of the Chrome 154 warning; or use HTTPS through `tailscale serve` with same-origin proxied streams. Each origin has its own `localStorage`, so a phone that uses the LAN IP at home and the tailnet name away registers twice under the report's "self-register on open" rule. Either give phone and Mac one canonical origin or keep device identity server-side and let a device claim an existing record.
5. **Plain HTTP means no secure context.** MDN lists Service Workers, Web Crypto, Screen Wake Lock, the async Clipboard API and `getUserMedia` as secure-context only. On the HTTP origin the client cannot keep the phone screen awake through the Wake Lock API, read the clipboard to paste the playlist link automatically, or scan a QR code in-page; generate ids on the server.
6. **Protect the unauthenticated setup endpoints.** `pair/claim`, `source` and self-registration trust "being on the LAN". Any web page open in a browser on that LAN can send requests to a LAN address, and DNS rebinding lets it read the answers. Check the `Host` header against the known names (LAN IP, MagicDNS names), require `Content-Type: application/json`, and reject foreign `Origin` values. This is my own analysis, not from a source; Chrome's Local Network Access prompt (Chrome 142 onward) reduces the exposure in Chrome only.
7. **Use what lgtv2 already has**: `wake()`, learned MACs, `getPowerState`/`subscribePowerState`, and a subscription to `getForegroundAppInfo`. Deriving `conn_state` from the SSAP foreground app does not depend on what a hidden app's JavaScript does, which is undocumented for the TV.
8. **Version pins**: MiniSearch 7.3.0 was published on 2026-12-22, one day before this review, after fifteen months at 7.2.0; `ws` 8.23.4 on 2026-12-18 together with same-day patch releases on the 5.x, 6.x and 7.x lines, which usually indicates a security fix, so do not go below it. Fuse.js 7.5.0, fuzzysort 4.1.0, fuzzball 2.2.6, RapidFuzz 4.0.1 (MIT per `license_expression`) and bscpylgtv 0.5.5 are as stated.

Additions to "first tests on real hardware": whether `webOSLaunch` with params fires on the redirected remote page (not only on the stub); whether the socket and timers survive 30 s in the background; whether `system.launcher/launch` or `com.webos.applicationManager/launch` is the one that carries `params` on this firmware; whether Developer Mode renewal can be automated on this model.

### Sources opened for this verification (beyond the report's own)

- https://registry.npmjs.org/lgtv2 , https://registry.npmjs.org/lgtv2/-/lgtv2-2.1.1.tgz , https://registry.npmjs.org/ws , https://registry.npmjs.org/minisearch , https://registry.npmjs.org/fuse.js , https://registry.npmjs.org/fuzzysort , https://registry.npmjs.org/fuzzball
- https://pypi.org/pypi/aiowebostv/json , https://pypi.org/pypi/bscpylgtv/json , https://pypi.org/pypi/PyWebOSTV/json , https://pypi.org/pypi/rapidfuzz/json
- https://raw.githubusercontent.com/webosose/wam/master/src/core/web_page_base.cc , https://raw.githubusercontent.com/webosose/wam/master/src/platform/webengine/web_page_blink.cc
- https://webostv.developer.lge.com/develop/getting-started/developer-mode-app , https://www.webosbrew.org/devmode/ , https://elis.nu/blog/2022/07/keeping-webos-developer-mode-alive-with-home-assistant/
- https://forum.webostv.developer.lge.com/t/hosted-webapp-render-issue/5053 , https://forum.webostv.developer.lge.com/t/how-to-install-hosted-web-app-to-home-tv/8571
- https://blog.google/security/https-by-defau/?hl=en , https://chromium.googlesource.com/chromium/src/+/main/docs/security/ask-before-http/ask-before-http-adoption-guide.md , https://wicg.github.io/local-network-access/
- https://bugzilla.mozilla.org/show_bug.cgi?id=1919889
- https://developer.mozilla.org/en-US/docs/Web/Security/Defenses/Secure_Contexts/features_restricted_to_secure_contexts
- https://github.com/Vateron-Media/XC_VM/commits/main/ and the raw files named in Section 6 (`nginx.conf`, `auth.php`, `live.php`, `ConnectionLimiter.php`, `ShutdownHandler.php`, `PlaylistGenerator.php`, `PlayerApiController.php`, `README.md`)
- https://github.com/m0ngr31/kodi-voice/commits/master/ , https://github.com/gnacho/butaca/issues/71 (native app, webOS 5.5: relaunch payload dropped until the app handled the relaunch event; fixed 2026-10-18)
- https://datatracker.ietf.org/doc/draft-ietf-httpapi-idempotency-key-header/ (draft 09, 2026-11-21, active: as stated)

Searched without result: a public description of XUI.one 1.5.x connection-limit or redirect-token behaviour; a statement on concurrent SSAP clients; a report of SSAP launch params reaching (or not reaching) a developer-mode app; a report of plain-HTTP hosted apps being blocked on webOS 22 to 25.
