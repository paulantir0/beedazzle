#!/usr/bin/env bash
# Starts "BeeDazzle Win Test" headless (after checking memory and that no other VM runs) and waits
# for its job runner. Power it off with stop.sh when you are done testing.
source "$(dirname "$0")/common.sh"
vm_exists || die "\"$VM\" does not exist yet: run create.sh."
cp "$HERE/guest/runner.ps1" "$SHARE/runner.ps1"
if vm_running; then say "\"$VM\" is already running."
else
  preflight_start
  say "Starting \"$VM\"..."
  VBoxManage startvm "$VM" --type headless >/dev/null
fi
wait_runner 900
VBoxManage controlvm "$VM" setvideomodehint 1280 800 32 || true
