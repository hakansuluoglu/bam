# Apple clients (iPhone + Mac): playback engine and app technology

Research date: 2026-12-23. Every claim carries the URL it came from. "Opened" means the page itself was fetched today; anything taken only from a search-result snippet, or inferred, is marked UNCONFIRMED and repeated in the "Not confirmed" section. No provider, stream or playlist was contacted.

## Summary

- AVPlayer and Safari cannot play most of what the provider sends. The `ts` output (raw MPEG-TS over HTTP), MKV, AVI and DTS are outside what AVFoundation accepts. The provider's `m3u8` output may play natively for H.264 channels (untested), but Apple's HLS rules forbid HEVC in TS segments, so UHD/HEVC channels need repackaging. Apple's only extension mechanism (MediaExtension) is macOS-only.
- A native engine removes the problem. libmpv is the one the open-source Apple media apps converged on in 2026: Swiftfin 1.7 made mpv its default, and AerioTV (an open-source IPTV app for iOS/tvOS/macOS) and Streamyfin use MPVKit.
- VLCKit is the credible second choice. 3.7.5 is stable; Picture-in-Picture is listed only as a 4.0 feature. 4.0 reached its first beta on 2026-12-17 and is the first line with an official Swift package, PiP and a native-HDR video output.
- KSPlayer is a poor fit: GPL by default, and its README says the free edition ships the core as a binary for macOS, simulator and tvOS only (not verified by building).
- The fastest route to a working client is no native app at all: the same web app the TV uses, opened in Safari, with the Pi repackaging streams. The best long-term route is a small SwiftUI app with libmpv.

## 1. AVPlayer limits

