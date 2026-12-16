#!/usr/bin/env bash
# Deletes "BeeDazzle Win Test" with its disk, the test account's password and the shared folder.
# Results in .state/results stay. Only this VM, by name.
#   bash ops/windows-test-vm/destroy.sh --yes
source "$(dirname "$0")/common.sh"
[[ "${1:-}" == --yes ]] || die "this deletes \"$VM\" and its disk. Run it with --yes."
if vm_exists; then
  vm_running && bash "$HERE/stop.sh"
  VBoxManage unregistervm "$VM" --delete
  say "Deleted \"$VM\"."
else say "\"$VM\" does not exist."; fi
rm -rf "$SHARE" "$PASSWORD_FILE"
