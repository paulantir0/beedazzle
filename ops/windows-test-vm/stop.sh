#!/usr/bin/env bash
# Shuts "BeeDazzle Win Test" down (the power button, so Windows shuts down normally); if it is still
# running after 3 minutes, powers it off.
source "$(dirname "$0")/common.sh"
vm_exists || die "\"$VM\" does not exist."
vm_running || { say "\"$VM\" is not running."; exit 0; }
say "Shutting \"$VM\" down..."
VBoxManage controlvm "$VM" acpipowerbutton
for _ in $(seq 1 36); do vm_running || { say "It is off."; exit 0; }; sleep 5; done
say "It did not shut down within 3 minutes; powering it off."
VBoxManage controlvm "$VM" poweroff
