#!/bin/bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="${1:-$ROOT/dist/native-style}"
APP="$OUT/BeeDazzleNativeStyleLab.app"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
clang -fobjc-arc -O2 -Wall -Wextra -Wno-unused-parameter -mmacosx-version-min=13.0 -dynamiclib "$ROOT/native-style/Runtime.m" -framework AppKit -framework WebKit -framework QuartzCore -o "$APP/Contents/Resources/BeeDazzleNativeStyle.dylib"
clang -fobjc-arc -O2 -Wall -Wextra -Wno-unused-parameter -mmacosx-version-min=13.0 "$ROOT/native-style/Lab.m" -framework AppKit -framework WebKit -framework QuartzCore -o "$APP/Contents/MacOS/BeeDazzleNativeStyleLab"
cat > "$APP/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict><key>CFBundleExecutable</key><string>BeeDazzleNativeStyleLab</string><key>CFBundleIdentifier</key><string>app.beedazzle.native-style-lab</string><key>CFBundleName</key><string>BeeDazzle Native Style Lab</string><key>CFBundlePackageType</key><string>APPL</string><key>LSMinimumSystemVersion</key><string>13.0</string></dict></plist>
PLIST
codesign --force --sign - "$APP/Contents/Resources/BeeDazzleNativeStyle.dylib"
codesign --force --sign - "$APP"
codesign --verify --deep --strict "$APP"
echo "Built $APP"
