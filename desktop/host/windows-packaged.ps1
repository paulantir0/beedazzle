# Lists the Start menu's packaged apps (Microsoft Store apps and Windows' own, such as Notepad, Paint
# and Terminal) for the Windows shell (desktop/host/windows.mjs), which runs this text with
# powershell.exe -EncodedCommand, like windows-apps.ps1. They have no shortcut to an .exe, so
# windows-apps.ps1 does not see them; BeeDazzle's native engine changes them while they run.
# Values come from environment variables:
#   BEEDAZZLE_ICONS    1: add each app's logo as a PNG of at most 64 px, base64 (else empty)
# Prints one JSON array of { AppId, Name, Family, Root, Executable, Version, Stub, Icon }: the app's id
# in the Start menu (family!entry), its name, its package family, install folder, program file
# (relative to the folder), package version, whether Windows has only a stub of it, and logo. Only reads; never starts an app.
# Get-StartApps itself needs COM that constrained language mode refuses: there it says so.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
# Without UTF-8 output (constrained language mode refuses it) the JSON goes out as ASCII, other
# characters escaped as \uXXXX, so names and paths still arrive intact.
$utf8 = $true; try { [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false } catch { $utf8 = $false }
function Out-Json([string]$text) { if ($utf8) { return $text }; -join ($text.ToCharArray() | ForEach-Object { if ([int]$_ -lt 128) { [string]$_ } else { '\u{0:x4}' -f [int]$_ } }) }
$withIcons = [string]$env:BEEDAZZLE_ICONS -eq '1'
$size = 64
if ($withIcons) { try { Add-Type -AssemblyName System.Drawing } catch { $withIcons = $false } }

# The logo the Start menu shows: Square44x44Logo, at the size closest to 64 px that exists
# (targetsize-*, then scale-*), scaled down to 64 px.
function Get-Logo([string]$root, [string]$logo) {
  if (-not $logo) { return '' }
  try {
    $folder = Join-Path $root (Split-Path $logo -Parent)
    $stem = [string](Split-Path $logo -Leaf) -replace '\.png$', ''
    if (-not (Test-Path -LiteralPath $folder)) { return '' }
    $files = @(Get-ChildItem -LiteralPath $folder -Filter ($stem + '*.png') -File | ForEach-Object { $_.FullName } | Where-Object { $_ -notmatch 'contrast-' })
    $pick = $null
    foreach ($want in @('targetsize-64.png', 'targetsize-64_altform-unplated.png', 'targetsize-48.png', 'targetsize-48_altform-unplated.png', 'scale-200.png', 'targetsize-256.png', 'scale-100.png')) {
      $pick = $files | Where-Object { $_ -like ('*.' + $want) } | Select-Object -First 1
      if ($pick) { break }
    }
    if (-not $pick) { $pick = $files | Select-Object -First 1 }
    if (-not $pick) { return '' }
    $image = [System.Drawing.Image]::FromFile($pick)
    try {
      $side = [Math]::Min($size, [Math]::Max($image.Width, $image.Height))
      $bitmap = New-Object System.Drawing.Bitmap $side, $side
      try {
        $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
        try { $graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic; $graphics.DrawImage($image, 0, 0, $side, $side) } finally { $graphics.Dispose() }
        $stream = New-Object System.IO.MemoryStream
        try { $bitmap.Save($stream, [System.Drawing.Imaging.ImageFormat]::Png); return [Convert]::ToBase64String($stream.ToArray()) } finally { $stream.Dispose() }
      } finally { $bitmap.Dispose() }
    } finally { $image.Dispose() }
  } catch {}
  return ''
}

$packages = @{}
foreach ($package in @(Get-AppxPackage -PackageTypeFilter Main -ErrorAction SilentlyContinue)) {
  if ($package.InstallLocation -and -not $package.IsFramework) { $packages[[string]$package.PackageFamilyName] = $package }
}
# Packages Windows has only as a stub: a placeholder that downloads the real app the first time it is
# opened (Windows 11 ships some of its own apps this way, Dev Home among them). Its program is not the
# app. Package.IsStub (Windows 10 2004 and later), through WinRT, which constrained language refuses.
$stubs = @{}
try {
  $null = [Windows.Management.Deployment.PackageManager, Windows.Management.Deployment, ContentType = WindowsRuntime]
  foreach ($p in (New-Object Windows.Management.Deployment.PackageManager).FindPackagesForUser('')) {
    try { $family = [string]$p.Id.FamilyName; if ($packages.ContainsKey($family) -and $p.IsStub) { $stubs[$family] = $true } } catch {}
  }
} catch {}
$rows = @()
# Get-StartApps uses Shell.Application, which constrained language mode does not allow.
try { $startApps = @(Get-StartApps) } catch { throw "This computer's PowerShell policy (constrained language mode) does not let BeeDazzle list the Start menu's apps." }
foreach ($app in $startApps) {
  $id = [string]$app.AppID
  if ($id -notmatch '^([^!\\/]+)!([^!\\/]+)$') { continue }
  $family = $Matches[1]
  $entry = $Matches[2]
  $package = $packages[$family]
  if (-not $package) { continue }
  try {
    $root = [string]$package.InstallLocation
    [xml]$manifest = Get-Content -LiteralPath (Join-Path $root 'AppxManifest.xml') -Raw
    $application = @($manifest.Package.Applications.Application | Where-Object { $_.Id -eq $entry })[0]
    if (-not $application -or -not $application.Executable) { continue }
    $icon = ''
    if ($withIcons) { $icon = Get-Logo $root ([string]$application.VisualElements.Square44x44Logo) }
    $rows += [pscustomobject]@{ AppId = $id; Name = [string]$app.Name; Family = $family; Root = $root; Executable = [string]$application.Executable; Version = [string]$package.Version; Stub = [bool]$stubs[$family]; Icon = $icon }
  } catch {}
}
Out-Json (ConvertTo-Json -InputObject @($rows) -Compress -Depth 2)
