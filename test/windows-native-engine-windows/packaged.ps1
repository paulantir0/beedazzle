# The native engine's packaged test apps, installed the way Store apps are (Windows only; needs the
# Visual Studio C++ build tools, the Windows SDK's makeappx and signtool, and an elevated PowerShell
# to trust the throwaway signing certificate on this machine):
#   BeeDazzle Fixture Packaged      a packaged desktop app with full trust (like Windows Terminal)
#   BeeDazzle Fixture AppContainer  uap10:TrustLevel="appContainer": runs in an AppContainer, at low
#                                   integrity, like Store apps (Calculator, Photos)
# Both are fixture.c: one window titled as above, with a label "Fixture label" and a button.
#   powershell -File packaged.ps1 -Out <dir>   build, sign, trust, install; prints JSON
#                                              [{ name, family, aumid, appContainer }]
#   powershell -File packaged.ps1 -Remove      uninstall both and remove the certificate
# Used by test/windows-native-engine-windows.test.mjs and by the test rig's e2e.
param([string]$Out = '', [switch]$Remove)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$subject = 'CN=BeeDazzle Test Fixtures'
$packages = @(
  @{ Name = 'BeeDazzle.Fixture.Packaged'; Display = 'BeeDazzle Fixture Packaged'; Container = $false },
  @{ Name = 'BeeDazzle.Fixture.AppContainer'; Display = 'BeeDazzle Fixture AppContainer'; Container = $true }
)
function Check([string]$what) { if ($LASTEXITCODE) { throw "$what failed (exit $LASTEXITCODE)" } }

if ($Remove) {
  foreach ($p in $packages) { Get-AppxPackage -Name $p.Name | Remove-AppxPackage }
  foreach ($store in @('Cert:\LocalMachine\TrustedPeople', 'Cert:\CurrentUser\My')) { Get-ChildItem $store | Where-Object { $_.Subject -eq $subject } | Remove-Item }
  return
}
if (-not $Out) { throw 'Give a folder to build in: -Out <dir>.' }
$Out = [IO.Path]::GetFullPath($Out)
New-Item -ItemType Directory -Force $Out | Out-Null

# Tools: the C++ compiler (vswhere), makeappx and signtool (the newest Windows SDK).
$vswhere = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\Installer\vswhere.exe'
$vs = & $vswhere -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
if (-not $vs) { throw 'The Visual Studio C++ build tools are not installed.' }
$vcvars = Join-Path $vs 'VC\Auxiliary\Build\vcvarsall.bat'
$sdk = Join-Path ${env:ProgramFiles(x86)} 'Windows Kits\10\bin'
$tool = { param($name) Get-ChildItem $sdk -Recurse -Filter $name -ErrorAction SilentlyContinue | Where-Object { $_.FullName -match '\\x64\\' } | Sort-Object FullName -Descending | Select-Object -First 1 }
$makeappx = & $tool 'makeappx.exe'; $signtool = & $tool 'signtool.exe'
if (-not $makeappx -or -not $signtool) { throw 'The Windows SDK (makeappx.exe, signtool.exe) is not installed.' }

