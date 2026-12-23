# Bam, stüdyo B: "Hat"

Design plan for the five mock screens. Written before any HTML, then reviewed and revised (section 7), then corrected after screenshots (section 9).

## 1. The idea

The lens was a quiet, well-made piece of home equipment. The most characteristic thing on good hi-fi
is the tuner: **the needle stands still and the dial moves under it**. Bam takes that literally.

- There is one horizontal reading line on the TV, always at the same height (centre y = 560 of 1080).
- Every list is a drum that turns through that line: groups, channels, versions.
- What sits on the line reads left to right as a sentence: `BeIN Spor  >  BeIN Spor 1  >  RAW  >  1080p50 H.264 8,8 Mbit/s`.
- The focused segment of the line is **the plate**: a solid ivory slab, the only light solid on the screen,
  taller than the line it sits on, with the text set in ink, heavy and wide.

The eye never hunts for the focus from three metres. It is where it was the last time, and the time before.
"Bam" is the plate landing: one stamp, no glow, no travelling highlight.

## 2. Palette (six named values)

| Name      | Hex       | Role |
|-----------|-----------|------|
| Kadran    | `#102A30` | The faceplate. Every opaque surface on TV and phone. A real petrol hue, not a tinted black. |
| Bant      | `#1B424A` | The reading line, and pressed/inset surfaces. One step lighter than Kadran. |
| Fildişi   | `#F3EEDF` | The plate (focus on TV, "the one thing playing" on phone, the field on setup). Also primary text on Kadran. |
| Mürekkep  | `#0A1D21` | Text and the mark block on the plate. |
| Sis       | `#93ABAA` | Secondary text on Kadran. Contrast about 6:1. |
| Kehribar  | `#FFB01F` | The pilot lamp. Means exactly one thing: "this is playing now". Never a button colour, never decoration. |

Video placeholder colours (pitch green, score bug) and the film poster fields are content, not interface, and sit outside the palette.

## 3. Type

One family, used across its width axis: **Archivo** (variable, wdth 62 to 125, wght 100 to 900, SIL OFL).
The product bundles Archivo as a single subset woff2 (Latin + Latin Extended-A for Turkish); an LG TV has no usable system grotesk.

- Wide (wdth 112 to 125), weight 800 to 900: channel names on the plate, the banner, the wordmark. The stance of hi-fi brand lettering and of sports graphics.
- Normal (wdth 100), weight 500 to 700: list rows, sentences, buttons.
- Narrow (wdth 62 to 80), weight 700: the small stem line in a channel mark, and long names that must fit a fixed measure. Width flexes so the box never does.
- Figures are tabular everywhere a number can change (clock, bitrate, buffer).
- No monospace, no all-caps labels. Acronyms the provider uses (RAW, UHD, FHD, 4K) stay as they are.

Fallback stack for the mocks (network may be blocked): `"Archivo", system-ui, -apple-system, "Helvetica Neue", Arial, sans-serif`.
system-ui on macOS is SF Pro, which has the heavy weights and all Turkish letters, so the layout holds without the web font.

Scale at ten feet (TV, px on a 1920 surface):

| Role | Size / weight / width |
|------|-----------------------|
| Name on the plate, banner name | 62 to 68 / 800 / 118 |
| Selected segment on the line (group, version) | 38 / 800 / 100 |
| Wheel rows | 34 (channels), 30 (groups, versions) / 500 |
| Body, stream info, now and next | 26 to 30 / 500 |
| Secondary (hints, year, stem in the mark) | 22 to 24 / 500 to 700 |

Nothing below 22; primary labels are 26 or more. Phone: 31 / 18 / 15 / 13. Desktop setup: 46 / 25 / 22.

## 4. Three states, three different marks

| State | Mark | Where |
|-------|------|-------|
| Focused (exactly one per TV screen) | **The plate**: solid ivory, ink text, weight 800, wide, 32px taller than the line, breaks the edge of whatever it sits in | channel on the line, switcher row, film poster, a version when the focus moves right |
| Selected, not focused | Sits on the Bant line in ivory, bold. No plate. | the group and the version while the channel has focus; the film category |
| Playing now | **The lamp**: a solid amber disc, always next to words ("Şimdi oynuyor", or the channel name) | PiP caption, the group that holds the playing channel, mark block of the playing channel, phone header |

