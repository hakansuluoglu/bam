# Bam, studio A: "Levha" (the plate)

## The idea

In a match broadcast the scoreboard bug is the one graphic that never asks to be read twice: a
number block, a name plate, a small status block, opaque, hard-edged, always in the same place.
Bam takes that object and makes it the whole interaction model.

- **The focused thing is a bug.** Whatever the remote is on turns into a three-segment chalk-white
  plate: `[number][name][version]`. It is bigger, heavier and light-on-dark inverted, so it reads
  in greyscale and from 3 metres. There is exactly one on screen.
- **One yellow thing in the house.** The provider gives one connection, so only one screen can
  play. Yellow ("sarı kart") is reserved for that single fact: the number segment of the channel
  that is on air is yellow, on whichever device you look at. White says where you are, yellow says
  where the stream is. Nothing else in the product is yellow.
- **The number is the mark.** Provider logos are missing or ugly, so the channel's identity is its
  number plus its name set large. Favourites take 1 to 9, which are the digit keys on the LG
  remote: press 1, beIN Spor 1 opens. A logo, when a decent one exists, goes into a bonus slot.

Opaque slabs, hard edges and transform-only movement are also exactly what a TV browser can do
well, so the look and the measured limits agree instead of fighting.

## Palette

| Name | Hex | Role |
|---|---|---|
| Gece moru | `#1C1338` | Base surface on every device. A real violet, not a tinted black. |
| Tribün | `#2B1F57` | Raised opaque panels (versions panel, tiles, phone cards). |
| Tebeşir | `#F4F0E6` | Text, and the focus plate. |
| Sarı kart | `#FFD60A` | On air: where the single connection is playing. Nothing else. |
| Lila | `#BDB3E0` | Secondary text, counts, hints. |
| Mürekkep | `#150E2B` | Text on chalk and on yellow. |

One derived tone, Çizgi `#47397F`, for rules and inactive blocks.

Why violet: the picture behind the overlay is grass most evenings, and violet is the opposite of
pitch green, which is why broadcasters put it over football. It also stays clear of Turkish club
pairs (yellow with navy, yellow with red, claret with blue), which a football household would read
as taking a side. No red at all: there is no "live" badge because everything here is live.

## Type

One family, two widths: **Archivo** (variable, OFL, full Turkish set). The product bundles
Archivo variable (wdth 62 to 125, wght 400 to 900) as a single woff2; no other font ships.

| Role | Setting | TV size | Phone size |
|---|---|---|---|
| Channel names, numbers, film titles ("dar") | width 68, weight 800 (700 unfocused) | 38 list, 46 focused, 84 banner | 22 to 30 |
| Numbers in blocks | width 62, weight 800, tabular | 34 to 96 | 22 to 34 |
| Sentences, group names, hints ("düz") | width 100, weight 500 to 700 | 28 body, 24 secondary (floor 22) | 16, 14 |

Condensed is functional here: real names such as "NBA League Pass 1 (maç saati açık)" must fit one
fixed-height row at a size readable from the sofa. Sentence case everywhere; group and channel
names from the provider are tidied (TRT SPOR becomes TRT Spor), quality suffixes are stripped and
become versions ("RAW KUTU" is shown as "RAW").

Fallback when the network is blocked: `Avenir Next Condensed` (Bold, aliased through a local
`@font-face` with size-adjust so fixed rows do not break) for the condensed role and `Avenir Next`
for sentences, then `Arial Narrow` / `Helvetica Neue`.

## The three states (TV)

| State | Treatment | How many |
|---|---|---|
| Focused | Chalk plate in segments, scale 1.08, weight 800, ink text | Exactly one |
| Selected, not focused (open group, remembered version, current section) | Chalk text, weight 700, a solid chalk bar beside it | One per list |
| On air | Number segment is yellow | One in the house |
| Rest | Chalk or lilac text on violet | |

