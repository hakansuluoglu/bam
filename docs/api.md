# Bam server API

Everything a screen (TV, phone, desktop) or a voice assistant needs (a short guide for assistants:
[voice-assistant.md](voice-assistant.md)). The server listens on port 8780 by default. All bodies are JSON. Errors are
`{ "error": "<Turkish sentence for the screen>" }` with a 4xx/5xx status.
There is no sign-in: the server is meant for the home network and, away from home, a private VPN
(such as a tailnet). Never expose it to the internet. What protects it from the web pages people at
home merely visit:

* Requests to `/api`, `/live`, `/hls`, `/vod`, `/img` and every `POST` are refused (403) when the
  browser says they come from a page of another site (`Origin`, `Referer`, `Sec-Fetch-Site`).
  Our own pages, pages on `localhost` (development) and programs that name no page (the voice
  assistant, curl, a media player) are not affected. No cross-origin reading is allowed.
* A page elsewhere can still make a browser send a plain `GET` with nothing that gives it away. Such
  a request can watch along, but it cannot take the connection from a screen: that needs a play
  token carrying the key only this server's screens are given (see "Who gets the connection").
* The server answers only to names a home device would use: an IP address, `localhost`, a bare
  machine name, names ending in `.local`, `.lan`, `.home.arpa`, `.ts.net`, the hosts in `ADDRESSES`,
  and those listed in the `ALLOWED_HOSTS` setting. Anything else gets 403.
