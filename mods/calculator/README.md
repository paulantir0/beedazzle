# Key Lights for Windows Calculator

Key Lights adds the film’s diagonal rainbow wave to the real Calculator keypad. It runs as a separate Windows x64 app. The colors come from the launch film at 64.15 seconds. The underlying Calculator theme, native hover and press states can change how they look. Dark mode gives the closest match.

## Try it

1. Run `BeeDazzle-Key-Lights.exe`. Use the **standalone** build to run without installing a runtime. The smaller **portable** build requires the [.NET 10 Desktop Runtime for Windows x64](https://dotnet.microsoft.com/en-us/download/dotnet/10.0).
2. Focus Microsoft Calculator, choose **Standard**, and make the window tall enough to see all six keypad rows. Key Lights opens Calculator if it was closed.
3. Try **6 × 7 =**. Calculator receives your clicks and keyboard input. Key Lights draws translucent rounded rectangles over the 24 buttons and leaves the display, history, memory controls and menus alone.
4. Click the nine-color notification-area icon to toggle the effect. Right-click for **Animate the wave**, **Open Calculator** or **Exit Key Lights**. Running the same executable again also exits. You may need to expand the notification-area overflow.

No administrator privileges, account or network connection are required. Key Lights adds no startup entry and makes no persistent changes to Calculator. The tray app continues running when Calculator closes. The effect hides when Calculator loses focus, high contrast is on, or the keypad layout cannot be verified. Windows’ reduced-motion setting disables the animation.

## How it works

The app verifies the foreground window’s package family and looks up the IDs in Microsoft’s [Standard operators](https://github.com/microsoft/calculator/blob/main/src/Calculator/Views/CalculatorStandardOperators.xaml) and [number pad](https://github.com/microsoft/calculator/blob/main/src/Calculator/Views/NumberPad.xaml). A worker uses [Windows UI Automation](https://learn.microsoft.com/en-us/windows/win32/winauto/uiauto-threading) to read button IDs, visibility and screen bounds. It never requests the calculation or sends input. A [transparent layered window](https://learn.microsoft.com/en-us/windows/win32/winmsg/window-features#layered-windows) paints the colors and lets clicks pass through.

This standalone add-on has its own switch in the notification area. The BeeDazzle desktop picker and Chrome extension do not install it.

## Build and check

From the repository root with the .NET 10 SDK, run

```sh
dotnet publish mods/calculator/KeyLights.csproj -c Release -r win-x64 --self-contained true -p:PublishSingleFile=true -p:IncludeNativeLibrariesForSelfExtract=true -p:EnableCompressionInSingleFile=true -o mods/calculator/artifacts/standalone
dotnet publish mods/calculator/KeyLights.csproj -c Release -r win-x64 --self-contained false -p:PublishSingleFile=true -o mods/calculator/artifacts/portable
node --test test/calculator-parity.test.mjs
```

For an additional native check, exit any running Key Lights instance. On Windows, open Calculator in Standard mode, run the command below from the build directory in PowerShell, then focus Calculator within 15 seconds.

```powershell
(Start-Process -FilePath '.\BeeDazzle-Key-Lights.exe' -ArgumentList '--verify' -Wait -PassThru).ExitCode
```

Exit code **0** means the app identified the complete keypad twice, verified the click-through styles and kept Calculator in front. **3** means another instance is open. **4** means Windows could not create the window and **5** means the check timed out. This check does not press buttons or change the calculation. Manually check mouse, touch, keyboard, moving between monitors and tray exit on Windows before distribution.
