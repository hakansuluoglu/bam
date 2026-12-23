# Bam, studio C: "Kâğıt plaka"

Design plan for the five mock screens. Written before building, reviewed against the brief and the
design skill's list of generic defaults, revised, then built. Critique notes from the screenshot
rounds are at the end.

## 1. Subject, audience, job

- Subject: one household's television. Mostly live football and the seven national channels, on a
  4K LG TV seen from the sofa, with a phone as the remote and a voice assistant that can change
  the channel.
- Audience: the owner and his family, Turkish speakers, remote in hand, in the evening.
- Job: get from "I want beIN 1" to the picture in one move ("bam diye"), and never make the
  viewer read a grey list of nine near-identical rows again.

## 2. Where the lens took us, and where we left it

The starting lens was Turkish television culture: the printed weekly guide, channel idents, the
evening line-up read out loud, the family choosing.

What we kept from it:

- **The ident.** A channel is a name said out loud: "TRT 1", "Kanal D", "TV8", "beIN 1". With no
  logo, the name itself becomes the mark: the distinguishing token (the 1, the D, the 8) set huge
  in a Clarendon slab, the rest of the name small beside it. It is built from text alone, so it
  never depends on the provider's logos.
- **The line-up read out loud.** Lists are one channel per line, large, in sentence case with
  proper Turkish spelling, at the pace a continuity announcer would read them.
- **The house order.** Every Turkish home has "its" channel order (1 TRT 1, 2 Show TV, 3 Kanal D
  ...). Favourites are a numbered list, "Sık açılanlar", and the number is real: it is the
  position in this family's order and the digit key on remotes that have digits.
- **Two-colour printing.** Cheap guides were printed in one ink plus paper. The whole interface is
  two colours, so the only full-colour things on screen are the picture, the posters and the
  logos.

What we dropped, and why:

- The guide **grid, columns and hairline rules**. The brief forbids a guide grid (5% programme
  data) and a broadsheet layout is one of the skill's generic defaults.
- **Paper as the background.** Cream page, serif headline, clay accent is the commonest generated
  look, and a bright page is wrong for a living room at night. Paper survives as one thing only:
  the focus plate.
- **Nostalgia.** No halftone, no texture, no faux-retro badges. The owner asked for modern and
  smooth; the print reference lives in the discipline (two colours, big type), not in decoration.

## 3. Palette

| Name | Hex | Role |
|---|---|---|
| Vişne | `#520D22` | The field. Every screen, every device, sits on sour-cherry red. |
| Kadife | `#3B0817` | Deeper well: ident tiles, input wells, the phone tab bar. |
| Perde | `#6E1C31` | One step up from the field: unfocused chips and buttons. |
| Kâğıt | `#F6EEDD` | Primary text on the field, and the fill of the focus plate. |
| Mürekkep | `#23090F` | Text on paper. |
| Gül kurusu | `#E0B7B0` | Secondary text on the field (8:1 on Vişne). |

No accent hue. State is carried by fill, outline and weight, not by a third colour.

Why sour cherry and not black: every streaming app is near-black with one bright accent; a deep
saturated field is recognisable from the hallway and is still dark enough for a night-time room.
Why no second hue: in a football household colour pairs are club colours. Red with yellow reads
Galatasaray, navy with yellow Fenerbahçe, and bordo with blue Trabzonspor. Our field is a bordo,
so the pairing matters: it is only ever paired with paper and ink, never with blue or yellow,
which is also why there is no amber or turquoise accent. Red with white is the national shirt,
tea and cinema velvet. It is still a risk worth naming: a Trabzonspor rival may see bordo first.

## 4. Type

- **Besley** (variable, 400 to 900): channel names, page headlines, numerals, the ident. A
  Clarendon: sturdy low-contrast strokes that survive 1080p upscaling at 3 m (no hairlines to
  shimmer), lining figures (old-style figures would turn "Spor 1" into "Spor ı"), and generous
  Turkish diacritics: the dot of İ, the breve of ğ and the cedillas of ş and ç are drawn large.
  Fallback stack on macOS: `Superclarendon, Rockwell, Charter, Georgia, serif`.
- **Archivo** (variable): everything functional, i.e. section names, version chips, stream info,
  hints. A newspaper grotesque with tabular figures; used at normal width only so the fallback
  matches. Fallback stack: `"Helvetica Neue", Arial, sans-serif`.
- No monospace anywhere; stream info is Archivo with tabular figures.
- The product should **bundle Besley and Archivo** (both OFL) as local WOFF2 subset to Latin plus
  Turkish. The TV app must never wait on a font request.

