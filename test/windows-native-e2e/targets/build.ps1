# Builds the test rig's fixture apps (../README.md) into one folder, the CI artifact
# windows-native-targets. Each part needs its own toolchain, so CI builds them one step at a time:
#   win32     Visual Studio C++ build tools (found with vswhere): x64, x86, the AntiCheat and
#             Elevated copies, the stand-in EasyAntiCheat_x64.dll
#   winforms  .NET 8 SDK          wpf    .NET 8 SDK          winui  .NET 8 SDK (Windows App SDK from NuGet)
#   qt        Qt 6 for MSVC (-QtDir) and CMake               swing  JDK 21 or later (JAVA_HOME): jpackage
#
#   powershell -File build.ps1 -Out <folder> -Only win32,wpf [-QtDir C:\Qt\6.8.3\msvc2022_64]
param(
  [Parameter(Mandatory = $true)][string]$Out,
  [string[]]$Only = @('win32', 'winforms', 'wpf', 'qt', 'swing', 'winui'),
  [string]$QtDir = $env:QT_ROOT_DIR
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$here = $PSScriptRoot
$Out = [IO.Path]::GetFullPath($Out)
$work = Join-Path ([IO.Path]::GetTempPath()) ("beedazzle-targets-" + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Force $Out, $work | Out-Null
$Only = @($Only | ForEach-Object { $_ -split ',' } | ForEach-Object { $_.Trim() } | Where-Object { $_ })

function Check([string]$what) { if ($LASTEXITCODE) { throw "$what failed (exit $LASTEXITCODE)" } }

function VisualStudio {
  $vswhere = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\Installer\vswhere.exe'
  $vs = & $vswhere -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
  if (-not $vs) { throw 'The Visual Studio C++ build tools are not installed.' }
  return $vs
}

# Runs a command inside the Visual Studio developer environment for one architecture.
function InDevShell([string]$arch, [string]$command) {
  $vcvars = Join-Path (VisualStudio) 'VC\Auxiliary\Build\vcvarsall.bat'
  cmd /c "call `"$vcvars`" $arch >nul && $command"
  Check "$arch build"
}

function Fresh([string]$name) { $d = Join-Path $Out $name; if (Test-Path $d) { Remove-Item -Recurse -Force $d }; New-Item -ItemType Directory $d | Out-Null; return $d }

if ($Only -contains 'win32') {
  $src = Join-Path $here 'win32'
  foreach ($t in @(@{ arch = 'x64'; dir = 'win32'; exe = 'BeeDazzleFixtureWin32.exe' }, @{ arch = 'x64_x86'; dir = 'win32-x86'; exe = 'BeeDazzleFixtureWin32x86.exe' })) {
    $d = Fresh $t.dir; $obj = Join-Path $work $t.dir; New-Item -ItemType Directory -Force $obj | Out-Null
    # Static C runtime: nothing to install beside it.
    InDevShell $t.arch "cl /nologo /O2 /W4 /MT /DUNICODE /D_UNICODE `"$src\fixture.c`" /Fo`"$obj\\`" /Fe`"$d\$($t.exe)`" /link /SUBSYSTEM:WINDOWS"
  }
  # Not "anticheat": BeeDazzle looks for anti-cheat names in the folders above a program too.
  $d = Fresh 'protected-game'
  Copy-Item (Join-Path $Out 'win32\BeeDazzleFixtureWin32.exe') (Join-Path $d 'BeeDazzleFixtureAntiCheat.exe')
  $obj = Join-Path $work 'protected-game'; New-Item -ItemType Directory -Force $obj | Out-Null
  InDevShell 'x64' "cl /nologo /O2 /W4 /MT /LD `"$src\anticheat.c`" /Fo`"$obj\\`" /Fe`"$d\EasyAntiCheat_x64.dll`""
  Get-ChildItem $d -Include *.lib, *.exp -Recurse | Remove-Item
  $d = Fresh 'elevated'
  Copy-Item (Join-Path $Out 'win32\BeeDazzleFixtureWin32.exe') (Join-Path $d 'BeeDazzleFixtureElevated.exe')
}

foreach ($name in @('winforms', 'wpf')) {
  if ($Only -notcontains $name) { continue }
  $project = Get-ChildItem (Join-Path $here $name) -Filter *.csproj | Select-Object -First 1
  $d = Fresh $name
  dotnet publish $project.FullName -c Release -r win-x64 --self-contained false -o $d --nologo
  Check "$name build"
}

if ($Only -contains 'winui') {
  $d = Fresh 'winui'
  dotnet publish (Join-Path $here 'winui\BeeDazzleFixtureWinUI.csproj') -c Release -r win-x64 -p:Platform=x64 -o $d --nologo
  Check 'winui build'
}

if ($Only -contains 'qt') {
  if (-not $QtDir -or -not (Test-Path (Join-Path $QtDir 'bin\windeployqt.exe'))) { throw 'Pass -QtDir: a Qt 6 for MSVC x64 folder (with bin\windeployqt.exe).' }
  $d = Fresh 'qt'; $build = Join-Path $work 'qt'
  # CMake's default generator: the newest Visual Studio on the machine.
  cmake -S (Join-Path $here 'qt') -B $build -A x64 "-DCMAKE_PREFIX_PATH=$QtDir"; Check 'qt configure'
  cmake --build $build --config Release; Check 'qt build'
  Copy-Item (Join-Path $build 'Release\BeeDazzleFixtureQt.exe') $d
  & (Join-Path $QtDir 'bin\windeployqt.exe') --release --no-translations --no-system-d3d-compiler --no-opengl-sw --no-compiler-runtime (Join-Path $d 'BeeDazzleFixtureQt.exe'); Check 'windeployqt'
  # The C++ runtime beside the exe (app-local), so a clean Windows needs no redistributable.
  $crt = Get-ChildItem (Join-Path (VisualStudio) 'VC\Redist\MSVC') -Directory | Where-Object { $_.Name -match '^\d+(\.\d+)+$' -and (Test-Path (Join-Path $_.FullName 'x64')) } | Sort-Object { [version]$_.Name } -Descending | Select-Object -First 1
  Copy-Item (Join-Path $crt.FullName 'x64\Microsoft.VC14*.CRT\*.dll') $d
}

if ($Only -contains 'swing') {
  $jdk = if ($env:JAVA_HOME) { $env:JAVA_HOME } else { throw 'Set JAVA_HOME to a JDK 21 or later.' }
  $classes = Join-Path $work 'swing\classes'; $jars = Join-Path $work 'swing\jars'
  New-Item -ItemType Directory -Force $classes, $jars | Out-Null
  & "$jdk\bin\javac.exe" -d $classes (Join-Path $here 'swing\FixtureSwing.java'); Check 'javac'
  & "$jdk\bin\jar.exe" --create --file (Join-Path $jars 'fixture.jar') --main-class FixtureSwing -C $classes .; Check 'jar'
  $d = Fresh 'swing'
  # An app image: BeeDazzleFixtureSwing\BeeDazzleFixtureSwing.exe with its own trimmed runtime.
  & "$jdk\bin\jpackage.exe" --type app-image --name BeeDazzleFixtureSwing --input $jars --main-jar fixture.jar --main-class FixtureSwing --add-modules java.desktop --jlink-options '--strip-debug --no-man-pages --no-header-files' --dest $d; Check 'jpackage'
}

Remove-Item -Recurse -Force $work -ErrorAction SilentlyContinue
Get-ChildItem $Out -Recurse -Filter 'BeeDazzleFixture*.exe' | ForEach-Object { $_.FullName.Substring($Out.Length + 1) }
