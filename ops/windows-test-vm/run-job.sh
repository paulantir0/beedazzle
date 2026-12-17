#!/usr/bin/env bash
# Runs one job in "BeeDazzle Win Test": a folder with a job.ps1 (and whatever it needs) is copied into
# the VM and run there, elevated, on its desktop (guest/runner.ps1). Starts the VM if it is off and,
# unless --keep-running, powers it off afterwards. Prints the job's output; its outbox (output.log,
# error.log, results\) lands in .state/results/<id>. Exits with the job's exit code.
#   bash ops/windows-test-vm/run-job.sh <folder> [--keep-running] [--timeout <minutes>]
source "$(dirname "$0")/common.sh"
src="${1:-}"; shift || true
keep=0 minutes=60
while (( $# )); do
  case "$1" in
    --keep-running) keep=1; shift ;;
    --timeout) minutes="$2"; shift 2 ;;
    *) die "unknown option $1" ;;
  esac
done
[[ -f "$src/job.ps1" ]] || die "usage: run-job.sh <folder with job.ps1> [--keep-running] [--timeout <minutes>]"
[[ "$minutes" =~ ^[0-9]+$ ]] || die "--timeout takes minutes."
vm_exists || die "\"$VM\" does not exist yet: run create.sh."

bash "$HERE/start.sh"
id="$(date +%Y%m%d-%H%M%S)-$$"
job="$SHARE/inbox/$id"
mkdir -p "$job"
cp -r "$src"/. "$job/"
rm -f "$job/ready"
touch "$job/ready"
say "Job $id is in the VM; waiting for it (up to $minutes min)..."
out="$SHARE/outbox/$id"
deadline=$(( $(date +%s) + minutes * 60 ))
until [[ -f "$out/exit.txt" ]]; do
  vm_running || die "the VM stopped during the job."
  (( $(date +%s) < deadline )) || die "the job did not finish within $minutes min; it is still in the VM (C:\\BeeTest\\jobs\\$id)."
  sleep 5
done
code="$(tr -dc '0-9-' <"$out/exit.txt")"
mkdir -p "$STATE/results"
rm -rf "$STATE/results/$id"; mv "$out" "$STATE/results/$id"
cat "$STATE/results/$id/output.log" 2>/dev/null | tail -n 80 >&2 || true
[[ -s "$STATE/results/$id/error.log" ]] && { say "--- error.log"; tail -n 30 "$STATE/results/$id/error.log" >&2; }
say ""
say "Job $id exited with ${code:-?}. Results: $STATE/results/$id"
(( keep )) || bash "$HERE/stop.sh"
exit "${code:-1}"
