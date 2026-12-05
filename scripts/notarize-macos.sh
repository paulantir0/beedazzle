#!/bin/bash
set -euo pipefail
APP="${1:?Pass the built app bundle}"
OUT="${2:?Pass the output directory}"
PROFILE="${BEEDAZZLE_NOTARY_PROFILE:?Set a notarytool keychain profile; see docs/MACOS-DISTRIBUTION.md}"
KEYCHAIN_ARGS=()
if [[ -n "${BEEDAZZLE_SIGN_KEYCHAIN:-}" ]]; then KEYCHAIN_ARGS=(--keychain "$BEEDAZZLE_SIGN_KEYCHAIN"); fi

# Reject development/ad-hoc signatures before uploading anything to Apple.
for code in "$APP/Contents/MacOS/node" "$APP"; do
  info="$(codesign -dvvv "$code" 2>&1)"
  [[ "$info" == *'Authority=Developer ID Application:'* && "$info" == *'runtime)'* && "$info" == *'Timestamp='* ]] || {
    echo 'Notarization needs Developer ID Application signing, hardened runtime and a secure timestamp.' >&2; exit 1;
  }
done
codesign --verify --deep --strict "$APP"
mkdir -p "$OUT"
SUBMISSION="$OUT/BeeDazzle-notary-submission.zip"
REPORT="$OUT/notarization-result.json"
ditto -c -k --keepParent "$APP" "$SUBMISSION"
if ! xcrun notarytool submit "$SUBMISSION" --keychain-profile "$PROFILE" ${KEYCHAIN_ARGS[@]+"${KEYCHAIN_ARGS[@]}"} --wait --timeout 30m --output-format json > "$REPORT"; then
  echo "Notarization did not finish successfully. Inspect $REPORT; no release was produced." >&2; exit 1
fi
if ! node -e 'const r=JSON.parse(require("node:fs").readFileSync(process.argv[1],"utf8")); if(r.status!=="Accepted") { console.error("Apple notarization status: "+r.status); process.exit(1); }' "$REPORT"; then
  submission_id="$(node -e 'const r=JSON.parse(require("node:fs").readFileSync(process.argv[1],"utf8")); if(/^[a-f0-9-]{36}$/i.test(r.id)) process.stdout.write(r.id);' "$REPORT")"
  if [[ -n "$submission_id" ]]; then xcrun notarytool log "$submission_id" --keychain-profile "$PROFILE" ${KEYCHAIN_ARGS[@]+"${KEYCHAIN_ARGS[@]}"} "$OUT/notarization-log.json" || true; fi
  echo 'Apple rejected this build. Fix the notarization log; do not publish it as notarized.' >&2; exit 1
fi
xcrun stapler staple "$APP"
xcrun stapler validate "$APP"
codesign --verify --deep --strict "$APP"
spctl --assess --type execute --verbose=4 "$APP"
echo 'Apple accepted this build; its ticket is stapled and Gatekeeper accepts it.'
