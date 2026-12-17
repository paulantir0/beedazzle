#!/usr/bin/env bash
# Runs test/windows-native-e2e inside "BeeDazzle Win Test" on a real Windows 11 desktop, with
# Defender on, then powers the VM off. It takes the bundle and the fixtures from a CI run of
# .github/workflows/windows-native.yml (the newest finished one on this branch by default; pass
# --run <id> for a hand-started run that merged the engine and kits in), or from local files.
#   bash ops/windows-test-vm/run-e2e.sh [--run <run id>] [--bundle <BeeDazzle-windows-x64.zip> --targets <folder>]
#                                       [--only win32,wpf] [--real-only calculator,paint,ise] [--keep-running]
# --real-only skips the fixtures and runs only the real-PC part (discovery and those apps).
# Results (output.log, screenshots, results.json) land in ops/windows-test-vm/.state/results/<job>.
source "$(dirname "$0")/common.sh"
run='' bundle='' targets='' only='' real='' skip=0 keep=0
while (( $# )); do
  case "$1" in
    --run) run="$2"; shift 2 ;;
    --bundle) bundle="$2"; shift 2 ;;
    --targets) targets="$2"; shift 2 ;;
    --only) only="$2"; shift 2 ;;
    --real-only) real="$2"; skip=1; shift 2 ;;
    --keep-running) keep=1; shift ;;
    *) die "unknown option $1" ;;
  esac
done
[[ "$only" =~ ^[a-z0-9,-]*$ && "$real" =~ ^[a-z0-9,-]*$ ]] || die "--only and --real-only take kinds like win32,wpf."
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

job="$(mktemp -d)"
trap 'rm -rf "$job"' EXIT
mkdir -p "$job/e2e"
cp "$bundle" "$job/bundle.zip"
cp -r "$targets" "$job/targets"
cp "$REPO"/test/windows-native-e2e/{e2e.test.mjs,real-apps.test.mjs,discover-apps.mjs,lib.mjs,probe.cs} "$job/e2e/"
mkdir -p "$job/e2e/targets/winforms-fx" && cp "$REPO"/test/windows-native-e2e/targets/winforms-fx/Fixture.cs "$job/e2e/targets/winforms-fx/"
sed -e "s/__ONLY__/$only/" -e "s/__REAL_ONLY__/$real/" -e "s/__SKIP_E2E__/$skip/" "$HERE/guest/e2e-job.ps1" >"$job/job.ps1"
args=(); (( keep )) && args+=(--keep-running)
bash "$HERE/run-job.sh" "$job" "${args[@]}"