D-pad on the live screen: up/down moves through channels, left goes to groups, right goes into the
versions of the focused channel. OK on a channel plays the version remembered for it (shown in the
plate's last segment); OK on a version plays that one and remembers it.

Motion (not visible in stills): only transform and opacity. Focus lands in 110 ms with a
decelerating curve and no overshoot, the old plate lets go in 70 ms. The channel banner comes up
24 px with opacity in 140 ms and leaves after 4 s. Nothing moves unless the remote did something.
With reduced motion everything is a cut.

## Layout

All TV content sits inside x 96 to 1824, y 54 to 1026. Left aligned throughout; numbers right
aligned in their own column. Lists have fixed row heights (rail 60, channels 88, versions 54,
switcher 84, posters 208 by 312).

### tv-live

```
 bam   Canlı  Filmler  Diziler  Ara                     [4] TRT Spor bu ekranda   20.47
       ─────
 Favoriler        9      52  BeIN Spor Haber           ┌──────────────────────────────┐
 Son izlenenler  12  ┏━━━┳━━━━━━━━━━━━━━━━━━━┳━━━━━┓   │ Şimdi  Süper Lig stüdyosu    │
 Ulusal          21  ┃ 1 ┃ BeIN Spor 1       ┃ RAW ┃   │ 20.00  Maç yayını            │
 Ulusal 4K       10  ┗━━━┻━━━━━━━━━━━━━━━━━━━┻━━━━━┛   │                              │
 Haber           26       2  BeIN Spor 2    3 sürüm    │  SD      576p25  H.264  2,1  │
▌BeIN Spor       13      53  BeIN Spor 3    3 sürüm    │  HD      720p50  H.264  4,2  │
 Spor            23      54  BeIN Spor 4    3 sürüm    │  ...                         │
 S Sport + Plus  11      55  BeIN Spor 5    3 sürüm    │ ▌RAW     1080p50 H.264  8,8  │
 Tabii Spor      10      56  BeIN Spor Max 1           │                              │
 ...                     57  BeIN Spor Max 2           │ Tamam: RAW açılır            │
                                                        └──────────────────────────────┘
 Favoriler            [1 BeIN Spor 1][2 BeIN Spor 2][3 S Sport][4 TRT Spor] ... [9 NOW]
 Kumandada rakama bas
```

Groups rail, the channel lineup, and an opaque panel listing the versions of the focused channel
with their stream figures in columns. Favourites and recents are the first two rail entries;
favourites are also the bottom strip, drawn as the remote's digit keys.

### tv-player

```
 ░░░░░░░░░░░░░░░ video (pitch placeholder) ░░░░░░░░░░░░░░░░░░░┌───────────────────┐
 ░                                                            │ BeIN Spor  13     │
 ░                                                            │  52 BeIN Spor Haber│
 ░                                                        ┏━━━┻━━━━━━━━━━━━━━━━━━━┓│
 ░                                                        ┃ 1 ┃ BeIN Spor 1 ┃ RAW ┃│
 ░                                                        ┗━━━┳━━━━━━━━━━━━━━━━━━━┛│
 ░                                                            │   2 BeIN Spor 2    │
 ░ ▓▓ scrim ▓▓                                                │  53 BeIN Spor 3    │
 ░ [1][ BeIN Spor 1 ][RAW]                                    │  ...               │
 ░ 1080p50  H.264  8,8 Mbit/sn  tampon 4 sn                   │                    │
 ░ Sesli komutla açıldı, 0,6 saniyede                         │ Tamam: aç          │
 ░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░└───────────────────┘
```

The banner is the on-air bug (yellow number, opaque violet name), not a chalk plate, because the
single focus is in the switcher. The focused switcher row pokes out of the panel over the picture.

### tv-films

```
 bam   Canlı  Filmler  Diziler  Ara                                              20.47
              ───────
▌Son eklenenler      ┌────┐ ┏━━━━┓ ┌────┐ ┌────┐ ┌────┐ ┌────┐
 Yarım kalanlar      │    │ ┃    ┃ │    │ │    │ │    │ │    │
 Yerli               └────┘ ┗━━━━┛ └────┘ └────┘ └────┘ └────┘
 Aksiyon ...         ┌────┐ ┌────┐ ┌────┐ ┌────┐ ┌────┐ ┌────┐
                     └────┘ └────┘ └────┘ └────┘ └────┘ └────┘
                     [2024][ Son Vapur ][1 sa 52 dk]  one-sentence synopsis
```

Same skeleton as live (rail left, list right). The focused poster gets the chalk frame and scale;
its bug sits as a lower third: year, title, running time.

### phone-remote (393 by 852)

```
 bam            Salon televizyonu
 ┌─────────────────────────────────┐
 │ Yayın televizyonda              │  yellow strip: who holds the connection
 │ [1] BeIN Spor 1           RAW   │
 │ 1080p50  H.264  8,8 Mbit/sn     │
 └─────────────────────────────────┘
 Evde aynı anda tek ekran yayın alır...
 [ önceki ] [ durdur ] [ sonraki ]  [ ses − + ]
 [ trt                          × ]
  5  TRT 1                [TV'de aç]
  4  TRT Spor             [TV'de aç]
 ...
 Kumanda   Kanallar   Filmler   Diziler
```

### setup (1280 by 800)

```
 bam
 Kanal listenin bağlantısını yapıştır            (right, bleeding off the edge:
 [ http://…/m3u_plus                 ] [Kanalları yükle]     a few lineup rows with one
 What happens next, two sentences.                            focused bug, as the picture
                                                              of what the TV will show)
```

## Principles

1. One plate, one yellow. If a second chalk plate or a second yellow thing appears on a screen, it
   is a bug in the design.
2. Structure before colour: focus is size, weight, inversion and segmentation; it must survive a
   greyscale screenshot.
3. Type does the work logos cannot: numbers and names large, everything else quiet.
4. Opaque or nothing: panels are solid colour, the only gradient is the scrim under the banner.
5. Plain Turkish, said once: a control says what it does ("TV'de aç", "Kanalları yükle").

## Review against the brief and the generic defaults, and what changed

- **"Near-black with one acid accent".** The first sketch was night-black with a floodlight
  yellow. Changed the base to a real violet with a stated reason (complement of grass, no club
  pair) and took the accent's job away from decoration: yellow now means one thing only.
- **Pitch green as the brand colour.** Dropped: with yellow it is a betting site, and green panels
  over a green picture do not separate.
- **All-caps condensed labels.** The broadcast lens pulls that way and the provider data is in
  caps. The brief says sentence case, so names are tidied and nothing is set in capitals.
- **Middle-dot meta strings and monospace figures.** Stream info is set in fixed columns in the
  same family with tabular figures, so 1080p50 / H.264 / 8,8 Mbit/sn line up down the versions
  list like a league table.
- **Versions as chips on the focused row.** First idea was a horizontal strip of nine chips.
  Nine labels at 26 px do not fit one line ("10k Feed", "50 FPS"), and a chip cannot carry the
  stream figures that make the choice meaningful. Changed to a fixed-row list in an opaque panel.
- **Three-letter channel codes as typographic marks** (scoreboard style: BS1, TRS). Dropped:
  codes generated for 2,189 channels would be unreadable; the number is honest and useful.
- **Skewed parallelograms, glows, hard offset shadows.** Dropped as esports and neo-brutalist
  tells; the plate is a plain segmented rectangle with a 6 px radius on its outer corners.
- **Rounded cards with soft shadows, eyebrow labels, arrows on buttons.** None used. Sections are
  not labelled where the content says what it is.
- **A guide grid, a "live" badge, a hero carousel.** Not designed: guide data covers 5% of
  channels, so now/next is two quiet lines that simply do not appear when there is no data.
- **Left the lens in one place:** films. Posters are colour; a sports package would flatten them.
  The frame and the lower-third bug carry the language, the grid is otherwise a plain poster wall.
- **Privacy:** the owner's real playlist link carries credentials and is not placed in any mockup;
  setup shows a neutral example with the secret part masked.
