# Synthesis: self-hosted IPTV player (LG webOS TV, iPhone, Mac, Pi 5 server)

Date: 2026-12-23. Inputs: the eight dimension reports with their Verification sections (`webos-playback`, `webos-install-launch`, `pi-relay`, `control-pairing`, `apple-engine`, `epg-metadata`, `oss-clients`, `tv-ui-tech`) and five gap reports (`gap-shell-luna-after-redirect`, `gap-ssap-second-client`, `gap-webos26-native-hls`, `gap-relay-reconnect-splice`, `gap-vod-single-connection`), all in this folder and all read in full.

How to read this file:

- I opened no URL myself. Every URL below is carried from a report, where a researcher or verifier opened it on 2026-12-23. The report that carries the evidence is named in brackets.
- Precedence used: gap report over Verification section over report body, unless the body's source is stronger. Each decision says who won.
- Nothing was tested on a TV, a phone or the provider by anyone. "Needs test" says where the test runs: TV, Pi, provider or iPhone.
- Provider credentials and the playlist link appear nowhere in this file. They belong only in the Pi's secret store.
- Labels: **[design]** is my own reasoning where no report has evidence. **UNCONFIRMED** is carried from the reports.

---

## 1. Verdict in one page

Build one Node 24 server on the Pi and one web client. The server owns the provider credentials, the catalogue, the single provider connection (as a relay), the command queue and an optional LG SSAP client. The web client has two entry points, a TV layout and a touch layout. The TV runs it inside a thin Developer Mode shell app that redirects to the Pi. The iPhone and the Mac open it in the browser. There is no native Apple app in version 1.

Why this shape wins:

| Fact | Consequence |
|---|---|
| `max_connections = 1` on the account plus four competing clients (TV, phone, Mac, voice) | Something must own the slot. A relay on the Pi is the only owner that can enforce it [pi-relay, webos-playback]. |
| webOS 26 opens extra requests to a raw TS URL and kills one-connection accounts [webos-playback, gap-webos26] | A relay that answers the probes from held bytes is one of the two known fixes. |
| The assistant can only launch the app by name, with no params | The server must hold a pending command that the TV app pulls on start [control-pairing, webos-install-launch]. |
| A small project, kept by people who are not full-time developers | One language (TypeScript), one repo, no database server, no second native codebase. |
| The TV model is unknown | Build to a Chromium 53 floor until the user agent is read, then relax. |

The three largest unknowns are all cheap to settle on day one: the TV's Chromium major version, how the provider behaves at the connection limit, and whether native TS through the relay is stable for hours on this TV.

---

## 2. Decisions by topic

Confidence: high = several independent sources or a measured fact. Medium = one good source, or source reading without a device test. Low = judgement with no evidence.

### 2.1 TV playback path

| Item | Decision | Why, and who won | Confidence | Test |
|---|---|---|---|---|
| Engine for live TS | Native `<video>` with `<source src="/live/<id>.ts" type="video/mp2t">` is the initial default. mpegts.js 1.8.2 over MSE is built from day one behind a server-side, per-channel switch. | Native raw TS is proven: lennylxx plays it on webOS 4.0+ and cleanyourtv #109 shows H.264 1080p50 `video/mp2t` on a webOS 25 G4 [webos-playback verification]. This overrides the pi-relay verification's "largest open risk", which was written without that evidence. jellyfin-web enabled hls.js on webOS in 10.11 and reverted it (PR 7296) after it broke playback. The oss-clients verifier is right that nobody measured 1080p50 TS native against mpegts.js, so the default is a hypothesis to confirm. | Medium | TV: 10 min per engine, then a 3 h soak |
| MSE gates | No MSE on Chromium 53 by default. Chromium 68: measure before enabling. | GC stall reports on webOS 4 and on one 2020 model [webos-playback verification]. TiviBro runs MSE on webOS 4, so "unusable" was too strong; the gate is a default, not a ban. | Medium | TV, only if the set is 4.x or 5.x |
| Supervision | `currentTime` poll every 2 s. Reload after 10 s frozen when `readyState < 3`, 20 s otherwise. Treat `ended`, `error` and a pause the user did not ask for as a stall. Ignore `stalled` and `waiting`. Unlimited reconnects, backoff 2 s to 15 s. | lennylxx `stall-watchdog.ts` values plus cleanyourtv #109 and #224 [webos-playback verification]. | Medium | TV soak |
| Buffer control | The relay starts each reader a few seconds behind live from its ring. `bufferControl` only for native HLS on Chromium 87 and lower. | No working native buffer knob exists on webOS 23+ (single source, lennylxx issue 96). | Medium | TV |
| Capability table | Key engine behaviour on the Chromium major from the user agent. Key hardware (DTS, UHD, RAM) on the model year from `modelName`. Never trust `canPlayType`. | TiviBro `caps.js` over jellyfin's version-only rule [webos-playback verification]. | Medium | TV |
| 4K | Prefer the HEVC variant of UHD channels. H.264 2160p50 is model dependent. The app surface is 1920x1080; video plays on its own 2160p plane. | LG AV format pages for 4.0 to 26, read from raw HTML; LG app-resolution page [webos-playback, tv-ui-tech]. | High for the limits | TV: one UHD channel |
| Transcoding | Never re-encode 1080p50 or 4K on the Pi. Audio-only transcode is fine. One 720p transcode is a last resort only. | Pi 5 has software encoders only (Raspberry Pi docs and white paper) [pi-relay verification, apple-engine]. | High | none |

### 2.2 webOS 26 (Chromium 132) ladder

Decision, in order: (1) relay TS plus `mediaTransportType: "PLEX"`, both together; (2) mpegts.js from the same relay URL; (3) Pi copy-HLS with TS segments on the native player. No re-encode.

- Who won: gap-webos26 settles the conflict. Its analysis of TiviBro field logs (about 20 webOS 26 TVs in all) shows the TV's own player on `.ts` URLs disrupted within 60 s in 70 of the 90 starts that reached a first frame (122 starts, 4 TVs, 83 of the 90 from one set; the logs do not record the accounts' connection limits). Native HLS, mpegts.js and hls.js all play in the same logs. The forum posts that say "HLS fails too" do not isolate HLS.
- mpegts.js limits that decide which channels fall through to rung 3: stock 1.8.2 plays DVB-signalled AC-3 and E-AC-3 silent, takes the first audio PID only, and needs TiviBro's keyframe-aware patch if a short (20 s / 10 s) cleanup window is used [webos-playback verification].
- hls.js on the TV: the version seen working on webOS 26 is 1.5.20 (TiviBro), and hls.js issue 8014 reports a webOS regression after 1.6.15. Choose the TV version by test; 1.7.5 is for desktop browsers. The iptv-remux "only a re-encode was stable" result was confounded by an upstream that dropped every 30 to 90 s and by interlaced input, so it does not overrule the "no re-encode on the Pi" rule.
- The order of rungs 2 and 3 is the gap author's judgement. Putting copy-HLS second is also defensible.
- `PLEX` is undocumented by LG and single-sourced (lennylxx v1.20.0, 2026-12-12). Keep it switchable from the server. Map any Chromium major above 132 to "26 or later".
- Sources: https://github.com/lennylxx/webos-iptv-player/blob/main/docs/mpeg-ts.md , https://github.com/lennylxx/webos-iptv-player/pull/124 , https://github.com/ohmybahgosh/TiviBro/issues/405 [gap-webos26].
- Confidence: medium. Test on TV only if the user agent says Chromium 132.

