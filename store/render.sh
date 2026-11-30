#!/usr/bin/env bash
# Renders the Chrome Web Store images from store/art.html into store/images/ with headless Chrome.
# First it re-takes the extension screenshots (store/capture.mjs, into store/shots/); the dashboard
# screenshots come from docs/screenshots (node test/visual/capture.mjs with the site's mock server).
#   bash store/render.sh
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
out="$here/images"
mkdir -p "$out"
node "$here/capture.mjs"
profile=$(mktemp -d)
trap 'rm -rf "$profile"' EXIT

render() { # name width height
  google-chrome --headless=new --disable-gpu --disable-lcd-text --hide-scrollbars --force-device-scale-factor=1 \
    --user-data-dir="$profile" --allow-file-access-from-files --default-background-color=00000000 \
    --virtual-time-budget=3000 --window-size="$2,$3" --screenshot="$out/$1.png" \
    "file://$here/art.html?a=$1" >/dev/null 2>&1
  echo "$out/$1.png"
}

for s in shot-1-menu shot-2-panel shot-3-setup shot-4-sites shot-5-activity; do render "$s" 1280 800; done
render tile-small 440 280
render marquee 1400 560
render icon-store 128 128
