# Kits: changing native Windows apps by framework

Part 2 of docs/WINDOWS-NATIVE.md. The native engine (part 1) attaches Frida to an app and runs the
agent's JavaScript inside it; a kit is what that JavaScript calls to read and change the app's UI
without knowing the framework's internals. `ctx.kit.<name>` is there in every script.

| Kit | Apps | How | Helper |
| --- | --- | --- | --- |
| `win32` | any program with classic windows: plain C, MFC, Delphi/VCL, wxWidgets, dialogs of everything | USER32: window tree, subclassing on the owning thread, uxtheme/DWM dark mode, GetSysColor hooks, fonts | none |
| `qt` | Qt 5 and Qt 6 Widgets (MSVC and 64-bit MinGW builds) | Qt's exported C++ functions on the GUI thread: style sheets, QObject tree, buttons and line edits | none |
| `xaml` | UWP, WinUI 2, XAML Islands (Paint), WinUI 3, Windows 11's own apps | XAML diagnostics (InitializeXamlDiagnosticsEx, IVisualTreeService3), UI Automation for acting | `xaml/bin/<arch>/beedazzle-xaml.dll` (C++) |
| `dotnet` | WPF and Windows Forms on .NET Framework 4.7.1+ and .NET Core 3.1 / .NET 5+ | a managed helper in the app's own runtime (CLR hosting API / hostfxr), reflection only | `dotnet/bin/BeeDazzle.DotnetKit.dll` (C#, netstandard2.0) |
| `uia` | any app, from outside (no injection) | UI Automation through Windows PowerShell | none |

## Shape

Every in-process kit (`win32`, `qt`, `xaml`, `dotnet`) offers:

```js
ctx.kit.available()                    // kits that apply to this process, most specific first
ctx.kit.<name>.detect(modules?)        // boolean
ctx.kit.<name>.tree({ depth, limit })  // [{ id, type, name, text, bounds: { x, y, width, height }, children }]
ctx.kit.<name>.find(selector)          // flat list of matching nodes
const h = ctx.kit.<name>.style(spec)   // applies; h.remove() undoes; script cleanup undoes too
ctx.kit.<name>.act(id, action, value?) // invoke (click), toggle, set-value, select, focus, show, hide, bounds
```

