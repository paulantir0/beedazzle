#!/usr/bin/env bash
# Creates the throwaway VirtualBox VM "BeeDazzle Win Test" and installs Windows 11 in it, unattended
# and headless: 4 vCPUs, 6 GB of memory, a 64 GB dynamic disk, the Guest Additions, a local test
# account (its generated password stays in .state/password, gitignored), and the job runner that
# run-e2e.sh uses. Takes 30-60 minutes; then it powers the VM off (pass --keep-running to leave it on).
#   bash ops/windows-test-vm/create.sh [--keep-running]
source "$(dirname "$0")/common.sh"
keep=0; [[ "${1:-}" == --keep-running ]] && keep=1

vm_exists && die "\"$VM\" already exists. Start it with start.sh, or remove it with destroy.sh --yes first."
[[ -f "$ISO" ]] || die "no Windows ISO at $ISO (set BEE_VM_ISO)."
[[ -f "$ADDITIONS_ISO" ]] || die "no Guest Additions ISO at $ADDITIONS_ISO."
preflight_start

mkdir -p "$SHARE/inbox" "$SHARE/outbox"
chmod 700 "$STATE"
if [[ ! -s "$PASSWORD_FILE" ]]; then
  (umask 077; python3 -c 'import secrets, string; print("".join(secrets.choice(string.ascii_letters + string.digits) for _ in range(24)), end="")' >"$PASSWORD_FILE")
fi
password="$(cat "$PASSWORD_FILE")"
[[ "$password" =~ ^[A-Za-z0-9]{24}$ ]] || die "$PASSWORD_FILE is not a generated password; remove it and run again."
cp "$HERE/guest/runner.ps1" "$SHARE/runner.ps1"

# Windows 11 Pro's image in the ISO.
# (detect exits with 2 even when it reads the ISO fine.)
detected="$(VBoxManage unattended detect --iso="$ISO" --machine-readable 2>/dev/null || true)"
index="$(sed -n 's/^ImageIndex\([0-9]*\)="Windows 11 Pro (.*/\1/p' <<<"$detected" | sed -n 1p)"
[[ -n "$index" ]] || die "the ISO has no Windows 11 Pro image."
# The provisioning script as one encoded command (comment lines left out to keep it short).
provision="$(sed -e '/^[[:space:]]*#/d' -e "s/__USER__/$TEST_USER/g" -e "s/__PASSWORD__/$password/g" "$HERE/guest/provision.ps1" | iconv -f UTF-8 -t UTF-16LE | base64 -w0)"
(( ${#provision} < 7000 )) || die "guest/provision.ps1 is too long for one command line."

say "Creating \"$VM\"..."
VBoxManage createvm --name "$VM" --ostype Windows11_64 --register >/dev/null
config="$(VBoxManage showvminfo "$VM" --machinereadable | sed -n 's/^CfgFile="\(.*\)"$/\1/p')"
folder="$(dirname "$config")"
VBoxManage modifyvm "$VM" --cpus "$CPUS" --memory "$MEMORY_MB" --vram 128 --graphicscontroller vboxsvga \
  --firmware efi --tpm-type 2.0 --audio-enabled off --clipboard-mode disabled --drag-and-drop disabled \
  --description "Throwaway VM for BeeDazzle's native Windows app tests (ops/windows-test-vm in the BeeDazzle repo). Safe to delete with destroy.sh."
VBoxManage createmedium disk --filename "$folder/$VM.vdi" --size "$DISK_MB" --format VDI --variant Standard >/dev/null
VBoxManage storagectl "$VM" --name SATA --add sata --controller IntelAhci --portcount 4 --bootable on
VBoxManage storageattach "$VM" --storagectl SATA --port 0 --device 0 --type hdd --medium "$folder/$VM.vdi"
VBoxManage sharedfolder add "$VM" --name beetest --hostpath "$SHARE" --automount

say "Installing Windows 11 Pro (image $index), headless. This takes 30-60 minutes."
VBoxManage unattended install "$VM" --iso="$ISO" --image-index="$index" \
  --user="$TEST_USER" --user-password-file="$PASSWORD_FILE" --full-user-name='BeeDazzle Test' \
  --install-additions --additions-iso="$ADDITIONS_ISO" \
  --locale=en_US --country=US --time-zone=UTC --hostname=bee-win-test.local \
  --post-install-command="powershell.exe -NoProfile -ExecutionPolicy Bypass -EncodedCommand $provision" \
  --start-vm=headless >"$STATE/unattended.log" 2>&1 \
  || { grep -iv password "$STATE/unattended.log" | tail -n 20 >&2; die "the unattended install did not start (log: $STATE/unattended.log)."; }
# (It prints the password, so its output goes to .state, not the terminal.)

wait_runner 7200
VBoxManage controlvm "$VM" setvideomodehint 1280 800 32 || true
say "\"$VM\" is ready."
if (( keep )); then say "It is still running: run-e2e.sh, then stop.sh."; else bash "$HERE/stop.sh"; fi
