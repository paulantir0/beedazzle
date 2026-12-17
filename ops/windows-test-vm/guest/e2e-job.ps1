# One run of test/windows-native-e2e in the VM (run-e2e.sh fills in __ONLY__ and puts this in a job
# beside bundle.zip, targets\ and e2e\). Node is the bundled BeeDazzle.exe itself, as Node.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
Set-Location $PSScriptRoot
# The WinForms and WPF fixtures run on .NET 8 (Microsoft.NETCore.App and Microsoft.WindowsDesktop.App);
# installed once, by Microsoft's script. Without them each shows "You must install .NET Desktop Runtime".
$shared = "$env:ProgramFiles\dotnet\shared"
foreach ($runtime in @(@{ name = 'dotnet'; folder = 'Microsoft.NETCore.App' }, @{ name = 'windowsdesktop'; folder = 'Microsoft.WindowsDesktop.App' })) {
  if (Get-ChildItem "$shared\$($runtime.folder)" -Directory -Filter '8.*' -ErrorAction SilentlyContinue) { continue }
  if (-not (Test-Path dotnet-install.ps1)) { Invoke-WebRequest https://dot.net/v1/dotnet-install.ps1 -OutFile dotnet-install.ps1 }
  & .\dotnet-install.ps1 -Runtime $runtime.name -Channel 8.0 -InstallDir "$env:ProgramFiles\dotnet"
}
Expand-Archive bundle.zip -DestinationPath app -Force
New-Item -ItemType Directory -Force results | Out-Null
function Registrations { foreach ($k in 'Google\Chrome', 'Chromium', 'Microsoft\Edge', 'BraveSoftware\Brave-Browser') {
  $p = "HKCU:\Software\$k\NativeMessagingHosts\app.beedazzle.open"
  "$k = $(if (Test-Path $p) { (Get-Item $p).GetValue('') } else { '(none)' })" } }
$before = @(Registrations)
"Windows $([Environment]::OSVersion.Version), Defender real-time protection: $((Get-MpComputerStatus).RealTimeProtectionEnabled)"
$env:BEEDAZZLE_WINDOWS_NATIVE_E2E = '1'
$env:BEEDAZZLE_E2E_APP = "$PSScriptRoot\app\BeeDazzle"
$env:BEEDAZZLE_E2E_TARGETS = "$PSScriptRoot\targets"
$env:BEEDAZZLE_E2E_OUT = "$PSScriptRoot\results"
$env:BEEDAZZLE_E2E_ONLY = '__ONLY__'
$env:ELECTRON_RUN_AS_NODE = '1'
$ErrorActionPreference = 'Continue'
$code = 0
if ('__SKIP_E2E__' -ne '1') {
  $ErrorActionPreference = 'Continue'
  # BeeDazzle.exe is a window program, so PowerShell would neither wait for it nor see its output.
  $test = Start-Process "$PSScriptRoot\app\BeeDazzle\BeeDazzle.exe" -ArgumentList '--test', '--test-reporter=spec', "`"$PSScriptRoot\e2e\e2e.test.mjs`"" `
    -NoNewWindow -PassThru -RedirectStandardOutput results\test-output.log -RedirectStandardError results\test-error.log
  $null = $test.Handle # keeps the exit code readable
  $test.WaitForExit() # the test only, not the apps it starts (-Wait would wait for those too)
  $code = $test.ExitCode
  Get-Content results\test-output.log, results\test-error.log -ErrorAction SilentlyContinue
}
# Then the real-PC part: discovery and Windows' inbox apps (real-apps.test.mjs).
$env:BEEDAZZLE_WINDOWS_NATIVE_REAL = '1'
$env:BEEDAZZLE_REAL_ONLY = '__REAL_ONLY__'
$real = Start-Process "$PSScriptRoot\app\BeeDazzle\BeeDazzle.exe" -ArgumentList '--test', '--test-reporter=spec', "`"$PSScriptRoot\e2e\real-apps.test.mjs`"" `
  -NoNewWindow -PassThru -RedirectStandardOutput results\real-output.log -RedirectStandardError results\real-error.log
$null = $real.Handle
$real.WaitForExit()
Get-Content results\real-output.log, results\real-error.log -ErrorAction SilentlyContinue
if (-not $code) { $code = $real.ExitCode }
# The registry guard: the test's BeeDazzle must not change any browser's registration of BeeDazzle.
$after = @(Registrations)
if (($after -join "`n") -ne ($before -join "`n")) { "CHANGED`n$($after -join "`n")`nwas`n$($before -join "`n")" | Set-Content results\registry.txt; if (-not $code) { $code = 3 } }
else { "unchanged`n$($before -join "`n")" | Set-Content results\registry.txt }
# Defender's view of the run (a native-injection engine is what it watches for).
Get-MpThreatDetection -ErrorAction SilentlyContinue | Where-Object { $_.InitialDetectionTime -gt (Get-Date).AddHours(-2) } | Format-List | Out-String | Set-Content results\defender.txt
exit $code
