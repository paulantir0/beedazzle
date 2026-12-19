#!/bin/bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="${1:-$ROOT/dist}"
mkdir -p "$OUT"
STAGE="$(mktemp -d "${TMPDIR:-/tmp}/beedazzle-build.XXXXXX")"
trap 'rm -rf "$STAGE"' EXIT
APP="$STAGE/BeeDazzle.app"
NODE_BIN="${BEEDAZZLE_NODE:-$(command -v node)}"
ARCH="$(uname -m)"
# A certificate-backed designated requirement survives ordinary rebuilds. Ad-hoc
# signatures identify one code hash, so a previous Accessibility grant can go stale.
RELEASE_MODE="${BEEDAZZLE_RELEASE_MODE:-preview}"
case "$RELEASE_MODE" in preview|notarized) ;; *) echo 'BEEDAZZLE_RELEASE_MODE must be preview or notarized.' >&2; exit 1 ;; esac
KEYCHAIN_ARGS=()
if [[ -n "${BEEDAZZLE_SIGN_KEYCHAIN:-}" ]]; then KEYCHAIN_ARGS=(--keychain "$BEEDAZZLE_SIGN_KEYCHAIN"); fi
IDENTITY_KEYCHAIN=()
if [[ -n "${BEEDAZZLE_SIGN_KEYCHAIN:-}" ]]; then IDENTITY_KEYCHAIN=("$BEEDAZZLE_SIGN_KEYCHAIN"); fi
SIGN_IDENTITY="${BEEDAZZLE_SIGN_IDENTITY:-}"
IDENTITY_PATTERN='"Apple Development:|"Developer ID Application:'
if [[ "$RELEASE_MODE" == notarized ]]; then
  : "${BEEDAZZLE_NOTARY_PROFILE:?Notarized releases need a notarytool profile. See docs/MACOS-DISTRIBUTION.md.}"
  IDENTITY_PATTERN='"Developer ID Application:'
