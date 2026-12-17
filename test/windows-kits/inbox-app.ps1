# Test-only: starts one of Windows' own apps (APP_PACKAGE: a package name, or APP_URI: e.g.
# ms-settings:) and prints {"pid", "version"} of its new APP_EXE process, or null when this Windows
# does not have the app.
$ErrorActionPreference = 'Stop'; $ProgressPreference = 'SilentlyContinue'
$version = ''
if ($env:APP_PACKAGE) {
  $package = Get-AppxPackage -Name $env:APP_PACKAGE | Select-Object -First 1
  if (-not $package) { 'null'; exit 0 }
  $id = @((Get-AppxPackageManifest $package).Package.Applications.Application)[0].Id
  $target = "shell:AppsFolder\$($package.PackageFamilyName)!$id"
  $version = [string]$package.Version
} else { $target = $env:APP_URI }
$before = @(Get-Process -Name $env:APP_EXE -ErrorAction SilentlyContinue | ForEach-Object Id)
Start-Process $target
for ($i = 0; $i -lt 60; $i++) {
  Start-Sleep -Milliseconds 500
  $new = Get-Process -Name $env:APP_EXE -ErrorAction SilentlyContinue | Where-Object { $before -notcontains $_.Id } | Select-Object -First 1
  if ($new) { ConvertTo-Json -InputObject ([ordered]@{ pid = $new.Id; version = $version }) -Compress; exit 0 }
}
throw "Started $target, but no new $($env:APP_EXE) process appeared."
