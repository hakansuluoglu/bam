# Gap: VOD with one upstream connection

Date: 2026-12-23. Method: public source code and docs only, read from raw files fetched today (copies in `research/src/vod/`). Nothing was run against a provider or a player, so every number below comes from code or from other people's measurements. "INFERENCE" and "UNCONFIRMED" are marked.

## Answer in short

- No client in scope needs more than one request **in steady state**. The trouble is at the hops: opening the file, the first seek, and every later seek.
- The three clients differ in the one property that matters for a one-connection account, namely whether the old socket is closed **before** the new one opens:
  - GStreamer `souphttpsrc` (the HTTP source LG's pipeline uses): closes first. Strictly one request at a time.
  - ffmpeg / ffprobe 5.1: opens the new connection first and closes the old one after. Two sockets for a moment at every hop, and each hop goes back to the original URL unless the redirect was cacheable.
  - Safari / AVFoundation: plays `.mp4` only, starts with a `bytes=0-1` probe, and in the one log found (iOS 6, 2013) used a second TCP connection for the tail of the file. Today's count is UNCONFIRMED. It does not play `.mkv` at all.
- None of the five proxies named in the question funnels concurrent range requests through one upstream reader, and none keeps a byte cache of the file. tuliprox, Dispatcharr and m3u-proxy open one upstream request per client request. tuliprox and Dispatcharr add a short wait (hold the new stream up to 2 s, or wait up to 1 s for the old one to end) and session bookkeeping so the provider keeps seeing "one session"; m3u-proxy adds nothing. TiviBro's helper passes ranges through. Jellyfin reads keyframes from local files only.
- So the design is decided by a provider property, not by the clients: does the panel count the limit per socket, or per viewer row (token, or user + User-Agent + title)? The open member of this panel family (XC_VM) counts per viewer row: its current code lets range requests for the same title coexist on one row, its 1.0.0 code killed the older request. What XUI.one 1.5.13 does is UNCONFIRMED and needs one live test (recipe in section 7).
- Recommendation: do not ship plain 1:1 range pass-through. Put a per-title block cache with a single upstream reader in the Pi server. That is correct under either provider behaviour and makes ffmpeg and Safari safe. It also gives a workable plan for seeking in an HLS remux (section 4, a proposal that has not been run), so Safari can be the iPhone and Mac VOD client (HLS copy-remux for `.mkv`, direct for `.mp4`). The single connection does not force a native engine. Whole-file spooling is not needed.

## 1. What each client does on the wire

| Client | Steady state | Hops at open, `.mkv` with trailing Cues | Hops at open, `.mp4` with trailing moov | Per seek | Old closed before new opens? | Second readers outside the main request |
|---|---|---|---|---|---|---|
| GStreamer `souphttpsrc` + `matroskademux` / `qtdemux` (upstream 1.14.5, 1.16.3, 1.18.6 and `main`; LG's build UNCONFIRMED) | 1 | Push mode: none, the Cues offset is only recorded. Pull mode: 1 out, 1 back | 1 out to moov, 1 back to the first mdat (only when the file is over 4 MiB and upstream is seekable) | First seek in push mode: Cues, then target (2). Later seeks: 1 | Yes (old stream released first) | A `HEAD` only when nothing is in flight. On webOS 26 a duration probe on its own HTTP session, documented for MPEG-TS only |
| ffmpeg / ffprobe 5.1 (`libavformat`) | 1 | Cues are deferred. Each other element listed in the SeekHead that lies far from the header costs 1 out, 1 back | 1 out to moov, 1 back to the first sample | First seek: Cues out, back, target (3). Later: 1 | **No**: 2 sockets at every hop | A second process (Jellyfin's ffprobe, subtitle extraction) is a second reader |
| Safari / AVFoundation, `.mp4` (thin evidence) | 1 or more | Not playable | `bytes=0-1` probe (WebKit, 2018), then whole-file request and a tail request on a second TCP connection (one log, iOS 6, 2013) | Not found | Not established; assume 2 | None known |

### 1.1 ffmpeg and ffprobe 5.1 (confirmed from source)

Files: `libavformat/http.c`, `aviobuf.c`, `matroskadec.c`, `mov.c` at tag `n5.1`. The seek function is byte-identical on the `release/5.1` branch, which is what Debian 12 ships as 5.1.x.

- Every request is open-ended and non-persistent. `http.c` line 1468 adds `Range: bytes=N-` whenever `seekable != 0` (so also `bytes=0-` on the first request), and line 1478 sends `Connection: close` unless `multiple_requests` is set.
- Every seek opens a second socket before closing the first. `http_seek_internal` (line 1898): `s->hd = NULL;` then `http_open_cnx(h, &options)` (line 1952), with the comment "if it fails, continue on old connection", and only then `ffurl_close(old_hd)` (line 1962). `multiple_requests` does not change this path.
- Every seek goes back to the entry URL. Line 1936: "if the location changed (redirect), revert to the original uri". The redirect is reused only from the redirect cache, which stores 301 and 308 forever and any other redirect only if it carried `Expires` or `Cache-Control: max-age` (lines 415 to 430). A panel that answers the movie URL with a plain 302 to a tokenised URL is therefore asked for a new token at every hop.
- Short forward jumps cost nothing: `avio_seek` reads through when the target is within the buffer plus `SHORT_SEEK_THRESHOLD` (32768 bytes, `aviobuf.c` line 44).
- Matroska: `matroska_execute_seekhead` (line 1926) returns at once on a non-seekable input, skips Cues ("defer cues parsing until we actually need cue data") and visits every other SeekHead entry by seeking out and back. `matroska_read_seek` parses Cues on the first seek (line 3927). Which elements sit at the end depends on the muxer; Tags written after the clusters are the usual case (file layout UNCONFIRMED for this catalogue).
- MP4: with mdat before moov and a seekable input, the atom loop skips the mdat with `avio_skip(pb, left)` (line 7788), which becomes an HTTP seek to the tail, and the first packet read seeks back.
- Hop counts that follow (INFERENCE from the code above, not a packet capture): `ffprobe file.mkv` = 1 request plus 2 per far SeekHead element; `ffmpeg -ss T -i file.mkv` = open, Cues, back, target = 4 requests and 3 overlaps; `ffprobe file.mp4` with trailing moov = 3 requests and 2 overlaps.
- Field confirmation: Dispatcharr's changelog names "Jellyfin/FFmpeg clients that issue concurrent byte-range requests for one VOD session" (0.28.0, fix #1426) and "the header probe, the index read near the end of the file, and every seek" each minting a new provider session, which "on a profile limited to one stream" returned HTTP 503 "during playback start and seeks" (0.32.0, fix #1472).

Consequence: ffmpeg on the Pi must never read a provider VOD URL directly. It reads `http://127.0.0.1/...` from our own cache.

### 1.2 webOS native pipeline

What is confirmed:

- The HTTP source in LG's pipeline is `souphttpsrc`. lennylxx's firmware analysis: the webOS 26 duration probe runs "when a TS demuxer joins a pipeline whose source is `souphttpsrc` and whose transport is `URI`"; it "opens its own HTTP session"; "webOS 25 and earlier do not make these requests". The probe is described for MPEG-TS only.
- Upstream `souphttpsrc` does not overlap requests, in any version read. `gst_soup_http_src_do_seek` only stores `request_position`. In 1.14.5, 1.16.3 and 1.18.6 the streaming thread's `create()` then does `g_input_stream_close (src->input_stream, ...)` and unrefs the stream under "Check for pending position change", and only after that calls `gst_soup_http_src_do_request`. On `main` the same step is `gst_soup_http_src_stream_clear`, which blocks until the old stream object is released. Which GStreamer version each webOS release carries was not looked up. Range headers are open-ended (`bytes=N-`) unless a stop position is set. Not traced: whether libsoup has sent the TCP FIN for the abandoned response by the time the new request leaves. The provider can still see a short overlap, which is tuliprox's "milliseconds to seconds".
- The `HEAD` in `gst_soup_http_src_check_seekable` is sent only when no request is in flight; otherwise the function waits for the current request's headers. It is never a concurrent request.
- Upstream `matroskademux` (same comments and log strings present in 1.14.5, 1.18.6 and `main`) in push mode records the Cues position from the SeekHead ("only pick up index location when streaming") and fetches Cues at the first seek ("Seeking to Cues at ..."). In pull mode it jumps to the SeekHead targets at open.
- Upstream `qtdemux` (same in 1.14.5, 1.18.6 and `main`) in push mode: on an mdat without headers it seeks past it ("try to jump over the atom with a seek", only if `upstream_size > 4 * (1 << 20)`), remembers `first_mdat`, and seeks back after the moov.
- Field evidence on an LG C9 (webOS 4.5), TiviBro: with the native player and all subtitle range reads on one resolved URL, "70 subtitle requests, one provider entry request, no failed requests or video errors". TiviBro's relay comment adds that the TV's player "always asks" with Range and stops reading while paused, so an idle open socket is normal.
- Behavioural evidence on webOS 4.10 (jellyfin-webos issue 355, 2026-08-05): the native player uses only the first SeekHead to find Cues; if it does not name Cues, seeking silently fails. That is consistent with a matroskademux-style reader. No request log in that issue.

What is not confirmed:

- LG's GStreamer fork, its buffering element (queue2 ring buffer or download mode) and its `matroskademux` mode per webOS version. No public request log for native `.mkv` or `.mp4` playback on webOS 4.x to 25 was found. The request count per version is therefore UNCONFIRMED; the upstream code predicts one request at a time, 2 to 3 sequential requests at open or first seek.
- Whether webOS 26 adds a second-session probe for `.mkv` or `.mp4` as it does for TS. UNCONFIRMED. lennylxx notes that a stream "the app cannot identify as TS ... plays with no declared type, so the TV detects the format itself and still makes the extra requests", so declare the MIME type on the source element.
- Apps add their own readers. lennylxx's `media-probe.ts` fetches up to 2 MB from the front and 2 MB from the tail with `fetch` while "the media itself streams independently on the `<video>` element". TiviBro's subtitle reader does the same kind of thing. Our TV app must not do this against the provider; against the Pi it is free.

### 1.3 Safari (iPhone and Mac)

- `.mkv` and `.avi` do not play in Safari or AVPlayer (established in `apple-engine.md`). For most of the catalogue Safari never issues a range request to a file; it fetches HLS playlists and segments from the Pi.
- `.mp4` direct: WebKit engineer Youenn Fablet, bug 184447 (2018-04-10): "WebKit will do a 0-1 byte range request and expect a 206 with 2 bytes as a response" and "Based on the response, it will do loading or not with additional range requests." Bug 284443 (2024-12, Safari 17): a server that answers the probe with 200 breaks playback on iPhone; "is supposed to return code 206 for that, not 200".
- Trailing moov: Steve Souders's server log (iOS 6, 2013-04-16, a 4 MB test file with `preload='none'`): `bytes=0-1` and `bytes=0-4372372` on connection 49186, then `bytes=4325376-4372372` on connection 49187. Two TCP connections. The post does not state where the moov was; a commenter says the metadata was at the end. It is thirteen years old, and it is the only request log with connection ids that could be opened. Low confidence for today's Safari.
- Three Apple Developer Forums threads that came up in search describe the same shape, but the pages sit behind a bot check and were not opened, so they are not used as evidence here.
- A current count for Safari 26 / 27 was not found. UNCONFIRMED. Design for at least two concurrent client requests and for an early `bytes=0-1`.
- For comparison, an ffmpeg-style engine on tvOS 26.6 (AetherEngine issue 281, 2026-08-02) logged three sequential connections for a non-fast-start MP4 (start, tail 1,125 bytes from the end, back to offset 5,756), 1.2 to 2.8 s in total. That is what a native-engine hand-off would do to the provider if it bypassed the Pi.

## 2. What the provider side probably counts

Source: XC_VM (AGPL-3.0), the open panel of this family. Its 1.0.0 README says it is "based on publicly available Xtream Codes source code". This is evidence about the family, **not** about XUI.one 1.5.13, which is closed.

- A VOD viewer is one row in `lines_live`, keyed by the token's `uuid`.
- Tag 1.0.0, `src/www/stream/vod.php`: with the Redis handler the row is looked up by uuid only. Without it, a request that carries `Range` and has no row under its uuid is matched by `user_id`, `container = 'VOD'`, `user_agent` and `stream_id`. When a row is found and its php-fpm worker is still running, the old worker is killed (`posix_kill(intval($rConnection['pid']), 9)`) and the row's `pid` is set to the new worker. Latest request wins; the row count stays 1.
- On `main` today (`src/Public/stream/vod.php`) the kill is skipped for range requests: "Do not kill active workers handling concurrent HTTP Range requests for the same stream. Killing in-flight Range workers immediately breaks video streaming". The fallback match also includes the client address.
- The line limit is enforced by `StreamAuth::validateConnections`, which closes other rows (covered in `pi-relay.md`).

What follows (INFERENCE):

- In this family the unit that is counted is the viewer row, not the socket. Range requests on the same tokenised URL share one row. Depending on version, a second request on that row either coexists with the first (`main`) or kills it (1.0.0).
- A request that gets a new token and does not match the existing row is a second connection, and the limit then closes a row.
- TiviBro's measurement is consistent with the `main` behaviour and not with 1.0.0: 70 range reads on the player's own resolved URL coexisted with the video, while one request through the entry URL was "followed by another video error about 34 seconds later". TiviBro does not know the panel and says "the exact server-side enforcement implementation is not observable", so this is a fit, not a proof.
- Tokenised URLs expire for new requests. TiviBro: "HTTP 509 after about ten minutes on one [provider] while the video's open connection carries on". Dispatcharr retries from the entry URL when the cached final URL returns 4xx.
- tuliprox documents the other failure, where the panel counts sockets or is slow to notice a close: "It takes milliseconds to seconds for the upstream provider to realize the old connection is dead ... they will view this new seek-request as a second concurrent stream and reject it with an HTTP 509 ... or HTTP 401."

## 3. How the existing proxies serve a seekable file

| Proxy (version read) | Upstream per client request or per session? | Second range while the first is open | Byte cache | How "one connection" is kept |
|---|---|---|---|---|
| tuliprox (`develop` docs, 2026-12-23; source code not read) | Per client request (as documented) | Allowed for `grace_period_millis` (2000). With `grace_period_hold_stream: true` data is held back until the check; if the old connection is still there the new one is killed and gets `user_connections_exhausted.ts` | None. The optional ring buffer is a stream buffer; "Streams outside the selection allocate no ring buffer and are piped directly" | "VOD, series and local playback use logical session identities so size, range, seek and reopen requests can continue the same playback across sockets"; follow-ups stay on the pinned provider account |
| Dispatcharr (`main`, 2026-12-23; latest release 0.35.0 of 2026-12-21) | Per client request: `RedisBackedVODConnection.get_stream` does one `requests.get(final_url, headers={'Range': ...}, stream=True)` per call | Siblings each hold their own upstream response; only Dispatcharr's own `profile_connections` counter stays at 1 | None | First request gets a 301 to a URL carrying `session_id`, cached by ffmpeg (`Cache-Control: private, max-age=21600`). The post-redirect provider URL is stored as `final_url` and reused. Bare-URL reopeners are matched by user, address, User-Agent; a busy match waits up to 1 s (`SESSION_SETTLE_SECONDS`). Mid-stream stalls reopen at the absolute byte offset, up to 3 times |
| m3u-proxy (`master`) | Per client request | Independent: "VOD is excluded because each client needs independent Range request support" | None for files | Nothing. Range pass-through, plus reconnect from `range_start + bytes_served` after a 5 s chunk timeout, up to 5 times |
| TiviBro helper (`main`) | Per client request; "Bodies are streamed, never buffered" and Range is passed through. For http the native player goes direct, not through the helper | Independent | None for media (a cue cache for subtitles only) | Resolve the redirect once, then hand the same session URL to the player and to every other reader; reads pause while the playback buffer is low; a 16-byte request to the entry link renews the session after refusals |
| Jellyfin (`master`) | Not a proxy: ffprobe, then ffmpeg per HLS job | Each ffmpeg restart is a new reader with the hop pattern of section 1.1 | Segment files on disk | Nothing provider-aware |
| rclone VFS full cache (`master`) | Per gap in a sparse cache file | Opens another downloader; the source says `// FIXME implement max downloaders` | Yes, sparse file | Cannot guarantee one connection |

Jellyfin's copy-remux details, since the question names them:

- The playlist is written whole and up front (`DynamicHlsPlaylistGenerator.CreateMainPlaylist`). When remuxing video it uses keyframe-aligned segment lengths if keyframes can be extracted, otherwise equal-length segments computed from the runtime.
- Only metadata-based extractors run on demand, and only for extensions in `AllowOnDemandMetadataBasedKeyframeExtractionForExtensions` (default `["mkv"]`). The Matroska extractor is gated to local files: "Only local files are supported, remote URLs (e.g. .strm items) can't be opened as files." It reads the SeekHead and jumps to Cues with a `FileStream`.
- So for a provider URL Jellyfin falls back to equal-length segments, which with stream copy do not line up with keyframes.
- A seek restarts ffmpeg: in `DynamicHlsController`, a requested segment behind the current transcoding index, or more than `24 / SegmentLength` segments ahead, kills the job and starts a new one at that segment.

No project found does "single upstream reader plus block cache" for IPTV VOD. That part has to be written, and it is small.

## 4. Design verdict

| Option | Works when | Breaks when | Verdict |
|---|---|---|---|
| Plain 1:1 range pass-through, "each seek cancels the previous request" | The client closes before it opens (souphttpsrc) **and** the provider maps repeated ranges to one viewer | ffmpeg (opens first, re-hits the entry URL), Safari (probe plus tail on a second connection), any app-side probe, any provider that counts sockets or is slow to release | Reject. It is the base of tuliprox, Dispatcharr and m3u-proxy. tuliprox needs its grace window and Dispatcharr shipped three fixes in 2026 (#1426, #1472, #1884) for exactly these failures |
| Block cache with one upstream reader | Always: the provider sees one socket, one User-Agent, one session URL, whatever the clients do | Costs a few hundred lines and disk space | **Choose** |
| Spool the whole file to NVMe | Always, after the download | Reads at line speed, which tuliprox's `throttle_kbps` note says providers "often view ... as abuse or scraping and will ban the IP"; wastes the single slot on bytes nobody watches | Not needed. The block cache's sparse file is a partial spool already |

### Rules for the block cache (design proposal, INFERENCE from the evidence above)

1. One session per title: request the entry URL once, follow the redirect once, keep the final URL. Reuse it for every later request. Go back to the entry URL only after 401, 403, 404 or 509 on the final URL.
2. One fixed User-Agent on every upstream request for the whole account, live and VOD.
3. At most one upstream request in flight. Order is close, wait for the socket's `close` event, then open. If the open is refused (401, 403, 509, or a short placeholder clip instead of the file), back off 250 ms, 500 ms, 1 s, 2 s and retry; that covers tuliprox's "milliseconds to seconds".
4. Sparse file per title plus a block bitmap, block size 1 to 4 MiB. Keep the head and the tail for the life of the session; that is where the EBML header, SeekHead, Tracks, Cues and a trailing moov live. After the first play, every probe (ffprobe, each ffmpeg restart, Safari's `bytes=0-1` and tail read, subtitle extraction) is served from disk.
5. Serve any number of concurrent client range requests. A request for cached bytes is answered at once. A request for missing bytes waits on the reader. The reader follows the most recent request from the playing client; a forward gap under about 1 MiB is read through instead of reconnecting (rclone uses `maxSkipBytes = 1024 * 1024` for the same decision).
6. Answer `HEAD` and `bytes=0-1` from stored metadata with a correct 206 and `Content-Range` total. Never answer a range request with 200.
7. Bound read-ahead (the 16 MB already in `pi-relay.md` is fine) so the provider never sees a line-speed download. Evict by LRU with a size cap.
8. A read that stalls is resumed at the absolute byte offset on the same session URL (Dispatcharr and m3u-proxy both do this, 3 and 5 attempts).

### Seeking in an on-the-fly HLS remux with one connection

A proposal for the open point in `apple-engine.md`. It combines Jellyfin's playlist method with the block cache. Nobody was found doing it against a remote one-connection source, and it has not been run.

1. On first play of an `.mkv`, the cache fetches the head, then the Cues from the tail: two bounded reads, sequential, on the one connection.
2. The server builds the complete VOD playlist up front from the Cues, with segment boundaries on keyframes (Jellyfin's `ComputeSegments` approach). Duration comes from the container, with Xtream `get_vod_info` as a cross-check.
3. ffmpeg runs with `-ss <segment start> -i http://127.0.0.1/<cache>` and `-c copy`, writing segments from that index on. It restarts when Safari asks for a segment outside the window being written (Jellyfin's rule: behind, or more than 24 s ahead).
4. Each restart costs ffmpeg 4 requests against the cache, of which 3 are answered from disk. The provider sees one reposition of the single reader.

Risk to test first: Cues need not list every keyframe (a NuvioTVSmart note mentions files with Cues about every 10 s, seen in a search result only). With `-c copy`, ffmpeg cuts at real keyframes, so segment durations can differ from a playlist computed from Cues. Jellyfin accepts this for local files; whether Safari tolerates the drift over a two-hour film is UNCONFIRMED. The fallback is Jellyfin's other path: equal-length segments, at the price of imprecise seeks, or building the keyframe list by reading the file once.

### Can Safari be the iPhone and Mac VOD client?

Yes, as far as the connection limit goes.

- `.mkv` and `.avi`: HLS copy-remux as above. Safari talks only to the Pi.
- `.mp4`: direct through the block cache, which absorbs the probe, the tail read and any second connection.
- What can still force a native engine or an external-player hand-off is codec support (DTS, TrueHD, bitmap subtitles, see `apple-engine.md`), not the single connection. If a native engine is used, it must read from the Pi cache, not the provider.

On the TV, point the `<video>` at the Pi cache as well, with an explicit MIME type. Direct-to-provider would probably work on webOS 25 and earlier (souphttpsrc closes before it opens), but it removes the Pi's control of the slot and is exposed to whatever webOS 26 does for non-TS files.

## 5. Conflicts between sources

- tuliprox says a seek on a one-connection account is rejected with 509 or 401. XC_VM's code says a repeated range request joins the viewer's row (or, in 1.0.0, kills the older worker). Both can be true for different panels and settings. I trust the XC_VM source for the mechanism in that family and tuliprox for the fact that some providers behave the other way. Neither tells us what XUI.one 1.5.13 does.
- Dispatcharr's fix assumes ffmpeg "keeps a permanent redirect for the life of one open". The 5.1 source agrees (301 and 308 are cached with no expiry). A 302 without `Expires` or `max-age` is not cached, which is the common panel answer.

## 6. Not confirmed

- XUI.one 1.5.13: whether VOD goes through a redirect to a tokenised URL, whether range requests for the same title join one connection, how fast a closed socket frees the slot, and whether a second request is refused or evicts the first.
- LG's actual request pattern for `.mkv` and `.mp4`, per webOS version, and whether webOS 26 probes non-TS files on a second session.
- Safari 26 / 27 request count and overlap for a trailing-moov `.mp4`.
- Where Cues, Tags and moov sit in this provider's files.
- The 34 s in TiviBro's report is one provider, one title, one TV.

## 7. Measurement recipe (not run; public-source rule)

Loopback, no provider involved:

1. A Node logging server on the Pi that serves two synthetic files (ffmpeg-made `.mkv` with Cues at the end, `.mp4` without `faststart`), supports Range, and logs for each request: time, socket id, method, Range, User-Agent, bytes sent, and the time the socket closed.
2. Play each file, then seek three times, from: the TV's `<video>` (with and without `type`), `ffprobe`, `ffmpeg -ss 600 -i`, Safari on iPhone, Safari on Mac.
3. Read off: maximum sockets open at once, hops at open and per seek, and whether a new socket opened before the previous one closed.

Against the provider, one title, a few minutes (needs the owner's go-ahead, since it uses the account):

1. Request the movie URL with `curl -sI`: is there a 302, and does the target carry a token?
2. Open `bytes=0-` and hold it. Open a second `bytes=N-` on the same final URL with the same User-Agent. Record which one survives and what the loser gets.
3. Repeat with a different User-Agent, and again through the entry URL.
4. Close a request and reopen at once; measure how long a refusal lasts.

## Sources (all opened 2026-12-23 unless marked)

- FFmpeg `n5.1`: https://raw.githubusercontent.com/FFmpeg/FFmpeg/n5.1/libavformat/http.c , https://raw.githubusercontent.com/FFmpeg/FFmpeg/n5.1/libavformat/aviobuf.c , https://raw.githubusercontent.com/FFmpeg/FFmpeg/n5.1/libavformat/matroskadec.c , https://raw.githubusercontent.com/FFmpeg/FFmpeg/n5.1/libavformat/mov.c ; branch: https://raw.githubusercontent.com/FFmpeg/FFmpeg/release/5.1/libavformat/http.c
- GStreamer 1.14.5, 1.16.3, 1.18.6: https://raw.githubusercontent.com/GStreamer/gst-plugins-good/1.14.5/ext/soup/gstsouphttpsrc.c , https://raw.githubusercontent.com/GStreamer/gst-plugins-good/1.18.6/ext/soup/gstsouphttpsrc.c (same path under tag 1.16.3; `gst/matroska/matroska-demux.c` and `gst/isomp4/qtdemux.c` under the same tags)
- GStreamer `main`: https://raw.githubusercontent.com/GStreamer/gstreamer/main/subprojects/gst-plugins-good/ext/soup/gstsouphttpsrc.c , https://raw.githubusercontent.com/GStreamer/gstreamer/main/subprojects/gst-plugins-good/gst/matroska/matroska-demux.c , https://raw.githubusercontent.com/GStreamer/gstreamer/main/subprojects/gst-plugins-good/gst/isomp4/qtdemux.c
- lennylxx: https://github.com/lennylxx/webos-iptv-player/blob/main/docs/mpeg-ts.md , https://github.com/lennylxx/webos-iptv-player/blob/main/src/services/media-probe.ts
- TiviBro: https://github.com/ohmybahgosh/TiviBro/blob/main/docs/mkv-buffering-investigation.md , https://github.com/ohmybahgosh/TiviBro/blob/main/service/proxy.js , https://github.com/ohmybahgosh/TiviBro/blob/main/app/js/embedsubs.js , https://github.com/ohmybahgosh/TiviBro/blob/main/docs/ARCHITECTURE.md
- jellyfin-webos issue 355: https://github.com/jellyfin/jellyfin-webos/issues/355
- XC_VM: https://raw.githubusercontent.com/Vateron-Media/XC_VM/main/src/Public/stream/vod.php , https://raw.githubusercontent.com/Vateron-Media/XC_VM/1.0.0/src/www/stream/vod.php
- tuliprox: https://raw.githubusercontent.com/euzu/tuliprox/develop/docs/src/configuration/reverse-proxy.md
- Dispatcharr: https://raw.githubusercontent.com/Dispatcharr/Dispatcharr/main/CHANGELOG.md , https://raw.githubusercontent.com/Dispatcharr/Dispatcharr/main/apps/proxy/vod_proxy/multi_worker_connection_manager.py
- m3u-proxy: https://raw.githubusercontent.com/m3ue/m3u-proxy/master/src/stream_manager.py
- Jellyfin: https://raw.githubusercontent.com/jellyfin/jellyfin/master/src/Jellyfin.MediaEncoding.Hls/Playlist/DynamicHlsPlaylistGenerator.cs , https://raw.githubusercontent.com/jellyfin/jellyfin/master/src/Jellyfin.MediaEncoding.Hls/Extractors/MatroskaKeyframeExtractor.cs , https://raw.githubusercontent.com/jellyfin/jellyfin/master/src/Jellyfin.MediaEncoding.Keyframes/Matroska/MatroskaKeyframeExtractor.cs , https://raw.githubusercontent.com/jellyfin/jellyfin/master/MediaBrowser.Model/Configuration/EncodingOptions.cs , https://raw.githubusercontent.com/jellyfin/jellyfin/master/Jellyfin.Api/Controllers/DynamicHlsController.cs
- rclone: https://raw.githubusercontent.com/rclone/rclone/master/vfs/vfscache/downloaders/downloaders.go
- WebKit: https://bugs.webkit.org/show_bug.cgi?id=184447 , https://bugs.webkit.org/show_bug.cgi?id=284443
- Souders: https://www.stevesouders.com/blog/2013/04/21/html5-video-bytes-on-ios/
- AetherEngine issue 281: https://github.com/superuser404notfound/AetherEngine/issues/281
