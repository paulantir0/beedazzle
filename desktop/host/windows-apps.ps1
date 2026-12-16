# Lists the Start menu's shortcuts for the Windows shell (desktop/host/windows.mjs), which runs
# this text with powershell.exe -EncodedCommand (an execution policy set by Group Policy would
# refuse -File). One run reads every shortcut. Values come from environment variables:
#   BEEDAZZLE_FOLDERS  the Start menu Programs folders to read, separated by |
#   BEEDAZZLE_ICONS    1: add each shortcut's icon as a 64 px PNG, base64 (else empty)
# Prints one JSON array of { Link, Name, Target, Arguments, WorkingDirectory, Icon }. windows.mjs
# decides what counts as an app (no uninstallers, help or website links, duplicates), follows
# Squirrel's Update.exe to the app and looks for Electron/Chromium files; this only reads
# shortcuts and icons, and never starts what they point to.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
# Without UTF-8 output (constrained language mode refuses it) the JSON goes out as ASCII, other
# characters escaped as \uXXXX, so names and paths still arrive intact.
$utf8 = $true; try { [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false } catch { $utf8 = $false }
function Out-Json([string]$text) { if ($utf8) { return $text }; -join ($text.ToCharArray() | ForEach-Object { if ([int]$_ -lt 128) { [string]$_ } else { '\u{0:x4}' -f [int]$_ } }) }
$folders = @(([string]$env:BEEDAZZLE_FOLDERS).Split('|') | Where-Object { $_ })
$withIcons = [string]$env:BEEDAZZLE_ICONS -eq '1'
$size = 64
# Constrained language mode does not allow this COM object, so shortcuts cannot be read there.
try { $shell = New-Object -ComObject WScript.Shell } catch { throw "This computer's PowerShell policy (constrained language mode) does not let BeeDazzle read the Start menu's shortcuts." }

# PrivateExtractIcons reads an exe's icon at 64 px; where Add-Type is not allowed (constrained
# language mode), ExtractAssociatedIcon's 32 px icon is used instead.
$native = $false
if ($withIcons) {
  Add-Type -AssemblyName System.Drawing
  try {
    Add-Type -Namespace BeeDazzle -Name NativeIcons -MemberDefinition @'
[DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern uint PrivateExtractIcons(string file, int index, int cx, int cy, IntPtr[] icons, uint[] ids, uint count, uint flags);
[DllImport("user32.dll")] public static extern bool DestroyIcon(IntPtr icon);
'@
    $native = $true
  } catch {}
}

function Get-Png([System.Drawing.Icon]$icon) {
  $bitmap = $icon.ToBitmap()
  try {
    $stream = New-Object System.IO.MemoryStream
    try { $bitmap.Save($stream, [System.Drawing.Imaging.ImageFormat]::Png); return [Convert]::ToBase64String($stream.ToArray()) } finally { $stream.Dispose() }
  } finally { $bitmap.Dispose() }
}

function Get-IconData([string]$file, [int]$index) {
  if (-not $file -or -not [System.IO.File]::Exists($file)) { return '' }
  try {
    if ($file -match '\.ico$') {
      $icon = New-Object System.Drawing.Icon -ArgumentList $file, $size, $size
      try { return Get-Png $icon } finally { $icon.Dispose() }
    }
    if ($native) {
      $handles = New-Object IntPtr[] 1
      $ids = New-Object UInt32[] 1
      $count = [BeeDazzle.NativeIcons]::PrivateExtractIcons($file, $index, $size, $size, $handles, $ids, 1, 0)
      if ($count -ge 1 -and $count -ne [UInt32]::MaxValue -and $handles[0] -ne [IntPtr]::Zero) {
        try {
          $icon = [System.Drawing.Icon]::FromHandle($handles[0])
          try { return Get-Png $icon } finally { $icon.Dispose() }
        } finally { [void][BeeDazzle.NativeIcons]::DestroyIcon($handles[0]) }
      }
    }
    if ($index -eq 0) {
      $icon = [System.Drawing.Icon]::ExtractAssociatedIcon($file)
      if ($icon) { try { return Get-Png $icon } finally { $icon.Dispose() } }
    }
  } catch {}
  return ''
}

# Update.exe --processStart App.exe: the App.exe in the newest app-<version> folder, for its icon.
function Get-SquirrelExe([string]$update, [string]$arguments) {
  if (-not $update -or [System.IO.Path]::GetFileName($update) -ne 'Update.exe') { return '' }
  if ($arguments -notmatch '--processStart(?:=|\s+)"?([^"]+?\.exe)"?(?:\s|$)') { return '' }
  $exe = $Matches[1]
  $root = [System.IO.Path]::GetDirectoryName($update)
  $best = ''
  $bestKey = ''
  try {
    foreach ($dir in [System.IO.Directory]::GetDirectories($root, 'app-*')) {
      $name = [System.IO.Path]::GetFileName($dir)
      if ($name -notmatch '^app-(\d+(?:\.\d+)*)$') { continue }
      $key = (@($Matches[1].Split('.') | ForEach-Object { $_.PadLeft(10, '0') })) -join '.'
      $candidate = [System.IO.Path]::Combine($dir, $exe)
      if ([string]::CompareOrdinal($key, $bestKey) -gt 0 -and [System.IO.File]::Exists($candidate)) { $best = $candidate; $bestKey = $key }
    }
  } catch {}
  return $best
}

$rows = New-Object System.Collections.Generic.List[object]
foreach ($folder in $folders) {
  if (-not [System.IO.Directory]::Exists($folder)) { continue }
  foreach ($file in @(Get-ChildItem -LiteralPath $folder -Recurse -Force -File -Filter '*.lnk' -ErrorAction SilentlyContinue)) {
    try {
      $link = $shell.CreateShortcut($file.FullName)
      $target = [string]$link.TargetPath
      $arguments = [string]$link.Arguments
      $icon = ''
      if ($withIcons) {
        $location = [Environment]::ExpandEnvironmentVariables([string]$link.IconLocation)
        $iconPath = $location
        $iconIndex = 0
        if ($location -match '^(.*),(-?\d+)$') { $iconPath = $Matches[1]; $iconIndex = [int]$Matches[2] }
        $icon = Get-IconData $iconPath $iconIndex
        if (-not $icon) {
          $squirrel = Get-SquirrelExe $target $arguments
          $icon = Get-IconData $(if ($squirrel) { $squirrel } else { $target }) 0
        }
      }
      $rows.Add([pscustomobject]@{ Link = $file.FullName; Name = $file.BaseName; Target = $target; Arguments = $arguments; WorkingDirectory = [string]$link.WorkingDirectory; Icon = $icon })
    } catch {}
  }
}
Out-Json (ConvertTo-Json -InputObject @($rows.ToArray()) -Compress -Depth 2)
