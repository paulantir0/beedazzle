# One run of test/windows-native-e2e in the VM (run-e2e.sh fills in __ONLY__ and puts this in a job
# beside bundle.zip, targets\ and e2e\). Node is the bundled BeeDazzle.exe itself, as Node.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
Set-Location $PSScriptRoot
# The WinForms and WPF fixtures run on the .NET 8 Desktop Runtime; installed once, by Microsoft's script.
if (-not (Get-ChildItem "$env:ProgramFiles\dotnet\shared\Microsoft.WindowsDesktop.App" -Directory -Filter '8.*' -ErrorAction SilentlyContinue)) {
  Invoke-WebRequest https://dot.net/v1/dotnet-install.ps1 -OutFile dotnet-install.ps1
  & .\dotnet-install.ps1 -Runtime windowsdesktop -Channel 8.0 -InstallDir "$env:ProgramFiles\dotnet"
}
Expand-Archive bundle.zip -DestinationPath app -Force
New-Item -ItemType Directory -Force results | Out-Null
"Windows $([Environment]::OSVersion.Version), Defender real-time protection: $((Get-MpComputerStatus).RealTimeProtectionEnabled)"
$env:BEEDAZZLE_WINDOWS_NATIVE_E2E = '1'
$env:BEEDAZZLE_E2E_APP = "$PSScriptRoot\app\BeeDazzle"
$env:BEEDAZZLE_E2E_TARGETS = "$PSScriptRoot\targets"
$env:BEEDAZZLE_E2E_OUT = "$PSScriptRoot\results"
$env:BEEDAZZLE_E2E_ONLY = '__ONLY__'
$env:ELECTRON_RUN_AS_NODE = '1'
$ErrorActionPreference = 'Continue'
& "$PSScriptRoot\app\BeeDazzle\BeeDazzle.exe" --test --test-reporter=spec "$PSScriptRoot\e2e\e2e.test.mjs"
$code = $LASTEXITCODE
# Defender's view of the run (a native-injection engine is what it watches for).
Get-MpThreatDetection -ErrorAction SilentlyContinue | Where-Object { $_.InitialDetectionTime -gt (Get-Date).AddHours(-2) } | Format-List | Out-String | Set-Content results\defender.txt
exit $code
