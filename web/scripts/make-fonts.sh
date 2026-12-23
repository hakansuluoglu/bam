#!/bin/sh
# Rebuilds the bundled Archivo files in src/shared/fonts from the upstream variable font.
# Not part of the build: the woff2 files are committed. Run it only to change the subset or the cuts.
#
#   sh scripts/make-fonts.sh <Archivo[wdth,wght].ttf> [output dir]
#
# Needs fonttools with brotli (pip install fonttools brotli). The source file is
# ofl/archivo/Archivo[wdth,wght].ttf of github.com/google/fonts (the Omnibus-Type release).
#
# The television cannot use variable fonts (Chromium 53), so every cut DESIGN.md section 3 names
# is frozen into its own static file. Phones and desktops get the one variable file.
set -eu
SRC="$1"
OUT="${2:-$(dirname "$0")/../src/shared/fonts}"
TMP="$(mktemp -d)"
# Basic Latin, Latin-1 Supplement, Latin Extended-A, plus the punctuation the copy itself uses:
# en and em dash, curly quotes, the bullet of the hidden link segments, the ellipsis, the minus.
RANGE="U+0020-007E,U+00A0-00FF,U+0100-017F,U+2013,U+2014,U+2018,U+2019,U+201C,U+201D,U+2022,U+2026,U+2212"
# --layout-features='*' keeps tnum: the default feature list drops it and tabular figures would stop working.
subset() {
  pyftsubset "$1" --output-file="$2" --flavor=woff2 --unicodes="$RANGE" --layout-features='*' \
    --no-hinting --desubroutinize --name-IDs='*' --notdef-outline
}
cut() { # name weight width
  fonttools varLib.instancer "$SRC" wght="$2" wdth="$3" -o "$TMP/$1.ttf" -q
  subset "$TMP/$1.ttf" "$OUT/$1.woff2"
}
cut archivo-500 500 100
cut archivo-600 600 100
cut archivo-700 700 100
cut archivo-800 800 100
cut archivo-semiexpanded-800 800 112.5
cut archivo-expanded-900 900 125
cut archivo-condensed-500 500 75
cut archivo-condensed-700 700 75
cut archivo-condensed-800 800 75
cut archivo-extracondensed-800 800 62
subset "$SRC" "$OUT/archivo-variable.woff2"
rm -rf "$TMP"
ls -l "$OUT"
