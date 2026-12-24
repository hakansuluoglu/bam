# Pi relay between the IPTV provider and the players

Research date: 2026-12-23. Method: public web sources only (project READMEs, source files, official docs, forum threads). No provider, stream, or playlist was contacted. Repository metadata (licence, last release, last push, stars) was read from the public GitHub REST API (`api.github.com/repos/<owner>/<repo>` and `/releases`) on 2026-12-23; container architectures from the GHCR and Docker Hub registry APIs the same day.

Marking: **UNCONFIRMED** = I could not open a primary source for it. **INFERENCE** = my own reasoning or arithmetic from sourced facts.

## Short answer

Yes: put the Pi in the path by default, as a small relay built into our own server process, and keep "direct to provider" as a per-device fallback. The deciding factor is not buffering, it is the one-connection limit. Phone, Mac, TV and the voice assistant all compete for a single provider slot, so something has to own that slot. Once our server owns it, having the server also hold the socket (a relay) is the simplest correct design, and it brings pre-warming for voice commands, LAN-side jitter absorption, HLS for Apple clients, and one place to measure where stalls come from.

A relay cannot fix an overloaded provider or a bad WAN path. Section 3 says how to tell which problem we have before investing further.

---

## 1. Existing open-source relays and proxies

### 1.1 Summary table

| Project | Licence | Status on 2026-12-23 | arm64 container | Shares one upstream among viewers | Failover between duplicates | Pause / timeshift | API we could drive |
|---|---|---|---|---|---|---|---|
| Dispatcharr | AGPL-3.0 | Active. v0.35.0 on 2026-12-21, 4.7k stars | Yes (`ghcr.io/dispatcharr/dispatcharr:latest` lists amd64 + arm64) | Yes (Redis-backed ring, TS + native HLS + fMP4 outputs) | Yes, ordered streams per channel | DVR and provider catch-up proxy; live buffer is only the 60 s chunk TTL, so no live pause (INFERENCE) | Yes, REST with Swagger at `:9191/swagger/` |
| tuliprox | MIT | Active. v3.4.0 on 2026-12-20 | Yes (amd64/arm64, README names Raspberry Pi) | Yes (`share_live_streams.mpeg_ts`, keyframe-aligned join) | Yes, failover groups with runtime switching | Personal DVR tiers; no live pause documented | Yes, REST (`/api/v1/...`) |
| iptv-proxy | GPL-3.0 | Active again. v4.7.3 on 2026-11-09 | Yes (12 MB image) | Yes, default; `--no-stream-sharing` turns it off | Yes, across several sources | No | No control API; it re-exports Xtream/M3U/HDHomeRun |
| m3u-proxy (+ m3u-editor) | CC BY-NC-SA 4.0 | Active. m3u-proxy v0.5.5 on 2026-12-18, m3u-editor v0.14.12 on 2026-12-22 | Yes (`sparkison/m3u-proxy`, about 300 MB) | Yes (HLS, transcoded, and live direct TS) | Yes, `failover_urls` per stream | No | Yes, small REST API |
| Threadfin | MIT | Stale. 1.2.37 on 2025-09-11, last push 2025-10-03 | `fyb3roptik/threadfin:latest` is amd64 only | Yes (inherited xTeVe buffer) | 3 backup channels per channel | No | xTeVe API (opt-in) |
| xTeVe | MIT | Dead. Last release 2.2.0.200 on 2021-03-29 | UNCONFIRMED | Yes | No | No | Yes (opt-in) |
| StreamMaster | MIT | Dead. Original repo returns 404; `carlreid/StreamMaster` is archived, last release v0.15.0 on 2025-05-24 | n/a | n/a | n/a | n/a | n/a |
| MediaMTX | MIT | Active. v1.23.0 on 2026-12-21 | Yes (Docker Hub `bluenviron/mediamtx`) | Yes, but cannot pull HTTP MPEG-TS | No | Recording/playback of fMP4 | Yes, Control API |
| go2rtc | MIT | Active. v1.11.0 on 2026-12-16 | Yes (Docker Hub `alexxit/go2rtc`) | Yes | No | No | Yes (`:1984`) |
| Tvheadend | GPL-3.0 | Active on master (commit on 2026-12-23); no modern tagged release | UNCONFIRMED | Yes (subscriptions share a mux) | Via several services per channel | Yes, real timeshift (RAM or disk) | HTSP + JSON API |
| Jellyfin Live TV (M3U tuner) | GPL-2.0 | Active. Latest tag v12.4 on 2026-10-26 | UNCONFIRMED | Yes, when "Allow stream sharing" is on | No | Via its own HLS session (UNCONFIRMED) | Jellyfin API |
| Channels DVR | Proprietary, subscription | Active | UNCONFIRMED | Yes (tuner sharing buffer) | No | Yes | Limited |

Sources for the table rows are in the notes below.

### 1.2 Notes per project

