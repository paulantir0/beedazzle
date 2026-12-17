# The window in front, for the side bee: desktop/host/windows.mjs (watchForeground) runs this with
# powershell.exe -EncodedCommand and keeps it running until BeeDazzle quits (end of stdin). The
# helper itself is windows-foreground.cs, which comes in BEEDAZZLE_SOURCE: an -EncodedCommand has to
# fit in a 32767-character command line, an environment variable has room for the C# beside it.
# Exit 3: this computer doesn't let PowerShell compile it (constrained language mode, AppLocker or
# WDAC script rules): the bee then stays hidden and the window says why.
$ErrorActionPreference = 'Stop'; $ProgressPreference = 'SilentlyContinue'
if ($ExecutionContext.SessionState.LanguageMode -ne 'FullLanguage') {
  Write-Output '{"type":"error","code":"language","message":"This computer runs PowerShell in constrained language mode, so BeeDazzle can''t follow the window in front."}'
  exit 3
}
try { Add-Type -TypeDefinition $env:BEEDAZZLE_SOURCE -Language CSharp }
catch {
  Write-Output ('{"type":"error","code":"compile","message":' + (ConvertTo-Json -Compress ([string]$_.Exception.Message)) + '}')
  exit 3
}
[BeeDazzleForeground]::Run()
