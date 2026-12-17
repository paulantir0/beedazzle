# Native Windows apps, end to end

The test rig for changing native Windows apps (docs/WINDOWS-NATIVE.md, part 3). It starts the shipped
BeeDazzle (`BeeDazzle.exe --no-window`, its own port through `BEEDAZZLE_PORT` and a temporary data
folder) and small fixture apps, one per UI framework, then drives BeeDazzle the way any local agent
does: the window's API to enable each app and create an agent connection, then MCP tools over that
connection. It checks the apps from outside with `probe.exe` (window titles, UI Automation, pixels)
and saves screenshots.

It runs in CI (.github/workflows/windows-native.yml, on pushes to `windows-native*` branches and by
hand) and in the throwaway VirtualBox VM (ops/windows-test-vm). It never touches 127.0.0.1:8798, a
running BeeDazzle of the person's own, or the person's data folder; it adds a Start menu folder
`BeeDazzle Fixtures` while it runs and removes it at the end. Apps are only ever asked to close
(WM_CLOSE), never terminated.

## What it checks

For every fixture, when the build has the engine (`desktop/windows-native/engine`):

1. `enable-app` from the window, then `discover_app`: `runtime: 'native'`, the right `framework` and
   `arch`, `elevated: false`.
2. `attach_runtime` attaches to the running process without restarting it (same pid); code from
   `run_native_code` runs inside it.
3. `save_runtime_mod` changes the window title (Frida calling `SetWindowTextW`; no kit needed).
   BeeDazzle's own `screenshot_app` (through its MCP) shows that window, with the swatch colour probe.exe
   sees, and `list_windows` lists it under the new title.
4. The fixture is closed normally and started again: BeeDazzle reattaches by itself and the change is
   back (`runtime_status.session`), with the new pid.
5. `undo_runtime_mod` brings the original title back.
6. With the framework's kit in the build (`desktop/windows-native/kits/<kit>`) and offered by
   `discover_app`: `ctx.kit.<kit>.tree()` has the fixture's controls, `style({ background })` turns the
   swatch #1E3A5F (pixels, and in `screenshot_app`'s image) and back, `act(id, 'invoke')` presses the
   button (UI Automation reads "Pressed N"). BeeDazzle's UI Automation tools (`read_app_controls`,
   `use_app_control`) read the controls and press the button from outside the app.
7. Win32 only: the crash-loop guard. A saved change that makes the app exit with code 3 is turned off
   (`runtime_status.watch.disabled`) and is not reapplied on the next start.

And the refusals: an app with an anti-cheat module (`anti-cheat`), an app running as administrator
while BeeDazzle is not (`administrator`), a Windows system process (`part of Windows`). The refused
apps must still be running afterwards. Without the engine in the build, the engine tests are skipped
with that reason, and one test checks today's behaviour instead: a native app is refused ("Electron or
Chromium") and left running.

## The fixtures (targets/)

