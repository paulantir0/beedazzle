#!/bin/bash
# BeeDazzle installer for Linux (x86-64). Source: https://github.com/paulantir0/beedazzle
#   curl -fsSL https://beedazzle.app/install-linux.sh | bash
#   ... | bash -s -- --no-open             install without starting it
#   ... | bash -s -- --background          start it without its window, as at login (in-app updates)
#   ... | bash -s -- --destination DIR     install in DIR/BeeDazzle (default ~/.local/opt)
#   ... | bash -s -- --uninstall           remove the app, its menu entry and beedazzle:// links (your settings stay)
# It installs for your user only: no sudo, nothing outside your home folder.
set -euo pipefail

main() {
  close_inherited_sockets
  local launch=true archive='' manifest='' parent="$HOME/.local/opt" uninstall=false
  BEEDAZZLE_INSTALL_ARGS=()
  while [[ $# -gt 0 ]]; do
    case "$1" in
      --no-open) launch=false; shift ;;
      --background) BEEDAZZLE_INSTALL_ARGS=(--background); shift ;;
      --destination) parent="${2:?Provide an installation directory}"; shift 2 ;;
      --archive) archive="${2:?Provide a release archive}"; shift 2 ;;
      --manifest) manifest="${2:?Provide its release manifest}"; shift 2 ;;
      --uninstall) uninstall=true; shift ;;
      *) echo "Unknown installer option: $1" >&2; return 1 ;;
    esac
  done
  [[ "$(uname -s)" == Linux ]] || { echo 'This installer is for Linux. On a Mac or Windows PC, see https://beedazzle.app/docs.' >&2; return 1; }
  [[ "$(uname -m)" == x86_64 ]] || { echo 'This download is for 64-bit Intel and AMD (x86-64) computers.' >&2; return 1; }
  [[ "$(id -u)" != 0 ]] || { echo 'Run this installer as your own user, not as root or with sudo.' >&2; return 1; }
  [[ -z "$archive" && -z "$manifest" || -n "$archive" && -n "$manifest" ]] || { echo 'Supply both --archive and --manifest, or neither.' >&2; return 1; }
  mkdir -p "$parent"
  parent="$(cd "$parent" && pwd -P)"
  # The menu entry's Exec line can quote spaces, but not these.
  [[ "$parent" != *[\"\`\$\\%]* && "$parent" != *$'\n'* ]] || { echo 'Choose an installation folder without quotes, $, %, backslashes or line breaks in its path.' >&2; return 1; }
  local dest="$parent/BeeDazzle" data="${XDG_DATA_HOME:-$HOME/.local/share}"
  [[ "$data" == /* ]] || data="$HOME/.local/share"
  local desktop_file="$data/applications/beedazzle.desktop" icon="$data/icons/hicolor/256x256/apps/beedazzle.png" link="$HOME/.local/bin/beedazzle"
  [[ ! -L "$dest" ]] || { echo 'The destination is a symbolic link; choose another folder.' >&2; return 1; }
  if [[ -e "$dest" ]] && ! is_ours "$dest"; then echo "$dest is not a BeeDazzle folder; nothing was changed." >&2; return 1; fi

  if [[ "$uninstall" == true ]]; then
    [[ -e "$dest" ]] || { echo "BeeDazzle is not installed in $dest."; return 0; }
    stop_running "$dest"
    rm -rf -- "$dest"
    remove_ours "$desktop_file" "$dest/BeeDazzle"
    remove_ours "${XDG_CONFIG_HOME:-$HOME/.config}/autostart/beedazzle.desktop" "$dest/BeeDazzle"
    # beedazzle:// links: only once the menu entry is gone (another copy may have written it since).
    if [[ ! -e "$desktop_file" ]]; then
      forget_links
      command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database -q "$(dirname "$desktop_file")" 2>/dev/null || true
    fi
    if [[ -L "$link" && "$(readlink -- "$link")" == "$dest/BeeDazzle" ]]; then rm -f -- "$link"; fi
    if [[ -f "$icon" && ! -e "$desktop_file" ]]; then rm -f -- "$icon"; refresh_icons "$data/icons/hicolor"; fi
    echo "Removed BeeDazzle from $dest. Your settings and connections are still in ${XDG_DATA_HOME:-$HOME/.local/share}/beedazzle; delete that folder too if you want them gone."
    if compgen -G "$parent/BeeDazzle-backup-*" >/dev/null; then echo "Copies kept by earlier updates are still in $parent (BeeDazzle-backup-*)."; fi
    return 0
  fi

  umask 077
  BEEDAZZLE_INSTALL_TEMP="$(mktemp -d "${TMPDIR:-/tmp}/beedazzle-install.XXXXXX")"
  BEEDAZZLE_INSTALL_STAGE=''; BEEDAZZLE_INSTALL_BACKUP=''; BEEDAZZLE_INSTALL_DEST="$dest"; BEEDAZZLE_INSTALL_STOPPED=false
  trap cleanup EXIT
  if [[ -z "$manifest" ]]; then
    manifest="$BEEDAZZLE_INSTALL_TEMP/linux-release.json"
    fetch https://beedazzle.app/download/linux-release.json "$manifest"
  fi
  local version file sha
  version="$(field version "$manifest")"; file="$(field file "$manifest")"; sha="$(field sha256 "$manifest")"
  [[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ && "$file" == "BeeDazzle-linux-$version-x64.tar.gz" && "$sha" =~ ^[a-f0-9]{64}$ && "$(field architecture "$manifest")" == x64 ]] || { echo 'Unexpected release manifest.' >&2; return 1; }
  if [[ -z "$archive" ]]; then
    archive="$BEEDAZZLE_INSTALL_TEMP/release.tar.gz"
    fetch "https://beedazzle.app/download/$file" "$archive"
  fi
  [[ "$(checksum "$archive")" == "$sha" ]] || { echo 'The download checksum is wrong. Your installed app was not changed.' >&2; return 1; }
  # Only plain files and folders under BeeDazzle/, with no absolute paths or "..", before extraction.
  tar -tzf "$archive" | awk '/(^\/|(^|\/)\.\.(\/|$))/ {bad=1} !/^BeeDazzle(\/|$)/ {bad=1} END {exit bad}' || { echo 'Unexpected archive paths.' >&2; return 1; }
  tar -tvzf "$archive" | awk 'substr($0, 1, 1) != "-" && substr($0, 1, 1) != "d" {bad=1} END {exit bad}' || { echo 'Unexpected link or special file in the release.' >&2; return 1; }
  BEEDAZZLE_INSTALL_STAGE="$(mktemp -d "$parent/.beedazzle-install.XXXXXX")"
  tar -xzf "$archive" -C "$BEEDAZZLE_INSTALL_STAGE" --no-same-owner --no-same-permissions
  local app="$BEEDAZZLE_INSTALL_STAGE/BeeDazzle"
  [[ "$(tr -d '\r\n' < "$app/VERSION")" == "$version" && -f "$app/desktop/host/host.mjs" && -f "$app/resources/app/package.json" && -x "$app/BeeDazzle" && -x "$app/beedazzle" ]] || { echo 'The archive does not contain the expected BeeDazzle version.' >&2; return 1; }
  # The bundled Electron, run as plain Node (no window): it fails here when libraries it needs are missing.
  local err
  if ! err="$(ELECTRON_RUN_AS_NODE=1 "$app/beedazzle" -e 'process.exit(0)' </dev/null 2>&1 >/dev/null)"; then
    echo 'BeeDazzle does not run on this system. It needs a desktop Linux with GTK 3, NSS and ALSA libraries (glibc 2.28 or later).' >&2
    [[ -z "$err" ]] || printf '%s\n' "${err%%$'\n'*}" >&2
    return 1
  fi

  if [[ -e "$dest" ]]; then
    stop_running "$dest"
    BEEDAZZLE_INSTALL_BACKUP="$parent/BeeDazzle-backup-$(date +%Y%m%d-%H%M%S)-$$"
    mv -- "$dest" "$BEEDAZZLE_INSTALL_BACKUP"
  fi
  mv -- "$app" "$dest"

  # Menu entry, icon and the `beedazzle` command. Readable by others like any menu entry.
  # StartupWMClass is the window class Electron takes from desktopName (beedazzle.desktop), so the
  # dock groups the window under this entry and its icon. The entry also opens beedazzle:// links
  # (the website's Install button for an app's mod): %u passes the link to the app.
  umask 022
  mkdir -p "$(dirname "$desktop_file")" "$(dirname "$icon")"
  install -m 644 -- "$dest/beedazzle.png" "$icon"
  refresh_icons "$data/icons/hicolor"
  printf '%s\n' '[Desktop Entry]' 'Type=Application' 'Name=BeeDazzle' 'Comment=Change any website or app by asking' \
    "Exec=\"$dest/BeeDazzle\" %u" 'Icon=beedazzle' 'Terminal=false' 'StartupNotify=false' 'StartupWMClass=beedazzle' 'Categories=Utility;' \
    'MimeType=x-scheme-handler/beedazzle;' > "$desktop_file.tmp"
  mv -- "$desktop_file.tmp" "$desktop_file"
  if [[ ! -e "$link" || -L "$link" ]]; then
    mkdir -p "$(dirname "$link")"
    ln -sfn -- "$dest/BeeDazzle" "$link"
  fi
  command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database -q "$(dirname "$desktop_file")" 2>/dev/null || true
  # The default for beedazzle:// links, for this user only (mimeapps.list in ~/.config).
  command -v xdg-mime >/dev/null 2>&1 && xdg-mime default beedazzle.desktop x-scheme-handler/beedazzle >/dev/null 2>&1 || true

  echo "Installed BeeDazzle $version in $dest"
  if [[ -n "$BEEDAZZLE_INSTALL_BACKUP" ]]; then echo "Previous copy kept at $BEEDAZZLE_INSTALL_BACKUP (delete it once this one works)."; fi
  case ":$PATH:" in *":$HOME/.local/bin:"*) ;; *) echo "Tip: add ~/.local/bin to your PATH to start it with the beedazzle command." ;; esac
  if [[ "$launch" == true ]]; then
    start_app "$dest"
    echo 'BeeDazzle is starting.'
  fi
}

# Starts the copy in $1 in its own session, so it outlives this script (and the app that ran it).
start_app() {
  if ! { command -v setsid >/dev/null 2>&1 && setsid -f "$1/BeeDazzle" ${BEEDAZZLE_INSTALL_ARGS[@]+"${BEEDAZZLE_INSTALL_ARGS[@]}"} </dev/null >/dev/null 2>&1; }; then
    nohup "$1/BeeDazzle" ${BEEDAZZLE_INSTALL_ARGS[@]+"${BEEDAZZLE_INSTALL_ARGS[@]}"} </dev/null >/dev/null 2>&1 &
  fi
}

# Run by the app to update itself, this script inherits whatever the app had open without close-on-exec
# (a listening socket, say): closed here, so the copy it starts gets none of it and can open its own.
close_inherited_sockets() {
  local fd
  for fd in /proc/$$/fd/*; do
    fd="${fd##*/}"
    [[ "$fd" =~ ^[0-9]+$ && "$fd" -gt 2 && "$(readlink -- "/proc/$$/fd/$fd" 2>/dev/null)" == socket:* ]] && eval "exec $fd>&-" 2>/dev/null
  done
  return 0
}

# A folder this installer made: it has VERSION and the companion.
is_ours() { [[ -d "$1" && -f "$1/VERSION" && -f "$1/desktop/companion.mjs" ]]; }

# Removes a .desktop file only when it starts our launcher (Exec="<dest>/BeeDazzle", with or without
# arguments after it).
remove_ours() { if [[ -f "$1" ]] && grep -qF "Exec=\"$2\"" "$1"; then rm -f -- "$1"; fi; }
# Takes out the line `xdg-mime default` added to mimeapps.list for beedazzle:// links, and only that
# line; the file stays where it is (it may be a link into a dotfiles folder).
forget_links() {
  local list="${XDG_CONFIG_HOME:-$HOME/.config}/mimeapps.list" ours='x-scheme-handler/beedazzle=beedazzle\.desktop;\{0,1\}' rest
  [[ -f "$list" ]] && grep -qx -- "$ours" "$list" || return 0
  rest="$(grep -vx -- "$ours" "$list" || true)"
  printf '%s\n' "$rest" > "$list"
}
# The dock and menus look icons up in the theme's icon-theme.cache, if there is one, and GTK trusts
# it as long as it isn't older than the theme folder. An older cache made by another installer
# doesn't list ours, and copying a file into an existing subfolder leaves the theme folder's time
# alone, so BeeDazzle would show a generic icon. Touching the folder makes GTK ignore a stale cache;
# rebuilding it (where the tool is installed) puts ours in.
refresh_icons() {
  [[ -d "$1" ]] || return 0
  touch -- "$1" 2>/dev/null || true
  if [[ -f "$1/icon-theme.cache" ]] && command -v gtk-update-icon-cache >/dev/null 2>&1; then gtk-update-icon-cache -q -f -t -- "$1" 2>/dev/null || true; fi
}

fetch() {
  if command -v curl >/dev/null 2>&1; then curl --fail --silent --show-error --location --proto '=https' --proto-redir '=https' "$1" -o "$2"
  elif command -v wget >/dev/null 2>&1; then wget -q --https-only -O "$2" "$1"
  else echo 'Install curl or wget, then run this again.' >&2; return 1; fi
}

checksum() { if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | awk '{print $1}'; else shasum -a 256 "$1" | awk '{print $1}'; fi; }

# One "key": "value" line of the manifest (the stage script writes one field per line).
field() { sed -n "s/^  \"$1\": \"\\([^\"]*\\)\",\\{0,1\\}\$/\\1/p" "$2" | head -n 1; }

# Processes running this copy's beedazzle (the app, its Electron helpers and the companion), or the
# node of an older copy being updated. BeeDazzle never force-quits: it asks the copy to stop.
# An agent app's MCP proxy (beedazzle or node running desktop/mcp-stdio.mjs, started by Claude
# Desktop, Cursor…) does not count: Linux lets the folder move under it, and it reconnects to the new copy.
running_pids() {
  local exe pid args target
  for exe in /proc/[0-9]*/exe; do
    pid="${exe#/proc/}"; pid="${pid%/exe}"
    target="$(readlink -- "$exe" 2>/dev/null)" || continue
    [[ "$target" == "$1/beedazzle" || "$target" == "$1/node" ]] || continue
    args=(); mapfile -d '' -t args 2>/dev/null < "/proc/$pid/cmdline" || true
    [[ "${args[1]:-}" == "$1/desktop/mcp-stdio.mjs" ]] && continue
    echo "$pid"
  done
  return 0
}
stop_running() {
  [[ -n "$(running_pids "$1")" ]] || return 0
  BEEDAZZLE_INSTALL_STOPPED=true
  echo 'Asking the running BeeDazzle to quit…'
  "$1/BeeDazzle" --quit </dev/null >/dev/null 2>&1 || true
  local i
  for i in $(seq 1 50); do [[ -n "$(running_pids "$1")" ]] || return 0; sleep 0.3; done
  echo 'BeeDazzle is still running. Quit it from its window, then run this installer again.' >&2
  return 1
}

cleanup() {
  local result=$?
  if [[ $result -ne 0 && -n "$BEEDAZZLE_INSTALL_BACKUP" && ! -e "$BEEDAZZLE_INSTALL_DEST" ]]; then mv -- "$BEEDAZZLE_INSTALL_BACKUP" "$BEEDAZZLE_INSTALL_DEST"; fi
  # It was running before this update stopped it: the copy that is back starts again the same way.
  if [[ $result -ne 0 && "${BEEDAZZLE_INSTALL_STOPPED:-false}" == true ]] && is_ours "$BEEDAZZLE_INSTALL_DEST" && [[ -z "$(running_pids "$BEEDAZZLE_INSTALL_DEST")" ]]; then
    echo 'The update did not finish; starting the previous copy again.' >&2
    start_app "$BEEDAZZLE_INSTALL_DEST"
  fi
  [[ -z "$BEEDAZZLE_INSTALL_STAGE" ]] || rm -rf -- "$BEEDAZZLE_INSTALL_STAGE"
  rm -rf -- "$BEEDAZZLE_INSTALL_TEMP"
  exit "$result"
}

main "$@"