fi
if [[ -z "$SIGN_IDENTITY" ]]; then
  SIGN_IDENTITIES=()
  while IFS= read -r candidate; do
    [[ -n "$candidate" ]] && SIGN_IDENTITIES+=("$candidate")
  done < <(security find-identity -v -p codesigning ${IDENTITY_KEYCHAIN[@]+"${IDENTITY_KEYCHAIN[@]}"} 2>/dev/null | awk -v pattern="$IDENTITY_PATTERN" '$0 ~ pattern {print $2}')
  if [[ ${#SIGN_IDENTITIES[@]} -eq 1 ]]; then
    SIGN_IDENTITY="${SIGN_IDENTITIES[0]}"
  elif [[ ${#SIGN_IDENTITIES[@]} -gt 1 ]]; then
    echo 'Choose a signing certificate with BEEDAZZLE_SIGN_IDENTITY (more than one is available).' >&2
    exit 1
  else
    if [[ "$RELEASE_MODE" == notarized ]]; then echo 'No Developer ID Application identity is available. Enroll in the Apple Developer Program and configure signing; see docs/MACOS-DISTRIBUTION.md.' >&2; exit 1; fi
    SIGN_IDENTITY="-"
    echo 'Ad-hoc preview: Accessibility may need to be granted again after each rebuild.' >&2
  fi
fi
if [[ "$RELEASE_MODE" == notarized && "$SIGN_IDENTITY" == - ]]; then echo 'An ad-hoc signature cannot be notarized.' >&2; exit 1; fi
bash "$ROOT/scripts/build-injection.sh"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources" "$OUT/swift-cache"
# Convert the original transparent artwork into all standard and Retina icon sizes.
ICONSET="$STAGE/BeeDazzle.iconset"
mkdir -p "$ICONSET"
for size in 16 32 128 256 512; do
  sips -s format png -z "$size" "$size" "$ROOT/desktop/assets/CatBee.png" --out "$ICONSET/icon_${size}x${size}.png" >/dev/null
  retina=$((size * 2))
  sips -s format png -z "$retina" "$retina" "$ROOT/desktop/assets/CatBee.png" --out "$ICONSET/icon_${size}x${size}@2x.png" >/dev/null
done
"$NODE_BIN" "$ROOT/scripts/pack-macos-icon.mjs" "$ICONSET" "$APP/Contents/Resources/CatBee.icns"
# Compile a stable source snapshot; workspace sync can otherwise change mtimes
# while the Swift frontend is reading a file.
mkdir -p "$STAGE/Sources"
cp "$ROOT"/desktop/*.swift "$STAGE/Sources/"
swiftc -swift-version 5 -parse-as-library -O -module-cache-path "$OUT/swift-cache" -target "${ARCH}-apple-macos13.0" -framework SwiftUI -framework WebKit -framework AppKit -framework ServiceManagement -framework ApplicationServices -framework PDFKit -framework ImageIO "$STAGE"/Sources/*.swift -o "$APP/Contents/MacOS/BeeDazzle"
if lipo -info "$NODE_BIN" | grep -q 'Architectures in the fat file'; then
  lipo "$NODE_BIN" -thin "$ARCH" -output "$APP/Contents/MacOS/node"
else
  cp "$NODE_BIN" "$APP/Contents/MacOS/node"
fi
chmod +x "$APP/Contents/MacOS/node"
cp -R "$ROOT/desktop" "$APP/Contents/Resources/"
cp -R "$ROOT/extension" "$APP/Contents/Resources/"
cat > "$APP/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict><key>CFBundleExecutable</key><string>BeeDazzle</string><key>CFBundleIdentifier</key><string>app.beedazzle.harness</string><key>CFBundleName</key><string>BeeDazzle</string><key>CFBundleIconFile</key><string>CatBee.icns</string><key>CFBundleShortVersionString</key><string>0.20.2</string><key>CFBundleVersion</key><string>38</string><key>NSAppleEventsUsageDescription</key><string>BeeDazzle needs permission to inspect page layout and apply your saved styles to the selected Safari or Chrome tab.</string><key>NSMicrophoneUsageDescription</key><string>BeeDazzle uses the microphone only while you dictate a request in its window.</string><key>CFBundlePackageType</key><string>APPL</string><key>LSMinimumSystemVersion</key><string>13.0</string><key>NSHighResolutionCapable</key><true/><key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict></dict></plist>
PLIST
# Finder may tag a newly created .app; this metadata is not part of the signed bundle.
xattr -d com.apple.FinderInfo "$APP" 2>/dev/null || true
if [[ "$RELEASE_MODE" == notarized ]]; then
  codesign --force --timestamp --options runtime --identifier app.beedazzle.harness.node --entitlements "$ROOT/desktop/node.entitlements.plist" ${KEYCHAIN_ARGS[@]+"${KEYCHAIN_ARGS[@]}"} --sign "$SIGN_IDENTITY" "$APP/Contents/MacOS/node"
  # Exercise V8 before submitting: Node needs JIT permission under hardened runtime.
  "$APP/Contents/MacOS/node" -e 'let n=0; for(let i=0;i<100000;i++)n+=i; if(n!==4999950000)process.exit(1)'
  codesign --force --timestamp --options runtime ${KEYCHAIN_ARGS[@]+"${KEYCHAIN_ARGS[@]}"} --entitlements "$ROOT/desktop/app.entitlements.plist" --sign "$SIGN_IDENTITY" "$APP"
else
  codesign --force --timestamp=none ${KEYCHAIN_ARGS[@]+"${KEYCHAIN_ARGS[@]}"} --sign "$SIGN_IDENTITY" "$APP/Contents/MacOS/node"
  codesign --force --timestamp=none ${KEYCHAIN_ARGS[@]+"${KEYCHAIN_ARGS[@]}"} --entitlements "$ROOT/desktop/app.entitlements.plist" --sign "$SIGN_IDENTITY" "$APP"
fi
node "$ROOT/scripts/pack-extension.mjs" "$OUT/beedazzle-extension.zip"
xattr -d com.apple.FinderInfo "$APP" 2>/dev/null || true
codesign --verify --deep --strict "$APP"
if [[ "$RELEASE_MODE" == notarized ]]; then bash "$ROOT/scripts/notarize-macos.sh" "$APP" "$OUT"; fi
# Archive after stapling, preserving the notarization ticket.
ditto -c -k --keepParent "$APP" "$OUT/BeeDazzle-macOS-$ARCH.zip"
rm -rf "$OUT/BeeDazzle.app"
ditto "$APP" "$OUT/BeeDazzle.app"
xattr -d com.apple.FinderInfo "$OUT/BeeDazzle.app" 2>/dev/null || true
echo "Built $OUT/BeeDazzle.app"