| Id | Window title | Built from | Framework | Kit |
| --- | --- | --- | --- | --- |
| `app:beedazzle-fixture-win32` | BeeDazzle Fixture Win32 | win32/fixture.c (MSVC, x64) | `win32` | win32 |
| `app:beedazzle-fixture-win32-x86` | BeeDazzle Fixture Win32 x86 | the same, x86 | `win32` | win32 |
| `app:beedazzle-fixture-winforms` | BeeDazzle Fixture WinForms | winforms/ (.NET 8) | `winforms` | dotnet |
| `app:beedazzle-fixture-wpf` | BeeDazzle Fixture WPF | wpf/ (.NET 8, no XAML) | `wpf` | dotnet |
| `app:beedazzle-fixture-qt` | BeeDazzle Fixture Qt | qt/ (Qt 6 Widgets) | `qt6` | qt |
| `app:beedazzle-fixture-swing` | BeeDazzle Fixture Swing | swing/ (jpackage app image) | `java` | none |
| `app:beedazzle-fixture-winui` | BeeDazzle Fixture WinUI | winui/ (WinUI 3, unpackaged, App.xaml for its resources only) | `xaml` | xaml |
| `app:beedazzle-fixture-winforms-fx` | BeeDazzle Fixture WinForms Fx | winforms-fx/Fixture.cs on .NET Framework 4.x, compiled by the test with Windows' own csc.exe (Framework64) | `winforms` | dotnet |
| `app:beedazzle-fixture-winforms-fx-x86` | BeeDazzle Fixture WinForms Fx x86 | the same, 32-bit (Framework\\csc.exe) | `winforms` | dotnet |
| `app:beedazzle-fixture-packaged` | BeeDazzle Fixture Packaged | test/windows-native-engine-windows (win-engine's): signed MSIX, full trust | `win32` | win32 |
| `app:beedazzle-fixture-appcontainer` | BeeDazzle Fixture AppContainer | the same, `TrustLevel="appContainer"`: sandboxed, low integrity | `win32` | win32 |
| `app:beedazzle-fixture-anticheat` | BeeDazzle Fixture AntiCheat | the Win32 fixture beside a stand-in `EasyAntiCheat_x64.dll`, in `protected-game\` (no anti-cheat word in the folder name: the engine checks the folders above every program) | | refused |
| `app:beedazzle-fixture-elevated` | BeeDazzle Fixture Elevated | the Win32 fixture, started as administrator | | refused |
| `app:beedazzle-fixture-system` | (winlogon.exe) | a shortcut to `%SystemRoot%\System32\winlogon.exe` | | refused |

Every fixture shows the same 480×360 window: a label `Fixture label` (automation id `fixtureLabel`), a
button `Fixture button` (`fixtureButton`; each click sets the label to `Pressed 1`, `Pressed 2`, …), an
edit box `Fixture text` (`fixtureText`), a checkbox `Fixture check` (`fixtureCheck`), and the swatch
(`fixtureSwatch`), the area below them with no background of its own, so it shows the window's. The
swatch is sampled at 50 % / 75 % of the client area. Closing a fixture (WM_CLOSE) exits with code 0.
The two packaged fixtures are win-engine's simpler window (label and button only, the rest is
background). CI builds them with packaged.ps1 and puts only the `.msix` files and the public
`fixtures.cer` in the artifact (`packaged\`). The e2e installs them as Store apps are (certificate in
the machine's TrustedPeople, `Add-AppxPackage`; this needs an elevated test run), starts them through
the shell (`explorer shell:AppsFolder\<AUMID>`) and removes both at the end. The certificate is valid
for 2 days, so the artifact's packages install only within 2 days of the CI run.
The shortcuts live in `%APPDATA%\Microsoft\Windows\Start Menu\Programs\BeeDazzle Fixtures\`, which is
how BeeDazzle lists them (the id is the slug of the shortcut's name).

`targets/build.ps1 -Out <folder> [-Only win32,winforms,wpf,qt,swing,winui] [-QtDir …]` builds them;
each part needs its toolchain (Visual Studio C++ tools, .NET 8 SDK, Qt 6 for MSVC, JDK 21). CI uploads
them as the `windows-native-targets` artifact.

## Elevation

A person's apps and BeeDazzle run at medium integrity. GitHub's Windows runners run everything
elevated, so when the test itself is elevated it starts BeeDazzle and the fixtures with the account's
normal-user token at medium integrity (`probe start medium`, SAFER normal user), and the Elevated
fixture with its own full token. Not elevated, it starts everything normally and skips the Elevated
fixture's test.

## Running it

In CI it runs on every push to a `windows-native*` branch. To test branches together before they are
merged, start it by hand with the others merged in (only in that run; nothing is pushed):

```sh
gh workflow run windows-native.yml --ref windows-native-testrig -f merge="windows-native-engine windows-native-kits"
```

`merge` takes branch names or full 40-character commit SHAs (to pin one commit; GitHub won't fetch an
abbreviated one).

On a real Windows 11 desktop with Defender on: `bash ops/windows-test-vm/run-e2e.sh --run <that run's id>`
(ops/windows-test-vm/README.md). By hand on any Windows:

```powershell
$env:BEEDAZZLE_WINDOWS_NATIVE_E2E = '1'
$env:BEEDAZZLE_E2E_APP = 'C:\path\to\BeeDazzle'        # the unzipped build, with BeeDazzle.exe
$env:BEEDAZZLE_E2E_TARGETS = 'C:\path\to\targets'      # build.ps1's output or the CI artifact
$env:BEEDAZZLE_E2E_OUT = 'C:\path\to\results'          # screenshots, beedazzle-stderr.log, results.json
$env:BEEDAZZLE_E2E_ONLY = 'win32,wpf'                  # optional
node --test --test-reporter=spec test\windows-native-e2e\e2e.test.mjs
```

Without Node, the bundled BeeDazzle.exe runs it as Node: set `ELECTRON_RUN_AS_NODE=1` and run
`BeeDazzle.exe test\windows-native-e2e\e2e.test.mjs` (the VM does this). The test needs only Windows'
own .NET Framework compiler for `probe.exe` (compiled on each run from probe.cs) and PowerShell.

The test's BeeDazzle would write its browser registration (desktop/native-host.mjs, through reg.exe) over
the one of a BeeDazzle the person has installed, so it starts with a `reg.exe` of the test's own first on
its PATH that changes nothing (`compileRegistryGuard` in lib.mjs).

## On a person's own PC

`real-apps.test.mjs` (with `BEEDAZZLE_WINDOWS_NATIVE_REAL=1`, the same `BEEDAZZLE_E2E_APP` / `_OUT`) is the
part that needs a real PC, run after the e2e:

- Discovery, read-only (`discover-apps.mjs`, at a person's level): every app BeeDazzle lists, with its
  engine, or framework and architecture, or why it is refused; kits and elevation from discover_app's
  host operation for apps that are not running. Nothing is enabled, attached to or started; running apps
  are classified from their program files only. `discovery.json` has names and those facts only.
- Windows' own inbox apps, Calculator (UWP XAML in an AppContainer), Notepad and Paint: started by the
  test, enabled, attached, a background through the framework's kit, `screenshot_app` must show it,
  undo must bring back exactly the same image (at most 0.1 % of pixels differ), then disabled and closed
  normally (Calculator through its ApplicationFrameHost frame). An app that is already open is not
  touched. Their screenshots are compared in memory and never saved, since they may show the person's
  documents.
- A .NET Framework 4.x app, read only: Windows PowerShell ISE, started by the test if it isn't open,
  enabled and attached, the dotnet kit's tree read, and only its size and element types kept (no
  text), then closed normally. `BEEDAZZLE_REAL_ONLY` picks apps: calculator, notepad, paint, ise.

`lib.test.mjs` checks the test's own helpers against fake servers and runs anywhere.