### 2.3 Relay or direct

Decision: every stream goes through a relay inside our own server process. No direct-to-provider path in version 1. Do not adopt Dispatcharr, tuliprox, iptv-proxy or m3u-proxy.

| Rule for live responses | Source |
|---|---|
| URL ends in `.ts`, `Content-Type: video/mp2t`, chunked, no `Content-Length`, a Range request gets 200 and never 206 | lennylxx finite-TS table [webos-playback verification] |
| Any second GET for a channel, including the UA-less webOS 26 probes, is served from the ring, never by a second upstream | PR 124 [webos-playback, oss-clients verification] |
| Readers start at PAT, PMT and a keyframe, 188-byte aligned, a few seconds behind live | tuliprox, Dispatcharr [pi-relay] |
| One upstream socket at most. To switch: destroy, wait for `close`, open. Upstream is `output=ts`, one fixed ordinary User-Agent | [pi-relay, control-pairing] |
| Detect three outcomes at the limit: an error status, an evicted older stream, or a placeholder clip with HTTP 200 | XC_VM source [pi-relay verification] |
| Debounce channel changes by 300 to 500 ms and cap every retry ladder | Panel flood limits exist in XC_VM; unknown for this provider [pi-relay verification] |

- Why not adopt: none of the existing relays can queue a command for a closed TV app or move the slot on our terms. tuliprox and iptv-proxy are weeks-old code (tuliprox v3.4.14 was cut the day of the research). Dispatcharr is six services and AGPL [pi-relay verification].
- A relay cannot fix an overloaded provider. The first Pi measurement tells which problem exists (section 6, step P2).
- Confidence: high for "relay", medium for the exact rules. Tests: Pi and provider.

### 2.4 Upstream reconnect and splice

Decision: add a small MPEG-TS packet layer to the relay with a per-channel switch `splice = inband | close`. Ship `close` as the starting value and promote `inband` only after the fixture test passes on the TV. **[design]** for the starting value.

- Who won: gap-relay-splice. It replaces both pi-relay's "reconnect and clients stay connected" and the withdrawn `ffmpeg -c copy +genpts` repair. No shipping relay rewrites timestamps in passthrough, and Dispatcharr has the same-URL reconnect as an open bug (issue 2057).
- Contents of the layer: write whole 188-byte packets only; on a same-URL reconnect, trim the replayed backlog by byte match (the m3u-proxy idea, reimplemented, since that file is CC BY-NC-SA); otherwise resync at PAT, PMT and a random-access point and set `discontinuity_indicator`; send null packets every 500 ms while reopening.
- `close` ends the response at the boundary and the app reloads the same relay URL. That is a LAN round trip and cannot hit the provider limit. The server can also announce the splice over the WebSocket so the app reloads at once.
- Honest size: the gap report estimates 500 to 800 lines of TypeScript plus fixtures. This is what makes the "small relay" less small.
- Contingencies if both modes fail on the TV: one long-lived `ffmpeg -c copy` pipe that rebases timestamps (source reading of ffmpeg 5.1 only), or a constant-offset rewriter in Node (no field evidence).
- Confidence: medium for the design, low for how the TV reacts (no public evidence for any LG player). Tests: TV with fixtures A to F; provider for the replay behaviour.

### 2.5 Slot lifecycle **[design]**

No report measured this, and three reports gave three rules. One rule for the build:

1. `POST /api/v1/play` that resolves to one item creates a command with a 120 s expiry and supersedes older pending ones for that device. An ambiguous or not-found result queues nothing and opens nothing.
2. The server revokes any other device's lease, waits for its socket to close, then opens the upstream for the new item.
3. The upstream is held while a reader is attached or while that pending command is unexpired. The 5 s idle close applies only after a reader has been attached and left.
4. The TV app closes its stream on `visibilitychange` hidden.

If the provider turns out to enforce flood limits, fall back to opening the upstream when the TV app picks up the command, not when the command is created.

Confidence: low. Test: Pi and TV, timing the cold start.

### 2.6 VOD delivery

Decision: a per-title block cache with a single upstream reader in the Pi server. Not plain range pass-through.

- Who won: gap-vod replaces the pass-through in pi-relay and webos-playback. ffmpeg 5.1 opens the new connection before closing the old one at every seek and goes back to the entry URL. Safari probes with `bytes=0-1` and may use a second connection. Dispatcharr shipped three fixes in 2026 for exactly this.
- Range semantics are the opposite of live: VOD answers `HEAD` and ranges with a correct 206 and `Content-Range`, never 200.
- Rules: follow the provider redirect once per title and keep the final URL; one request in flight; sparse file plus block bitmap; keep head and tail blocks; bounded read-ahead (16 MB) so the panel is never asked for a line-speed download; ffmpeg and ffprobe read only `http://127.0.0.1/...`.
- TV: native progressive `<video>` from the cache with an explicit MIME type. DTS and TrueHD on 2020 to 2022 models need an audio-only transcode. Subtitles: extract text subtitles to WebVTT on the Pi and add them with `addTextTrack()`. Bitmap subtitles are not deliverable without video transcoding.
- iPhone and Mac: `.mp4` direct from the cache; `.mkv` and `.avi` as an HLS copy-remux with a playlist built from the Matroska Cues. That remux-seek plan is a proposal nobody has run.
- VOD is P1, not P0, because of that unproven part.
- Confidence: medium for the cache, low for the HLS seek plan. Tests: Pi loopback recipe (gap-vod section 7), then provider, then iPhone.

### 2.7 HLS variants, if HLS is sent at all

Two variants keyed by client, not by codec. pi-relay's single ffmpeg command fits neither.

