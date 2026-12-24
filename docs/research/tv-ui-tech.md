# TV UI technology for a webOS-first, one-codebase IPTV player

Research date: 2026-12-23. Scope: UI technology only (rendering engine limits, framework, navigation, virtualisation, video-under-UI, responsive reuse, design references). Player/codec/transcoding, install flow and the voice-assistant API are other agents' questions and are only touched where they constrain UI decisions.

How to read the sourcing: every factual claim carries the URL it came from. "(snippet)" means I only saw a search-result excerpt and did not open the page. "UNCONFIRMED" means I could not verify it from a source I opened. Recommendations and inferences are labelled as such.

Short version: build one DOM web app (React 19 + Norigin Spatial Navigation + TanStack Virtual, built with Vite 8 + `@vitejs/plugin-legacy`), serve it over HTTP from the Pi, and wrap it on the TV in a thin hosted webOS shell. Write the TV layout's CSS and JS against a Chromium 53 floor until the real TV's webOS version is known. Do not use a WebGL canvas framework unless an on-device measurement in week one shows the DOM cannot hit the latency budget.

---

## 1. Browser engine per webOS version and what it rules out

### 1.1 Engine table (LG, official)

Source: https://webostv.developer.lge.com/develop/specifications/web-api-and-web-engine (opened 2026-12-23)

| webOS TV | Model year | Web engine |
|---|---|---|
| 26 | 2026 | Chromium 132 |
| 25 | 2025 | Chromium 120 |
| 24 | 2024 | Chromium 108 |
| 23 | 2023 | Chromium 94 |
| 22 | 2022 | Chromium 87 |
| 6.x | 2021 | Chromium 79 |
| 5.x | 2020 | Chromium 68 |
| 4.x | 2018-2019 | Chromium 53 |
| 3.x | 2016-2017 | Chromium 38 |

- A real device report matches the table: an OLED55C54LA on "webOS 25 / 10.3.0-2502" reports Chromium 120 (LG forum, June 2026): https://forum.webostv.developer.lge.com/t/alpha-blending-of-canvas-on-top-of-video-looks-wrong/28222
- The community webOS docs give the syntax level each engine parses: 4.x = ES2016, 5.x = ES2018, 6.x = ES2019, 22+ = ES2021 and later; on engines that cannot parse the syntax the app shows a blank screen with no error: https://www.webosbrew.org/develop/guides/web-app/web-engine
- The version is readable in Settings > General > TV Information, or from `sdkVersion` in `getSystemInfo()` (same LG page).
- For "other TVs" later: Samsung's table is almost the same ladder one year at a time (2018 Tizen 4.0 = M56, 2019 = M63, 2020 = M69, 2021 = M76, 2022 = M85, 2023 = M94, 2024 = M108, 2025 = M120, 2026 = M130): https://developer.samsung.com/smarttv/develop/specifications/web-engine-specifications.html. A Chromium 53 floor therefore also covers Samsung 2018+ almost exactly.
- UNCONFIRMED: whether LG's "webOS Re:New" platform upgrades (2022+ sets receiving webOS 23/24/25) also raise the Chromium version to the newer platform's engine. Press coverage confirms the platform upgrades but says nothing about the engine. Treat the TV's actual user agent as the only truth.
- UNCONFIRMED: that LG's customised Chromium builds match desktop Chrome feature-for-feature. The matrix below is desktop Chrome data; verify on the device with feature detection.

### 1.2 Feature matrix

