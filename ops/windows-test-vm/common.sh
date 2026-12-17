# Shared by the scripts in ops/windows-test-vm (README.md). Sourced, not run.
# Every VirtualBox command here names VM, the throwaway test VM, and nothing else: the other VMs on
# this machine belong to other projects and are never started, changed or snapshotted.
set -euo pipefail

VM='BeeDazzle Win Test'
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
ISO="${BEE_VM_ISO:-$HOME/Documents/VirtualBox ISO Images/Win11_25H2_English_x64_v2.iso}"
ADDITIONS_ISO='/usr/share/virtualbox/VBoxGuestAdditions.iso'
# Gitignored: the test account's password and the folder shared with the VM (jobs in, results out).
STATE="${BEE_VM_STATE:-$HERE/.state}"
SHARE="$STATE/share"
PASSWORD_FILE="$STATE/password"
TEST_USER='beetest'
CPUS=4
MEMORY_MB=6144
DISK_MB=65536
MIN_FREE_GB=10

say() { printf '%s\n' "$*" >&2; }
die() { say "Error: $*"; exit 1; }

vm_exists() { VBoxManage list vms | grep -Fq "\"$VM\" {"; }
vm_running() { VBoxManage list runningvms | grep -Fq "\"$VM\" {"; }
# Other VMs that are running now (one line each), ours excluded.
others_running() { VBoxManage list runningvms | grep -Fv "\"$VM\" {" || true; }

# MemAvailable from /proc/meminfo, in whole GiB.
free_gb() { awk '/^MemAvailable:/ { printf "%d", $2 / 1048576 }' /proc/meminfo; }

# Before starting the VM: enough memory for it and the rest of this machine's work, and no other VM
# running (this machine runs at most one).
preflight_start() {
  local free others
  free="$(free_gb)"
  (( free >= MIN_FREE_GB )) || die "only ${free} GB of memory is free; the VM needs ${MIN_FREE_GB} GB free before it starts. Try again later."
  others="$(others_running)"
  [[ -z "$others" ]] || die "another VM is running, and this machine runs at most one at a time:
$others"
}

# Waits for the job runner inside the VM to report in (it rewrites share/alive every few seconds).
wait_runner() {
  local timeout="${1:-900}" start now age
  start="$(date +%s)"
  say "Waiting for the VM's job runner (up to $((timeout / 60)) min)..."
  while :; do
    now="$(date +%s)"
    if [[ -f "$SHARE/alive" ]]; then
      age=$(( now - $(stat -c %Y "$SHARE/alive") ))
      (( age < 30 )) && { say "The runner is up."; return 0; }
    fi
    vm_running || die "the VM is not running."
    (( now - start < timeout )) || die "the runner did not report in within $((timeout / 60)) min. Look at the VM: VBoxManage showvminfo \"$VM\"; its log is C:\\BeeTest\\provision.log and runner.log inside it."
    sleep 10
  done
}