**Raw MPEG-TS over HTTP (the provider's `output=ts` form): not playable, on the evidence of one developer report and Swiftfin's table. Apple publishes no explicit statement, so a device test is listed under "Not confirmed".**
- A developer feeding AVPlayer an HTTP MPEG-TS stream (udpxy) got `AVFoundationErrorDomain -11850` with `CoreMediaErrorDomain -12939 "byte range and no content length - error code is 200"`. The thread has no Apple reply and no solution (opened: https://developer.apple.com/forums/thread/710481, Jul 2022).
- Swiftfin's player documentation, current in December 2026, lists for AVPlayer: "MPEG-TS | ✅ | ❌", "MKV | ✅ | ❌", "WebM | ✅ | ❌" (first column mpv, second AVPlayer), and "Unsupported containers will require transcoding or remuxing to play." (opened: https://github.com/jellyfin/Swiftfin/blob/main/Documentation/players.md).

**MPEG-TS inside HLS: H.264 only.**
- HLS Authoring Specification, rule 1.2: "The container format for H.264 video MUST be fragmented MP4 (fMP4) files or MPEG transport streams." Rule 1.5: "The container format for HEVC video MUST be fMP4." Rule 1.39: AV1 must be fMP4 (opened: https://developer.apple.com/documentation/http-live-streaming/hls-authoring-specification-for-apple-devices).
- An Apple media engineer, June 2020: "HEVC video MUST be fMP4. We do *not* plan to support HEVC in transport streams." (opened: https://developer.apple.com/forums/thread/132291).
- Consequence: the provider's own `m3u8` output can at best serve the H.264 channels to AVPlayer or Safari. Channels labelled UHD or HEVC would arrive as HEVC in TS segments, which Apple does not support. They need either a non-Apple engine or repackaging to fMP4 on the Pi.

**MKV, AVI: not playable.** See the Swiftfin table above. AVI is not mentioned in any Apple source opened; treat it as unsupported (UNCONFIRMED by a primary Apple statement).

**Audio.**
- HLS rule 2.5 lists the multichannel codecs: AAC-LC, HE-AAC v1, Apple Lossless, FLAC, Dolby Digital (AC-3), Dolby Digital Plus (E-AC-3), E-AC-3 JOC (Atmos), APAC. DTS and MP2 are not in the list (same spec URL).
- Swiftfin's table gives AVPlayer the common codecs (AAC, AC3, EAC3, ALAC, FLAC) and gives DTS, DTS-HD, Opus and TrueHD only to mpv (same Swiftfin URL; paraphrased, not quoted).
- MP2 audio in AVPlayer: UNCONFIRMED either way.

**HEVC 4K and HDR: supported, but only in Apple's packaging.**
- Rule 1.7: "High Dynamic Range (HDR) HEVC video MUST be HDR10, HLG, or Dolby Vision." Rule 1.9: Dolby Vision must be Profile 5 (amended per platform). Rule 1.19: "Frame rates above 60 fps SHALL NOT be used." Rule 1.18 lists 50 fps as supported, so the measured 1080p50 stream is within limits (same spec URL).

**What Apple added.**
- MediaExtension lets third parties add format readers and video decoders "for media that the system doesn't natively support". Its availability is "macOS: 15.0 -" and "macCatalyst: 18.0 -". iOS, iPadOS and tvOS are not listed (opened: https://developer.apple.com/documentation/mediaextension.md). It therefore cannot give the iPhone MKV or TS support.
- Apple's "AVFoundation updates" page ends at June 2024. Its only format-related entry is the `mediaExtensionProperties` property on `AVURLAsset` for Media Extension decoding; nothing about new containers or codecs (opened: https://developer.apple.com/documentation/updates/avfoundation.md).
- No Apple source opened today announces MKV, raw-TS or DTS support in iOS 18, 26 or 27 or macOS 15, 26 or 27. This is absence of evidence (UNCONFIRMED). The Swiftfin table above is the best late-2026 evidence that nothing changed in practice.

## 2. VLCKit

**Release status** (opened: https://github.com/videolan/vlckit/tags and its second page):

| Line | Latest tag | Date | Notes |
|---|---|---|---|
| 3.x stable | 3.7.5 | 2026-10-30 | "fix Chromecast on IPv6" (https://github.com/videolan/vlckit/releases/tag/3.7.5) |
| 3.x | 3.7.0 | 2025-12-02 | "update to libvlc 3.0.22" (https://github.com/videolan/vlckit/releases/tag/3.7.0) |
| 4.0 | 4.0.0-b1 | 2026-12-17 | First beta, after alphas a11 (2025-04) to a28 (2026-12-09) |

- 4.0.0-b1 carries a patch titled "demux/m3u: parse IPTV attributes without separating spaces" and "fix the video staying black after resuming" (opened: https://github.com/videolan/vlckit/releases/tag/4.0.0-b1).

**Swift Package / CocoaPods.**
- VLCKit 4 has an official `Package.swift` on `master`: product `VLCKit`, one binary target `VLCKit-4.0-20261217-1231.zip`, minimums iOS 15, macOS 12, tvOS 15, watchOS 8, visionOS 1 (opened: https://raw.githubusercontent.com/videolan/vlckit/master/Package.swift). That zip is 874 MB (opened: https://download.videolan.org/cocoapods/prod/).
- VLCKit 3.x has no official Swift package. It ships as tarballs for CocoaPods; the latest is `MobileVLCKit-3.7.5-a213fd11-6de05adc.tar.xz`, 233 MB, dated 2026-10-31 (same download index). Community SPM wrappers track 3.6.0 (UNCONFIRMED, search snippet only).
- The public CocoaPods page is stale: it shows "MobileVLCKit 4.0.0a2", last release March 2023 (opened: https://cocoapods.org/pods/MobileVLCKit). The GitHub README still pins `~>3.3.0` (opened: https://github.com/videolan/vlckit). Do not trust either for versions.
- SwiftVLC is a third-party MIT wrapper around libVLC 4.0 with no Objective-C layer. It requires iOS 18, macOS 15, tvOS 18, Swift 6.3 and Xcode 26.4; its release zip is "around 380 MB and expands to roughly 1 GB" (opened: https://github.com/harflabs/SwiftVLC). Swiftfin 1.7.0 moved "VLCUI/VLCKit to SwiftVLC" (opened: https://github.com/jellyfin/Swiftfin/releases).

**Licence.** "VLCKit is under the LGPLv2.1 license." (opened: https://github.com/videolan/vlckit). VLCKit 4 removed static-framework builds ("removed support to compile VLCKit as a static framework"), so it is dynamically linked, which is the form LGPL expects (opened: https://raw.githubusercontent.com/videolan/vlckit/master/NEWS). For a personal build nothing further is owed; see section 8.

**Picture-in-Picture: 4.0 only.** Three sources agree:
- VLCKit's 4.0.0 notes list "added support for Picture-in-Picture playback on iOS and macOS" (same NEWS URL).
- VLC's own changelog lists, under changes from 3.0.x to 4.0.0, "Add Picture-in-Picture support for macOS and iOS/tvOS libvlc drawables" and "Support subtitles in Picture-in-Picture on Apple platforms" (opened: https://raw.githubusercontent.com/videolan/vlc/master/NEWS).
- The 3.6.0 and 3.7.0 release notes do not mention PiP, and the public headers on the `3.0` branch show no PiP or drawable header (opened: https://github.com/videolan/vlckit/releases/tag/3.6.0, https://github.com/videolan/vlckit/tree/3.0/Headers/Public; the header listing was truncated after `VLCVideoView.h`).

**Other 4.0 changes relevant here:** "unified VLCKit for all Apple platforms", "new clock, time and position management with much greater precision", "support for two subtitles tracks at the same time" (same NEWS URL).

**Hardware decoding, HDR, AirPlay.**
- VLC 4 (the engine under VLCKit 4) lists: "Add new Apple video output based on AVSampleBufferDisplayLayer with native HDR tone-mapping/color handling", "VideoToolbox: add AV1, VP9, Dolby Vision, ProRes 4444 XQ and visionOS support", "Support Dolby Vision display modes on tvOS and visionOS" and "Improve AirPlay playback, audio interruption and device switch handling" (opened: https://raw.githubusercontent.com/videolan/vlc/master/NEWS).
- For 3.x, none of the pages opened state these. VideoLAN's tracker and forum are behind a bot wall (Anubis) and could not be opened. Search snippets suggest 3.x forces 8-bit output and that AirPlay is mirroring only and reported laggy. Both are UNCONFIRMED.
- Whether VLCKit 4 hands video off to an AirPlay receiver (rather than mirroring) is UNCONFIRMED.

**Known live-stream issues.** UNCONFIRMED (snippets only): VLCKit issue #390 "Not smooth stream for live channels"; the default `network-caching` is 300 ms and is raised per media with `media.addOptions`; an Apple forum thread reports VLCKit playback delay tied to the Local Network permission (https://developer.apple.com/forums/thread/836921, not opened).

**Verdict.** 3.7.5 is the conservative, proven engine but lacks PiP, a Swift package and (per snippets) HDR output. 4.0.0-b1 has all three but is six days into beta and adds roughly 0.9 GB of download per build machine.

## 3. libmpv options

**MPVKit (mpvkit/MPVKit)** is the practical way to get libmpv into a Swift app.
- Latest release 1.1.1, assets dated 2026-12-14, bundling mpv v0.42.0 and FFmpeg n9.1. Earlier: 1.0.0 with mpv v0.41.0 (opened: https://github.com/mpvkit/MPVKit/releases).
- Swift package `https://github.com/mpvkit/MPVKit.git`, products `MPVKit` and `MPVKit-GPL`, minimums macOS 12, iOS 15, tvOS 15, visionOS 1. Binary targets include Libmpv, FFmpeg libraries, Libplacebo, MoltenVK, Libass, Libdovi and Libdav1d (opened: https://raw.githubusercontent.com/mpvkit/MPVKit/master/Package.swift).
- Licence: "`MPVKit` source alone is licensed under the LGPL v3.0." It becomes GPL "if the source code is built using the optional `enable-gpl` flag" or the "-GPL" binaries are used. The GPL variant exists for Samba support (opened: https://raw.githubusercontent.com/mpvkit/MPVKit/master/README.md). Use the plain `MPVKit` product.
- The author's own caveat: "MPVKit is only suitable for learning `libmpv` and will not be maintained too frequently." and "Metal support only a patch version" that mpv "does not officially support" yet (same README). The release cadence above contradicts the first half; the second half is a real risk.
- Hardware decode: the iOS demo sets `vo=gpu-next`, `gpu-api=vulkan`, `gpu-context=moltenvk`, `hwdec=videotoolbox`. HDR is toggled through `target-colorspace-hint`, with a FIXME that the option "does not support being changed at runtime", and a comment that Metal API validation must be disabled to avoid a crash on HDR video (opened: https://raw.githubusercontent.com/mpvkit/MPVKit/master/Demo/Demo-iOS/Demo-iOS/Player/Metal/MPVMetalViewController.swift).

**MPVUI (LePips/MPVUI)**, by a Swiftfin maintainer, is a SwiftUI wrapper: "A Swift video player for SwiftUI and Android Compose, backed by mpv", MIT licensed (opened: https://github.com/LePips/MPVUI).
- Two outputs: "mpv → libplacebo → MoltenVK → `CAMetalLayer`" and "mpv → AVFoundation → `AVSampleBufferDisplayLayer`". Sample-buffer output is the default.
- "iOS PiP requires sample-buffer output." macOS PiP works with both outputs through a private `PIP.framework` presenter.
- Native HDR overrides need OS 26; native Dolby Vision keeps RPU metadata (opened: https://raw.githubusercontent.com/LePips/MPVUI/main/Build/RENDERING.md).
- It builds its own libmpv, consumed through SwiftPM as `Libmpv-GPL` (opened: https://raw.githubusercontent.com/LePips/MPVUI/main/Build/BUILD.md). The name implies a GPL build; the licence of that binary is UNCONFIRMED. It has no tagged releases.

**AirPlay.** Swiftfin states it plainly: "AirPlay Video | ❌ [2] | ✅" (mpv, AVPlayer), with the note "MPV can be used with system screen mirroring, but does not hand video off to AirPlay receivers." (Swiftfin players.md URL above). AirPlay hand-off needs AVPlayer and therefore HLS.

**Other mpv-based apps.**
- IINA (macOS): 1.5.2 on 29 Nov; 1.5.0 "Updated mpv to 0.41.0 and FFmpeg to 9.0.1", with HDR tone-mapping and PiP fixes (opened: https://github.com/iina/iina/releases). Years are not shown on the page; 2026 is inferred.
- Yattee (iOS, tvOS, macOS): AGPL v3, version 2.0.0-beta.278 on 31 Oct, with recent work on hardware-decode fallback alerts and macOS PiP (opened: https://github.com/yattee/yattee and https://github.com/yattee/yattee/releases). It keeps its own MPVKit fork at mpv 0.41.0 / FFmpeg n8.1.2 (opened: https://github.com/yattee/MPVKit).
- edde746/mpv-build (for the apps Plezy and Tortuga): GPL-3.0 binaries, a `vo_avfoundation` output with PiP and Dolby Vision tests, mpv v0.41.0 (opened: https://github.com/edde746/mpv-build).
- Outplayer is closed source; nothing verifiable was opened (UNCONFIRMED).

## 4. KSPlayer and other FFmpeg-based Swift players

- Licence: "KSPlayer defaults to the GPL license (requires open-sourcing your own project code)" and "There is a paid version available under the LGPL license." (opened: https://raw.githubusercontent.com/kingslay/KSPlayer/main/README.md).
- The README's edition table says the GPL edition ships the `KSPlayer` module as "Dynamic Binary, only macOS、iSimulator、tvOS", while the LGPL (paid) edition is "Source code, all Apple platforms" (opened: https://github.com/kingslay/KSPlayer). Read literally, the free edition does not run on a physical iPhone. I did not build it to verify (UNCONFIRMED).
- Features claimed: AVPlayer plus FFmpeg back ends, HLG, HDR10, HDR10+, PiP, hardware decoding and "Low-latency 4K live video streaming" are free; native Dolby Vision, AirPlay, "AVPlayer supports MKV" and "Live streaming recording and seek" are paid (same URLs).
- Maintenance: active, last commit 2026-12-14, version 5.6.2 on 2026-11-02, but four of the last five commit messages are just "update" (opened: https://github.com/kingslay/KSPlayer/commits/main).
- Verdict: not recommended. The core is a binary, iOS needs the paid edition, and the history is opaque to an agent that has to maintain it.
- I found no other maintained FFmpeg-based Swift player worth evaluating.

## 5. What open-source Apple apps use

| App | Engine | Evidence |
|---|---|---|
| Swiftfin (iOS 18+, tvOS 26+, MPL-2.0) | mpv default, AVPlayer second | "MPV is the default and is recommended for the broadest compatibility." (players.md URL above; https://github.com/jellyfin/Swiftfin) |
| AerioTV (IPTV; iOS, iPadOS, tvOS, macOS via the iPad app; AGPL-3.0) | MPVKit | "links MPVKit (mpv v0.41.0 and FFmpeg 8.x...)", PiP on iOS, distributed on the App Store and TestFlight (opened: https://github.com/jonzey231/AerioTV) |
| Streamyfin (Expo, MPL-2.0) | mpv on MPVKit | "Streamyfin plays your files with mpv." (opened: https://github.com/streamyfin/streamyfin) |
| Buffer (macOS IPTV, 7 stars) | libmpv | "A native macOS IPTV player built with SwiftUI and libmpv", Xtream and M3U (opened: https://github.com/wattsjs/buffer) |
| Yattee, IINA | mpv | section 3 |

- Swiftfin's history is the strongest signal. Until 2026 it shipped VLCKit plus AVPlayer. Release 1.7.0 (11 Nov) lists "mpv player", "VLCUI/VLCKit to SwiftVLC" and "Replace `NativePlayer` with `AVMediaPlayerProxy`" (releases URL above). Its current player document describes only mpv and AVPlayer. Whether the SwiftVLC engine still ships is UNCONFIRMED.
- Swiftfin's comparison is the cleanest statement of the trade: mpv gets every container, DTS and TrueHD, bitmap subtitles and iOS PiP; AVPlayer gets AirPlay video, tvOS frame-rate matching and better energy efficiency (players.md URL above; paraphrased).
- AerioTV is the closest existing project to this one and is worth reading before writing any Swift.

## 6. App technology

### Web app in Safari (reusing the TV client)

What plays natively:
- HLS with H.264 in TS or fMP4, HEVC/HDR/Dolby Vision in fMP4 only, AAC/AC-3/E-AC-3 audio, WebVTT or IMSC1 subtitles (section 1 spec URL; rule 5.2 "Subtitles MUST be WebVTT ... or IMSC1 in fMP4").
- hls.js notes that Safari on iOS, iPadOS and macOS has "built-in HLS support through the plain video "tag" source URL" (opened: https://github.com/video-dev/hls.js/blob/master/README.md).

What plays through JavaScript:
- mpegts.js 1.8.0 (Apache-2.0) plays "MPEG2-TS stream with H.264/H.265 + AAC codec transported in http(s) or WebSocket", added AC-3 in 1.7.3 and E-AC-3 in 1.8.0, and supports "iOS Safari with iOS 17.1+ through Apple's ManagedMediaSource API". It needs CORS headers and "mpeg2video is not supported" (opened: https://raw.githubusercontent.com/xqq/mpegts.js/master/README.md).
- hls.js supports "Safari for iOS 17.1+ since HLS version 1.5.0 using Managed Media Source (MMS)" (hls.js URL above).
- So the TV's player code can run on the iPhone for live TS. Real-device behaviour with 1080p50 and HEVC is UNCONFIRMED.
- Plain progressive fMP4 (not HLS) in Safari's `<video>` element, as a way to relay a live remux: UNCONFIRMED; needs a device test.

Limits on iOS:
- **PiP is broken in Home Screen web apps.** WebKit bug 303885, "requestPictureInPicture() ... does not work in Home Screen Web Apps (PWA) on iOS/iPadOS", status NEW, last modified 2026-08-13 (opened: https://bugs.webkit.org/show_bug.cgi?id=303885). It works in a Safari tab. A related bug covers web views (opened: https://bugs.webkit.org/show_bug.cgi?id=252765, NEW).
- **Fullscreen API** is "8.0 (iPad only)"; Screen Wake Lock works in installed web apps from 18.4; Media Session from 15.0 (opened: https://firt.dev/notes/pwa-ios/, updated 13 Oct 2026). On iPhone the video element's own fullscreen is the route (UNCONFIRMED by a source opened today).
- **Install.** "Since iOS and iPadOS 26, every website your users add to the Home Screen opens as a web app by default" (same firt.dev URL), so no manifest or service worker is required.
- **A Home Screen video bug existed in iOS 26:** "video plays on first launch but fails after a cold relaunch", resolved as a duplicate in Oct 2025 (opened: https://bugs.webkit.org/show_bug.cgi?id=300115). Whether the fix shipped is UNCONFIRMED.
- **Background audio** in a Home Screen web app: UNCONFIRMED.
- **Local network.** "Traffic originating from WKWebView, SFSafariViewController, and Safari doesn't require local network access." Web pages reach the Pi with no permission prompt (opened: https://developer.apple.com/documentation/technotes/tn3179-understanding-local-network-privacy.md).
- **Mixed content.** If the page is HTTPS, plain-HTTP media is a problem. `<video src>` requests are upgraded to HTTPS, `fetch()` and XHR are blocked, and upgrades fail for IP-address hosts (opened: https://developer.mozilla.org/en-US/docs/Web/Security/Mixed_content). WebKit moved to "fully enforce the standardized upgrade or block model" in August 2025 (opened: https://bugs.webkit.org/show_bug.cgi?id=297093). Since mpegts.js and hls.js fetch media with `fetch()`, an HTTPS page cannot pull the provider's HTTP stream directly. Either serve the app and the media from the Pi on one origin, or serve the page over plain HTTP.

### One SwiftUI multiplatform target (iOS + macOS + tvOS)

- Precedent is partial. Yattee is native on iOS, tvOS and macOS. Swiftfin covers iOS and tvOS only, and AerioTV runs its iPad app on the Mac (section 5). MPVKit and VLCKit 4 both cover iOS, macOS and tvOS from one package (sections 2 and 3).
- Network rules for a native app:
  - ATS "requires that all HTTP connections made with the URL Loading System ... use HTTPS", and `NSAllowsArbitraryLoadsForMedia` disables it "for requests made using the AV Foundation framework" (opened: https://developer.apple.com/documentation/bundleresources/information-property-list/nsapptransportsecurity.md). mpv and VLC use their own socket code, so ATS should not apply to their stream loads (inference, UNCONFIRMED); the app's own API calls to the Pi over HTTP still need an exception.
  - Local network privacy applies "deep in the networking stack ... BSD Sockets, URLSession". The app needs `NSLocalNetworkUsageDescription`, and the user sees one prompt. VPN interfaces are excluded from the definition, so Tailscale addresses should not trigger it (same TN3179 URL; the Tailscale reading is my inference).
- Cost: a second codebase, Xcode builds, and signing upkeep (section 8).

### Flutter with media_kit

- media_kit 1.2.6 was "published 12 months ago" (opened: https://pub.dev/packages/media_kit). Platforms: Android, iOS, macOS, Windows, Linux, Web. There is no tvOS row, and its iOS section reads "_TODO: documentation._" (opened: https://github.com/media-kit/media-kit).
- A package built on it states: "media_kit renders libmpv through textures, while system-level PiP depends on the AVPlayer path, which is not implemented yet"; PiP on iOS: "No" (opened: https://pub.dev/packages/mova).
- Verdict: rejected. It is stale, has no iOS PiP and no tvOS, and adds a third language. It also cannot target webOS, so it would not replace the web client.

### React Native / Expo

- expo-video wraps AVPlayer on iOS: its docs reference `AVPlayerItem.preferredForwardBufferDuration` and `AVURLAsset`, and it supports PiP, an AirPlay button and tvOS (opened: https://docs.expo.dev/versions/latest/sdk/video/). It inherits every AVPlayer limit from section 1.
- Streamyfin shows that Expo plus a custom native mpv module works (section 5), but that is a custom native module on top of a JavaScript app: more parts, not fewer.
- Verdict: rejected for this project. It only pays off if the React UI were shared with the TV, and a plain web app shares more with less.

### Thin native shell (WKWebView for the UI, native engine for video)

- This keeps one UI codebase and adds a small Swift target containing a web view, an mpv view and a message bridge. It removes Safari's format limits and can restore PiP via mpv's sample-buffer output.
- For the web view's own HTTP loads, the ATS key is `NSAllowsArbitraryLoadsInWebContent`: "all App Transport Security restrictions are disabled for requests made from web views" (ATS URL above). Web-view traffic needs no local-network permission (TN3179 URL above).
- Without the native engine, a web-view-only shell gains nothing over Safari and inherits the web-view PiP bug (252765).
- I found no open-source precedent for exactly this split on Apple platforms. It is a design inference, not a researched fact.

## 7. Making the Pi remux everything to HLS

This is what lets AVPlayer and Safari play natively. What breaks or costs:

- **HEVC needs fMP4 segments**, not TS (rules 1.5 and 1.2, section 1). H.264 channels can stay in TS segments. FFmpeg's `hls` muxer provides the packaging (opened: https://ffmpeg.org/ffmpeg-formats.html, where `hls_playlist_type` and the `temp_file` flag were read; the `hls_segment_type fmp4` option name was not re-read today).
- **No video transcoding is realistic on the Pi 5.** Raspberry Pi's white paper says the Pi 5 has no hardware H.264 encoder and relies on libx264, about 1080p30 in real time (https://pip-assets.raspberrypi.com/categories/685-app-notes-guides-whitepapers/documents/RP-010033-WP-1-H.264%20encoding%20performance%20on%20Raspberry%20Pi%205_series%20computers.pdf; the PDF exceeded the fetch limit, so this is from the search abstract, UNCONFIRMED). The BCM2712 has a hardware decoder for HEVC only (opened: https://www.jeffgeerling.com/blog/2024/can-raspberry-pi-5-handle-4k/, 2024-05-31). Remux and audio transcode are feasible; anything that needs re-encoding 4K or 1080p50 video is not.
- **DTS, TrueHD and MP2 audio must be transcoded** to AAC or AC-3, because they are outside rule 2.5. This is cheap CPU work.
- **PGS and VobSub subtitles cannot be delivered.** Rule 5.2 allows only WebVTT or IMSC1. Bitmap subtitles would have to be burned in, which is video transcoding. Styled ASS loses its styling as WebVTT.
- **Dolby Vision** outside Profile 5 is outside rule 1.9 for HLS. Swiftfin notes AVPlayer plays profile 7.6 as base layer only (players.md URL above).
- **Latency and channel-change time.** Rule 7.5: "Target durations SHOULD be 6 seconds." Shorter segments reduce zap time and delay at the cost of more requests. How far the Pi can shorten this before Safari stalls needs measuring (UNCONFIRMED).
- **Seeking in VOD.** An on-the-fly remux has no finished playlist. The server must either build a full VOD playlist from a keyframe index up front or restart FFmpeg at the seek point. Each restart reopens the provider connection, which matters with `max_connections = 1`. This is design reasoning, not a sourced fact.
- **Away from home.** Every byte goes provider → Pi → phone, so quality is capped by the home uplink. A native engine can connect to the provider directly from the phone.
- **Single connection.** A Pi proxy holds the one allowed connection. That is an advantage (the Pi can arbitrate TV versus phone and serve both screens of the home from the one connection when they show the same channel) and a constraint (a phone playing directly from the provider would knock the TV off).

What it gains: one pipeline serves Safari on iPhone and Mac, AirPlay hand-off, and PiP in a Safari tab, with no native app.

## 8. Personal distribution without the App Store

**Free Apple Account (Personal Team)** (opened: https://developer.apple.com/support/compare-memberships/):
- "You can register up to 10 App IDs, which expire after 7 days."
- "You can install up to 3 apps per device. Provisioning profiles ... will expire 7 days from issuance. You'll need to rebuild and reinstall your app to your device after expiration."
- For an app the household does not build itself, a weekly reinstall from a Mac is a real maintenance burden.

**Paid Apple Developer Program.**
- Development profiles last about one year, and the price is USD 99 per year. Neither figure was on a page I could open as text (UNCONFIRMED; the comparison page renders them as images).
- TestFlight: internal testers are "up to 100 App Store Connect users"; "You can test a build for up to 90 days."; platforms "iOS macOS visionOS tvOS watchOS"; review applies when external testers are invited (opened: https://developer.apple.com/help/app-store-connect/test-a-beta-version/overview-of-testflight/).
- TestFlight for one person works, but every build dies after 90 days, so something must upload a new build at least quarterly. A directly installed development build avoids this.
- Forum threads from October and November 2026 report account-wide TestFlight builds expiring early (https://developer.apple.com/forums/thread/813703, search snippet only, UNCONFIRMED).

**Command-line install** (opened: https://developer.apple.com/documentation/xcode/interacting-with-devices-using-the-command-line.md):
- Pair once: `devicectl manage pair`. "unlock the device before entering `devicectl` commands."
- Install: `devicectl device install app --device <uuid|ecid|udid|name> <path>`
- Launch: `devicectl device process launch --device <uuid|ecid|udid|name> <bundle-identifier-or-path>`
- Use `--json-output` in scripts; Apple says not to parse the terminal text.
- Building with `xcodebuild ... -allowProvisioningUpdates` (and `-allowProvisioningDeviceRegistration` on first use) is from third-party write-ups, not an Apple page opened today (UNCONFIRMED; check `man xcodebuild`).
- The agent can therefore rebuild and reinstall without the Xcode GUI, provided the Mac is on, the Apple ID is signed into Xcode, and the phone is paired and unlocked.

**Mac.** macOS "allows for unsigned code and ad hoc signed code (Xcode displays this as Sign to Run Locally)" (TN3179 URL above). A Mac build for personal use therefore needs no paid account and has no profile to expire (the no-expiry part is my inference, UNCONFIRMED). Apple recommends an Apple-issued identity so that local network privacy tracks the app reliably (same URL).

**Licences in this context.**
- "The GPL does not require you to release your modified version" and "You are free to make modifications and use them privately" (opened: https://www.gnu.org/licenses/gpl-faq.html). A build installed only on the owner's devices is not distribution, so GPL versus LGPL does not constrain a personal app.
- It would matter the day the app is shared. Then use LGPL builds (MPVKit's plain product, VLCKit) or publish the source. AerioTV (AGPL, MPVKit) is on the App Store and TestFlight, which shows GPL-family apps are accepted in practice (AerioTV URL above).

## Recommendation

Three facts drive the ranking. The TV client must be a web app regardless. The Pi sits between provider and clients regardless, because of the single connection and the voice API. And the project is small, so each extra codebase is a standing cost.

### (a) Fastest path to a working, smooth iPhone + Mac client

1. **The TV's web app, opened in Safari, served from the Pi.** No Xcode, no signing, no second codebase. The phone's main job, remote control ("play this on the TV"), works on day one. Playback in two tiers:
   - H.264 channels: relay the provider's HLS through the Pi unchanged, or wrap its TS in TS-segment HLS, and play it in the native `<video>` element (allowed by rule 1.2; untested).
   - HEVC/UHD channels and VOD: the Pi remuxes to fMP4 HLS.
   - mpegts.js over ManagedMediaSource is the lower-latency alternative for live TS and shares code with the TV.
   - Costs: no PiP when installed to the Home Screen (bug 303885); MKV titles with DTS need audio transcode, and PGS subtitles are lost; away from home everything is limited by the home uplink; page and media must share an origin.
2. **A minimal SwiftUI app with MPVKit.** A few days more, plus signing. Worth doing first only if the Safari spike fails on the real 1080p50 and UHD channels.
3. Flutter with media_kit, or Expo: not recommended (section 6).

On the Mac specifically, VLC or IINA pointed at a Pi URL is a zero-work stopgap for playback.

### (b) Best long-term path

1. **One SwiftUI multiplatform target (iOS + macOS, tvOS later) with libmpv, plus AVPlayer as a secondary engine for AirPlay.**
   - Use MPVKit 1.1.1 (LGPL product, mpv 0.42.0, FFmpeg n9.1), or MPVUI if its sample-buffer output and iOS PiP hold up in a spike.
   - It plays the provider's TS, MKV, DTS and bitmap subtitles directly, with VideoToolbox decoding, no transcoding on the Pi and no dependence on the home uplink when away.
   - With `max_connections = 1`, a direct connection from the phone displaces the TV. The app must ask the Pi for the connection first, and the Pi must release its own.
   - It is what Swiftfin, AerioTV and Streamyfin chose in 2026.
   - Costs: a second codebase; a paid developer account is effectively required to avoid weekly reinstalls; MPVKit's Metal path is an unofficial mpv patch; no AirPlay video hand-off from mpv.
   - To limit the second codebase, consider the thin-shell variant (web UI in a WKWebView, native mpv view underneath). It is unproven and needs a spike before committing.
2. **Same app with VLCKit 4** once 4.0 is final. It has an official Swift package and PiP, and VideoLAN is actively fixing IPTV parsing. Today it is a six-day-old beta with a 0.9 GB binary. VLCKit 3.7.5 is the fallback if mpv proves unstable on a particular stream, at the price of no PiP.
3. **Stay on the web app permanently.** Acceptable if the phone is mostly a remote and PiP, DTS and PGS do not matter to the household. It is the cheapest to maintain.

Suggested sequence: build (a)1 now, since it is needed for the TV anyway. Run the device spikes listed below. Start (b)1 only if the spikes or daily use show the web client falling short on the phone.

## Not confirmed

Each item needs either a source I could not open or a test on real hardware.

| Item | Why unconfirmed | How to settle it |
|---|---|---|
| mpegts.js via ManagedMediaSource on a real iPhone with 1080p50 H.264 and with HEVC | Only the README claim was read | Play one H.264 and one HEVC channel through the Pi in Safari on the iPhone |
| AVPlayer rejecting raw MPEG-TS over HTTP | One unanswered 2022 thread plus Swiftfin's table | Point AVPlayer (or Safari) at a Pi-relayed TS URL |
| Plain progressive fMP4 in Safari `<video>` | No source opened | Serve a live fMP4 remux from the Pi and open it in Safari |
| VLCKit 4 AirPlay video hand-off versus mirroring | VLC NEWS says only "Improve AirPlay playback" | Test with 4.0.0-b1 |
| AVPlayer / Safari on the provider's own `m3u8` output | Not probed (rules forbid contacting the provider in this research) | Open one H.264 and one HEVC channel as HLS in Safari via the Pi |
| What the "UHD", "HEVC", "RAW" channels actually contain | Not yet probed | `ffprobe` from the Pi |
| MPVKit and MPVUI on-device: PiP, HDR, stability on long live sessions | Docs only | One-evening SwiftUI spike with both |
| MPVUI's `Libmpv-GPL` licence | Name only | Read its LICENSE and PATCHES.md |
| KSPlayer's GPL edition not running on a physical iPhone | README table read literally | Not worth testing unless KSPlayer is reconsidered |
| VLCKit 3.x hardware decoding, HDR output, AirPlay behaviour, live-stream stutter reports | VideoLAN tracker and forum blocked by a bot wall; snippets only | Open code.videolan.org issues #306, #390, #624 in a browser |
| Community SPM wrappers for VLCKit 3 tracking 3.6.0 | Snippet only | Check koombea/vlckit-spm |
| Whether Swiftfin 1.7 still ships a SwiftVLC engine | Release notes and docs disagree | Read Swiftfin's source |
| No MKV / raw-TS / DTS support added to AVFoundation in iOS 26/27 or macOS 26/27 | Absence of evidence | Skim the AVFoundation release notes for both |
| AVI and MP2 audio in AVPlayer | No Apple statement opened | Test files |
| iPhone video-element fullscreen and background audio in a Home Screen web app | No source opened | Test on device |
| Fix for the iOS 26 Home Screen video-after-relaunch bug (300115/300990) | Marked duplicate, ship status not read | Test on current iOS |
| ATS not applying to mpv/VLC socket loads; Tailscale addresses not counting as local network | My inference from Apple's wording | Run the spike app with no ATS exception |
| Paid programme price (USD 99) and one-year profile lifetime | Page shows them as images | developer.apple.com/programs |
| `xcodebuild -allowProvisioningUpdates` flags | Third-party sources only | `man xcodebuild` |
| Mac ad hoc signed build never expiring | Inference | Build and keep for more than 7 days |
| TestFlight early-expiry incidents, Oct to Nov 2026 | Snippet only | Read forum thread 813703 |
| Pi 5 has no hardware H.264 encoder | Official PDF too large to open; abstract only | Open the white paper |
| Safe minimum HLS segment length on the Pi for fast channel change | Not researched | Measure |
| Outplayer internals | Closed source | None needed |

## Verification

Adversarial check done 2026-12-23 by a second agent. Every URL below was opened today unless it is marked "search result only". Quotes taken from raw files (GitHub raw, Apple `.md` endpoints, release feeds, the WebKit blog, MDN, firt.dev) are verbatim; quotes from Apple forum threads, WebKit Bugzilla, the HLS authoring spec, the Tailscale and Raspberry Pi pages came through a fetch tool that summarises, so treat their wording as close but not guaranteed exact. No provider or stream was contacted. "Not re-checked" means the sub-point was not opened again.

### Verdicts

| # | Claim | Verdict | Correction or addition |
|---|---|---|---|
| 1 | HEVC in HLS must be fMP4; Apple will not support HEVC in TS; UHD channels "therefore" need repackaging on the Pi | Partly | The spec and the Apple statement are confirmed. "On the Pi" is one of three places the repackaging can happen. See note 1 |
| 2 | AVPlayer does not play raw MPEG-TS over HTTP, MKV or WebM | Partly | MKV now independently confirmed; raw live TS still rests on indirect evidence. See note 2 |
| 3 | MediaExtension is macOS / Mac Catalyst only; nothing new in AVFoundation | Confirmed | Stronger than the report says. See note 3 |
| 4 | Swiftfin 1.7.0 added mpv and made it default; AerioTV and Streamyfin use MPVKit | Confirmed | The facts hold; "the ecosystem converged on libmpv" does not. See note 4 |
| 5 | MPVKit 1.1.1 contents, products, minimums, demo flags, README caveats | Confirmed | Every stated fact holds. The report dropped the README's next line, which sends production users to another engine. See note 5 |
| 6 | mpv iOS PiP needs sample-buffer output; no AirPlay hand-off; AirPlay "therefore" needs HLS from the Pi | Partly | First two parts confirmed. The "therefore HLS from the Pi" step is wrong. See note 6 |
| 7 | VLCKit 3.7.5 stable, 4.0.0-b1 first beta with Package.swift, 874 MB, PiP and HDR in 4.0, LGPLv2.1 | Confirmed | See note 7 |
| 8 | Web route works on iPhone in principle with mpegts.js 1.8.0 over ManagedMediaSource | Partly | The version is wrong for iOS 26+, and an AirPlay condition was missed. See note 8 |
| 9 | PiP broken in Home Screen web apps (bug 303885); Fullscreen API iPad-only; iOS 26 opens any site as a web app | Confirmed | See note 9 |
| 10 | HTTPS page cannot fetch HTTP media; serve everything from the Pi; web content needs no local-network permission; VPN excluded | Confirmed | A consequence of choosing plain HTTP was missed. See note 10 |
| 11 | HLS remux cannot carry PGS/VobSub, needs audio transcode for DTS/TrueHD/MP2, no video re-encode on the Pi 5 | Confirmed | The "no hardware encoder" point is now sourced. See note 11 |
| 12 | Free signing 3 apps / 7 days; TestFlight 90 days; devicectl install and launch | Confirmed | Price now sourced; paid profile lifetime still unsourced. See note 12 |

### Notes

**1. HEVC and fMP4.**
- Rules 1.2, 1.5 and 1.39 read as quoted; the spec's last revision entry is 2025-06-26 (https://developer.apple.com/documentation/http-live-streaming/hls-authoring-specification-for-apple-devices). The June 2020 Apple answer reads as quoted and has no later reply (https://developer.apple.com/forums/thread/132291).
- Independent 2026 confirmation: AetherEngine's format notes say "AVFoundation builds no video track for HEVC in MPEG-TS", and that a live master advertising HEVC but delivering MPEG-TS "reaches `readyToPlay` with no video track" (https://raw.githubusercontent.com/superuser404notfound/AetherEngine/main/docs/formats.md).
- Overstated inference: HEVC-in-TS cannot reach AVPlayer or Safari *natively*, but the repackaging need not be on the Pi. It can also happen in the browser (mpegts.js transmuxes TS to fMP4 for Managed Media Source, note 8) or in a native app on the phone (note 6). The Pi is the only place that serves native `<video>` HLS and AirPlay from a web page.
- Missed: rule 1.10, "use `'avc1'`, `'hvc1'`, or `'dvh1'` rather than `'avc3'`, `'hev1'`, or `'dvhe'`", and the CODECS table marks `hev1` "Use not recommended" (same spec URL). The Pi's fMP4 remux must tag HEVC as `hvc1` (FFmpeg `-tag:v hvc1`; the flag itself was not re-read today).

**2. AVPlayer and raw TS / MKV.**
- Thread 710481 reads as quoted: udpxy HTTP MPEG-TS, error -12939 "byte range and no content length - error code is 200", no Apple reply (https://developer.apple.com/forums/thread/710481).
- Swiftfin's table is a Jellyfin direct-play profile, not a test of a live HTTP TS stream, so it is weaker evidence for raw TS than the report implies (https://raw.githubusercontent.com/jellyfin/Swiftfin/main/Documentation/players.md).
- MKV is now measured: AetherEngine's benchmark of 2026-09-24 on macOS 27.0 records AVPlayer refusing Matroska with "This media format is not supported." (https://raw.githubusercontent.com/superuser404notfound/AetherEngine/main/docs/comparison.md; the benchmark is run by that engine's author).
- Raw live TS: the same project demuxes "Raw live MPEG-TS over HTTP" itself and feeds AVPlayer through a local loopback, which is consistent with AVPlayer not taking it directly, but is not a statement that it cannot (formats.md URL above). A device test is still required.
- Swiftfin's audio note says AVPlayer supports PCM "in AVI", so AVI is not flatly unsupported for every codec; this does not help with typical Xvid/DivX AVI files (players.md URL above).

**3. Nothing new from Apple.**
- MediaExtension availability is still exactly "macCatalyst: 18.0 -" and "macOS: 15.0 -" (https://developer.apple.com/tutorials/data/documentation/mediaextension.md).
- The AVFoundation updates page still has one section, June 2024 (https://developer.apple.com/tutorials/data/documentation/updates/avfoundation.md).
- Safari 27, 27.2 and 27.3 release notes contain no new container support, no PiP fix for Home Screen web apps and no iPhone Fullscreen API (https://developer.apple.com/tutorials/data/documentation/safari-release-notes/safari-27-release-notes.md, .../safari-27_2-release-notes.md, .../safari-27_3-release-notes.md; 27.3 is dated 2026-12-14 per search result, not re-read).
- With the macOS 27.0 measurement in note 2, "no MKV in AVPlayer" is evidence, not just absence of evidence, for macOS 27. For iOS 27 it remains an inference.

**4. What the open-source apps use.**
- Dates confirmed from the release feeds: Swiftfin 1.7.0 on 2026-11-11, 1.7.2 on 2026-12-15 (https://github.com/jellyfin/Swiftfin/releases.atom). players.md reads "MPV is the default and is recommended for the broadest compatibility."
- Swiftfin does not use MPVKit. Release 1.7.2 lists "Update MPVUI", and MPVUI ships its own libmpv build (https://github.com/jellyfin/Swiftfin/releases, https://raw.githubusercontent.com/LePips/MPVUI/main/Package.swift).
- AerioTV links "MPVKit (mpv v0.41.0 and FFmpeg 8.x ...)" as a dynamic XCFramework, is AGPL-3.0-or-later, and is on the App Store and TestFlight. It is therefore two MPVKit releases behind 1.1.1 (https://raw.githubusercontent.com/jonzey231/AerioTV/main/README.md). Latest release 1.8.45 on 2026-11-16.
- Streamyfin credits "the native mpv player on top of MPVKit" (https://raw.githubusercontent.com/streamyfin/streamyfin/develop/README.md).
- The report missed **Lume** (https://github.com/bilipp/Lume, AGPL-3.0, release 3.6.0 on 2026-12-20). It is a single SwiftUI codebase for iOS 18, macOS 15, tvOS 18 and visionOS 2 with Xtream Codes and M3U, on the App Store. That is closer to this project than AerioTV, which runs its iPad app on the Mac. Lume ships five engines with automatic fallback, default order "AetherEngine → Lume Engine → KSPlayer → VLCKit → AVPlayer". libmpv is not among them.
- So in late 2026 the open-source Apple apps split between libmpv (Swiftfin, AerioTV, Streamyfin, Yattee, IINA) and FFmpeg-plus-AVPlayer engines (Lume). AetherEngine's README also lists about 25 apps using it, but that list is self-submitted and most entries are closed-source store apps, so Lume is the one independent corroboration. "Converged on libmpv" overstates it.

**5. MPVKit.**
- Confirmed: 1.1.1 published 2026-12-14 with mpv v0.42.0 and FFmpeg n9.1 (https://github.com/mpvkit/MPVKit/releases.atom); products `MPVKit` and `MPVKit-GPL`, minimums macOS 12, iOS 15, tvOS 15, visionOS 1 (Package.swift); demo sets `vo=gpu-next`, `gpu-api=vulkan`, `gpu-context=moltenvk`, `hwdec=videotoolbox` and carries the HDR FIXME and the Metal-validation warning (demo file URL in section 3).
- Omitted: the README's lines 7 to 9 read "MPVKit is only suitable for learning `libmpv` and will not be maintained too frequently." followed by "For production use, consider try using [AetherEngine](https://github.com/superuser404notfound/AetherEngine)" (https://raw.githubusercontent.com/mpvkit/MPVKit/master/README.md). The report quoted the first sentence and argued the release cadence contradicts it. The maintainer's own advice is to use something else in production.

**6. PiP and AirPlay with mpv.**
- Confirmed: "iOS picture in picture requires sample-buffer output" and "Sample-buffer output is the default" (https://raw.githubusercontent.com/LePips/MPVUI/main/Build/RENDERING.md). Swiftfin's note 2 on AirPlay reads as quoted.
- Wrong step: AirPlay video hand-off needs AVPlayer, but not HLS from the Pi. It can be produced on the phone. AetherEngine remuxes on the device and serves AVPlayer over a loopback ("the engine's local server feeding AVPlayer"), which keeps AirPlay video and native PiP (https://raw.githubusercontent.com/superuser404notfound/AetherEngine/main/docs/features.md). Lume hands the current stream to AVPlayer when a receiver is picked (Lume README).
- Corrections to section 3: MPVUI does have tagged releases, 0.5.0 (2026-09-29) to 0.12.0 (2026-12-21) (https://github.com/LePips/MPVUI/releases.atom). Its minimums are iOS 18, macOS 15, tvOS 18, and its binary target is named `Libmpv-GPL` (MPVUI Package.swift). The binary's actual licence was not established.

**7. VLCKit.**
- Confirmed: tags 3.7.5 (2026-10-30) and 4.0.0-b1 (2026-12-17) (https://github.com/videolan/vlckit/tags); Package.swift as described; `VLCKit-4.0-20261217-1231.zip` is 874 MB and `MobileVLCKit-3.7.5-...tar.xz` is 233 MB (https://download.videolan.org/cocoapods/prod/); PiP, unified framework and removal of static builds under 4.0.0 (VLCKit NEWS); the AVSampleBufferDisplayLayer output and "Add Picture-in-Picture support for macOS and iOS/tvOS libvlc drawables" in VLC NEWS; README says "LGPLv2.1 or later".
- The 3.0 branch NEWS has no PiP entry in any 3.x version (https://raw.githubusercontent.com/videolan/vlckit/3.0/NEWS).
- Addition: Dolby Vision and improved HDR10 display arrived only in 4.0.0-a26 on 2026-11-09 (https://github.com/videolan/vlckit/releases.atom). Lume already ships "VLCKit 4 (libVLC)" with PiP in an App Store app, so the 4.0 pre-releases are in production use somewhere.
- Not re-checked: "3.7.0 updates to libvlc 3.0.22".

**8. Web route on iPhone.**
- mpegts.js 1.8.0 was published 2024-12-24. It is not the current release and it is not sufficient on iOS 26 or later. v1.8.1 (2026-08-06) lists "Fixed iOS 26 MediaSource / ManagedMediaSource detection" and "Fixed playback stuck issue that occurred on iOS 26 Safari / macOS 26.5 Safari". v1.8.2 (2026-08-14) repairs the Web Worker options that 1.8.1 broke. Use 1.8.2 or later (https://github.com/xqq/mpegts.js/releases.atom).
- Missed condition, verbatim from WebKit: "Note that support for Managed Media Source is only available when an AirPlay source alternative is present, or remote playback is explicitly disabled." (https://webkit.org/blog/14735/webkit-features-in-safari-17-1/). So the mpegts.js path either sets `disableRemotePlayback` and gives up AirPlay, or supplies an HLS `<source>` alternative from the Pi. hls.js issue 6482 (open, last activity May 2025) documents how fragile the alternative-source route is (https://github.com/video-dev/hls.js/issues/6482).
- Known WebKit defects on this path: bug 305712, "REGRESSION (iOS 26.2): ManagedMediaSource Cold Start Failure" when appending to several SourceBuffers at once, status NEW; the workaround is sequential appends (https://bugs.webkit.org/show_bug.cgi?id=305712). Safari 27.2 fixed "`ManagedMediaSource` not firing the `startstreaming` event when seeking to a time that is not buffered, which could stall playback" (Safari 27.2 release notes URL above).
- The mpegts.js tracker has open, unanswered iOS reports (#171 on iOS 17.3.1, #226 on iOS 18 with `enableWorkerForMSE`) (https://github.com/xqq/mpegts.js/issues?q=is%3Aissue+iOS+OR+ManagedMediaSource+OR+Safari+sort%3Aupdated-desc).
- Net: "works in principle" stands, but treat native HLS as the default iPhone path and mpegts.js as the option to prove, not the reverse.

**9. Home Screen web app limits.**
- Bug 303885 is still NEW, reported 2025-12-09, last modified 2026-08-13, tracked as rdar://121964774. The latest comment (2026-07-31) reproduces it on iOS 26.6 (https://bugs.webkit.org/show_bug.cgi?id=303885). No iOS 27 report either way.
- Useful detail from that comment: in standalone mode `document.pictureInPictureEnabled` returns true while `webkitSupportsPresentationMode('picture-in-picture')` returns false. Feature-detect with the prefixed call.
- "Added support for any website to become a web app on iOS or iPadOS" is in Apple's Safari 26 release notes (https://developer.apple.com/tutorials/data/documentation/safari-release-notes/safari-26-release-notes.md).
- firt.dev re-opened: "Fullscreen ✅ 8.0 (iPad only)", "Screen Wake Lock ✅ 16.4 (18.4 for installed PWAs)", and "Since iOS and iPadOS 26, every website your users add to the Home Screen opens as a web app by default" (https://firt.dev/notes/pwa-ios/). caniuse showing partial support through 27.2 is a search result only.

**10. Mixed content and local network.**
- Bug 297093 is RESOLVED FIXED, committed 2025-08-14 (https://bugs.webkit.org/show_bug.cgi?id=297093). TN3179 reads as quoted, including "Such interfaces include Wi-Fi and Ethernet, but not cellular (WWAN) or VPN" (https://developer.apple.com/tutorials/data/documentation/technotes/tn3179-understanding-local-network-privacy.md).
- Missed: the report offers "serve the page over plain HTTP" as an equal alternative. A plain-HTTP origin is not a secure context, so the Screen Wake Lock API is unavailable ("available only in secure contexts (HTTPS)", https://developer.mozilla.org/en-US/docs/Web/API/Screen_Wake_Lock_API), and "Service workers are only available in secure contexts" (https://developer.mozilla.org/en-US/docs/Web/API/Service_Worker_API). Those two are the only sourced losses; whether either matters for this app is a design question.
- Optional remedy, to spike and not to assume: `tailscale serve` on the Pi provisions TLS certificates "for your unique tailnet DNS name" and is "available only within the tailnet" (https://tailscale.com/kb/1312/serve). Phone and Mac could use `https://<pi>.<tailnet>.ts.net`; the Pi proxies the provider's HTTP, so nothing is mixed. Costs: the phone must run Tailscale at home too, and the phone and the TV (not on the tailnet, plain-HTTP LAN address) end up on different origins.

**11. Remux limits.**
- Rules 5.2, 2.2 and 2.5 read as quoted. DTS appears nowhere in the spec; MP3 appears only in the CODECS table (spec URL above).
- The report's UNCONFIRMED point is now sourced from Raspberry Pi's own documentation: "Raspberry Pi 5 uses software video encoders." (https://www.raspberrypi.com/documentation/computers/camera_software.html).
- The Geerling post reads as quoted: "there's only a hardware decoder for HEVC (H.265)", dated 2024-05-31. It says nothing about encoding.

**12. Signing and distribution.**
- Free-account limits, TestFlight's "up to 90 days" and "up to 100 App Store Connect users", and the `devicectl` commands all read as quoted.
- Price, previously UNCONFIRMED: "The Apple Developer Program annual fee is 99 USD" (https://developer.apple.com/support/enrollment/).
- Still unverifiable: the one-year lifetime of paid development profiles. No Apple page stating it was found.
- Not evaluated by the report: SideStore-style on-device refresh as a way round the 7-day limit. Search results only (nothing opened) say iOS 26.4 broke SideStore's refresh method. Do not plan around it.

### Missed entirely

1. **AetherEngine** (https://github.com/superuser404notfound/AetherEngine). A fourth engine class the report did not consider, and the one MPVKit's README recommends for production.
   - Design: "FFmpeg demuxes. VideoToolbox decodes. AVPlayer handles Dolby Atmos." Picture is presented by AVPlayer where possible, with a software path otherwise.
   - Fit: its format table lists "Raw live MPEG-TS over HTTP | Yes", described as "a tuner, a tuner proxy, or an IPTV panel's continuous form of a channel", with handling for panels that send in bursts and a per-account memory on Xtream panels (formats.md URL above).
   - PiP on iOS and macOS on both paths; AirPlay video through the native path (features.md URL above).
   - Licence "LGPL-3.0 with an App Store exception"; FFmpeg as dynamic LGPL-2.1+ frameworks with no GPL parts (https://raw.githubusercontent.com/superuser404notfound/AetherEngine/main/docs/licensing.md).
   - Requirements: iOS 17.4, tvOS 17.4, macOS 14.4, Xcode 27 (Swift 6.4). Swift package, latest 7.85.0 on 2026-12-21.
   - It fetches bytes through "its own `AVIOReader` over `URLSession`" (formats.md), so, unlike mpv or VLC sockets, App Transport Security applies to the plain-HTTP provider or Pi URL and the app needs an ATS exception (inference from that sentence plus the ATS page in section 6; not tested).
   - Risks: one author; first release 1.0.0 on 2026-05-13; about 496 changelog entries and seven major (API-breaking) versions in seven months; the README says it is "vibe-coded ... in close pair-programming with Claude" (README and CHANGELOG.md in that repo). Its power figures (libmpv about 890 mW of GPU power against about 40 mW at 4K HDR on an M1) are the author's own benchmark and were not reproduced.
2. **Lume** as the closest open-source reference, and its engine-fallback design (note 4).
3. **The Managed Media Source AirPlay condition** and the **mpegts.js 1.8.1 / 1.8.2 iOS 26 fixes** (note 8).
4. **`hvc1` tagging** for HEVC fMP4 (note 1).
5. **Secure-context cost of plain HTTP**, and `tailscale serve` as the remedy (note 10).
6. **External-player hand-off as a zero-code fallback.** Lume hands streams to "Infuse, VLC or VidHub — via their deep-link APIs" (Lume README). The web app could do the same on iPhone for a title Safari cannot play. The VLC scheme `vlc-x-callback://x-callback-url/stream?url=...` is from search results only and was not tested on current iOS.
7. **Energy use of libmpv on a phone.** Swiftfin marks MPV's energy consumption as partial because of software decoding for some codecs (players.md); AetherEngine's benchmark claims a large GPU-power gap even with hardware decoding. Neither is a measurement on an iPhone. Add battery and heat to the device spike.

### Does the recommendation hold?

**(a) Fastest path: holds, with three changes and one option.**
- Make native HLS from the Pi the default iPhone playback path and mpegts.js the path to prove. Pin mpegts.js at 1.8.2 or later and decide the AirPlay question explicitly (`disableRemotePlayback`, or an HLS alternative source).
- Tag HEVC fMP4 as `hvc1`.
- Option, not a requirement: HTTPS for phone and Mac through `tailscale serve`, only if Wake Lock or a service worker turns out to be needed (note 10).
- (a)2 names MPVKit as the fallback engine. The engine caveat under (b) applies there too.
- Detect PiP with `webkitSupportsPresentationMode`, and tell the user to use a Safari tab, not the Home Screen icon, for PiP.

**(b) Best long-term path: the shape holds, the engine choice does not.**
- "One SwiftUI multiplatform target with a native engine" stands. "libmpv via MPVKit 1.1.1" should not be fixed in advance.
- Replace (b)1's engine line with a two-engine spike on the real channels: AetherEngine against libmpv (MPVUI first, MPVKit second). Judge on raw-TS zap time, 1080p50 smoothness, long-session stability, PiP, AirPlay, battery, and how often the dependency breaks its API.
- If AetherEngine wins, the "AVPlayer as a secondary engine for AirPlay, fed by Pi HLS" item disappears, because the engine already presents through AVPlayer.
- If libmpv wins, prefer MPVUI (maintained by a Swiftfin maintainer, PiP built in, used by Swiftfin 1.7.2) over raw MPVKit, and accept iOS 18 / macOS 15 as the floor.
- Read Lume's source as well as AerioTV's before writing Swift.
- (b)2 (VLCKit 4 once final) and (b)3 (stay on the web app) are unchanged.

The sequence is unchanged: build the web client first, run the device spikes, and start the native app only if the phone needs it.