Data: caniuse feature JSON (https://github.com/Fyrd/caniuse/tree/main/features-json, raw files fetched and parsed 2026-12-23) and MDN browser-compat-data (https://github.com/mdn/browser-compat-data, raw files fetched and parsed 2026-12-23). "First webOS" assumes the factory engine from 1.1.

| Feature | First Chrome | First webOS with it | Consequence |
|---|---|---|---|
| CSS custom properties | 49 | 4.x | Safe everywhere. Use for design tokens. |
| Flexbox | old | 4.x | Safe everywhere. |
| Flexbox `gap` | 84 | 22 | Not on 4.x/5.x/6.x. Use margins in the TV layout. |
| CSS Grid | 57 | 5.x | Not on 4.x. TV rails do not need grid (absolute/transform positioning). |
| Grid `gap` (unprefixed) | 66 | 5.x | |
| Subgrid | 117 | 25 | Phone/desktop only. |
| `position: sticky` | 56 (partial), 91 (full) | 5.x | Not on 4.x. |
| `aspect-ratio` | 88 | 23 | Not on 22 or older. Use fixed sizes or the padding-top ratio box. |
| `inset` | 87 | 22 | Write `top/right/bottom/left` in TV CSS. |
| `clamp()/min()/max()` | 79 | 6.x | |
| `:focus-visible` | 86 | 22 | Use a `.focused` class driven by the nav library, not the pseudo-class. |
| `:is()` / `:where()` | 88 | 23 | |
| `:has()` | 105 | 24 | Phone/desktop only, or behind `@supports`. |
| Container queries (+ units) | 105/106 | 24 | Phone/desktop only. |
| `@layer` | 99 | 24 | Do not rely on cascade layers in shared CSS. |
| CSS nesting | 112 (partial), 120 | 25 | Let the build flatten nesting; never ship it raw. |
| `color-mix()` | 111 | 25 | Precompute colours. |
| `dvh/svh/lvh` | 108 | 24 | Phone only. |
| `backdrop-filter` | 76 | 6.x | Absent on 4.x/5.x; see sections 4 and 5 for cost and video interaction. |
| `content-visibility` | 85 | 22 | |
| Scroll snap (current syntax) | 69 | 6.x | |
| View Transitions | 111 | 25 | Phone/desktop only. |
| async/await | 55 | 5.x | 4.x needs regenerator (legacy bundle). |
| Object spread | 60 | 5.x | |
| ES modules / dynamic `import()` | 61 / 63 | 5.x | 4.x needs the `nomodule` SystemJS bundle. |
| Class fields (public / private) | 72 / 74 | 6.x | Must be lowered for 5.x. |
| Optional chaining `?.`, nullish `??` | 80 | 22 | Must be lowered for 4.x, 5.x and 6.x. Raw `?.` = blank screen on a 2021 TV. |
| `??=`, `String.replaceAll` | 85 | 22 | |
| `Array.flat/flatMap` | 69 | 6.x | Polyfill for 4.x/5.x. |
| `Object.fromEntries`, `matchAll` | 73 | 6.x | |
| `Promise.allSettled` | 76 | 6.x | |
| `Array.at`, `Object.hasOwn` | 92 / 93 | 23 | |
| `Object.entries/values`, `Element.append/prepend` | 54 | 5.x | Missing on 4.x. |
| IntersectionObserver | 51 (partial), 58 (full) | 4.x partial, 5.x full | Do not build lazy loading on it for the TV; virtualisation does that job. |
| ResizeObserver | 64 | 5.x | Polyfill on 4.x (TanStack Virtual uses it, see section 4). |
| AbortController | 66 | 5.x | Polyfill on 4.x. |
| `Element.animate()` basic | 36 | 4.x | Basic WAAPI works everywhere. |
| Full Web Animations (`getAnimations`, etc.) | 84 | 22 | Prefer CSS transitions for the TV. |
| `img.decode()` / `decoding="async"` | 64 / 65 | 5.x | |
| `loading="lazy"` | 77 | 6.x | Not available on 4.x/5.x. |
| WebP | 32 | 4.x | Safe everywhere. Use WebP for all artwork. |
| AVIF | 85 | 22 | Do not use; WebP covers every target. |
| WOFF2 / `font-display` | 36 / 60 | 4.x / 5.x | |
| WebGL 1 / WebGL 2 / OffscreenCanvas | 8 / 56 / 69 | 4.x / 5.x / 6.x | Only relevant if a canvas renderer is ever adopted. |

### 1.3 Build targets and polyfills

- Vite 8 (current: 8.4.5, 2026-12-21, npm registry https://registry.npmjs.org/vite). Default `build.target` is `baseline-widely-available` = Chrome 111+, Safari 16.4+. The lowest target is `es2015`, and even then Vite's own output needs native ESM dynamic import and `import.meta`, i.e. Chrome 64+. Vite transforms syntax only and adds no polyfills. Sources: https://vite.dev/guide/build and https://vite.dev/config/build-options
- That means: webOS 5.x and newer (Chromium 68+) can run Vite's modern ES-module output if `build.target` is lowered (recommended for the TV entry: `'chrome64'`), and webOS 4.x (Chromium 53) cannot and needs `@vitejs/plugin-legacy`.
- `@vitejs/plugin-legacy` 8.2.7 (2026-12-22, peer `vite ^8`, needs `terser`): emits a second set of chunks through `@babel/preset-env` as SystemJS modules, a usage-based core-js polyfill chunk, and `<script nomodule>` tags so only old engines download them. Options that matter here: `targets` (browserslist, set `['chrome >= 53']`), `modernPolyfills` (default `false`; give it an explicit list for built-ins missing on Chromium 64-87 such as `Promise.allSettled`, `Array.prototype.at`, `String.prototype.replaceAll`, `Object.fromEntries`, `Array.prototype.flat`), `additionalLegacyPolyfills` (DOM APIs that usage detection does not cover: ResizeObserver, AbortController, full IntersectionObserver), `renderModernChunks: false` (legacy only). Source: https://unpkg.com/@vitejs/plugin-legacy@8.0.1/README.md
- CSS is not down-levelled for missing features by either tool. `build.cssTarget` only controls minifier syntax (the docs' own example is setting `chrome61` to stop `#RGBA` output for an old WebView): https://vite.dev/config/build-options. Set `build.cssTarget: 'chrome53'` and hand-write TV CSS to the floor in 1.2.
- Tailwind CSS v4 requires Chrome 111 / Safari 16.4 / Firefox 128 for its core functionality: https://tailwindcss.com/docs/compatibility. It cannot be used for the TV layout unless the TV is webOS 25+. This matters because an AI agent will reach for Tailwind by default.
- Packaged apps cannot load ES modules. A packaged webOS app is served from `file://`, and module scripts are blocked there by CORS; LG staff's answer (2026-08-20) was "you must serve the html file through a server" and to switch to a hosted web app: https://forum.webostv.developer.lge.com/t/module-script-loads-blocked-under-file-origin-for-installed-webos-app-no-cors-workaround-found/28351. The plugin-legacy README says the same about `file:` and offers `renderModernChunks: false` as the workaround. This is a second, independent reason (besides instant updates) to serve the UI over HTTP from the Pi and keep the installed app a thin shell.
- Precedent for exactly this toolchain shape: jellyfin-web (master branch, package version 13.0.0) ships React 18.3.1 through webpack 5 + `@babel/preset-env` + core-js 3 + `intersection-observer` + `resize-observer-polyfill` + `whatwg-fetch`, with a browserslist that names Chrome 27, 38, 47, 53, 56 and 63, and runs `es-check` on the output: https://raw.githubusercontent.com/jellyfin/jellyfin-web/master/package.json
- Plain HTTP on a LAN address is not a secure context, so Service Workers, Push, Notifications, Wake Lock, async Clipboard and Web Crypto are unavailable there: https://developer.mozilla.org/en-US/docs/Web/Security/Secure_Contexts/features_restricted_to_secure_contexts. Offline caching of artwork must therefore rely on ordinary HTTP cache headers from the Pi, not a service worker.

### 1.4 The oldest webOS worth supporting

Recommendation (my judgement, not a sourced fact):
- Floor: webOS 4.x / Chromium 53. Below that (webOS 3.x, Chromium 38) there are no CSS variables and ES5 only; the only public measurement I found of a DOM screen on such a set shows 887 ms key-to-screen and freezes (section 2.3). Not reasonable.
- The floor costs little if adopted on day one: flexbox with margins, fixed pixel/rem sizes, class-based focus styling, a legacy bundle. It costs a lot to retrofit.
- First action: read the TV's webOS version (TV Information screen, or log the User-Agent when the TV's browser opens any page on the Pi). If the TV is webOS 22+ (Chromium 87+), drop the legacy bundle and raise the CSS floor; if it is 24+ (Chromium 108+), most of 1.2 stops mattering.

---

## 2. Frameworks used for TV apps and what is known about their performance

### 2.1 State of the options on 2026-12-23

Versions, dates and licenses are from the npm registry (https://registry.npmjs.org/PACKAGE), fetched 2026-12-23.

| Option | Current version (date) | License | What it is | Assessment for this project |
|---|---|---|---|---|
| React + Norigin Spatial Navigation | react 19.3.1 (2026-10-14); `@noriginmedia/norigin-spatial-navigation-core` 4.2.1 (2026-11-17), `-react` 3.3.0 (2026-07-30, peer `react >=16.8`) | MIT | DOM app; focus tree + geometric nearest-neighbour navigation. Lists webOS, Tizen, VIDAA, Vizio, Titan OS as supported. 506 stars. https://github.com/NoriginMedia/Norigin-Spatial-Navigation | Recommended. Most-trodden path, actively released through 2026, core is now framework-agnostic. |
| LG Enact + Limestone/Sandstone | `@enact/core` 5.7.1 (2026-12-16); `@enact/limestone` 1.14.1 (2026-12-16); `@enact/sandstone` 2.9.13 (2025-04-24; 3.0 only alpha) | Apache-2.0 | LG's React framework with Spotlight (5-way + pointer), VirtualList, i18n. | Not recommended. LG pins an Enact version to each webOS release (webOS 26 = Enact 5.2.0/Limestone 1.3.0, 25 = Enact 4.9.5/Sandstone 2.9.6, 24 = 4.7.9, 23 = 4.5.2, 22 = 4.0.9, 6.0 = 3.4.9, 5.0 = 3.2.5, 4.x = Enact 1.13): https://webostv.developer.lge.com/develop/guides/enyo-enact-guide. Enact 5.4.2 moved its supported targets to Chrome 119 / Safari 16.6 / Firefox 128: https://github.com/enactjs/enact/releases. So current Enact does not serve an unknown, possibly old TV, and it brings LG's look rather than a custom one. Sandstone has had no stable release since 2025-04-24; Limestone is the webOS 26 line. |
| BBC LRUD | `lrud` 8.0.0 | Apache-2.0 | Declarative focus tree. | Dead end: repository archived 2026-01-20, "maintenance mode": https://github.com/bbc/lrud |
| BBC LRUD Spatial | `@bbc/tv-lrud-spatial` 0.0.18 (2026-07-09) | Apache-2.0 | Stateless `getNextFocus(current, key, scope)` over the live DOM by geometry; containers via `nav`/`section`/`.lrud-container`, `data-block-exit`, `data-focus`; no z-axis handling. https://github.com/bbc/lrud-spatial | Viable minimal alternative; measures the DOM on every key, has no hook for virtual lists. |
| js-spatial-navigation | 1.0.1 (2017-06-24) | MPL-2.0 | Section-based DOM navigation. https://github.com/luke-chang/js-spatial-navigation | Unmaintained for nine years. Skip. |
| Solid.js (DOM) | solid-js 2.0.6 (2026-12-20); 2.0.0 shipped 2026-11-17 | MIT | Fine-grained reactive, no virtual DOM. | Technically attractive, but the ecosystem is mid-migration: `vite-plugin-solid` latest (2.11.17) still peers `solid-js ^1.7.2` (3.0 is `next`), `@tanstack/solid-virtual` 3.14.4 peers `solid-js ^1.3.0`. Too much version friction for an agent-maintained codebase right now. |
| SolidTV (Solid + WebGL) | `@solidtv/solid` 1.8.1 (2026-12-06), formerly `@lightningtv/solid` | Apache-2.0 | Solid on a fork of the Lightning renderer; one WebGL canvas, no DOM; Chrome 38+; `useMouse` for Magic Remote. https://solidtv.dev/ and https://github.com/solid-tv/solid (57 stars) | Best measured numbers on old LG hardware (2.3), but canvas-only: no CSS, no native text input, no reuse for phone/desktop. Keep as the escalation path. |
| LightningJS 3 / Blits | `@lightningjs/renderer` 3.15.0; `@lightningjs/blits` 2.18.0 (2026-12-07) | Apache-2.0 | WebGL renderer with Canvas fallback, "Chrome v38 (2014) to modern", SDF/canvas text; Blits is the app framework (router, input, mouse support, transitions). https://github.com/lightning-js/renderer and https://lightningjs.io/v3-docs/blits/getting_started/intro.html | Same trade-off as SolidTV. |
| Preact | 11.3.0 (2026-12-05); 11.0.0 shipped 2026-09-30 | MIT | React-compatible, small. Supports Chrome >= 71 without polyfills, older with polyfills; ESM-only: https://preactjs.com/guide/v11/upgrade-guide/ | Optional later swap via `preact/compat` if startup on an old TV is too slow. UNCONFIRMED that Norigin's React bindings and TanStack's React adapter run unmodified on `preact/compat`. |
| Svelte / Vue | svelte 5.63.0; vue 3.5.48 | MIT | General DOM frameworks. | I found no TV-specific performance evidence or maintained TV navigation bindings for either. UNCONFIRMED either way. |
| Plain DOM, no framework | - | - | | Moonfin's webOS client abandoned vanilla HTML/CSS/JS for Enact, citing manual DOM updates, a custom navigation system and repeated boilerplate: https://newreleases.io/project/github/Moonfin-Client/webOS/release/2.0.0 |

### 2.2 What LG says about memory and CPU

- LG publishes no web-app performance or memory guide. The full guide index (design, lifecycle, back button, system UI visibility, mediaOption, etc.) contains none: https://webostv.developer.lge.com/develop/guides
- What LG does state: only one `<video>`/`<audio>` can be used at a time ("Simultaneous use of two tags ... is not officially supported"): https://webostv.developer.lge.com/faq
- Consumer-side behaviour when memory runs out (app restarted "for more efficient memory use", browser closed, TV rebooted) is described on LG support pages (snippet only; pages not opened).
- The best vendor document is Samsung's, and it applies directly because the engines are the same Chromium generations: https://developer.samsung.com/smarttv/develop/guides/web-app-memory-optimization-guide.html
  - Decoded image memory is width x height x 4 bytes regardless of file size: a 1920x1080 image is about 8.3 MB, a 3840x2160 image about 33 MB. Images are the largest consumer in almost every TV app.
  - Every compositor layer also costs width x height x 4; a full-screen FHD layer is about 8 MB. Do not put `translateZ(0)` on every card; set `will-change` only just before an animation and remove it after.
  - Virtualise lists beyond about 100 items; the example keeps visible items plus a buffer of 5 on each side and recycles card elements.
  - Use one delegated listener per container; cap caches with an LRU; release video with `pause()`, remove `src`, `load()`; keep one `<video>` alive.
  - When memory is low the TV kills background apps, and an app holding a lot while hidden goes first; on `visibilitychange` to hidden release bitmaps, video and timers.
  - GC pauses show up as dropped frames; avoid allocation churn in key handlers and animation loops (frame budget about 16 ms).
- Amazon's guidance for web apps on its TV OS: animate with `transform`, avoid `top/left/width`, never read layout (`offsetTop`, `scrollHeight`) inside scroll/key handlers, "only render visible or necessary elements", and avoid heavy CSS animation during playback because "both compete for GPU resources": https://developer.amazon.com/docs/vega/0.22/webview-app-performance-best-practices.html

### 2.3 Measurements and engineering reports

- DOM versus WebGL on LG hardware (SolidTV blog, Chris Lorenzo, 2026-10-16; vendor source, one demo screen, two devices, five launches and 40 simulated presses each): https://solidtv.dev/blog/why-react-tv-apps-are-slow.html
  - Old LG TV (webOS 3, Chromium 38, 2 cores, Mali-400, 680 MB, 720p): hand-written HTML with 370 elements took 887 ms from key press to screen and froze in 3 of 5 runs (3.7-15.8 s); the WebGL version took 164 ms with 36 nodes.
  - Newer LG 4K monitor (webOS 9.1, Chromium 108, 4 cores): HTML 173 ms key-to-screen, 18 fps during a move; WebGL 30 ms, 53 fps.
  - Their own conclusion: swapping React for Preact or Solid changes only the JavaScript side; on old TVs the browser's style/layout/paint/composite pipeline is the ceiling. On 2024-class sets "a carefully built DOM app can perform well". If using the DOM: reduce node count, virtualise long rows, animate only `transform` and `opacity`.
  - Startup lesson from the same post: their Chrome 38 legacy build carried about 1.1 MB of polyfills and took about 11 s to start; polyfill weight, not the renderer, was the cause.
  - How I weigh it: it is the only public, numeric DOM-vs-canvas comparison on LG hardware I found, it comes from the canvas vendor, and the HTML baseline is not described in detail. It is a reason to measure early on the real TV, not a reason to give up the DOM.
- Prime Video (Alexandru Ene, QCon SF, published 2025-03-21): with business logic in React/TypeScript on top of a Rust/WASM engine, input latency on a low-end device was 247-250 ms on the collection page and up to 440 ms on the details page; moving the UI to Rust brought it to about 33 ms; mid-range devices went from about 70 ms to 16-33 ms. Low-end living-room devices include dual-core CPUs under 1 GHz. https://www.infoq.com/presentations/prime-video-rust/
- Norigin Media (2019-06-24), the reason their library is imperative: a React Context design re-rendered every focusable on each focus change and reconciliation "caused slowdowns on low-end devices"; the final design calls each component's state handler directly so exactly two components update per move (the one losing and the one gaining focus). https://noriginmedia.com/smart-tv-navigation-with-react/
- Oxagile (2026-02-24, updated 2026-07-27), Tizen but same engine class: scrolling delays of 200-300 ms are noticed by users; re-rendering a whole rail instead of updating focus caused multi-second freezes; bundle evaluation alone can take several seconds on older sets; gate animations behind low/mid/high device tiers; Beanviser tracks resource usage on webOS. https://www.oxagile.com/article/optimize-tizen-tv-app-performance/
- SportWorld on Tizen/webOS (2025-10-30): React + TypeScript + Zustand + webpack; fixes were trimming re-renders, flattening the tree, removing animations, isolating video from React's render cycle and throttling events; about 80% of code reused across TV platforms; profiled with desktop Chrome 79 (2018 TVs) and Chrome 56 (older). https://dev.to/ivan_kuten/making-react-work-on-smart-tvs-behind-the-scenes-of-the-sportworld-app-2ahi
- Netflix ("Crafting a high-performance TV user interface using React"), Disney (ADK, Rust to WASM, 2021), YouTube (Cobalt/partner requirements): I could not open the primary pages (HTTP 403/404). See "Not confirmed".

### 2.4 What this adds up to

- Among DOM frameworks, the choice is second-order for frame rate; node count, re-render breadth and CSS cost dominate. That makes maturity and agent-familiarity the tiebreaker, which favours React + Norigin.
- A canvas renderer is the only thing that clearly moves the numbers on pre-2020 sets, at the price of a second UI codebase for phone/desktop. Only pay that price on evidence.

---

## 3. Spatial navigation, keys and the Magic Remote pointer

### 3.1 Key codes (LG official)

Source: https://webostv.developer.lge.com/develop/guides/magic-remote

| Key | keyCode | Notes |
|---|---|---|
| Left / Up / Right / Down | 37 / 38 / 39 / 40 | |
| OK | 13 | |
| Back | 461 (0x1CD) | Long press exits to Home. |
| Red / Green / Yellow / Blue | 403 / 404 / 405 / 406 | The guide labels colour buttons "(MR26GB)"; not every Magic Remote has them. |
| Play / Pause / Stop | 415 / 19 / 413 | "do not exist on Magic Remote" - conventional remotes only. |
| Fast-forward / Rewind | 417 / 412 | Conventional remotes only. |
| Channel +/- | N/A | Not delivered to apps. |
| Volume, Mute, Power, Home, AI | N/A | System keys. |
| Wheel | no keyCode | Standard wheel events; also active in 5-way mode. |

- Channel +/- is confirmed unavailable by LG staff (2025-01-03): "Channel +/- keys are not available in webOS TV apps": https://forum.webostv.developer.lge.com/t/cannot-press-channel-up-down-to-trigger-an-event/18008. Third-party docs that list 33/34 for channel up/down conflict with this; I trust LG. Design consequence: channel zapping must work with Up/Down (or the wheel) inside the player, not the CH rocker.
- Match on `keyCode`, not `key`: for Back, Play, Pause, FF, RW the `key` property is "Unidentified" (LG forum, snippet): https://forum.webostv.developer.lge.com/t/some-of-the-keys-in-magic-remote-are-giving-key-parameter-as-unidentified/3961
- The webOS 6.0 emulator reports different media codes (Play 179, FF 228, RW 227, Stop 169) from real TVs; LG staff confirmed the emulator "do not match the real TV device" (2022-09-07): https://forum.webostv.developer.lge.com/t/keycodes-for-lg-webos-standard-and-magic-remote/239
- UNCONFIRMED: number-key codes (expected 48-57) and an Info key; not in LG's table.
- Design consequence: the whole app must be fully usable with arrows, OK, Back, wheel and pointer only. Colour and media keys are optional accelerators.

### 3.2 Back

Source: https://webostv.developer.lge.com/develop/guides/back-button and https://webostv.developer.lge.com/develop/references/appinfo-json
- Default: the platform maps Back to the History API (`popstate`).
- With `disableBackHistoryAPI: true` in `appinfo.json` the app receives keyCode 461 and handles it itself (LG says this suits single-page apps).
- At the root view call `webOS.platformBack()` (webOSTV.js): webOS 6.0+ shows the system exit popup, 5.0 and lower go to Home. For a custom exit dialog, show it and call `window.close()`.
- jellyfin-webos, a shell around a server-hosted UI, sets `disableBackHistoryAPI: true`: https://raw.githubusercontent.com/jellyfin/jellyfin-webos/master/frontend/appinfo.json
- UNCONFIRMED: that `webOSTV.js`/`webOSSystem` are reachable from a page loaded from the Pi inside the shell (top-level navigation versus iframe). jellyfin-webos uses an iframe and bridges from the shell (https://raw.githubusercontent.com/jellyfin/jellyfin-webos/master/frontend/js/index.js). Test both on day one.

### 3.3 Pointer behaviour and events

Sources: https://webostv.developer.lge.com/develop/guides/magic-remote and https://webostv.developer.lge.com/develop/guides/system-ui-visibility
- Pointer mode produces ordinary mouse events (`mouseover`, `click`) and wheel events.
- Pressing an arrow key while the pointer is visible switches to 5-way mode and hides the cursor; shaking the remote brings the pointer back.
- `document.addEventListener('cursorStateChange', e => e.detail.visibility)` (webOS 2.x+) tells you which mode is active.
- `keyboardStateChange` (webOS 3.0+) reports the virtual keyboard; character input arrives via `input`/`change`, not key events.
- While a system overlay (Launcher, Settings) is open the app gets no pointer events; detect with `window` `blur`/`focus`.
- "All apps MUST also support 5-way mode."

### 3.4 Focus management pattern (recommendation)

Library API facts are from the Norigin core 4.2.1 type definitions: https://unpkg.com/@noriginmedia/norigin-spatial-navigation-core@4.2.1/dist/SpatialNavigation.d.ts
- One focus owner. The navigation service holds the focused key; components show focus with a class. Do not use DOM `:focus` for visuals (`shouldFocusDOMNode` stays off except for text inputs that need the system keyboard).
- `init({ throttle, throttleKeypresses, distanceCalculationMethod: 'center'|'edges'|'corners', shouldFocusDOMNode, shouldUseNativeEvents, visualDebug, rtl, layoutAdapter })`.
- `setKeyMap({ left: [37], up: [38], right: [39], down: [40], enter: [13] })`; handle 461 and the optional colour/media keys in one global `keydown` listener that dispatches to the current screen.
- Containers: `saveLastFocusedChild`, `preferredChildFocusKey`, `isFocusBoundary` + `focusBoundaryDirections` (modals, the player overlay), `autoRestoreFocus`, `clearLastFocusedChild(key)` (added in core 4.2.0).
- Virtual lists: `nextFocusResolver(direction, focusKey, siblings)` on the container plus `measureChildrenLayout: false` (added in core 4.1.0 / react 3.3.0, 2026-07-30; release notes say to set it false on containers driven by their own resolver to skip layout measurement): https://github.com/NoriginMedia/Norigin-Spatial-Navigation/releases
- Framework-agnostic entry points if ever needed: `addFocusable`, `removeFocusable`, `setFocus`, `navigateByDirection`, `pause`, `resume`, `updateAllLayouts`.
- Pointer and D-pad together (my recommendation; the library has no built-in pointer mode):
  1. On real pointer movement over a focusable (`mousemove` with changed coordinates, not `mouseenter`, so content sliding under a stationary cursor does not steal focus), call `setFocus(focusKey)`. Hover and focus are then the same single highlight.
  2. `click` runs the same handler as Enter.
  3. `wheel` moves the rail or list under the pointer by N items through the same code path as arrow keys.
  4. On `cursorStateChange` visible, reveal pointer-only affordances (edge arrows on rails, an on-screen back chevron); on hidden, remove them and make sure something is focused.
  5. On `window` blur, pause key handling; on focus, restore the last focused key.
- Key repeat: throttle (start at 100-150 ms) so a held arrow does not queue work; while repeating, skip transitions and defer image loads until the key is released. Rationale: Oxagile's guidance to throttle held-button scrolling (2.3).

---

## 4. Rendering a 30,000-item catalogue

### 4.1 Do not send the catalogue to the TV

- Keep the catalogue on the Pi and page it: Samsung's guide says to use paging, return only needed fields, and notes a 200 KB JSON string becomes an object tree several times larger (2.2 source).
- Recommendation: the Pi exposes category lists, windowed item ranges (`offset`/`limit`) and search; the client holds only the windows it has shown, in an LRU. A few thousand channels can be held as one compact array (id, name, logo id, group); tens of thousands of VOD items should stay server-side.

### 4.2 Virtualisation that works with D-pad focus

- TanStack Virtual: headless virtualiser with adapters for React, Vue, Svelte, Solid, Lit, Angular; vertical, horizontal and combined (grid) modes: https://tanstack.com/virtual/latest/docs/introduction. `@tanstack/virtual-core` 3.22.2 (2026-12-18, MIT) uses `ResizeObserver`, optional `scrollend`, `overscan`, `lanes`, `scrollToIndex` (seen in https://unpkg.com/@tanstack/virtual-core@3.22.2/dist/esm/index.js). ResizeObserver needs a polyfill on Chromium 53.
- Why generic virtualisation breaks naive spatial navigation: geometric navigation can only move to an element that exists and is measurable; a virtual list has not rendered the next item yet, and recycling destroys the element that "remembers" focus.
- Pattern that works (recommendation):
  1. Focus in a list is an index in state, not a DOM node. The list container is one focusable with a `nextFocusResolver`; arrow keys change the index; the window is derived from the index.
  2. Fixed item sizes, known in advance. Position items with `transform: translate3d()` inside one moving track per rail. No measuring in key handlers (Amazon: never read layout in handlers, 2.2).
  3. Window = visible range plus one screenful each side (Samsung's example uses 5 items each side).
  4. Keep element keys stable by slot, not by item, so elements are recycled rather than created and destroyed (Samsung: recycle cards).
  5. On the TV layout scroll by transform, not native scrolling; on phone/desktop use native scrolling with TanStack Virtual. Enact's own list supports both modes (`scrollMode: native` is named in the 5.4.5 and 5.4.2 notes): https://github.com/enactjs/enact/releases
  6. Restore position on Back from the saved index (`saveLastFocusedChild` plus your own per-route index memory).
- Rails of rails (home screen): virtualise both axes. Render only the rails within one row of the viewport and, inside each, only the cards within one card of the viewport. SolidTV's post notes a dozen poster rows exceed 1,000 nodes unvirtualised (2.3).

### 4.3 Images: thousands of logos and posters

- Resize on the Pi to the exact display size and serve WebP (supported by every target engine, 1.2); never let the TV downscale originals. Samsung: serve at display size; decoded cost is w x h x 4. A 300x450 poster is 0.54 MB decoded, so 40 on screen is about 22 MB; one 1920x1080 backdrop is 8.3 MB. Keep at most one backdrop decoded.
- Give every image box fixed dimensions and a flat placeholder colour so nothing reflows when it loads.
- Loading is driven by the virtual window, not by `loading="lazy"` (Chromium 77+) or IntersectionObserver (partial on 53).
- Add `decoding="async"` (ignored below Chromium 65) and fade in with `opacity` only.
- When a cell leaves the window or is recycled, clear its `src` (Samsung).
- Caching: long-lived immutable `Cache-Control` on content-addressed image URLs from the Pi. No service worker is possible on plain HTTP (1.3). UNCONFIRMED: the size and eviction policy of the HTTP disk cache on webOS; assume it is small and make the Pi's resized-image cache the real cache.
- Fonts: one family, two weights, subset WOFF2, self-hosted, preloaded (Samsung notes full CJK fonts reach several MB; `font-display` needs Chromium 60).

### 4.4 Cheap and expensive CSS on TV GPUs

- Only `transform` and `opacity` are compositor-only; anything else triggers layout or paint: https://web.dev/articles/stick-to-compositor-only-properties-and-manage-layer-count
- "Anything that involves a blur (like a shadow, for example) takes longer to paint"; animating `top`/`left` dropped 50% of frames in the article's test: https://web.dev/articles/animations-guide
- Layers are not free (memory, texture upload); on limited-memory devices extra layers can cost more than they save; "Do not promote elements unnecessarily" (same web.dev article). LG's own framework removed a static `will-change` from its Transition component in Enact 5.5.2: https://github.com/enactjs/enact/releases
- `backdrop-filter` "may harm performance. Test it before deploying", and the fallback should be an image, not a polyfill: https://web.dev/articles/backdrop-filter. It does not exist before Chromium 76 (webOS 4.x/5.x).
- Working rules (recommendation):
  - Cheap: `transform` (translate/scale), `opacity`, solid colours, pre-rendered gradient or shadow images, small static `border-radius`.
  - Expensive, keep off the TV tier or static only: `filter: blur()`, `backdrop-filter`, large or animated `box-shadow`, animated gradients, `mask`, `clip-path` animation, `mix-blend-mode`, big `border-radius` + `overflow: hidden` on moving layers.
  - Focus glow: draw it once on a pseudo-element and toggle its `opacity`; never animate `box-shadow` itself.
  - Background "blur" look: have the Pi produce a pre-blurred, low-resolution WebP of the backdrop and stretch it. Zero runtime blur.

---

## 5. Video under the UI

### 5.1 How webOS composites

- Web app graphics are capped at 1920x1080 even on a 4K set, while video plays at panel resolution. LG's table: UHD models = graphics 1920x1080, video 3840x2160; FHD models = graphics 1280x720, video 1920x1080: https://webostv.developer.lge.com/develop/specifications/app-resolution
- "webOS TV does not support UHD resolution for web apps"; `resolution` in `appinfo.json` is `"1920x1080"` (default) or `"1280x720"`; read the real size from `window.innerWidth/innerHeight`: https://webostv.developer.lge.com/develop/references/appinfo-json
- So the model is exactly "1080p UI over a 2160p video plane". The UI is upscaled by the TV; the video is not touched by the browser.
- The video is on a separate layer under the UI. LG staff (June 2026): the video area becomes transparent and the video is rendered on a separate layer: https://forum.webostv.developer.lge.com/t/alpha-blending-of-canvas-on-top-of-video-looks-wrong/28222. The community native-app docs describe the same compositor: "The TV composites video on its own layer, underneath the UI layer"; an opaque region over the video hides it while playback carries on with no error; sound-with-no-picture is usually this: https://www.webosbrew.org/develop/guides/media-basics/

### 5.2 What breaks it

- Opaque backgrounds above the video rectangle (a non-transparent `html`/`body`/route container stacked over the player) hide the picture (5.1 sources).
- CSS on the video area. LG's FAQ for full-screen playback: the video must occupy 100% of the viewport at 0,0, and "Avoid using CSS properties that have impact on determining the video-playing area": offsets such as `border` and `transform`, and transparency such as `opacity`, because "it may result in launching Screensaver": https://webostv.developer.lge.com/faq. Do not transform, fade, round or clip the `<video>` or its ancestors.
- A second media element: two `<video>` tags, or video plus audio, are not supported (same FAQ). No live preview tiles while something plays, no cross-fade between channels, no picture-in-picture built from a second tag.
- Semi-transparent overlays on webOS 25: translucent canvas content over a playing video is blended wrongly (too faint) in packaged apps on Chromium 120, on multiple models; `mix-blend-mode` had no effect; LG suggested "adding a background area" and the thread has no confirmed fix (2026-06): https://forum.webostv.developer.lge.com/t/alpha-blending-of-canvas-on-top-of-video-looks-wrong/28222
- Resizing: changing the video rectangle or stream dimensions rebuilds the pipeline with a visible gap; do not tie it to layout changes (webosbrew media-basics; written for native apps, UNCONFIRMED for the HTML5 `<video>` path).
- Heavy animation during playback competes with video for the GPU (Amazon, 2.2).
- Inference, UNCONFIRMED until tested on the TV: because the picture is not in the browser's graphics plane, `backdrop-filter: blur()` on a panel over live video has no video pixels to blur and will show blurred transparency (i.e. unblurred video or black), and translucent "glass" panels are exposed to the blending bug above. Frosted glass over live TV should be assumed not to work on webOS.

### 5.3 Rules for the player overlay (recommendation)

- One persistent `<video>` element at the root, full viewport, never restyled; all UI is sibling elements above it.
- Browse screens are opaque pages that cover the video; the player screen is a transparent page with overlay parts.
- Overlay parts (channel banner, quick channel list, progress bar) use opaque or near-opaque dark panels and simple vertical gradient scrims. Test a 60-80% black scrim on the real TV in the first week; if it shows the faint-blend bug, switch to fully opaque panels.
- Animate overlays in and out with `transform`/`opacity` on the overlay only, 150-200 ms, nothing looping while video plays.
- A mini-player look in browse screens is done by moving UI around a still full-size video only if LG's "100% at 0,0" rule can be relaxed; UNCONFIRMED. Default to pausing or keeping audio only when leaving the player.

---

## 6. One web codebase for TV, phone and desktop

### 6.1 Is it realistic

Yes for this project, with separate presentation shells over a shared core. Evidence:
- Jellyfin serves TV, phone and desktop from one web client. `layoutManager` sets one of `layout-tv`, `layout-mobile`, `layout-desktop` on `<html>` (auto-detected from `browser.tv`, overridable by the host app and by a saved setting) and emits `modechange`; CSS and components branch on it: https://raw.githubusercontent.com/jellyfin/jellyfin-web/master/src/components/layoutManager.js
- The LG client is "a small wrapper around the web interface provided by the server"; after the user enters the server address it "hands off control to the hosted webUI" and is distributed through the LG Content Store: https://github.com/jellyfin/jellyfin-webos
- TV-to-TV reuse is high: SportWorld reports about 80% shared between Tizen, webOS and Fire TV (2.3).
- Counter-evidence to respect: the largest services ship separate TV UIs (Prime Video's Rust/WASM living-room app, 2.3), and Moonfin rewrote Jellyfin's TV experience as a dedicated Enact app (2.1). One codebase is realistic; one layout is not.
- Not possible from this codebase: Apple TV. UNCONFIRMED from a source I opened, but tvOS offers no web view to third-party apps; SolidTV reaches Apple TV only "via NativeScript" (https://solidtv.dev/). Samsung Tizen runs the same hosted web app (engine ladder in 1.1). Android TV / Google TV would need a WebView wrapper.

### 6.2 How to structure it (recommendation)

- One repository, one Vite project, two HTML entry points: `tv.html` (10-foot shell) and `index.html` (touch/desktop shell). The TV shell app opens `http://<pi>/tv`; phones and the Mac open `/`. Mode is chosen by URL, not by user-agent sniffing.
- Shared (about 60-70% of the code): API client, live state channel (what the TV is playing, remote-control commands), stores, catalogue paging and search logic, player controller, design tokens (CSS custom properties), icons, primitive components that take a `focused` prop.
- TV shell only: Norigin initialisation, key map, transform-scrolled virtual rails, fixed 16:9 canvas, overlay-on-video player screen, performance tier switch.
- Touch/desktop shell only: native scrolling, hover and tap, responsive CSS (grid, container queries, `:has`, nesting are all fine here: iPhone Safari and desktop browsers are modern), the "send to TV" remote surface.
- TV canvas sizing: design at 1920x1080 and size everything in `rem`, with `html { font-size: calc(100vw / 120) }` so 1rem = 16px at 1920 and the same layout scales to the 1280x720 graphics plane of FHD sets (5.1). `vw` and `calc` work on Chromium 53.
- The TV entry gets the Chromium 53 floor and the legacy bundle; the touch/desktop entry can target current Safari/Chrome only. In Vite this is two builds (or two `environments`) sharing source.
- Keep TV CSS in its own files so modern CSS from the phone layout can never leak into the TV bundle.

---

## 7. Design references

### 7.1 Platform guidance with numbers

- Apple tvOS (1 pt = 1 px on a 1080p canvas):
  - Text: default 29 pt, minimum 23 pt; avoid Ultralight/Thin/Light weights: https://developer.apple.com/design/human-interface-guidelines/typography (read via https://developer.apple.com/tutorials/data/design/human-interface-guidelines/typography.json)
  - Safe area: inset primary content 60 pt top and bottom, 80 pt left and right: https://developer.apple.com/design/human-interface-guidelines/layout
  - Grids at 1920 wide, 40 pt horizontal spacing, minimum 100 pt vertical spacing: 4 columns = 410 pt, 5 = 320 pt, 6 = 260 pt, 7 = 217 pt, 8 = 184 pt, 9 = 160 pt unfocused width. Leave room because focused items grow; keep partially visible items symmetrical at both screen edges (same page).
  - Focus: "tvOS generally uses the parallax effect to give the focused item an appearance of depth"; the focused item is gently highlighted and expanded; never move focus without user input: https://developer.apple.com/design/human-interface-guidelines/focus-and-selection and https://developer.apple.com/design/human-interface-guidelines/designing-for-tvos
  - People sit "often 8 feet or more" away; "edge-to-edge artwork, subtle and fluid animations" (designing-for-tvos).
- Android TV / Google TV:
  - Design on a 960x540 dp canvas (x2 = 1080p pixels); average viewing distance 3 m; UI "must provide instant and distinct feedback when buttons are pressed": https://developer.android.com/design/ui/tv/guides/foundations/design-for-tv
  - 5% overscan margins (58 dp sides, 28 dp top and bottom in the grid spec), with the note "Most modern TVs no longer have overscan issues"; 12 columns of 52 dp with 20 dp gutters; card widths 196 dp for a 4-card row, 124 dp for a 5-card row, 268 dp for 3: https://developer.android.com/design/ui/tv/guides/styles/layouts
  - Card aspect ratios 16:9 (default), 1:1 (channel and team logos), 2:3 (posters); 20 dp spacing with the next card "peeking"; text over images needs a dark gradient scrim: https://developer.android.com/design/ui/tv/guides/components/cards
  - The type scale has 15 styles in display/headline/title/body/label roles; the numeric sizes are in images I could not read (UNCONFIRMED numbers): https://developer.android.com/design/ui/tv/guides/styles/typography
- LG webOS: safe area is a 20 px margin (webOS 6.0): https://webostv.developer.lge.com/develop/guides/overscan. "No more than two ideas on screen at a time": https://webostv.developer.lge.com/develop/guides/design-principles

### 7.2 What current products do

- Apple TV app, tvOS 26 (announced 2025-06-09): Liquid Glass material rendered in real time, portrait poster art showing more titles per screen, playback controls that keep the video central; only on Apple TV 4K 2nd generation and later: https://www.apple.com/newsroom/2025/06/apple-tv-brings-a-beautiful-redesign-and-enhanced-home-entertainment-experience/. Two lessons: Apple itself gates the glass effect by GPU class, and reviewers found glass transport controls hard to read over moving video ("the timeline should be flat"), needing a dimming layer to rescue them (Six Colors, 2025-06-18): https://sixcolors.com/post/2025/06/tvos-26-brings-minor-additions-and-weird-priorities/
- YouTube on TV (2024-03-13): video-first; when the user leans in, the video shrinks and description/comments sit beside it rather than over it; simple remote interactions over more controls: https://blog.youtube/news-and-events/designing-a-richer-youtube-experience-for-your-tvs
- Fire TV 2026 redesign (2026-02-24): top tab navigation, rounded corners throughout, flatter gradients, denser app row (about 10.5 visible instead of 6), panels sliding in from the screen edges; the reviewer measured higher memory (195 MB vs 153 MB) and no visible speed gain despite Amazon's 20-30% claim: https://www.aftvnews.com/full-overview-of-the-new-2026-fire-tv-interface-redesign-everything-that-has-changed-and-more/
- Plex "new experience": heavier use of artwork and a move to top tabs on TV, followed by user push-back and the left sidebar returning (snippets only; plex.tv and Android Authority pages returned 403). UNCONFIRMED in detail.
- Sky Glass / Entertainment OS: stacked personalised rails (Now and Next, Continue Watching, ...) instead of a grid EPG as the home; a trial of a transparent navigation bar (snippets only). UNCONFIRMED in detail.
- Channels (Apple TV): Guide plus "On Now" views, a Quick Guide overlay, and multiview launched from an item's context menu (9to5Mac 2025-10-31, snippet). TiviMate: 5.0.0 release notes say only "UI improvements"; 5.3.2 dated 2026-06-02 (APKMirror, snippet); its two-pane groups-then-channels layout is from a reseller blog. Infuse 8 (2024-10): home-screen visual changes did not ship in 8.0 (Firecore forum, snippet). All UNCONFIRMED in detail.

### 7.3 Design direction for this app (recommendation)

- Layout: left rail navigation that collapses to icons (Live, Movies, Series, Search, Settings); content as horizontal rails on a dark, near-black surface; a hero area whose backdrop and metadata follow the focused item. Live TV gets a two-pane view (groups, then channels with now/next) and a fast in-player channel list on Up/Down, because CH +/- does not reach the app (3.1).
- Canvas: 1920x1080, 80 px side and 60 px top/bottom insets (Apple's numbers; they exceed LG's 20 px).
- Type at 1920x1080: body 28-30 px, never below 24 px; card titles 26-28 px; rail headings 34-40 px; hero title 64-76 px; weights Regular to Bold only.
- Cards: 16:9 for channels and continue-watching (5 per row, about 320 px wide), 2:3 posters (7 per row, about 217 px wide), 1:1 for logos; 40 px gaps; next card peeking.
- Focus: scale 1.06-1.10 plus a 3-4 px light ring and full brightness, others slightly dimmed; done with `transform` and an opacity-toggled pseudo-element. No per-frame parallax and no animated shadow.
- Motion: 150-200 ms ease-out on `transform`/`opacity`; zero animation while a key is held; route changes are a quick cross-fade or nothing on the low tier.
- Over video: flat, high-contrast controls on dark scrims; no glass.
- Three effect tiers chosen at startup from the engine version and a one-off timing probe: low (Chromium < 87: no transitions except focus), mid (87-107), high (108+: backdrop cross-fades, richer transitions). Same idea as Oxagile's device tiers (2.3) and Apple's hardware gating.

---

## Recommendation

### Stack

| Layer | Choice | Version on 2026-12-23 |
|---|---|---|
| Rendering | DOM (HTML/CSS). No canvas renderer. | - |
| Framework | React, TypeScript | react 19.3.1 (fallback pin 18.3.1, proven on Chrome 53-class targets by jellyfin-web) |
| Spatial navigation | `@noriginmedia/norigin-spatial-navigation-react` on the 4.x core | react bindings 3.3.0 / core 4.2.1, MIT |
| Virtualisation | Own index-driven transform windowing for TV rails and grids; `@tanstack/react-virtual` for phone/desktop native scrolling | 3.15.4, MIT |
| State | Small external store with selectors (Zustand or `useSyncExternalStore`); never React Context for focus or playback position | - |
| Styling | Plain CSS + CSS Modules + custom properties. No Tailwind v4, no CSS-in-JS runtime in the TV entry. | - |
| Build | Vite with two entries (`tv.html`, `index.html`); `@vitejs/plugin-legacy` on the TV entry | vite 8.4.5, plugin-legacy 8.2.7 |
| Delivery | Served over HTTP from the Pi; TV app is a thin hosted shell (IPK) that opens `/tv` | - |

Build settings for the TV entry:
- `build.target: ['chrome64']`, `build.cssTarget: 'chrome53'`.
- `legacy({ targets: ['chrome >= 53'], modernPolyfills: [explicit core-js modules for the gaps in 1.2], additionalLegacyPolyfills: [ResizeObserver, AbortController and IntersectionObserver polyfill packages] })`.
- Run `es-check` in CI (ES2016 on the legacy chunks, which is what Chromium 53 parses; ES2018 on the modern chunks) so a stray `?.` can never reach the TV.
- Target browsers: TV entry = Chromium 53+ (webOS 4.x to 26; also Tizen 2018+). Touch/desktop entry = Safari 16.4+/Chrome 111+ (Vite default).
- Revisit once the TV's webOS version is known: 22+ means drop the legacy bundle; 24+ means raise the CSS floor to Chromium 108.

Why not the alternatives: Enact is version-locked to webOS releases and now targets Chrome 119+; Solid's toolchain is mid-migration to 2.0; LRUD is archived; canvas frameworks (SolidTV, Lightning/Blits) would force a second UI for phone and desktop and are justified only on pre-2020 hardware.

Escalation path: in the first week, put one representative screen (five virtualised rails, hero backdrop, focus animation) on the real TV and measure key-to-paint. If the median is above about 100 ms after applying the rules below at the low tier, rebuild only the TV browse screens on `@solidtv/solid` and keep everything else.

### Performance rules for the implementation

1. Latency budget: visible response to a key press within 100 ms on the real TV; treat 200 ms as a bug (users notice 200-300 ms).
2. DOM budget on any TV screen: at most about 400 elements and about 60 registered focusables. Virtualise every list longer than one screenful, on both axes for rails of rails.
3. A focus move updates exactly two components. List focus is an index; lists use `nextFocusResolver` with `measureChildrenLayout: false`.
4. No layout reads (`getBoundingClientRect`, `offset*`, `scroll*`) in key, wheel or scroll handlers. All TV item sizes are constants.
5. Animate only `transform` and `opacity`. TV scrolling is a translated track, not native scroll.
6. No `filter: blur`, no `backdrop-filter`, no animated `box-shadow`, no blend modes on the TV entry. Blurred backdrops are pre-rendered by the Pi.
7. No static `will-change` or `translateZ(0)`; promote a layer just before an animation and demote it after. Keep full-screen layers to two or three.
8. Images: exact-size WebP from the Pi, fixed boxes, one decoded backdrop at a time, clear `src` on recycle, no loading while a key is held. Estimate decoded bytes as w x h x 4 and keep the on-screen total under about 50 MB.
9. Throttle key repeat to 100-150 ms via `init({ throttle, throttleKeypresses: true })`; suppress transitions during repeat.
10. One `<video>` element for the app's lifetime, full viewport, never transformed, faded, bordered or clipped. UI over video is opaque panels or simple scrims; nothing animates continuously during playback.
11. Never ship the catalogue to the TV. Page and search on the Pi; cache windows in an LRU.
12. Startup: static HTML/CSS splash painted before any JS; route-level code splitting; keep the legacy polyfill chunk small and check its size in CI (1.1 MB of polyfills cost one team an 11 s start).
13. On `visibilitychange` hidden: stop video, timers and sockets, drop image references. On visible, `webOSLaunch` and `webOSRelaunch`: reconnect and ask the Pi what should be playing (launch parameters arrive in `event.detail`, but the voice assistant launches by name without parameters, so the Pi is the source of truth): https://webostv.developer.lge.com/develop/guides/app-lifecycle-management
14. Profile on the device (webOS developer-mode inspector) and in a desktop Chrome of the TV's engine version; emulator behaviour differs from real TVs.

---

## Not confirmed

- The household TV's model, webOS version and therefore engine. Everything about the floor depends on it.
- Whether LG's Re:New platform upgrades also upgrade Chromium on older sets.
- That LG's Chromium builds match desktop Chrome's feature set version-for-version (the matrix in 1.2 is desktop data).
- React 19 running on Chromium 53 with the legacy bundle. React's upgrade guide lists no browser requirements (https://react.dev/blog/2024/04/25/react-19-upgrade-guide); only React 18.3.1 is evidenced on such targets (jellyfin-web).
- Norigin's React bindings and TanStack's React adapter on `preact/compat`.
- Svelte 5 and Vue 3 behaviour on TV engines; no TV-specific evidence found.
- Netflix's "Crafting a high-performance TV user interface using React" (netflixtechblog.com returned 403 on three routes), Disney's ADK post and YouTube's partner performance requirements (developers.google.com PDF returned 404): not read, so no numbers are quoted from them.
- Channel up/down as keyCodes 33/34: contradicted by LG (not delivered to apps). Number-key and Info key codes: not in LG's table.
- `webOSTV.js` / `webOSSystem` availability inside a page hosted on the Pi, and whether top-level navigation or an iframe is the better shell design.
- `backdrop-filter` and translucent panels over the video plane: expected not to work or to blend wrongly (reasoned from the separate-layer model and the webOS 25 forum report), not tested.
- Whether a non-full-screen `<video>` (mini player) is reliable on webOS; LG's FAQ only describes the full-screen case.
- webOS HTTP disk-cache size and eviction for images.
- LG consumer-support statements about low-memory app restarts (search snippets only).
- Android TV numeric type scale (values are in images). Design details for Plex, Sky Glass, Channels, TiviMate 5 and Infuse 8 (snippets or blocked pages).
- Apple TV being unreachable for a web codebase (stated from general knowledge, not from a page opened in this session).
- The SolidTV DOM-vs-WebGL figures are a vendor's single-screen benchmark; no independent replication found.

---

## Verification

Adversarial check done 2026-12-23 by a second agent. Every URL below was opened in this pass unless marked "(snippet)". Package facts were re-read from the npm registry and from the published package files on unpkg.

Outcome: the stack choice (DOM + React + Norigin + Vite, served from the Pi, thin shell on the TV) holds. The build configuration in the Recommendation is wrong as written and must be replaced (V3). Four other claims need corrections that change implementation details (V1, V4, V5, V7).

### Verdicts

| # | Claim | Verdict |
|---|---|---|
| V1 | Engine ladder (LG and Samsung) | Confirmed, with one important addition about upgraded TVs |
| V2 | Feature matrix on the Chromium 53 floor | Confirmed |
| V3 | Vite 8 / plugin-legacy / Tailwind | Partly: facts right, the recommended build settings do not work as described |
| V4 | Packaged apps cannot load ES modules, so host it | Partly: true for module scripts, but hosting is a choice, and the hosted shell has its own failure modes |
| V5 | SolidTV DOM-vs-WebGL numbers | Partly: numbers quoted correctly, but the newer-device comparison is not like-for-like |
| V6 | Framework status | Confirmed |
| V7 | Key codes, channel keys not delivered | Partly: table confirmed; "not delivered at all" is LG's statement and is unproven either way |
| V8 | Pointer + 5-way, Norigin `nextFocusResolver` | Confirmed (one version detail corrected) |
| V9 | 1080p UI over 2160p video, FAQ restrictions | Confirmed |
| V10 | webOS 25 translucent-overlay blending bug | Partly: confirmed for canvas only; nothing is known for DOM/CSS overlays |
| V11 | No LG performance guide; Samsung numbers; web.dev | Confirmed (Amazon page not re-opened) |
| V12 | jellyfin-web precedent | Confirmed |

### V1. Engine ladder: confirmed, but an upgraded TV may not keep its factory engine

- LG table re-read: 26 = Chromium 132, 25 = 120, 24 = 108, 23 = 94, 22 = 87, 6.x = 79, 5.x = 68, 4.x = 53, 3.x = 38. LG adds that Chrome/MDN compatibility data "may not fully match" webOS. https://webostv.developer.lge.com/develop/specifications/web-api-and-web-engine
- Samsung table re-read: 2018 = M56, 2019 = M63, 2020 = M69, 2021 = M76, 2022 = M85, 2023 = M94, 2024 = M108, 2025 = M120, 2026 = M130. https://developer.samsung.com/smarttv/develop/specifications/web-engine-specifications.html
- New evidence on the report's "UNCONFIRMED: Re:New" item: a developer reports "LG OLED55C25LB (a 2022 C2 model, upgraded to webOS 11.2.0 / firmware 43.21.94), browser engine Chrome 132" (2026-11-18). https://forum.webostv.developer.lge.com/t/widevine-drm-initialization-failure-on-lg-oled55c25lb-webos-11-2-0/28588. This is one self-report and nobody in the thread disputes it. It conflicts with the community doc's sentence "A TV keeps the web engine it shipped with" (https://www.webosbrew.org/develop/guides/web-app/web-engine), which does not discuss platform upgrades. I trust the device report over the general sentence, but it is a single data point. Practical meaning: a 2022-or-later LG TV that has taken its updates may be on Chromium 108-132, not 87. The model year is not enough; read the engine from the TV.
- Missed by the report: the TV and the forum use internal version numbers, not the marketing names. Seen in the threads opened here: webOS 5.4.2 = Chromium 68 and webOS 7.2.0 = Chromium 87 (https://forum.webostv.developer.lge.com/t/failed-to-load-module-script-error-on-webos-5-lg-tvs/2351), "webOS 9.1, Chrome 108" (SolidTV post), "webOS 25 (10.3.0-2502)" = Chromium 120 (alpha-blending thread), webOS 11.2.0 = Chrome 132 (thread above). So 7.x = webOS 22, 9.x = 24, 10.x = 25, 11.x = 26; 8.x = 23 is inferred, not seen. "Read the webOS version" must use this mapping, or better, log `navigator.userAgent` on the Pi.

### V2. Feature matrix: confirmed

- Re-derived from caniuse `fulldata-json/data-2.0.json` (https://github.com/Fyrd/caniuse): grid 57, flex gap 84, `:has` 105, container queries 105 partial / 106 full, nesting 112 partial / 120, backdrop-filter 76, async functions 55, ES modules 61, dynamic import 63, ResizeObserver 64, AbortController 66, AVIF 85, WebP 32, custom properties 49, IntersectionObserver 51 partial / 58 full, sticky 56 partial / 91 full, cascade layers 99, subgrid 117, lazy loading 77.
- From MDN browser-compat-data (https://github.com/mdn/browser-compat-data): `aspect-ratio` 88, optional chaining 80, nullish coalescing 80, `import.meta` 64, `import.meta.resolve` 105.
- No correction. The report's own caveat stands: this is desktop Chrome data.

### V3. Build tooling: facts confirmed, recommended settings are wrong

Confirmed:
- Vite 8 (docs show v8.4.2; npm latest 8.4.5, 2026-12-21): default target Chrome 111 / Edge 111 / Firefox 114 / Safari 16.4; lowest target `es2015`; with a lowered target it still needs Chrome 64+ for native ESM dynamic import and `import.meta`; "Vite only handles syntax transforms and does not cover polyfills". https://vite.dev/guide/build
- Tailwind v4 "core functionality ... depends on" Chrome 111, Safari 16.4, Firefox 128. https://tailwindcss.com/docs/compatibility (npm also carries a `v3-lts` tag at 3.4.19, not evaluated here.)
- `@vitejs/plugin-legacy` 8.2.7 (2026-12-22), peer `vite ^8`.

Wrong in the Recommendation ("`build.target: ['chrome64']`, `build.cssTarget: 'chrome53'`" together with plugin-legacy; "22+ means drop the legacy bundle"; "es-check ES2018 on the modern chunks"; `modernPolyfills` for Chromium 64-87). Evidence is the plugin's own README and shipped code, https://unpkg.com/@vitejs/plugin-legacy@8.2.7/README.md and https://unpkg.com/@vitejs/plugin-legacy@8.2.7/dist/index.js:
- The plugin overwrites `build.target`. With legacy chunks on it sets `config.build.target` to its modern targets (`es2020, edge105, firefox106, chrome105, safari16.4, ios16.4`) and logs "plugin-legacy overrode 'build.target'". The README says of `modernTargets`: "The value set here will override the `build.target` option", default `chrome>=105`. The 8.0.1 README the report cited says the same.
- It also overwrites `build.cssTarget` with the legacy `targets` list and warns if you set it.
- Which bundle a browser runs is decided by a hard-coded runtime probe: dynamic import, async generators and `import.meta.resolve` (Chrome 105). README: "Modern bundle is downloaded in all ESM browsers" and "Modern bundle throws an error in browsers without those features support".
- Consequence: with the plugin on, webOS 4.x (Chromium 53) runs the SystemJS bundle through `nomodule`, and webOS 5.x, 6.x, 22 and 23 (Chromium 68-94) first download the modern bundle, fail the probe, then load the SystemJS bundle. Only webOS 24+ (Chromium 108+) runs modern chunks. No documented configuration makes Chromium 64-104 run modern chunks while 53 runs legacy ones; the README says `modernTargets` "should not be set unless `renderLegacyChunks` is set to `false`", and the probe is fixed in the code.
- The plugin acts only on `vite build` (`env.command === "build"` in the code). For development Vite "sets esnext as the transform target" and its injected runtime uses features that were Baseline Newly Available as of 2026-01-01 (https://vite.dev/guide/). So the dev server cannot be expected to run on any TV engine in the table. On-TV iteration needs `vite build --watch` plus a static server, not the dev server.

"Neither tool down-levels missing CSS features" is only partly right:
- In Vite 8 the default CSS minifier is Lightning CSS and `build.cssTarget` feeds it. https://vite.dev/config/build-options
- Lightning CSS lowers syntax for the targets: nesting, colour functions and `color-mix()` with known inputs, `light-dark()`, media-query range syntax, logical properties, some `:is()`/`:not()` forms, shorthands. https://lightningcss.dev/transpilation.html
- It does not invent layout features. Flex `gap`, grid, `aspect-ratio`, `:has()`, container queries and `backdrop-filter` still have to be avoided by hand. The page does not list them at all.
- So nested CSS is safe in production builds; the hand-written floor is about layout and selectors, not syntax sugar.

Replacement build ladder for the TV entry (my recommendation, derived from the above; untested):

| TV engine | Setting |
|---|---|
| Unknown, or webOS 4.x (Chromium 53) | `legacy({ targets: ['chrome >= 53'], renderModernChunks: false, additionalLegacyPolyfills: [...] })`. One SystemJS bundle for every TV, no double download. Do not set `build.target` or `build.cssTarget`. `es-check es2016` on the output. |
| webOS 5.x-23 (Chromium 68-94) | No plugin-legacy. `build.target: 'chrome68'` (or the real engine), `build.cssTarget` the same, plus hand-picked core-js imports for the built-in gaps in 1.2. Works only when served over HTTP, because this is module output and module scripts fail from `file://` (V4). |
| webOS 24 (Chromium 108) | No plugin. `build.target: 'chrome108'` explicitly, because Vite's default (111) is above it. |
| webOS 25+ (Chromium 120+) | Vite defaults. Tailwind v4 becomes possible. |

`renderModernChunks: false` is also the fix users reported working for packaged webOS apps (jonybekov, 2025-02-05, in https://forum.webostv.developer.lge.com/t/failed-to-load-module-script-error-on-webos-5-lg-tvs/2351).

### V4. file:// and the hosted shell: partly

Confirmed:
- Module scripts fail in packaged apps. Thread 28351 (2026-08-20) is an emulator report (webOS 6 emulator, Vite + Blits), with the reply "you must serve the html file through a server ... Please try again in a hosted web app" from narae0.kim, whose role the page does not label. https://forum.webostv.developer.lge.com/t/module-script-loads-blocked-under-file-origin-for-installed-webos-app-no-cors-workaround-found/28351. The older thread (https://forum.webostv.developer.lge.com/t/failed-to-load-module-script-error-on-webos-5-lg-tvs/2351) shows the same on real TVs (43UQ75006LF webOS 7.2.0 / Chromium 87; 55UN73506LB webOS 5.4.2 / Chromium 68) with the same answer in 2023 and 2024.
- jellyfin-webos is "a small wrapper around the web interface provided by the server". https://github.com/jellyfin/jellyfin-webos. Its shell loads the server UI in an iframe (`#contentFrame`), injects `window.AppInfo`, `window.DeviceInfo`, `js/webOS.js` and CSS into the iframe document, and receives `postMessage` back (`AppHost.exit` calls `webOS.platformBack()`). It is not a top-level redirect. https://raw.githubusercontent.com/jellyfin/jellyfin-webos/master/frontend/js/index.js
- Service Workers, Push, Notifications, Screen Wake Lock, async Clipboard, Web Crypto and the Storage API are on MDN's secure-context-only list. https://developer.mozilla.org/en-US/docs/Web/Security/Secure_Contexts/features_restricted_to_secure_contexts. That page does not itself define which origins are secure; the premise that `http://<LAN address>` is not a secure context was not re-sourced in this pass (it is standard browser behaviour, and untested on webOS).

Corrections:
- "Cannot load ES modules" is not a reason that forces hosting. Classic scripts load fine from `file://`, and the legacy-only build is the documented workaround (V3). Hosting is chosen for instant updates and one deployment, which is a good reason, but a packaged legacy-only build inside the IPK is a real alternative and a fallback.
- LG's hosted model is a local `index.html` that redirects (meta refresh or `location.href`); LG notes "its performance depends on the quality of the connection". https://webostv.developer.lge.com/develop/getting-started/web-app-types
- Hosted-shell failure modes the report did not cover:
  - No API reports a failed redirect: "There is currently no API provided for this" (2024-09-05). https://forum.webostv.developer.lge.com/t/handle-errors-during-redirection-and-page-load-for-hosted-web-apps/9473. If the Pi is down or still booting when the voice assistant launches the app, the user gets a blank or system error page. The shell must probe the Pi first (XHR with a short timeout), show its own "connecting" screen, retry, and only then hand off.
  - On one China-region model (55NANO76CPA, webOS 6.5.3, Chromium 79) both `<iframe src>` to an external URL and top-level `window.location.href` are aborted (`net::ERR_ABORTED`) in a packaged web app; LG's only answer was "Please try again in a hosted web app" (2026-07-28). The poster says the same code works on HK devices. https://forum.webostv.developer.lge.com/t/webos-tv-webappmanager-blocks-external-url-navigation-in-packaged-web-app-on-cn-model/28268. Probably regional, but test hand-off on day one and keep the packaged fallback.
  - One user in the 2023-2024 thread reported that the hosted route still loaded no JS for a React + Vite build (Burslf, 2024-04); no resolution recorded.
- Still UNCONFIRMED after this pass: whether `webOSSystem` / `PalmServiceBridge` exist in a page reached by top-level redirect. LG's sample list has a "Hosted web app" sample (redirect only) and a separate "Luna Service" sample, and does not say the two combine. https://webostv.developer.lge.com/develop/samples. The jellyfin iframe-plus-bridge design avoids the question and is the proven shape.

### V5. SolidTV benchmark: numbers right, comparison not like-for-like

Re-read https://solidtv.dev/blog/why-react-tv-apps-are-slow.html (2026-10-16). The figures in the report match. Context the report left out:
- The "Chromium 108 quad-core set" is an LG 4K smart monitor on webOS 9.1. On it "Chrome rasterizes the HTML page at 3840x2160 while the WebGL canvas draws at 1080p". Forced to 4K, WebGL "dropped to 30 frames a second" with 56 ms response and 23 frames shown during a move against HTML's 18. No HTML run at 1080p is reported.
- An LG TV web app's graphics plane is 1920x1080 (V9), a quarter of the pixels of that HTML run. So the 173 ms / 18 fps DOM figure very likely overstates DOM cost on a TV of the same engine class. This strengthens the DOM recommendation; it does not weaken it.
- The HTML baseline was a hero row plus eight poster rows, flexbox, `transform` transitions, "written for this test and not tuned per device", 370 elements, with no virtualisation mentioned.
- The old-TV figures were taken with tracing on; the article says to compare the ratio there, not the milliseconds.
- Exact quote is "If you only support recent models, a carefully built DOM app can do well."

### V6. Framework status: confirmed

- Norigin: `-core` 4.2.1 (2026-11-17), `-react` 3.3.0 (2026-07-30, peer `react >=16.8.0`, depends on `-core ^4.1.0`), MIT. The original umbrella package `@noriginmedia/norigin-spatial-navigation` is also current: 3.4.0 (2026-10-23), depending on `-core ^4.2.0` and `-react ^3.3.0`. Either install route gives core 4.2.1. Core depends on `lodash-es`. https://registry.npmjs.org/@noriginmedia/norigin-spatial-navigation-core
- Enact: 5.4.2 changed "`core/platform` to support `safari` 16.6, `chrome` 119, and `firefox` 128 or later"; latest 5.7.1 (2026-12-16). https://github.com/enactjs/enact/releases. LG's per-release pinning table matches the report. https://webostv.developer.lge.com/develop/guides/enyo-enact-guide
- BBC LRUD: "archived by the owner on Jan 20, 2026", README says maintenance mode and points to LRUD Spatial. https://github.com/bbc/lrud
- js-spatial-navigation 1.0.1, 2017-06-24, MPL-2.0. solid-js 2.0.0 on 2026-11-17, latest 2.0.6; `vite-plugin-solid` 2.11.17 peers `solid-js ^1.7.2` (3.0 only on `next`); `@tanstack/solid-virtual` 3.14.4 peers `solid-js ^1.3.0`.
- Addition relevant to the escalation path: Solid 1.x is still published (`v1-latest` 1.9.21, 2026-12-12), `@solidtv/solid` 1.8.1 peers `solid-js "*"` and `@solidjs/router ^0.16.1`, and `@lightningtv/solid` is deprecated in its favour. Whether `@solidtv/solid` 1.8.1 runs on Solid 2 is not established; if the escalation is ever taken, pin Solid 1.9.x.

### V7. Key codes: table confirmed, channel keys not settled

- LG's Magic Remote guide re-read: arrows 37-40, OK 13, Back 461, Red/Green/Yellow/Blue 403-406 (labelled for the MR26GB remote), Play 415, Pause 19, Stop 413, FF 417, RW 412 on conventional remotes only; Channel +/- listed as not applicable. https://webostv.developer.lge.com/develop/guides/magic-remote
- The forum answer is as quoted: "Channel +/- keys are not available in webOS TV apps" (narae0.kim, 2025-01-03). https://forum.webostv.developer.lge.com/t/cannot-press-channel-up-down-to-trigger-an-event/18008
- A hint in the other direction, not proof: LG's Enact framework maps `pageUp: 33` and `pageDown: 34` (https://raw.githubusercontent.com/enactjs/enact/master/packages/core/keymap/index.js), handles them in its scrollers (https://raw.githubusercontent.com/enactjs/sandstone/master/useScroll/useEvent.js), and its changelog speaks of scrolling "via remote page up/down buttons" (https://raw.githubusercontent.com/enactjs/moonstone/master/CHANGELOG.md). 33/34 are also the ordinary keyboard PageUp/PageDown codes, and Enact is used for LG's own system apps, so this does not show that the channel rocker reaches third-party apps. That LG remotes have no dedicated page keys is my inference. I found no on-device log proving it either way.
- Correction: "not delivered at all" is LG's stated position and is unproven either way. Bind 33/34 to channel up/down as an optional accelerator, keep Up/Down in the player as the guaranteed path, and log raw `keydown` codes on the real TV in week one. jellyfin-web's key map adds one more real-device quirk: keyCode 19 (Pause) arrives with an empty `code` on webOS 6, so match on `keyCode`. https://raw.githubusercontent.com/jellyfin/jellyfin-web/master/src/scripts/keyboardNavigation.js

### V8. Pointer and Norigin API: confirmed

- `cursorStateChange` on `document`, `event.detail.visibility`, webOS 2.x+; overlays block pointer events and are detected with window `blur`/`focus`. https://webostv.developer.lge.com/develop/guides/system-ui-visibility
- `nextFocusResolver` and `measureChildrenLayout` are in the core 4.2.1 typings and in `useFocusable` of the React bindings 3.3.0. https://unpkg.com/@noriginmedia/norigin-spatial-navigation-core@4.2.1/dist/SpatialNavigation.d.ts and https://unpkg.com/@noriginmedia/norigin-spatial-navigation-react@3.3.0/dist/useFocusable.d.ts
- Version detail: `nextFocusResolver` arrived with react 3.2.1 / core 4.0.0 (2026-07-01); `measureChildrenLayout` with core 4.1.0 / react 3.3.0 (2026-07-30). https://github.com/NoriginMedia/Norigin-Spatial-Navigation/releases
- The Norigin README has no mention of mouse, pointer or hover, consistent with "no built-in pointer mode". https://raw.githubusercontent.com/NoriginMedia/Norigin-Spatial-Navigation/main/README.md
- Independent support for the one-focus-state rule: Oxagile's Magic Remote article (published 2026-03-10) says a cursor click must update logical focus and D-pad must resume from the element last touched by the cursor. https://www.oxagile.com/article/magic-remote-ux-webos/

### V9. Resolution and the video plane: confirmed

- FHD models: graphics 1280x720, video 1920x1080. UHD models: graphics 1920x1080, video 3840x2160. https://webostv.developer.lge.com/develop/specifications/app-resolution
- "webOS TV does not support UHD resolution for web apps." https://webostv.developer.lge.com/develop/references/appinfo-json
- FAQ: avoid "Properties that create offset, such as `border` `transform`" and "Properties that add transparency to elements, such as `opacity`" on the video area ("may result in launching Screensaver"); "Simultaneous use of two tags ... is not officially supported". https://webostv.developer.lge.com/faq. Note the stated consequence is screensaver detection, not broken transparency.
- The community media page is written with native (SDL/GL) examples; treat it as supporting the layer model only. https://www.webosbrew.org/develop/guides/media-basics/

### V10. Translucent overlays on webOS 25: confirmed for canvas only

- Thread re-read: one developer, 2D canvas over `<video>`, packaged app, several models including OLED55C54LA on webOS 25 (10.3.0-2502, Chromium 120); translucent content looks more transparent once playback starts; last reply 2026-06-05 ("the video area becomes transparent and the video is rendered on a separate layer ... Please try adding a background area"); no fix. https://forum.webostv.developer.lge.com/t/alpha-blending-of-canvas-on-top-of-video-looks-wrong/28222
- The thread tests no DOM or CSS overlay. "Semi-transparent content is blended wrongly" should read "semi-transparent canvas content"; whether an `rgba()` scrim on a `div` is affected is unknown. The report's handling (test a scrim in week one, fall back to opaque panels) is the right response and needs no change.
- The other forum thread with "transparent overlays" in its title (28561, 2026-11-12) appears from its search blurb to be about drawing over an HDMI input; I read the blurb only, not the thread.
- The Six Colors source was not re-opened; by its title it concerns tvOS, not webOS.

### V11. Performance guidance: confirmed

- LG's guide index has no performance or memory guide. https://webostv.developer.lge.com/develop/guides
- Samsung's page exists (undated, footer copyright 2026) and says what the report quotes: 1920x1080x4 = about 8.3 MB, 4K about 33 MB, layers cost width x height x 4, virtualise beyond about 100 items, example buffer of 5, background apps killed first, pause / remove `src` / `load()` to release video. https://developer.samsung.com/smarttv/develop/guides/web-app-memory-optimization-guide.html
- web.dev quotes verified in both articles. https://web.dev/articles/stick-to-compositor-only-properties-and-manage-layer-count and https://web.dev/articles/animations-guide
- Not re-opened: the Amazon Vega page (that sub-claim is unverified in this pass).
- Addition: LG does publish measuring tools, a Resource Monitor and Beanviser (CPU and memory per app, developer-mode apps only) (snippet: https://webostv.developer.lge.com/develop/tools/resource-monitor-dev-guide and https://webostv.developer.lge.com/develop/tools/beanviser-introduction). Use them for the week-one measurement.

### V12. jellyfin-web precedent: confirmed

- `layoutManager` sets `layout-<mode>` on `document.documentElement`, auto-detects TV from `browser.tv`, emits `modechange`. It also has a "modern" mode that applies only to mobile and desktop; TV stays on the older layout. That supports "shared core, separate shells". https://raw.githubusercontent.com/jellyfin/jellyfin-web/master/src/components/layoutManager.js
- package.json: 13.0.0, React 18.3.1, webpack 5.112.2, `@babel/preset-env`, core-js 3.51.0, `intersection-observer`, `resize-observer-polyfill`, `whatwg-fetch`, `abortcontroller-polyfill`; browserslist includes "Chrome 27", "Chrome 38", "Chrome 47", "Chrome 53", "Chrome 56", "Chrome 63"; `es-check` 9.8.1. https://raw.githubusercontent.com/jellyfin/jellyfin-web/master/package.json
- Moonfin's 2.0.0 note gives the reasons quoted for leaving vanilla JS for Enact. https://newreleases.io/project/github/Moonfin-Client/webOS/release/2.0.0

### React 19 on the floor engine (the report's open item)

Still untested on a device, but less risky than the report implies. The published `react-dom@19.3.1` production client bundle (https://unpkg.com/react-dom@19.3.1/cjs/react-dom-client.production.js) contains no `?.` or `??`, and feature-detects `queueMicrotask`, `reportError` and `AbortController` with built-in fallbacks. Nothing I found in that one file obviously requires more than Chromium 53 provides natively. The `react` and `scheduler` packages were not inspected. Keep the 18.3.1 pin as the fallback and settle it with the first on-TV build.

### What changes in the recommendation

1. Replace the TV build settings with the ladder in V3. Until the engine is known: plugin-legacy with `renderModernChunks: false`, no `build.target`, no `build.cssTarget`. The line "22+ means drop the legacy bundle" becomes "5.x-23 means drop the plugin and set `build.target` to the real engine; 24 means `chrome108`; 25+ means defaults".
2. Test on the TV with `vite build --watch` output, never the dev server.
3. Shell: follow the jellyfin shape (local page, iframe, small `postMessage` bridge). Add a reachability probe with retry and a visible connecting state before hand-off. Keep a packaged legacy-only build as the fallback if hand-off is blocked or too slow.
4. First action is still "identify the engine", but by logging the User-Agent, and with the expectation that a 2022+ set with updates may be far above its factory engine.
5. Bind keyCodes 33/34 as optional channel up/down and log real key codes on the TV.
6. Treat the Solid/WebGL escalation as less likely than the report suggests on any TV with Chromium 108+: the only number against the DOM there was measured at four times the pixel count a TV app renders.
7. Performance rules 1-14 stand. Rule 6's CSS floor is about layout features and selectors; nesting and modern colour syntax are lowered by the build.

### Missed by the report

- plugin-legacy 8.x overriding `build.target` and `build.cssTarget`, the Chrome 105 probe, and the double download on webOS 5-23.
- The Vite dev server being unusable on old TV engines.
- Lightning CSS as Vite 8's default minifier lowering CSS syntax.
- Internal webOS version numbers (7.x, 9.x, 10.x, 11.x) versus marketing names (22, 24, 25, 26).
- Evidence that platform upgrades bring a newer Chromium.
- No error API for a failed hosted redirect; behaviour when the Pi is unreachable at app launch.
- The regional case where external navigation from a packaged shell is aborted.
- A packaged legacy-only bundle as a fallback delivery path.
- LG's Resource Monitor and Beanviser.
- The resolution mismatch and the unvirtualised baseline in the SolidTV benchmark.
- Mixed content: the provider is plain HTTP, so an HTTPS-served app page would turn every stream and stream-related request into mixed content unless the Pi proxies them. Serving the UI over plain HTTP avoids that, at the cost of the secure-context APIs already listed. (Reasoned from the platform rules; not tested on a TV.)
