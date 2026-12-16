#!/usr/bin/env bash
# Runs test/windows-native-e2e inside "BeeDazzle Win Test" on a real Windows 11 desktop, with
# Defender on, then powers the VM off. It takes the bundle and the fixtures from a CI run of
# .github/workflows/windows-native.yml (the newest finished one on this branch by default), or
# from local files.
#   bash ops/windows-test-vm/run-e2e.sh [--run <run id>] [--bundle <BeeDazzle-windows-x64.zip> --targets <folder>]
#                                       [--only win32,wpf] [--keep-running]
# Results (output.log, screenshots, results.json) land in ops/windows-test-vm/.state/results/<job>.
source "$(dirname "$0")/common.sh"
run='' bundle='' targets='' only='' keep=0
while (( $# )); do
  case "$1" in
    --run) run="$2"; shift 2 ;;
    --bundle) bundle="$2"; shift 2 ;;
    --targets) targets="$2"; shift 2 ;;
    --only) only="$2"; shift 2 ;;
    --keep-running) keep=1; shift ;;
    *) die "unknown option $1" ;;
  esac
done
[[ "$only" =~ ^[a-z0-9,-]*$ ]] || die "--only takes fixture kinds like win32,wpf."
vm_exists || die "\"$VM\" does not exist yet: run create.sh."

if [[ -z "$bundle" || -z "$targets" ]]; then
  branch="$(git -C "$REPO" rev-parse --abbrev-ref HEAD)"
  if [[ -z "$run" ]]; then
    run="$(gh run list --repo paulantir0/beedazzle --workflow windows-native.yml --branch "$branch" --status completed --limit 1 --json databaseId --jq '.[0].databaseId')"
    [[ -n "$run" ]] || die "no finished windows-native.yml run on $branch; push it, or pass --bundle and --targets."
  fi
  downloads="$STATE/downloads/$run"
  if [[ ! -d "$downloads/targets" || ! -d "$downloads/bundle" ]]; then
    say "Downloading the fixtures and the bundle of run $run..."
    rm -rf "$downloads"; mkdir -p "$downloads"
    gh run download "$run" --repo paulantir0/beedazzle -n windows-native-targets -D "$downloads/targets"
    gh run download "$run" --repo paulantir0/beedazzle -n windows-native-bundle -D "$downloads/bundle"
  fi
  bundle="$downloads/bundle/BeeDazzle-windows-x64.zip"; targets="$downloads/targets"
fi
[[ -f "$bundle" ]] || die "no bundle at $bundle."
[[ -d "$targets" ]] || die "no fixtures folder at $targets."

bash "$HERE/start.sh"
id="$(date +%Y%m%d-%H%M%S)"
job="$SHARE/inbox/$id"
mkdir -p "$job/e2e"
cp "$bundle" "$job/bundle.zip"
cp -r "$targets" "$job/targets"
cp "$REPO"/test/windows-native-e2e/{e2e.test.mjs,lib.mjs,probe.cs} "$job/e2e/"
sed "s/__ONLY__/$only/" "$HERE/guest/e2e-job.ps1" >"$job/job.ps1"
touch "$job/ready"
say "Job $id is in the VM's inbox; waiting for it (up to 60 min)..."

out="$SHARE/outbox/$id"
for _ in $(seq 1 720); do [[ -f "$out/exit.txt" ]] && break; vm_running || die "the VM stopped during the job."; sleep 5; done
[[ -f "$out/exit.txt" ]] || die "the job did not finish within 60 minutes; it is still in the VM (C:\\BeeTest\\jobs\\$id)."
code="$(tr -dc '0-9-' <"$out/exit.txt")"
mkdir -p "$STATE/results"
rm -rf "$STATE/results/$id"; mv "$out" "$STATE/results/$id"
tail -n 60 "$STATE/results/$id/output.log" >&2 || true
say ""
say "Job $id exited with $code. Results: $STATE/results/$id"
(( keep )) || bash "$HERE/stop.sh"
exit "${code:-1}"