| | TV variant (fallback rung only) | Apple and browser variant |
|---|---|---|
| Segments | MPEG-TS only. Do not build on fMP4: live fMP4 on webOS 26 is untested by anyone [gap-webos26] | H.264 in TS or fMP4. HEVC must be fMP4 tagged `hvc1` (Apple authoring spec rules 1.5 and 1.10) |
| Tags | No `EXT-X-INDEPENDENT-SEGMENTS`, no `EXT-X-PROGRAM-DATE-TIME` (LG lists both as unsupported on every version) | `independent_segments` is fine |
| Segment length | Measure the GOP first. `hls_time` at least the GOP, even lengths, feed at 1x, never renumber | Same measurement; 2 s target if the GOP allows |
| Reconnect and failover | `EXT-X-DISCONTINUITY` for a PTS jump only. A failover to another variant means a new playlist and a player reload | New playlist directory on a codec change (ffmpeg 5.1 writes the fMP4 init entry once) |
| Audio | Pass through (MP2, AC-3, E-AC-3 are native on the TV) | AAC-LC. Transcode MP2 and DTS; decide per channel from a probe |
| MIME type | Unresolved: miguelglopes reports `application/x-mpegURL` works and `application/vnd.apple.mpegurl` fails; webos-playback used the latter. Try `x-mpegURL` first | n/a |

Confidence: medium. Tests: TV (one-line MIME test), iPhone.

### 2.8 Apple client technology and engine

Decision: version 1 is the web client in Safari, served by the Pi. Native HLS from the Pi is the default playback path. mpegts.js over Managed Media Source is an option to prove, not the base. A native app is deferred.

- Who won: apple-engine and its verification over pi-relay's "`.ts` for the TV and the Mac". Safari and AVPlayer do not take raw TS (indirect evidence, a device test is still listed) and do not play MKV (measured on macOS 27 by AetherEngine's benchmark).
- Mac Chrome and Firefox: no report covers this. **[design]** Use hls.js 1.7.5 on the same Apple HLS variant, with mpegts.js 1.8.2 on `/live/<id>.ts` as the alternative. VLC or IINA pointed at a Pi URL is a zero-work stopgap on the Mac.
- Known limits of the web route: PiP is broken in Home Screen web apps (WebKit bug 303885, still open); a plain-HTTP origin is not a secure context, so no Wake Lock and no service worker; away from home the stream is capped by the home uplink.
- Addressing: plain HTTP on the LAN IP at home. Away, use the short MagicDNS name over HTTP, or `tailscale serve` HTTPS with every stream same-origin through the Pi. Do not use `http://<pi>.<tailnet>.ts.net` in Chrome (Chrome 154 warning) [control-pairing verification]. Keep device identity on the server so two origins do not create two devices.
- If a native app is ever needed (PiP, DTS, PGS subtitles, battery): one SwiftUI target, engine chosen by a two-engine spike of AetherEngine against libmpv (MPVUI first, MPVKit second). Do not fix MPVKit in advance: its own README sends production users elsewhere [apple-engine verification]. It needs the paid Apple Developer Program (99 USD a year) to avoid weekly reinstalls. It must still read from the Pi.
- Confidence: medium for the web route, low for mpegts.js on iPhone. Tests: iPhone and Mac.

### 2.9 UI stack and build toolchain

| Item | Decision | Why, and who won | Confidence |
|---|---|---|---|
| Rendering | DOM. No canvas or WebGL framework | The only DOM-versus-WebGL numbers on a Chromium 108 device were taken at four times the pixel count a TV app renders [tv-ui-tech verification]. A canvas UI would force a second UI for phone and Mac. | Medium |
| Framework | React 19.3.1 with TypeScript; pin 18.3.1 as the fallback | jellyfin-web proves React 18 on Chromium 53-class engines. React 19 on Chromium 53 is unproven on a device; the react-dom client bundle has no syntax above the floor (the `react` and `scheduler` packages were not inspected). | Medium |
| Focus | Norigin Spatial Navigation (core 4.2.1, React bindings 3.3.0, MIT). List focus is an index, with `nextFocusResolver` and `measureChildrenLayout: false` | Actively released, framework-agnostic core [tv-ui-tech]. | Medium |
| Lists | Own index-driven transform windowing on the TV; `@tanstack/react-virtual` 3.15.4 on touch and desktop | [tv-ui-tech]. | Medium |
| Styling | Plain CSS, CSS Modules, custom properties. No Tailwind v4 in the TV entry (needs Chrome 111) | [tv-ui-tech]. | High |
| Bundler | Vite 8 with two entries, `tv.html` and `index.html`. One pipeline | tv-ui-tech's ladder was verified against the package source. lennylxx's gates (browserslist `chrome 53`, `eslint-plugin-compat`, `stylelint-no-unsupported-browser-features`, `es-check`) are lint steps added to it, not a rival bundler. | Medium |
| TV build until the engine is known | `@vitejs/plugin-legacy` 8.2.7 with `targets: ['chrome >= 53']` and `renderModernChunks: false`. Do not set `build.target` or `build.cssTarget`. `es-check es2016` on the output | The plugin overrides both settings and its modern bundle needs Chrome 105 [tv-ui-tech verification, which corrected the report]. | Medium |
| After the engine is known | Chromium 68 to 94: no plugin, `build.target` the real engine. 108: `chrome108`. 120+: Vite defaults | Same source. Untested ladder. | Medium |
| Testing on the TV | `vite build --watch` output from a static server. Never the dev server | Vite's dev runtime needs a 2026-baseline browser. | High |
| Design | 1920x1080 canvas in `rem`, near-black surface, left rail, horizontal rails, focus by scale plus ring, 150 to 200 ms `transform` and `opacity` only, opaque panels or plain scrims over video, no blur, three effect tiers | LG FAQ on the video area, web.dev, Apple and Android TV guidance [tv-ui-tech]. | Medium |

Hard budgets from tv-ui-tech: key-to-paint under 100 ms on the real TV; about 400 DOM elements and 60 focusables per screen; one `<video>` element for the app's lifetime, never transformed, faded, bordered or clipped; the catalogue is paged on the Pi and never shipped whole to the TV.

Zapping keys: tv-ui-tech wins over oss-clients' P0 wording. LG staff say Channel +/- is not available to apps and number keys are not in LG's table. Up and Down inside the player is the guaranteed path. Bind keyCodes 33 and 34 and the digits as optional accelerators and log raw key codes on the TV.

### 2.10 Install path on the TV and the shell

