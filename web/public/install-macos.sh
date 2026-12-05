#!/bin/bash
# Optional BeeDazzle installer. Source: https://github.com/paulantir0/beedazzle
# --allow-unnotarized explicitly permits removing quarantine from this app only.
set -euo pipefail

main() {
  local allow_preview=false launch=true archive='' manifest='' install_dir="$HOME/Applications"
  while [[ $# -gt 0 ]]; do
    case "$1" in
      --allow-unnotarized) allow_preview=true; shift ;;
      --no-open) launch=false; shift ;;
      --destination) install_dir="${2:?Provide an installation directory}"; shift 2 ;;
      --archive) archive="${2:?Provide a release ZIP}"; shift 2 ;;
      --manifest) manifest="${2:?Provide its release manifest}"; shift 2 ;;
      *) echo "Unknown installer option: $1" >&2; return 1 ;;
    esac
  done
  [[ "$(uname -s)" == Darwin && "$(uname -m)" == arm64 ]] || { echo 'This download requires an Apple Silicon Mac.' >&2; return 1; }
  [[ "$(sw_vers -productVersion | cut -d. -f1)" -ge 13 ]] || { echo 'BeeDazzle requires macOS 13 or later.' >&2; return 1; }
  if [[ "$launch" == true ]] && pgrep -x BeeDazzle >/dev/null; then echo 'Quit BeeDazzle from its menu bar, then run this installer again.' >&2; return 1; fi
  [[ -z "$archive" && -z "$manifest" || -n "$archive" && -n "$manifest" ]] || { echo 'Supply both --archive and --manifest, or neither.' >&2; return 1; }
  umask 077
  BEEDAZZLE_INSTALL_TEMP="$(mktemp -d "${TMPDIR:-/tmp}/beedazzle-install.XXXXXX")"
  BEEDAZZLE_INSTALL_STAGE=''; BEEDAZZLE_INSTALL_BACKUP=''; BEEDAZZLE_INSTALL_DEST=''
  trap cleanup EXIT
  if [[ -z "$manifest" ]]; then
    manifest="$BEEDAZZLE_INSTALL_TEMP/macos-release.json"
    curl --fail --show-error --location --proto '=https' --proto-redir '=https' https://beedazzle.app/download/macos-release.json -o "$manifest"
  fi
  local version file sha notarized
  version="$(plutil -extract version raw -o - "$manifest")"
  file="$(plutil -extract file raw -o - "$manifest")"
  sha="$(plutil -extract sha256 raw -o - "$manifest")"
  notarized="$(plutil -extract notarized raw -o - "$manifest")"
  [[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ && "$file" == "BeeDazzle-macOS-$version-arm64.zip" && "$sha" =~ ^[a-f0-9]{64}$ && "$(plutil -extract architecture raw -o - "$manifest")" == arm64 ]] || { echo 'Unexpected release manifest.' >&2; return 1; }
  [[ "$notarized" == true || "$notarized" == false ]] || { echo 'Invalid notarization status.' >&2; return 1; }
  if [[ "$notarized" == false ]]; then
    if [[ "$allow_preview" != true ]]; then
      echo 'This preview has not been notarized by Apple. Use Open Anyway, or explicitly opt in with --allow-unnotarized.' >&2; return 1
    fi
    echo 'You chose to install an unnotarized BeeDazzle preview. Quarantine will be removed from BeeDazzle.app only.'
  fi
  if [[ -z "$archive" ]]; then
    archive="$BEEDAZZLE_INSTALL_TEMP/release.zip"
    curl --fail --show-error --location --proto '=https' --proto-redir '=https' "https://beedazzle.app/download/$file" -o "$archive"
  fi
  [[ "$(shasum -a 256 "$archive" | awk '{print $1}')" == "$sha" ]] || { echo 'The download checksum is wrong. Your installed app was not changed.' >&2; return 1; }
  # Reject paths outside the app/ZIP metadata, traversal, and symbolic links before extraction.
  unzip -Z -1 "$archive" | awk '/(^\/|(^|\/)\.\.(\/|$))/ {exit 1} !/^(BeeDazzle\.app(\/|$)|__MACOSX\/)/ {exit 1}' || { echo 'Unexpected archive paths.' >&2; return 1; }
  if unzip -Z -l "$archive" | grep '^l' >/dev/null; then echo 'Unexpected symbolic link in release.' >&2; return 1; fi
  ditto -x -k "$archive" "$BEEDAZZLE_INSTALL_TEMP/unpacked"
  local app="$BEEDAZZLE_INSTALL_TEMP/unpacked/BeeDazzle.app"
  [[ "$(plutil -extract CFBundleIdentifier raw -o - "$app/Contents/Info.plist")" == app.beedazzle.harness && "$(plutil -extract CFBundleShortVersionString raw -o - "$app/Contents/Info.plist")" == "$version" ]] || { echo 'The archive does not contain the expected BeeDazzle version.' >&2; return 1; }
  codesign --verify --deep --strict "$app"
  if [[ "$notarized" == true ]]; then spctl --assess --type execute "$app"; fi
  mkdir -p "$install_dir"
  install_dir="$(cd "$install_dir" && pwd -P)"
  BEEDAZZLE_INSTALL_DEST="$install_dir/BeeDazzle.app"
  [[ ! -L "$BEEDAZZLE_INSTALL_DEST" ]] || { echo 'The destination is a symbolic link; choose another directory.' >&2; return 1; }
  if [[ -e "$BEEDAZZLE_INSTALL_DEST" ]]; then
    [[ -d "$BEEDAZZLE_INSTALL_DEST" ]] || { echo 'The destination is not an app directory.' >&2; return 1; }
    if lsof -t "$BEEDAZZLE_INSTALL_DEST/Contents/MacOS/BeeDazzle" >/dev/null 2>&1; then echo 'The installed copy is running. Quit it before updating.' >&2; return 1; fi
    [[ "$(plutil -extract CFBundleIdentifier raw -o - "$BEEDAZZLE_INSTALL_DEST/Contents/Info.plist")" == app.beedazzle.harness ]] || { echo 'Another app occupies the destination; nothing was replaced.' >&2; return 1; }
  fi
  BEEDAZZLE_INSTALL_STAGE="$(mktemp -d "$install_dir/.beedazzle-install.XXXXXX")"
  ditto "$app" "$BEEDAZZLE_INSTALL_STAGE/BeeDazzle.app"
  if [[ "$notarized" == false ]]; then
    # Do not clear all attributes or change Gatekeeper's system-wide settings.
    xattr -dr com.apple.quarantine "$BEEDAZZLE_INSTALL_STAGE/BeeDazzle.app" 2>/dev/null || true
    if xattr -lr "$BEEDAZZLE_INSTALL_STAGE/BeeDazzle.app" | grep 'com.apple.quarantine' >/dev/null; then echo 'Could not remove this app’s quarantine; use Open Anyway.' >&2; return 1; fi
  fi
  codesign --verify --deep --strict "$BEEDAZZLE_INSTALL_STAGE/BeeDazzle.app"
  if [[ -e "$BEEDAZZLE_INSTALL_DEST" ]]; then
    BEEDAZZLE_INSTALL_BACKUP="$install_dir/BeeDazzle-backup-$(date +%Y%m%d-%H%M%S)-$$.app"
    mv "$BEEDAZZLE_INSTALL_DEST" "$BEEDAZZLE_INSTALL_BACKUP"
  fi
  mv "$BEEDAZZLE_INSTALL_STAGE/BeeDazzle.app" "$BEEDAZZLE_INSTALL_DEST"
  echo "Installed BeeDazzle $version in $BEEDAZZLE_INSTALL_DEST"
  if [[ -n "$BEEDAZZLE_INSTALL_BACKUP" ]]; then echo "Previous copy kept at $BEEDAZZLE_INSTALL_BACKUP"; fi
  if [[ "$launch" == true ]]; then open "$BEEDAZZLE_INSTALL_DEST"; fi
}

cleanup() {
  local result=$?
  if [[ $result -ne 0 && -n "$BEEDAZZLE_INSTALL_BACKUP" && ! -e "$BEEDAZZLE_INSTALL_DEST" ]]; then mv "$BEEDAZZLE_INSTALL_BACKUP" "$BEEDAZZLE_INSTALL_DEST"; fi
  [[ -z "$BEEDAZZLE_INSTALL_STAGE" ]] || rm -rf "$BEEDAZZLE_INSTALL_STAGE"
  rm -rf "$BEEDAZZLE_INSTALL_TEMP"
  exit "$result"
}

main "$@"