**Dispatcharr** (https://github.com/Dispatcharr/Dispatcharr). The most complete relay available. The README lists "Stream Proxy & Relay", automatic failover, stream profiles "VLC, FFmpeg, Streamlink, or custom commands", output profiles with "fMP4 or MPEG-TS container selection", Xtream Codes / M3U / HDHomeRun output.
- Stream profiles (https://dispatcharr.github.io/Dispatcharr-Docs/system/): "Proxy" forwards the original MPEG-TS with a small buffer and falls back to the ffmpeg profile when the source is not MPEG-TS; "Redirect" hands the provider URL to the client ("There is no proxying with this profile"); the default ffmpeg profile only remuxes ("No transcoding takes place").
- Failover does not work with Redirect (https://dispatcharr.github.io/Dispatcharr-Docs/troubleshooting/).
- Defaults read from source (https://github.com/Dispatcharr/Dispatcharr/blob/main/apps/proxy/config.py): chunk size `188 * 1361` bytes (about 256 KB), `redis_chunk_ttl` 60 s, `new_client_behind_seconds` 6, `init_min_buffer_seconds` 2, `init_buffer_max_wait_seconds` 3, `buffering_timeout` 15 s, `channel_shutdown_delay` 0, `CHUNK_TIMEOUT` 5 s, `STREAM_TIMEOUT` 20 s, `HLS_SEGMENT_DURATION` 4 s, `HLS_WINDOW_SIZE` 10, assumed `TARGET_BITRATE` 8 Mbit/s.
- Default ffmpeg remux profile, from https://github.com/Dispatcharr/Dispatcharr/blob/main/core/migrations/0032_limit_default_interleave_delta.py:
  `-fflags +genpts+discardcorrupt -user_agent {userAgent} -i {streamUrl} -map 0 -max_interleave_delta 100K -c copy -mpegts_flags +pat_pmt_at_frames+resend_headers+initial_discontinuity -f mpegts pipe:1`
  Note that it carries no `-reconnect` flags: reconnection is done by Dispatcharr's own stream manager, not by ffmpeg.
- Drivable endpoints (https://github.com/Dispatcharr/Dispatcharr/blob/main/apps/proxy/urls.py and `apps/proxy/live_proxy/urls.py`): `/proxy/ts/stream/<channel_id>`, `/proxy/ts/change_stream/<channel_id>`, `/proxy/ts/next_stream/<channel_id>`, `/proxy/ts/stop/<channel_id>`, `/proxy/ts/stop_client/<channel_id>`, `/proxy/ts/status`, `/proxy/hls/<token>/index.m3u8`. Swagger: `http://<host>:9191/swagger/` (https://dispatcharr.github.io/Dispatcharr-Docs/api/).
- Cost: a Django application with PostgreSQL, Redis, Celery, uWSGI (4 gevent workers by default), nginx and Daphne, either bundled in one container or split (https://dispatcharr.github.io/Dispatcharr-Docs/installation/). The size of its relay code shows how many edge cases a general-purpose relay accumulates: `live_proxy/input/manager.py` is 158 KB and `live_proxy/server.py` 131 KB. RAM and CPU use on a Pi 5: **UNCONFIRMED** (the docs state no requirements and I found no Pi report).

**tuliprox** (https://github.com/euzu/tuliprox). Rust, one container (`ghcr.io/euzu/tuliprox:latest`, amd64/arm64), reverse-proxy or redirect mode, Xtream and M3U in and out. The most useful documentation on the exact problems we face is https://github.com/euzu/tuliprox/blob/develop/docs/src/configuration/reverse-proxy.md:
- Shared live streams: "If 5 users watch the same Live-TV channel, Tuliprox pulls the stream only 1x from the provider". It keeps an in-memory ring (`shared_burst_buffer_mb`, default 12) and starts a new viewer "at the newest keyframe (PAT/PMT followed by a video keyframe) that arrived at least this many seconds ago" (`shared_burst_secs`, default 10). "Typical join delay is about 10-12 seconds behind live".
- Grace periods for the connection limit: `grace_period_millis` 2000, `grace_period_timeout_secs` 4, `grace_period_hold_stream` true (details in section 4).
- `throttle_kbps` exists because "Some players download VODs (Movies) at maximum line speed... Providers often view this as abuse or scraping and will ban the IP."
- README: "channel-switch reservations... that avoid unnecessary waits when zapping".

**iptv-proxy** (https://github.com/pierre-emmanuelJ/iptv-proxy). Go, single binary, tiny image. README section "Live streams: one connection to the provider": "the proxy opens one connection to the provider and shares it: the first player opens the stream, the next ones join it where it is, and the connection is closed when the last one leaves." "If the provider drops the stream, or leaves it silent for 20 seconds, the proxy opens it again while someone is watching, so the player does not have to reconnect." It reads the provider's `max_connections` and holds the account to it. No ring buffer, no keyframe-aligned join, no HLS remux, no control API.

**m3u-proxy** (https://github.com/m3ue/m3u-proxy; the name `sparkison/m3u-proxy` redirects here). Python/FastAPI. README: "Multiple viewers share one upstream provider connection (HLS, Transcoded, and live Direct/TS streams)", "Provider connections open only when clients are consuming; close when the last client disconnects", "Strict Live TS Mode: Enhanced stability for live MPEG-TS with pre-buffering & circuit breaker". API: `POST/GET/DELETE /streams`, `POST /streams/{stream_id}/failover`, `GET /stats`, `GET /clients`, `POST /webhooks`. Relevant knobs: `LIVE_CHUNK_TIMEOUT_SECONDS=15.0`, `STREAM_RETRY_ATTEMPTS=3`, `PRIMARY_HANDOFF_WAIT_SECONDS=2.0`. Its own README is candid that live recovery is "not seamless codec/timestamp normalization or a guarantee that a player reconnects". The licence is non-commercial share-alike, which is fine for a household but unusual for code. m3u-editor (https://github.com/m3ue/m3u-editor) is the PHP management UI in front of it.

**Threadfin / xTeVe.** The xTeVe buffer is documented at https://github.com/xteve-project/xTeVe-Documentation/blob/master/en/configuration.md: "xTeVe monitors all client connections and allows re-streaming, so that multiple clients can request the same stream and it is only one connection to the provider." It also has "Timeout for new client connections: xTeVe waits for the set time before new connections are allowed. Helpful for fast channel switching." Threadfin (https://github.com/Threadfin/Threadfin) removed the internal buffer in favour of ffmpeg/VLC and holds the buffer in RAM. Its default ffmpeg options (https://github.com/Threadfin/Threadfin/blob/main/src/config.go) re-encode audio: `-hide_banner -loglevel error -analyzeduration 1000000 -probesize 1000000 -i [URL] -map 0:v -map 0:a:0 -c:v copy -c:a aac -b:a 192k -ac 2 -c:s copy -f mpegts -fflags +genpts -movflags +faststart -copyts pipe:1`. Threadfin has had no release since 2025-09-11 and its `latest` Docker Hub image is amd64 only, so it is not a candidate for a Pi.

**MediaMTX** (https://github.com/bluenviron/mediamtx). Cannot ingest MPEG-TS over HTTP: "The server supports ingesting streams of MPEG-TS packets, shipped in two different ways (UDP or Unix sockets)" with `udp+mpegts://` and `unix+mpegts://` (https://mediamtx.org/docs/publish/mpeg-ts). So ffmpeg would still have to sit in front. Its HLS output codec table lists "AV1, VP9, H265, H264" and "Opus, FLAC, MPEG-4 Audio (AAC)" (https://mediamtx.org/docs/read/hls): AC-3, E-AC-3 and MP2 audio are not listed, which rules it out for broadcast feeds. It is the one tool here that produces real Low-Latency HLS (`hlsVariant: lowLatency` is the default, `hlsSegmentDuration: 1s`, `hlsPartDuration: 200ms`, `hlsSegmentCount: 7`), with the caveat in its config: "Enable HTTPS. This is required for Low-Latency HLS to function correctly on Apple devices." (https://github.com/bluenviron/mediamtx/blob/main/mediamtx.yml).

**go2rtc** (https://github.com/AlexxIT/go2rtc). A camera restreamer. It can read `mpegts` and `hls` over HTTP, but its codec matrix is H.264/H.265 with AAC/Opus/PCM, its default HLS is "legacy TS format (H264 without audio)", and the README itself says "HLS is the worst technology for live streaming". No jitter buffer, failover or provider-slot handling is documented. Not a fit.

**Tvheadend** (https://github.com/tvheadend/tvheadend). Real timeshift with `max_period`, `max_size`, `ram_size`, `ram_only`, `ondemand` (https://github.com/tvheadend/tvheadend/blob/master/src/timeshift.c) and an IPTV network with "Maximum # input streams" (https://github.com/tvheadend/tvheadend/blob/master/src/input/mpegts/iptv/iptv.c). Timeshift is exposed through HTSP subscriptions (`timeshiftPeriod`, `subscriptionSkip`, `timeshiftStatus` in the HTSP section of https://docs.tvheadend.org/documentation/llms-full.txt), which a webOS web app does not speak. Whether timeshift is reachable over plain HTTP streaming: **UNCONFIRMED**. Importing 2,382 channels as IPTV muxes with a one-connection account means scanning them one at a time (**INFERENCE**). Wrong tool for a custom player.

**Jellyfin Live TV with an M3U tuner.** `TunerHostInfo` defaults: `AllowStreamSharing = true`, `IgnoreDts = true`, `FallbackMaxStreamingBitrate = 30000000` (https://github.com/jellyfin/jellyfin/blob/master/MediaBrowser.Model/LiveTv/TunerHostInfo.cs). When the tuner count is reached it throws "M3U simultaneous stream limit has been reached." instead of replacing the old stream (https://github.com/jellyfin/jellyfin/blob/master/src/Jellyfin.LiveTv/TunerHosts/M3UTunerHost.cs), which is exactly the failure a one-slot account produces on a quick channel change. Sharing only applies to the same channel. Forum reports of periodic stalls with an M3U tuner behind a proxy exist (https://forum.jellyfin.org/t-jellyfin-buffers-livetv). It would also bring its own UI and database, which we do not want.

**Channels DVR.** Proprietary. "M3U playlists are limited to 750 channels" and "we do not provide technical support for large IPTV sources" (https://getchannels.com/docs/channels-dvr-server/how-to/custom-channels). A catalogue can have a few thousand live channels. Useful only as a reference: its live remux, seen in a user log dated 2025-10-23, is `-c:v copy -c:a copy -c:s copy -f hls -hls_time 1.000000 -hls_list_size 3600 -hls_delete_threshold 1 -hls_flags temp_file+delete_segments` (https://community.getchannels.com/t/transcoding-problems/44857; flags after `-hls_time` are from the search excerpt of that page).

### 1.3 What the survey says

- Sharing one upstream among several viewers, reconnecting upstream without dropping the client, and failover between duplicates are solved problems. Dispatcharr and tuliprox do all three well.
- None of them does the thing that is specific to us: take "play channel X on the TV" from a voice assistant, open the upstream before the TV app has finished launching, and move the single slot between TV, phone and Mac on command. Each would have to be driven through its API, and each brings a second catalogue, a second UI and its own notion of channel identity.
- The two candidates worth keeping as a fallback plan are **tuliprox** (MIT, one Rust binary, arm64) and **iptv-proxy** (GPL-3.0, one Go binary). Both re-export the Xtream API, so a client that speaks Xtream could be pointed at either the provider or the proxy by changing a base URL.

---

## 2. Building a minimal relay ourselves

### 2.1 ffmpeg input flags for an endless HTTP MPEG-TS source (ffmpeg 5.1)

Verified against the 5.1 source, https://github.com/FFmpeg/FFmpeg/blob/release/5.1/libavformat/http.c:

- Options present in 5.1: `reconnect`, `reconnect_at_eof`, `reconnect_on_network_error`, `reconnect_on_http_error`, `reconnect_streamed`, `reconnect_delay_max` (default 120 s). `reconnect_max_retries` and `reconnect_delay_total_max` are in current docs (https://ffmpeg.org/ffmpeg-protocols.html) but **not** in 5.1; do not use them on the Pi's stock ffmpeg.
- The read loop only reconnects a non-seekable stream if `reconnect_streamed` is set, and only treats a clean EOF as an error if `reconnect_at_eof` is set. For a live TS with no `Content-Length` all three are needed: `-reconnect 1 -reconnect_at_eof 1 -reconnect_streamed 1`.
- Back-off is `delay = 1 + 2*delay` (0, 1, 3, 7, 15 s ...) and gives up once the delay exceeds `reconnect_delay_max`. With `-reconnect_delay_max 10` the worst case is roughly 0+1+3+7 = 11 s of retrying.
- On reconnect ffmpeg goes back to the original URL, not the redirected one ("if the location changed (redirect), revert to the original uri"). That matters with Xtream-family panels, which redirect to a load balancer with a short-lived token.
- `rw_timeout` is "Maximum time to wait for (network) read/write operations to complete, in microseconds" (https://ffmpeg.org/ffmpeg-protocols.html). Without it a silent provider hangs ffmpeg forever.
- `-fflags +genpts+discardcorrupt`: "Generate missing PTS if DTS is present", "Discard corrupted packets" (https://ffmpeg.org/ffmpeg-formats.html). This is the pair Dispatcharr ships as its default. `+nobuffer` reduces the initial analysis latency; Dispatcharr uses it only on the pipe-fed output stages.

Stand-alone ingest command (use it for testing and as the fallback fetcher):

```
ffmpeg -hide_banner -loglevel warning -nostdin \
  -user_agent "VLC/3.0.20 LibVLC/3.0.20" \
  -reconnect 1 -reconnect_at_eof 1 -reconnect_streamed 1 \
  -reconnect_on_network_error 1 -reconnect_on_http_error 5xx \
  -reconnect_delay_max 10 -rw_timeout 8000000 \
  -fflags +genpts+discardcorrupt -analyzeduration 1500000 -probesize 1500000 \
  -i "$UPSTREAM_URL" \
  -map 0:v:0 -map 0:a? -sn -dn -c copy -max_interleave_delta 100K \
  -mpegts_flags +pat_pmt_at_frames+resend_headers+initial_discontinuity \
  -f mpegts pipe:1
```

Do not put `4xx` in `reconnect_on_http_error`: a 401/403/509 at the connection limit would be retried in a tight loop. Handle those in the supervisor with a back-off. (**INFERENCE**; the status codes a provider returns at the limit are named in the tuliprox docs, section 4.)

### 2.2 Remux to HLS

All options below exist in 5.1 (https://github.com/FFmpeg/FFmpeg/blob/release/5.1/libavformat/hlsenc.c); descriptions from https://ffmpeg.org/ffmpeg-formats.html. `hls_time` default is 2 ("Segment will be cut on the next key frame after this time has passed"), `hls_list_size` default 5, `hls_delete_threshold` default 1.

H.264 with TS segments (plays in hls.js, AVPlayer and native TV players):

```
ffmpeg -hide_banner -loglevel warning -nostdin \
  -fflags +genpts+discardcorrupt -analyzeduration 1500000 -probesize 1500000 \
  -f mpegts -i pipe:0 \
  -map 0:v:0 -map 0:a? -sn -dn -c copy -max_interleave_delta 100K \
  -f hls -hls_time 2 -hls_list_size 10 -hls_delete_threshold 3 \
  -hls_flags delete_segments+independent_segments+program_date_time+temp_file+omit_endlist \
  -hls_segment_type mpegts \
  -hls_segment_filename /dev/shm/tvd/hls/$CH/seg_%05d.ts \
  /dev/shm/tvd/hls/$CH/index.m3u8
```

HEVC (and anything meant for an Apple player): replace the segment options with

```
  -tag:v hvc1 \
  -hls_segment_type fmp4 -hls_fmp4_init_filename init.mp4 \
  -hls_segment_filename /dev/shm/tvd/hls/$CH/seg_%05d.m4s
```

Why: Apple's HLS authoring specification says "1.5. The container format for HEVC video MUST be fMP4" and recommends `hvc1` over `hev1` (https://developer.apple.com/documentation/http-live-streaming/hls-authoring-specification-for-apple-devices). The same document allows AC-3 and E-AC-3 audio, asks for an IDR at the start of every segment, `EXT-X-INDEPENDENT-SEGMENTS`, and a 6 s target duration (a SHOULD, written for CDN delivery).

Traps to plan for:
- Do not force `-bsf:a aac_adtstoasc` on every audio stream. Dispatcharr's changelog records that "FFmpeg exits when the mix includes AC-3" and that the filter must be applied "only to AAC in ADTS" (https://github.com/Dispatcharr/Dispatcharr/blob/main/CHANGELOG.md, 0.34.0 section).
- `-sn -dn` keeps DVB teletext and data PIDs out of the fMP4 muxer. `-max_interleave_delta 100K` stops an empty mapped PID from holding back up to 10 s of media (comment in Dispatcharr migration 0032, linked above).
- An upstream reconnect or a failover to another variant restarts timestamps. Restart the HLS ffmpeg and add `append_list+discont_start` to `-hls_flags` so the playlist continues with a discontinuity instead of starting over. Dispatcharr needed a dedicated fix for exactly this ("fMP4 remux survives automatic failover and manual stream switches when audio codecs change", same changelog).

### 2.3 Segment length versus latency versus zap time

Players hold back three target durations: RFC 8216 says the start offset "SHOULD NOT be within three target durations of the end of the Playlist file" (https://www.rfc-editor.org/rfc/rfc8216.txt), and hls.js defaults to `liveSyncDurationCount` 3 ("playback will start from fragment N-3... decreasing this value is likely to cause playback stalls") with `maxBufferLength` 30 s (https://github.com/video-dev/hls.js/blob/master/docs/API.md).

| `hls_time` | Delay behind the relay's live edge (INFERENCE: 3 segments held back + 1 being written) | Cold start if segments are produced in real time |
|---|---|---|
| 1 s | 3 to 4 s | about 3 s, but segments can only be cut at keyframes; a 2 s GOP makes 1 s segments impossible |
| 2 s | 6 to 8 s | about 6 s |
| 4 s (Dispatcharr's native HLS) | 12 to 16 s | about 12 s |
| 6 s (Apple's CDN guidance) | 18 to 24 s | about 18 s |

The cold-start column is the weakness of "ffmpeg straight from the provider to HLS". Feeding ffmpeg from a ring buffer removes most of it: ffmpeg in copy mode is not rate limited, so if the ring already holds 10 s of stream it writes several segments at once and the playlist is playable in about a second (**INFERENCE**). Xtream-family panels send such a burst on connect: the open-source panel XC_VM documents a "Client Prebuffer" setting, "How much data in seconds will be sent to the client when connecting to a stream" (https://github.com/Vateron-Media/XC_VM/blob/main/src/Core/Localization/lang/en.ini). What this provider has configured is **UNCONFIRMED**; measure it.

Recommended: `hls_time 2`, `hls_list_size 10` (20 s window), `hls_delete_threshold 3`. Keyframe interval of the provider's feeds is unprobed, so actual segment length may be longer.

### 2.4 LL-HLS

Not feasible with ffmpeg alone. The string `EXT-X-PART` does not occur in `libavformat/hlsenc.c` in release/5.1 or in master (checked 2026-12-23). The `lhls` option of the DASH muxer is something else: "Enable Low-latency HLS (LHLS). Add #EXT-X-PREFETCH tag... This is an experimental feature" and follows a community draft, not Apple's LL-HLS (https://ffmpeg.org/ffmpeg-formats.html). MediaMTX could produce LL-HLS, but needs ffmpeg in front of it, HTTPS for Apple devices, and drops AC-3. Latency of 6 to 8 s is irrelevant for television except for the delay between a goal and a neighbour's cheer. Do not build LL-HLS.

### 2.5 Plain TS pass-through with a ring buffer (the alternative)

One HTTP GET to the provider, bytes appended to an in-memory ring in 188-byte-aligned chunks, every client served from the ring as a chunked `video/mp2t` response.

- Proven design: tuliprox (ring 12 MB minimum, join at the newest keyframe at least N seconds old), Dispatcharr (256 KB chunks, join 6 s behind, mid-chunk trim "preferring a video keyframe", PAT/PMT taken from an older chunk when needed), iptv-proxy ("the next ones join it where it is", no alignment at all).
- Join at a keyframe: scan back from the ring head for a PAT (PID 0), the PMT, and a video packet whose adaptation field has `random_access_indicator` set; start the client at that PAT. If none is found within 2 s of data, start at any 188-byte boundary: a TS decoder resynchronises at the next keyframe, at the cost of up to one GOP without picture. (**INFERENCE** from the two implementations above.)
- Zap time is provider connect time plus time to the first keyframe, with no segment hold-back at all. This is the fastest path, and the right one for the TV if the TV player accepts progressive MPEG-TS over HTTP. That question belongs to the player research; the app in use today plays the provider's `output=ts` URLs, which suggests it does. **UNCONFIRMED** for our chosen player.
- Backpressure: never let a slow client slow the upstream read. Each client has a cursor into the ring; a client whose cursor falls off the tail is disconnected and will rejoin at the live edge.
- Limits: iPhone and Safari cannot use it without a third-party player library (AVFoundation plays HLS, not raw progressive TS; **UNCONFIRMED** here, see player research). That is what the HLS output is for.

---

## 3. Why IPTV buffers, and what a LAN relay changes

| Cause | Evidence | Relay fixes it? |
|---|---|---|
| Provider or its load balancer is overloaded (peak events) and delivers below real time | Dispatcharr treats "speed threshold below which buffering is detected (1.0 = normal speed)" as the trigger for switching streams (https://dispatcharr.github.io/Dispatcharr-Docs/system/) | No. It can only hide short dips (seconds) by running behind live, and fail over to a duplicate channel. |
| One TCP connection over a lossy or long WAN path cannot carry the bitrate | Throughput of a single TCP flow falls with loss and round-trip time (INFERENCE) | No. The relay uses the same single connection. A wired Pi does remove Wi-Fi loss from that long connection, so the WAN leg runs at its best. |
| Client buffer too small, or the player gives up on the first stall or EOF | iptv-proxy: reopening upstream "so the player does not have to reconnect" | Yes. The player sees an uninterrupted LAN stream; the relay reconnects behind it. |
| Wi-Fi on the TV | LG TV wired ports are commonly reported as 100 Mbit/s and users see stalls on high-bitrate files (search results from forums.plex.tv; not opened, **UNCONFIRMED**) | Partly. Loss on a 2 ms LAN hop recovers far faster than loss on a 60 ms WAN path, and the relay can burst a player's buffer full from RAM. A 100 Mbit/s wired port is ample for 40 Mbit/s. |
| Bitrate spikes on "RAW" and 4K feeds | See bitrates below | Partly. The ring absorbs spikes on the WAN side; the LAN side has headroom. |
| Two devices fighting for one slot (evictions) | Section 4 | Yes, completely. This is the relay's main job. |
| Token expiry and provider-side resets | XC_VM: "How long in seconds before a redirect from the main server to a load balancer will expire. If you get a lot of TOKEN_EXPIRED errors..." (en.ini, linked above) | Yes. The relay re-requests the original URL and resumes within a second or two. |
| Too many reconnects or VOD read at line speed is hard on the panel and can break the account's terms | tuliprox `throttle_kbps` note, section 1.2 | Yes. One well-behaved client that keeps to the account's limit. |

### Typical bitrates

Hard public measurements are scarce; these are the figures I could source.
- 720p IPTV 3 to 5 Mbit/s; 1080p "around 8 / 9mbs if u have a good source" (Emby forum, 2021-01-28, https://emby.media/community/topic/94539-what-bitrate-is-typical-for-live-tv-iptv).
- tuliprox's reference table: 1080p 5.7 to 12.3 Mbit/s, 4K 20.5 to 49.2 Mbit/s, both at 30 fps (reverse-proxy.md, linked above). Dispatcharr assumes 8 Mbit/s per stream.
- UHD HEVC broadcast: SES settled on 18 Mbit/s (https://www.nexttv.com/news/ses-18-mbps-right-rate-4k-tv-411309, 2017-03-06). Apple's ladder for 2160p HEVC is 11.6 to 16.8 Mbit/s SDR and up to 20 Mbit/s HDR, with "some UHD variants SHOULD be less than or equal to 15 Mbit/s" (authoring spec, linked above).
- "RAW" has no public definition. Read it as "the source feed passed through without the provider's re-encode". Planning figures (**UNCONFIRMED** until probed): 1080p50 H.264 raw 8 to 15 Mbit/s with peaks near 20; 2160p50 HEVC 18 to 30 Mbit/s with peaks near 40.

### How to find out which cause we have (do this first)

On the Pi, wired: pull one channel with the ingest command from 2.1 into `/dev/null` for 30 minutes during a busy evening, logging ffmpeg's `speed=` and bytes per second. If the Pi sees speed stay at 1.0x with no reconnects while the TV stalls on the same channel, the cause is on the TV side (Wi-Fi, player buffer) and the relay will fix it. If the Pi itself sees dips below 1.0x or reconnects, the cause is the provider or the WAN path; the relay then only buys smoothing and failover, and the provider is the thing to change.

---

## 4. Channel change and phone-to-TV handoff with one connection

What the panel does at the limit:
- Many panels of this family run XUI.one, which is closed source. The closest readable code is XC_VM, an AGPL Xtream-family panel (https://github.com/Vateron-Media/XC_VM). Its limiter enforces "a line's connection limit by closing its oldest connections, preferring ones from the requesting device (same IP + user agent), then the same IP, then any", and never closes the connection that just asked (https://github.com/Vateron-Media/XC_VM/blob/main/src/Streaming/Protection/ConnectionLimiter.php). So in this family a second connection is normally admitted and the older one is killed, rather than the new one being refused. That XUI.one behaves identically is **UNCONFIRMED** (XC_VM states it was developed independently).
- There is also a panel option "Disallow connection from different IP when a connection is in use", with a video shown "when a client connects but gets denied to already watching on another IP" (XC_VM en.ini, linked above). Whether our provider enables it is **UNCONFIRMED**. With a relay every request comes from one home IP, so the option cannot bite.
- Other panels and configurations answer with an error: tuliprox documents that "seeking can trigger a 509/401 error because the old connection isn't closed yet".
- The Xtream `player_api.php` login answer carries `active_cons` and `max_connections` (community documentation, **UNCONFIRMED** against this panel but consistent with the measured `max_connections = 1`).

Consequences without a relay: if the TV is playing and the phone opens a stream, the TV is evicted; the TV player retries and evicts the phone; both stall in turn. tuliprox calls this pattern out ("anti-ping-pong protection for reconnect loops").

How existing relays avoid being rejected:
- tuliprox: allows a temporary over-allocation of 2 s (`grace_period_millis`), holds data back until the check completes (`grace_period_hold_stream`), and "channel switches from the same client immediately take over the reservation".
- iptv-proxy: "a new stream from the same device (the same address) replaces that device's oldest one: zapping keeps working. A stream from another device is refused until one stops."
- xTeVe: "Timeout for new client connections: xTeVe waits for the set time before new connections are allowed. Helpful for fast channel switching."
- Dispatcharr: `channel_shutdown_delay` (default 0) and a single-winner slot release so that a slot is freed exactly once (https://github.com/Dispatcharr/Dispatcharr/blob/main/apps/proxy/live_proxy/slot_release.py).
- Jellyfin shows the wrong way: it throws "M3U simultaneous stream limit has been reached."

Rule for our relay: exactly one upstream socket exists at any time. To switch, destroy the old socket, wait for its `close` event, then open the new one. If the new request fails with 401/403/509 or returns no MPEG-TS sync byte within 2 s, retry after 250 ms, 500 ms, 1 s, 2 s, then report failure. Opening the new connection first and letting the panel evict the old one may be faster but depends on unconfirmed panel behaviour; test it later as an optimisation.

Handoff then needs no provider interaction at all: "play on TV" from the phone is a message to our server; if the phone was watching the same channel through the relay, the TV just joins the existing ring and the phone leaves.

---

## 5. Pi 5 capacity

- Pass-through and remux do not decode. At 40 Mbit/s the relay moves 5 MB/s; four clients are 20 MB/s on a gigabit port. CPU cost of `-c copy` at these rates on a Pi 5: no public benchmark found, **UNCONFIRMED**, expected to be a few percent of one core (INFERENCE). Measure with `pidstat` during the test in section 3.
- RAM: a 20 s ring is 30 MB at 12 Mbit/s, 75 MB at 30 Mbit/s, 100 MB at 40 Mbit/s. The HLS window in `/dev/shm` (13 segments of 2 s) is at most about 130 MB at 40 Mbit/s. Negligible on 8 GB.
- Transcoding 4K is not viable. BCM2712 has "4Kp60 HEVC hardware decode" and "Other CODECs run in software"; H.264 1080p60 software decode alone takes "~50–60% of CPU" (https://www.raspberrypi.com/documentation/computers/processors.html). There is no hardware encoder: Raspberry Pi's white paper "H.264 encoding performance on Raspberry Pi 5 series computers" (28 April 2026) says the Pi 5 relies on libx264 and manages real-time 1080p30 using about 60% of the CPU (https://pip-assets.raspberrypi.com/categories/685-app-notes-guides-whitepapers/documents/RP-010033-WP-1-H.264%20encoding%20performance%20on%20Raspberry%20Pi%205_series%20computers.pdf; I downloaded the PDF but could only read the search excerpt, so treat the exact figure as **UNCONFIRMED**). 2160p50 is 6.7 times the pixel rate of 1080p30, so the encode alone would need about four Pi 5s (INFERENCE).
- Therefore: never transcode video on the Pi. Audio-only transcode (`-c:v copy -c:a aac -b:a 192k`) is cheap and is the right answer for a client that cannot play a feed's audio codec. For a client that cannot take a feed's video, pick another variant of the channel (the catalogue has FHD, HD, HEVC and RAW duplicates) instead of transcoding.
- Timeshift storage: 12 Mbit/s is 5.4 GB per hour; 30 Mbit/s is 13.5 GB per hour; 40 Mbit/s is 18 GB per hour. A 30-minute pause buffer is 2.7 GB at 12 Mbit/s and 6.75 GB at 30 Mbit/s, too large for tmpfs next to everything else at 4K. Four hours a day at 30 Mbit/s writes 54 GB per day, about 20 TB per year. That is fine for an NVMe drive and a poor idea for the boot SD card (endurance figures for SD cards and consumer NVMe: **UNCONFIRMED**, not opened). Keep live in RAM; write timeshift to NVMe only when the user actually presses pause.

---

## 6. Away from home over Tailscale

Two options.

**Through the relay.** The phone talks to the Pi's Tailscale address; the Pi holds the provider slot. Limits: the home uplink must carry the stream bitrate with headroom, and the Tailscale path must be direct. "Direct connections usually provide the lowest latency and highest throughput"; DERP relays "have limited quality of service" and "may offer lower maximum throughput"; "All connections start as relayed through a DERP server, and Tailscale then tries to upgrade them"; check with `tailscale ping` or `tailscale status` (https://tailscale.com/kb/1257/connection-types). A 10 Mbit/s 1080p50 feed needs roughly 13 Mbit/s of upload; a 4K feed will not fit most home uplinks, and the Pi cannot shrink it. The home uplink speed is **UNCONFIRMED**.

**Phone direct to the provider.** Uses the phone's own downlink and no home bandwidth. Costs: the phone needs the provider credentials and must play plain-HTTP MPEG-TS itself; the connection comes from a second public IP, which evicts whatever is playing at home (section 4) or is refused if the provider disallows a second IP.

Recommendation: relay first, even away from home, because it keeps one arbiter and one IP. Have the server choose a variant that fits the measured uplink (HD instead of RAW or UHD). Offer "direct" only as an explicit lease: the phone asks the server, the server stops its own upstream and marks the slot as lent, and the TV app shows "in use on phone" instead of fighting for the slot.

---

## Recommendation

**Build a small relay inside our own server and route every client through it by default. Do not adopt an existing relay as a dependency. Keep direct-to-provider as a fallback switch per device, and keep tuliprox as the drop-in plan B.**

Why not adopt: Dispatcharr is excellent but is six services, AGPL, and a second catalogue and UI to keep in step with ours. None of the candidates can pre-warm a channel on a voice command or move the slot on our terms without us writing the same control logic against their API. Why not direct-only: with one slot and three device types plus a voice assistant, direct playback still needs a slot arbiter, and without the relay the arbiter can only ask devices to stop politely.

The risk in building: MPEG-TS edge cases (keyframe join, discontinuities, odd audio). Dispatcharr's relay is several hundred kilobytes of Python for a reason. Ours is far narrower: one provider, one slot, one household. Keep it narrow, and if it proves unreliable, run tuliprox in a container in front of the provider and point the same client URLs at it.

### Processes

1. `tvd`: one Node 24 process (our server). Modules: catalogue (Xtream `player_api.php` sync), slot arbiter, live relay, VOD proxy, control API and WebSocket for the apps. No Redis, no database server.
2. `ffmpeg` 5.1 children, started on demand by `tvd`, only for HLS output and optional audio transcode. Zero ffmpeg processes when only the TV is watching over TS.
3. tmpfs directory `/dev/shm/tvd/hls/<channelId>/` for HLS segments. NVMe directory for timeshift, used only on pause.

### Slot arbiter

States: `IDLE`, `OPENING(item)`, `LIVE(item)`, `VOD(item)`, `LENT(device)`. One upstream socket at most. Every change of item goes through close, wait for `close`, open, with the retry ladder from section 4. VOD shares the slot: starting a film stops live, and each seek cancels the previous range request before issuing the next.

### Live relay

- Upstream: Node `http.get` with `User-Agent: VLC/3.0.20 LibVLC/3.0.20`, redirects followed manually (always restart from the original URL), `output=ts`.
- Ring: 64 KiB chunks cut on 188-byte boundaries (65,424 bytes), time-based target of 20 s, hard cap 128 MB.
- Watchdog: no bytes for 4 s, or loss of the 0x47 sync byte, triggers a reconnect; clients stay connected. Three failed reconnects within 15 s trigger failover to the next variant in the channel's group (for example RAW, then FHD, then HD) and a notice to the UI.
- Join: first client of a cold channel gets bytes from the first PAT onward as they arrive (including the provider's prebuffer burst). A client joining a warm channel starts at the newest keyframe at least 3 s old.
- Idle: close upstream 5 s after the last client leaves, so a quick back-and-forth does not cost a reconnect.

### Endpoints

- `POST /api/play` with `{target, query | channelId}`. Used by the voice assistant and the phone. Resolves the channel, records it as the target's desired item, **opens the upstream immediately**, and pushes the command over WebSocket if the target app is connected. When the TV app starts (after the assistant launches it by name) it reads `GET /api/devices/tv/state` and plays the desired item from an already-warm ring.
- `GET /live/<channelId>.ts`: MPEG-TS fan-out, `Content-Type: video/mp2t`, chunked. For the TV and the Mac.
- `GET /live/<channelId>/index.m3u8` plus segments and `init.mp4`: HLS. Starts the ffmpeg child fed from the ring on first request; stops it 20 s after the last playlist request. For iPhone and Safari.
- `GET /vod/<id>.<ext>`: range pass-through with a bounded read-ahead (16 MB) so the provider never sees a line-speed download.
- `POST /api/slot/lease` and `DELETE /api/slot/lease`: explicit hand-out of the slot for direct playback.
- `GET /api/relay/status`: upstream state, inbound and outbound bitrate, ring fill in seconds, reconnect count, stall count. This is the buffering diagnosis tool.

### ffmpeg commands

- HLS for H.264 feeds and HLS for HEVC feeds: the two commands in section 2.2, input `-f mpegts -i pipe:0`, fed from the ring starting at a keyframe.
- Fallback fetcher and test tool: the command in section 2.1.
- Audio compatibility variant: same as 2.2 with `-c:v copy -c:a aac -b:a 192k -ac 2`.
- Settings: `hls_time 2`, `hls_list_size 10`, `hls_delete_threshold 3`, flags `delete_segments+independent_segments+program_date_time+temp_file+omit_endlist`, plus `append_list+discont_start` on a restart after reconnect or failover.

### Order of work

1. Run the 30-minute measurement from section 3 on two or three channels including a RAW and a UHD one. Record bitrate, `speed=`, reconnects, keyframe interval, audio codecs, and how many seconds the provider bursts on connect.
2. Build arbiter + TS ring + `/live/<id>.ts` + `/api/play`. Test zap time and handoff on the TV.
3. Add the HLS child for the iPhone. Add VOD range proxy.
4. Add failover groups and `/api/relay/status`. Timeshift to NVMe last, and only if wanted.

---

## Not confirmed

- That XUI.one evicts the oldest connection at the limit rather than refusing the new one. Evidence is from XC_VM, a different code base in the same family. Test on the real account: open a second connection and observe which one dies and with what status.
- Whether the provider enables "disallow second IP", what "Client Prebuffer" it uses, how long its redirect tokens live, and how quickly `active_cons` returns to 0 after a socket closes.
- Bitrates, GOP length, audio codecs and HDR signalling of the provider's RAW, UHD and HEVC channels (not probed, by instruction).
- That the chosen TV player accepts progressive MPEG-TS over HTTP from the relay, and that iPhone playback needs HLS. Both belong to the player research.
- CPU and memory use of ffmpeg stream copy and of Node fan-out on a Pi 5 at 30 to 40 Mbit/s. No public benchmark found.
- Resource use of Dispatcharr, tuliprox and m3u-proxy on a Pi 5.
- The Raspberry Pi white paper's exact libx264 figures: the PDF was downloaded but I could only read its search excerpt.
- LG TV wired port speed (100 Mbit/s) and Wi-Fi behaviour: from forum search excerpts, pages not opened. The TV model is unknown anyway.
- SD card and NVMe endurance ratings: vendor figures seen only in search excerpts.
- Rohde & Schwarz's "at least 25 Mbps" for real-time 2160p60 HEVC: search excerpt only, not used above.
- Whether Tvheadend timeshift is reachable over HTTP streaming, whether Jellyfin and Channels DVR offer live pause for M3U sources, and whether tuliprox offers live pause.
- An arm64 image for Threadfin and for xTeVe.
- The tail of the Channels DVR ffmpeg line (flags after `-hls_time 1.000000`) comes from a search excerpt; the page itself confirmed the stream-copy remux and the 1 s segment time.
- Home uplink speed and whether the phone gets a direct Tailscale path on mobile networks.

---

## Verification

Checked on 2026-12-23 by a second agent. Method: raw files pulled from `raw.githubusercontent.com` and grepped for the exact strings; release dates from each repository's `releases.atom` / `tags.atom` feed; image architectures from the GHCR and Docker Hub registry APIs; the Raspberry Pi white paper downloaded and its text extracted (the report's author could not read it). No provider or stream was contacted. **INFERENCE** marks my own reading of source code.

### Verdicts on the ten load-bearing claims

| # | Claim (short) | Verdict | Correction |
|---|---|---|---|
| 1 | XC_VM closes the line's oldest connection at the limit and never the new one; XUI.one unconfirmed | partly | Kick-oldest is confirmed in source, but the same file also has refusal paths; XUI.one is still unverifiable. See 1 below |
| 2 | Relays use sequencing and grace windows; Jellyfin throws | confirmed | See 2 below |
| 3 | Dispatcharr: AGPL-3.0, v0.35.0, arm64, ring + HLS + fMP4, API, six services | confirmed | Native HLS is two months old (0.33.0, 2026-10-24) |
| 4 | tuliprox and iptv-proxy are the realistic drop-in alternatives | partly | Versions and maturity are wrong or missing, see 4 below |
| 5 | ffmpeg 5.1 only reconnects with all three flags | partly | Option list, back-off and URL revert are right; "all three are needed" is wrong, see 5 below |
| 6 | Dispatcharr's default remux profile, no `-reconnect`; `aac_adtstoasc` trap | confirmed | Both quotes are verbatim; the quoted profile itself reads the URL, the pipe-fed ones are the output profiles, see 6 below |
| 7 | HEVC HLS for Apple must be fMP4 + `hvc1`; all hls options exist in 5.1 | confirmed | Key the variant by client, not by codec; three muxer traps, see 7 below |
| 8 | Three-target-duration hold-back; ring-fed ffmpeg cuts cold start | confirmed | RFC quote is from the wrong section; burst inference now has a source, see 8 below |
| 9 | Pi 5 cannot transcode 4K; white paper figure | partly | The white-paper number was misread by a factor of four, see 9 below |
| 10 | Tailscale: relay first, direct only as a lease | confirmed | Peer Relays (a third path type) are missing, see 10 below |

**1. Connection limit.** `src/Streaming/Protection/ConnectionLimiter.php` on `main` carries the quoted doc comment verbatim, and `StreamAuth::validateConnections()` calls `closeConnections()` whenever `max_connections != 0`, passing the current connection's uuid, "which is never evicted". XC_VM's licence file is AGPL-3.0 and its latest release is 2.8.0 (2026-12-16). Corrections and additions:
- "Never the new one" is too strong even for XC_VM. The same `StreamAuth.php` has refusal paths: `generateError('STREAM_OFFLINE')` when a node cannot enforce the limit, and `refuseAdmission()`, where a cluster agent's `LIMIT` reason is shown as `USER_ALREADY_CONNECTED` with the "connected" video. Which path runs depends on how the panel is deployed (single server or cluster agent).
- A second refusal path is the setting the report already names. `en.ini`: "Disallow connection from different IP when a connection is in use." and "Show this video when a client connects but gets denied to already watching on another IP." In XC_VM tag 1.0.0, `src/www/stream/live.php` implements it: it compares the new IP with the existing connection's IP, logs `USER_ALREADY_CONNECTED` and serves that video instead of the stream.
- So a second connection in this family ends in one of three ways: the oldest is closed, the new one is refused with an error, or the new one receives a placeholder video with HTTP 200. Our relay must detect the third case too (a short looping clip instead of the channel), not only 401/403/509.
- Lineage: XC_VM's 1.0.0 README says "XtreamUI OpenSource is a community-driven project based on publicly available Xtream Codes source code"; today's README says the project was "independently developed without using source code from XUI.one". I could not locate the kick-oldest enforcement in the 1.0.0 files I opened, so I cannot say how old that behaviour is. None of this shows what XUI.one does. I searched for XUI.one-specific reports and found none. The live test in the report's "Not confirmed" list stays mandatory.
- **INFERENCE** from the 1.0.0 `live.php`: connections for `m3u8` output are database rows tracked by `hls_last_read`, not by a socket. A slot taken with `output=m3u8` is therefore probably not released the instant we close a socket. Keep `output=ts` upstream, where the slot is tied to the connection.

**2. Grace windows.** tuliprox's `grace_period_millis` 2000, `grace_period_timeout_secs` 4 and `grace_period_hold_stream` true are identical in the `v3.4.0` tag, the `v3.4.14` tag and `develop`. The 509/401 sentence, the xTeVe sentence, the iptv-proxy sentence and the Jellyfin exception string (`M3UTunerHost.cs` line 90) are all verbatim. Two things the report did not draw out:
- iptv-proxy's rule continues: "A stream from another device is refused until one stops." Behind iptv-proxy a phone-to-TV handoff is refused, not handed over. It is not a drop-in for our handoff case.
- tuliprox: "Plain TS live playback is socket-bound. A new TS socket is a separate playback attempt." Its reservation logic covers HLS and catch-up sessions, not plain TS zapping.

**3. Dispatcharr.** LICENSE is AGPL-3.0 and the README says "GNU AGPL v3.0". `releases.atom`: v0.35.0 on 2026-12-21. GHCR manifest for `latest` lists `linux/amd64` and `linux/arm64`. Every default quoted from `apps/proxy/config.py` matches. `apps/proxy/urls.py` wires `hls/<token>/index.m3u8` and `hls/<token>/<seq>.ts`; `live_proxy/urls.py` has the seven `/proxy/ts/...` routes. The install docs name nginx, uWSGI (4 gevent workers), Celery, Daphne, Redis and PostgreSQL; the API docs give `http://<ip>:9191/swagger/`. One caution: native HLS output arrived in 0.33.0 (2026-10-24), so that part is new code.

**4. tuliprox and iptv-proxy: both are far less settled than the report implies.**
- tuliprox's latest release is **v3.4.14 (2026-12-23 07:37Z)**, not v3.4.0. Tags v3.4.5 to v3.4.14 were cut within 23 hours (2026-12-22 09:06Z to 2026-12-23 07:37Z). MIT licence and the amd64 + arm64 GHCR image are confirmed. Stream sharing is **opt-in**: `share_live_streams.mpeg_ts` defaults to `false` (`docs/src/configuration/source.md`). The "about 10 s behind live" figure applies only to viewers joining a running stream; the first viewer receives the whole provider burst and "stays as far behind live as the burst was long".
- iptv-proxy was **dormant from v3.7.0 (2022-03-31) to v3.8.0 (2026-10-02)**, then shipped about 25 releases up to v4.7.3 (2026-11-09), including v3.9 to v4.7.1 in three days. Multi-arch images exist only "since v3.12.0" (2026-10-03). Its one-connection sharing is therefore under three months old. GPL-3.0 and the 12.3 MB arm64 image are confirmed.
- Consequence: neither is a mature plan B. If one is used, pin an exact tag and test it; do not track `latest`. Dispatcharr is the more established fallback, at the cost of its stack.
- Minor: Threadfin's feed shows 1.2.39 (2025-09-25) as its last release, not 1.2.37. Jellyfin's feed really does show "12.4" (2026-10-26). MediaMTX v1.23.0 and go2rtc v1.11.0 dates are confirmed.

**5. ffmpeg 5.1 reconnect flags.** Confirmed from `release/5.1/libavformat/http.c`: the six options exist, `reconnect_delay_max` defaults to 120, the delay is `1 + 2*delay`, the loop gives up when the delay exceeds the maximum, and `http_seek_internal` reverts to the original URI. `reconnect_max_retries` and `reconnect_delay_total_max` exist in `master` only. `rw_timeout` is defined in `avio.c` as "Timeout for IO operations (in microseconds)". The statement that all three flags are needed is wrong:
- `filesize` starts as `UINT64_MAX` and stays there without a `Content-Length`, so the test `s->reconnect && s->filesize > 0 && s->off < s->filesize` is already true. For a live TS, `-reconnect 1 -reconnect_streamed 1` is sufficient. `reconnect_streamed` is the one that is mandatory, because the input is non-seekable.
- A provider that drops a non-chunked, unknown-length body produces `AVERROR(EIO)` ("Stream ends prematurely"), not EOF, so `reconnect_at_eof` is not what catches it. Leaving all three on is harmless.
- **INFERENCE**, and the real gap: if the provider answers with chunked transfer encoding and ends it cleanly with a zero-length chunk, `http_buf_read` closes the connection and returns 0, and the next call returns `AVERROR_EOF` before the reconnect loop is reached. ffmpeg 5.1 then ends the input whatever flags are set. This only affects the stand-alone fetcher in 2.1; the design's Node fetcher is not affected. Test for it in the 30-minute pull.

**6. Dispatcharr's default profile.** The parameter string in `core/migrations/0032_limit_default_interleave_delta.py` and the `aac_adtstoasc` sentence in the 0.34.0 changelog section are verbatim. One precision: the quoted profile is `-i {streamUrl} ... -f mpegts pipe:1`, so that ffmpeg fetches the URL itself; a supervisor restarts it instead of ffmpeg reconnecting. The pipe-fed commands are the four other profiles in the same migration (`-fflags +discardcorrupt+genpts+nobuffer -probesize 512K -analyzeduration 0 -i pipe:0 ...`), which are the output stages. Both facts support the report's design: reconnection in our own code, ffmpeg fed from a pipe for output. Note that the 0.34.0 changelog later replaced `+nobuffer`, `-probesize 512K` and `-analyzeduration 0` in the default output profiles with `-probesize 20M -analyzeduration 3M`, so do not copy the short-probe values.

**7. HEVC in HLS.** Apple's authoring spec: 1.5 "The container format for HEVC video MUST be fMP4", 1.10 prefers `hvc1` over `hev1`, 1.2 allows H.264 in fMP4 or MPEG-TS. All listed muxer options are present in 5.1's `hlsenc.c`. Corrections:
- Choose the variant by **client**, not by codec. Apple's rule binds Apple players only. For the TV's native HLS, fMP4 support is **untested per webOS version**: LG's streaming page lists HLS protocol version 5 on webOS 4.0/4.5 and version 7 from 5.0 (version 7 suggests fMP4 may work from 5.0, version 5 suggests it does not on 4.x), and the page does not mention fMP4 at all. Read from a summary of LG's page; test HEVC in TS segments and in fMP4 on the real TV before fixing the TV's variant.
- `append_list` already sets a discontinuity on the next segment (`hlsenc.c` line 3112). `discont_start` only acts on the first sequence number, so it adds nothing after a restart.
- ffmpeg 5.1 writes the fMP4 init entry once, for the first playlist entry only (`hlsenc.c` line 1625). After a failover to a variant with different codec parameters, old and new segments would share one `init.mp4`. **INFERENCE:** on a failover to a different variant, start a new playlist directory and have the player reload, rather than appending.
- Apple's spec lists no MPEG-1 Layer II audio and requires an AAC stereo rendition (2.3). Broadcast-style feeds with MP2 audio need the audio transcode for Apple clients; this must be decided per channel from a probe, not left as an optional variant.

**8. Hold-back and cold start.** hls.js `liveSyncDurationCount` default 3 and `maxBufferLength` default 30 are confirmed. The RFC sentence the report quotes is from the `EXT-X-START` section; the general client rule is section 6.3.3: "the client SHOULD NOT choose a segment that starts less than three target durations from the end of the Playlist file". Same conclusion. The burst inference now has an independent source: tuliprox's docs say "Many providers send 15-25 seconds of media within the first one or two seconds of a new connection and then continue in real time". Side effect to design for: a first viewer who plays the whole burst sits 15 to 25 s behind live.

**9. Pi 5 transcoding.** The processors page quotes are confirmed, and it adds "H264 1080p30 encode (from ISP) ~30–40% CPU". The white paper (RP-010033-WP-1, 28 April 2026, build 05/05/2026) says: 1080p30 "using as little as 60% of **a single CPU core** in low-latency mode" (libx264 ultrafast, zerolatency), 60 to 90% of one core across 0.1 to 20 Mbit/s, and 100 to 150% of one core for the superfast preset. The report wrote "about 60% of the CPU", which overstates the cost fourfold, and its "about four Pi 5s" does not follow.
- Corrected arithmetic (**INFERENCE**): 2160p50 is 6.7 times the pixel rate, so 400 to 600% of one core at ultrafast quality, against 400% available, before any decode. Real-time 4K transcoding is still not viable, and HEVC encoding is far worse. The conclusion stands; the margin is smaller.
- What changes (**INFERENCE**): the white paper measures encode only, at 30 fps. Our measured feed is 1080p50 H.264, which the Pi must also decode in software ("H264 1080p60 decode ~50–60% of CPU"). Scaled to 50 fps, an ultrafast encode is about 100 to 150% of one core at 1080p50 and about 45 to 70% at 720p50, on top of a decode that takes roughly half the machine. So one 720p (or 1080p25) transcode is plausible, 1080p50 to 1080p50 is marginal, and 4K is out. "Never transcode video" should become "never transcode 4K; one 720p transcode is a possible last resort for away-from-home viewing when no lower-bitrate variant exists". Unmeasured; test before relying on it.

**10. Tailscale.** The quotes are confirmed. The same page now describes a third path type, **peer relay** ("usually faster than DERP connections"; shown as `peer-relay` in `tailscale status`). Tailscale Peer Relays went GA on 2026-02-18 and are available on the free plan. The "disallow second IP" consequence is confirmed against XC_VM source (point 1) and unverifiable for XUI.one.

### Does the recommendation hold?

Yes. Building a small relay inside our own server is still the right call, and the survey's reasons survive checking. Change these points:

1. **Blocking prerequisite, before any relay code:** prove that the TV app can play the relay's endless chunked `video/mp2t` response, with H.264 and with HEVC. LG's format tables list `.ts` with H.264, HEVC, MPEG-1 Layer II, Dolby Digital, Dolby Digital Plus and AAC on webOS 4.0, 5.0 and 25, but that describes the container, not progressive HTTP delivery in a web app. The only field evidence I found is one mpegts.js issue (2024-02-21, webOS version not stated) saying live `.ts` IPTV "performs flawlessly" through MSE. webOS 4.x runs Chromium 53. If TS pass-through fails on the real TV, HLS-TS becomes the TV path and cold start and segment settings become central.
2. Key the HLS variant by client (point 7).
3. Treat tuliprox and iptv-proxy as unproven fallbacks; pin versions (point 4).
4. Measure the GOP first, then set `hls_time` to at least the GOP length. ffmpeg 5.1 recomputes `EXT-X-TARGETDURATION` on every playlist write as the largest segment currently in the window (`hlsenc.c` lines 1598-1600). With `-c copy` and uneven keyframes the value can change during a live session, which RFC 8216 section 6.2.1 does not allow.
5. Cap the reconnect and retry ladders. XC_VM's settings include "Flood Limit", "Auth Flood Limit / Seconds / Sleep" ("Number of attempts before connections are slowed down... only affects legitimate clients with valid credentials"). Fast zapping, pre-warming on every voice command and 250 ms retries all count as attempts. Debounce channel changes by 300 to 500 ms and stop after a few retries. Whether this provider enables flood limits is unknown.
6. Relax "never transcode" as in point 9.

### What the report missed

- **TV playback of the TS ring is the largest open risk** and is deferred to another research dimension (see change 1).
- **VOD on Apple clients.** The VOD path is range pass-through only. AVPlayer and Safari do not play `.mkv` or `.avi` (general knowledge, no source opened here; confirm in the player research). iPhone needs either an HLS remux of VOD on the Pi or a player library that reads Matroska. LG lists `.mkv`, `.mp4` and `.avi` natively, with DTS marked "Some models may not support".
- **Parallel range requests.** Players often open more than one range request for a file (index at the end of an MP4, Matroska cues). With one provider slot the relay must serialise them onto one upstream and cache blocks; "each seek cancels the previous request" is not enough. tuliprox documents the resulting 509/401 as "the VLC seek problem". (**INFERENCE** for our players.)
- **Audio codecs on live feeds.** Probe-driven audio handling per channel and per client is needed (MP2, AC-3, E-AC-3). The report mentions one optional variant.
- **Native webOS HLS and failover.** LG: "EXT-X-DISCONTINUITY: ONLY supported for PTS discontinuity on webOS TV 4.0 or later. Apart from PTS discontinuity, other discontinuities, such as codec, container, and pid, are not supported." A failover from a RAW to an HD variant cannot be a discontinuity on the TV's native HLS; the player has to be reloaded.
- **iPhone web playback.** hls.js on iPhone depends on Managed Media Source, which Safari gained in 17.1. Older iOS versions only have native HLS in a web page.
- **Panel flood protection** (change 5) and **slot accounting for `m3u8` output** (point 1).
- **Tailscale Peer Relays** (point 10).
- **UHD H.264 on the TV.** LG's tables give H.264 at 3840x2160 as 30P on 4K models for webOS 5.0 and webOS 25 ("some models support H.264 3840x2160@60P"), and HEVC as 2160@60P up to 60 Mbit/s. A UHD channel sent as H.264 at 50 fps may not play on the TV, and the Pi cannot convert it. Prefer the HEVC variant of UHD channels.
- **ffmpeg 5.1 muxer traps:** changing target duration, single init entry for fMP4, redundant `discont_start` (points 7 and change 4).

### Sources opened for this verification

- https://raw.githubusercontent.com/Vateron-Media/XC_VM/main/src/Streaming/Protection/ConnectionLimiter.php
- https://raw.githubusercontent.com/Vateron-Media/XC_VM/main/src/Streaming/Auth/StreamAuth.php
- https://raw.githubusercontent.com/Vateron-Media/XC_VM/1.0.0/src/www/stream/live.php
- https://raw.githubusercontent.com/Vateron-Media/XC_VM/1.0.0/README.md
- https://raw.githubusercontent.com/Vateron-Media/XC_VM/main/src/Core/Localization/lang/en.ini
- https://github.com/Vateron-Media/XC_VM/releases.atom
- https://raw.githubusercontent.com/euzu/tuliprox/v3.4.0/docs/src/configuration/reverse-proxy.md
- https://raw.githubusercontent.com/euzu/tuliprox/v3.4.14/docs/src/configuration/reverse-proxy.md
- https://raw.githubusercontent.com/euzu/tuliprox/develop/docs/src/configuration/source.md
- https://github.com/euzu/tuliprox/tags.atom
- https://raw.githubusercontent.com/pierre-emmanuelJ/iptv-proxy/master/README.md
- https://github.com/pierre-emmanuelJ/iptv-proxy/releases.atom
- https://hub.docker.com/v2/repositories/pierro777/iptv-proxy/tags/?page_size=5&name=latest
- https://raw.githubusercontent.com/xteve-project/xTeVe-Documentation/master/en/configuration.md
- https://raw.githubusercontent.com/jellyfin/jellyfin/master/src/Jellyfin.LiveTv/TunerHosts/M3UTunerHost.cs
- https://raw.githubusercontent.com/Dispatcharr/Dispatcharr/main/LICENSE
- https://raw.githubusercontent.com/Dispatcharr/Dispatcharr/main/README.md
- https://raw.githubusercontent.com/Dispatcharr/Dispatcharr/main/apps/proxy/config.py
- https://raw.githubusercontent.com/Dispatcharr/Dispatcharr/main/apps/proxy/urls.py
- https://raw.githubusercontent.com/Dispatcharr/Dispatcharr/main/apps/proxy/live_proxy/urls.py
- https://raw.githubusercontent.com/Dispatcharr/Dispatcharr/main/core/migrations/0032_limit_default_interleave_delta.py
- https://raw.githubusercontent.com/Dispatcharr/Dispatcharr/main/CHANGELOG.md
- https://github.com/Dispatcharr/Dispatcharr/releases.atom
- https://dispatcharr.github.io/Dispatcharr-Docs/installation/
- https://dispatcharr.github.io/Dispatcharr-Docs/api/
- https://raw.githubusercontent.com/FFmpeg/FFmpeg/release/5.1/libavformat/http.c
- https://raw.githubusercontent.com/FFmpeg/FFmpeg/release/5.1/libavformat/avio.c
- https://raw.githubusercontent.com/FFmpeg/FFmpeg/release/5.1/libavformat/hlsenc.c
- https://raw.githubusercontent.com/FFmpeg/FFmpeg/master/libavformat/http.c
- https://raw.githubusercontent.com/FFmpeg/FFmpeg/master/libavformat/hlsenc.c
- https://www.rfc-editor.org/rfc/rfc8216.txt
- https://raw.githubusercontent.com/video-dev/hls.js/master/docs/API.md
- https://developer.apple.com/documentation/http-live-streaming/hls-authoring-specification-for-apple-devices
- https://www.raspberrypi.com/documentation/computers/processors.html
- https://pip-assets.raspberrypi.com/categories/685-app-notes-guides-whitepapers/documents/RP-010033-WP-1-H.264%20encoding%20performance%20on%20Raspberry%20Pi%205_series%20computers.pdf
- https://tailscale.com/kb/1257/connection-types
- https://tailscale.com/blog/peer-relays-ga
- https://webostv.developer.lge.com/develop/specifications/streaming-protocol-drm
- https://webostv.developer.lge.com/develop/specifications/video-audio-40
- https://webostv.developer.lge.com/develop/specifications/video-audio-50
- https://webostv.developer.lge.com/develop/specifications/video-audio-250
- https://webostv.developer.lge.com/develop/specifications/web-api-and-web-engine
- https://github.com/xqq/mpegts.js/issues/169
- https://webkit.org/blog/14735/
