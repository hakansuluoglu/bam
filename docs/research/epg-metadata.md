# EPG, logos, VOD metadata and catalog clean-up

Research date: 2026-12-23. Everything below was opened on that date unless another date is given. "Measured" means I downloaded the public file or ran the test myself; the provider was never contacted. Items I could not confirm are repeated in "Not confirmed" at the end.

## Summary

- **Guide data:** take the ready-made Turkish XMLTV file from open-epg.com (331 channels, updated daily, includes beIN SPORTS 1-5) as the v1 source. Keep the iptv-org/epg grabber on the Pi as the fallback, not the default: it works, but its Turkish scrapers broke for months twice in the last 18 months.
- **Logos:** tv-logo/tv-logos has 301 Turkish PNGs but no beIN SPORTS 1-4; the iptv-org logo table covers 425 Turkish channels and has beIN SPORTS entries (1 and 2 checked). Use both, cache the files on the Pi, fall back to the provider icon.
- **Duplicates:** no library does this well enough to adopt. Build a small name parser (base name + quality tags) and keep each variant as its own addressable row under one logical channel. With one provider connection, failover must be close-then-open and bulk probing is off the table.
- **VOD:** call the Xtream API, not the M3U. The list and info calls already carry posters and plots and may carry a TMDB id, so title parsing is the fallback. TMDB is free for non-commercial use with attribution and a 6-month cache limit; its terms forbid using TMDB content with AI applications, so keep it away from the voice assistant.
- **Storage:** one SQLite file on the Pi (Node 24's built-in `node:sqlite` has FTS5), synced on a schedule; clients only ever call paged JSON endpoints.

---

## 1. EPG for Turkish channels

### 1.1 The provider's own EPG

The Xtream API exposes three guide calls (client reference: https://github.com/tellytv/go.xtream-codes/blob/master/xtream-codes.go):

| Call | Returns |
|---|---|
| `player_api.php?...&action=get_short_epg&stream_id=N&limit=K` | next K entries for one stream (default 4) |
| `player_api.php?...&action=get_simple_data_table&stream_id=N` | full table for one stream |
| `xmltv.php?username=..&password=..` | whole-panel XMLTV |

The listing fields are `id, epg_id, title, lang, start, end, description, channel_id, start_timestamp, stop_timestamp, now_playing, has_archive`; `title` and `description` are **base64-encoded** (typed `Base64Value` in https://github.com/tellytv/go.xtream-codes/blob/master/structs.go). The link from a stream to its guide is the `epg_channel_id` field of `get_live_streams`.

Since only a small share of channels have an `epg_channel_id`, the provider EPG cannot be the main source. Use it as a per-channel fallback (`get_short_epg`, cached about 2 hours) and treat a present `epg_channel_id` as a matching hint for external sources.

### 1.2 Ready-made XMLTV files (no grabber to maintain)

Measured 2026-12-23 by downloading each file and counting.

| Source | File | Channels (with programmes) | Programmes | Descriptions | Window | beIN SPORTS 1-4 |
|---|---|---|---|---|---|---|
| open-epg.com | `https://www.open-epg.com/files/turkey.xml.gz` (893 KB gz, 9.0 MB raw) | 331 (326) | 29,960 | 27,082 (90%) | 21 Dec 03:55 UTC to 25 Dec 12:00 UTC | yes, 30-42 programmes each |
| epgshare01 | `https://epgshare01.online/epgshare01/epg_ripper_TR1.xml.gz` (163 KB gz, 2.4 MB raw) | 178 (140) | 15,299 | 32 (0.2%) | 23 Dec to 27 Dec, +0300 | yes, under the ids `Beinsports.tr`, `Beinsports.2.tr`, `.3`, `.4` (40-49 programmes each); the look-alike ids `beIN.SPORTS.1-4.tr` are present with 0 programmes |

- open-epg: guide index at https://www.open-epg.com/app/guides.php lists Turkey as "331 channels", last update 2026-12-23; channel id list at https://www.open-epg.com/merged/turkey.xml.txt. Ids look like `beINSPORTS1.tr`, `KanalD.tr`, `TRT1.tr`. Every channel carries an `<icon>` on images.open-epg.com. Some entries have `<sub-title>` and `<episode-num>`. The site says the service is free and updated daily (https://www.open-epg.com/app/index.php); I found **no licence or terms text**.
- epgshare01: directory index https://epgshare01.online/epgshare01/ (files dated 22-Dec-2026 23:39), readme https://epgshare01.online/epgshare01/0_READ_ME_FIRST_AS_I_CONTAIN_VERY_HELPFUL_INFO.html. There is also a larger `epg_ripper_TR3.xml.gz` (1.69 MB gz, about 287 ids) that I did not download. Ids look like `TRT.1.HD.tr`. Donation-funded, no stated terms. Titles only, so it is a second choice.
- **epg.pw has no Turkish XMLTV bundle.** Its XMLTV page (https://epg.pw/xmltv.html?lang=en) offers per-country files only for AU, BR, CA, CN, DE, FR, GB, HK, ID, IN, JP, MY, NZ, PH, RU, SG, TW, US, VN, ZA (plus an all-countries file); `epg_TR.xml` returns 404. The Turkey area page (https://epg.pw/areas/tr.html?lang=en) has a channel table with a header and zero rows in its HTML. Whether individual Turkish channels can be fetched per channel id is UNCONFIRMED. Not a v1 source.
- A Turkish community file exists at `streams.uzunmuhalefet.com/epg/tr.xml`, announced as active on 12.12.2025 in https://forum.donanimhaber.com/turk-kanallari-legal-iptv-playlist-otomatik-guncelleme--148828775. I did not fetch the file itself: UNCONFIRMED as of today.
- iptv-org no longer has a Turkish hosted guide: its GUIDES.md (https://github.com/iptv-org/epg/blob/master/GUIDES.md) lists only four community hosts, none Turkish.

### 1.3 iptv-org/epg grabber (self-run)

Repo https://github.com/iptv-org/epg, Unlicense, last commit 2026-12-22 (https://github.com/iptv-org/epg/commits/master.atom), uses `epg-grabber` ^0.48.0, `engines.node >=18.18.0` so Node 24 is fine (https://raw.githubusercontent.com/iptv-org/epg/master/package.json).

Turkish sites present in SITES.md today (https://github.com/iptv-org/epg/blob/master/SITES.md), all green. Green only means no open issue labelled `status:down` or `status:warning` (https://raw.githubusercontent.com/iptv-org/epg/master/scripts/models/site.ts); it is not a live health check.

| Site | Channels | Default days | Programme fields | Notes |
|---|---|---|---|---|
| `digiturk.com.tr` | 112 | 2 | title, start, stop | Site readme: "only accessible with a Turkish IP address". Has beIN SPORTS 1-5 and MAX 1-2. |
| `tvplus.com.tr` | 150 | 2 | title, description, category, icon, image | No beIN SPORTS; has S Sport 1-2, tabii spor. Channel file also carries logo URLs. |
| `dsmart.com.tr` | 100 | 2 | title, description, category | |
| `turksatkablo.com.tr` | 177 | 2 | title, start, stop | |

Sources: the four `sites/<site>/<site>.channels.xml` and `.config.js` files under https://github.com/iptv-org/epg/tree/master/sites. **There is no tivibu, TOD, Exxen or beIN Connect grabber.** `beinsports.com` and `bein.com` exist but only for AU, FR, MENA, MY, NZ, US feeds, not Turkey.

Channel ids: the output `<channel id>` is the `xmltv_id` from the channels file, in the form `TRT1.tr@SD`, `KanalD.tr@SD`, `SSport.tr@SD` (channel id plus `@feed`). If `xmltv_id` is empty the grabber substitutes the site's own id (`if (!channel.xmltv_id) channel.xmltv_id = channel.site_id` in https://raw.githubusercontent.com/iptv-org/epg/master/scripts/commands/epg/grab.ts). That matters here: in the digiturk file beIN SPORTS 1-4 have an empty `xmltv_id`, so their guide comes out under ids `193`, `310`, `312`, `495`. Map them by hand.

Reliability record (GitHub issues, dates from the issue pages):
- tvplus.com.tr returned 0 programmes from 2026-01-13 until the fix merged 2026-04-20: https://github.com/iptv-org/epg/issues/2983 (fixed by PR 3088).
- digiturk.com.tr had fetch errors reported 2025-08-17, closed 2025-12-02 (https://github.com/iptv-org/epg/issues/2840), and another report opened 2025-12-02, closed 2025-12-14 (https://github.com/iptv-org/epg/issues/2940).

So a self-run grabber is a scraper that needs watching. That is the reason it is the fallback.

**Running it on the Pi.** Two supported ways:

1. Docker (simplest). The publish workflow builds `linux/amd64,linux/arm64` (https://raw.githubusercontent.com/iptv-org/epg/master/.github/workflows/docker-publish.yml); the image is `node:22-alpine` + pm2 and serves the result on port 3000.
   ```sh
   docker run -d --name epg --restart unless-stopped -p 3000:3000 \
     -e CRON_SCHEDULE="15 4,16 * * *" -e DAYS=2 -e MAX_CONNECTIONS=2 -e GZIP=true \
     -v /srv/iptv/epg/channels.xml:/epg/public/channels.xml \
     ghcr.io/iptv-org/epg:master
   ```
   Output: `http://<pi>:3000/guide.xml`. Env vars `CRON_SCHEDULE` (default `0 0 * * *`), `MAX_CONNECTIONS` (1), `DAYS`, `GZIP`, `TIMEOUT`, `DELAY`, `RUN_AT_STARTUP` (true) per the README. `SITES=digiturk.com.tr,tvplus.com.tr` grabs whole sites instead of a channels file (https://raw.githubusercontent.com/iptv-org/epg/master/pm2.config.js). Whether the published arm64 image actually runs on a Pi 5 is UNCONFIRMED (I read the workflow, I did not pull the image).
2. Clone + systemd timer:
   ```sh
   git clone --depth 1 -b master https://github.com/iptv-org/epg.git && cd epg && npm install
   npm run grab --- --channels=/srv/iptv/epg/channels.xml --output=/srv/iptv/epg/guide.xml --days=2 --maxConnections=2 --gzip
   ```
   The README suggests `npx chronos --execute="..." --pattern="0 0,12 * * *" --log` for scheduling; a systemd timer does the same with fewer processes.

The custom `channels.xml` is just the wanted `<channel site=".." site_id=".." lang="tr" xmltv_id="..">` lines copied out of the four site files. Restrict it to the channels you watch (tens, not thousands): one site request per channel per day keeps a run short and polite.

### 1.4 Matching provider channels to guide channels

Do this on the **logical channel** (section 3), not on each provider stream, and only for the groups the household watches. Resolution order, first hit wins:

1. **Manual override table** (`channel_id -> epg_source, epg_channel_id`). Editable from the web admin page. This is what makes beIN SPORTS 1 right forever.
2. **Exact id**: provider `epg_channel_id`, lower-cased, equals an XMLTV channel id in any loaded source.
3. **Exact normalised name**: folded base name (section 3.2) equals the folded XMLTV display name, or a name or `alt_names` entry in iptv-org's channel table (444 Turkish channels in https://iptv-org.github.io/api/channels.json, measured).
4. **Fuzzy name**, auto-accept only at a high score, otherwise put in a review list.

Prior art for steps 2-4 is Dispatcharr's matcher (AGPL-3.0, v0.35.0, https://raw.githubusercontent.com/Dispatcharr/Dispatcharr/main/apps/channels/epg_matching.py): exact `tvg_id`, then `rapidfuzz` `fuzz.ratio` on a normalised name (lower-case, drop `[...]` and `(...)`, drop punctuation, drop the words tv, channel, network, hd, uhd, 1080p, 720p, ...), plus a +15/-15 bonus when the id's `.xx` country suffix matches the preferred region. Bulk thresholds: accept at 90 or more, accept without ML at 80 or more, below that an optional sentence-transformer pass. Copy the idea, not the code (AGPL, Python, and the ML pass is too heavy for this).

Two rules Dispatcharr's defaults do not give you and this catalog needs:
- **Digits must match exactly.** `fuzz.ratio("bein sports 1", "bein sports 2")` is 92, above the accept threshold. Compare number tokens first and reject on mismatch.
- **Country gate.** Only match channels whose provider group or prefix is Turkish against Turkish guide ids (`.tr`).

---

## 2. Channel logos

| Set | Turkish coverage | Format | Licence | Notes |
|---|---|---|---|---|
| tv-logo/tv-logos, `countries/turkey` (https://github.com/tv-logo/tv-logos/tree/main/countries/turkey) | 301 PNGs (measured). Nationals, TRT family, beIN Movies/Series, S Sport, D-Smart packs. **No beIN SPORTS 1-4/MAX**, only `bein-sports-haber-tr.png`. | PNG, 512 px wide, transparent | README states logos are used under "CC BY-SA and CC BY-NC-SA", free for personal use, no selling; there is no LICENSE file and the marks stay trademarks | Naming: lower-case, dashes, `-tr.png` suffix, `-hd` and `-hz` (horizontal) variants, e.g. `kanal-d-tr.png`, `trt-1-hd-tr.png`. Last commit 2026-05-02 (https://github.com/tv-logo/tv-logos/commits/main.atom). |
| iptv-org logo table (https://iptv-org.github.io/api/logos.json, docs https://github.com/iptv-org/api) | 429 rows for 425 of 444 Turkish channels (measured). Channel ids `beINSports1Turk.tr` to `beINSports5Turk.tr` exist; I checked the logo rows for 1 and 2, both are 265x39 SVG wordmarks hosted on a wiki | 408 PNG, 13 JPEG, 4 SVG, 4 WebP; sizes vary a lot | Table is public domain (Unlicense, https://github.com/iptv-org/database/blob/master/LICENSE); the images are third-party hosted | 312 of the Turkish URLs are on i.imgur.com, 55 on upload.wikimedia.org. Hotlinks, so they must be downloaded and cached. Has `width`, `height`, `tags` (e.g. horizontal, white) to pick from. |
| open-epg icons | one per guide channel (331) | PNG on images.open-epg.com | none stated | Comes free with the guide file once a channel is matched. |
| tvplus logos | 150 | WebP on a tvplus host with a non-standard port | operator assets | Listed as `logo=` in iptv-org's tvplus channels file. Fragile; last resort. |
| Provider `stream_icon` | all streams, quality unknown | varies | n/a | Plain HTTP, so it must be proxied anyway. |

Matching and caching:
- Build an index once per logo refresh: for tv-logos, strip `-tr.png`, `-hd`, `-hz`, turn dashes into spaces and fold (section 3.2) so `kanal-d-tr.png` becomes key `kanal d`. For iptv-org, key by channel id and by folded name and alt names.
- Resolution order per logical channel: manual override, tv-logos by folded name, iptv-org by matched channel id, iptv-org by folded name, open-epg icon of the matched guide channel, provider icon, generated monogram tile.
- Download once to `/srv/iptv/logos/<sha1>.<ext>` (formats are mixed: PNG, SVG, JPEG, WebP), store the path and source on the channel row, serve from the Pi with a long `Cache-Control`. Do not hotlink from clients: third-party links rot, the provider is plain HTTP, and a local cache makes the grid load instantly. Re-validate monthly.
- For a modern grid you want consistent tiles: render every logo centred on a fixed-ratio tile with padding in CSS (`object-fit: contain`) rather than trusting source dimensions.

---

## 3. Collapsing duplicates into logical channels

### 3.1 What existing projects do

| Project | Model | Useful idea | Why not adopt it whole |
|---|---|---|---|
| Dispatcharr v0.35.0, AGPL-3.0 (https://github.com/Dispatcharr/Dispatcharr) | `Channel` has many `Stream` through `ChannelStream(order)`; playback walks streams by `channelstream__order` and takes the first with free capacity (https://raw.githubusercontent.com/Dispatcharr/Dispatcharr/main/apps/channels/models.py). Streams keep `last_seen`, `is_stale`, `stream_stats`. | The data model: channel, ordered stream links, stale marking instead of deleting. | Django + Celery + Redis + Postgres, AGPL. A whole second system. |
| Stream-Mapparr, MIT, last commit 2026-11-29 (https://github.com/PiratesIRC/Stream-Mapparr) | Dispatcharr plugin that attaches streams to channels by name and sorts them. | Multi-stage match (exact, substring, token-sort), alias table, quality order "4K, UHD, FHD, HD, SD, using probed resolution where available or the name otherwise", stripping of invisible characters and box-drawing tags, and explicit handling of "superscript RAW" markers and tags like `3840P`. Placeholder demotion (a "720p" stream with almost no video is ranked last). | Python, tied to Dispatcharr, channel databases are US/EU, none for Turkey. Read `fuzzy_matcher.py` for the rules. |
| m3u-editor (https://sparkison.github.io/m3u-editor-docs/docs/playlists/setup) | "Auto-merge" combines channels with the same stream ID "into a single master channel with failover support"; optional "Prioritize by resolution". | Its own warning: resolution ranking "requires analyzing each stream, which may cause rate limiting with some IPTV providers". | Merges on identical ids, which this catalog does not have. |
| Threadfin (https://github.com/Threadfin/Threadfin) | Up to "3 backup channels for an active channel". | Simple fixed fallback list. | Manual assignment. |
| iptvtunerr (https://raw.githubusercontent.com/snapetech/iptvtunerr/main/docs/reference/lineup-epg-hygiene.md) | Merges rows sharing `tvg_id`, unions stream URLs. | Dedupe by guide id as a second signal. | Needs guide ids; 95% are missing here. |

Conclusion: copy the model (logical channel, ordered variants, stale marking) and the token rules; write about 200 lines of our own parser.

### 3.2 Name folding (Turkish-safe)

Measured locally on Node 24.18 and SQLite 3.51/3.53:
- `'İSTANBUL IŞIK'.toLowerCase()` gives `i̇stanbul işik` (wrong: stray combining dot, and I became i). `toLocaleLowerCase('tr-TR')` gives `istanbul ışık`.
- SQLite FTS5 `unicode61 remove_diacritics 2` folds ç, ş, ğ, ö, ü but **not dotless ı**: a search for `isik` finds `KANAL IŞIK` and misses `ışık tv`. Option documented at https://www.sqlite.org/fts5.html.
- Superscript `ᴿᴬᵂ` does not match a search for `raw`; `'ᴿᴬᵂ'.normalize('NFKC')` gives `RAW`.

So do the folding in code and store the result; do not rely on the database tokenizer:

```js
const fold = s => s.normalize('NFKC')                 // superscripts, full-width forms
  .replace(/[\u200B-\u200D\u2060\uFEFF\u00AD]/g, '')  // invisible padding
  .replace(/\+/g, ' plus ').replace(/&/g, ' and ')     // keep "S Sport+" distinct from "S Sport"
  .toLocaleLowerCase('tr-TR').replace(/ı/g, 'i')
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '')   // ç->c ş->s ğ->g ö->o ü->u
  .replace(/[^a-z0-9]+/g, ' ').trim();
```

Run as written on Node 24.18: `İSTANBUL IŞIK ÇOCUK` gives `istanbul isik cocuk`, `beIN SPORTS 1 ᴿᴬᵂ` gives `bein sports 1 raw`, `S Sport+` gives `s sport plus`, `beIN H&E` gives `bein h and e` (the last two then line up with the tv-logos file names `s-sport-plus-tr.png` and `bein-h-and-e-hd-tr.png`).

Store two keys per name: `fold` (spaced) and `compact` (spaces removed), because speech and typing give "beinsport 1" for "beIN SPORTS 1". Whether this provider writes RAW in superscript or plain letters is UNCONFIRMED; the fold handles both.

### 3.3 Parsing a provider name into base + tags

1. Strip a leading country/bouquet marker: `TR:`, `TR |`, `[TR]`, `TR -`, box-bar tags. Keep it as `country`.
2. Pull known tags out of the folded name into a set, wherever they stand:
   - resolution: `sd`, `hd`, `fhd`, `uhd`, `4k`, `8k`, `1080p`, `720p`, `2160p`, `3840p`
   - codec: `hevc`, `h265`, `h 265`, `avc`
   - frame rate: `50fps`, `60fps`, `50 fps`
   - source: `raw`
   - backup: `backup`, `yedek`, `alt`, and a trailing `(2)`, `#2`, `-2` **only in those marked forms**
3. What remains is the base name. The logical key is `(country, base)`.

Guards, because Turkish channel names contain these tokens legitimately:
- **Numbers are identity.** "beIN SPORTS 2", "S Sport 2", "TRT 2", "A2", "TV8,5", "360", "24" are different channels, not backups. Never treat a bare trailing number as a backup index.
- **Allow-list real names that contain a tag**, e.g. "TRT 4K" is a channel (it has its own logo `trt-4k-tr.png` in tv-logos) and "beIN SPORTS MAX 1" is not "beIN SPORTS 1".
- A tag only counts as a variant marker if removing it yields a base that also exists without it or with another tag; a lone "X HD" with no sibling simply becomes channel "X" with one HD variant.
- Keep a `channel_override` table (force-merge, force-split, rename). The parser will be wrong on some rows; fixing a row must not need a code change.

### 3.4 Variants stay addressable

Each provider stream stays a row (`variant`) with its original name, its tag set and a label such as "FHD 50 FPS", "UHD HEVC", "RAW". The UI shows one tile per logical channel with a quality picker. The voice/phone API resolves text to a channel and, if the text contains a tag word, to a specific variant: "beinsport 1 raw" is base `bein sports 1` + tag `raw`.

Resolver for free text (`POST /api/resolve {q}`): fold; map Turkish number words (bir, iki, üç, dört, beş) to digits; pull tag words; look up the rest by alias exact, compact-key exact, then fuzzy on the compact key with the digit guard from 1.4. Seed the alias table with the obvious ones (`bein spor`, `beinsport`, `bein sports`). Return the top candidates with scores so the caller can confirm when the best two are close.

### 3.5 Ranking and failover under one connection

- **Default order** per channel: by declared tags, filtered by what the requesting device can decode (device profiles are another report's subject). A starting guess, to be corrected by measurement: FHD 50 FPS, then FHD, then HD, then RAW, then UHD/HEVC only on devices flagged capable, then SD, then backups. What "RAW" means technically on this provider (bitrate, codec, scan type) is unprobed, so its position is the least certain. Let the user pin a preferred variant per channel and per device.
- **Learned facts beat labels.** After each successful start, store what was actually played (codec, resolution, frame rate, bitrate, time to first frame, stall count) on the variant. Rank on that once it exists.
- **No bulk probing.** `max_connections = 1` means an `ffprobe` of a variant uses the only slot. Probe only when no playback session is open, one stream at a time, favourites only, and abort the probe the moment a play request arrives. m3u-editor documents the same risk (rate limiting) for its resolution check.
- **Failover is close-then-open.** On an HTTP error at start, or no data for N seconds mid-stream, stop the current upstream request first, then open the next variant. Opening the backup while the first is still attached will be refused by a 1-connection account. How quickly this XUI panel frees the slot after a disconnect is UNCONFIRMED; start with a 1-second gap and tune from logs.
- Keep a per-variant health score (recent failures decay over hours) so a dead variant sinks without being deleted.

---

## 4. VOD enrichment

### 4.1 What Xtream already returns

Field names from https://github.com/tellytv/go.xtream-codes/blob/master/structs.go:

- `get_vod_streams` (list): `num, name, stream_type, stream_id, stream_icon, rating, rating_5based, added, category_id, container_extension, custom_sid, direct_source`.
- `get_vod_info&vod_id=N`: `info { tmdb_id, movie_image, backdrop_path[], plot, cast, director, genre, releasedate, rating, duration, duration_secs, youtube_trailer, bitrate, video{}, audio{} }` and `movie_data { stream_id, name, added, category_id, container_extension }`. `video{}` and `audio{}` are ffprobe-style stream info, which tells you codec and resolution before playing.
- `get_series` (list): `series_id, name, cover, plot, cast, director, genre, releaseDate, rating, rating_5based, backdrop_path[], youtube_trailer, episode_run_time, category_id, last_modified`.
- `get_series_info&series_id=N`: `seasons[]`, `info{...}`, and `episodes { "<season>": [ { id, episode_num, title, container_extension, season, added, info { movie_image, plot, duration, duration_secs, rating, releasedate, bitrate, video{}, audio{} } } ] }`.

Two consequences:
- **Season and episode numbers are structured.** You do not parse "S05E01" out of titles if you use the API instead of the M3U.
- **A TMDB id may be present.** The `get_vod_info` struct has `tmdb_id`, and Dispatcharr reads `tmdb_id` or `tmdb` (and `imdb_id` or `imdb`) from the list rows and only falls back to name + year when both are missing (https://raw.githubusercontent.com/Dispatcharr/Dispatcharr/main/apps/vod/tasks.py). Whether this provider fills those fields, and in which language its plots are, is UNCONFIRMED and is the first thing to measure.

Field names and types vary between panels (numbers as strings, empty arrays for missing objects), so parse leniently.

### 4.2 TMDB terms for a personal app

- Free for non-commercial use with attribution: "Our API is free to use for non-commercial purposes as long as you attribute TMDB as the source of the data and/or images" (https://developer.themoviedb.org/docs/faq). A project is commercial "if the primary purpose is to create revenue for the benefit of the owner". A household app is not.
- Attribution: show a TMDB logo, less prominent than the app's own, plus the notice "This product uses the TMDB API but is not endorsed or certified by TMDB" in an About/Credits screen (FAQ above; terms at https://www.themoviedb.org/api-terms-of-use, last updated 2023-10-20).
- Caching: the terms forbid caching "for longer than 6 months". Re-fetch stored metadata and images within that window.
- AI clause, verbatim from section 1.C of the terms: you may not "Use the TMDB APIs or TMDB Content in connection with, including for training, a machine learning (ML) or artificial intelligence (AI) based Application." The player itself is not an AI application, but the voice assistant is. Practical rule: **never pass TMDB text or images to the assistant or any LLM.** The voice path only needs our own channel names (`/api/resolve`), which are not TMDB content. Whether TMDB would regard a player that an AI assistant can remote-control as "in connection with" an AI application is an UNCONFIRMED interpretation; if that worries you, v1 works on provider metadata alone.
- Rate limit: no hard documented limit; "somewhere in the 40 requests per second range", respect 429 (https://developer.themoviedb.org/docs/rate-limiting, page updated 2025-10-20). The whole catalog (5,691 movies + 970 series) is under 7,000 lookups, which at a polite 4 per second is half an hour, once.

### 4.3 Calls

- By id (preferred): `GET /3/movie/{id}?language=tr-TR&append_to_response=...` (up to 20 appended items, https://developer.themoviedb.org/reference/movie-details) and `GET /3/tv/{id}`, `GET /3/tv/{id}/season/{n}?language=tr-TR` for episode names, overviews and `still_path` (https://developer.themoviedb.org/reference/tv-season-details).
- By IMDb id: `GET /3/find/{imdb_id}?external_source=imdb_id` (https://developer.themoviedb.org/reference/find-by-id).
- By title: `GET /3/search/movie?query=..&year=..&language=tr-TR` (params `query, include_adult, language, primary_release_year, page, region, year`, https://developer.themoviedb.org/reference/search-movie) and `GET /3/search/tv?query=..&first_air_date_year=..` (https://developer.themoviedb.org/reference/search-tv).
- Images: `base_url + size + file_path`, e.g. `https://image.tmdb.org/t/p/w500/<file>.jpg`; sizes come from `/3/configuration` (https://developer.themoviedb.org/docs/image-basics). Use a poster around w342-w500 and a backdrop around w1280 on the TV; `original` is wasteful.
- Language: `language=tr-TR` uses ISO 639-1 plus country (https://developer.themoviedb.org/docs/languages). The docs admit gaps in translated data and do not describe a fallback, so store both `tr-TR` and `en-US` text and show Turkish when its overview is non-empty. Exact fallback behaviour and `include_image_language` are UNCONFIRMED from the pages I opened.

### 4.4 Title matching when there is no id

Clean the provider title, then search:
1. Fold as in 3.2 but keep a display copy.
2. Strip leading bouquet/country tags (`TR:`, `[TR]`, `4K |`) and trailing noise (`4K`, `UHD`, `HEVC`, `1080p`, `TR Dublaj`, `Altyazili`, `Dual`, `IMDB 7.2`).
3. Year: prefer a bracketed year at the end, `^(.*\S)\s*[\(\[]((?:19|20)\d{2})[\)\]]\s*$`. Accept a bare trailing year (`^(.*\S)[\s._-]+((?:19|20)\d{2})$`) only when the remaining title is not just digits and the year is not in the future. Tested: "Dune Part Two (2024)" gives 2024; "Blade Runner 2049" and "2012" give no year; "2012 (2009)" and "1917 (2019)" keep the numeric title; "Oppenheimer 2023" gives 2023.
4. For M3U-only series rows: `S(\d{1,2})\s*E(\d{1,3})`, also `(\d{1,2})x(\d{2})` and `(\d+)\.\s*Sezon\s*(\d+)\.\s*Bolum`.
5. Search with title + year; accept when exactly one result has the same year (plus or minus 1) and the folded title equals the folded `title` or `original_title`; otherwise accept the top result only above a similarity threshold, else leave unmatched and show provider data.

Off-the-shelf parsers exist if the titles look like release names: `parse-torrent-title` 3.0.1 (MIT) and `@ctrl/video-filename-parser` 5.14.7 (MIT, updated 2026-12-21), both on https://registry.npmjs.org. For "Name (2024)" style titles the regexes above are enough.

Always keep provider values as the fallback layer: `stream_icon`/`cover` for the poster, `plot` for the description. A tile must never be empty because TMDB missed.

---

## 5. Storage and sync

### 5.1 Engine

One SQLite file on the Pi, WAL mode. Node 24 ships `node:sqlite` at "Stability: 1.2 - Release candidate" since v24.15.0, no flag needed (https://nodejs.org/docs/latest-v24.x/api/sqlite.html). Measured on Node 24.18: its bundled SQLite is 3.53.1 and FTS5 virtual tables work. That avoids a native module build; `better-sqlite3` 13.2.0 (MIT) is the fallback.

### 5.2 Schema (v1)

```sql
-- provider side, mirrored as-is
CREATE TABLE category (id INTEGER PRIMARY KEY, kind TEXT, provider_id TEXT, name TEXT, hidden INT DEFAULT 0,
                       UNIQUE(kind, provider_id));
CREATE TABLE variant (                 -- one provider live stream
  stream_id INTEGER PRIMARY KEY, channel_id INT REFERENCES channel(id),
  raw_name TEXT, category_id INT, provider_num INT, epg_channel_id TEXT, icon_url TEXT,
  tags TEXT,                           -- json: ["fhd","50fps"]
  label TEXT, rank INT, pinned INT DEFAULT 0,
  probed_codec TEXT, probed_w INT, probed_h INT, probed_fps REAL, probed_at INT,
  ok_count INT DEFAULT 0, fail_count INT DEFAULT 0, last_fail_at INT,
  first_seen INT, last_seen INT, stale INT DEFAULT 0);

-- our clean layer
CREATE TABLE channel (                 -- logical channel
  id INTEGER PRIMARY KEY, country TEXT, name TEXT, fold TEXT, compact TEXT,
  number INT, favorite INT DEFAULT 0, hidden INT DEFAULT 0,
  logo_path TEXT, logo_source TEXT,
  epg_source TEXT, epg_channel_id TEXT, epg_match TEXT,   -- manual|id|name|fuzzy
  UNIQUE(country, fold));
CREATE TABLE channel_alias (alias_compact TEXT PRIMARY KEY, channel_id INT);
CREATE TABLE channel_override (raw_name TEXT PRIMARY KEY, action TEXT, target TEXT);  -- merge|split|rename|hide
CREATE VIRTUAL TABLE channel_fts USING fts5(fold, content='channel', content_rowid='id');

-- guide
CREATE TABLE epg_channel (source TEXT, id TEXT, name TEXT, fold TEXT, icon_url TEXT, PRIMARY KEY(source, id));
CREATE TABLE programme (source TEXT, epg_channel_id TEXT, start INT, stop INT,
                        title TEXT, sub_title TEXT, descr TEXT, category TEXT, icon_url TEXT,
                        PRIMARY KEY(source, epg_channel_id, start)) WITHOUT ROWID;

-- VOD
CREATE TABLE movie (stream_id INTEGER PRIMARY KEY, raw_name TEXT, title TEXT, fold TEXT, year INT,
                    category_id INT, ext TEXT, added INT, provider_icon TEXT, provider_rating REAL,
                    tmdb_id INT, info_json TEXT, info_at INT, last_seen INT, stale INT DEFAULT 0);
CREATE TABLE series (series_id INTEGER PRIMARY KEY, raw_name TEXT, title TEXT, fold TEXT, year INT,
                     category_id INT, provider_cover TEXT, tmdb_id INT, last_modified INT,
                     info_at INT, last_seen INT, stale INT DEFAULT 0);
CREATE TABLE episode (id INTEGER PRIMARY KEY, series_id INT, season INT, episode INT, title TEXT,
                      ext TEXT, duration_s INT, provider_image TEXT, plot TEXT);
CREATE TABLE tmdb (kind TEXT, tmdb_id INT, lang TEXT, json TEXT, poster_path TEXT, backdrop_path TEXT,
                   fetched_at INT, PRIMARY KEY(kind, tmdb_id, lang));
CREATE VIRTUAL TABLE vod_fts USING fts5(fold, kind UNINDEXED, ref UNINDEXED);

-- household state and housekeeping
CREATE TABLE progress (kind TEXT, ref INT, position_s INT, duration_s INT, updated_at INT, PRIMARY KEY(kind, ref));
CREATE TABLE sync_run (id INTEGER PRIMARY KEY, job TEXT, started INT, finished INT, ok INT, added INT, removed INT, note TEXT);
CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);   -- catalog_version, epg_version
```

Notes: the provider URL and credentials live in server config only; variants store `stream_id` and the server builds the URL at play time, so clients and the database dump never contain credentials. Missing rows are marked `stale` and kept 7 days (Dispatcharr's `last_seen`/`is_stale` pattern) so a provider hiccup does not wipe favourites and overrides. Bump `catalog_version` when a sync changes anything.

### 5.3 Refresh cadence

| Job | Call | When | Size |
|---|---|---|---|
| Account check | `player_api.php` (no action) | at start, before each play | tiny |
| Live categories + streams | `get_live_categories`, `get_live_streams` | every 6 h, and on "refresh" in admin | a few thousand rows, one call |
| VOD + series lists | `get_vod_categories`, `get_vod_streams`, `get_series_categories`, `get_series` | daily 04:30 | thousands of rows |
| Movie / series detail | `get_vod_info`, `get_series_info` | lazily on first open; cache 7 days (series 24 h) | 1 call each |
| Guide | open-epg `turkey.xml.gz` | 05:15 and 17:15; keep previous data if the download or parse fails | 0.9 MB gz, about 30,000 programmes |
| Guide fallback | `get_short_epg` per channel | on demand for unmatched channels with an `epg_channel_id`; cache 2 h | tiny |
| Logos | tv-logos tree, iptv-org `logos.json` (5.9 MB) and `channels.json` (8.1 MB) | at install, then monthly | files cached on disk |
| TMDB | detail by id / search | on first sight of a new title, then every 150 days | under 7,000 calls once |
| Prune | delete programmes older than 6 h, stale rows older than 7 days | daily | |

Parse the XMLTV as a stream (the raw file is 9 MB; `saxes` 6.0.0, ISC, is an evented parser) and write in one transaction. XMLTV times are `YYYYMMDDHHMMSS +ZZZZ`; store UTC epoch seconds. All jobs run inside the one server process on timers; no separate cron container is needed for v1.

Whether `player_api.php` calls count against `max_connections` on this panel is UNCONFIRMED; normally only stream connections do. Keep sync calls sequential regardless.

### 5.4 What clients see

Clients never see the playlist. Endpoints return small JSON, gzip, with `ETag` set to `catalog_version`:
- `GET /api/channels?group=&fav=` returns logical channels with `id, name, number, logo, variants[{id,label}]` and `now`/`next` from `programme`. The whole live list is a few hundred KB uncompressed, so the TV can hold it in memory and filter instantly.
- `GET /api/guide?channel=&from=&to=`, `GET /api/vod/movies?category=&page=`, `GET /api/vod/series/:id`, `GET /api/search?q=` (FTS prefix query on `fold`).
- `POST /api/resolve {q}` and `POST /api/tv/play {channel|q, variant?}` for the phone and the voice assistant.
- `GET /img/logo/:id`, `GET /img/tmdb/:size/:file` served from the Pi's disk cache.

---

## Recommendation

Version 1, in build order:

1. **Sync from the Xtream API into SQLite** (5.2, 5.3). Mirror live, VOD and series lists; mark-stale instead of delete. First measurement task: log how many VOD rows carry `tmdb`/`tmdb_id`, a cover and a plot, and what the RAW/UHD/HEVC names look like in the raw data.
2. **Name parser + logical channels + overrides** (3.2 to 3.4). Variants stay addressable; `POST /api/resolve` handles "beinsport 1 raw". Ship a small admin page listing merges so a wrong one is a click to fix.
3. **Guide from open-epg** twice a day, matched only for Turkish groups and favourites with the order manual, id, exact name, guarded fuzzy (1.4). Provider `get_short_epg` as the per-channel fallback. Show "no guide" gracefully; most of 2,382 channels will have none and that is fine.
4. **Logos**: tv-logos by name, iptv-org by id/name, open-epg icon, provider icon, monogram. Cached on the Pi.
5. **VOD metadata**: show provider data immediately; enrich by TMDB id in `tr-TR` + `en-US` in a background job; title search only for rows without an id. Add the TMDB credit to the About screen.
6. **Failover**: ordered variants, close-then-open, health score. Learn real codec and resolution from successful plays.

Defer:
- Self-run iptv-org/epg container. Add it only if open-epg goes stale or lacks a channel you care about; then grab just those channels with a custom `channels.xml` (1.3). Prepare the override table now so switching source is a data change.
- Idle-time probing of variants, throughput ranking, placeholder detection.
- Fuzzy auto-matching beyond favourites, ML matching, multi-provider merging.
- Catch-up/archive (`tv_archive`), recording, per-user profiles.
- TMDB extras (cast pages, trailers, collections).

Risks to keep in view: open-epg and epgshare01 are free services with no stated terms and could vanish (mitigation: keep the last good guide, alert when the newest programme is less than 12 h ahead, have the grabber recipe ready); tv-logos has no licence file, so keep the cache private to the household; digiturk scraping needs a Turkish IP.

## Not confirmed

- Whether this provider's `get_vod_streams`/`get_series` rows include `tmdb`/`tmdb_id`, covers and plots, and in which language. Field lists come from client libraries, not from this panel.
- How the provider writes the RAW, UHD, HEVC, 50 FPS and backup markers (superscript or plain, prefix or suffix), what a RAW variant actually is (bitrate, codec, scan type), and whether its few `epg_channel_id` values match open-epg or epgshare01 ids. The default variant order in 3.5 is a guess until this is measured.
- How often Xtream panels in general, and this one in particular, fill `tmdb_id`.
- Whether `player_api.php` requests count toward `max_connections`, and how long the panel holds the slot after a stream is closed.
- That the `ghcr.io/iptv-org/epg:master` arm64 image runs on a Pi 5 (workflow says it is built for arm64; not pulled). How long a Turkish grab takes on the Pi.
- That the home connection has a Turkish IP (needed by digiturk.com.tr).
- open-epg's and epgshare01's terms of use and long-term availability; open-epg's upstream source for Turkish data. Guide accuracy was not checked against a real broadcast, only counted.
- The `streams.uzunmuhalefet.com/epg/tr.xml` community guide: seen in a forum post edited 2025-12-12, file not fetched.
- epgshare01 `epg_ripper_TR3.xml.gz` contents (only its id list, about 287 ids, was read).
- Whether tv-logos has beIN SPORTS 1-4 logos in another country folder (absent from `countries/turkey`; full-tree listing was rate-limited).
- Whether epg.pw serves individual Turkish channels by id (its Turkey listing was empty).
- TMDB: exact fallback when a `tr-TR` translation is missing, `include_image_language` behaviour, and how broadly TMDB applies the section 1.C AI clause to an app that an AI voice assistant can control.
- XMLTV project's `tv_grab_tr` (Digiturk) grabber: appears in old Ubuntu man pages, not found at `grab/tr` in the current XMLTV repo; not investigated further.
- `node:sqlite` FTS5 was tested on macOS Node 24.18, not on the Pi's Debian arm64 Node 24 build.

---

## Verification

Checked 2026-12-23 by a second agent. Method: re-downloaded the public guide files and recounted them, cloned the cited repositories anonymously and read the code, opened the cited issues and docs, and compared the guide against one official broadcaster schedule. The provider was not contacted.

**Overall: the recommendation holds, with five changes** (listed after the table). Three of the nine claims are confirmed as written; six are partly right and need the corrections below.

### Verdicts

| # | Claim | Verdict | Correction |
|---|---|---|---|
| 1 | open-epg Turkish file is the best v1 guide source | Partly | Every count is exact. Three stated details are wrong and the "best source" conclusion is not supported; see 1a to 1d. |
| 2 | iptv-org/epg has four Turkish grabbers | Partly | The four scrapers, counts, 2-day default, licence, date and Node floor are right. A fifth Turkish route exists in the same repo; see 2a. |
| 3 | Self-run grabber is fragile for Turkey | Confirmed | Dates match the issue pages. The digiturk outage was longer than stated; see 3a. |
| 4 | beIN SPORTS rows have an empty `xmltv_id`, so ids come out as 193, 310, 312, 495 | Confirmed | Also 506 (beIN SPORTS 5), 507 and 508 (MAX 1, MAX 2). Whether the written guide keeps the `@SD` suffix on the other ids was not checked (that code is in the `epg-grabber` library). |
| 5 | No existing project to adopt for duplicate collapsing | Partly | Facts about the four named projects are right. One closer project was missed; see 5a. |
| 6 | Folding must be done in code; digits are identity | Partly | All local tests reproduce. The fold function has a hole for small-caps letters; see 6a. |
| 7 | Failover must close before open; no bulk probing | Partly | The rule is right. The stated reason ("will be refused") is unverified; the one open Xtream-family panel I could read evicts the oldest connection instead; see 7a. |
| 8 | Use the Xtream API for VOD; ids and structure are already there | Partly | Cited files say what is claimed. In the one open panel implementation I could read, the TMDB id is not in the list rows; see 8a. |
| 9 | `node:sqlite` is a release candidate since v24.15.0 and has FTS5 | Confirmed | Check the Pi's exact Node version; see 9a. |

### Details

**1a. Counts (confirmed).** Fresh download of `https://www.open-epg.com/files/turkey.xml.gz`: 892,913 bytes, 9,023,168 bytes unpacked, `Last-Modified: Wed, 23 Dec 2026 06:44:07 GMT`. 331 channels, 326 with programmes, 29,960 programmes, 27,082 with a description, first start 21 Dec 03:55 UTC, last stop 25 Dec 12:00 UTC. beIN SPORTS 1 to 5 have 42, 30, 30, 30 and 42 programmes; MAX 1 and MAX 2 have 25 each. All times carry `+0000`.

**1b. Three details that are wrong.**
- "Icons for every channel": 59 of the 331 icons are the placeholder `https://images.open-epg.com/nologo.png`. Treat that URL as "no icon".
- Every `<display-name>` ends in `.tr` (for example `A Haber.tr`). The exact-name match in section 1.4 step 3 never fires unless that suffix is stripped first.
- "No terms text": there is no licence, but the FAQ (https://www.open-epg.com/app/page.php?p=faq) sets usage rules. Free files allow 20 downloads a day per file, then HTTP 429, and "eventually you will get banned by auto-ban scripts". It says files are built at least twice a day, that one download a day is enough, and that all guides are in GMT. The planned two fetches a day are within the limit.

**1c. Accuracy sample: open-epg was wrong for TRT 1 prime time tonight.** The official page https://www.trt1.com.tr/yayin-akisi lists for 23 Dec: 19:00 Ana Haber, 20:00 Güneşli Günler, 23:15 Ateş Yağmuru. (The page's embedded data writes these times with a `Z` suffix, but they are Turkish local time: the visible page shows "19.00 Ana Haber".) open-epg has "Evlilik Güzeldir" in the 20:00 slot (17:00 UTC), which is the official listing for Monday 21 Dec. Its daytime entries and the 19:00 news are right, so the time zone handling is correct and the fault is stale data. This is one channel on one day, not a measured error rate.

**1d. epgshare01 `TR3` is as good or better for general channels, and the report did not download it.** `https://epgshare01.online/epgshare01/epg_ripper_TR3.xml.gz` (1,689,384 bytes, `Last-Modified` 23 Dec 05:39 GMT):

| | open-epg `turkey` | epgshare01 `TR3` | epgshare01 `TR1` |
|---|---|---|---|
| Channels (with programmes) | 331 (326) | 287 (280) | 178 (140) |
| Programmes | 29,960 | 33,218 | 15,299 |
| With description | 27,082 (90%) | 31,640 (95%) | 32 |
| Channels covered into 26 Dec | 0 | 232 | not counted |
| beIN SPORTS 1-5 | yes | no | 1-4, titles only |
| Tivibu Spor 1-4, tabii spor | not checked | yes | not checked |
| TRT 1 at 20:00 tonight | wrong | right | not checked |

The report's "titles only, so second choice" was drawn from `TR1` alone. On the 178 channels the two files share by name, the programme airing at 20:30 tonight differs on 38 (some of those are spelling differences, some are real, for example atv). `TR3` mixes `+0000` and `+0300` offsets, so parse the offset per programme.

**2a. A fifth Turkish route in iptv-org/epg.** `sites/epgshare01.online/` holds `epgshare01.online_TR1.channels.xml` (153 channels), `_TR3` (108) and `_SSPORTPLUS1` (2), all `lang="tr"` with an empty `xmltv_id`. It relays the epgshare01 files through the same tool; it is not a scraper. Still no tivibu, TOD or Exxen directory (256 site directories listed at commit `6fe6f24`, 2026-12-22). Licence note: the `LICENSE` file is the Unlicense text, while `package.json` says `"license": "UNLICENSED"`, which is npm's marker for a private package. I trust the `LICENSE` file. Empty `xmltv_id` rows per site: digiturk 21 of 112, tvplus 6 of 150, dsmart 24 of 100, turksatkablo 59 of 177.

**3a. digiturk was down for four months without a break.** Issue 2840 (opened 2025-08-17) was closed on 2025-12-02 as "not planned" in favour of issue 2940, which was fixed on 2025-12-14 by PR 2946. The cause was a User-Agent check returning 403. turksatkablo was also marked down from 2025-05-17 to 2025-05-31 (issue 2770). For the second half of 2026 I found no dsmart or turksatkablo issues; the search for digiturk and tvplus was rate-limited, so recent health of those two is not verified.

**5a. Missed prior art: `miguelglopes/iptv`** (https://github.com/miguelglopes/iptv). A Rust server with a plain JavaScript UI that is also packaged as an LG webOS app. It reads Xtream providers, builds "canonical" channels, ranks variants "RAW > 4K > FHD > HD > SD", and does "sequential source failover at play time, with per-URL blacklist". The README does not describe the grouping method; the code does. `server/src/canonical.rs` (27.6 KB) builds a key from the name by stripping a `XX:` / `XX |` prefix, the tokens `HD|FHD|UHD|4K|RAW|SD|FULL HD|\d{3,4}P`, a trailing "TV" and accents, then lower-casing, and it tests for superscript `ᴿᴬᵂ` explicitly. Licence PolyForm Noncommercial 1.0.0, 54 commits, 1 star, last commit 2026-05-17. Too small and too restrictively licensed to adopt, so the conclusion stands, but read that file and its webOS notes before writing the parser. It ranks RAW first, the opposite of the report's guessed order, which supports measuring before fixing an order. Other facts checked: Dispatcharr is AGPL-3.0, v0.35.0 released 2026-12-21; Stream-Mapparr is MIT, last commit 2026-11-29; m3u-editor is v0.14.12 (2026-12-22), CC BY-NC-SA 4.0, has moved to https://github.com/m3ue/m3u-editor (the old URL redirects), and its docs still merge only on identical stream id; Threadfin is MIT with its last release (1.2.39) on 2025-09-25. The "about 200 lines" size is an estimate nobody has tested.

**6a. Small-caps letters fall through the fold.** Reproduced on Node 24.18.0 (bundled SQLite 3.53.1): `toLowerCase` on `İSTANBUL IŞIK`, FTS5 `unicode61` missing `ışık tv`, NFKC turning `ᴿᴬᵂ` into `RAW`, and the 92.3 ratio against Dispatcharr's thresholds (90 for bulk, 85 for a single channel). The hole: providers also write tags in small capitals (`ʀᴀᴡ`, `ʜᴅ`, `ꜰʜᴅ`). NFKC does not map those, and the final `[^a-z0-9]` step deletes them, so `beIN SPORTS 1 ʀᴀᴡ` folds to `bein sports 1`, loses its tag and merges with the plain variant. Add an explicit small-caps table (U+1D00 block, U+0280, U+A730 and similar) before the strip. Stream-Mapparr's README lists small caps for the same reason. Minor: plain `toLowerCase()` gave the same result as `toLocaleLowerCase('tr-TR')` on 19 test names, because the later steps repair it.

**7a. The panel may kick the old stream instead of refusing the new one.** XUI.one is closed source, so its behaviour is not verifiable from public code. The open Xtream-family panel XC_VM (https://github.com/Vateron-Media/XC_VM, AGPL-3.0, commit of 2026-12-21, which states it shares no code with XUI.one) enforces the limit in `src/Streaming/Protection/ConnectionLimiter.php`: "Enforce a line's connection limit by closing its oldest connections", and never the one making the request. A separate setting, `disallow_2nd_ip_con`, instead shows a "connected" clip to a request from a second IP address. Consequences if this panel behaves the same way:
- A probe, a second device, or an overlapping failover would cut the stream already playing on the TV. That makes "never probe during playback" stricter, not weaker.
- An HTTP error is not the only sign of a connection conflict; a stream that ends for no reason can be one.
- The server on the Pi should own a single "now playing" session and stop it itself before starting another, for every client.
In the same code `player_api.php` does not touch the connection table, which supports the report's assumption that catalog calls do not use the slot. Measure all of this once on the real panel while nobody is watching.

**8a. Where the TMDB id lives.** `structs.go` in go.xtream-codes was last changed on 2022-02-04, so it is an old reference. XC_VM's `PlayerApiController.php` shows the newer row shape: `get_vod_streams` rows carry `name` built as "Title (Year)" plus separate `title` and `year` fields, and also `plot`, `cast`, `director`, `genre`; `get_series` rows carry `title`, `year`, `cover`, `plot`, `backdrop_path`. `tmdb_id` appears only inside `get_vod_info` (one occurrence in the file, line 933). This is one panel that shares no code with XUI.one, and Dispatcharr reads `tmdb_id` or `tmdb` from list rows as claimed (`apps/vod/tasks.py` line 573), which means some real panels do put it there. So it stays an open question that the report's first measurement task settles. If the list rows turn out to have separate `title` and `year`, the year regex in 4.4 is rarely needed. If they lack the id, getting TMDB ids costs one info call per title (thousands of movies and series); fetch those lazily or slowly in the background. The TMDB terms were re-read: last updated 2023-10-20, AI clause in section 1.C, 6-month cache limit, all as reported.

**9a. Node version on the Pi.** The Node v24.24.0 docs say "Stability: 1.2 - Release candidate", "v24.15.0: SQLite is now a release candidate", and no flag since v22.13.0 / v23.4.0. The project context says only "Node 24". Below 24.15 the module works but is experimental and prints a warning. Run `node -v` on the Pi first. That one SQLite file is enough is a design judgement, not something tested.

### What should change in the recommendation

1. **Guide: load two sources, not one.** Ingest open-epg `turkey` and epgshare01 `TR3` (the schema already has a `source` column), plus `TR1` only if a second beIN source is wanted. Pick the source per channel in the override table: beIN SPORTS from open-epg, general channels from whichever matches. Strip `.tr` from open-epg display names and ignore `nologo.png`.
2. **Guide timing.** Both files were built between 05:39 and 06:44 UTC today (one observation; the open-epg FAQ says at least two builds a day and suggests fetching around 20:00 CET). If the planned 05:15 fetch is Turkish time (02:15 UTC) it may get the previous build. Fetch around 10:00 and 22:00 Turkish time with `If-None-Match` / `If-Modified-Since`. open-epg covers about 2 days ahead and 4 channels already end tonight, so raise the "under 12 hours ahead" alert per favourite channel, not on the file's newest programme.
3. **Failover and probing.** Keep close-then-open. Replace the "will be refused" assumption with a measured test, and build the single-session rule into the server (7a).
4. **Parser.** Add the small-caps table (6a).
5. **VOD.** Add to the step-1 measurement: do list rows have separate `title` and `year`, and is the TMDB id in the list or only in `get_vod_info`? If only in the info call, size the background job for about 6,700 calls (8a).

### Missed by the report

- open-epg's download limits and the fact that it can serve stale listings for a major channel (1b, 1c).
- epgshare01 `TR3`, and the `epgshare01.online` relay inside iptv-org/epg (1d, 2a).
- `miguelglopes/iptv` as the closest existing project (5a).
- tv-logos has beIN SPORTS logos outside the Turkey folder, but only the old international brand set: `countries/international/beinsports/old/horizontal/` and `.../old/stacked/` (82 files each, for example `bein-sports-1-int.png`, MAX 1-10, 4K). Whether they match the current Turkish channel logos was not checked. The Turkey folder has 300 PNGs plus one markdown file.
- Guide ids do not line up across sources: only 82 of 331 open-epg ids equal an iptv-org Turkish channel id exactly (137 ignoring case). iptv-org names the channels "beIN Sports 1 Turk", so the exact-name step also misses them. Seed aliases for the beIN and S Sport families.
- The `ghcr.io/iptv-org/epg:master` image does have a `linux/arm64` manifest (registry checked; image not run). The README's own example uses `MAX_CONNECTIONS=10`.
- iptv-org API numbers were re-measured and match: 444 Turkish channels (22 marked closed), 429 logo rows for 425 channels, 312 on i.imgur.com.