Scale on the 1920x1080 surface (the "10 feet" scale):

| px | Use |
|---|---|
| 22 to 24 | hints, captions (the floor) |
| 26 to 28 | body: section rail, row meta, stream info, now/next |
| 30 | chips, navigation |
| 40 | channel name in a list row (Besley 600) |
| 46 | channel name on the focus plate (Besley 800) |
| 64 | page headline, banner title (Besley 800) |
| 176 to 250 | the ident numeral (Besley 900): 250 on the live screen, 176 in the player banner |

Phone scale: 12 (key labels) / 13 to 15 (secondary and body) / 17 (search), 20 row names, 33
title. Desktop set-up: 16 (the example rows) / 21 to 24 (body, field, button), 60 headline.

Everything is left aligned. Sentence case everywhere. No all-caps labels, no middle-dot strings.

## 5. The signature: "Kâğıt plaka" (the paper plate)

Exactly one thing on a TV screen is filled with paper: the focused element. Focus is carried by
four cues at once, only one of which is colour:

1. **Polarity**: the plate is paper with ink type, everything else is light type on cherry. It
   survives greyscale.
2. **Size**: the plate is scaled 1.06 (1.12 on posters) and overhangs its column (and, in the
   player, pokes out of the switcher panel over the video).
3. **Weight**: the name goes from Besley 600 to 800.
4. **The ink tab**: a solid ink square at the plate's leading edge holding a play triangle. It
   says what "Tamam" will do. On a poster the same plate is a paper mat around the artwork with a
   caption strap carrying the tab and the action word ("İzle"); the title is the page headline.

Other states never use a paper fill:

- chosen but not focused (the selected section, the remembered version): a 4 px paper outline or
  a paper bar, plus bold;
- unfocused: text on the field.

Pointer (LG Magic Remote): there is no separate hover style. Whatever the pointer rests on becomes
the focused element, so the same plate follows the pointer and there is still exactly one plate
on screen. Every target is at least 58 px tall; the wheel moves a list one row at a time.

Motion (TV): only `transform` and `opacity`. The plate travels between rows with a 120 ms
translate, lands with scale 1 to 1.06 ease-out; the channel banner drops in with translateY in
160 ms and leaves by opacity after 4 s. Nothing else moves. No shadows, no blur, no filters.

## 6. Data rules the design relies on

Derived from the fixture with a script, not by hand:

- **Versions collapse.** Trailing tokens are stripped and become versions: SD, HD, "HD -2" (shown
  as "HD yedek"), FHD, "FHD [-hevc-]" ("FHD HEVC"), UHD, "UHD 50 FPS", "50 FPS" ("50 fps"), 4K,
  "(10k) FEED" ("Feed 10k"), "RAW KUTU" and "RAW" ("RAW"). The 29 rows of BeIN SPOR become 13
  channels; BeIN Spor 1 has 9 versions, BeIN Spor 2 to 5 have 3 each.
- **Identity is global.** TRT 1 has HD, UHD and FHD HEVC in ULUSAL and RAW and 4K in ULUSAL 4K:
  it is one channel with five versions, listed in both sections. "NOV RAW" is an alias of NOW.