| Item | Decision | Why, and who won | Confidence | Test |
|---|---|---|---|---|
| Install route | LG Developer Mode plus a thin shell IPK, installed and maintained from the Pi. No rooting in the base design | Works on every version from 4.x to 26. Root depends on exploits LG has been patching build by build since 2026-10, and freezing firmware leaves the 2026-10-12 SSAP pairing bypass open [webos-install-launch]. | High | TV |
| Shell shape | Top-level redirect: the ES5 stub probes the Pi, then `location.replace('http://<pi>:<port>/tv/?model=..&sdk=..&shell=..&lp=..')` | gap-shell overrides the tv-ui-tech verifier's iframe advice. In the open WAM source a redirected top-level page keeps `PalmSystem`, `webOSLaunch`, `webOSRelaunch` and `userScript.js`, while a framed page gets none of the three events. youtube-webos ships this shape on webOS 3 to 26. | Medium (source reading plus shipped apps; the TV's WAM is closed) | TV: five-minute probe |
| Fallbacks | (B) iframe plus `postMessage` bridge, the jellyfin-webos shape, if navigation is blocked. (C) a packaged legacy-only bundle inside the IPK | Two unresolved black-screen reports for hosted apps and one China-model report of blocked navigation [control-pairing verification, tv-ui-tech verification]. | Medium | TV |
| `appinfo.json` | Unique, easily spoken `title`; `disableBackHistoryAPI: true`; `handlesRelaunch: false`; `resolution: "1920x1080"`; no `trustLevel`; no `deeplinkingParams`; `requiredACG` declared from the start | `requiredACG` is optional on webOS 26 and mandatory from 27 per LG's ACG guide, which beats TiviBro's "needed on 26" [oss-clients verification]. | Medium | TV |
| Rules for the hosted page | Must work without `PalmServiceBridge` (reported missing on webOS 25 for one app). Fetch the pending command on every load. Dedupe launch params by command id. Never use the key `contentTarget` | [gap-shell, gap-ssap]. | Medium | TV |
| Tooling on the Pi | `@webos-tools/cli` 3.2.4 or later (3.2.6 current, Node 24 fixed in 3.2.4); `ares-novacom --getkey --passphrase <code>`; keep the key path relative. `webosbrew/ares-cli-rs` arm64 as the fallback | Three open CLI bugs hit these commands; nobody has reported running the CLI on a Pi [webos-install-launch verification]. | Medium | Pi |
| Developer Mode upkeep | Daily `ResetDevModeSession.dev` plus `CheckDevModeSession.dev`; whenever the TV is on, `ares-launch com.palmdts.devmode -p '{"extend":true}'`; daily check that the app is installed; auto-reinstall when SSH works | The TV validates the session only at boot, so the on-screen counter is no signal (dev-manager-desktop issue 256). Sessions last 1000 hours. | Medium | TV: renew, reboot, confirm the app survives |
| App gone | Device state `app_missing`. The play API then never returns `next_action: launch_app`. Optional fallback: SSAP `system.launcher/open` to the TV browser | [control-pairing verification]. | Medium | TV |

### 2.11 Control plane and pairing

| Item | Decision | Why, and who won | Confidence |
|---|---|---|---|
| Command delivery | Commands persisted in SQLite with a 120 s expiry, latest wins. WebSocket (`ws` 8.23.4 or later) for live delivery. The TV page calls `GET /api/v1/session` on every load, on `webOSRelaunch`, on `webOSLaunch` and on `visibilitychange` visible | Background apps can be killed and LG offers no API to prevent it. All three reports that touch this agree. | High for the need; medium for the events |
| Voice API | One call: `POST /api/v1/play {query, device}` (also as GET). Domain outcomes return HTTP 200 with `status`, a one-sentence `speech`, `matched`, `alternatives` and `next_action`. Idempotency by `request_id`; a 5 s duplicate window | [control-pairing]. Design, with the IETF idempotency draft as the convention. | Medium |
| SSAP ownership | Our server has its own SSAP client: `lgtv2` 2.1.1, own pairing, connect per command, no standing subscription, behind `SSAP_LAUNCH=on|off`. The assistant keeps its own pairing and is not touched | gap-ssap overrides both webos-install-launch ("leave SSAP to the assistant", based on one unsupported gist sentence) and the control-pairing verifier's standing subscription. Three tracker threads show two paired controllers as routine, but none from one source IP. | Medium |
| SSAP guards | Never pair automatically. Never retry after a key rejection (the TV may block the shared Pi IP). After Wake-on-LAN treat registration errors as retryable for about 60 s. Launch with `{id, params: {cmd}}` as a fast path only | Home Assistant issues 166971 and 193779 [gap-ssap]. | Medium |
| Why keep SSAP at all | It is the only path for "play on TV" from the phone while the TV app is closed. With the switch off, the phone flow degrades to "open the app first" and voice is unchanged | [gap-ssap]. | Medium |
| Pairing and setup | No discovery protocol. The Pi address is baked into the shell at build time. The TV shows a QR code and an 8-letter code that open the Pi page. The playlist link is pasted once into the Pi setup page. Phone and Mac register by opening the site | RFC 8628 shape, simplified [control-pairing]. | Medium |
| Setup security | Bind to LAN and tailnet interfaces only. Check `Host` against known names, require JSON content type, reject foreign `Origin` on setup and state-changing endpoints | Verifier's own analysis of DNS rebinding [control-pairing verification]. | Medium |
| CORS | `Access-Control-Allow-Origin: *` on streams, images and read endpoints | Covers all three readings of packaged-app CORS, and is needed by MSE players. Matters only if plan C is used. | High |
| Credentials | Only the Pi holds them. Clients get `/live/<id>.ts` style URLs that contain no credentials. No slot lease endpoint in version 1 | control-pairing and epg-metadata over pi-relay's lease and apple-engine's direct native path. A second public IP may be refused or may cut the TV. Reopen this only if the provider test shows a second IP is admitted without evicting the home stream. | High |

Risk outside our control: webOS 26 firmware rejects the classic signed pairing manifest and breaks existing pairings (Home Assistant issue 172703). `lgtv2` 2.0.1 and later handle it. The existing assistant may stop working after that update until it is re-paired, whatever we do [gap-ssap].

### 2.12 Catalogue and matching

Decision: the epg-metadata model. Drop control-pairing's grouping by `(kind, base)` and drop MiniSearch.

- Identity of a logical channel is `(country, fold)`. Each provider stream stays an addressable variant row with a tag set. Tables: `channel`, `variant`, `channel_alias`, `channel_override` (merge, split, rename, hide).
- Storage: one SQLite file through Node 24's built-in `node:sqlite` (release candidate from 24.15.0; check `node -v` on the Pi), with FTS5 over a pre-folded column. `better-sqlite3` is the fallback.
- Kept from control-pairing: the API contract, numbers as hard constraints, tags in the query as requirements, sticky last-good variant, the query log.
- Fixes from both verifiers that must be in the first parser:

| Fix | Source |
|---|---|
| Country stays in the identity; rank by the household's country | control-pairing verification, defect 1 |
| Drop `tv` and `kanal` on the query side only, as a second attempt | defect 2 |
| Full Turkish cardinal parser, both sides rendered by the same parser | defect 3 |
| Join a digit followed by `k` before number extraction; allow-list names that are a quality label, such as TRT 4K | defect 4, epg-metadata 3.3 |
| Synonyms for mis-heard tags (`raw`: rov, rav, row) | defect 5 |
| Spoken forms for protected names such as A2 | defect 6 |
| Small-caps table before the final strip, and NFKC for superscripts | epg-metadata verification 6a |
| Fold in code with explicit Turkish i handling; never rely on the FTS5 tokenizer | epg-metadata 3.2 |