- `id` is an opaque string, valid in the same process only (win32 `0x1a2b`, qt widget address, xaml
  instance handle, dotnet `d17`). `type` is the window class / C++ class / XAML or .NET type name;
  `name` is the control id / objectName / x:Name / Name; `text` the caption, label or content.
  `bounds` are screen pixels (Qt: Qt's logical pixels; xaml: `null` for now).
- A selector is an id, a `function (node)`, or `{ id, type, name, text }` with strings (exact) or
  RegExps.
- Shared `style` keys: `background` and `foreground` (`'#RRGGBB'`) colour the app's windows and
  what shows them through. Kit-specific keys are in each kit.js and in `KIT_GUIDE` (index.mjs),
  which is what agents read.
- Every change remembers what it replaced and puts it back only if nobody changed it since, so
  stacked changes undo correctly when removed newest first (the engine's order).
- UI work runs on the thread that owns the window/element. Calls from Frida's thread reach it with
  a thread hook that exists only for the call (win32, qt, xaml) or the framework's dispatcher (dotnet).
- Window procedures the kits install sit behind a few bytes of code BeeDazzle allocates and never
  frees: once disabled they jump straight to the original procedure, so a window can never call
  into an unloaded script even if the companion dies before cleanup runs.

## For the engine

`index.mjs` (Node, no I/O on import): `kitPrelude({ arch })` is the JavaScript that goes between
`const ctx = …` and the agent's code in every script; `kitsFor(moduleNames)` names the kits that
apply; `KIT_GUIDE[name]` is the agent-facing paragraph; `KIT_HELPERS` lists the helper binaries with
their SHA-256 (build-windows.mjs checks them); `prepareHelpers()` (Windows) opens the helper folders
to AppContainer apps (UWP), read and run only. Scripts need an `rpc.exports.dispose` that runs
cleanup if `cleanup()` did not, and the engine removes scripts newest first. See #155 on swarmboard.

`uia/uia.mjs` exports `createUia({ run })` (`tree`, `find`, `act` for a verified pid),
`UIA_TOOLS` (`read_app_controls`, `use_app_control`) and `uiaTool(name, input, { pid })`.

The bundle needs `*/bin/**`, `index.mjs`, `common.js`, `*/kit.js` and `uia/*`; `*/src/**` is
source only.

## Helpers

Built by .github/workflows/windows-kits.yml (job `helpers`) from `*/src/`: MSVC with `/Brepro` and the
static C runtime for the XAML helper (x64, x86, arm64), `dotnet build` (deterministic) for the .NET
helper. The committed copies under `*/bin/` are what ships; their hashes are `KIT_HELPERS`.

## Tests

- `node --test test/windows-kits.test.mjs`: index.mjs, uia.mjs, and (with a Python that has frida,
  `BEEDAZZLE_FRIDA_PYTHON`) the prelude inside a real Frida script and the window-procedure stubs.
- `test/windows-kits.windows.test.mjs` runs in the workflow on windows-latest: every kit on real
  apps (test/windows-kits/targets' Win32 x64/x86 and Qt 6/5 fixtures, win-testrig's WinForms, WPF
  and WinUI 3 ones, all started at medium integrity), with the helpers just built from source,
  checked from outside with UI Automation and PrintWindow pixels; screenshots are the
  `windows-kits-shots` artifact. The `helpers` job prints whether each rebuild is byte for byte
  the pinned copy.

## Limits (honest)

- win32: themed push buttons and check boxes draw their own text in the system colours; `dark`
  needs Windows 10 1809+ and covers title bars, scroll bars, lists, edits and buttons, not menus.
  Restoring a control's theme sets it back to the default (an app that had chosen "Explorer" for a
  list view gets the default look back).
- qt: Qt Quick/QML apps have no widgets (use win32 for their window); 32-bit MinGW builds are refused.
- xaml: connects through the diagnostics port of the XAML framework the app actually runs, found
  from its loaded modules: system XAML (UWP, WinUI 2, XAML Islands) through Windows.UI.Xaml.dll,
  `VisualDiagConnectionN`; WinUI 3 through the Microsoft.Internal.FrameworkUdk.dll beside its
  Microsoft.UI.Xaml.dll (app-local or the Windows App SDK framework package),
  `WinUIVisualDiagConnectionN`. WinUI 2's controls DLL is also called Microsoft.UI.Xaml.dll and
  says nothing about the framework. `ctx.kit.xaml.framework()` is `'system'` or `'winui3'`;
  some locked-down system processes refuse. Acting goes through UI Automation, so it needs an x:Name
  or text to find an element. `background` colours the full-window layers that have no background of
  their own, and RichEdit text areas hosted beside the XAML (Notepad's editor is a RichEdit window
  between small XAML islands; EM_SETBKGNDCOLOR gives back the colour it replaces, so undo is exact).
  The framework's root keeps its theme brush, because a theme-resource value cannot
  always be recreated: if one cannot be put back, undo removes BeeDazzle's value and the element
  falls back to its default. Property values read back as the framework writes them (IsChecked
  is "1"/"0"). Resources added later do not change values already resolved with StaticResource.
- uia: Windows PowerShell's managed UI Automation client cannot load its Win32 client-side
  providers, so uia.ps1 hands classic Win32/MSAA controls back to UI Automation's own proxies
  (`UiaRegisterProviderCallback(NULL)`); without that, buttons and check boxes are bare panes.
- dotnet: single-file .NET apps (no hostfxr.dll) and .NET Framework 2.0/3.5 are refused; a helper
  file carrying the internet zone mark (downloaded, extracted by Explorer) is refused by .NET
  Framework, so the installer must not leave that mark on it.