- **A channel remembers its version.** "Tamam" opens the version last used in this house (RAW for
  BeIN Spor 1); "Sağ" goes into the versions to pick another. A voice request ("beIN Sports 1
  raw") names the version directly.
- **Names are normalised, and we say so.** Provider names arrive in capitals and without
  diacritics (HABERTURK, ULKE TV, SOZCU TV). Bam applies Turkish-locale sentence case, keeps known
  acronyms (TRT, TV, ATV, NOW, NTV, CNN), and carries a small curated map for the roughly sixty
  well-known Turkish channels (Habertürk, Ülke TV, Sözcü TV, TRT Çocuk). Names the map does not
  know are shown as sent, case-normalised only ("Beinconnet canlı maç 1" keeps the provider's
  typo). Section names get the same treatment: "S SPORT + PLUS" becomes "S Sport + Plus".
- **Sections: 46 become 21 rail entries.** Sık açılanlar and Son açılanlar first, then the 18
  Turkish sections in the provider's order (Ulusal ... Müzik), then one entry, "Yurt dışı", that
  holds the 27 foreign-language sections. Inside it the provider's prefixes become Turkish names
  from a fixed table ("DE:DEUTSCHLAND" is "Almanya", "DE:KİDS" is "Almanya çocuk", "UK:ENGLAND
  SPOR" is "İngiltere spor", "KURDİSH" is "Kürtçe"). The adult section is not listed unless
  switched on in settings. The rail shows 13 rows; its last visible row says how many follow
  ("8 bölüm daha"). The longest rail label ends at x 307, clear of the plate's tab at x 365.
- **Long names.** Rows are fixed, so names never wrap. A parenthetical in the provider's name
  moves to the meta slot ("NBA LEAGUE PASS 1 (Maç Saati Açık)" becomes "NBA League Pass 1" with
  "Maç saati açık" beside it). The name gets the space first; if it still does not fit it ends in
  an ellipsis, and on the focus plate it scrolls once by `translateX`. In the narrower switcher
  only the version label is shown as meta. Tested with the longest Turkish-section names in the
  fixture ("Çok Güzel Hareketler Bunlar TV", "Beinconnet canlı maç 1") in both font renders.
- **Logo is a bonus.** A provider logo appears in two places only: at the end of the focus plate
  (which is already paper, so a logo with a white box sits on it cleanly) and in the corner of the
  ident tile. Unfocused rows are type only, so a missing or ugly logo never makes a hole in a
  list. No logo is drawn in these mocks; that is the default case the design is built for.
- **Now/next is a bonus.** Two lines in the detail column when the data exists; the layout closes
  up when it does not. No guide grid.
- **Stream info** is what Bam measured the last time that version played: "1080p50, H.264,
  8,8 Mbit/sn". Turkish decimal comma, "sn" for seconds.

## 7. Layout

One skeleton for all TV browsing screens: a section rail on the left, the content, and (on live) a
detail column for the focused channel. Left aligned throughout; the safe area is x 96 to 1824,
y 54 to 1026.

tv-live.html

```
 96                                                                        1824
 ┌─────────────────────────────────────────────────────────────────────────┐ 54
 │ Bam    Canlı  Filmler  Diziler  Ara              23 Aralık Çarşamba 21.42│
 │        ─────                                                             │
 │ Sık açılanlar     BeIN Spor            13 kanal   ┌───────────────────┐  │
 │ Son açılanlar                                     │ BeIN Spor         │  │
 │                    BeIN Spor Haber                │               ┓   │  │
 │ Ulusal           ┏━━┳━━━━━━━━━━━━━━━━━━━━━━━━━━┓  │               ┃   │  │
 │ Ulusal 4K        ┃▶ ┃ BeIN Spor 1  RAW 9 sürüm ┃  │ Sık açılan. 8 ━┻━ │  │
 │ Haber            ┗━━┻━━━━━━━━━━━━━━━━━━━━━━━━━━┛  └───────────────────┘  │
 │▌BeIN Spor          BeIN Spor 2       UHD 50 fps   Şimdi  Samsunspor – …  │
 │ Spor               BeIN Spor 3       UHD 50 fps   22.45  Maç sonu        │
 │ S Sport + Plus     BeIN Spor 4       UHD 50 fps   Sürümler               │
 │ Tabii Spor         BeIN Spor 5       UHD 50 fps   [SD ] [HD ] [HD yedek] │
 │ Tivibu Spor        BeIN Spor Max 1                [FHD] [UHD] [4K ]      │
 │ D-Smart Spor       BeIN Spor Max 2                [50 ] [Feed] ⟦RAW⟧     │
 │ Exxen Spor                                        1080p50 H.264 8,8 Mbit │
 │ Black Spor                                        Tamam aç  Sağ sürüm seç│
 └─────────────────────────────────────────────────────────────────────────┘ 1026
   rail 320           list 700, rows 92 px           detail 552
```

tv-player.html: the picture is the page. Two opaque cherry panels, nothing translucent.

```
 ┌──────────────────────────────────────────────┬──────────────────────────┐
 │                                              │ ◀ Haber  BeIN Spor  Spor▶│
 │                 (video)                      │   BeIN Spor Haber        │
 │                                            ┏━┷━┳━━━━━━━━━━━━━━━━━━━━━┓  │
 │                                            ┃ ▶ ┃ BeIN Spor 1    açık ┃  │
 │                                            ┗━┯━┻━━━━━━━━━━━━━━━━━━━━━┛  │
 │                                              │   BeIN Spor 2            │
 │ ┌──────┬──────────────────────────────┐      │   BeIN Spor 3            │
 │ │      │ BeIN Spor 1            21.42 │      │   BeIN Spor 4            │
 │ │  1   │ ⟦RAW⟧ 1080p50 H.264 8,8 Mbit │      │   BeIN Spor 5            │
 │ │      │ Şimdi  Samsunspor – Göztepe  │      │   BeIN Spor Max 1        │
 │ └──────┴──────────────────────────────┘      │   Tamam aç   Geri kapat  │
 └──────────────────────────────────────────────┴──────────────────────────┘
```

tv-films.html: same rail; the focused film is the headline, the grid is fixed 6 by 2.

```
 │ Bam    Canlı  Filmler  Diziler  Ara                                      │
 │ Yeni eklenenler   Kırlangıç Yazı                                         │
 │ Yarım kalanlar    2021  Dram  1 sa 48 dk  4K          Tamam izle         │
 │ Listem            İki satırlık özet ...                                  │
 │                   ┌────┐┏━━━━┓┌────┐┌────┐┌────┐┌────┐                   │
 │ Yerli filmler     │    │┃    ┃│    ││    ││    ││    │                   │
 │ Aksiyon           │    │┃▶ ad┃│    ││    ││    ││    │                   │
 │ Komedi            └────┘┗━━━━┛└────┘└────┘└────┘└────┘   (strap: ▶ İzle) │
 │ Dram              ┌────┐┌────┐┌────┐┌────┐┌────┐┌────┐                   │
 │ ...               └────┘└────┘└────┘└────┘└────┘└────┘                   │
```

phone-remote.html (393x852): on the phone, paper means "this is what is on now". One plate at the
top says where the single connection is; search results below each carry "TV'de aç".

```
 ┌───────────────────────────┐
 │ Bam            Salon TV ● │
 │ ┏━━━━━━━━━━━━━━━━━━━━━━━┓ │
 │ ┃ Salon televizyonunda  ┃ │
 │ ┃ BeIN Spor 1       [1] ┃ │
 │ ┃ RAW 1080p50 H.264 ... ┃ │
 │ ┃ [önceki][durdur][sonr]┃ │
 │ ┃ [Sürüm: RAW][Telefona]┃ │
 │ ┗━━━━━━━━━━━━━━━━━━━━━━━┛ │
 │ Tek bağlantı var, şu an   │
 │ televizyonda. ...         │
 │ [ trt                  x ]│
 │ TRT 1          [TV'de aç] │
 │ TRT Spor       [TV'de aç] │
 │ TRT Haber      [TV'de aç] │
 │ TRT Spor Yıldız[TV'de aç] │
 │ Kumanda Canlı Filmler Diz │
 └───────────────────────────┘
```

setup.html (1280x800): one headline, one field joined to one button, two sentences. Left aligned
in a 760 px measure. Below, one line of evidence in the real data: the nine provider rows of
BeIN Spor 1 next to the single channel they become.

```
 │ Bam                                                            │
 │                                                                │
 │ Kanal listenin bağlantısını                                    │
 │ yapıştır.                                                      │
 │ ┏━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┳━━━━━━━━━━━━━━━┓          │
 │ ┃ http://...                        ┃ Kanalları yükle┃          │
 │ ┗━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┻━━━━━━━━━━━━━━━┛          │
 │ Bam listeyi bu evdeki sunucuya indirir ... iki cümle.          │
 │ BeIN Spor 1 SD, HD, HD -2 ... (9 satır)  ▶  [ BeIN Spor 1  9 sürüm ]│
```

## 8. Principles

1. Two colours. The picture is the only full-colour thing in the room.
2. One plate. Paper means "here" on the TV and "on now" on the phone; nothing else is filled with it.
3. A channel is a name, set like one. Logos are welcome guests.
4. One channel, one line. Versions are a choice inside the channel, remembered per house.
5. Say it in Turkish the way it is said at home: "Tamam", "TV'de aç", "Sık açılanlar".
6. Nothing animates that is not a transform or an opacity; nothing is soft.

## 9. Review of the plan against the brief and the generic defaults

Working the same brief cold ("editorial, warm, typographic Turkish TV app") lands on: a cream or
near-black page, a high-contrast serif, a terracotta or amber accent, hairline rules and a
numbered broadsheet layout. What the first draft of this plan had, and what changed:

- **Draft: paper-coloured phone and set-up pages, cherry only on TV.** That is default 1 (cream,
  serif, clay accent) on two of five screens. Changed: the cherry field is the identity on every
  device; paper is only ever a plate.
- **Draft: a tea-orange accent for "yayında" and for the selected version.** On cherry that is
  Galatasaray's pair, and "dark plus one bright accent" is default 2. Changed: no accent hue;
  selected is an outline, focused is a fill.
- **Draft: a hard offset "misregistration" shadow on the plate.** Reads as the neo-brutalist card
  trend, and the brief asks for no shadows that matter. Changed: cut. The ink tab does the job and
  carries meaning.
- **Draft: section colours (green for sport, red for news).** More colours to tune, clashes with
  the pitch on screen, and breaks the two-colour rule. Changed: cut.
- **Draft: a strip of nine favourite tiles across the top of the live screen.** It cost 130 px of
  a 972 px column and put two numerals in each tile (position and channel number). Changed:
  favourites are the first entry of the rail and the landing list; the ident tile says where the
  focused channel sits in the house order.
- **Draft: Young Serif or a Didone for display.** Old-style figures and hairlines; wrong for
  channel numbers and for TV distance. Changed: Besley, a Clarendon with lining figures.
- **Draft: stream info in a monospace, joined with middle dots; labels in capitals.** Template
  chrome. Changed: Archivo tabular figures, spaced cells, sentence case.
- **Kept on purpose:** a rail-list-detail skeleton. It is conventional, and it is what a D-pad
  and a virtualised list want. The boldness is spent on the plate and the ident, not on the grid.

## 10. Critique log

Checked mechanically with a Playwright script (element count, smallest computed font size, text
boxes against the safe area, a grep for banned CSS, a 480 px greyscale thumbnail for the focus
test, and a second render with Google Fonts blocked for the fallback stack).

Round 1 (first full set of screenshots)

- Field read as brown-maroon, not cherry. Compared four fields side by side and moved Vişne from
  `#47101F` to `#520D22` (and Kadife, Perde with it). Clearly cherry now, still dark.
- Films: the focused caption carried the film title and overflowed the mat on long titles. The
  title is already the headline, so the strap now carries the tab and "İzle" only. Fixed length,
  cannot overflow.
- Films: two pale posters sat next to the paper mat and competed with it in the greyscale test.
  Mat went from 10 to 16 px, scale from 1.08 to 1.12, the strap and tab grew; one of my own
  stand-in posters was recoloured. A pale real poster is still the weakest case for this focus.
- Player: the plate's "açık" label landed 17 px outside the safe area because the plate grew to
  the right. The plate now grows from its right edge, so it pokes further over the picture and
  stays inside the margin.
- Set-up: two paper fills (button and demo) broke "one plate". The demo channel became an outline
  and lost its caption.
  The bold first sentence was an accent for its own sake; both sentences are now one weight.
- Live: rows 4 and 5 showed invented version labels; all four now show what the data says.

Round 2 (after fixes)

- Films: the mat touched the second line of the synopsis. Synopsis cut to one line.
- Fallback render (Superclarendon, Helvetica Neue): looks intended; the slab is wider, so stand-in
  poster titles overflowed. Poster title sizes reduced until both renders fit. No overflow in any
  list, chip, button or headline in either render.
- TV outlines were inset box-shadows; replaced with plain borders so nothing on TV uses
  box-shadow at all.
- Numbers: 104 / 101 / 107 elements on the three TV screens (limit 400). Smallest TV text 22 px
  (captions, poster years), hints 24 px, body 26 px and up. No filter, blur, blend, transition or
  animation in any file.

Round 3 (after an outside review)

- Long names were untested. Added the overflow rule above and tested it with the longest real
  names, focused and unfocused, web font and fallback.
- The rail gave no sign that more sections follow, and had no rule for the foreign sections.
  Added the "8 bölüm daha" cue and the "Yurt dışı" rule.
- The player plate's paper edge sat 18 px past the safe margin. It now ends on the margin.
- The safe-area script still flags four items ("Bam", "21.42", the banner numeral, the switcher
  heading). Those are line boxes of the slab face, which has tall ascent and descent; the ink is
  inside the margin in every screenshot.

Still weak (honest list)

- No provider logo is drawn anywhere, so the "logo as a bonus" rule is stated but not shown.
- Set-up carries a third element beyond the brief's field, button and sentences: the nine real
  rows of BeIN Spor 1 beside the one channel they become. It is the picture for the first
  sentence; if it reads as clutter, it is the first thing to cut.
- In the switcher a long name truncates early ("Çok Güzel Hare…").
- A long list of near-identical names (BeIN Spor 2, 3, 4, 5) is plain. That is the data; the
  ident tile and the plate carry the screen.
- The poster focus depends on a paper mat, and a white poster next to it weakens it. Scale and the
  ink tab still separate it, but it is less absolute than on rows.
- The switcher panel takes a third of the picture. A narrower panel needs a smaller name size.
- A cherry field is a strong taste call. It should be judged on the actual LG panel at night
  before committing; `#3B0817` (Kadife) is the fallback field if it proves too present.
- Name normalisation is shown at its best. The curated map for Turkish spellings is real work.
