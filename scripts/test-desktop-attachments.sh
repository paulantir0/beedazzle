#!/bin/bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$(mktemp -d "${TMPDIR:-/tmp}/beedazzle-attachments.XXXXXX")"
trap 'rm -rf "$OUT"' EXIT
mkdir -p "$ROOT/dist/swift-cache"
mkdir -p "$OUT/Sources"
cp "$ROOT/desktop/Attachments.swift" "$ROOT/desktop/DesktopGeometry.swift" "$ROOT/desktop/InstalledApps.swift" "$ROOT/desktop/RunningApps.swift" "$ROOT/desktop/ProcessIdentity.swift" "$ROOT/desktop/BrowserSupport.swift" "$ROOT/desktop/AccessibilityAccess.swift" "$ROOT/test/AttachmentPreviewTests.swift" "$OUT/Sources/"
swiftc -swift-version 5 -parse-as-library -module-cache-path "$ROOT/dist/swift-cache" -framework SwiftUI -framework AppKit -framework ApplicationServices -framework PDFKit -framework ImageIO -framework CoreText "$OUT"/Sources/*.swift -o "$OUT/check"
"$OUT/check" "$ROOT/desktop/assets/BeeDazzle.png"
