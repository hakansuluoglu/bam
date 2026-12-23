# webOS playback: what an LG webOS TV web app can play, and how to make it stall-free

Research date: 2026-12-23. Web sources only; nothing here was tested on a TV by me. Where a
claim rests on someone else's on-device test, that is said. "UNCONFIRMED" marks what no source
I opened settles. Page summaries of LG's spec tables were produced by a fetch tool; re-read the
linked LG page before hard-coding a number.

## Short version

- **The native `<video>` pipeline is the capable one.** It is a hardware GStreamer pipeline that
  LG documents as playing `.ts`, `.mkv`, `.mp4`, `.avi` with H.264 (1080p60 L4.2 on every model),
  HEVC Main/Main10 2160p60 L5.1 on UHD models, and AAC / AC-3 / E-AC-3 / MPEG-1 Layer II / MP3
  audio, on every version from webOS 4.0 to 26. The measured provider sample (H.264 High@L4.2
  1080p50 + AAC-LC in MPEG-TS over HTTP) is inside that envelope on every supported TV.
- **MSE exists from webOS 3 and feeds the same hardware decoders**, so mpegts.js / hls.js / Shaka
  work, but at a memory and CPU cost, with a hard problem on webOS 4.x (GC stalls), and with a
  ceiling below native (4K Dolby Vision + Atmos is native-only).
- **The biggest single risk for this project is specific and documented:** on **webOS 26** the
  native pipeline opens one or two extra HTTP connections to a raw-TS URL to read its duration.
  A provider with `max_connections = 1` (ours) kills the stream after 1-3 s. The fix is either
  `mediaTransportType: "PLEX"` in `mediaOption`, or a relay that answers the extra requests
  without opening a second upstream connection. A 2023 C3, a 2024 C4 and a 2025 C5 have all been
  reported on webOS 26 firmware, so model year does not protect against this.
- **Recommendation:** always play through a relay on the Pi (one upstream connection, fan-out,
  transparent upstream reconnect); native `<video>` first; mpegts.js-over-MSE as an automatic
  fallback (never on webOS 4.x); server-side remux/transcode last. Details in "Recommendation".

---

## 1. Native `<video>` pipeline

### 1.1 Containers and codecs LG documents (per version)