Touch has no focus, so on the phone the plate takes its other meaning from the same root, "the one": the single thing
playing in the house. One provider connection, one plate. On setup the plate is the one field.

Motion (transform and opacity only):
- The plate never moves vertically. Wheels translate under it, 140 ms, ease-out.
- Moving left or right, the plate fades out on one segment and in on the next, 100 ms (no width animation).
- OK: the plate scales 1 > 0.97 > 1 in 90 ms, then the picture cuts in. That is the only flourish.

## 5. Layout

Left aligned throughout. Safe margins 96 px left and right, 54 px top and bottom. Row pitch is 72 px on every wheel, so rows of
the three drums line up across the screen.

### tv-live (1920 x 1080)

```
 Bam        Canlı   Filmler  Diziler  Ara  Ayarlar                         21:47
            -----
   Yabancı k. _seam BeIN Connect canlı maç 1              +-------------------+
 * Favoriler      BeIN Connect canlı maç 2                |                   |
 o Son izlenenler BeIN Connect canlı maç 3        4K      |  picture window   |
   Ulusal (lamp)  BeIN Connect canlı maç 4 _seam  UHD     |  (what plays now) |
   Haber          BeIN Spor Haber                 Feed 10k+-------------------+
                 +=============================+           (lamp) Şimdi oynuyor TRT 1 4K
===BeIN Spor=====| [BeIN Spor/1]  BeIN Spor 1  |==RAW======1080p50  H.264  8,8 Mbit/s=====
                 +=============================+
   Spor           BeIN Spor 2                     50 fps    20:00 Galatasaray - Trabzonspor
   S Sport + Plus BeIN Spor 3                     FHD       22:00 Maç sonu
   Tabii Spor     BeIN Spor 4                     HD
   Tivibu Spor    BeIN Spor 5                     HD 2
   D-Smart Spor   BeIN Spor Max 1                 SD        OK aç
```

- Favourites and recents are the first two entries of the group wheel, pinned above the provider's groups, with their own glyphs. Opening the app lands in Favoriler.
- Versions are a third drum, never extra rows: nine BeIN Spor 1 streams become one row plus a nine-step selector. Ordered by measured bitrate, heaviest first (4K, UHD, Feed 10k, RAW, 50 fps, FHD, HD, HD 2, SD), so "one down" is the answer to a stuttering picture.
- The picture keeps playing in a window top right. The lamp says what it is. Focusing does not preview (one connection).
- Now and next appears under the line only when the channel has guide data. No grid.
- Wheels wrap when they are longer than the window; a short seam mark shows where the list starts.
- The group drum is kept short on purpose. "Ulusal 4K" is not a group any more: once versions merge, it holds the same ten channels as "Ulusal", so its streams live on as the 4K and RAW versions of those channels. The thirty-odd country groups (DE, FR, UK ...) fold into one last entry, "Yabancı kanallar"; opening it swaps the group drum for the countries, and Back returns. That leaves about twenty steps, and because the drum wraps, the far end is one press up from Favoriler. Groups can be hidden or reordered from the phone.
- Magic Remote: the plate does not chase the pointer. Pointing at a row outlines it (hover is not focus); a click turns the drum so that row lands on the line, a second click or OK plays. The scroll wheel turns whichever drum is under the pointer.

### tv-player (1920 x 1080)

```
+----------------------------------------------------+-----------------+
|                                                    | BeIN Spor       |
|                                                    |  ...canlı maç 4 |
|                    picture                         |  BeIN Spor Haber|
|                                                 +======================+
|                                                 | [mark] BeIN Spor 1   |  <- same line, y = 560
|                                                 +======================+
|                                                    |  BeIN Spor 2    |
+----------------------------------------------------+  BeIN Spor 3    |
| [mark] BeIN Spor 1            RAW  1080p50  H.264  |  BeIN Spor 4    |
|        20:00 Galatasaray - T. 8,8 Mbit/s  buffer   |  BeIN Spor 5    |
+----------------------------------------------------+-----------------+
```

An L-shaped opaque faceplate frames the picture: the channel drum on the right, the banner along the bottom. The plate
sticks out of the panel onto the picture. At rest nothing sits over the picture. A channel change (P+/P-, voice, phone) shows the banner alone for 4 seconds. The drum opens only when asked for (OK, up or down) and leaves after 6 seconds without a key, or on Back. The mock shows both at once because the brief asks for that state; together they leave 1340 x 884 of the picture clear. The banner is a display, not a plate: ivory on Kadran. Buffer is shown as a small level meter with its number, because buffering was the owner's old pain.