- Resolver order: alias exact, compact-key exact, then guarded fuzzy. For a few thousand channels the resolver can run over an in-memory copy of the channel table. Add `fuzzball` 2.2.6 only if the fuzzy tier proves weak.
- Read `miguelglopes/iptv` `server/src/canonical.rs` and Stream-Mapparr's rules before writing the parser. Do not copy either (PolyForm Noncommercial; Python).
- A spoken-variant test file is a build-step-one deliverable.
- Confidence: medium. Test: Pi, against the real catalogue names.

Default variant order: four reports gave four orders and none was measured. Do not treat any as settled.

- A tag in the query is a hard requirement, so "beinsport 1 raw" never depends on the default order.
- The default order is a data file per device, with a per-channel pin and the sticky last-good variant in front.
- Provisional content of that file until measured: FHD 50 FPS, FHD, HD, RAW, then UHD or HEVC on capable devices only, SD, backups. miguelglopes ranks RAW first, which is the reason to measure.
- Confidence: low. Test: `ffprobe` of one RAW, one UHD and one HEVC variant from the Pi while nothing plays.

### 2.13 EPG and metadata

| Item | Decision | Why, and who won | Confidence |
|---|---|---|---|
| Guide sources | Load two ready-made XMLTV files: open-epg `turkey.xml.gz` and epgshare01 `epg_ripper_TR3.xml.gz`. Choose the source per channel in the override table. beIN SPORTS from open-epg | The verification overrules "open-epg alone": it found a stale TRT 1 prime-time listing in open-epg and found TR3 as good or better for general channels. | Medium |
| Fetching | Twice a day around 10:00 and 22:00 Turkish time with conditional requests. open-epg allows 20 downloads a day per file. Strip the `.tr` suffix from open-epg display names and ignore `nologo.png`. Parse the offset per programme | [epg-metadata verification]. | Medium |
| Matching | On logical channels, Turkish groups and favourites only: manual override, exact id, exact folded name, guarded fuzzy with the digit rule | Only a small share of provider channels carry an `epg_channel_id`. | Medium |
| Fallbacks | Provider `get_short_epg` per channel (titles are base64). The iptv-org/epg grabber stays a documented recipe, not a running service | Its Turkish scrapers were down for months twice [epg-metadata]. | Medium |
| Logos | tv-logos by folded name, iptv-org `logos.json` by id or name, open-epg icon, provider icon, monogram tile. Cached on the Pi, never hot-linked | tv-logos has no beIN SPORTS 1 to 4 in its Turkey folder. | Medium |
| VOD metadata | Xtream API, not the M3U. Show provider posters and plots first. TMDB enrichment is deferred | Whether this panel fills `tmdb_id` is unmeasured. TMDB's terms forbid use "in connection with" AI applications, so TMDB content must never reach the voice assistant. | Medium |

Version 1 scope: now and next in the channel list. The grid guide is P1.

### 2.14 Repo layout and number of codebases

Decision: one repository, one language, three build outputs.

```
server/        Node 24, TypeScript: catalogue sync, resolver, relay + TS packet layer, VOD cache,
               command queue, WebSocket, SSAP module, Developer Mode upkeep, setup pages
web/           Vite 8, React: shared core, entry tv.html (10-foot shell), entry index.html (touch/desktop)
shell-webos/   appinfo.json, ES5 index.html stub, icons, optional webOSUserScripts/userScript.js
fixtures/      splice fixtures A-F, spoken-query test file, synthetic VOD files
data/          (on the Pi, not in git) SQLite file, SSAP key, device key, logo cache, secrets
```

- Runtime on the Pi: one container with host networking (needed for Wake-on-LAN broadcast), ffmpeg 5.1 children on demand, tmpfs for HLS segments. No Redis, no database server.
- Other TVs later: Samsung Tizen reuses the web client with a `.wgt` shell and a different key map (Tizen 2018 is Chromium 56, so the same floor fits). Android TV needs a WebView wrapper. Apple TV needs a native app and is out of scope.
- Confidence: high for one repo and one language. No device test.

### 2.15 Endpoint naming (one scheme)

| Purpose | Endpoint |
|---|---|
| Voice and phone play | `POST /api/v1/play`, `GET /api/v1/play?q=&device=` |
| Dry run | `GET /api/v1/resolve?q=&kind=&limit=` |
| Client start-up and pending command | `GET /api/v1/session` |
| Transport control | `POST /api/v1/devices/{id}/command` |
| State | `GET /api/v1/now`, `GET /api/v1/devices`, `GET /api/v1/relay/status` |
| Live socket | `GET /ws?token=` |
| Live TS (TV native, mpegts.js) | `GET /live/<variantId>.ts` |
| Live HLS, TV variant | `GET /hls-tv/<variantId>/index.m3u8` |
| Live HLS, Apple and browser variant | `GET /hls/<variantId>/index.m3u8` |
| VOD file through the block cache | `GET /vod/<kind>/<id>.<ext>` |
| Pages | `/tv/` (TV), `/` (touch), `/setup`, `/pair?code=` |

`<variantId>` is our own id. No URL handed to a client contains provider credentials.

---

## 3. Whole-system architecture options

| | Option A: Pi-centric, web everywhere (recommended) | Option B: A plus a native Apple app | Option C: assemble existing projects |
|---|---|---|---|
| Summary | One Node server on the Pi (catalogue, relay, command queue, SSAP). One web client with TV and touch entries. Thin redirect shell on the TV. Safari on iPhone and Mac. | Everything in A. Later, one SwiftUI target for iPhone and Mac with a native engine that still reads from the Pi. | lennylxx or TiviBro IPK on the TV, a relay such as tuliprox or Dispatcharr on the Pi, and a small glue service for voice. |
| Pros | One repo, one language. The UI updates without reinstalling the TV app. Phone remote and voice work on day one. Credentials stay on the Pi. Tizen and Android TV stay reachable. | Removes Safari's limits: PiP from the Home Screen, MKV with DTS, bitmap subtitles, better battery. | Playback on the TV within days. lennylxx's player is the best-documented one on webOS. No relay code to write. |
| Cons | The relay's TS packet layer and the VOD cache are real code (500 to 800 lines for the splice layer alone). The Apple route depends on Pi HLS and Safari quirks. The hosted shell and Developer Mode upkeep need device proof. | A second codebase and language. Needs the 99 USD a year programme. The engine choice is unsettled (AetherEngine is seven months old with seven API-breaking versions; MPVKit's author says not for production). | Not the owner's own UI, which was the main request. Neither TV app can pull a pending command at a param-less launch. TiviBro is an alpha with 366 tags in eight weeks. tuliprox splices only inside failover groups; Dispatcharr is six services and AGPL. Three or four systems for an agent to keep in step. |
| When to pick | Now. | Only if daily use shows the web client falling short on the phone. | Only as the day-one baseline for comparison, not as the product. |

