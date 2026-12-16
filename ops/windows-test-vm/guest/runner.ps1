# The test VM's job runner (ops/windows-test-vm/README.md). The "BeeDazzle Test Runner" task starts
# it at every sign-in of the test account: elevated, on its desktop, so the apps under test have
# windows. The host shares one folder with the VM (\\VBOXSVR\beetest):
#   alive               rewritten every few seconds while the runner is up
#   inbox\<id>\         a job: job.ps1 and what it needs; the host writes `ready` last
#   outbox\<id>\        output.log, error.log, results\ (if the job made one) and exit.txt (last)
# A job is copied to C:\BeeTest\jobs\<id> and run there. A newer runner.ps1 in the share replaces
# this one between jobs.
$ErrorActionPreference = 'Continue'
$share = '\\VBOXSVR\beetest'
$self = $PSCommandPath
Start-Transcript C:\BeeTest\runner.log -Append | Out-Null
$started = (Get-Item $self).LastWriteTimeUtc
while ($true) {
  try {
    Set-Content "$share\alive" (Get-Date -Format o)
    $newer = Get-Item "$share\runner.ps1" -ErrorAction SilentlyContinue
    if ($newer -and $newer.LastWriteTimeUtc -gt $started) {
      Copy-Item $newer.FullName $self -Force
      Start-Process powershell.exe -ArgumentList '-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Minimized', '-File', $self
      "$(Get-Date -Format o) restarting with the newer runner"
      Stop-Transcript | Out-Null
      exit 0
    }
    foreach ($job in @(Get-ChildItem "$share\inbox" -Directory -ErrorAction SilentlyContinue)) {
      if (-not (Test-Path (Join-Path $job.FullName 'ready'))) { continue }
      $id = $job.Name; $local = "C:\BeeTest\jobs\$id"; $out = "$share\outbox\$id"
      "$(Get-Date -Format o) job $id"
      Remove-Item -Recurse -Force $local -ErrorAction SilentlyContinue
      Copy-Item -Recurse $job.FullName $local
      Remove-Item -Recurse -Force $job.FullName
      New-Item -ItemType Directory -Force $out | Out-Null
      $p = Start-Process powershell.exe -ArgumentList '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "$local\job.ps1" -WorkingDirectory $local -PassThru -RedirectStandardOutput "$local\output.log" -RedirectStandardError "$local\error.log"
      $null = $p.Handle # keeps the exit code readable
      while (-not $p.HasExited) { Set-Content "$share\alive" (Get-Date -Format o); Start-Sleep 5 }
      Copy-Item "$local\output.log", "$local\error.log" $out -ErrorAction SilentlyContinue
      if (Test-Path "$local\results") { Copy-Item -Recurse "$local\results" $out }
      Set-Content "$out\exit.txt" $p.ExitCode
      "$(Get-Date -Format o) job $id exit $($p.ExitCode)"
    }
  } catch { "$(Get-Date -Format o) $_" }
  Start-Sleep 3
}