### tv-films (1920 x 1080)

```
 Bam        Canlı   Filmler  Diziler  Ara  Ayarlar                         21:47
                    -------
   Kaldığın yerden    +------+ +=======+ +------+ +------+ +------+ +------+
   Listem             |      | | plate | |      | |      | |      | |      |
   ...                |poster| | poster| |      | |      | |      | |      |
===Yeni eklenenler==  +------+ | title | +------+ +------+ +------+ +------+
   Yerli filmler       title   | meta  |  title    title    title    title
   Aksiyon            +------+ +=======+ +------+ +------+ +------+ +------+
   Komedi             |      | |      |  ...
```

Category drum on the left, on the same line. A fixed grid of six columns; the focused row is always the first row and the grid
moves under it. This is the one place the signature bends: the plate keeps its row but moves across the six columns, and it sits above the line, not on it. A single poster shelf on the line would have kept the rule and shown five films instead of twelve; browsing 5,700 films needed the grid more. The focused poster is mounted on the plate, which also carries its title and facts in ink. Missing artwork
falls back to the same typographic poster, so the placeholders are the fallback design, not a stand-in.

### phone-remote (393 x 852)

```
 Bam                       (lamp) Salon TV'si
+--------------------------------------+
| [mark]  BeIN Spor 1                  |  <- the plate: the one thing playing
|         RAW  1080p50                 |
|  Bağlantı salondaki TV'de ...        |
|  [ Telefona al ]                     |
+--------------------------------------+
 [ bein                              x ]
  BeIN Spor 1        TV'de oynuyor
  BeIN Spor 2        [TV'de aç]
  BeIN Spor 3        [TV'de aç]
  ...
----------------------------------------
  Ses -   |<  kanal   Durdur   kanal >|   Ses +
```

### setup (1280 x 800)

```
 Bam

 Kanal listenin bağlantısını yapıştır.
 +---------------------------------------------+-----------------+
 | http://...                                  | Kanalları yükle |   <- the plate is the field
 +---------------------------------------------+-----------------+
 Two sentences: what happens next.
```

## 6. Channel mark and data rules

- **Channel mark** (when there is no logo, which is the normal case): a square ink block with two lines. The figure is
  the last token when it is a number or a single letter (1, 2, D, 7, 8), otherwise the first word (Show, ATV, NOW, TRT).
  The rest of the name is the stem, set small and narrow above it. `BeIN Spor 1` > stem "BeIN Spor", figure "1".
  `Kanal D` > "Kanal" / "D". `Show TV` > "TV" / "Show". The figure's width flexes with its length. A real logo replaces the block when it exists and is clean.
- List rows are type only. The mark appears where a logo would be a hero: the plate, the banner, the phone header.
- Names are shown once, in the owner's casing: `SHOW TV HD` > "Show TV". Group names go to sentence case with Turkish rules (`YILDIZ` > "Yıldız", `SİNEMA` > "Sinema").
- Version tokens are stripped from the name and become the version: `SD, HD, HD -2 > HD 2, FHD, FHD [-hevc-] > FHD, UHD, 4K, 50 FPS > 50 fps, (10k) FEED > Feed 10k, RAW KUTU > RAW`. Versions of one channel are merged across groups (TRT 1 RAW lives in "Ulusal 4K", TRT 1 HD in "Ulusal").
- `DUYURU`, `INFO` entries are provider notices, not channels; they are left out of the wheels.
- Adult groups are hidden; they are not in the group wheel.

## 7. Review against the brief and the skill's list of defaults, and what changed

1. **"Near-black with one bright accent" (default 2).** My first palette was black glass, white type and an amber accent, which is that default
   exactly, and is also every streaming app. Changed: the surface is a real colour (petrol, the smoked glass of a tuner dial), the "accent" is not
   a brand colour at all but a status lamp with one meaning, and the loudest thing on screen is not a colour but the ivory plate. Dark stays because the screen is a television in a living room and the picture must win.
