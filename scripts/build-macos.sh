#!/bin/bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="${1:-$ROOT/dist}"
bash "$ROOT/scripts/build-injection.sh"
mkdir -p "$OUT"
STAGE="$(mktemp -d "${TMPDIR:-/tmp}/beedazzle-build.XXXXXX")"
trap 'rm -rf "$STAGE"' EXIT
APP="$STAGE/BeeDazzle.app"
NODE_BIN="${BEEDAZZLE_NODE:-$(command -v node)}"
ARCH="$(uname -m)"
# A certificate-backed designated requirement survives ordinary rebuilds. Ad-hoc
# signatures identify one code hash, so a previous Accessibility grant can go stale.
SIGN_IDENTITY="${BEEDAZZLE_SIGN_IDENTITY:-}"
if [[ -z "$SIGN_IDENTITY" ]]; then
  SIGN_IDENTITIES=()
  while IFS= read -r candidate; do
    [[ -n "$candidate" ]] && SIGN_IDENTITIES+=("$candidate")
  done < <(security find-identity -v -p codesigning 2>/dev/null | awk '/"Apple Development:|"Developer ID Application:/ {print $2}')
  if [[ ${#SIGN_IDENTITIES[@]} -eq 1 ]]; then
    SIGN_IDENTITY="${SIGN_IDENTITIES[0]}"
  elif [[ ${#SIGN_IDENTITIES[@]} -gt 1 ]]; then
    echo 'Choose a signing certificate with BEEDAZZLE_SIGN_IDENTITY (more than one is available).' >&2
    exit 1
  else
    SIGN_IDENTITY="-"
    echo 'Ad-hoc preview: Accessibility may need to be granted again after each rebuild.' >&2
  fi
fi
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources" "$OUT/swift-cache"
# Convert the original transparent artwork into all standard and Retina icon sizes.
ICONSET="$STAGE/BeeDazzle.iconset"
mkdir -p "$ICONSET"
for size in 16 32 128 256 512; do
  sips -s format png -z "$size" "$size" "$ROOT/desktop/assets/BeeDazzle.png" --out "$ICONSET/icon_${size}x${size}.png" >/dev/null
  retina=$((size * 2))
  sips -s format png -z "$retina" "$retina" "$ROOT/desktop/assets/BeeDazzle.png" --out "$ICONSET/icon_${size}x${size}@2x.png" >/dev/null
done
"$NODE_BIN" "$ROOT/scripts/pack-macos-icon.mjs" "$ICONSET" "$APP/Contents/Resources/BeeDazzle.icns"
# Compile a stable source snapshot; workspace sync can otherwise change mtimes
# while the Swift frontend is reading a file.
mkdir -p "$STAGE/Sources"
cp "$ROOT"/desktop/*.swift "$STAGE/Sources/"
swiftc -swift-version 5 -parse-as-library -O -module-cache-path "$OUT/swift-cache" -target "${ARCH}-apple-macos13.0" -framework SwiftUI -framework WebKit -framework AppKit -framework ServiceManagement -framework ApplicationServices -framework PDFKit -framework ImageIO "$STAGE"/Sources/*.swift -o "$APP/Contents/MacOS/BeeDazzle"
if lipo -info "$NODE_BIN" | grep -q 'Architectures in the fat file'; then
  lipo "$NODE_BIN" -thin "$ARCH" -output "$APP/Contents/Resources/node"
else
  cp "$NODE_BIN" "$APP/Contents/Resources/node"
fi
chmod +x "$APP/Contents/Resources/node"
cp -R "$ROOT/desktop" "$APP/Contents/Resources/"
cp -R "$ROOT/extension" "$APP/Contents/Resources/"
cat > "$APP/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict><key>CFBundleExecutable</key><string>BeeDazzle</string><key>CFBundleIdentifier</key><string>app.beedazzle.harness</string><key>CFBundleName</key><string>BeeDazzle</string><key>CFBundleIconFile</key><string>BeeDazzle.icns</string><key>CFBundleShortVersionString</key><string>0.15.0</string><key>CFBundleVersion</key><string>18</string><key>CFBundlePackageType</key><string>APPL</string><key>LSMinimumSystemVersion</key><string>13.0</string><key>NSHighResolutionCapable</key><true/><key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict></dict></plist>
PLIST
# Finder may tag a newly created .app; this metadata is not part of the signed bundle.
xattr -d com.apple.FinderInfo "$APP" 2>/dev/null || true
codesign --force --timestamp=none --sign "$SIGN_IDENTITY" "$APP/Contents/Resources/node"
xattr -d com.apple.FinderInfo "$APP" 2>/dev/null || true
codesign --force --timestamp=none --sign "$SIGN_IDENTITY" "$APP"
node "$ROOT/scripts/pack-extension.mjs" "$OUT/beedazzle-extension.zip"
xattr -d com.apple.FinderInfo "$APP" 2>/dev/null || true
codesign --verify --deep --strict "$APP"
ditto --norsrc --noextattr -c -k --keepParent "$APP" "$OUT/BeeDazzle-macOS-$ARCH.zip"
ditto --norsrc --noextattr "$APP" "$OUT/BeeDazzle.app"
xattr -d com.apple.FinderInfo "$OUT/BeeDazzle.app" 2>/dev/null || true
echo "Built $OUT/BeeDazzle.app"
