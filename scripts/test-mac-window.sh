#!/bin/bash
# The main window's chrome (desktop/MainWindowChrome.swift) on a real window: traffic lights on the page's brand
# row, clicks under the transparent title bar reaching the page. Needs a logged-in macOS session (the CI runner has one).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$(mktemp -d "${TMPDIR:-/tmp}/beedazzle-window.XXXXXX")"
trap 'rm -rf "$OUT"' EXIT
mkdir -p "$OUT/Sources"
cp "$ROOT/desktop/MainWindowChrome.swift" "$ROOT/test/MainWindowTests.swift" "$OUT/Sources/"
swiftc -swift-version 5 -parse-as-library -module-cache-path "$OUT/cache" -framework AppKit -framework WebKit "$OUT"/Sources/*.swift -o "$OUT/check"
"$OUT/check"