2. **Focus as a glow or a coloured ring.** First idea was an outline that travels to the focused row. That is the platform default. Changed to the fixed plate with moving drums. It also happens to be the cheapest thing a TV browser can animate (one transform per wheel).
3. **Versions as chips on the row.** First idea: a chip strip inside the focused row. Nine chips at 26 px do not fit a fixed row, and a horizontal strip fights the left/right
   that moves between columns. Changed to a third drum: up/down always turns, left/right always changes column.
4. **Favourites as a preset-button strip along the top.** Tempting (radio presets), but it added a second layout system and a second focus shape. Removed. Favourites and recents are simply the first two groups.
5. **Poster rows.** A row-per-genre shelf is what every streaming app does. Changed to one category drum plus a fixed grid, so films use the same two moves as live TV.
6. **Template chrome.** Removed from the plan: eyebrow labels over columns, middle-dot separated meta, a monospace face for stream data, arrows on buttons, all-caps group names. Stream info is set as spaced tabular values in the same family.
7. **Leaving the lens?** No. The brief pulls the same way: a calm object, one signature. The only stretch is the wide heavy type for names, which is louder than "quiet"; it is confined to the plate and the banner, and it is where "bam" lives.

## 8. Hard constraints, how they are met

- 1920 x 1080 surface, text inside 96 / 54 px margins, no text under 22 px (checked by a script with `?audit`).
- Only transform and opacity animate. No blur, filter, backdrop-filter, blend mode or shadow anywhere. Over video: opaque panels only.
- Every list has one fixed item size (72 px rows, 204 x 306 posters). The plate is a separate overlay, so focused items do not change size in the list.
- Element count per TV screen stays far under 400 (reported by the same audit).

## 9. Critique log (after screenshots)

Round 1, looking at each PNG against the brief:
- tv-live: group glyphs sat at x = 88, outside the safe margin. Moved the group column 8 px right. Stream info was split by word spacing ("8,8" and "Mbit/s" apart); now three explicit values.
- tv-player: the banner's channel mark was a second ivory solid and competed with the plate. It is now Bant with ivory type; ivory solid means focus, nothing else. The ad boards in the placeholder used an ivory-like cream; changed to grey so no part of the "video" reads as interface.
- tv-films: two posters used a bone field that read as a second plate (one of them merged with the plate it was mounted on). Recoloured. The grid started 10 px under the nav underline; moved down 12 px. The selected category was set condensed and looked like a different voice; now normal width at 34 px.
- phone: "Kumanda: Salon TV'si" in the header repeated the plate's first line; removed. The stop key was ivory, a second "plate"; all transport keys are now the same.
- setup: the browser focus ring drew a box inside the plate; removed (the plate is the focus). The paragraph had its first sentence in a brighter colour, which is the "accent one phrase" habit; now one tone.

Round 2:
- Wheel rows faded with opacity, which also dimmed the amber lamp on "Ulusal" to brown. Rows now fade by text colour alpha, so the lamp stays at full strength (and no extra compositing layers on the TV).
- Far rows were too faint for three metres; the lightest step went from 0.46 to 0.54.
- Hint wording "OK basılı" was not a phrase anyone says; now "OK uzun".
- Checked with the web font removed: SF Pro via system-ui honours the width axis, so the plate, the wordmark and the marks keep their stance.
- Audit script (`?audit`): tv-live 87 elements, tv-player 66, tv-films 115; one focused element each; no text under 22 px; no text outside the 96 / 54 px margins. No filter, blur, blend, shadow, transition or animation rules in any file.
- tv-films: among twelve colourful posters the plate was the least dominant of the three TV screens. Enlarged the mounted poster from 204 to 230 px wide so the plate (262 x 480) touches its neighbours and laps 8 px over the row below; tiles in the grid keep their fixed size.

Round 3 (after an outside review):
- The top nav sat at x = 428 on tv-live and 455 on tv-films, so it jumped between tabs. It is 455 on both; the channel column on tv-live moved with it, which also gives long group names on the line more room.
- Film tile titles were 24 px, under the 26 px body floor. Now 26 px; the longest title still fits the 204 px tile.
- The player banner was 244 px tall. Slimmed to 196 px.
- "Ulusal 4K" removed from the group drum and the country groups folded (see tv-live notes). The divider under the pinned groups went too; the seam mark is enough.
- Version order now really is heaviest first. Hint reads "OK aç" and "OK basılı tut, favorilere ekle".
- Setup text cut to two sentences. Phone "TV'de aç" buttons are 44 px tall.