# A throwaway code-signing certificate, trusted on this machine only for these packages' installs.
$cert = Get-ChildItem Cert:\CurrentUser\My | Where-Object { $_.Subject -eq $subject } | Select-Object -First 1
if (-not $cert) {
  $cert = New-SelfSignedCertificate -Type Custom -Subject $subject -KeyUsage DigitalSignature -FriendlyName 'BeeDazzle test fixtures' -CertStoreLocation Cert:\CurrentUser\My `
    -TextExtension @('2.5.29.37={text}1.3.6.1.5.5.7.3.3', '2.5.29.19={text}') -NotAfter (Get-Date).AddDays(2)
}
$pfx = Join-Path $Out 'fixtures.pfx'
$password = ConvertTo-SecureString -String ([guid]::NewGuid().ToString('N')) -Force -AsPlainText
Export-PfxCertificate -Cert $cert -FilePath $pfx -Password $password | Out-Null
$cer = Join-Path $Out 'fixtures.cer'
Export-Certificate -Cert $cert -FilePath $cer | Out-Null
Import-Certificate -FilePath $cer -CertStoreLocation Cert:\LocalMachine\TrustedPeople | Out-Null
$plain = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($password))

Add-Type -AssemblyName System.Drawing
function Logo([string]$path, [int]$size) {
  $bitmap = New-Object System.Drawing.Bitmap $size, $size
  $g = [System.Drawing.Graphics]::FromImage($bitmap); $g.Clear([System.Drawing.Color]::FromArgb(255, 215, 57)); $g.Dispose()
  $bitmap.Save($path, [System.Drawing.Imaging.ImageFormat]::Png); $bitmap.Dispose()
}

$rows = @()
foreach ($p in $packages) {
  $dir = Join-Path $Out $p.Name
  if (Test-Path $dir) { Remove-Item -Recurse -Force $dir }
  New-Item -ItemType Directory $dir | Out-Null
  $source = Join-Path $Out ($p.Name + '.c')
  ('#define TITLE L"' + $p.Display + '"' + "`r`n" + (Get-Content -Raw (Join-Path $PSScriptRoot 'fixture.c'))) | Set-Content -Encoding ASCII $source
  cmd /c "call `"$vcvars`" x64 >nul && cl /nologo /O2 /W4 /MT /DUNICODE /D_UNICODE `"$source`" /Fo`"$Out\\`" /Fe`"$dir\Fixture.exe`" /link /SUBSYSTEM:WINDOWS user32.lib gdi32.lib"
  Check "Compiling $($p.Display)"
  Logo (Join-Path $dir 'logo44.png') 44; Logo (Join-Path $dir 'logo150.png') 150; Logo (Join-Path $dir 'store.png') 50
  $application = if ($p.Container) { '<Application Id="App" Executable="Fixture.exe" uap10:RuntimeBehavior="packagedClassicApp" uap10:TrustLevel="appContainer">' }
    else { '<Application Id="App" Executable="Fixture.exe" EntryPoint="Windows.FullTrustApplication">' }
  $capabilities = if ($p.Container) { '' } else { '<Capabilities><rescap:Capability Name="runFullTrust" /></Capabilities>' }
  @"
<?xml version="1.0" encoding="utf-8"?>
<Package xmlns="http://schemas.microsoft.com/appx/manifest/foundation/windows10" xmlns:uap="http://schemas.microsoft.com/appx/manifest/uap/windows10"
  xmlns:uap10="http://schemas.microsoft.com/appx/manifest/uap/windows10/10" xmlns:rescap="http://schemas.microsoft.com/appx/manifest/foundation/windows10/restrictedcapabilities"
  IgnorableNamespaces="uap uap10 rescap">
  <Identity Name="$($p.Name)" Publisher="$subject" Version="1.0.0.0" ProcessorArchitecture="x64" />
  <Properties><DisplayName>$($p.Display)</DisplayName><PublisherDisplayName>BeeDazzle tests</PublisherDisplayName><Logo>store.png</Logo></Properties>
  <Dependencies><TargetDeviceFamily Name="Windows.Desktop" MinVersion="10.0.19041.0" MaxVersionTested="10.0.26100.0" /></Dependencies>
  <Resources><Resource Language="en-us" /></Resources>
  <Applications>
    $application
      <uap:VisualElements DisplayName="$($p.Display)" Description="A test app for BeeDazzle" BackgroundColor="transparent" Square150x150Logo="logo150.png" Square44x44Logo="logo44.png" />
    </Application>
  </Applications>
  $capabilities
</Package>
"@ | Set-Content -Encoding UTF8 (Join-Path $dir 'AppxManifest.xml')
  $msix = Join-Path $Out ($p.Name + '.msix')
  $said = & $makeappx.FullName pack /o /d $dir /p $msix 2>&1
  if ($LASTEXITCODE) { throw "Packing $($p.Display) failed: $(($said | Out-String).Trim())" }
  & $signtool.FullName sign /q /fd SHA256 /f $pfx /p $plain $msix; Check "Signing $($p.Display)"
  Get-AppxPackage -Name $p.Name | Remove-AppxPackage
  Add-AppxPackage -Path $msix
  $package = Get-AppxPackage -Name $p.Name
  if (-not $package) { throw "$($p.Display) did not install." }
  $rows += [pscustomobject]@{ name = $p.Display; family = $package.PackageFamilyName; aumid = $package.PackageFamilyName + '!App'; appContainer = $p.Container; root = $package.InstallLocation }
}
ConvertTo-Json -InputObject @($rows) -Compress
