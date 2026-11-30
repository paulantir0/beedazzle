#!/usr/bin/env bash
# Renders the extension's PNG icons from the two SVG cuts of the BeeDazzle mark with headless Chrome:
# extension/icons/icon-small.svg (the B fitted to the 16px pixel grid) for 16 and 32, extension/icons/icon.svg
# (the full mark, as in web/public/brand/beedazzle.svg) for 48 and 128.
#   bash scripts/render-icons.sh
set -euo pipefail
icons=$(cd "$(dirname "$0")/../extension/icons" && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

render() { # svg size
  printf '<!doctype html><body style="margin:0"><img src="file://%s/%s" width="%s" height="%s" style="display:block">' \
    "$icons" "$1" "$2" "$2" > "$work/page.html"
  google-chrome --headless=new --disable-gpu --hide-scrollbars --force-device-scale-factor=1 \
    --user-data-dir="$work/profile" --allow-file-access-from-files --default-background-color=00000000 \
    --window-size="$2,$2" --screenshot="$icons/icon-$2.png" "file://$work/page.html" >/dev/null 2>&1
  echo "$icons/icon-$2.png"
}

render icon-small.svg 16
render icon-small.svg 32
render icon.svg 48
render icon.svg 128