Source pages (LG, official): webOS TV
[4.0](https://webostv.developer.lge.com/develop/specifications/video-audio-40),
[4.5](https://webostv.developer.lge.com/develop/specifications/video-audio-45),
[5.0](https://webostv.developer.lge.com/develop/specifications/video-audio-50),
[6.0](https://webostv.developer.lge.com/develop/specifications/video-audio-60),
[22](https://webostv.developer.lge.com/develop/specifications/video-audio-220),
[23](https://webostv.developer.lge.com/develop/specifications/video-audio-230),
[24](https://webostv.developer.lge.com/develop/specifications/video-audio-240),
[25](https://webostv.developer.lge.com/develop/specifications/video-audio-250),
[26](https://webostv.developer.lge.com/develop/specifications/video-audio-260).

Video limits (identical on 4.5 through 26 unless noted):

| Tier | Codec | Max | Profile@Level | Max bitrate | Models |
|---|---|---|---|---|---|
| FHD | H.264 | 1920x1080 @ 60p | BP/MP/HP @ L4.2 | 40 Mbps | all |
| FHD | HEVC | 1920x1080 @ 60p | Main/Main10 @ L4.1 | 40 Mbps | all |
| UHD | H.264 | 3840x2160 @ 30p ("some UHD models" also 60p) | BP/MP/HP @ L5.1 | 50 Mbps | UHD |
| UHD | HEVC | 3840x2160 @ 60p | Main/Main10 @ L5.1 | 60 Mbps | UHD |
| UHD | VP9, AV1 | 3840x2160 @ 60p | not listed | 50 Mbps | UHD, webOS 5.0+ |
| 8K | HEVC | 7680x4320 @ 60p | Main/Main10 @ L6.1 | 100 Mbps | 8K, webOS 5.0+ |

- The 4.0 page lists UHD H.264 at 60p; 4.5 and later list 30p plus the "some models 60p" note.
  Treat **H.264 2160p50/60 as model-dependent** and HEVC 2160p50/60 as the safe 4K format.
- For 3840x2160 / 4096x2160 every version's page restricts the supported combination to
  **H.264 or HEVC in `.mkv`, `.mp4` or `.ts` with Dolby Digital, Dolby Digital Plus or AAC audio**.
  A UHD channel with MP2 or DTS audio is outside the documented envelope.
- H.264 High 10 is not listed, and jellyfin-web explicitly excludes it on webOS ("tests are
  passing ... but playback is failing")
  ([browserDeviceProfile.js](https://github.com/jellyfin/jellyfin-web/blob/master/src/scripts/browserDeviceProfile.js), file last changed 2026-12-03).
- Interlaced H.264: jellyfin-web does **not** add its "IsInterlaced != true" restriction on webOS
  (same file), i.e. it lets the native pipeline deinterlace. Relevant if "RAW" channels turn out
  to be 1080i. Over MSE this is UNCONFIRMED.

Container to audio (what matters for us):

| Container | Video | Audio, all versions | Version differences |
|---|---|---|---|
| `.ts` `.trp` `.tp` `.mts` | H.264, MPEG-2, HEVC | **MPEG-1 Layer I/II**, MP3, Dolby Digital, Dolby Digital Plus, AAC, PCM, AC-4 | DTS / DTS-HD / DTS:X added on 23+ ("specific models only") |
| `.mkv` | MPEG-2, MPEG-4, H.264, VP8, VP9, HEVC (+AV1 from 5.0) | Dolby Digital, DD+, AAC, PCM, MPEG-1 L I/II, MP3 | DTS listed on 4.x-22 pages and (model-specific) on 23+; Opus from 24 |
| `.mp4` `.m4v` `.mov` | H.264, MPEG-4, HEVC (+AV1 from 5.0) | Dolby Digital, DD+, AAC, MP3, AC-4 (some models) | DTS (some models) from 23; no MPEG-1 Layer II |
| `.avi` | Xvid (no 3-warp GMC), H.264, Motion JPEG, MPEG-4 | MPEG-1 L I/II, MP3, Dolby Digital, LPCM, ADPCM | DTS on 4.0/4.5 only |

- **MP2 (MPEG-1 Layer II) in TS is documented as supported on every version 4.0-26.** This is the
  main codec argument for native over MSE on DVB-origin channels.
- **DTS is the trap.** LG's pages list DTS for `.mkv` on 5.0/6.0/22, but jellyfin-web hard-codes
  the opposite from field experience: "DTS audio is not supported by ... LG TV 2020-2022 (webOS
  5.0, 6.0 and 22) models" and returns `false` for `web0sVersion >= 5 && < 23`
  ([same file](https://github.com/jellyfin/jellyfin-web/blob/master/src/scripts/browserDeviceProfile.js)).
  I trust jellyfin (field-tested by many users) over the LG table. On 23+ DTS is "specific models
  only". Plan: treat DTS (and TrueHD) as "needs server-side audio transcode" unless a probe says
  otherwise.
- AAC Main profile is "not supported" on every version's page; AAC-LC (our sample) is fine.
- GMC / Qpel MPEG-4 ASP streams are unsupported on every version (old `.avi` rips may fail).
- **Subtitles: only external WebVTT is officially supported.** LG staff, 2023-04-03: "Currently,
  only an external subtitle in the form of .vtt (WebVTT) is officially supported."
  ([forum](https://forum.webostv.developer.lge.com/t/how-to-add-subtitle-in-webos-tv/2552)).

### 1.2 Raw MPEG-TS over HTTP as an endless live stream

- Supported in practice on webOS 4.0+ through the native pipeline with
  `<source src=... type="video/mp2t">`. The Apache-2.0 app
  [lennylxx/webos-iptv-player](https://github.com/lennylxx/webos-iptv-player) (v1.20.0,
  2026-12-12, minimum webOS 4.0) plays "Live and VOD MPEG-TS (`.ts` URLs, a cached or probed
  `video/mp2t` route, or an Xtream `ts` output) ... on the TV's native pipeline"
  ([docs/mpeg-ts.md](https://github.com/lennylxx/webos-iptv-player/blob/main/docs/mpeg-ts.md)).
  jellyfin-web's `testCanPlayTs()` returns true for webOS and adds HEVC in TS for webOS
  ([source](https://github.com/jellyfin/jellyfin-web/blob/master/src/scripts/browserDeviceProfile.js)).
- LG's streaming page does not list "raw TS over HTTP" as a streaming protocol (it lists
  HTTP/HTTPS progressive and HLS); TS appears only as a file container
  ([Streaming Protocol and DRM](https://webostv.developer.lge.com/develop/specifications/streaming-protocol-drm)).
  So live TS is de facto, not contractually, supported. HTTP/2 only from webOS 5.0; HTTP/3 never.
- **webOS 26 regression (load-bearing).** See section 4.1.
- Behaviour of TS by server shape on webOS 26 (on-device, same doc): chunked with no
  Content-Length gives `duration = Infinity` and no seeking (correct for live); a finite TS needs
  both Range and Content-Length to seek.

### 1.3 HLS

([Streaming Protocol and DRM](https://webostv.developer.lge.com/develop/specifications/streaming-protocol-drm), LG official)

| webOS | HLS protocol version |
|---|---|
| 4.0, 4.5 | 5 |
| 5.0 through 26 | 7 |

- Not supported on any version: `EXT-X-PROGRAM-DATE-TIME`, `EXT-X-DATERANGE`,
  `EXT-X-I-FRAMES-ONLY`, `EXT-X-I-FRAME-STREAM-INF`, `EXT-X-SESSION-DATA`,
  `EXT-X-INDEPENDENT-SEGMENTS`, `EXT-X-DISCONTINUITY-SEQUENCE`, `EXT-X-ALLOW-CACHE`.
- `EXT-X-DISCONTINUITY`: **only PTS discontinuities**, webOS 4.0+. Codec, container and PID
  changes across a discontinuity are not supported.
- "Audio and video segment durations should match"; playback rates other than 1.0 and fast
  forward/reverse are unsupported; live seek is supported (3.0+).
- TS segments with H.264 or HEVC: yes (jellyfin-web pushes `hevc` into its HLS-in-TS list for
  webOS). **fMP4 segments: yes from webOS 3.5** (`canPlayNativeHlsInFmp4()` returns true for
  `web0sVersion >= 3.5`), and jellyfin lists HEVC and AV1 for HLS-fMP4 on webOS
  ([source](https://github.com/jellyfin/jellyfin-web/blob/master/src/scripts/browserDeviceProfile.js)).
- AC-3 / E-AC-3 in HLS: jellyfin-web returns true for webOS unconditionally (same file).
- 4K Dolby Vision profile 5 + Atmos HLS (fMP4, 2160p59.94) plays natively on a 2025 C5
  (webOS 25, Chromium 120), confirmed on-device
  ([native-vs-hls.js.md](https://github.com/lennylxx/webos-iptv-player/blob/main/docs/native-vs-hls.js.md)).
- A mixed-codec ABR ladder (H.264 SDR to HEVC DV) fails natively with `MEDIA_ERR_DECODE`; single
  codec ladders are fine (same doc). IPTV channels are single-codec.

### 1.4 MKV / MP4 / AVI as progressive files

- All three are in LG's tables on every version (section 1.1). jellyfin-web direct-plays `mkv`,
  `mp4`, `avi`, `ts`, `m2ts`, `mpg`, `mov`, `asf/wmv` on webOS.
- Seeking needs HTTP Range + Content-Length from the server (section 1.2 table; same pipeline).
- jellyfin-web uses `preload="auto"` on webOS: "in webOS, setting preload auto allows resuming
  videos" ([htmlVideoPlayer/plugin.js](https://github.com/jellyfin/jellyfin-web/blob/master/src/plugins/htmlVideoPlayer/plugin.js)).
- `playbackRate` has no effect; `luna://com.webos.media/setPlayRate` changes speed for file
  formats (MP4/MKV) only, not HLS/DASH/live
  ([unsupported-features.md](https://github.com/lennylxx/webos-iptv-player/blob/main/docs/unsupported-features.md)).
- Only one media element may be active: "Simultaneous use of two `<video>` tags ... is not
  officially supported" ([LG FAQ](https://webostv.developer.lge.com/faq/can-i-use-two-video-tags-at-the-same-time)).
  No preview-while-playing, no pre-buffering the next channel in a second element.

### 1.5 HDR10 / HLG / Dolby Vision

LG's AV-format pages say nothing about HDR on any version. Evidence is from apps:

- HDR10 and HLG: jellyfin-web treats every webOS version as HDR10-capable and plays HDR10+ as
  HDR10 ([source](https://github.com/jellyfin/jellyfin-web/blob/master/src/scripts/browserDeviceProfile.js)).
  lennylxx confirms HDR10/HLG on both native and MSE on webOS 25.
- Dolby Vision: LG staff, 2022-12-19: supported profile IDs are "5, 6, 8, 9 and 10", in MPEG-2 TS
  (DOVI descriptor in PMT) and ISOBMFF (`dvcC`/`dvvC`/`dvwC`)
  ([forum](https://forum.webostv.developer.lge.com/t/1358)). **DV in MKV**: jellyfin allows it only
  on webOS 25+ ("On WebOS 24 and lower, only mp4 and ts containers are allowed"); on older
  versions DV-in-MKV shows a pink/green tint (same forum thread, 2024-01-07).
- Profile 7 (UHD Blu-ray remux): plays natively as the HDR10 base layer only; over MSE it is
  broken (black flashes, pink tint), on-device on webOS 25
  ([native-vs-hls.js.md](https://github.com/lennylxx/webos-iptv-player/blob/main/docs/native-vs-hls.js.md)).
- `canPlayType` / `isTypeSupported` lie on webOS (Opus, DV profiles 7 and 8 per the two sources
  above). Do not build the capability model on them; use a version table plus a server-side probe.
- Frame-rate matching is automatic: on a 2025 OLED (webOS 25) the TV drove the panel at exactly
  23.976 / 24 / 25 / 29.97 / 50 / 59.94 for both native and MSE playback
  ([unsupported-features.md](https://github.com/lennylxx/webos-iptv-player/blob/main/docs/unsupported-features.md)).
  50 fps channels need no app-side handling.

### 1.6 Multiple audio tracks and embedded subtitles

- `video.audioTracks` works: jellyfin-web enables secondary-audio switching for
  `web0sVersion >= 4.0`. On webOS 25 (on-device) `audioTracks[i].enabled = true` maps to the
  pipeline's `selectTrack`; tracks arrive late via `addtrack` with **empty `label`/`language`**;
  the switch lags by a few seconds while buffered audio drains. Do **not** call
  `luna://com.webos.media/selectTrack` directly: it accepts out-of-range indices and kills the
  stream with a decode error
  ([audio-track-selection.md](https://github.com/lennylxx/webos-iptv-player/blob/main/docs/audio-track-selection.md)).
  Because labels are empty, track names must come from the server (ffprobe on the Pi, or the
  Xtream `get_vod_info` response).
- HLS-specific bug: webOS collapses HLS audio renditions that share a `LANGUAGE` into one track
  (unpatched GStreamer `hlsdemux2`, webOS ships GStreamer 1.24.0 on webOS 25; same doc).
- Embedded subtitles: officially unsupported (1.1). In practice in-container subtitle streams of
  progressive MP4/MKV surface as `video.textTracks` on newer TVs
  ([vod-subtitles.md](https://github.com/lennylxx/webos-iptv-player/blob/main/docs/vod-subtitles.md));
  which versions is UNCONFIRMED (an open PR "Read text subtitles muxed into MKV movies",
  2026-12-22, and a closed bug "VOD subtitles are not displayed on LG C1" show it is not
  reliable). jellyfin-web never uses native track rendering on webOS for non-embedded delivery.
  Reliable path: extract to WebVTT on the server and feed cues through a track created with
  `video.addTextTrack()` (works on old webOS where an empty DOM `<track>` may not paint).
- `requestVideoFrameCallback` exists on Chromium 87+ webOS but never fires on the hardware video
  plane (same doc). Do not sync overlays with it.

---

## 2. MSE on webOS

### 2.1 What is there

- MSE: webOS 3.x (2013 editor's draft), 4.x (Oct 2016 Proposed Recommendation), 5.0 through 26
  (Nov 2016 Recommendation)
  ([Streaming Protocol and DRM](https://webostv.developer.lge.com/develop/specifications/streaming-protocol-drm)).
- MSE is not software decode: "MSE ... inside Blink (`libcbe`) ... still hands compressed frames
  to the same hardware decoders" (on-device, webOS 25,
  [native-vs-hls.js.md](https://github.com/lennylxx/webos-iptv-player/blob/main/docs/native-vs-hls.js.md)).
- Codecs over MSE confirmed by on-device reports: H.264; 4K HEVC SDR; HDR10/HLG; E-AC-3 (`ec-3`);
  DV profile 5 up to 1080p (webOS 25, same doc). 4K50 HEVC + AAC via Shaka and via mpegts.js on a
  webOS 6.5.3 UP7690 (Chromium 79), reported smooth
  ([issue #96](https://github.com/lennylxx/webos-iptv-player/issues/96), 2026-10-27). 4K HEVC 50 fps
  via mpegts.js on a webOS 26 C5 with 0 dropped frames
  ([PR #124](https://github.com/lennylxx/webos-iptv-player/pull/124), 2026-12-03).
- Not over MSE: 4K Dolby Vision + Atmos (`MediaCapabilities.decodingInfo()` returns
  `supported:false`, so hls.js drops the level); DV in general was failing with
  `bufferAppendError` on an LG C1 in 2024
  ([hls.js #6103](https://github.com/video-dev/hls.js/issues/6103)); in-band TS captions and DVB
  subtitles (native compositor only).
- A per-version table of `MediaSource.isTypeSupported('video/mp4; codecs="hvc1..."')` for webOS
  4/5/22/23/24 does not exist in any source I found: HEVC-over-MSE on those versions is
  UNCONFIRMED (confirmed only on 6.5, 25, 26).

### 2.2 Memory and CPU

- LG staff guidance for web apps, 2024-02-16: "We recommend less than 250MB"
  ([forum](https://forum.webostv.developer.lge.com/t/this-app-will-now-restart-to-free-up-memory/5605)).
  Exceeding what the TV can spare ends in the system dialog "This app will now restart to free up
  more memory". No published hard per-app limit (UNCONFIRMED).
- Measured on a 1.3 GB webOS 6.5 TV at 4K: mpegts.js about 250 MB, Shaka 340-450 MB; Shaka at
  about 400 MB got the app killed until buffers were cut to 20 s ahead / 10 s behind. Main-thread
  transmuxing pinned the renderer near 100% CPU and stuttered even at 1080p; it must run in a
  worker ([issue #96](https://github.com/lennylxx/webos-iptv-player/issues/96),
  [fork design notes](https://github.com/jjwils/webos-iptv-player/blob/main/docs/shaka-live-player.md)).
- At 1080p on webOS 25: native about 10% system CPU and 2.9 MB JS heap; hls.js about 14% and
  26 MB ([native-vs-hls.js.md](https://github.com/lennylxx/webos-iptv-player/blob/main/docs/native-vs-hls.js.md)).
- **webOS 4.x: MSE is unusable for long sessions.** With a `MediaSource` attached to a `<video>`
  the engine runs a major GC every 5 s; after an hour "blocked by GC for 4.8s every 5s". It
  reproduces with no library at all, on hls.js, dash.js and Shaka; Shaka closed it as a webOS 4
  platform issue; LG gave no fix
  ([forum, 2024-06-27](https://forum.webostv.developer.lge.com/t/poor-mse-performance-on-webos-4/7852)).
  A second report (2026-07-21, OLED55B8, SDK 4.4.0): Shaka DASH freezes every 15-30 s with a
  0.5 s backward jump; LG staff: "we support HTML5 MSE/EME, not DASH ... in most cases, we cannot
  help you"
  ([forum](https://forum.webostv.developer.lge.com/t/video-stuttering-on-webos-4-x/28288)).

### 2.3 The libraries

| Library | Version checked | TS codecs it can transmux | webOS status |
|---|---|---|---|
| [mpegts.js](https://github.com/xqq/mpegts.js) (Apache-2.0) | 1.8.2 (package.json on master) | H.264, H.265, AAC (ADTS/LOAS), MPEG audio (stream types 0x03/0x04, handled by its MP3 parser), ATSC AC-3 (0x81), ATSC E-AC-3 (0x87), Opus, AV1. No mpeg2video. | Not an official target. Used in production on webOS by TiviBro (patched 1.8.0) and reported "flawless" for live `.ts` IPTV ([issue #169](https://github.com/xqq/mpegts.js/issues/169), 2024-02-21). |
| [hls.js](https://github.com/video-dev/hls.js) (Apache-2.0) | master README | H.264, HEVC and AC-3 (full build only, not `light`), AAC, MPEG audio; **E-AC-3 in TS is rejected** ("Unsupported EC-3 in M2TS found") | webOS not on its compatibility list; has a `platform: webOS` issue label. Works on webOS 25 (lennylxx tests), bundled by TiviBro (1.5.20). |
| [Shaka Player](https://github.com/shaka-project/shaka-player) (Apache-2.0) | README on main | AAC, AC-3, E-AC-3, MP3, H.264, H.265 in TS | "expected to work but community-supported and untested". Worker needs a `Map.prototype.getOrInsertComputed` polyfill below Chrome 145 (fork notes above). |

- mpegts.js gaps that matter for DVB-origin streams: stock builds recognise **only ATSC** AC-3 /
  E-AC-3 signalling. DVB signalling (stream type 0x06 + descriptor 0x6a / 0x7a) plays **silently**
  until patched ([issue #96](https://github.com/lennylxx/webos-iptv-player/issues/96)). It takes
  the first audio PID only (no audio-track switching; the user asked the same in issue #169 with
  no answer). It cannot play MKV.
- **MPEG-1 Layer II over MSE is UNCONFIRMED.** Both demuxers parse Layer II frames (hls.js even
  carries a Chromium <= 87 workaround for Layer II at >= 224 kbps,
  [mpegaudio.ts](https://github.com/video-dev/hls.js/blob/master/src/demux/audio/mpegaudio.ts)),
  which implies Chromium decodes it, but no source confirms it on a webOS TV.
- mpegts.js config that matters ([docs/api.md](https://github.com/xqq/mpegts.js/blob/master/docs/api.md)):
  `isLive`, `enableWorker` (default false), `enableStashBuffer` (default true), `stashInitialSize`
  (384 KB), `liveBufferLatencyChasing` / `liveSync*` (default off), `lazyLoad` (default true; turn
  off for live), `autoCleanupSourceBuffer` (default **false**; must be true for long sessions) with
  `autoCleanupMaxBackwardDuration` 180 s / `autoCleanupMinBackwardDuration` 120 s defaults,
  `fixAudioTimestampGap` (true). `enableWorkerForMSE` needs Chrome with MSE-in-workers; not on old
  webOS.
- TiviBro's patch list is the best public record of what breaks when mpegts.js runs for hours on
  a TV ([PATCHES.md](https://github.com/ohmybahgosh/TiviBro/blob/main/app/vendor/PATCHES.md)):
  a Blob URL leaked per player instance (memory ran out after hours of zapping); `abort()` did
  not release the fetch on Chrome and Chromium 53 has no `AbortController`, so a stalled stream
  **kept the provider connection open and the reconnect needed a second one, refused by
  one-connection providers**; audio-timestamp jumps of hours overflowed the stack; several
  null-dereferences after destroy. It also needs `String.prototype.padStart` (Chromium 57) for
  HEVC on webOS 4 ([COMPATIBILITY.md](https://github.com/ohmybahgosh/TiviBro/blob/main/docs/COMPATIBILITY.md)).
- CORS: a packaged webOS app is not subject to CORS ("the WebView applies no CORS to the app",
  [http-header-playback.md](https://github.com/lennylxx/webos-iptv-player/blob/main/docs/http-header-playback.md)).
  A page **hosted** on the Pi is; the relay must then send `Access-Control-Allow-Origin` for the
  MSE path.

### 2.4 Who chooses what, and why

- **jellyfin-web / jellyfin-webos: native.** `enableHlsJsPlayer()` returns false for webOS: "The
  native players on these devices support seeking live streams, no need to use hls.js here"
  ([htmlMediaHelper.js](https://github.com/jellyfin/jellyfin-web/blob/master/src/components/htmlMediaHelper.js)).
- **lennylxx/webos-iptv-player: native** for TS, HLS, clear/PlayReady DASH and files; Shaka only
  for Widevine/ClearKey DASH. Reason: native is the only path to 4K DV + Atmos and in-band
  captions, at a third of the CPU delta and a ninth of the heap. Their own table concedes hls.js
  is "better on everything the app actually plays today (<=1080p live)": correct audio-rendition
  selection and exact subtitle sync. A PR to route TS through mpegts.js on webOS was **closed
  unmerged** on 2026-12-04 once the `PLEX` transport fixed the actual cause.
- **TiviBro: MSE by default** (mpegts.js and hls.js in a worker), native "TV player" only "where
  it is needed (Dolby Vision, codecs the browser refuses, servers that block the built-in
  path)". Reason given: the TV player "uses the least CPU but gives TiviBro no control over
  buffering" ([COMPATIBILITY.md](https://github.com/ohmybahgosh/TiviBro/blob/main/docs/COMPATIBILITY.md)).
- Commercial view (Dolby OptiView, formerly THEOplayer, page dated 2025-11-10): native playback
  is "extremely rudimentary", build on MSE/EME ([article](https://optiview.dolby.com/?p=19911)).
  That is about DASH/DRM/SSAI feature coverage, not about raw TS, and it is a vendor selling an
  MSE player.

The two open IPTV apps disagree. The disagreement is about buffer control versus codec reach, and
a server-side relay removes most of the buffer-control argument for MSE (section 4, Recommendation).

---

## 3. LG-specific knobs

### 3.1 `mediaOption` on `<source type>`

Official reference: [mediaOption Parameters](https://webostv.developer.lge.com/develop/guides/mediaoption-parameter).

```js
var opt = { mediaTransportType: "PLEX" };                       // or omit
var s = document.createElement("source");
s.src = url;
s.type = "video/mp2t;mediaOption=" + encodeURIComponent(JSON.stringify(opt));
video.appendChild(s); video.load();
```

- The JSON **must be URL-encoded; raw JSON is ignored**
  ([mpeg-ts.md](https://github.com/lennylxx/webos-iptv-player/blob/main/docs/mpeg-ts.md)). LG's own
  three guides use three different encoders (`encodeURI`, `escape`, `encodeURIComponent`);
  `encodeURIComponent` is what the working open-source code uses
  ([webos-media-option.ts](https://github.com/lennylxx/webos-iptv-player/blob/main/src/utils/webos-media-option.ts)).
- Documented fields: `mediaTransportType` (default `URI`; `HLS` is auto-selected for m3u8 MIME
  types), `option.mediaFormat.type` (`audio` | `video` | `video_only` | `audio_test`),
  `option.transmission.playTime.start` (ms; resume without the double preload, see
  [Resuming Media Quickly](https://webostv.developer.lge.com/develop/guides/resuming-media-with-mediaoption)),
  `option.adaptiveStreaming.{audioOnly, adaptiveResolution, seamlessPlay, maxWidth (default 1920),
  maxHeight (default 1080), bps.start}`, `option.drm.{type, clientId}`.
  There is **no documented buffer-size, latency or frame-rate field**.
- "mediaTransportType" is a JSON key inside `mediaOption`, not an attribute. Documented values
  are `URI` and `HLS`; values seen in working code: `MPEG-DASH`, `HLS`, `MSIIS`, `PLAYREADY`,
  `PLEX` (file above). `DLNA` also skips the webOS 26 duration read but `currentTime` never
  advances, so it is unusable.
- The documented defaults `maxWidth: 1920` / `maxHeight: 1080` suggest native adaptive HLS is
  capped at 1080p unless raised. Whether that cap is enforced on current firmware is UNCONFIRMED
  (lennylxx plays 4K DV HLS natively and its option type carries only `bps`). Cheap insurance:
  send `maxWidth: 3840, maxHeight: 2160` on HLS sources.

### 3.2 Undocumented buffer control (`option.bufferControl`), webOS 22 and earlier only

From firmware analysis by the lennylxx maintainer plus one on-device test
([issue #96](https://github.com/lennylxx/webos-iptv-player/issues/96), 2026-10-26/27):

- On webOS 6 the native **HLS** path (`AdaptivePipeline` in `libpf-1.0.so`) starts at 3 s
  buffered, rebuffers at 1 s, resumes at 5 s, and caps its download queue at 20 MiB (about 4 s at
  40 Mbps).
- Override: `{"option":{"bufferControl":{"preBufferTime":10,"bufferingMinTime":5,"bufferingMaxTime":20}}}`
  (seconds; `preBufferTime < 3` is reset to 3; keep `bufferingMinTime <= preBufferTime`; all
  three <= 30). On-device on webOS 6.5.3 the values were applied (`getPipelineState` showed them)
  and stopped the memory kill on a 4K50 stream, but playback was "better, still jerky".
- **No effect on webOS 23+**: from webOS 23 LG ships its own `adaptive-ng` demuxer that manages
  buffering itself (tested with no effect on webOS 25). Gate on Chromium major <= 87.
- This was analysed for HLS. Whether it does anything for raw TS under the `URI` transport is
  UNCONFIRMED.
- `option.lipsyncOffset` exists but shifts audio and video together, so it is useless for AV
  sync ([unsupported-features.md](https://github.com/lennylxx/webos-iptv-player/blob/main/docs/unsupported-features.md)).

### 3.3 Luna media service (`luna://com.webos.media`)

- The `<video>` element exposes a `mediaId` and an `onpipelinestarted` hook; with it a web app
  can reach `setPlayRate` (files only) and `selectTrack` (unsafe). `getActivePipelines` and
  `getPipelineState` are ACL-denied to ordinary apps
  ([audio-track-selection.md](https://github.com/lennylxx/webos-iptv-player/blob/main/docs/audio-track-selection.md)).
- An app can drive playback directly with `com.webos.media/load` instead of `<video>`. The only
  reason found to do so is sending custom HTTP headers (Referer, Cookie) that the page's pipeline
  overwrites ([http-header-playback.md](https://github.com/lennylxx/webos-iptv-player/blob/main/docs/http-header-playback.md)).
  We do not need this: a Pi relay sets any upstream header. It does not avoid the webOS 26
  duration read ("Media service (`com.webos.media/load`) makes them too").
- The public webOS OSE reference for `com.webos.media` documents `load`, `play`, `pause`, `seek`,
  `setPlayRate`, `subscribe` with `bufferingStart` / `bufferingEnd` / `bufferRange` events, and no
  buffer-size parameter ([webOS OSE docs](https://webosose.org/docs/reference/ls2-api/com-webos-media)).
  OSE is not webOS TV; treat as indicative only.

Net: on webOS 23+ there is no supported or working way to size the native buffer from the app.
Buffering policy has to live either in an MSE player or in the server.

---

## 4. Failure modes with long-running live TS, and proven workarounds

### 4.1 webOS 26: extra connections kill one-connection providers (confirmed, load-bearing)

- Mechanism (firmware analysis + on-device reproduction by the lennylxx maintainer; independently
  traced with a logging proxy by a PR author on an OLED77C5, firmware 43.21.96): right after the
  player's own GET, the native pipeline opens **one or two extra requests to the same TS URL, with
  no User-Agent, reading a few tens of KB**, from `HTTP_GetTSFileDuration` in LG's `libpf`, to
  read PCR near the start and end. It happens when a TS demuxer joins a pipeline with
  `souphttpsrc` under the `URI` transport. webOS 25 and earlier have no such function
  ([mpeg-ts.md](https://github.com/lennylxx/webos-iptv-player/blob/main/docs/mpeg-ts.md),
  [PR #124](https://github.com/lennylxx/webos-iptv-player/pull/124)).
- Symptom on a `max_connections = 1` account: stream never starts, or plays 1-3 s then ends and
  loops through reconnects. This matches the user reports on LG's forum since 2026-08
  (C3 on firmware 43.21.71, QNED70, OLED65C6; "all apps"; LG staff only redirect to customer
  service):
  [28358](https://forum.webostv.developer.lge.com/t/webos-26-firmware-43-21-71-live-stream-hls-mpeg-ts-playback-loop-buffer-underrun-bug-on-c3-oled/28358),
  [28360](https://forum.webostv.developer.lge.com/t/bug-report-live-iptv-streams-freeze-after-1-2-seconds-on-webos-26/28360),
  [28471](https://forum.webostv.developer.lge.com/t/ebos-26-live-iptv-streams-freeze-after-1-2-seconds-on-oled65c6-all-apps-ts-hls/28471).
- **Conflict:** the forum posters say HLS fails the same way; the PR author says "HLS from the
  same TV worked". I trust the instrumented analysis for the TS mechanism. Whether there is a
  second, HLS-specific webOS 26 regression is UNCONFIRMED.
- Workarounds, both proven:
  1. `video/mp2t;mediaOption=%7B%22mediaTransportType%22%3A%22PLEX%22%7D`. Under `PLEX` the read
     is skipped; live TS, duration, seeking, `ended` and audio-track switching behave as under
     `URI`. Use only when Chromium major >= 132.
  2. A proxy that answers the probes "from bytes it already held": "the same channel played
     continuously" (PR #124). This is exactly a fan-out relay.
- A source with no declared type and no `.ts` extension is auto-detected and still triggers the
  read. Always declare `type="video/mp2t"`.
- Which models are on webOS 26: reported in the wild on a 2023 C3, a 2024 C4 (firmware 43.21.73,
  [issue #67](https://github.com/lennylxx/webos-iptv-player/issues/67)) and a 2025 C5. LG's
  webOS Re:New programme upgrades 2022+ models roughly a year after each release
  ([LG newsroom](https://www.lg.com/global/newsroom/news/media-entertainment-solution/more-lg-smart-tv-owners-set-to-enjoy-the-latest-webos-upgrade-making-their-tvs-feel-brand-new/));
  the exact per-model schedule is UNCONFIRMED. **Detect by Chromium major, never by model year.**

### 4.2 Other failure modes found

| Failure | Where | Evidence | Workaround |
|---|---|---|---|
| Silent freeze: `currentTime` stops, no `error` | native | lennylxx ships a watchdog for it ([stall-watchdog.ts](https://github.com/lennylxx/webos-iptv-player/blob/main/src/utils/stall-watchdog.ts), [config.ts](https://github.com/lennylxx/webos-iptv-player/blob/main/src/config.ts)) | Poll `currentTime` every 2 s; 5 frozen ticks (10 s) while not paused/seeking triggers an in-place reload |
| `stalled` events spam while playback is smooth | native | "spams them, but cosmetic" ([native-vs-hls.js.md](https://github.com/lennylxx/webos-iptv-player/blob/main/docs/native-vs-hls.js.md)) | Never treat `stalled`/`waiting` as failure; use the `currentTime` watchdog |
| Upstream drops: live element fires `ended` | native | "its `ended` after a dropped connection starts the usual reconnect" ([mpeg-ts.md](https://github.com/lennylxx/webos-iptv-player/blob/main/docs/mpeg-ts.md)) | Treat `ended` on live as reconnect: backoff 2 s to 15 s, budget refilled after 10 s of stable playback; startup timeout 15 s |
| Reconnect opens before the old socket is released; provider refuses the second connection | MSE (mpegts.js), Chromium 53 especially | [TiviBro PATCHES.md](https://github.com/ohmybahgosh/TiviBro/blob/main/app/vendor/PATCHES.md) | Relay owns the single upstream connection; clients reconnect to the relay freely |
| Major GC every 5 s, growing | MSE, webOS 4.x | section 2.2 | No MSE on Chromium 53 |
| App killed for memory at 4K | native HLS with firmware-default buffers on webOS 6.5; Shaka at 400 MB | [issue #96](https://github.com/lennylxx/webos-iptv-player/issues/96) | `bufferControl` on <= webOS 22; back buffer <= 10-20 s on MSE |
| Memory creep over hours of zapping | MSE (mpegts.js) | Blob URL per player never revoked (TiviBro PATCHES.md) | Create the worker URL once; `autoCleanupSourceBuffer: true`; destroy the player on every zap |
| Audio timestamp jump (hours) | MSE (mpegts.js) | TiviBro PATCHES.md, issue #81 | Cap silent-frame fill at 10 s; or normalise timestamps in the relay |
| Provider timestamp gaps (3.8 s holes) look like player stutter | any | issue #96: the "bad" 4K channel was broken at the source | Probe continuity on the Pi before blaming the player |
| HLS freezes, re-requests the same two segments | native HLS, remuxed with `-c:v copy` where segments are cut at irregular keyframes but `EXTINF` says a fixed length | [Emby forum](https://emby.media/community/topic/149767-lg-app-1051-freezes-on-hls-streams-with-video-copy-remux-audio-transcode-segment-durations-dont-match/) (B3 and C5/webOS 25; hypothesis, unconfirmed by Emby) | If the Pi ever remuxes TS to HLS: write true per-segment `EXTINF`, keep audio and video segment durations equal, never mix codecs across `EXT-X-DISCONTINUITY` |
| AV drift on long catch-up/VOD | native | lennylxx ships a manual "Resync audio and video" action ([unsupported-features.md](https://github.com/lennylxx/webos-iptv-player/blob/main/docs/unsupported-features.md)) | Reload at the current position. `playbackRate` cannot correct drift on native |
| Zapping: second element | all | one active media element (1.4) | Tear down first: `pause()`, `removeAttribute('src')`, remove `<source>` children, `load()`, then attach the new source. With MSE, wait for teardown before a native load (lennylxx logs `playback.mse.teardown.wait`) |
| Stale JS after update | all | webOS code cache keys compiled scripts by path and length (TiviBro COMPATIBILITY.md, seen on webOS 4.5) | Content-hashed file names |

I found **no** source documenting memory growth or clock drift of the *native* pipeline on a
multi-hour raw-TS session. Both are UNCONFIRMED either way and must be soak-tested on the real TV.

---

## 5. Web engine per webOS version

LG official ([Web API and Web Engine](https://webostv.developer.lge.com/develop/specifications/web-api-and-web-engine));
GStreamer column from the lennylxx maintainer's firmware survey via webosbrew `dev-toolbox-cli`
([issue #96](https://github.com/lennylxx/webos-iptv-player/issues/96)); Node column is the JS-service
runtime per the [lennylxx README](https://github.com/lennylxx/webos-iptv-player#supported-webos-versions)
(TiviBro's [COMPATIBILITY.md](https://github.com/ohmybahgosh/TiviBro/blob/main/docs/COMPATIBILITY.md)
agrees to the minor version).

| webOS TV | Model year | Engine | GStreamer | `adaptive-ng` demuxer | JS-service Node |
|---|---|---|---|---|---|
| 4.x (4.0, 4.5) | 2018-2019 | Chromium 53 | 1.12 / 1.14 | no | 0.12.2 |
| 5.x | 2020 | Chromium 68 | 1.14 | no | 8.12.0 |
| 6.x | 2021 | Chromium 79 | 1.16 | no | 8.12.0 |
| 22 | 2022 | Chromium 87 | 1.18.2 | no | 12.21.0 |
| 23 | 2023 | Chromium 94 | 1.18.5 | yes | 12.22.2 |
| 24 | 2024 | Chromium 108 | 1.18.5 | yes | 16.19.1 |
| 25 | 2025 | Chromium 120 | 1.24.0 | yes | 16.20.2 |
| 26 | 2026 | Chromium 132 | not in the survey | not in the survey (presumed yes) | 20.12.2 |

- Marketing version and platform version differ: webOS 25 reports itself as 10.x and webOS 26
  as 11.x in firmware (10.3.1 and 11.2.0 in the sources above). jellyfin-web and both IPTV apps
  derive the webOS version from the **Chromium major in the user agent**
  ([browser.js](https://github.com/jellyfin/jellyfin-web/blob/master/src/scripts/browser.js)).
  TVs upgraded through Re:New report the newer Chromium; TiviBro's main test set is a 2022 C2
  running webOS 25 (10.3.1).
- What Chromium 53 costs the UI (from the lennylxx
  [legacy-engine notes](https://github.com/lennylxx/webos-iptv-player/blob/main/.agents/skills/legacy-engine/SKILL.md)):
  build target `chrome53`; no flex `gap` before Chromium 84 (webOS 4/5/6); no `backdrop-filter`
  on webOS 4/5; no `:focus-within`; `addEventListener(..., {once})` and `focus({preventScroll})`
  silently ignored; no `AbortController`; a rule whose selector list contains one unparseable
  selector is dropped whole. If the TV turns out to be webOS 22+ (Chromium 87+), most of this
  disappears; the floor should be decided once the model is known.

---

## 6. What open-source webOS media apps do

| Project | Licence, state | Kind | Playback |
|---|---|---|---|
| [jellyfin-webos](https://github.com/jellyfin/jellyfin-webos) + [jellyfin-web](https://github.com/jellyfin/jellyfin-web) | MPL-2.0 / GPL-2.0, active, in LG Content Store | Thin IPK shell that loads the web UI **hosted by the server** | Native `<video>` for everything on webOS, hls.js disabled; a hand-maintained per-version capability table instead of `canPlayType`; server transcodes what the table rejects |
| [lennylxx/webos-iptv-player](https://github.com/lennylxx/webos-iptv-player) | Apache-2.0, v1.20.0 (2026-12-12), 204 stars, 740 commits, repo created 2026-03 | Packaged web app (TypeScript, esbuild, no framework) + bundled Node JS service; webOS 4.0+ | Native for TS/HLS/files; Shaka only for Widevine/ClearKey DASH; `PLEX` transport on webOS 26; watchdog + backoff reconnect. Also has QR "LAN setup" and a phone remote served by the on-TV service |
| [ohmybahgosh/TiviBro](https://github.com/ohmybahgosh/TiviBro) | MIT, alpha ("alpha 313"), plain ES5 JS, no build step | Packaged web app + on-TV Node helper acting as localhost relay; webOS 4 to 26 | hls.js 1.5.20 + patched mpegts.js 1.8.0 in a worker by default; native only where needed; helper ships FFmpeg 7.1.1 to convert DTS/TrueHD to Dolby Digital on the TV |
| [Kodi for webOS](https://github.com/xbmc/xbmc/blob/master/docs/README.webOS.md) | GPL-2.0 | **Native** binary IPK, webOS 5.0+ (2020 models), no root needed, not in the store | Its own demuxers feeding LG's hardware decoder directly; can offset audio because "it feeds the media pipeline itself" (lennylxx note). Not reusable from a web app |
| [moonlight-tv](https://github.com/mariotaku/moonlight-tv) | GPL-3.0 | Native game-stream client | Low-latency hardware decode from native code; shows that the sub-100 ms path exists only for native apps. Decoder backend details not confirmed from the page I opened |

Patterns that repeat across the three web apps: version table keyed on Chromium major; native
pipeline for anything HDR/Dolby; a helper process next to the player (on the TV or on a server)
to fix what the page cannot (headers, connection limits, audio codecs); explicit reconnect logic
because the platform has none.

---

## Recommendation

### Architecture decision: every stream goes through a relay on the Pi

Not optional for this provider. `max_connections = 1` plus (a) the webOS 26 duration probe,
(b) reconnects that briefly overlap, (c) a phone or Mac wanting the same channel, (d) channel
preview, all break a direct TV-to-provider connection. The relay holds the single upstream
connection, keeps a short ring buffer per active channel, serves any number of local readers
from it (including the TV's probe requests), reconnects upstream on its own, and hands "play X on
the TV" from the voice assistant a stable LAN URL. It also moves buffering policy to the one
place we control on every webOS version (section 3 shows the app cannot size the native buffer
on webOS 23+). Requirements that fall out of this research:

- Live: `Content-Type: video/mp2t`, chunked, no `Content-Length`, URL ending in `.ts`.
- A second GET for a channel already being relayed must be answered from the buffer, never by a
  second upstream connection.
- Start each reader at a PAT/PMT + keyframe boundary, 188-byte aligned.
- Hold the TCP connection open across upstream reconnects and resume feeding, so the TV sees a
  brief underrun rather than `ended` (UNCONFIRMED how the native demuxer reacts to the
  timestamp/continuity jump; if it stalls, fall back to closing the response and letting the
  app's watchdog reload).
- VOD: pass through `Range` and `Content-Length` unchanged (needed for seeking).
- `Access-Control-Allow-Origin: *` on stream responses for the MSE fallback when the UI is hosted.

### Live TS (the main case)

1. **Primary: native.** `<video preload="auto" autoplay>` +
   `<source src="http://pi/live/<id>.ts" type="video/mp2t">`. On Chromium >= 132 add
   `;mediaOption=` + `encodeURIComponent('{"mediaTransportType":"PLEX"}')` as belt and braces on
   top of the relay. Covers H.264 1080p50, HEVC 4K50/60 (UHD sets), AAC, MP2, AC-3, E-AC-3,
   interlaced, HDR, in-band captions, on webOS 4.0 through 26, with about 3 MB of JS heap.
2. **Supervision** (values proven in lennylxx): startup timeout 15 s polling
   `readyState`/`networkState` every 500 ms; `currentTime` poll every 2 s, 10 s frozen means
   reload in place; `ended` or `error` on live means reconnect with 2 s to 15 s backoff, budget
   reset after 10 s of forward playback; ignore `stalled`/`waiting`.
3. **Fallback A: mpegts.js 1.8.x over MSE**, same relay URL, only when Chromium >= 68 (never
   webOS 4.x) and the stream is H.264/HEVC with AAC or ATSC-signalled AC-3/E-AC-3. Config:
   `isLive:true, enableWorker:true, lazyLoad:false, autoCleanupSourceBuffer:true,
   autoCleanupMaxBackwardDuration:20, autoCleanupMinBackwardDuration:10, enableStashBuffer:true`,
   latency chasing off (smoothness over latency). Trigger: native fails twice within 10 s of
   first frame, or a per-channel "use MSE" memory. Apply the TiviBro null-check, Blob-URL and
   abort patches, or keep the path rarely used. Budget 250 MB at 4K.
4. **Fallback B: server-side repair on the Pi**, `ffmpeg -c copy` to a clean TS (regenerated
   timestamps) for sources with broken continuity; audio-only transcode to AAC or AC-3 for DTS on
   webOS 5-22 or anything exotic. Video transcode is the last resort and not realistic for 4K on
   a Pi 5 (no hardware encoder; UNCONFIRMED what 1080p50 software x264 costs there).
5. **Not recommended as primary: remuxing live TS to HLS on the Pi.** It adds 6-20 s of latency
   and segment bookkeeping, hits the documented native-HLS fragilities (EXTINF must match real
   durations, PTS-only discontinuities, audio-rendition collapse), and solves nothing the relay
   does not. Keep it as an option for iPhone/Safari, which cannot play raw TS, and reuse it on
   the TV only if native TS proves unstable on the actual set.

### HLS (provider `m3u8` output or Pi-generated)

Native `<video src>` with `type="application/vnd.apple.mpegurl"`; add
`option.adaptiveStreaming.maxWidth/maxHeight = 3840/2160`; on Chromium <= 87 add
`option.bufferControl {preBufferTime:10, bufferingMinTime:5, bufferingMaxTime:20}`. Fallback:
hls.js full build (not `light`) in a worker with `backBufferLength` about 10 and `maxBufferLength`
about 20, on Chromium >= 68. For the TV there is no reason to prefer the provider's HLS over its
TS; with one allowed connection HLS segment fetches are just more requests to go wrong.

### MKV / MP4 / AVI VOD

1. Native progressive `<video src>` through the relay with Range. Resume with
   `option.transmission.playTime.start` (ms) instead of seeking after load.
2. Before play, probe on the Pi (`ffprobe`, first few MB) and decide with a jellyfin-style table
   keyed on Chromium major: DTS/TrueHD audio on webOS 5-22 (and unverified on 23+) means
   audio-only transcode with video copy, delivered as MKV or TS; Dolby Vision in MKV below webOS
   25 means remux to MP4/TS or strip to HDR10; H.264 High 10, GMC/Qpel ASP, or anything over the
   level limits means transcode or "not playable on this TV".
3. Audio tracks: `video.audioTracks[i].enabled`, labels from the Pi's ffprobe result.
4. Subtitles: extract text subtitles to WebVTT on the Pi and render via `addTextTrack()`; do not
   depend on `textTracks` for embedded MKV subtitles. Bitmap subtitles (PGS/VobSub) need burn-in,
   i.e. video transcode.

### Version gates to implement (all keyed on Chromium major from the UA)

| Chromium | webOS | Gate |
|---|---|---|
| 53 | 4.x | native only, no MSE; ES5-era UI constraints |
| <= 87 | <= 22 | `bufferControl` on native HLS; DTS off for 68-87 |
| >= 94 | 23+ | no buffer knobs; DTS only if a probe says so |
| >= 120 | 25+ | DV in MKV allowed |
| >= 132 | 26 | `PLEX` transport on `video/mp2t` |

### First things to test on the real TV (in this order)

1. Read the Chromium major from the UA; that fixes most of the table above.
2. Native TS through the relay: one 1080p50 channel for 3+ hours; log `currentTime` versus wall
   clock every 10 s and renderer memory. This settles the two UNCONFIRMED long-session items.
3. Kill the upstream mid-stream; observe what the element does with a held-open response versus
   a closed one.
4. One UHD/HEVC channel and one "RAW" channel natively; record `videoWidth`, the TV's HDR badge,
   and whether audio is present (MP2 / AC-3 / E-AC-3).
5. The same four streams through mpegts.js to know whether fallback A is real on this set.

---

## Not confirmed

- Exact TV model and webOS version (unknown by brief); every per-version statement is conditional.
- Native-pipeline memory growth, AV drift or clock drift on multi-hour raw-TS sessions: no source
  either way.
- How the native TS demuxer reacts to a PCR/continuity jump inside one HTTP response (relay-side
  upstream reconnect without closing the client connection).
- Whether a second, HLS-specific live regression exists on webOS 26 (forum reports versus PR #124).
- Whether `option.bufferControl` affects raw TS under the `URI` transport; whether it works on
  webOS 4, 5 and 22 (inferred from symbol names, tested only on 6.5).
- Whether `adaptiveStreaming.maxWidth/maxHeight` defaults (1920x1080) actually cap native HLS on
  current firmware.
- `MediaSource.isTypeSupported` for HEVC on webOS 4, 5, 22, 23, 24; MPEG-1 Layer II audio over
  MSE on any webOS version.
- H.264 2160p50/60 on a given UHD model (LG: "some models").
- Any published hard per-app memory limit (only LG's "less than 250MB" recommendation).
- Which webOS versions expose embedded MKV subtitles as `textTracks`.
- The per-model webOS Re:New upgrade schedule (which sets are on 25 or 26 today).
- DTS on webOS 23+ ("specific models only" per LG; jellyfin leaves it to `canPlayType`).
- Pi 5 software-transcode capacity (outside this question).
- moonlight-tv decoder backends and Kodi's exact pipeline API on webOS (not on the pages I
  opened; the Kodi wiki returned HTTP 403).
- The THEOplayer MSE/EME article could not be fetched (timeouts); its claims are not used.
- Uncited pages were not relied on; LG spec-table values were read through an automated page
  summary and should be re-checked on the linked page before being hard-coded.

---

## Verification

Adversarial check, 2026-12-23. Method: the cited GitHub files were downloaded raw and read in
full (not summarised); LG's nine AV-format pages, the streaming page, the mediaOption page and
the two-video FAQ were downloaded as HTML and grepped; forum threads, PRs and issues were opened
through a fetch tool; then I searched for sources the report did not use. Nothing was tested on
a TV. `lgwebos.com/topic/14406` returned HTTP 403 and was not read.

### Verdicts on the load-bearing claims

| # | Claim (short) | Verdict | What to correct |
|---|---|---|---|
| 1 | webOS 26 opens extra requests to a raw-TS URL and kills one-connection providers | **Partly** | The mechanism is as cited, but it is not the whole webOS 26 story (below) |
| 2 | `PLEX` transport or a probe-answering proxy fixes it | **Confirmed, single source** | 11 days in the field, undocumented by LG; relay needs one more rule |
| 3 | LG AV-format limits, 4.0 to 26 | **Confirmed** | Read from raw HTML of all nine pages; the "automated summary" caveat can be dropped |
| 4 | Raw TS over HTTP plays as endless live on native, 4.0+ | **Confirmed** | Independent corroboration found |
| 5 | Chromium per webOS version; detect by Chromium major | **Confirmed** | Add: hardware capability follows model year, not OS version |
| 6 | MSE feeds the same decoders; listed on-device results | **Partly** | HDR over MSE is not uniformly fine; jellyfin's failed hls.js rollout was missed |
| 7 | MSE unusable for long sessions on webOS 4.x | **Partly** | Real and unfixed, but possibly not limited to Chromium 53, and "unusable" is too strong |
| 8 | MSE memory figures | **Confirmed** | Figures are from live HLS with TS segments, not raw TS |
| 9 | No working native buffer knob on webOS 23+ | **Confirmed, single source** | `bufferControl` appears in no other document I could find |
| 10 | How the open-source apps split | **Confirmed** | Missing history and a third app |
| 11 | Native playback needs supervision; proven values | **Confirmed** | Two refinements to the watchdog |
| 12 | Codec gaps in mpegts.js / hls.js | **Confirmed** | Two more TiviBro patches bite the recommended config; pin 1.8.2 |
| 13 | VOD needs server-side help (DTS, DV, capability lies) | **Partly** | DTS gate must key on model year, not Chromium major |

### Detail per claim

**1. webOS 26 TS duration probe: partly.**
- Confirmed in the cited sources. `docs/mpeg-ts.md` says exactly what the report quotes. PR #124
  (opened 2026-12-03 by dnick90, closed unmerged 2026-12-04) reports the proxy trace on an
  OLED77C5ELB, firmware 43.21.96, platform 11.2.0: extra requests with no User-Agent, about
  14 KB each; the maintainer reproduced it on a webOS 26 set and shipped the fix in v1.20.0
  (2026-12-12).
- Weakness: every piece of this evidence comes from one repository (two people). A web search
  for `HTTP_GetTSFileDuration` returns nothing outside that repo, and TiviBro's 530 KB changelog
  never mentions the probe (it would not see it: it plays TS through MSE via its own helper).
- "Matches the LG forum reports" is only half true. The forum posters
  ([28358](https://forum.webostv.developer.lge.com/t/webos-26-firmware-43-21-71-live-stream-hls-mpeg-ts-playback-loop-buffer-underrun-bug-on-c3-oled/28358),
  [28360](https://forum.webostv.developer.lge.com/t/bug-report-live-iptv-streams-freeze-after-1-2-seconds-on-webos-26/28360),
  [28471](https://forum.webostv.developer.lge.com/t/ebos-26-live-iptv-streams-freeze-after-1-2-seconds-on-oled65c6-all-apps-ts-hls/28471))
  all say **HLS fails too**, one describes a loop that "jumps back 1-2 seconds" and replays the
  same frames, and none mentions a connection limit. The TS probe does not explain HLS.
- New independent source: [beyildirim/iptv-remux](https://github.com/beyildirim/iptv-remux)
  (timeline dated 2026-11-10, firmware 43.21.x, client app Hot IPTV, output HLS). Its author found
  that a `-c copy` remux with `genpts` "played, but ~5s loop-back every 15-20s", wallclock
  timestamps gave "1-2s micro-stutters", and only a full re-encode behind a ~30 s timeshift
  buffer was stable. Its upstream dropped every 30-90 s, so this is not a clean experiment, but
  it is a second household for which "hold one connection and pass bytes through" was not enough
  on webOS 26.
- No fix from LG as of 2026-12-15: a new thread opened 2026-12-11
  ([28652](https://forum.webostv.developer.lge.com/t/urgent-live-iptv-freezing-and-playback-problems-after-recent-webos-updates/28652))
  got only the usual redirect to customer service. I found no firmware release note mentioning it.
- "webOS 25 and earlier do not do this" rests on the maintainer's reading of firmware. I found
  nothing that contradicts it.
- Net: treat the probe as **necessary to handle but not proven sufficient** on webOS 26.

**2. The two workarounds: confirmed, single source.**
- `PLEX`: doc, code (`webos-media-option.ts` uses `encodeURIComponent`) and the v1.20.0 release
  note agree. LG's mediaOption page documents only `URI` and `HLS` as transport types (verified
  in the raw page), so `PLEX` is undocumented and can change with any firmware.
- lennylxx does **not** apply `PLEX` to every TS source on Chromium 132. It uses it only when
  the account allows one connection, or after a `URI` load fails to start or ends within 10 s
  (`TS_EARLY_END_MS`). The report's "always on Chromium >= 132" goes further than the shipping
  app. That is defensible behind a relay, but put it behind a server-side flag so it can be
  switched off without reinstalling the TV app.
- Proxy: one tester, one 4K channel, "played continuously", duration not stated.
- Relay rule the report left out, from the finite-TS table in the same doc: under `URI`, a
  response with `Content-Length` but no Range support gives "Duration 0.08 s, `ended` after
  1.5 s". So a live response must be chunked with **no `Content-Length`, and must answer a Range
  request with 200, never 206**, for every reader including the UA-less probes.

**3. LG tables: confirmed.** Raw HTML of the 4.0, 4.5, 5.0, 6.0, 22, 23, 24, 25 and 26 pages:
H.264 `1920x1080@60P BP/MP/HP@L4.2 Maximum 40Mbps` and HEVC `3840x2160@60P Main/Main10@L5.1
Maximum 60Mbps` on all nine; UHD H.264 is `@60P` on 4.0 and `@30P` plus "some models support
H.264 3840x2160@60P" on 4.5 through 26; the UHD combination is `.mkv .mp4 .ts` with H.264/HEVC
and Dolby Digital / Dolby Digital Plus / AAC on all nine. Confidence can be raised to high.

**4. Raw TS live on native: confirmed.** Independent corroboration:
[cleanyourtv-WebOS #109](https://github.com/lasharor/cleanyourtv-WebOS/issues/109) (2026-10-31)
plays `video/mp2t`, H.264 Main@L4.2 1080p50, in a `<video>` element on an OLED55G4 with webOS 25,
which is the measured provider profile. TiviBro's `caps.js` header also states the TV player
"plays raw MPEG-TS". The LG streaming page says formats it does not mention are "not supported
or not recommended"; its protocol list is HTTP/HTTPS and HLS, so "de facto" is the right word.
`MPEG-1 Layer I, II` is on the `.ts` line of all nine pages.

**5. Web engine table: confirmed**, verbatim from LG's page (26 = Chromium 132 down to 4.x = 53).
Upgraded sets are confirmed by four independent reports: C2 and B2 on webOS 25 (TiviBro;
cleanyourtv #224, firmware 33.31.75), C3 on 26 (forum 28358, firmware 43.21.71), C4 on 26 (issue
#67, 43.21.73), C5 on 26 (PR #124).
- jellyfin-web's `browser.js` on master today stops at `versionMajor >= 120 -> 25`. It has no
  entry for 132, so a webOS 26 TV is treated as 25. Its table cannot be copied for 26.
- Correction: the Chromium major identifies the engine and media pipeline, **not the hardware**.
  TiviBro's `caps.js`: no DTS on 2020-2022 models "whatever webOS version they were later updated
  to". RAM, UHD panel, H.264 2160p60 and DTS follow the model. Read both: Chromium major from the
  UA, and `modelName` from `webOS.deviceInfo()` or `com.webos.service.tv.systemproperty`.

**6. MSE reach: partly.** The cited facts check out (MSE versions on LG's page; issue #96 on a
UP76906LE with webOS 6.5.3; PR #124; the 4K DV + Atmos `decodingInfo` result). Corrections:
- Issue #96 is about **live HLS with TS segments**, not raw TS.
- HDR over MSE is not uniformly fine. TiviBro's user guide: if HDR "pictures look grey or washed
  out" on its MSE player, send all HDR to the TV player. Its `caps.js` says HDR over MSE "is
  signalled by the browser engine". So HDR10/HLG over MSE is confirmed on one webOS 25 set only.
- HEVC over MSE on webOS 4/5/22/23/24 stays UNCONFIRMED; TiviBro's guide says its MSE player
  handles HEVC, AC-3 and E-AC-3 "on webOS 6 and later", while its compatibility doc implies HEVC
  through mpegts.js on webOS 4. The two hints conflict.
- Missed entirely: jellyfin-web **enabled hls.js on webOS 4+** in 10.11.0
  ([PR #6678](https://github.com/jellyfin/jellyfin-web/pull/6678), merged 2025-06-27) and
  **reverted it** ([PR #7296](https://github.com/jellyfin/jellyfin-web/pull/7296), merged
  2025-11-10): "We received many reports that the original change in 10.11 completely broke
  playback for webOS users", plus Dolby Vision regressions and forced AC-3/E-AC-3 transcoding.
  That is the largest field trial of MSE-by-default on webOS, and it failed.

**7. MSE on webOS 4.x: partly.** The 2024-06-27 thread says exactly what is quoted, and the
2026-07-21 thread (OLED55B8, firmware 05.50.15) got no help from LG. Two corrections:
- The older thread on the same bug
  ([2964](https://forum.webostv.developer.lge.com/t/the-garbage-collector-runs-every-5-seconds-after-mediasource-is-attached-to-htmlvideoelement/2964),
  2023-05-17) names a **43UN7300PUF** "and older models". UN is LG's 2020 line (TiviBro's
  `caps.js` maps `UN` to 2020), which ships webOS 5 / Chromium 68. If that is right, the GC
  problem is not confined to Chromium 53 and the report's "MSE allowed from Chromium 68" gate is
  not proven safe. UNCONFIRMED: the thread does not state the webOS version.
- "Unusable" overstates it. TiviBro runs mpegts.js and hls.js by default on webOS 4 and lists a
  2019 C9 on webOS 4.10 in daily use. The forum reports come from apps that also run UI on the
  blocked main thread. Keep "no MSE on Chromium 53" as the default, and treat Chromium 68 as
  "measure before enabling".

**8. Memory: confirmed.** Numbers match the fork doc and issue #96; "1.3 GB" is the renderer and
system together. The 2.9 MB vs 26 MB figure is JS heap only, not media buffers. LG's "less than
250MB" appears twice (2023-05-18 and 2024-02-16). Addition: TiviBro reports ~1 GB HD/FHD sets
(32LM6300 class) that killed it while playing, and on webOS 4 the TV does not report its memory.

**9. No native buffer knob on 23+: confirmed, single source.** LG's mediaOption reference has
no buffer or latency field (raw page). The webOS OSE `com.webos.media` reference has no
`bufferControl` either, and a search for `bufferControl` / `preBufferTime` finds nothing but
issue #96. The maintainer says it comes "from static analysis only", tested on webOS 6.5.3,
no effect on webOS 25.

**10. Open-source split: confirmed.** Versions and licences check: lennylxx `package.json` 1.20.0,
Apache-2.0 (hls.js ^1.7.4 and mpegts.js ^1.8.2 are for its desktop preview); TiviBro MIT, alpha
313, mpegts.js 1.8.0 patched, hls.js 1.5.20, plus dash.js 4.7.4. Neither repo is archived as far
as the raw files show (GitHub API was rate-limited; archive flag not read). Add the jellyfin
enable-then-revert history (claim 6) and a third native-first app, lasharor/cleanyourtv-WebOS.

**11. Supervision: confirmed**, values match `config.ts` line for line. Refinements:
- `stall-watchdog.ts` reloads after 5 ticks (10 s) only while `readyState < HAVE_FUTURE_DATA`.
  If the element claims it has data, it waits `2 * freezeTicks` = **20 s**. Its code comment:
  "webOS can stay seeking or report full buffers indefinitely".
- Its default is 3 reconnect attempts; "Unlimited" is an option. A household TV wants unlimited.
- Independent corroboration on webOS 25: cleanyourtv #109 (native TS froze with buffer 0.0 s,
  **no `waiting` event**, decoder still allocated; fixed with a 1 s poll and 8 s threshold) and
  [#224](https://github.com/lasharor/cleanyourtv-WebOS/issues/224) (2026-11-09, OLED65B2 on webOS
  25): the platform left a live element at `paused=1 ended=1` after about 170 s, and a watchdog
  that skips paused video never recovered. lennylxx's watchdog also skips `paused`. **Treat a
  pause the user did not ask for as a stall.**

**12. Library codec gaps: confirmed from source.**
- mpegts.js master (1.8.2): the DVB `AC-3` / `EC-3` registration branches are commented out
  ("FIXME: NEED VERIFY"); audio PID selection is `!already_has_audio` (first only); MPEG audio
  0x03/0x04 is fed as a raw `audio/mpeg` SourceBuffer.
- hls.js master: 0x87 raises "Unsupported EC-3 in M2TS found"; DVB E-AC-3 (0x06 + 0x7a) is not
  parsed at all (only 0x6a AC-3 is), so it yields no audio rather than an error.
- mpegts.js releases: **1.8.1 (2026-08-06) broke workers, 1.8.2 (2026-08-14) fixed them**, and
  1.8.1 replaced `webworkify` with a built-in shim. Pin 1.8.2 exactly; TiviBro's Blob-URL patch
  was written against 1.8.0 and must be re-derived.
- Two TiviBro patches the report did not mention hit its recommended config directly: with a
  small cleanup window the browser also evicts every frame up to the next keyframe, leaving "a
  hole just before every keyframe" on channels with a 10 s GOP (issue #346); and a small
  kept-behind setting can queue an empty range that makes `SourceBuffer.remove` throw (#336).
  `autoCleanupMaxBackwardDuration: 20, Min: 10` is exactly that regime.

**13. VOD: partly.** DTS, DV and HDR statements match the sources (LG lists DTS for `.mkv` on
5.0/6.0/22 without a footnote; 23/24 say "specific models only"; 25/26 say "Some models may not
support"; zero mentions of HDR, HLG or Dolby Vision in the raw 4.0/6.0/22/25/26 pages).
- Correction: jellyfin's rule keys DTS on the webOS version derived from Chromium, so a C1 or C2
  upgraded to webOS 23-25 falls through to `canPlayType`. TiviBro keys it on the **model year**
  and says explicitly that the upgrade does not bring DTS back. Use the model year.
- The LG staff DV statement (2022-12-19) was about LG's own Media Player app over DLNA
  ("Media Player supports MPEG-2 TS and ISOBMFF"), not about `<video>` in a web app. The MKV
  cut-off at webOS 25 comes only from a jellyfin-web code comment.

### Does the recommendation hold?

Yes. Relay on the Pi plus native `<video>` first is still the best-supported design, and the
jellyfin revert and the two cleanyourtv issues strengthen it. Change these points:

1. **webOS 26 is a test gate, not a solved problem.** Handle the probe (relay + `PLEX`), but do
   not assume that is sufficient: forum reports and iptv-remux show failures the probe does not
   explain, and LG has shipped no fix. On Chromium 132 the first fallback is mpegts.js (it played
   where native froze in PR #124), not native HLS, which the forum says is broken too.
2. **Relay, live responses:** chunked, no `Content-Length`, 200 to Range requests, same for
   UA-less probes. Start each reader a few seconds behind live from the ring buffer so the TV has
   a cushion; that is the only buffer control available on webOS 23+.
3. **Relay, upstream reconnect:** `ffmpeg -c copy` is not a repair tool (iptv-remux: copy +
   `genpts` still looped back) and re-encoding 1080p50 or 4K is not available on a Pi 5. The
   relay itself must splice cleanly (resume at PAT/PMT + IDR) or close the response and let the
   app watchdog reload. Decide by test 3 in the report's on-TV list.
4. **Watchdog:** 10 s when `readyState < 3`, 20 s otherwise; unlimited reconnects; a
   non-user `pause` counts as a stall.
5. **Capability table:** key engine behaviour on Chromium major and hardware capability (DTS,
   UHD, RAM) on model year.
6. **mpegts.js fallback:** pin 1.8.2; do not use a 20/10 s cleanup window without TiviBro's
   keyframe-aware patch, or use a larger window at 1080p; treat Chromium 68 as "measure first"
   because of the GC report on a 2020 model.
7. **hls.js fallback:** lowest priority. jellyfin's 2025 rollout shows it breaks things on
   webOS that native plays.
8. **`PLEX`:** keep it switchable from the server; map any Chromium major above 132 to "26 or
   later" (both IPTV apps do).

### What the report missed

- jellyfin-web's hls.js-on-webOS rollout and revert (2025-06 to 2025-11).
- lasharor/cleanyourtv-WebOS #109 and #224: native live freezes on webOS 25 with no `waiting`
  event, and a platform-initiated `paused`+`ended` state.
- beyildirim/iptv-remux: a second webOS 26 workaround that needed more than pass-through.
- LG forum threads 28471 and 28652: HLS also failing on webOS 26; no LG fix as of 2026-12-15.
- Model year, not OS version, decides DTS and other hardware capability on upgraded sets.
- mpegts.js 1.8.1 worker regression, and the TiviBro long-GOP cleanup and empty-range patches.
- Forum thread 2964: the MSE GC problem reported on a 2020 model, not only on webOS 4.
- HDR over MSE reported grey or washed out on some sets (TiviBro).
- The finite-TS table's consequence for the relay (`Content-Length` without Range ends playback
  after 1.5 s under `URI`).
- TiviBro's note that webOS 26 checks `requiredACG` in `appinfo.json` when present and webOS 27
  will require it; relevant to packaging the TV app.
