# Gap: is native live HLS broken on webOS 26 (firmware 43.21.x)?

Researched 2026-12-23. All URLs below were opened on that date. Quotes from GitHub (lennylxx, TiviBro, iptv-remux, stremio-origin, jellyfin-webos #327) were read raw through the GitHub API and are verbatim. LG forum, Emby, Plex and NextPVR pages were read through a page summarizer, so their short quotes are as that tool returned them. Two items were seen only as search or listing entries and are marked so.

## Answer

**No evidence shows a separate native-HLS regression, and the best evidence says native live HLS (TS segments) plays on webOS 26.** The "HLS loops too" claim rests on uninstrumented forum posts and on one project whose failing test was confounded. Four independent sources show live HLS playing on 43.21.x / Chromium 132, and a field-log analysis done for this report is consistent with PR #124: the short loop shows up on raw TS on the TV's own player, not on HLS and not on MSE.

Status by delivery shape on webOS 26 (Chromium 132, platform 11.x):

| Shape | Result | Evidence | Confidence |
|---|---|---|---|
| Native TS, default `URI` transport, TV connects straight to a one-connection provider | Fails: picture after about 2 s, then end or dry buffer, then reconnect loop | PR #124 proxy trace; lennylxx maintainer reproduction; TiviBro field logs | High (3 sources) |
| Native TS, `URI`, behind a proxy that answers the UA-less probe requests from bytes it already holds | Played a 4K channel "continuously" | PR #124, one test on one C5 | Medium (1 test) |
| Native TS, `PLEX` transport | Plays over one connection | lennylxx doc and maintainer test; shipped in v1.20.0 (2026-12-12); no bug report against it through 2026-12-22 | Medium (1 repo) |
| Native HLS, TS segments | Plays; logged runs of 5 to 12 minutes on a one-connection account, each ended by `MEDIA_ERR_DECODE` and cleared by a reload in about 1 s. No 1 to 5 s loop | PR #124; stremio-origin #81; TiviBro field logs (4 TVs) | Medium |
| Native HLS, fMP4 segments, live | **UNCONFIRMED**. No report either way on webOS 26 | none | none |
| MSE, mpegts.js | Plays, including 4K HEVC 50 fps with 0 dropped frames | PR #124; TiviBro field logs (13 TVs) | High |
| MSE, hls.js | Plays (hls.js 1.5.20) | TiviBro field logs (9 TVs) | Medium |
| Re-encode on the server | Not needed by any of the above | see "iptv-remux" below | Medium |

## Evidence

### 1. The reports that say "HLS fails too" do not isolate HLS

- [LG forum 28358](https://forum.webostv.developer.lge.com/t/webos-26-firmware-43-21-71-live-stream-hls-mpeg-ts-playback-loop-buffer-underrun-bug-on-c3-oled/28358) (2026-08-28, OLED55C34LA, firmware 43.21.71): three unnamed apps, "raw MPEG-TS and HLS", plays 2 to 3 s, jumps back 1 to 2 s, repeats. No connection limit, no player engine, no trace.
- [LG forum 28471](https://forum.webostv.developer.lge.com/t/ebos-26-live-iptv-streams-freeze-after-1-2-seconds-on-oled65c6-all-apps-ts-hls/28471) (2026-10-13, OLED65C6): Hot IPTV, SmartOne, IBO Player, IPTV Smarters; "HLS (output=m3u8 / hls): same issue"; VOD from the same provider plays. No firmware, no connection limit.
- [LG forum 28360](https://forum.webostv.developer.lge.com/t/bug-report-live-iptv-streams-freeze-after-1-2-seconds-on-webos-26/28360) (2026-08-28, 55QNED70B6C): TS freezes after 1 to 2 s, but HLS "doesn't start, shows No Signal". That is a different symptom from a loop.
- [LG forum 28652](https://forum.webostv.developer.lge.com/t/urgent-live-iptv-freezing-and-playback-problems-after-recent-webos-updates/28652) (2026-12-11): a technician's general complaint; no format is named.
- Why these do not count as HLS evidence: the app's "HLS" switch on an Xtream panel only swaps the provider URL to `.m3u8`. Providers refuse or break that URL often. TiviBro logs on webOS 26 show `manifestLoadError (HTTP 405)` and `407` for the provider's `.m3u8` while `.ts` on the same account worked ([#405](https://github.com/ohmybahgosh/TiviBro/issues/405), [#489](https://github.com/ohmybahgosh/TiviBro/issues/489)). A consumer app that then falls back to TS shows the TS fault under an "HLS" label. This is an INFERENCE; none of the four threads has the data to test it.
- LG staff answered every thread with a redirect to customer service. Latest such reply: 2026-12-15 (thread 28652).

### 2. Reports that live HLS plays on webOS 26

- [lennylxx PR #124](https://github.com/lennylxx/webos-iptv-player/pull/124) (2026-12-03, OLED77C5ELB, firmware 43.21.96, webOS 11.2.0, account with `max_connections: "1"`): "HLS from the same TV plays fine." and "HLS isn't affected because each segment is a short separate request." The same author measured the TS fault with a logging proxy, so this is the only instrumented HLS statement.
- [stremio-origin/webos #81](https://github.com/stremio-origin/webos/issues/81) (2026-11-17, OLED65C5AUA, webOS 11.2.0, native app using the Luna media service): live `.m3u8` hung only because `mediaTransportType: "HLS"` was placed inside `option`. "With it moved there, live sports start right away on my C5." Closed as fixed 2026-12-03.
- [beyildirim/iptv-remux](https://github.com/beyildirim/iptv-remux) (2026-11-10, firmware 43.21.x): its working end state is HLS with 3 s TS segments (`-f hls -hls_time 3 -hls_list_size 20 -hls_flags delete_segments+program_date_time`) played by Hot IPTV on the TV. So this repo is itself a report that live HLS plays on 43.21.x through a consumer app. Hot IPTV's player path (native or MSE) is not known, so it does not prove native HLS.
- TiviBro field logs: see section 3.

### 3. TiviBro field logs (new analysis for this report)

[ohmybahgosh/TiviBro](https://github.com/ohmybahgosh/TiviBro) (MIT, v0.6.0-alpha.366 on 2026-12-23) lets users send a problem report from the TV; each becomes a public issue with the player log. The log names the engine for every start: `native` is `video.src = url; video.load()` with no type and no `mediaOption` (checked in `app/js/player.js`, function `nativeEngine`), `ts` is mpegts.js 1.8.0, `hls` is hls.js 1.5.20 (`app/vendor/PATCHES.md`).

Method: all 403 issues were downloaded on 2026-12-23; 36 carry a `Web0S` user agent with `Chrome/132`. Starts were de-duplicated by TV model, time, channel and engine (reports repeat earlier sessions). A "clean run" lasts from the first frame to the first reconnect, dry buffer, frozen picture or player error, or to the next channel change. Movies and DASH were left out.

| Engine and URL (webOS 26, about 20 TVs) | Starts | Reached first frame | Disrupted within 60 s | Clean runs of 60 s or more | of 5 min or more | TVs |
|---|---|---|---|---|---|---|
| TV's player, `.m3u8` (native HLS) | 265 | 189 | 5 | 43 | 25 | 4 |
| TV's player, `.ts` (native TS, `URI`) | 122 | 90 | 70 | 1 | 0 | 4 |
| mpegts.js, `.ts` (MSE) | 400 | 218 | 21 | 48 | 15 | 13 |
| hls.js, `.m3u8` (MSE) | 194 | 97 | 3 | 16 | 7 | 9 |

For comparison, the TV's player on `.ts` on webOS 25 and older in the same tracker: 922 first frames, 180 disrupted within 60 s (20 percent), 218 clean runs of 60 s or more.

Three logs worth reading:

- [#405](https://github.com/ohmybahgosh/TiviBro/issues/405) (2026-12-13, 55NU840B6LA, webOS 11.2.0): the TV's player on a `.ts` URL shows a picture after about 2 s, then "Buffer ran dry" 1 to 4 s later, then "No data from the provider, reconnecting", 13 times in a row on one channel. On another channel (stream 84691) the TV's player ran dry six times in a row after 6 to 18 s each; mpegts.js on the same URL then played 2 min 48 s until the provider closed the connection. This is the forum symptom, on raw TS. The account's connection limit is not in the log, so this row fits PR #124 but does not prove the same cause.
- [#306](https://github.com/ohmybahgosh/TiviBro/issues/306) (2026-12-06, OLED48C22LB, a 2022 C2 on webOS 11.2.0, `connections=1/1`): the TV's player on the provider's `.m3u8` ran 8 min 5 s, 5 min 43 s and 12 min 15 s, each ended by `TV player error code 3` and restarted in about 1 s. No loop-back. INFERENCE, upper bound only: after the last restart the next player line is a channel change 3 h 20 min later with no "App hidden" line between; the log carries no dates, so an unbroken run and a TV in standby cannot be told apart.
- [#477](https://github.com/ohmybahgosh/TiviBro/issues/477) (2026-12-20, OLED77C6ELB, webOS 11.1.0): native HLS including 3840x2160; 13 clean runs of over a minute, 8 over five minutes (the longest gaps between player lines are 1 to 2 h, with the same standby caveat); one 4K channel threw `error code 3` after 47 to 51 s repeatedly.

Limits of this data: reports are self-selected and biased to failures; channel changes cut runs short; native TS is dominated by one TV (83 of 90 first frames; the longest native TS run on any webOS 26 set is 153 s) and native HLS by one TV (115 of 189); firmware build numbers are not logged; segment type of the providers' HLS is not logged (Xtream panels emit TS segments, so fMP4 stays untested).

### 4. Why iptv-remux needed a re-encode (and why that does not transfer)

README history, verbatim: "1. remux `-c copy` + genpts -> played, but ~5s loop-back every 15-20s ... 3. full re-encode (deint + bf 0) -> stable". Three confounders:

- The upstream "drops its HTTP connection every ~30-90s", "with corrupt packets and timestamp discontinuities at each reconnect". Copy passes those through; a re-encode rebuilds timestamps.
- The source was interlaced 1080i; the re-encode also deinterlaces to 1080p50.
- Copy was tried first, before the paced 1x feed and stable segment numbering existed (steps 6 and 7 fixed "connecting loops" caused by the proxy itself). The README records no retry of copy afterwards.

Loop-back on copied HLS segments also predates webOS 26. [jellyfin-webos #327](https://github.com/jellyfin/jellyfin-webos/issues/327) (2026-09-19 comment, OLED55C46LA on webOS 25, VOD): with video copied, "It freezes on any segment over about 10 seconds", the client re-requests the two short neighbours about 70 times a second, and "Position jumps backwards over exactly the range the long segment covers." Forcing a video re-encode makes "the segments come out even" and cures it. [Emby thread 149767](https://emby.media/community/topic/149767-lg-app-1051-freezes-on-hls-streams-with-video-copy-remux-audio-transcode-segment-durations-dont-match/) (2026-09-17, OLED65B39LA, webOS 25, VOD): the TV loops on the same two segments when video is copied and keyframes are 1 to 13 s apart; re-encoding plays. INFERENCE: the iptv-remux loop-back was this older native-HLS intolerance of irregular or discontinuous copied segments, triggered by its upstream, and not proof that webOS 26 cannot play copied HLS.

### 5. Other trackers checked

- jellyfin-web and jellyfin-webos: no issue naming webOS 26 live TV or firmware 43.21 (repo searches 2026-12-23). #327 is VOD and mixes webOS 25 and 26 sets.
- Emby: not searched for webOS 26 live TV. Only thread 149767 (webOS 25, VOD) was read.
- Kodi (xbmc/xbmc): a repo search lists the webOS 26 items as audio and decoder fixes by title (#29008 "Audio not working on webOS 26", PR #29118); none is titled as live IPTV looping. The items themselves were not opened. Kodi demuxes itself and feeds LG's decoders, so it does not test native HLS.
- Plex forum: a thread titled "[BUG] 2027.0.0 Live TV causing app buffering and crash LG WebOS 43.21.96" (2026-12-08, 0 replies) appeared in a search result for the [lg-webos tag list](https://forums.plex.tv/tag/lg-webos); neither the list nor the thread body was opened. UNCONFIRMED.
- NextPVR LG app (raw TS, [thread](https://forums.nextpvr.com/showthread.php?pid=610902), 2026-07-30 to 2026-08-05): black screen on a webOS 26 set, "it's definitely a WebOS 26 thing"; the developers changed Range and Content-Range handling. INFERENCE: this fits a new extra request on TS; the fix was not confirmed in the thread.
- IPTVnator TV: [PR #2710](https://github.com/4gray/iptvnator/pull/2710) (2026-12-22) retries interrupted native starts; tested only on a webOS 4 emulator. No webOS 26 data.
- hls.js [#8014](https://github.com/video-dev/hls.js/issues/8014): a webOS regression after 1.6.15 with no TV model or OS version. Not usable, but a reason to pin the hls.js version.
- lennylxx tracker since v1.20.0: 13 new issues and PRs between 2026-12-13 and 2026-12-22 (#128 to #140), none titled as PLEX failing or HLS failing on webOS 26. Eleven days of silence is weak support, not proof.

### 6. Firmware

- No build newer than 43.21.96 and no LG release note mentioning live streams was found (searches for 43.21.98, 43.21.99, 43.22, 43.30, 43.31 on 2026-12-23). UNCONFIRMED that none exists; LG publishes notes per model and region.
- A YouTube community post says the C4 "has finally gotten the requested fixes" in 43.21.96 ([post](https://www.youtube.com/post/UgkxvzaZ1ozc161wCv2AgX3Y2a9WpT92laCa), text truncated, no mention of IPTV). PR #124 reproduced the TS fault on 43.21.96 on 2026-12-03, and thread 28652 reports ongoing failures on 2026-12-11 to 2026-12-15. I trust PR #124: the TS probe is still present in 43.21.96.
- Platform versions in TiviBro logs: upgraded 2022 to 2025 sets all report 11.2.0; 2026 sets report 11.0.0 (OLED65C66LB), 11.1.0 (OLED77C6ELB) or 11.2.0 (QNED B6 sets, OLED65C6ELB, OLED42C61LA). All are Chromium 132.0.6834.207. Gate on the Chromium major version.

## What this decides

1. **Pass-through relay plus `PLEX` is a sound first rung on Chromium 132.** Use both levers together, because each has one source: the relay holds the single upstream connection and answers the extra UA-less requests from held bytes with a chunked 200; the app declares `video/mp2t;mediaOption=%7B%22mediaTransportType%22%3A%22PLEX%22%7D`.
2. **First fallback: mpegts.js over MSE, fed by the same relay.** This order is a judgment, not a finding that HLS fails: mpegts.js has the widest evidence on webOS 26 (PR #124 plus 13 TVs in field logs) and needs nothing new on the Pi. A design that puts copy-HLS second and mpegts.js third is also defensible on this evidence. Known limits: no Dolby Vision or Atmos, no in-band subtitles, DVB E-AC-3 needs a patch, and 4K can exhaust 1 GB sets.
3. **Second fallback: HLS is usable, so keep it.** A Pi `-c copy` HLS remux (TS segments) played by the TV's own player covers streams mpegts.js cannot (HEVC with E-AC-3, HDR). Requirements taken from the failures above: feed at 1x, cut on keyframes with even segment lengths, never renumber or delete segments a player still holds, write `EXT-X-DISCONTINUITY` at each upstream reconnect, and reload on `MEDIA_ERR_DECODE`.
4. **The provider's `m3u8` output is a usable lever too**, but pull it through the Pi, not from the TV: provider HLS is refused per channel on some panels and still needs the one-connection discipline.
5. **Do not plan a re-encode.** Nothing here shows it is required.

## Open items for the on-TV test

- Native fMP4 live HLS on webOS 26: untested by anyone found. Do not build on it.
- `PLEX` on firmware after 43.21.96 and on sets other than the lennylxx maintainer's: undocumented. The maintainer's set model and exact build are not stated ("43.21.x, Chromium 132").
- Whether the `error code 3` every 5 to 12 minutes on native HLS comes from the providers' HLS or from the TV.
- Test order on the owner's set, 10 minutes each on a 1080p50 and a UHD channel: relay TS with `PLEX`; relay TS with `URI`; mpegts.js from the relay; Pi copy-HLS on the native player.

## Reproducing the log analysis

Scripts: `/private/tmp/claude-501/-Users-hakan-hakdoc/0b41559c-e1fa-40aa-92fe-028ce1b1a505/scratchpad/gapscripts/analyze2.py` and `bytv.py` in the same folder, run over `gh api "repos/ohmybahgosh/TiviBro/issues?state=all&per_page=100&page=N"` saved as `page1.json` to `page5.json`.
