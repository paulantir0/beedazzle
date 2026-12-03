#!/bin/bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$(mktemp -d "${TMPDIR:-/tmp}/beedazzle-geometry.XXXXXX")"
trap 'rm -rf "$OUT"' EXIT
swiftc -swift-version 5 -parse-as-library -module-cache-path "$OUT/cache" -framework AppKit "$ROOT/desktop/DesktopGeometry.swift" "$ROOT/test/DesktopGeometryTests.swift" -o "$OUT/check"
"$OUT/check"
