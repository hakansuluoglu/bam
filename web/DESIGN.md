# Bam design spec: "Hat" (the line)

Source of truth for the look and behaviour of every Bam screen. The five reference
screens are in `design/final/` (`tv-live.html`, `tv-player.html`, `tv-films.html`,
`phone-remote.html`, `setup.html`, each with a `.png`). Where this file and a mock
disagree, this file wins. All sizes are CSS px. TV values are on a 1920 x 1080 stage.

## 1. The idea

Bam works like a tuner: one horizontal line stays at the same height on every screen and the
lists turn through it, so what sits on the line reads as a sentence ("BeIN Spor, BeIN Spor 1,
RAW, 1080p50 H.264 8,8 Mbit/sn"). The focused thing is a solid ivory plate on that line, the
only light slab on the screen; on a phone, where nothing is focused, the plate is the one
thing playing in the house.

## 2. Colour tokens

```css
:root{
  --kadran:#102A30;     /* every opaque surface: page, switcher panel */
  --bant:#1B424A;       /* the line (band); inset surfaces: search field, transport keys, banner mark, toast */
  --fildisi:#F3EEDF;    /* the plate; text on the band; primary text (headline, banner, on-line labels) */
  --murekkep:#0A1D21;   /* text on the plate; the mark block; solid buttons on the plate; the phone tab bar */
  --murekkep-2:#2F4346; /* secondary text on the plate (counters, version label, facts) */
  --satir:#D1D1C5;      /* text of list rows that are not on the line; body text on kadran */
  --sis:#AEC3C0;        /* secondary text on kadran only: hints, counts, clock, version figures */
  --kehribar:#FFB01F;   /* the lamp. One meaning: this is on air now */
}
```

Scrim colours (not tokens, fixed values):
- Drum edge scrims on kadran: `rgba(16,42,48,0)` to `rgba(16,42,48,.6)`. A satir row under one keeps 5.0:1 or more.
- Version drum edge scrims on bant: `rgba(27,66,74,0)` to `rgba(27,66,74,.45)`. A satir row under one keeps 4.6:1 or more.
- Scrim over the next poster row: `rgba(16,42,48,0)` to `rgba(16,42,48,.8)` (covers artwork only, never text).
- Player banner scrim: `linear-gradient(to top, rgba(10,29,33,.94) 0, rgba(10,29,33,.86) 62%, rgba(10,29,33,0) 100%)` (mürekkep).

Contrast (WCAG ratio):

| Pair | Ratio |
|---|---|
| fildisi on kadran | 13.0 |
| fildisi on bant | 9.4 |
| satir on kadran | 9.8 |
| satir on bant | 7.1 |
| sis on kadran | 8.1 |
| sis on bant | 5.9 (not allowed: on bant use fildisi) |
| murekkep on fildisi | 15.0 |
| murekkep-2 on fildisi | 9.0 |
| kehribar on kadran | 8.2 |
| kehribar on fildisi | 1.6 (never bare: always inside a murekkep socket) |
| sis on murekkep (closed tab) | 9.4 |
| fildisi on murekkep (open tab) | 15.0 |

Rules:
- `--fildisi` as a filled rectangle is the plate and nothing else. One per TV screen.
- On the phone, the on-air strip is the plate (section 6.14): the one fildisi rectangle on a phone
  screen. While the Kumanda layer is open, its plate takes the strip's place.
- `--kehribar` is never a button, border, text or poster-frame colour.
- Video, posters and logos are content. They take no token and are never tinted.
- Precompute colours. No `color-mix()`, no alpha text colours for hierarchy.

## 3. Type

One family: **Archivo** (Omnibus-Type), SIL Open Font License 1.1. Ship `OFL.txt` beside the fonts.

### Files to bundle

Source: the static instances in the Archivo release (Omnibus-Type/Archivo on GitHub, or the
`static/` folder of the Google Fonts download). Convert to woff2 and subset to Basic Latin +
Latin-1 Supplement + Latin Extended-A (covers ç ğ ı İ ö ş ü â î û). The file names below are ours.

TV build. The engine floor is Chromium 53: no variable fonts (Chromium 62), and the
`font-stretch` descriptor in `@font-face` is not honoured before Chromium 62, so width cannot be
selected with `font-stretch`. Each width is its own family name:

| File | `font-family` | `font-weight` | Used for |
|---|---|---|---|
| `archivo-500.woff2` | "Archivo" | 500 | rows, body, hints, figures |
| `archivo-600.woff2` | "Archivo" | 600 | plate sub-line, facts, counters, version labels |
| `archivo-700.woff2` | "Archivo" | 700 | selected nav item, key caps, "Açık", buttons |
| `archivo-800.woff2` | "Archivo" | 800 | labels on the line, name ladder step 2 |
| `archivo-semiexpanded-800.woff2` | "Archivo SemiExpanded" (wdth 112.5) | 800 | plate name, banner name, film headline |
| `archivo-expanded-900.woff2` | "Archivo Expanded" (wdth 125) | 900 | wordmark, mark figure |
| `archivo-condensed-500.woff2` | "Archivo Condensed" (wdth 75) | 500 | long names in rows |
| `archivo-condensed-700.woff2` | "Archivo Condensed" | 700 | mark stem |
| `archivo-condensed-800.woff2` | "Archivo Condensed" | 800 | name ladder step 3, mark figure of 4 to 5 letters |
| `archivo-extracondensed-800.woff2` | "Archivo ExtraCondensed" (wdth 62) | 800 | name ladder step 4, mark figure of 6+ letters |

In this file "semi-expanded", "expanded", "condensed" and "extra-condensed" name these widths.
On TV they are applied by switching `font-family`; TV CSS contains no `font-stretch`.

Phone and desktop build: one variable file, `archivo-variable.woff2` (axes wdth 62 to 125, wght
100 to 900, same subset), declared as "Archivo" with `font-weight:100 900; font-stretch:62% 125%`;
widths are applied with `font-stretch: extra-condensed | condensed | normal | semi-expanded |
expanded`. The mocks in `design/final/` are written this way.

`font-display:block` on TV, `swap` elsewhere. Do not load fonts from a CDN; the mocks do, the
product must not.

Fallback stacks:
- TV: `"Archivo","LG Smart UI",sans-serif` (and the same two fallbacks after each width family)
- Phone, desktop: `"Archivo",system-ui,-apple-system,"Helvetica Neue",Arial,sans-serif`

Global: `font-variant-numeric:tabular-nums` on `body`. Sentence case everywhere. No all-caps
labels, no monospace, no italics. Provider acronyms stay as written (RAW, UHD, FHD, 4K, H.264, HEVC).
Decimal comma (`8,8`). Clock `21:47`.

### TV scale (size / line-height, weight, width)

| Role | Value |
|---|---|
| Wordmark | 40 / 44, 900, expanded, letter-spacing -0.01em |
| Nav item | 28 / 44, 500, sis. Selected: 700, fildisi |
| Clock, on-air chip | 28 / 44, 500, sis. Channel name in chip: 700, fildisi |
| Plate name, live | 62 / 72, 800, semi-expanded, letter-spacing -0.012em |
| Plate name, switcher | 50 / 68, 800, semi-expanded, letter-spacing -0.012em |
| Film headline | 56 / 68, 800, semi-expanded, letter-spacing -0.012em |
| Banner name | 44 / 56, 800, semi-expanded. Banner version: 34, 800, normal |
| Label on the line (group, version) | 38 / 120, 800, normal, fildisi |
| Label on the line (film category) | 34 / 120, 800, normal, fildisi |
| Channel row | 34 / 72, 500, satir |
| Group row, category row | 30 / 72, 500, satir |
| Version row label | 28 / 56, 600, satir |
| Version row figures | 26 / 56, 500, satir (the rows sit on bant, where sis is not allowed) |
| Figures on the line | 30 / 120, 500, fildisi |
| Plate sub-line | 26 / 34, 600 (700 when it says "Açık"), murekkep |
| Plate counter, plate version label | 24 to 26 / 34, 600, murekkep-2 |
| Film facts | 26 / 36, 600, fildisi. Film plot: 26 / 34, 500, satir |
| Film plate facts | 26 / 34, 700, murekkep |
| Banner lines | 26 / 38, 500. Provenance line: 24 / 32, 500 |
| Row count ("3 sürüm"), switcher version label | 24, 500, sis |
| Hint text | 24 / 44, 500, sis. Key cap: 22, 700, fildisi |
| Mark stem | 22 / 24, 700, condensed |
| Mark figure | 68 / 68, 900, expanded (see 6.3 for longer figures) |

Floor: no text under 22. Anything a viewer must read to act is 26 or more.

Name ladder (a name never changes its box; take the first step that fits, measured once per name
with `canvas.measureText` and cached):

| Step | Plate, live (max width 476) | Plate, switcher (max width 352) |
|---|---|---|
| 1 | 62, semi-expanded | 50, semi-expanded |
| 2 | 54, normal | 44, normal |
| 3 | 48, condensed | 40, condensed |
| 4 | 44, extra-condensed | 36, extra-condensed |
| 5 | step 4 with `text-overflow:ellipsis` | same |

Checked with a 30-character name of four words, "Galaksi Kovboy Filmleri Kuşağı" (`?uzun` in
design/final/tv-live.html): fits at step 4.
Rows: 34 normal, then 34 condensed, then ellipsis.

### Phone scale (390 wide)

| Role | Value |
|---|---|
| Wordmark | 26 / 32, 900, expanded |
| Section head | 19 / 24, 800 |
| Live band: competition / state | 15 / 20, 700 / 16 / 20, 800 |
| Live band: side name / score | 21 / 28, 800 / 30 / 32, 900, expanded |
| Time-led row: time / name / sub | 19 / 24, 800 / 18 / 24, 700 / 15 / 20, 500, sis |
| Strip: side name / score / where | 16 / 22, 800 / 18 / 22, 900, expanded / 15 / 22, 700 |
| Plate name (Kumanda layer) | 31 / 34, 800, semi-expanded, letter-spacing -0.012em |
| Mark figure / stem | 42 / 44, 900, expanded / 15 / 16, 700, condensed |
| Where line | 15 / 22, 700 |
| Stream info on plate | 15 / 22, 600, murekkep-2 |
| Buttons | 15, 700 on kadran and bant. 16, 700 on the plate |
| Search text | 18, 600 |
| Row name / sub | 18 / 23, 700 / 15 / 20, 500, sis |
| Transport key label | 15 / 18, 600, satir, width 87.5 % |
| Tab | 15 / 18, 600, sis. Open: 800, fildisi |
| Floor | nothing on the phone under 15 |

### Desktop scale (setup page)

| Role | Value |
|---|---|
| Wordmark | 34 / 40, 900, expanded |
| Heading | 46 / 54, 800, semi-expanded, letter-spacing -0.012em |
| Field text | 25 / 40, 500 |
| Button | 24, 700 |
| Body | 22 / 34, 500, satir, max-width 760 |
| Note | 18 / 28, 500, sis |

Under 760 wide: heading 32 / 38, field 18, body 18 / 28, note 16 / 24.

## 4. Spacing and the TV grid

Unit 4. Steps in use: 4, 8, 12, 16, 24, 28, 36, 52, 72, 96.

Stage: 1920 x 1080, authored once. On a 1280 x 720 graphics plane (FHD LG sets) scale the stage
root by 0.6667; do not re-lay-out. Safe area: x 96 to 1824, y 54 to 1026. Text never leaves it.
Only scrims, the band, the switcher panel and poster artwork may cross it.

Fixed lines:

| Line | Value |
|---|---|
| Header row | top 54, height 44 |
| The band | top 500, height 120, full width (centre y 560) |
| The plate | top 484, height 152 (16 taller than the band on each side) |
| 72-pitch drums, row centres above the band | 440, 368, 296, 224, 152 |
| 72-pitch drums, row centres below the band | 680, 752, 824, 896, 968 |
| Version drum (56 pitch), row centres above / below | 442, 386 / 678, 734, 790, 846, 902 |

Columns on the live screen:

| x | What |
|---|---|
| 96 | wordmark; glyph gutter of the group drum (26 px glyph, or a 16 px lamp at x 100) |
| 132 | group text |
| 431 to 1091 | channel plate. Channel text starts at 455 and ends at 1067 |
| 1104 to 1920 | versions block: fill bant, top 348, height 588, joined to the band |
| 1128 to 1824 | version rows inside the block. Label at 1128, resolution at 1290, codec at 1440, bitrate at 1556 |
| 1784 to 1824 | favourite star on the band (40 x 40, top 540) |
| 1444 to 1824 | picture window, top 118, 380 x 214 |
| 1128 | hint row, top 964 |

Header: wordmark at x 96; nav starts at x 455 with 52 between items; clock right-aligned to 1824;
on-air chip right-aligned to 1704.

## 5. Focus

Exactly one element is focused on a TV screen. It is drawn as **the plate**.

### 5.1 The plate (D-pad mode)

- Fill `--fildisi`, text `--murekkep`, `border-radius:4px`, no border, no shadow.
- Height 152, top 484, on every screen that has a band. It never moves vertically.
- It carries, left to right: the mark (6.3) at left 24, top 20; the name at left 160, top 14,
  height 72; a sub-line at left 160, top 94 (max width 372, ellipsis); a counter right-aligned
  24 from the right edge, top 94.
- Sub-line content, first that applies: lamp socket + "Açık" when this channel is on air; the
  current programme title when the guide has one; otherwise empty.
- Counter: position in the list, "2 / 12". In the switcher the counter slot holds the version
  that Tamam opens ("RAW").
- Cues, none of them colour alone: polarity (only light solid), size (152 high against 72 rows),
  weight (800 against 500), the mark block, and position (always on the line).

Plate boxes by column:

| Focused thing | left | width | Content |
|---|---|---|---|
| Channel (live) | 431 | 660 | mark, name 62, sub-line, counter |
| Group (live), category (films) | 108 | 312 | name 38 / 800 at left 24, vertically centred; no mark |
| Version (live) | 1104 | 652 | label 50 / 800 semi-expanded at left 24, top 14; figures 26 / 600 at left 186, 336, 452, top 94; lamp socket before the label line when this version is on air |
| Favourite star (live) | 1432 | 392 | star glyph 40 murekkep at left 24; "Favorilere ekle" or "Favorilerden çıkar" 34 / 800 at left 84 |
| Channel (switcher) | 1288 | 536 | mark, name 50, sub-line, version label. Sticks 88 out of the panel onto the picture |
| Film | tile x - 20 | 244 | see 6.9. top 384, height 398 |

When the plate leaves a column, that column's item on the band becomes "selected": the same
text in `--fildisi`, 38 / 800 (34 / 800 for film categories), on the band, no fill.

### 5.2 Three states, three marks

| State | Mark |
|---|---|
| Focused | the plate |
| Selected, not focused (the group and version of the focused channel, the current nav item, the open tab) | bold fildisi text on the band, or a 4 px fildisi bar under a TV nav item; on the phone, the open tab's filled glyph and 800 fildisi label |
| On air | the lamp: a `--kehribar` disc, always next to the channel name or the word "açık" |

Lamp sizes: 16 px disc in the header chip and the group drum; on the plate a 30 px `--murekkep`
socket with a 16 px disc centred in it, followed by "Açık" (26 / 700). Phone: 20 px socket with a
10 px disc on the plate and the strip, 12 px disc on bands and rows.

### 5.3 Pointer mode (Magic Remote, mouse)

Entered on `cursorStateChange` visible or the first `mousemove` with changed coordinates; left
on any arrow key or when the pointer hides (`cursorStateChange` not visible). The arrow only ends
it while a row plate is up; otherwise it acts from the plate on the line. A nav item the pointer
moved the plate onto counts as a row plate: when pointer mode ends the plate goes back to the screen.

- Drums stop turning under hover. The plate leaves the line and sits on the row under the
  pointer, as a **row plate**: same fill, radius and ink text, centred on the row.
- Row plate sizes: channel row 660 x 96 at left 431 (name 44 / 800 semi-expanded at left 24,
  count or version label 24 / 600 murekkep-2 right 24); group or category row 312 x 96 at left
  108 (name 34 / 800); version row 652 x 80 at left 1104 (label 34 / 800, figures 26 / 600);
  switcher row 536 x 96 at left 1288. Film tile: the film plate (6.9) on that tile.
- The item that was on the band stays there as "selected". There is still exactly one plate.
- Click = Tamam on the row under the pointer: a channel, version or film plays with one click.
  A click on a group or category selects it: that drum jumps so the item is on the band and the
  list next to it reloads. Tamam while a row plate is up is that click. Wheel turns the drum under the pointer by 3 rows, no animation.
- Focus follows `mousemove` only, never `mouseenter`, so content sliding under a still pointer
  does not take focus.
- On leaving pointer mode the drum jumps (no animation) so the last pointed item is on the
  band, and the plate returns to the line.
- No separate hover style exists anywhere on TV.

### 5.4 Keys

| Key | Live | Player, nothing open | Switcher open | Films |
|---|---|---|---|---|
| Yukarı / Aşağı | turn the drum of the focused column | open switcher | turn the channel drum | change row (grid moves, plate stays on the line) |
| Sol / Sağ | move the plate along the band: group, channel, version, star | none | previous / next group | move the plate along the row; Sol from column 1 goes to categories |
| Tamam | group: same as Sağ (plate goes to the channel on the band; on Yurt dışı it opens the country list). Channel: play the remembered version. Version: play it and remember it. Star: toggle favourite | open switcher | on another channel: play. On the channel that is on air: show its versions in the same drum | play |
| Tamam, held 600 ms | toggle favourite | none | toggle favourite | add to / remove from Listem |
| Geri | go to nav row; from nav row, platform back | none (platform back) | close switcher; from versions, back to channels | go to categories |
| 0 to 9 | play favourite number n (1 to 9) | same | same | none |
| Wheel | turn the drum under the pointer | open switcher | turn the drum | change row |

Channel +/- and colour keys are not relied on. Bind keyCodes 33 / 34 to "five rows up / down"
as an optional accelerator. Digit keys are optional: until the remote has sent one digit
keydown in this session, no digits are drawn; after that the first nine rows of Favoriler show
their digit (24, 500, sis) in the glyph gutter at x 96.

Held arrow: after the third repeat event, steps happen every 90 ms with no transition.

## 6. Components

### 6.1 Drum (group list, channel list, version list, category list)

- A drum is a non-wrapping list. The first item can sit on the band with nothing above it; the
  last with nothing below. No seam marks, no wrap.
- Fixed row size per drum: 72 (groups, channels, categories, switcher), 56 (versions).
- Built from two strips and one label: rows above the band, rows below, and the item on the
  band drawn as its own element. Each strip is clipped to its area (above: bottom edge y 476;
  below: top edge y 644; version drum 470 and 650) and holds the visible rows plus one overscan
  row at each end.
- Rows are text only, `--satir`, weight 500. No logos, no boxes, no dividers.
- Edge scrims: one fixed gradient element per drum edge, height 110 (66 for the version drum),
  alpha 0 to .6 of kadran toward the edge (0 to .45 of bant inside the versions block). Its `opacity` is 1 when rows continue past that edge, 0 when
  the list ends there. Rows are never recoloured by distance.
- Group drum order: Bugün, Favoriler, Son izlenenler, then provider groups (10.2). Bugün is pinned
  and always present (section 10.4). Opening the app lands on Favoriler with the plate on its first
  channel; Bugün is one Yukarı away. While Favoriler is empty, the app opens on the first
  group that has channels (Son izlenenler, then the provider groups) with the plate on that group.
  On an empty Favoriler or Son izlenenler, Tamam or Sağ goes on to the first group that has
  channels, with the plate on its channels; hint "[Tamam] kanallar".
- Yurt dışı: Tamam or Sağ on it swaps the group drum for the country list; Geri returns.

### 6.2 Channel row

- Name at x 455, 34 / 72, 500. Right-aligned at x 1067: "{n} sürüm" (24, sis) when the channel
  has more than one version; nothing otherwise.
- The channel that is on air shows a 16 px lamp at x 423 and "açık" in place of the count.
- A parenthetical in the provider name is not part of the name: it moves to the plate sub-line
  ("Atlas Spor 1", sub-line "Yalnız Hafta Sonu").

### 6.3 Channel mark (the no-logo default)

- Block: `--murekkep` on the plate (112 x 112, radius 2), `--bant` in the banner (96 x 96),
  `--murekkep` on the phone plate (72 x 72). Text `--fildisi`, centred.
- Two lines: stem (22 / 24, 700, condensed, margin 12 8 0, one line, ellipsis) over figure.
- Figure = last word of the name when it is a number or a single character (1, 2, D, 7, 100);
  otherwise the first word (Show, Star, TRT, CNN, A). Stem = the rest of the name. A one-word
  name (NTV, ATV, NOW, TV8, Habertürk, 360) has no stem and the figure is centred vertically.
- Figure size by length: 1 to 2 characters 68, 900, expanded; 3 characters 40, 900, expanded;
  4 to 5 characters 34, 800, condensed; 6 or more 26, 800, extra-condensed, cut to 9 characters.
- A provider logo, when present and loaded, is drawn `object-fit:contain` inside the same block
  with 12 padding and replaces both lines. The block never changes size.
- The mark appears only on the plate, in the banner and on the phone plate. List rows have none.

### 6.4 Version rows (there are no version chips)

- Versions are rows of the version drum. The drum sits in the versions block: one `--bant`
  rectangle, left 1104, top 348, 816 x 588 (to the right screen edge), drawn as one shape with the
  band. The block is always present and never changes size, whatever the number of versions.
  It exists so the version rows cannot be read across from the channel rows beside them.
- Row: label at x 1128 (28 / 600, satir), then resolution with frame rate at 1290, codec at
  1440, bitrate at 1556 (26 / 500, satir, tabular).
- Order: measured bitrate, highest first. Versions never opened sort by nominal rank after the
  measured ones they outrank: 4K, UHD, Feed, RAW, 50 fps, FHD, HD, HD yedek, SD, Standart.
- Never opened: the three figure columns are replaced by "Henüz ölçülmedi" at x 1290.
  `resting: true` from the API: "Şu an açılmıyor" at x 1290.
- The remembered version is the one on the band (38 / 800, fildisi) with its figures at 30 in
  fildisi and the star at the end of the band.
- Window: 2 rows above the band, 5 below. A channel with one version shows only the band item.
- Figures come from `GET /api/channels/<id>` `playing` stats, stored per version by the server
  after each play.
- On the Bugün group the versions block holds the focused event's channels instead of versions:
  band label, info word right-aligned at x 1800 ('yayın akışında', 'muhtemelen', 'grup'), rows at
  56, and a note at top 846 (24 / 32, satir). See 10.4.

### 6.5 Header

- Wordmark, nav (Canlı, Filmler, Diziler, Ara, Ayarlar), on-air chip, clock.
- On-air chip, shown on every browse screen while anything is playing in the house:
  16 px lamp, 14 gap, channel name (700, fildisi), then version and place (500, sis):
  "TRT 1 4K açık" on this screen, "TRT 1 telefonda açık" when another device holds the
  connection. Nothing playing: no chip.
- The group that contains the on-air channel shows a 16 px lamp in its glyph gutter.

### 6.6 Picture window (live screen)

Rectangle 380 x 214 at left 1444, top 118, square corners. It has two builds. The layout around
it is the same in both.

- **Card (the default until the device test in section 12 passes).** The rectangle is filled
  `--bant`: the on-air channel's mark (96 x 96, murekkep block, figure 58, stem 22) at left 24,
  top 24; name 44 / 56, 800, semi-expanded, fildisi at left 144, top 24, max width 212 (name
  ladder: 44 semi-expanded, 38 normal, 34 condensed); version 26 / 34, 600, satir at left 144,
  top 84; the current programme title, when the guide has one, 24 / 32, 500, satir at left 24,
  top 150, one line, ellipsis. The browse page stays opaque, the video stays full size at 0, 0
  underneath, and sound continues.
- **Window (behind a build flag).** The single persistent `<video>` element is resized by
  setting `left/top/width/height` to this rectangle; entering the player sets it back to 0, 0,
  1920 x 1080 in one step (a cut, no animation). The browse page must be transparent in exactly
  this rectangle: build the page background from opaque `--kadran` pieces around it, because
  video is composited under the UI plane and any opaque pixel above it hides the picture.
  No border, radius, clip, opacity, transform or overlay on the video element or its ancestors.
  The mock `tv-live.html` shows this build.

### 6.7 Player banner

- Not a plate. No fildisi fill. Smaller than the plate: name 44 against 50.
- Scrim: left 0, top 740, 1376 x 340, the gradient in section 2. If the TV blends translucent
  layers wrongly over video, replace it with an opaque `--kadran` strip, top 824, height 256.
- Content, all `--fildisi` unless noted:
  - Provenance line, left 96, top 838: how and how fast the channel opened.
  - Mark, left 96, top 884, 96 x 96, `--bant` (stem 22, figure 58).
  - Name + version, left 216, top 880, height 56 (version 28 after the name).
  - Facts row, left 216, top 942, height 38: resolution, codec, bitrate (28 between), buffer
    meter, "{n} sn buffer".
  - Now / next, left 216, top 988: time (sis) + title; next programme in satir, 40 after. Shown
    only when the guide has data.
- Buffer meter: 8 bars, each 8 x 24 with 4 between, fildisi. One bar per second of buffered
  video, at most 8; unlit bars at opacity .28. Updated at most once per second, no animation.
- Timing: shown alone for 4 s after every channel change (remote, voice, phone). With the
  switcher open it stays until the switcher closes.

### 6.8 Quick switcher

- Opaque panel: left 1376, top 0, 544 x 1080, `--kadran`. Band inside it: left 1376, top 500,
  544 x 120.
- Header, left 1424, top 54, width 400: current group centred (30, 700, fildisi); previous
  group left and next group right (24, 500, sis, max width 118, ellipsis) each with a 9 px
  triangle pointing outward. Sol / Sağ changes group and keeps the switcher open.
- Rows: left 1424, width 400, 34 / 72. Right-aligned: the version Tamam will open (24, sis),
  only for channels with more than one version. Window: 5 rows above the band, 4 below. Scrim
  under the last row: left 1376, top 844, 544 x 96.
- Plate: left 1288, 536 x 152. Sub-line "Açık" with the lamp when the focused channel is the
  one on air.
- Hints, left 1424, top 964: "Tamam sürümler" on the on-air channel (only "Geri kapat" when it
  has one version), "Tamam aç" on any other, then "Geri kapat".
- Versions view (Tamam on the on-air channel): the same drum shows that channel's versions,
  highest bitrate first; header shows the channel name alone; each row has resolution at left
  150 and bitrate right-aligned (24, sis); hints "Tamam aç", "Geri kanallar".
- Opens on Tamam, Yukarı or Aşağı. Closes on Geri or after 6 s without a key, wheel, click or
  pointer movement over it.

### 6.9 Poster tile and film plate

- Tile: 204 x 306, radius 2, poster only, no caption. Column pitch 233 (first column x 455,
  6 columns). Row pitch 388. The focused row is always at top 407, so it is centred on the band;
  rows above it are clipped at y 384 and not shown.
- Missing artwork: a typographic poster with the film title set on a flat or two-colour field
  (the stand-ins in `tv-films.html`). A tile is never blank.
- Film plate: 244 x 398 at (tile x - 20, 384). Poster 216 x 324 at inset 14 (the whole poster,
  never cropped). Under it at top 348: year and running time, 26 / 34, 700, murekkep, 16 between.
  9 px of background stays visible between the plate and each neighbour.
- Headline for the focused film, fixed position: title left 455, top 122 (56 / 68, one line,
  ellipsis, max width 1180); facts left 455, top 196 (genre, "4K" when it is, language; 28
  between); plot left 455, top 236, width 960, two lines, clamped with an ellipsis; hints left
  455, top 320; counter "2 / 312" right-aligned to 1824, top 140 (24, sis).
- Bottom scrim over the next row: left 431, top 940, 1489 x 140.
- Category drum: as 6.1, at x 132; order Kaldığın yerden, Listem, Yeni eklenenler, then genres.

### 6.10 Hint row and key cap

- Key cap: inline block, height 38, padding 0 10, border 2 px `--sis`, radius 4, text 22 / 700
  fildisi. 10 after the cap, then the action in 24 / 500 sis. 28 between hints.
- A cap names the key in Turkish: Tamam, Geri, Sol, Sağ, Uzun bas. Never "OK".
- At most three hints per screen. Hints describe only what the focused element does.

### 6.11 Buttons (phone, desktop)

| Kind | Spec |
|---|---|
| Solid on plate | height 44, padding 0 16, radius 4, fill murekkep, text fildisi 16 / 700 |
| Outline on plate | same box, 2 px murekkep border, text murekkep |
| Outline on kadran ("TV'de aç") | height 44, padding 0 14, radius 4, 2 px fildisi border, text fildisi 15 / 700 |
| Setup submit | height 84, padding 0 34, radius 4, fill murekkep, text fildisi 24 / 700 |
| Transport key | 70 x 56, fill bant, radius 4, icon 26 fildisi, label 15 / 18 under it; pairs share an edge with 2 between and squared inner corners |
| Strip key | 44 x 44 on the fildisi strip: a bare 22 glyph in murekkep (×, Sürdür, Duraklat), or a murekkep-filled zap key with a fildisi glyph |

Minimum touch target 44 x 44. A button label is the action ("Telefona al", "Kanalları yükle").
Keyboard focus on phone and desktop: `outline:3px solid` in the button's text colour, offset 3.
TV has no buttons: everything actionable is a row, a tile or the star.

### 6.12 Text field

- Setup: the field is the plate. Form 112 high, fildisi, radius 6, padding 0 14 0 28, sitting on
  a full-width bant line that is 84 high (14 shorter on each side). Input text 25 / 40, 500,
  murekkep; placeholder murekkep-2; no inner border, no focus ring on the input.
- After a paste the page keeps the real link in memory and shows the two account segments of
  the path as eight bullets each: `http://host/playlist/••••••••/••••••••/m3u_plus?output=ts`.
- Phone search: height 52, fill bant, radius 4, padding 0 4 0 16, search glyph 22 fildisi, text
  18 / 600 fildisi, placeholder 'Takım, kanal, film ya da dizi ara' in satir, clear glyph 22 sis
  (44 x 44 target). Focused: a 2 px fildisi inset edge. Sticky at the top of Kanallar, 54 from the
  top.
- TV search (Ara) uses the system keyboard; the field is a plate on the band, left 431, width
  1393, text 50 / 800 semi-expanded.

### 6.13 Toast

- TV: opaque bar, fill `--bant`, radius 4, height 72, padding 0 28, text 28 / 72, 600, fildisi,
  one line, max width 1100, ellipsis. Optional 16 px lamp before the text when the message is
  about what is on air.
- Position: browse screens left 455, top 954; player left 96, top 54. Drawn above scrims.
- One toast at a time; a new one replaces the old one. Shown 4 s.
- Phone: left 12, right 12, 10 above the tab bar (10 above the on-air strip when it shows; home +
  150 above the bottom in the player), at least 48 high, fill bant, 1 px satir edge, radius 4, text
  15 / 20, 600, up to two lines.
- Never used for errors that need a decision; those are a full row on the band with a hint.

### 6.14 Phone parts

- **Tab bar**: bottom 0, height 98 (64 tabs + 34 home area), fill murekkep, no rule, no bar.
  Tabs Bugün, Kanallar, Filmler, Diziler. Glyph 28 over a 15 / 18 label. The open tab has a
  filled glyph and an 800 fildisi label.
- **On-air strip**: left 8, right 8, 8 above the tab bar, 88 high, radius 6, fildisi, on an
  opaque kadran bed. The picture (the page's video) is 128 x 72 at 8 inside. Elsewhere, a 72
  mark. Two content lines and the where line. × (here) or the zap pair (on the TV). A tap opens
  the player (here) or the Kumanda layer (elsewhere).
- **Live band**: full width, bant, 160 high: top line, two sides with scores, foot with the
  channel words and the actions.
- **Result and channel row**: at least 64 high, 1 px bant rule, name and sub on the left, the
  action on the right. The row that is on air shows the lamp and "Telefonda açık" / "TV'de açık"
  where the button would be. A tap on the name plays on the phone.
- **Kumanda layer**: the plate (left 12, right 12, top 110, 234 high) on a bant band, then now /
  next, "Diğer maçlar", and the transport.
- **Transport**: fixed at the bottom of the player and the Kumanda layer. A channel: [Önceki |
  Sonraki] Durdur [Tam ekran]. A film: [10 sn geri | 10 sn ileri] Durdur [Duraklat | Tam ekran].
  Kumanda layer: [Önceki | Sonraki] Durdur [Yenile]. Keys that cannot act sit at .4 and are
  inert.

## 7. Motion

Only `transform` and `opacity` change over time. Easing tokens:
`--ease-out: cubic-bezier(.2,0,0,1)`, `--ease-in: cubic-bezier(.4,0,1,1)`.

| Event | Motion |
|---|---|
| Drum step | both strips `translateY(∓72px)` (56 for versions), 140 ms, ease-out. The band label: old `opacity` 1 to 0 and new 0 to 1, 100 ms, linear. Nothing else moves |
| Plate changes column (live) | two pre-sized plates: old `opacity` 1 to 0, new 0 to 1, 100 ms, linear. No width or position animation |
| Plate changes column (films) | `translateX(±233px)`, 120 ms, ease-out. Poster and facts swap at the start |
| Film row change | grid `translateY(∓388px)`, 160 ms, ease-out; headline text swaps with no animation |
| Tamam (the "bam") | plate `scale(1)` to `.97` to `1`, 90 ms total, then the picture cuts in. No fade |
| Banner | in: `opacity` 0 to 1 and `translateY(16px)` to 0, 160 ms, ease-out. Out: `opacity` to 0, 200 ms, ease-in |
| Switcher | in: panel and plate `translateX(544px)` to 0, 160 ms, ease-out. Out: 120 ms, ease-in |
| Toast | in: `opacity` 0 to 1, `translateY(12px)` to 0, 160 ms. Out: `opacity` to 0, 200 ms |
| Scrim on / off | `opacity`, 100 ms |
| Held key, wheel, pointer | no transitions |

- Never scale or animate text size. The item on the band is a separate, pre-sized element.
- Nothing loops while video plays. No spinners: waiting is shown by the buffer meter and by the
  words "Açılıyor" in the banner provenance line.
- No entrance animations on screen load. No hover transitions.
- Phone and desktop honour `prefers-reduced-motion: reduce` by setting all durations to 0.
- `will-change` only on the two strips of the drum being turned, removed when it stops.

## 8. Phone and desktop

- The tokens, the family and the radii are the same. What changes is the meaning of the plate:
  touch has no focus, so the plate marks the one thing playing in the house. On the phone that
  plate is the on-air strip above the tab bar, and it grows into the player or the Kumanda layer.
- Phone layout, top to bottom: status area, header (wordmark, Ayarlar), page, on-air strip,
  tab bar. The app opens on Bugün. Controls used during a match (strip, tab bar, transport) sit
  in the bottom 200 px.
- Nothing playing: no strip, and the page runs down to the tab bar.
- Playing on this phone: the strip holds the picture; the player's where line reads "{kanal}
  {sürüm}, bu telefonda açık" and its first button is "TV'ye gönder". No rule sentence: the
  question sheet asks only when a tap would cut another screen.
- Phone lists (Kanallar, Filmler) are normal scrolling lists with the same row type sizes; no
  drums on touch.
- Desktop window, 1100 wide or more: the TV stage, scaled uniformly to fit the window and
  letterboxed on `--kadran`; arrow keys act as the D-pad, Enter as Tamam, Esc as Geri; the mouse
  uses pointer mode (5.3). Under 1100 wide: the phone layout, max width 480, centred.
- Setup page: a normal document, max width 1280, padding 56 96; the field is the plate on a
  full-width band. Under 760 wide the field and button stack.
- Radii: plate 4 on TV, 6 on phone and setup; controls 4; mark and posters 2. Nothing else is rounded.

## 9. Copy (Turkish, as shipped)

Sentence case. `{}` marks a value. `[ ]` marks a key cap (6.10); the brackets are not shown.

### TV, shared

| Where | Text |
|---|---|
| Nav (five items) | Canlı, Filmler, Diziler, Ara, Ayarlar |
| On-air chip, this screen | {kanal} {sürüm} açık |
| On-air chip, other device | {kanal} telefonda açık |
| Counter | {sıra} / {toplam} |
| Key caps | Tamam, Geri, Sol, Sağ, Uzun bas |

### TV live

| Where | Text |
|---|---|
| Pinned groups | Bugün, Favoriler, Son izlenenler |
| Row count | {n} sürüm |
| Version labels | 4K, UHD, UHD 50 fps, Feed 10k, RAW, 50 fps, FHD, HD, HD yedek, SD, Standart |
| Bitrate unit | Mbit/sn |
| Version never opened | Henüz ölçülmedi |
| Version resting | Şu an açılmıyor |
| Hints, channel focused | [Tamam] aç, [Uzun bas] favorilere ekle, [Sağ] sürümler |
| Hints, version focused | [Tamam] aç, [Sol] kanallar |
| Star plate | Favorilere ekle / Favorilerden çıkar |
| Star `aria-label` | Favorilerde değil / Favorilerde |
| Favoriler empty | Henüz favori yok. Bir kanalın üstünde Tamam'a uzun bas. |
| Son izlenenler empty | Henüz bir şey izlenmedi. |
| Hints, Favoriler or Son izlenenler empty | [Tamam] kanallar |
| Folded foreign groups | Yurt dışı |
| Event row figures | {dakika}'   {skor} / devre arası   {skor} / tur {n} / {toplam} / {n}. çeyrek   {skor} / {saat} / gece {saat} / yarın {saat} / başlangıç {saat} |
| Channel info word | yayın akışında / muhtemelen / grup |
| Unknown channel on the band | Kanal belli değil |
| Channel plate sub | Yayın akışında bu maç var / Muhtemelen burada, yayın akışı boş / Spor grubu, kanallarına bak |
| Hints on Bugün | [Tamam] {kanal} aç / [Tamam] görüntüye dön / [Tamam] kanal seç / [Tamam] spor grupları |

### TV player

| Where | Text |
|---|---|
| Provenance, voice | Sesli komutla açıldı, {s} saniyede |
| Provenance, phone | Telefondan açıldı, {s} saniyede |
| Provenance, computer or iPad | Bilgisayardan açıldı, {s} saniyede (an iPad: "iPad'den açıldı") |
| Provenance, remote | {s} saniyede açıldı |
| Provenance, while opening | Açılıyor |
| Buffer | {n} sn buffer |
| Buffer refilling | Buffer doluyor |
| Plate sub-line | Açık |
| Hints, on-air channel | [Tamam] sürümler, [Geri] kapat (one version: [Geri] kapat) |
| Hints, other channel | [Tamam] aç, [Geri] kapat |
| Hints, versions view | [Tamam] aç, [Geri] kanallar |
| Desktop stage, a film or episode this browser cannot open | Bu film yalnızca televizyonda açılır / Bu bölüm yalnızca televizyonda açılır |

### TV films

| Where | Text |
|---|---|
| Pinned categories | Kaldığın yerden, Listem, Yeni eklenenler |
| Genres | Yerli filmler, Aksiyon, Komedi, Dram, Bilim kurgu, Gerilim, Korku, Animasyon, Aile, Belgesel, 4K filmler |
| Running time | {s} sa {d} dk |
| Language fact | Türkçe / Altyazılı |
| Hints | [Tamam] izle, [Uzun bas] listeme ekle (on a film already in the list: [Uzun bas] listemden çıkar) |

### Phone

| Where | Text |
|---|---|
| Tabs (four) | Bugün, Kanallar, Filmler, Diziler |
| Header button `aria-label` | Ayarlar |
| Where line | Televizyonda açık / Bu telefonda açık (a named television, and every other phone or computer, by its name: {ad} ekranında açık, "Telefon ekranında açık") |
| Strip where line | Telefonda açık / Televizyonda açık / {ad} ekranında açık / Duraklatıldı / TV'ye geçiyor / Buffer doluyor / Yeniden bağlanıyor / Küçük pencerede (on a ladder of its own: normal, condensed, then "TV'de açık" or extra-condensed) |
| Strip, failed | Bu kanal şu an / açılmıyor |
| Strip `aria-label` | Görüntüyü büyüt (on air here) / Kumandayı aç (elsewhere) / Durdur / Önceki kanal / Sonraki kanal |
| Rule sentences | removed, also on the film and series pages and the Hold page. The question sheet, for every start here that would end another screen's stream (a band, a found match, a channel row, a version, a film, an episode): "Tek bağlantımız var. Telefonda açarsan televizyondaki {maç} kapanır." (another phone or computer, or a named screen, by its name: "{ad} ekranındaki", as the strip says it) |
| Question sheet choices | Telefonda aç, "{kanal}, televizyon kapanır" (another screen: "{kanal}, {yer}ki yayın kapanır") / Televizyonda aç, "Televizyonda {kanal} açılır" / Vazgeç |
| Television off sheet | Televizyon kapalı görünüyor / Televizyonu açıp Bam'ı başlatınca {maç} orada açılır. O ana kadar bu telefonda sürer. / Televizyonu bekle / Vazgeç |
| Buttons on the Kumanda plate | "Telefona al" and "Sürüm: {sürüm}" |
| Plate, a film on another screen this device cannot open (no "Telefona al") | Bu film telefonda açılmıyor; {yer} izleniyor. (an episode: "Bu bölüm"; on a computer: "bilgisayarda"; on an iPad: "iPad'de"; {yer}: "televizyonda", "Salon TV ekranında") |
| Nothing playing (player) | Şu an açık yayın yok, button "Bugün'e dön" |
| Leaving the player | Küçült |
| Bugün sections | Şimdi canlı, Az sonra, Daha sonra, Yarın, Bitenler, Favoriler |
| Channel words | {kanal} / Muhtemelen {a} ya da {b} / Kanal belli değil / Seçtiğin kanal |
| Band actions | Telefonda aç, TV'de aç, Kanal seç, Açılıyor |
| Band state | {dakika}' / Devre arası / {n}. çeyrek {saat} / Tur {n} / {toplam} / Q1, Q2, Q3 / {n}. set / {saat} / Başlangıç {saat} |
| Time-led row sub | {lig}, {kanal} / {lig}, muhtemelen {a} ya da {b} / {lig}, kanal belli değil / {lig}, bitti. Tekrarı {saat}, {kanal}. |
| Night row | gece |
| Empty day | Bugün maç yok / İlk maç yarın, saat {saat}. Favorilerin aşağıda. ("Favorilerin aşağıda." only when there are favourites) |
| Score source down | Skorlar şu an gelmiyor / Yayın akışındaki maçlar skorsuz görünüyor. Akışta olmayan maçlar skorlar gelince geri gelir. / Son skor: {saat}. Yeniden deneniyor. (the foot line only once a score service has answered and stops; while the matches it listed are still in hand the middle line is "Maçlar skorsuz görünüyor.") |
| No score service | no band: none is on, so nothing is down; a live band's state "Başlangıç {saat}", no score column; source line "Maç saatleri ve kanallar sağlayıcının yayın akışından gelir." |
| Source line | Maç saatleri ve kanallar sağlayıcının yayın akışından, skorlar skor servisinden gelir. Son skor {saat}. (with a score service; "Son skor" once it has answered) |
| Likely channels of one family | muhtemelen {kanal} ya da {aile} {ilk}–{son} ("muhtemelen Zirve Spor ya da Zirve Spor Plus 1–8": three or more channels that differ only by their number are said as one) |
| Bugün foot lines | {the guide's own error sentence} / Bu kanal listesinin yayın akışı yok; maçlar burada görünmez. / Bugünün maçları şu an alınamadı. Birazdan yeniden denenir. |
| Kanal seç, likely | Bu maç yayın akışında yok. Yayın hakkı {hak sahibi} kanallarında, muhtemelen bu ikisinden birinde. ({hak sahibi}: the words the channels' names share, else "{a} ve {b}"; one channel: "… kanalında, muhtemelen orada."; three: "bunlardan birinde") / pick sub "Yayın akışı boş" (the household's pick: "Seçtiğin kanal") / Seçtiğin kanal bu maç için hatırlanır. / Kapat |
| Kanal seç, unknown | Bu maçın kanalı belli değil: yayın akışında yok, yayın hakkı da listedeki bir kanalda görünmüyor. Yayın akışı şu an boş olan spor kanalları: (none: "… Bir spor grubuna bakabilirsin.") / Spor gruplarına bak |
| Search placeholder | Takım, kanal, film ya da dizi ara |
| Search clear `aria-label` | Aramayı temizle |
| Search result sections | Maçlar, Kanallar, Filmler, Diziler |
| Result sub | {n} sürüm / Tek sürüm |
| Result action | TV'de aç |
| Row that is on air | Telefonda açık / TV'de açık |
| Row chevron `aria-label` | Sürümler ve favori |
| Kanallar hint | Ada dokunursan bu telefonda açılır. |
| Search hint | Ada dokunursan bu telefonda açılır. "TV'de aç" televizyona yollar. |
| No results | "{sorgu}" için sonuç yok |
| Player status | {s} saniyede açıldı / {n} sn buffer / a film: Kaldığın yerden açıldı, {s} saniyede |
| Player buttons | TV'ye gönder, Sürüm: {sürüm} (one version: Yenile) |
| Favourite star `aria-label` | Favorilerde / Favorilerde değil |
| Versions sheet | Yenile, "Aynı sürümü yeniden açar" / Açık / Kapat |
| Transport | Önceki, Sonraki, Durdur, Tam ekran (film: 10 sn geri, 10 sn ileri, Duraklat or Sürdür; Kumanda layer: Önceki, Sonraki, Durdur, Yenile) |
| Kumanda layer | the match line "{ev sahibi} – {deplasman}" (with a score "{ev sahibi} {skor}–{skor} {deplasman}", the minute at the right) / Diğer maçlar, rows "{maç}" over "{lig}, {kanal}" with TV'de aç or Kanal seç. Önceki and Sonraki rest for another phone or computer whose channel was not opened from a group |
| Ayarlar, buffer | Buffer / {n} sn / Buffer'ı azalt / Buffer'ı artır / Canlı yayın en yeni görüntünün {n} saniye gerisinden başlar. Uzun buffer takılmayı azaltır ama yayını geciktirir. Bir sonraki açılışta geçerli olur. |

### Setup

| Where | Text |
|---|---|
| Heading | Kanal listenin bağlantısını yapıştır |
| Field `aria-label` / placeholder | Kanal listesi bağlantısı / http://… |
| Button | Kanalları yükle |
| Button while loading | Yükleniyor |
| Body | Bam bağlantıyı evdeki sunucuda saklar, kanalları indirir ve aynı kanalın HD, 4K, RAW gibi sürümlerini tek kanalda toplar. Bir dakikadan kısa sürer; bitince kanalların televizyonda ve telefonda hazır olur. |
| Note | Bağlantıdaki kullanıcı adı ve parola ekranda gizlenir. |
| Progress (replaces body) | {yayın} yayın bulundu, {kanal} kanalda toplandı. |
| Done | Hazır. {kanal} kanal, {film} film, {dizi} dizi. |
| Refused link | the server's own sentence from the 422 answer, shown where the body is |

### Toasts and messages

| Event | Text |
|---|---|
| Favourite added / removed | {kanal} favorilere eklendi / {kanal} favorilerden çıkarıldı |
| Film list added / removed | {film} listeme eklendi / {film} listemden çıkarıldı |
| Preferred version dead, another opened | {istenen} açılmadı, {açılan} açıldı |
| Phone took the stream (on TV; also when "Telefona al" stops the TV once the phone shows the picture) | Yayın telefona alındı |
| TV took the stream (on phone) | Yayın televizyona geçti |
| Another screen took the stream (on phone) | {ad} başka ekranda açıldı |
| × in the strip on a channel / on a film | {kanal} kapatıldı / {film} durdu, kaldığın yer saklandı |
| TV'de aç, a stream not playing here | {maç} televizyonda açılıyor |
| TV'de aç, the stream playing here | {maç} televizyonda açılıyor. Görüntü gelince telefonda kapanır. |
| TV'de aç, another stream while this phone plays | {maç} televizyonda açılıyor. Görüntü gelince telefondaki {kanal} kapanır. ({maç}: the match the channel shows, else the channel; {kanal} without its version label) |
| Televizyonu bekle | Televizyon açılınca maç oraya geçer. (a channel with no match, or a film: "yayın") |
| TV'de aç while the television is off and nothing plays here | Televizyon kapalı görünüyor. Bam'ı açınca kendiliğinden başlar. |
| Buffer changed | Buffer {n} saniye oldu |
| Stream dropped, retrying | Yayın koptu, yeniden bağlanıyor |
| Channel dead | Bu kanal şu an açılmıyor |
| Server unreachable (full row on the band, hint "Tamam yeniden dene") | Sunucuya ulaşılamıyor |

Vocabulary: a channel is "açık", never "oynuyor". The centre key is "Tamam". Versions are
"sürüm". The living-room device is "televizyon" in sentences and "TV" only inside "TV'de aç",
"TV'de açık", "TV'ye gönder". 'yayın akışı', never 'rehber'; 'muhtemelen', never 'olabilir';
'buffer', never 'tampon'.

## 10. Data rules the screens depend on

### 10.1 Names

- One channel, one row. Version words leave the name and become the version label:
  `SD`→SD, `HD`→HD, `HD -2`→HD yedek, `FHD` and `FHD [-hevc-]`→FHD, `UHD`→UHD, `4K`→4K,
  `50 FPS`→50 fps, `UHD 50 FPS`→UHD 50 fps, `(10k) FEED`→Feed 10k, `RAW` and `RAW KUTU`→RAW,
  empty label→Standart.
- Casing, per word, first rule that applies: (1) a word in the correction table, matched when
  written in capitals, is replaced: CANLI→Canlı, MAC→Maç, MAX→Max, TURK→Türk, ULKE→Ülke,
  SOZCU→Sözcü, YILDIZ→Yıldız, COCUK→Çocuk, MUZIK→Müzik, DUNYA→Dünya, HABERTURK→Habertürk;
  (2) a word of 4 or more letters written entirely in capitals, with no digit, is capitalised
  with ASCII lower-casing (SHOW→Show, KANAL→Kanal, LEAGUE→League); (3) everything else stays as
  written (TV, TRT, ATV, NOW, A2, TV8.5, BeIN). A misspelt word stays misspelt: the rules calm
  capitals, they correct no spelling beyond the table.
- A trailing parenthetical that is not a version word leaves the name and is shown, as written,
  in the plate sub-line: `ATLAS SPOR 1 (Yalnız Hafta Sonu)` → "Atlas Spor 1" + "Yalnız Hafta Sonu".
- Prefixes `YEREL | ` and `TR: ` / `TR : ` and the small-caps tag `ʜᴅ` are dropped.
- Entries named `DUYURU` or ending in `INFO` are provider notices and are not listed.

### 10.2 Groups

Each provider group becomes one drum entry, in the order its channels first appear. An example:

| Provider group | Shown as |
|---|---|
| (pinned) | Favoriler, Son izlenenler |
| ULUSAL KANALLAR | Ulusal kanallar |
| 4K VE RAW | not shown as a group: its channels are all in Ulusal kanallar already (rule below) |
| Haber Kanalları | Haber kanalları |
| Spor Paketi | Spor Paketi |
| Belgesel Kanalları | Belgesel kanalları |
| Çocuk Kanalları | Çocuk kanalları |
| a name in the display table (`GROUP_NAMES` in server/src/catalog/display.ts) | the table's name |
| every group named `XX:` or `XXX:` | one entry, Yurt dışı, opening a list of countries (Almanya, Hollanda, Fransa, İngiltere, ...) |
| a group named as adult (`+18`, `ADULT`, ...; `hidden: true`) | not shown unless `showHidden` is on; then last, as "Yetişkin" |

Rule behind the 4K VE RAW row: entries of one channel name are versions of one channel, whichever
group they come in, and a channel belongs to every group it has an entry in. A group none of whose
channels is new (every one already appeared in an earlier group, as when a group holds only the
RAW and 4K versions of the national channels) is not listed. A group with even one channel of its
own is listed.

### 10.3 Guide

Providers often send "now" for only a small share of channels. It appears only as the plate
sub-line and the banner's last row. No guide grid, no empty placeholder when there is no data.
The guide also decides a match's channel: an entry on a channel that overlaps the start time and
names both sides makes that channel certain (10.4).

### 10.4 Bugün

Events come from the score service's fixtures, made certain by the guide or likely by the rights
table (`GET /api/today`). The day runs 06:00 to 06:00 Istanbul time. A household's channel choice
is stored per event on the server and shown on every screen. Without the score service only
guide-matched events are listed, with no scores. No guide grid, no empty score slot.

## 11. Never do

1. Never animate anything except `transform` and `opacity`.
2. Never use `filter`, `backdrop-filter`, `mix-blend-mode`, `box-shadow`, `text-shadow`,
   `mask` or `clip-path` on TV.
3. Never draw a second fildisi-filled rectangle on a TV screen, and never a glow, ring or
   outline as focus.
4. Never move the plate vertically in D-pad mode, and never wrap a list.
5. Never recolour or fade rows by distance; use the fixed edge scrims.
6. Never use kehribar for anything but "on air", and never show it without a name or "açık".
7. Never show one row per provider stream: one channel, versions in the version drum.
8. Never draw a guide grid, a logo wall, cards with shadows, pills or chips.
9. Never put translucent panels over video; only the banner scrim, with its opaque fallback.
10. Never transform, round, clip, fade or border the `<video>` element or its ancestors, and
    never create a second media element. The only geometry changes allowed are position and size
    set by body classes: the phone player (upright, full) and the phone on-air strip (128 x 72),
    and on TV the picture-window rectangle in 6.6, behind its flag.
11. Never use flex or grid `gap`, CSS grid, `inset`, `aspect-ratio`, `:focus-visible`, `:is()`,
    `clamp()`, CSS nesting, `font-stretch` or variable fonts in TV CSS (Chromium 53 floor).
12. Never change a list item's size on focus; rows and tiles are fixed, the plate is an overlay.
13. Never exceed 400 DOM elements on a TV screen (the mocks use 105, 74 and 88).
14. Never write "OK", "oynuyor", "Mbit/s", an all-caps label or a middle-dot-joined meta string
    in the interface. Do not translate a term people already say: buffer, PiP, AirPlay, 4K, HD,
    RAW and canlı stay as they are, and 'tampon' is not used. Any other English label is still
    not allowed.
15. Never show the playlist link, user name or password after it is entered.
16. Never crop the focused poster or cover a neighbour's artwork with the plate.

## 12. Specified here but not drawn or not tested

This list was written before the app first ran on a television. It has since run on one LG set
(install through Developer Mode, playback, a voice-style play request, the server launching the
closed app), but the items below were not re-checked one by one, so they stay open until someone
does.

- Nothing has run on the LG television. Check there first: whole-strip drum movement at 60
  fps; the banner scrim's blending over live video (fallback in 6.7); the picture window
  build (6.6): resizing the video must not gap, blank, or start the screensaver. Until that
  passes, ship the card build.
- Drawn only in D-pad mode with a channel or film focused. Not drawn: the plate on a group, on
  a version, on the star; pointer mode and its row plates; the switcher's versions view; toasts;
  empty and error states; Filmler and Diziler, which this round did not redraw (only their rows
  and the strip over them); the picture-window card.
- The name ladder was rendered for the live plate only (the 30-character name above). The switcher and
  card ladders are computed, not rendered.
- Digit keys (keyCodes 48 to 57) are unconfirmed on the LG remote; the feature stays hidden
  until a digit arrives.
- The television pairing step (QR code or short code on the band) has no design yet.
- "LG Smart UI" as the webOS fallback family name needs to be confirmed on the device.
- Poster tiles have no title under them. If real artwork proves unreadable from the sofa, add a
  one-line title (26 / 32, 600, satir) under each tile and raise the row pitch from 388 to 432.
- Nothing of the phone's on-air strip has run on an iPhone. Test there first:
  - moving the playing `<video>` between the player (390 x 219) and the strip (128 x 72) by body
    class, with no rebuffer, no black frame and no autoplay block;
  - a fixed 128 x 72 video staying decoded while the page scrolls under it;
  - the system PiP key and whether `autopictureinpicture` works in a Home Screen app;
  - the return from the background through the existing `visibilitychange` revive.
- The keyboard leaves the strip behind it. Riding the strip above the keyboard through
  `visualViewport` was rejected for now (jitter risk with a fixed video). Try it only after the
  basic strip passes.
- Not drawn:
  - the strip for a channel without a match, for a channel on the television, for another phone,
    and in the buffering, dropped and failed states (the film on the television and system PiP
    are drawn);
  - a rights holder that is not a channel in the list (an NBA game on Prime Video only): the
    channel words read "{hak sahibi}, kanal listende yok" ("Prime Video, kanal listende yok", no
    suffix after a value), and the band has no button;
  - the fixtures-held variant of the score-source-down state;
  - the Bugün group on the TV during pointer mode.
- The TV's Bugün group (SPEC 10) is not built yet: the television and the desktop stage still open
  on Favoriler. Sections 6.1 and 9 describe it as it will be; it is drawn in Chrome at 1920 x 1080
  only, not on the LG set.
- At 320 wide a band with a chosen channel grows from 160 to 196 high: the channel words take two
  lines beside its two buttons. That is the narrow-screen fallback; nothing is cut.
- Search by a team's short name (SPEC 5) is not built: an alias table names real clubs, which the
  repository may not hold. Aliases need to come from the data folder or the
  server, as the owner decides.
- Things the phone cannot reach by a tap:
  - while this phone and the television play the same channel, the strip opens the player, not
    the television's Kumanda layer (SPEC 6.4 opens the layer only while another screen has the
    stream); the television's keys are a tap away once this phone stops;
  - the Kumanda layer's band "{X} hazır. Televizyon kapalı görünüyor…" for a start that waits for
    the television while nothing plays (SPEC 2.3: no strip when nothing is on air); the toast says
    it, and /kumanda shows the band.
- A household channel choice can be replaced, not taken back (SPEC 4.7 gives it no words).
- Turkish suffixes after a value ({kanal}'e, {saat}'de) depend on how the value is spoken. The
  copy here is written so it needs none ("Televizyonda {kanal} açılır", "Başlangıç {saat}",
  "{hak sahibi} kanallarında"). Keep it that way, or add a suffix helper first.