---

## 4. Acceptance trace: "beinsport 1 raw", TV app closed

The assistant needs exactly two abilities, both of which it has: one HTTP call, and power-on plus launch-by-name.

1. The assistant calls `POST /api/v1/play {"query": "beinsport 1 raw", "device": "tv"}` with its bearer token.
2. The server folds the text, pulls the tag `raw`, maps `beinsport` to the alias for beIN SPORTS, keeps the number 1 as a hard constraint, and resolves the Turkish logical channel. The tag is a requirement, so the RAW variant is chosen whatever the default order says.
3. The server stores a command (120 s expiry), revokes any other lease, and opens the upstream for that variant.
4. The TV socket is not connected. If `SSAP_LAUNCH` is on, the server also sends Wake-on-LAN and its own launch. It answers at once with `status: "queued"`, a spoken sentence, and `next_action: {type: "launch_app", app_name: "<title>"}`.
5. The assistant powers the TV on and launches the app by name. A second launch is harmless: it arrives as `webOSRelaunch` and the command has one id.
6. The shell stub probes the Pi, then redirects to `/tv/`. The page calls `GET /api/v1/session`, receives the command, and attaches `/live/<variantId>.ts` as `video/mp2t` (with `PLEX` on Chromium 132). It joins the already-warm ring and acknowledges.
7. The order can be reversed. If the assistant launches the app first and calls the API second, the command arrives over the WebSocket, or at the next `/session` call.

From the phone, the same `POST /api/v1/play` is sent by the touch page; steps 3 to 6 are identical, with our own SSAP launch doing step 5.

---

## 5. What differs by webOS version

Read the Chromium major from the user agent. Model year does not fix it: 2022 to 2025 sets are reported on webOS 25 and 26.

| webOS (internal) | Chromium | What changes for us |
|---|---|---|
| 4.x | 53 | Legacy SystemJS bundle only. No flex `gap`, no grid, no `backdrop-filter`. No MSE by default. Only `PalmSystem`. Rootable today, which we do not use |
| 5.x | 68 | MSE "measure first". Weakest link for injection after the redirect (source reading) |
| 6.x | 79 | Native HLS buffers little; `bufferControl` helps. `platformBack()` shows the exit popup from 6.0 |
| 22 (7.x) | 87 | Last version where `bufferControl` works. Requires `wss://:3001` for SSAP on recent firmware |
| 23 (8.x), 24 (9.x) | 94, 108 | No buffer knobs. Modern Vite output possible on 108 |
| 25 (10.x) | 120 | DV in MKV allowed. Service bridge reported missing on a redirected page for one app. One report of canvas overlays blending wrongly over video |
| 26 (11.x) | 132 | Native TS duration probe: relay plus `PLEX`. Signed SSAP pairing manifest rejected. Developer Mode app install failure reported, app updated to v2.1.6. `requiredACG` enforced if present |
| 27 | not known | `requiredACG` mandatory |

DTS: off on 2020 to 2022 model years whatever the OS version, per TiviBro.

---

## 6. Ordered test plan (before and during the first build)

Pi and provider, no TV needed. They use the account's one connection, so run them only with the account holder's consent and while nobody at home is watching.

| Step | What | Settles |
|---|---|---|
| P1 | `node -v` (24.15 or later), install `@webos-tools/cli`, `ares -V` | SQLite module status; CLI on arm64 |
| P2 | Pull one FHD, one RAW and one UHD channel to `/dev/null` for 30 minutes each on a busy evening; log speed, bitrate, reconnects, GOP, codecs, audio, burst length | Whether stalls come from the provider or from the TV; `hls_time`; what RAW is; variant order |
| P3 | Open, read 30 s, close, reopen: is the old tail replayed byte for byte, and how far back? | Whether overlap trim works; ring size |
| P4 | Second connection test: which stream survives, with what status, and how fast the slot frees; one accepted User-Agent | Evict, refuse or placeholder; retry ladder |
| P5 | VOD: is there a 302 to a tokenised URL; do two ranges on the final URL coexist; do list rows carry `tmdb_id`, title and year | VOD cache rules; metadata plan |
| P6 | Loopback VOD recipe with synthetic files (gap-vod section 7) | Client request patterns |

On the TV, in this order:

| Step | What | Settles |
|---|---|---|
| T1 | Open any Pi page in the TV browser and log the user agent | A first read of the Chromium major. Browser and app engine parity is UNCONFIRMED, so T2 is the authoritative read |
| T2 | Developer Mode, install the first shell IPK, run the probe page from gap-shell section 7 with `navigator.userAgent` added; press Back; relaunch by name; switch away and back. Cross-check with `deviceOSReleaseVersion` from the SSAP hello | Chromium major, model, build ladder, redirect shell, events, Back key, service bridge |
| T3 | Native TS from the relay, 10 minutes each on a 1080p50 and a UHD channel; on Chromium 132 with `URI` and with `PLEX` | Default engine; webOS 26 rung 1 |
| T4 | Same channels through mpegts.js; then Pi copy-HLS on the native player with both MIME types | Fallback rungs; MIME question |
| T5 | Three-hour soak on native TS, logging `currentTime` against wall clock and memory | Long-session stability |
| T6 | Splice fixtures A to F on native and on mpegts.js | `inband` or `close` |
| T7 | The six-step SSAP test from gap-ssap section 6, with the assistant running | Coexistence on one IP; which endpoint carries params |
| T8 | Log raw key codes; one representative screen for key-to-paint; a 60 to 80% black scrim over video | Accelerator keys; latency budget; overlay style |
| T9 | Renew Developer Mode by API, reboot the TV, confirm the app is still installed | Renewal automation |

Optional baseline for T3: lennylxx's released IPK (native) and TiviBro's IPK (MSE), one after the other, with the account entered as an Xtream login. These play directly from the provider, so they are a comparison of the TV's engines, not of our relay [oss-clients verification].

iPhone and Mac:

| Step | What | Settles |
|---|---|---|
| A1 | Safari: Pi HLS with H.264 in TS segments, then HEVC in fMP4 `hvc1`; a channel with MP2 audio after AAC transcode | Default Apple path |
| A2 | PiP in a Safari tab; video after a cold relaunch from the Home Screen icon | Web-app limits on current iOS |
| A3 | Optional: mpegts.js 1.8.2 over Managed Media Source with `disableRemotePlayback` | Whether the low-latency path is real |

---

## 7. Things to reuse

Dependencies (permissive licences only):

