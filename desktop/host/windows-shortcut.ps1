# Creates the BeeDazzle shortcut for the Windows shell (desktop/host/windows.mjs): the login
# item in the user's Startup folder. windows.mjs runs this text with powershell.exe
# -EncodedCommand (an execution policy set by Group Policy would refuse -File), and the values
# come from environment variables, so the quotes in a Windows Arguments string arrive intact:
#   BEEDAZZLE_LINK       the .lnk to write
#   BEEDAZZLE_TARGET     the program (node.exe)
#   BEEDAZZLE_ARGUMENTS  its command line, already quoted
#   BEEDAZZLE_DIRECTORY  the working folder
#   BEEDAZZLE_ICON       an .ico, or empty
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
if (-not $env:BEEDAZZLE_LINK -or -not $env:BEEDAZZLE_TARGET) { exit 2 }
[void][System.IO.Directory]::CreateDirectory([System.IO.Path]::GetDirectoryName($env:BEEDAZZLE_LINK))
$shell = New-Object -ComObject WScript.Shell
$link = $shell.CreateShortcut($env:BEEDAZZLE_LINK)
$link.TargetPath = $env:BEEDAZZLE_TARGET
$link.Arguments = [string]$env:BEEDAZZLE_ARGUMENTS
$link.WorkingDirectory = [string]$env:BEEDAZZLE_DIRECTORY
# 7 = minimized: the node.exe console only shows in the taskbar until the shell hides itself.
$link.WindowStyle = 7
$link.Description = 'BeeDazzle'
if ($env:BEEDAZZLE_ICON) { $link.IconLocation = $env:BEEDAZZLE_ICON + ',0' }
$link.Save()
