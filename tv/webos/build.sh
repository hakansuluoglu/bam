#!/bin/bash
# Packs the television app. The home server's address is baked in, because a
# television has no comfortable way to type one.
#   tv/webos/build.sh http://192.168.1.10:8780 [http://second-address:8780 ...]
# Result: tv/webos/out/tv.bam.app_<version>_all.ipk
set -euo pipefail
cd "$(dirname "$0")"
[ $# -ge 1 ] || { echo "usage: build.sh http://SERVER:8780 [more addresses]" >&2; exit 2; }
list=""
for a in "$@"; do list="$list\"${a%/}\","; done
rm -rf build out && mkdir -p build out
cp -R shell/. build/
version=$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' shell/appinfo.json | head -1)
printf 'window.BAM_SERVERS = [%s];\nwindow.BAM_SHELL = "%s";\n' "${list%,}" "$version" > build/server.js
CLI="${ARES_PACKAGE:-npx --yes --package @webos-tools/cli@3.2.6 ares-package}"
$CLI --no-minify build -o out
ls -l out/*.ipk