| Name and version | Licence | Use | URL |
|---|---|---|---|
| `lgtv2` 2.1.1 | MIT | SSAP client, `wake()`, unsigned-manifest fallback | https://github.com/hobbyquaker/lgtv2 |
| `ws` 8.23.4 or later | MIT | WebSocket server | https://registry.npmjs.org/ws |
| `mpegts.js` 1.8.2 (pin exactly) | Apache-2.0 | MSE fallback on the TV, Chrome on the Mac | https://github.com/xqq/mpegts.js |
| `hls.js` 1.7.5 for desktop browsers (pin); TV version chosen by test | Apache-2.0 | HLS in Chrome and Firefox; last-resort TV rung | https://github.com/video-dev/hls.js |
| React 19.3.1 | MIT | UI | https://react.dev/blog/2024/04/25/react-19-upgrade-guide |
| Norigin Spatial Navigation (core 4.2.1, React 3.3.0) | MIT | D-pad focus | https://github.com/NoriginMedia/Norigin-Spatial-Navigation |
| `@tanstack/react-virtual` 3.15.4 | MIT | Lists on touch and desktop | https://tanstack.com/virtual/latest/docs/introduction |
| Vite 8.4.5, `@vitejs/plugin-legacy` 8.2.7 | not recorded in the reports | Build | https://vite.dev/guide/build |
| `@webos-tools/cli` 3.2.6 | Apache-2.0 | Package, install, launch, inspect from the Pi | https://www.npmjs.com/package/@webos-tools/cli |
| `webosbrew/ares-cli-rs` | Apache-2.0 | arm64 fallback for the CLI | https://github.com/webosbrew/ares-cli-rs |
| `gabe565/webos-dev-mode` | MIT | Developer Mode renewal (`extend`, `check`, `cron`) | https://github.com/gabe565/webos-dev-mode |
| `qrcode-generator` 2.0.4 | MIT | QR on the TV | https://registry.npmjs.org/qrcode-generator |
| `saxes` 6.0.0 | ISC | Streaming XMLTV parse | https://registry.npmjs.org/saxes |
| `@iptv/xtream-api` 1.4.1 (or a small hand-written client) | MIT | `player_api.php` | https://github.com/ektotv/xtream-api |
| `node:sqlite` (Node 24.15+) | part of Node | Storage and FTS5 | https://nodejs.org/docs/latest-v24.x/api/sqlite.html |
| `fuzzball` 2.2.6, optional | MIT | Fuzzy tier of the resolver | https://github.com/nol13/fuzzball.js |
| ffmpeg 5.1, already on the Pi | n/a | HLS remux, audio transcode, ffprobe | https://ffmpeg.org/ffmpeg-formats.html |

Code and documents to learn from (read, with licence limits):

| Project | Licence | What to take | URL |
|---|---|---|---|
| lennylxx/webos-iptv-player v1.20.0 | Apache-2.0 | Documented behaviour (`PLEX`, watchdog values, `bufferControl`), the lint gates, small utilities such as `json-array-stream.ts`; released IPK as a baseline. Not a fork base: 112,600 lines | https://github.com/lennylxx/webos-iptv-player |
| TiviBro | MIT | `PATCHES.md` for mpegts.js on TVs, launch API ideas, model-year capability table, field logs. Reference only | https://github.com/ohmybahgosh/TiviBro |
| tuliprox `backend/mpegts` | MIT | Reference for PAT/PMT plus keyframe alignment and flagging | https://github.com/euzu/tuliprox |
| m3u-proxy `ts_overlap.py` | CC BY-NC-SA 4.0 | The overlap-trim idea only; reimplement | https://github.com/m3ue/m3u-proxy |
| jellyfin-web `browserDeviceProfile.js` | GPL-2.0 | Per-version capability rules; read, do not copy | https://github.com/jellyfin/jellyfin-web/blob/master/src/scripts/browserDeviceProfile.js |
| jellyfin-webos | MPL-2.0 | The iframe fallback shell | https://github.com/jellyfin/jellyfin-webos |
| webosbrew/youtube-webos | GPL-3.0 | The redirect plus `userScript.js` pattern; read, do not copy | https://github.com/webosbrew/youtube-webos |
| superstation `tv-apps/webos` | MIT | A probe-then-`location.replace` stub (untested on TVs by its author) | https://github.com/austin-72/superstation-iptv |
| miguelglopes/iptv | PolyForm Noncommercial | `canonical.rs` grouping rules and webOS notes; read only | https://github.com/miguelglopes/iptv |
| Dispatcharr | AGPL-3.0 | Channel and stream model, EPG matcher idea, changelog of VOD fixes; read only | https://github.com/Dispatcharr/Dispatcharr |
| webOS Dev Manager | Apache-2.0 | Renewal script generator; GUI install as a manual fallback | https://github.com/webosbrew/dev-manager-desktop |

Data sources:

| Source | Terms | URL |
|---|---|---|
| open-epg Turkey XMLTV | No licence; 20 downloads a day per file | https://www.open-epg.com/files/turkey.xml.gz |
| epgshare01 TR3 | No stated terms | https://epgshare01.online/epgshare01/epg_ripper_TR3.xml.gz |
| iptv-org/epg grabber (fallback recipe) | Unlicense | https://github.com/iptv-org/epg |
| iptv-org logo and channel tables | Unlicense for the table; images are third-party | https://iptv-org.github.io/api/logos.json |
| tv-logo/tv-logos | README says CC BY-SA and CC BY-NC-SA, no LICENSE file; keep the cache private | https://github.com/tv-logo/tv-logos |
| TMDB API (deferred) | Free for non-commercial use with attribution; 6-month cache limit; AI clause | https://developer.themoviedb.org/docs/faq |

