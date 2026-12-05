#!/bin/bash
# GitHub-hosted macOS runner only. Never store signing material in the repository.
set -euo pipefail
set +x
umask 077
: "${RUNNER_TEMP:?Run this only in GitHub Actions}"
: "${GITHUB_ENV:?Run this only in GitHub Actions}"
for name in MACOS_CERTIFICATE_P12_BASE64 MACOS_CERTIFICATE_PASSWORD APPLE_ID APPLE_APP_SPECIFIC_PASSWORD APPLE_TEAM_ID; do
  if [[ -z "${!name:-}" ]]; then echo "Missing Actions secret: $name. See docs/MACOS-DISTRIBUTION.md." >&2; exit 1; fi
done
SIGN_DIR="$(mktemp -d "$RUNNER_TEMP/beedazzle-signing.XXXXXX")"
export BEEDAZZLE_SIGN_DIR="$SIGN_DIR"
KEYCHAIN="$SIGN_DIR/release.keychain-db"
KEYCHAIN_PASSWORD="$(openssl rand -hex 32)"
keep_keychain=false
cleanup() {
  rm -f "$SIGN_DIR/certificate.p12"
  if [[ "$keep_keychain" != true ]]; then security delete-keychain "$KEYCHAIN" >/dev/null 2>&1 || true; rm -rf "$SIGN_DIR"; fi
}
trap cleanup EXIT
python3 - <<'PY'
import base64, os
from pathlib import Path
Path(os.environ['BEEDAZZLE_SIGN_DIR'], 'certificate.p12').write_bytes(base64.b64decode(os.environ['MACOS_CERTIFICATE_P12_BASE64'], validate=True))
PY
security create-keychain -p "$KEYCHAIN_PASSWORD" "$KEYCHAIN"
security set-keychain-settings -lut 3600 "$KEYCHAIN"
security unlock-keychain -p "$KEYCHAIN_PASSWORD" "$KEYCHAIN"
security import "$SIGN_DIR/certificate.p12" -k "$KEYCHAIN" -P "$MACOS_CERTIFICATE_PASSWORD" -T /usr/bin/codesign >/dev/null
security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$KEYCHAIN_PASSWORD" "$KEYCHAIN" >/dev/null
xcrun notarytool store-credentials beedazzle-release --keychain "$KEYCHAIN" --apple-id "$APPLE_ID" --team-id "$APPLE_TEAM_ID" --password "$APPLE_APP_SPECIFIC_PASSWORD" >/dev/null
printf 'BEEDAZZLE_SIGN_KEYCHAIN=%s\nBEEDAZZLE_NOTARY_PROFILE=beedazzle-release\nBEEDAZZLE_SIGN_DIR=%s\n' "$KEYCHAIN" "$SIGN_DIR" >> "$GITHUB_ENV"
keep_keychain=true
