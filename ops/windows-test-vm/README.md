# The throwaway Windows test VM

"BeeDazzle Win Test" is a VirtualBox VM on this Linux machine for running the native Windows apps
test (test/windows-native-e2e) on a real Windows 11 desktop, with Defender on, which GitHub's runners
don't give. CI builds what it needs (.github/workflows/windows-native.yml); the VM only runs it.

Only this VM is ever touched, by name. The other VMs on this machine ("Windows 11 25H2…", "Windows 11
Footnote QA") belong to other projects: the scripts never start, change or snapshot them, and refuse to
start this one while any other VM is running. They also refuse to start it unless 10 GB of memory is
free. Power it off when you are not testing (run-e2e.sh does that by itself).

| Script | Does |
| --- | --- |
| `create.sh [--keep-running]` | creates the VM and installs Windows 11 Pro unattended, headless (30–60 min), then powers it off |
| `start.sh` | starts it headless and waits for its job runner |
| `run-e2e.sh [--run <id>] [--bundle <zip> --targets <dir>] [--only win32,wpf] [--real-only calculator,paint,ise] [--keep-running]` | runs the e2e and the real-PC part (test/windows-native-e2e/real-apps.test.mjs) in it, or with `--real-only` that part alone, collects the results, powers it off |
| `run-job.sh <folder> [--keep-running] [--timeout <min>]` | runs any folder with a `job.ps1` in it (for looking into something by hand) |
| `stop.sh` | shuts Windows down (power button); powers off after 3 min if it hangs |
| `destroy.sh --yes` | deletes the VM, its disk, the password and the shared folder (results stay) |

## The VM

Windows 11 Pro 25H2 from `~/Documents/VirtualBox ISO Images/Win11_25H2_English_x64_v2.iso`, 4 vCPUs,
6 GB of memory, a 64 GB dynamic disk, EFI with a TPM 2.0, NAT networking, no clipboard or drag and
drop, Guest Additions from `/usr/share/virtualbox/VBoxGuestAdditions.iso`. VirtualBox's unattended
install creates a local administrator account `beetest`; its password is generated on the first run
and kept only in `.state/password` (gitignored, mode 600; VirtualBox also keeps a copy in the VM's own
unattended files). Windows signs in as `beetest` after every restart, never sleeps or locks, and does
not restart for updates while signed in (guest/provision.ps1). Defender, SmartScreen and UAC stay as
Windows ships them.

## How jobs get in

The VM shares one folder with this machine, `.state/share` (`\\VBOXSVR\beetest` inside). At every
sign-in a scheduled task starts `guest/runner.ps1` elevated on the desktop. It picks up a job folder
from `inbox\`, copies it to `C:\BeeTest\jobs\<id>`, runs its `job.ps1` and puts `output.log`,
`results\` and `exit.txt` in `outbox\<id>\`, and rewrites `alive` every few seconds so the scripts
here know it is up. start.sh copies the current runner.ps1 into the share; a newer one replaces the
running one between jobs.

run-e2e.sh downloads the `windows-native-bundle` and `windows-native-targets` artifacts of a CI run
(the newest finished run of this branch, or `--run <id>`), or takes `--bundle` and `--targets`, and
sends them with test/windows-native-e2e as a job (guest/e2e-job.ps1). The test runs on the bundled
BeeDazzle.exe as Node, so the VM needs nothing else, except the .NET 8 Desktop Runtime for the
WinForms and WPF fixtures, which the job installs once with Microsoft's dotnet-install script. Results
(the test's output, screenshots, results.json, Defender's detections during the run) land in
`.state/results/<job>/`.

Inside the VM, if something goes wrong: `C:\BeeTest\provision.log` (first setup), `C:\BeeTest\runner.log`,
and `C:\BeeTest\jobs\<id>\`.
