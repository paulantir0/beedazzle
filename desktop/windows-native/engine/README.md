# The native engine (Windows)

Changes Windows apps that have no Electron or Chromium engine while they run, inside their own
process, through Frida. The contract between the parts is docs/WINDOWS-NATIVE.md; the UI kits that
agent code reaches as `ctx.kit.<name>` live in `../kits`.

| File | What it does |
| --- | --- |
| `frida-host.mjs` | The helper process: BeeDazzle's own binary as Node (`ELECTRON_RUN_AS_NODE=1`) with the bundled Frida (`BEEDAZZLE_FRIDA_DIR`). Speaks `desktop/injection/native-host.py`'s JSON lines (attach, status, modules, inspect-module, apply, remove, reset, plus `ready`) and sends `exit` / `detached` events. Every script gets `ctx.onCleanup`, the kits' prelude, `cleanup()` and `dispose()`; changes are undone newest first. One helper per attached app, so a crash takes down only that helper. |
| `probe-agent.js` | The engine's own script in the target: pid, program file, start time, modules, whether the first window is up, and a normal exit (`RtlExitUserProcess`). |
| `pe.mjs` | Reads a program file: architecture (and whether it is AnyCPU .NET, which runs as x64), imports, delay imports, .NET references, the manifest's execution level, RCDATA names. |
| `manifests.mjs` | Reads an app's own description files: a packaged app's AppxManifest.xml (package name, architecture, framework packages, UWP or desktop program) and a .NET app's `<name>.runtimeconfig.json` / `<name>.exe.config` (which .NET runs it). |
| `policy.mjs` | Which framework an app is built with (a packaged app also from its framework packages: Microsoft.UI.Xaml.* or Microsoft.WindowsAppRuntime.* is XAML, Microsoft.VCLibs alone is not), and which apps are refused, with the words the person sees. Games, game launchers and anti-cheat come from `desktop/games.mjs`, which the web-engine path (installed.mjs, the Windows and Linux adapters) uses too. |
| `probe.ps1` | Run by `inspect.mjs` through the adapter's PowerShell: BeeDazzle's and the target's account, integrity level, elevation, session, protection, program file and modules, and running anti-cheat services. Only queries and reads. |
| `inspect.mjs` | Discovery for `host/windows.mjs`: `describe(app)` gives framework, arch, `dotnet` (`core`, `framework`, `framework2`), elevated, kits and `native: { available, note, refusal }`. A program in the Windows folder is judged by its own imports, never by the DLLs beside it. A package Windows has only as a stub (`app.stub`, from the packaged scan's `Package.IsStub`) is refused (`stub`) without reading its placeholder program: Windows 11's Dev Home stub is a .NET Framework WPF program, the app itself WinUI 3 on .NET. |
| `binding.mjs` | Unpacks Frida's binary on first use: the download carries it brotli-compressed (`frida_binding.node.br`, about 44 MB of the zip instead of 60) with `binding.json` (size, pinned SHA-256); the result is checked against that hash, and a read-only install gets a copy in the data folder. |
| `helpers.mjs` | Puts the kits' helper DLLs where any app can load them: copies the ones for the target's architecture into `%LOCALAPPDATA%\BeeDazzle\helpers\<hash>`, a folder opened to ALL APPLICATION PACKAGES (read and run) before anything is written into it, the way Frida treats its agent, checks each copy against its pinned SHA-256 and hands those paths to `kitPrelude`. Without it an AppContainer app (Calculator) cannot load them from the install folder. A failure is reported as `kitsError`. |
| `capture.ps1` | The app's own windows from outside: their list, or one drawn with PrintWindow (PW_RENDERFULLCONTENT) as a PNG, for `screenshot_app` / `list_windows`. A UWP app's (Calculator, Photos) window is ApplicationFrameHost's `ApplicationFrameWindow` holding its CoreWindow, so such frames count too (`frame: true`), here and in probe-agent.js's first-window check. Only reads. |
| `LICENSE-frida.txt` | Frida's licence (wxWindows Library Licence 3.1 and the LGPL 2.0 it refers to), copied into the bundle's THIRD_PARTY_LICENSES.txt. |

How an app is changed (`desktop/injection.mjs`, `RuntimeInjection`):

1. The window lists an engine-less app with `native` (framework and a note) or why it is refused.
   Enabling it never restarts it (`desktop/installed.mjs`).
2. Every 2 s the inventory finds its process; `watchApp` attaches in the background when a new one
   appears: `metadata(app, { fresh: true })` (refusals from the probe), Frida attaches, the helper
   reports pid, program file and start time from inside and they must match CIM's, anti-cheat modules
   are checked again, then it waits up to 20 s for the first window and puts the saved changes back.
3. Agents use `discover_app`, `attach_runtime`, `run_native_code`, `save_runtime_mod`,
   `undo_runtime_mod`, `runtime_status` (`watch` says what happened at the last start), and must check
   every region of every open window with `screenshot_app` / `list_windows` before saying a change is done.
4. Crash-loop guard: if the process ends without a normal exit (a crash, or ended from Task Manager)
   or with an exit code other than 0, less than a minute after saved changes were applied, the
   newest change is turned off and the app's chat says so; Undo brings it back.

Refused: packages Windows has only as a stub (not installed until first opened), apps running above BeeDazzle (compared by integrity level), protected processes, processes of
other accounts or services, parts of Windows (csrss, lsass, winlogon, svchost, dwm, explorer, every
program in the Windows folder except the Notepad and Paint stubs, Game Bar and its overlays), security
software, browsers, BeeDazzle itself, ARM64 builds, anti-cheat (a module or file of EasyAntiCheat,
BattlEye, Vanguard, FACEIT, … in or above the game's folder, or an anti-cheat service running for a
game), game launchers (Steam, Battle.net and its Agent, Epic, EA, Ubisoft Connect, Riot Client, the
Xbox app, …) and games (from their store's folder or files, such as steamapps, `.build.info`,
`.egstore`, XboxGames or MicrosoftGame.config, or from a game engine's DLLs: when in doubt, a game is
refused).

Tests: `test/windows-native-engine.test.mjs` and `test/windows-native-discovery.test.mjs` (any OS, in `npm run test:quickstart`),
`test/windows-native-engine-windows.test.mjs` (Windows: constrained language mode, capture, packaged apps
built as signed MSIX by `test/windows-native-engine-windows/packaged.ps1`, a stand-in ApplicationFrameHost
frame, and the Store's Calculator and Notepad, which the CI installs with winget; CI:
`.github/workflows/windows-native-engine.yml`) and
`BEEDAZZLE_NATIVE_TEST=1 node --test test/windows-native-engine-frida.test.mjs` (Linux x64: the real
Frida, laid out by `node scripts/build-windows.mjs --frida <dir> linux-x64`, in a disposable C process).
The test rig's Windows CI runs the bundle against real Win32, WinForms, WPF and Qt apps.