For a later native Apple app only: AetherEngine (LGPL-3.0 with an App Store exception, https://github.com/superuser404notfound/AetherEngine), MPVUI (MIT wrapper, https://github.com/LePips/MPVUI), MPVKit (LGPL-3.0, https://github.com/mpvkit/MPVKit); read Lume (AGPL-3.0, https://github.com/bilipp/Lume) and AerioTV (AGPL-3.0, https://github.com/jonzey231/AerioTV) first.

Licence rule that keeps every door open: depend only on MIT, Apache-2.0, ISC, BSD or MPL code; treat GPL, AGPL and source-available projects as reading material [oss-clients].

---

## 8. Top risks

| # | Risk | Evidence | Mitigation |
|---|---|---|---|
| 1 | The provider, not the player, causes the stalls | Unmeasured. A relay hides seconds, not an overloaded source | Test P2 first; failover between variants; tell the owner plainly if the source is the problem |
| 2 | Provider behaviour at the limit is unknown (evict, refuse, placeholder clip, flood limits, User-Agent rules, replay on reconnect) | XUI.one is closed; all evidence is from XC_VM, which shares no code | Tests P3 to P5; always close before open; debounce; capped retries; one User-Agent |
| 3 | webOS 26 native TS relies on an undocumented transport and a single-source proxy result | lennylxx only; LG has shipped no fix as of 2026-12-15 | Relay and `PLEX` together; mpegts.js and copy-HLS rungs built; server-side switch |
| 4 | The relay is more code than "small" | Splice layer 500 to 800 lines; VOD block cache; no project does either for our case | Start with `close` mode; fixtures before features; VOD after live is stable |
| 5 | Developer Mode: the app can vanish | Removed after expiry, ten offline reboots, or sign-in on another TV; unexplained early loss reported; install and sign-in failures on webOS 26 | Daily renewal by two methods, daily install check, auto-reinstall, `app_missing` state |
| 6 | Hosted shell fails on this TV | Two unresolved black-screen reports; one regional navigation block | Day-one probe; iframe fallback; packaged legacy bundle |
| 7 | Unknown TV: an old or small-memory set | Chromium 53 constraints; a 1.5 GB webOS 4 set restarting a full player (one report) | Floor build until T1; DOM and image budgets; effect tiers |
| 8 | Native long-session behaviour is unmeasured | No source either way on drift or memory over hours | Soak test T5; watchdog with unlimited reconnects |
| 9 | SSAP: two clients from one IP; pairing break on webOS 26 | No same-IP evidence; Home Assistant issue 172703 | Connect per command; switch; never auto-pair; the assistant may need re-pairing |
| 10 | Apple web route falls short | PiP bug in Home Screen apps; no secure context on HTTP; VOD remux-seek unproven; uplink cap away from home | Safari tab for PiP; `tailscale serve` if Wake Lock is needed; native app held as option B |
| 11 | Guide data is fragile | Free sources without terms; a stale listing found in open-epg | Two sources, per-channel choice, keep last good data, alert per favourite channel |
| 12 | Security of a plain-HTTP home service that holds credentials and can drive the TV | DNS rebinding analysis; two SSAP pairing bypass vulnerabilities | LAN and tailnet binding, Host and Origin checks, bearer token for the assistant, keep TV firmware current |

---

## 9. First-version feature list

Anything that needs two simultaneous provider streams is out.

P0, must ship:

1. Playlist link pasted once into the Pi setup page. No typing on the TV. A QR code on the TV opens the phone page.
2. TV app opens into the last channel, or into the pending command if one exists.
3. Channel list by provider group with hidden groups, virtualised for a few thousand channels, served from the Pi's cached catalogue.
4. One card per logical channel with its variants (RAW, UHD, FHD, HD, SD, HEVC, 50 FPS), a per-device preferred order, a per-channel pin, and sequential failover to the next variant.
5. Zapping with Up and Down in the player, an over-video channel list with group switcher, and a last-channel toggle. Channel keys and digits only as optional accelerators.
6. Search across live channels on the TV and the phone.
7. Favourites and recents stored on the server.
8. Playback robustness: relay, native first with the MSE switch, watchdog and unlimited reconnect, stream-info overlay (resolution, frame rate, codec, audio), and `GET /api/v1/relay/status` for diagnosing stalls.
9. `POST /api/v1/play` with tolerant Turkish matching, spoken answers, pending command with expiry, and both launch orders working.
10. Phone page: now playing, search with "play on TV", basic transport, and a visible "who holds the connection" state with take-over. Playback on the phone itself through Pi HLS.
11. Developer Mode upkeep jobs and the `app_missing` state.
12. Our own SSAP launch (Wake-on-LAN plus launch by id), so that "play on TV" from the phone works while the TV app is closed. Built in version 1 behind `SSAP_LAUNCH` and switched on when test T7 passes. If T7 fails, phone play needs the TV app open first; voice is unaffected, because the assistant does the launch.

P1, next:

13. Now and next in the list (two guide sources), then the grid guide.
14. Movies and series with posters, resume and next episode, through the VOD block cache; `.mkv` on Apple clients through the HLS remux.
15. Audio and subtitle track selection with labels from the Pi's probe.
16. PIN lock with adult groups hidden by default.
17. Channel-name clean-up and overrides from an admin page; the low-score query list.

Not in version 1: multiview and previews, recording, catch-up, profiles, TMDB enrichment, direct-to-provider playback, a native Apple app, Tizen and Android TV builds.

---

## 10. One-time things only the household can do

At the TV:

1. Optional: open the Pi's address once in the TV's browser, so the server can log the engine before anything is installed. The shell probe and the SSAP pairing read model and version afterwards.
2. Install the "Developer Mode" app from the LG Content Store, sign in with the LG developer account, switch Dev Mode Status on (the TV reboots).
3. Open it again, switch Key Server on, and type the six-character passphrase into the Pi's setup page. If the app will not install or sign in, update the TV firmware and sign in on the LG developer website first.
4. Accept the pairing prompt on the TV when our server pairs over SSAP (once).
5. Switch on "LG Connect Apps" (or the model's IP control setting) and the turn-on-over-network setting ("Mobile TV On, Turn on via Wi-Fi", or "IP control settings, Wake on LAN" on 2025+ models).
6. Never sign in to Developer Mode on a second TV with the same account, and keep the TV connected to the network.

Accounts and network:

7. Create an LG developer account at https://webostv.developer.lge.com .
8. In the router, reserve fixed addresses for the TV and for the Pi.

On the phone or Mac:

9. Paste the playlist link once into the Pi's setup page. It is stored only on the Pi.
10. Choose the app's display name: unique and easy to say, because the assistant launches by it.
11. Optional: add the Pi page to the iPhone Home Screen (use a Safari tab when PiP is wanted).

Only if chosen later: a TMDB account for an API key; the Apple Developer Program (99 USD a year) for a native app.

---

## 11. Still not confirmed after all thirteen reports

- The TV's model, webOS version and firmware. Almost every version-dependent line branches on it.
- XUI.one behaviour: limit enforcement, redirect tokens, slot release time, flood limits, blocked User-Agents, replay on reconnect, VOD range handling.
- What the RAW, UHD and HEVC channels contain (bitrate, codec, scan type, audio).
- How any LG native player reacts to an in-band TS splice.
- Native multi-hour stability on raw TS; `PLEX` on firmware after 43.21.96; live fMP4 HLS on webOS 26.
- `PalmSystem` and the service bridge on a redirected page for a default-trust Developer Mode app; webOS 26 has no public engine source.
- Two SSAP clients from one source IP; SSAP launch params into a Developer Mode web app per version.
- Whether Developer Mode renewal by API alone survives a TV reboot on this model.
- Whether the Node CLI runs on the Pi (metadata says yes; nobody has reported it).
- Safari today: raw TS rejection (indirect evidence), request count for trailing-moov MP4, tolerance of keyframe drift in a copy-remuxed VOD playlist.
- React 19 on Chromium 53; channel and digit key codes on a real remote; DOM scrims over the video plane on webOS 25.
- The home uplink speed, which caps away-from-home viewing.