* `GET /ping.png` (the television app's reachability check) is open to everyone.

Paths that return pictures or streams are **relative** (`/img?...`, `/live/...`);
prefix them with the server's address.

## Setup and status

### `GET /api/status`
```json
{ "app": "Bam", "version": "0.1.0", "configured": true,
  "addresses": ["http://192.168.1.10:8780"],
  "source": "http://host (account na…)",   // the account name is never shown in full
  "account": { "status": "Active", "expiresAt": 1900000000000, "maxConnections": 1,
               "activeConnections": 0, "outputFormats": ["m3u8","ts"], "timezone": "Europe/Istanbul", "panel": "XUI 1.0.0" },
  "sync": { "running": false, "lastAt": 1798017544911, "error": null },
  "counts": { "channels": 1200, "entries": 1500, "movies": 3000, "series": 400 },
  "settings": { "showHidden": false, "cushionSeconds": 10 } }
```
`configured: false` means no playlist link has been entered: show the setup screen.
`addresses` is how a phone at home reaches this server, best first: use the first one for the QR
code a television shows (it may be empty when the page was opened on the server machine itself).
`account` is null for a plain playlist file.

### `POST /api/source` `{ "url": "<playlist link>" }`
Checks the link with the provider, saves it and fetches the catalog (takes 2-10 s).
200 `{ ok, source, account, counts }`; 422 with a Turkish reason when the link or account is refused,
and also when the server cannot save the link (its disk is full or read-only): the previous link then
stays in use, untouched. The link is never returned by any endpoint afterwards.
A link shaped like one stream of an account (`http://host/USER/PASS/123.ts`) is checked as an account
first; when no provider panel answers there, it is tried as a plain playlist file (some lists have that
shape, `http://host/tr/kanallar/1.m3u`), and that reading is kept across restarts.

### `POST /api/sync`
Fetches the catalog again. 200 `{ ok, counts, sync }`.

### `POST /api/settings` `{ "showHidden"?: boolean, "cushionSeconds"?: number }`
`showHidden` reveals adult groups. `cushionSeconds` (0-30) is how far behind the newest
data a live viewer starts; more means fewer stalls on lumpy channels and more delay.

## Catalog

A **channel** is what a person means by "BeIN Spor 1". The provider lists the same
channel several times in different qualities; those are its **versions**.

```ts
type Channel = {
  id: string            // "bein-spor-1"
  name: string          // "BeIN Spor 1": ready to show (prefixes dropped, capitals calmed)
  remark: string        // what the provider wrote in brackets, e.g. "Yalnız Hafta Sonu"; usually ""
  country: string       // "Almanya" for a channel of another country, else ""
  logo: string          // "/img?u=..." or ""  (often missing: design for no logo)
  groups: string[]      // group ids this channel appears in
  favorite: boolean
  preferred: number     // version id that plays by default (household's last choice, else best working)
  variants: Array<{ id: number; label: string; tags: string[]; resting: boolean; measured: Measured | null }>
  // label: ready to show and unique within the channel: "UHD", "RAW", "HD yedek", "Feed 10k",
  //   "50 fps", or "Standart" for an entry without a version word. Sorted, default first.
  // tags: the folded version words ("uhd", "raw", "50fps"), for logic; never shown.
  // resting: this version failed a moment ago and is skipped for a few minutes.
  // measured: what this version really is, learned the first time it played (labels lie:
  //   "UHD" is often 1080p). null until it has been played once: show "Henüz ölçülmedi".
}
type Measured = { width: number; height: number; fps: number; codec: string /* "h264", "hevc" */;
                  audio: string /* "aac", "ac3", "" */; mbps: number | null /* null: not measured yet */; at: number }
type Movie  = { id: number; name: string; year: string; poster: string; group: string; ext: string;
                rating: number; plot: string; genre: string; favorite: boolean; resume: number /* seconds */ }
type Series = { id: number; name: string; year: string; poster: string; backdrop: string; group: string;
                rating: number; plot: string; genre: string; favorite: boolean }
type Group  = { id: string; kind: "live" | "movie" | "series"; name: string; count: number; hidden: boolean;
                abroad: boolean }
```

Names arrive ready to show; screens never tidy them. The server drops provider prefixes ("TR:",
"YEREL |", "DE:"), calms capitals ("BEIN SPOR 1" → "BeIN Spor 1", "ULUSAL" → "Ulusal"), restores
common Turkish letters, and leaves out provider notices and divider rows.

**Live groups** come in the order of the provider's channel list, home groups first. A group that only
repeats channels of an earlier one is not listed. Groups of another country's channels are merged
into one entry per country (`abroad: true`, `id` like `"abroad:DE"`, `name` "Almanya") and come after
the home groups: show them behind one "Yurt dışı" entry. The adult group ("Yetişkin", `hidden: true`)
is last and only present when the `showHidden` setting is on. Any group id, `abroad:` ones included,
works as `?group=`.

| Request | Answer |
|---|---|
| `GET /api/groups?kind=live\|movie\|series` | `{ groups: Group[] }`; order as described above (films and series: the provider's order) |
| `GET /api/channels?group=<id>&offset=0&limit=60` | `{ total, items: Channel[] }`. Without `group`: all channels. `?favorites=1`: favourites in the household's order. `limit` max 500. |
| `GET /api/channels/<id>` | `Channel & { playing: LiveStats \| null }` |
| `GET /api/movies?group=&offset=&limit=&sort=added\|name` | `{ total, items: Movie[] }`; `?favorites=1` |
| `GET /api/series?group=&offset=&limit=&sort=added\|name` | `{ total, items: Series[] }`; `?favorites=1` |
| `GET /api/movies/<id>` | `Movie`: one film by its id (a resume entry, a saved place). 404 when the catalogue no longer has it. |
| `GET /api/series/<id>` | `Series & { seasons: Array<{ season: number; episodes: Episode[] }> }` |
| `GET /api/search?q=<text>&limit=12` | `{ query, channels: (Channel & { match: number; score: number })[], movies: Movie[], series: Series[] }`. Tolerant of spelling, Turkish letters, "sport/spor", spoken numbers. `match` is the version the text pointed at (for "trt 1 raw", the RAW one). Fast enough to call on every keystroke (2 or more characters). |
| `GET /api/home` | `{ recentChannels: Channel[], favoriteChannels: Channel[], continueWatching: Array<{ kind: "movie"\|"episode", id, name, position, duration, seriesId, poster, src: string \| null /* where to play it from; null when no screen ever reported it */ }>, newMovies: Movie[] }` |
| `GET /api/epg/<versionId>` | `{ programmes: Array<{ title, description, start, end }> }` (ms timestamps). Empty for most channels: guide data is a bonus. |

```ts
type Episode = { id: string; episode: number; title: string; ext: string; duration: number /* s */;
                 image: string; plot: string; src: string /* "/vod/episode/<id>.<ext>" */; resume: number }
```

### `POST /api/favorites` `{ "kind": "live"|"movie"|"series", "id": <channel id or number>, "on"?: boolean }`
Toggles when `on` is absent. 200 `{ ok, on }`. Every connected screen gets a `favorites` event.

### `POST /api/preferred` `{ "channelId": "...", "variantId": 123 }`
Remembers the version the household wants for a channel. 200 `{ ok, channel }`.

## Playing

Screens play streams from this server, never from the provider.

```ts
type PlayItem = {
  kind: "live" | "movie" | "episode"
  id: string            // channel id for live; numeric id as text otherwise
  variantId?: number    // live: the version asked for
  name: string
  label?: string        // live: version label; films: year; episodes: e.g. "S02 B05"
  logo?: string
  src: string           // live: "/live/c/<channel>.ts?prefer=<version>" (MPEG-TS, endless)
                        // film: "/vod/movie/<id>.<ext>"; episode: "/vod/episode/<id>.<ext>" (byte ranges)
  hls?: string          // live only: "/hls/c/<channel>/index.m3u8?prefer=<version>" for Safari / iOS
  position?: number     // seconds to start from (films and episodes)
  seriesId?: number
}
```

* **TV (webOS) and anything that plays MPEG-TS**: use `src`.
* **Safari, iPhone, iPad**: use `hls` for live (fMP4 HLS, audio AAC). It starts about 1.5 s after the request.
* Chrome / Firefox on a computer: `hls` through hls.js, or `src` through mpegts.js.
* `GET /live/c/<channel>.ts?prefer=<version>` tries the preferred version first and silently falls
  back to the channel's other versions if it is dead. The answer carries `x-bam-entry: <version id>`.
  A dead channel answers 502/404 with a JSON error **before** any stream data.
* `GET /live/e/<version>.ts` plays exactly one version, no fallback.
* Add `splice=close` to a live address when the player is a plain `<video>` element (the television):
  if the provider connection had to be replaced and the stream's clock jumps, the response then
  **ends** at that point instead of continuing across the jump, and the player's watchdog reloads
  the same address (same token) and gets a clean start. Without it the stream continues across the
  jump, which packagers and software players cope with. In almost every reconnect there is no jump
  at all: the server continues at the exact packet where it stopped.
* A live stream begins with a burst (about `cushionSeconds` of video at once) and then continues in
  real time. Do not skip to the newest data: that burst is the protection against stalls.
* The same channel on two screens is fine: they share the one connection.
* Films: `/vod/...` supports `Range`; seeking works. The first request after live may take up to
  4 s (the provider's own delay); later seeks about 1 s. Ids in these addresses have at most 12
  digits; a longer one answers 404.

### Who gets the connection (read this before writing a player)

The provider allows one stream at a time for this account. Starting a channel or film on one
screen therefore ends what another screen was playing. The rule is: **the newest decision by a
person wins, and an automatic retry never does.** The server enforces it; a screen must cooperate:

1. Every time a person starts something on this screen (a press, a tap, or a `play` command that
   arrived for this screen), make a new token and append it to the stream address as `s=<token>`:
   `/live/c/trt-1.ts?prefer=15&s=<token>`, `/vod/movie/501.mkv?s=<token>`,
   `/hls/c/trt-1/index.m3u8?prefer=15&s=<token>`.
   A token is `<key>.<random>`: the `key` this server gave the screen when it registered (and again
   in every `hello`), a dot, and 8+ random letters and digits (64 characters at most in all). Only a
   token that starts with the key counts as a person's decision. Any other token, like no token at
   all, may join what is playing or use a free connection, but never pushes a screen out: that is
   what a program such as VLC gets, and what a page of another website gets when it invents one
   (such a page can send a request here but cannot read the key).
2. Use the **same** token for everything automatic that follows from that start: watchdog reloads,
   reconnects, playlist polls, byte-range requests, a change of version after a failure. (While
   another screen watches the same channel too, such a request through the channel's address joins
   the version that runs instead of moving the channel to the version it asks for. Through a
   version's own address, `/live/e/<version>.ts`, it cannot join: it is refused with the 409 of rule 3
   (`by` names the version that runs) while anybody else watches that version, a phone fetching its
   HLS playlist or a media player included (a phone counts from its first request until 6 s after its
   last). `stream/check` still says `taken: false`: nothing was taken from this screen. A screen alone
   moves its channel.)
3. When another screen takes the connection:
   * every screen receives the event `taken` (see below) at once;
   * the stream of the screen that lost simply ends;
   * its requests with the old token answer **409**
     `{ "error": "Bağlantı şu an başka bir ekranda", "code": "taken", "by": { "kind": "live", "id": "atv", "entryId": 21, "name": "ATV" } }`
     (films: parts already fetched keep playing, the rest answers 409).
   The screen must then stop retrying and say so: "ATV başka ekranda açıldı" with one action,
   "Burada devam et", which starts again with a **new** token (and so takes the connection back).
4. Before any automatic retry a player can ask `GET /api/stream/check?s=<token>` →
   `{ "taken": false, "holding": [ { "kind": "live", "id": "trt-1", "entryId": 100001, "name": "TRT 1" } ] }`.
   `taken: true` means: do not retry, show the state above. (A `<video>` element cannot read the
   409 of its own request, so use this or the `taken` event.) A live stream in `holding` that runs
   also carries `others`: how many viewers it has now besides the requests made with `s` and the
   server's own packager (`"others": 1`). Add `&also=<token>`, an earlier token of the same screen
   whose request may still be open at the server after a cut, to leave that one's requests out too.
5. A stream can also end without any screen taking it: the provider stopped sending (a channel is
   given up after about 45 s without data), or nobody watched any more and the connection was closed
   (about 20 s after the last viewer; a film after 30 minutes unused). Its token then counts like a
   token without the key: it may join that stream when it is running again, or the same channel on
   whichever version runs now (through the channel's addresses, `/live/c/...` and `/hls/c/...`;
   `/live/e/<version>.ts` asks for that one version only), or use a free connection, so a television
   picks its channel up again by itself after an outage. While another stream holds the connection it
   is refused with the same 409; that includes a channel still kept open in the seconds after its last
   viewer left, since that viewer may be coming back to it. For such a token `stream/check` answers
   `taken: true` only while another stream (not the same channel on another version) holds the
   connection. Nothing changes for the screen: its automatic retries keep the token, a deliberate
   start makes a new one. The server remembers the tokens of ended and taken-over streams for a day
   after their last use, across restarts.
6. A start whose requests got no answer (the screen or the server was cut off) may never have
   reached the server, and a token the server has not seen counts as a new decision. Such a start
   must come back like the token of rule 5: with the same token, and only into a free connection or
   onto its channel on the version another screen is on (through the channel's address, asking for
   that version first, so that the server joins it instead of moving the channel). While another
   screen plays something else, or is surely on a version of this channel this screen cannot play,
   show the state of rule 3; while another stream is still held with nobody watching it, wait and ask
   again. What this screen let go of itself does not count, and neither does a version of its channel
   nobody is on now: the start then asks for what it asked for. Another screen is **surely** on a
   version when a player other than the server's own packager watches it, or when a screen that is
   online reports this channel as loading, playing, buffering or paused and names that very version,
   no version, or any version while the packager runs on this one (a phone the server gave another
   version than the one it asked for keeps naming the one it asked for). It **may** be on it when the
   only sign is the packager, fetched by a phone within the last 6 s (as in rule 2): that phone may be
   watching or may have stopped a moment ago, as one does after handing the channel to the
   television. On a version this screen cannot play, such a start then waits until 6 s more have
   passed since it first saw this (7 s) and asks again; a packager still fetched from then has a phone
   behind it (show the state of rule 3), an idle one is nobody. A packager unused for longer, the last
   report of a screen that is offline (a closed page and a locked phone look the same), or a report
   naming another version while no packager runs on this one is nobody, and never keeps the start
   away. This screen's own request may still be open at the server after the cut, on what it let go
   of and on a version this start was given and walked away from (it showed no picture of it). So
   the start asks `stream/check` with its token and `also` set to the token of what it let go of
   last, and takes the viewers of a running version from `others` (rule 4): the requests of those
   two tokens never count, any other player does, VLC and the like included. (Only the last one let
   go of is left out: after two starts inside one cut, the first play's request, if the server still
   has it open, counts as another screen's.) A player on the version let go of is joined like any
   other screen; one on the other channel let go of keeps the start away (the state of rule 3) and
   keeps its stream. On a version this start walked away from, a viewer is left to the server as
   without a cut: it knows the start's token there and refuses the next version's own address while
   anybody else watches (rule 2), and the television asks once more after the phone window, so
   another screen that stays there ends the start (the television says it cannot play the channel)
   and one that left meanwhile does not; a packager or a report there counts as anywhere else. A
   server that does not send `others` leaves only `GET /api/relay/status`, which counts viewers
   without saying whose they are: then a viewer on what this screen let go of does not count either
   (a packager or a report there still does). A play the server has seen, shown again after the
   television was hidden, joins whichever version of its channel runs when it can play it; a version
   it cannot play keeps it away (the state of rule 3) only while another screen is surely on it, and
   otherwise it asks for its own version and the server answers as in rule 2 (refused while a phone
   fetched within 6 s; the television asks once more after that). Apart from those refusals the
   server decides none of this; the television's player does it.

A stream address without `s` works (for VLC and the like) while the connection is free or the
same stream is already running, and never pushes another stream out (409 instead). A player that
should be able to take the connection sends a token like everybody else.

A request that is overtaken before its stream even opened (someone stepping quickly through
channels) is answered 409 as well, and that version is not treated as broken.

### `POST /api/play`
"Play this on that screen." Used by the phone, by any screen for itself or another, and by the voice assistant.
```json
{ "query": "beinsport 1 raw", "device": "tv" }
```
Give exactly one of: `query` (free text, live channels), `channelId` (+ optional `variantId`,
`remember: true` to make that version the household's choice), `movieId` (+ `position`),
`episodeId` (+ `ext`, `name`, `label`, `seriesId`, `position`). Film and episode ids are numbers of
at most 12 digits (as text or number); any other id answers 404.
`device`: a device id, a kind (`"tv"`, `"phone"`, `"desktop"`, in any case: `"TV"` works), or a
device's name (`"Salon"`, in any case). Left out or empty, it is `"tv"`, the household's television.
A kind means "whichever screen of that kind": the command is written to the connected one (else the
one seen last), and if that one does not confirm it, the next screen of that kind to start picks it
up. So a command for `"tv"` reaches the real television even when the `/tv` page was also opened on a
laptop. It is kept for the next screen of that kind until some screen confirms it (`ack` below), so a
second screen of that kind that starts before the first one has confirmed it gets it too, and both
start it if both are alive (ignoring an `id` already acted on works within one screen only). A name or
id that matches no screen answers 404 (below) before anything is sent or any stream is started. `from`: who asks: screens send their device id; left out, the command counts as the voice assistant's
(`"voice"`). The television uses it for the "Sesli komutla açıldı" / "Telefondan açıldı" line.

200:
```json
{ "ok": true, "playing": PlayItem,
  "device": { "id": "tv-1a2b", "name": "Televizyon", "kind": "tv", "online": true },
  "delivered": true, "needsLaunch": false, "launched": false, "app": "Bam",
  "alternatives": ["BeIN Spor Max 1"], "ambiguous": false,
  "say": "BeIN Spor 1 RAW, Televizyon ekranında açılıyor." }
```
* `delivered: false`: the screen's app is not running. The command waits (3 minutes); the app
  picks it up the moment it starts (for a kind such as `"tv"`: the first screen of that kind that
  starts; no other one gets it after that), and gets it again in each later `hello` until it
  confirms it (`ack` below). A newer `play` for the same screen replaces a waiting one, and a newer
  `play` for a kind replaces what waited for that kind (a `play` sent to another screen by its name or
  id keeps waiting for that screen). A `stop` sent to the screen (or its kind) drops a waiting `play`.
  * When the television is on and the app was installed from the setup page, the server starts the
    app itself (the answer then takes 2-4 s): `launched: true`, `needsLaunch: false`.
  * Otherwise `needsLaunch: true`: the television is off or cannot be started from here. The voice
    assistant then switches it on and launches the TV app named in `app`. A phone toasts "TV kapalı.
    Bam'ı açınca kendiliğinden başlar.", and its Kumanda band says "{X} hazır. Televizyon kapalı
    görünüyor. Televizyonu açıp Bam'ı başlatınca kendiliğinden açılır." for the 3 minutes the command waits.
  * `delivered`, `launched` and `needsLaunch` all `false` (television targets only): Bam is no longer
    on the television (`GET /api/tv` says `app: "missing"`). Starting it is no use, so nothing promises
    it: `say` is "Bam televizyondan silinmiş; telefondan yeniden kurmak gerekiyor." (with `app` as the
    name) and the assistant does not launch anything; the app has to be installed again from the setup
    page. A phone toasts "Bam televizyondan silinmiş; yeniden kur." and nothing waits on its screen.
    The command still waits as above, and the server still tries to start the app on every
    such play, so a set put right by hand works again and the state goes back to `"ok"`.
  * Send `"launch": false` to never start the app from the server.
* `say` is a ready Turkish sentence for the assistant to speak.
* `ambiguous: true`: another channel fitted the text almost as well, or exactly as well when the text
  is this one's very name (see the 409 below); this one still plays, and `alternatives` names the others.
* 404 `{ ok: false, error, say, alternatives }` when no channel matches the text.
* 404 `{ ok: false, code: "unknown-device", error, say }` when `device` names no screen:
  `say` is like `"Mutfak" adında bir ekran bulamadım.` Nothing is sent and no stream is touched.
* 409 when the text fits two or more channels of different names **exactly** equally well ("tv 2"
  fits "Sinema TV 2" and "Dizi TV 2" alike). Nothing is sent and no stream is touched; ask the person:
  ```json
  { "ok": false, "code": "ambiguous", "error": "Birden çok kanal aynı ölçüde uyuyor",
    "say": "Hangisini açayım: Sinema TV 2 ya da Dizi TV 2?",
    "alternatives": ["Sinema TV 2", "Dizi TV 2"],
    "choices": [ { "channelId": "sinema-tv-2", "name": "Sinema TV 2" }, { "channelId": "dizi-tv-2", "name": "Dizi TV 2" } ] }
  ```
  `choices` lists the channels that tied (at most 11), best first, and `alternatives` their names (a
  channel of another country is named with it: `"Liman TV (Bulgaristan)"`); send the chosen one back as
  `channelId`. With more than three, `say` names the first three and asks for the channel's full name.
  When the text is the very name of one of the tied channels, that one plays and there is no 409:
  `"UK TV"` plays UK TV although the British "Baby TV" (provider name `UK: BABY TV`) fits it just as
  well; the 200 then has `ambiguous: true` and the others in `alternatives`. Names count as the same
  when they sound the same: case, accents, punctuation, spaces and number words do not matter
  (`"tv iki"` is `"TV 2"`, `"tv2"` too), and words that are in none of the tied channels' names are
  left out (`"UK TV aç"`, `"UK TV lütfen"` play UK TV as well). The same goes for channels that share
  one name (the same channel listed twice): they are no choice, and the first of them plays, as before.
* The server starts fetching the channel immediately, so the picture is ready when the screen asks.

### `POST /api/control` `{ "device"?: "tv", "action": "stop"|"pause"|"resume"|"toggle"|"seek"|"next"|"prev"|"reload", "value"?: seconds, "take"?: true }`
200 `{ ok, delivered, device }`. `next` / `prev` step through the list the TV is showing.
`device` works as in `POST /api/play`, and the same 404 answers a name that matches no screen.
`value` (for `seek`) is a number of seconds, `0` meaning the start; anything that is not a number is
left out of the command. `stop` also drops a `play` still waiting for that screen (or kind), so a
television switched on later does not start what the household already stopped.
`"take": true` (with `stop` only; any other value, or another action, leaves it out of the command)
says that the sender now plays that screen's item itself: a phone's "Telefona al" sends it once its
own picture shows. The screen may then say where its item went ("Yayın telefona alındı"); a plain
`stop` (a "Durdur") is silent.

## Screens (devices)

1. `POST /api/devices/register` `{ "id"?: "<saved id>", "kind": "tv"|"phone"|"desktop", "name"?: "Salon TV" }`
   → `{ device: Device, devices: Device[], key: string }`. Save `device.id` (localStorage) and send it
   next time. `key` is what this screen's play tokens must start with (see "Who gets the connection");
   it stays the same across restarts of the server.
   `id` and `name` must be text (an id: 4-64 letters, digits, `-`, `_`); anything else is ignored, and
   the server then gives a new id or the usual name ("Televizyon", "Telefon", "Bilgisayar"). Names are
   cut to 40 characters. A call that changes a known screen's name (a rename in the settings) sends
   every connected screen a `devices` event; registering again under the same name, or none, does not.
   The record of a screen that has not been connected for 14 days and still has a usual name (or
   "iPad", the name an iPad gives itself as a `desktop`) is forgotten (its next registration makes a
   fresh one). A screen the household named, and the television the app is installed on, are kept
   however long they stay away.
2. `GET /api/events?device=<id>`: a `text/event-stream` (EventSource). Keep it open; reconnect if it drops.
3. `POST /api/devices/<id>/ack` `{ "command": "<command id>" }`: say that a `play` command arrived,
   as soon as it does (before loading anything). An open event stream proves little (a television
   switched off at the wall looks connected for minutes), so `POST /api/play` waits up to 1.5 s for
   this before it answers "delivered"; without it the command is kept for the screen's next
   connection (for a kind such as `"tv"`: the next connection of any screen of that kind) and the
   server tries to start the television app. A state report that names the very item the command
   asked for (status other than `idle`) counts as well; any other report does not, since it may have
   left the screen before the command reached it. A confirmation sent after the command came again
   in a `hello` still counts.
   **Ignore a command whose `id` you have already acted on**: an unconfirmed one is handed over again in the next `hello`.
   A `play` handed over in a `hello` comes again in every later `hello` of the same screen (same
   device id) until that screen confirms it (or a report confirms it, as above), a `stop` or a newer
   `play` for the screen replaces it, or it is 3 minutes old; no other screen gets it after that.
4. `POST /api/devices/<id>/state`: report what the screen is doing, on every change and every 10 s while
   anything is on (any status but `idle`):
   `{ "status": "idle"|"loading"|"playing"|"buffering"|"paused"|"error", "item": PlayItem|null, "position"?: s, "duration"?: s, "info"?: { "width": 1920, "height": 1080 }, "error"?: "..." }`
   A `loading`, `playing`, `buffering` or `paused` report that is not repeated for 25 s counts as
   gone (the screen's last report of stopping was lost, or it went quiet with its connection open):
   its `state` becomes `null` and every screen gets a `devices` event.
5. `GET /api/devices` → `{ devices: Device[] }`.

```ts
type Device = { id: string; name: string; kind: "tv"|"phone"|"desktop"; online: boolean;
                seenAt: number   // when it last registered, connected or left
                state: (PlaybackState & { at: number }) | null }   // null: nothing reported, or an on-air report 25 s old
```

Events on the stream (`event:` name, JSON `data:`):

| Event | Data | Meaning |
|---|---|---|
| `hello` | `{ device, devices, pending: Command \| null, key }` | First message. `key`: what play tokens start with. `pending` is a play command that arrived while the app was closed (or one this screen has not confirmed yet): start it now. A command handed over in a `hello` is that screen's: it comes again in that screen's later hellos until confirmed (or 3 minutes old), and no other screen gets it; the screen it was first written to as a `command` may have it as well when that one has not confirmed it yet (see `POST /api/play`). |
| `command` | `Command` | Do this now. |
| `devices` | `Device[]` | Some screen connected, left, was renamed, changed what it plays, or stopped repeating that it plays. |
| `favorites` | `{ kind, id, on }` | A favourite changed on another screen. |
| `catalog` | counts | The catalog was refreshed (a new link, "refresh", the server's own twice-daily refresh) or the household changed which groups are shown: reload lists. |
| `taken` | `{ lost: { kind, id, entryId?, name }, by: { kind, id, entryId?, name } }` | The stream `lost` had to give the provider connection to `by`. `kind` is `live` (then `id` is the channel id), `movie` or `episode`. A screen playing `lost` shows "… başka ekranda açıldı" instead of retrying. |

```ts
type Command = { id: string; type: "play"|"stop"|"pause"|"resume"|"toggle"|"seek"|"next"|"prev"|"reload";
                 item?: PlayItem; value?: number; take?: true /* stop only, see POST /api/control */; at: number; from: string }
```

## Putting the app on an LG television

Someone at the television does three things once (LG's rule, nothing can do it for them):
install the "Developer Mode" app from LG's store and sign in with an LG developer account, switch
"Dev Mode Status" on (the television restarts), then switch "Key Server" on. The Developer Mode
app then shows the television's address and a six-character passphrase. The setup page asks for
those two and the server does the rest.

### `GET /api/tv`
```json
{ "appId": "tv.bam.app", "toolsAvailable": true, "shellVersion": "0.1.0", "app": "ok",
  "addresses": ["http://192.168.1.10:8780"],
  "installed": { "host": "192.168.1.20", "installedAt": 1798020000000, "addresses": ["http://192.168.1.10:8780"],
                 "shellVersion": "0.1.0", "renewal": { "at": 1798020003000, "hoursLeft": 999, "error": null } },
  "job": null }
```
`installed` is null until an install succeeded. `renewal` is null when the daily renewal of the
1000-hour Developer Mode session could not be set up (the app then stops working when the session
runs out, and the install has to be repeated). `toolsAvailable: false`: this server cannot install
(say so; nothing anyone can fix from the page: the server needs LG's `ares-*` tools, which the
Docker image in `deploy/` includes). `job` is the running or last install (below).

`app` says whether the app is still on the television, as last seen: `"ok"`; `"missing"` when
Developer Mode answered and the set's own list of apps lacked Bam, or when the set answered (its
remote-control service on 3000/3001) but Developer Mode did not, no other set on the network had
Developer Mode on, and the same was seen again two minutes later (a set just switched on can look
like this for a moment; until then the last known value stays). LG turns Developer Mode off when the
1000 hours run out, after some firmware updates, or when the same LG account turns it on at another
set, and removes the app with it. `"unknown"` before the server could tell (nothing installed, or
installed by an older server). The server looks once a day while the set is on (every hour while it
reads `"missing"`), without showing anything on it, and on every play it tries to start the app for. `installed` stays as it is; with `"missing"`,
say that Bam is gone from the television and offer the install again.
The server does not open LG's Developer Mode app to extend the session from here: that app takes
over the screen. When Developer Mode no longer answers at `installed.host` (whatever else answers
there now) and exactly one other set on the network has Developer Mode on and lets the stored key in
(so it is this television), the server keeps that address instead (`installed.host` changes);
reserving the set's address in the router avoids this.

### `POST /api/tv/scan`
Looks for LG televisions on the home network (takes about a second).
`{ "found": [ { "host": "192.168.1.20", "developerMode": true } ] }`. `developerMode: false` means a
television is there but Developer Mode / Key Server is not on yet. Empty when the television is off.

### `POST /api/tv/install` `{ "host": "192.168.1.20", "passphrase"?: "AB12CD" }`
`passphrase` may be left out once a television is installed (400 when none is): the key the server
got at the first install is tried first, and while it still opens the television neither the
passphrase nor Key Server is needed (the `key` step's `detail` says so). When it does not, the job
fails at the `key` step with a sentence asking to switch Key Server on and enter the passphrase, and
nothing on the television or in `installed` changes.
`host` other than `installed.host`: the stored key is tried there first. When it opens that set, it is
the same television at a new address (a new router): `installed.host` moves there and the install goes
on as above. Otherwise it is another set, and the server keeps one television, so the first try fails
at the `reach` step with a sentence saying Bam is installed on another set and what happens to it (it
is no longer renewed and stops after a while); the same `host` asked again within 10 minutes goes
ahead (with the passphrase) and replaces the old one.
202 `{ job }`. The install runs for 20-60 s; poll `GET /api/tv` every second and show `job.steps`:
```ts
type TvJob = { id: string; host: string; state: "running" | "done" | "failed"; error: string | null /* Turkish, what to do */;
               startedAt: number; endedAt: number | null;
               steps: Array<{ id: "reach"|"key"|"package"|"install"|"session"|"launch"; label: string /* Turkish */;
                              state: "waiting"|"running"|"done"|"failed"|"skipped"; detail?: string }> }
```
409 when the server's home-network address is unknown (the page was opened through another network).

### `POST /api/tv/renew`
Renews the Developer Mode session now; answers like `GET /api/tv`.

## Stream health

### `GET /api/relay/status`
```json
{ "holding": ["live:100086"],
  "live": [ { "key": "100086", "name": "BeIN Spor 1 RAW", "state": "live", "viewers": 1, "codec": "h264",
              "mbps": 8.8, "bufferedSeconds": 31.2, "reconnects": 0, "jumps": 0, "longestGapSeconds": 1.1,
              "bytes": 123456789, "sinceMs": 1798017571633, "error": null } ],
  "vod": null, "hls": [], "resting": [ { "entryId": 100013, "reason": "…", "seconds": 140 } ],
  "account": { … } }
```
`holding` tells who has the provider connection. `mbps`, `reconnects` and `longestGapSeconds` are
what the "stream info" panel shows next to the picture size the screen measured itself.

## Pictures

`GET /img?u=<encoded address>`: logos and posters, fetched once and kept. Use the `/img?...` paths
the server hands out exactly as they are: only the very addresses the catalog names (and the episode
pictures of `GET /api/series/<id>`) are fetched; any other address, even another one on the same
host or the same one with something added, answers 403. 404 when the provider has no such picture,
or it is not a PNG, JPEG, WebP, GIF, AVIF or icon, or larger than 8 MB, or it redirects more than 3
times or to a host none of the catalog's pictures are on: show the typographic fallback. A picture
already kept is served without asking anybody. The kept pictures take at most about 300 MB; past
that, the ones looked at longest ago are deleted and fetched again when next needed.

## Pages

`/` phone and desktop interface, `/tv` television interface. The server serves the built files
from `web/dist`; unknown paths fall back to the page.
