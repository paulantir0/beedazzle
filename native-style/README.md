# Native styling inside the original window

This is an experimental in-process module and a separate AppKit test app. It is not enabled in the shipped companion and does not claim to modify Apple Notes or Photo Booth.

## What the proof implements

The app explicitly loads `BeeDazzleNativeStyle.dylib`, which receives that app's actual `NSWindow` pointer. It changes the existing native view objects and inserts decorative HTML/CSS as a child `WKWebView` inside the same content view. It never creates an `NSWindow` or a child window. The original native editor and its document remain in place.

The lab can change an editor's background, text color and font size; style native borders, corners and opacity; and draw animated pixel cats along the bottom of the same window. Decorations accept arbitrary HTML/CSS, including inline SVG, with JavaScript and network access disabled. They pass mouse input through to the original app. Auto Layout keeps them attached during resizing.

Undo restores native appearance and removes decorations. It preserves document edits made after styling. A complete style plan is validated before the current appearance is changed. Missing/ambiguous identifiers, secure text controls, unsupported properties and out-of-range values fail before mutation. This prototype has one active appearance per window; it is not the companion's persistent mod/history integration.

```sh
bash native-style/build.sh
dist/native-style/BeeDazzleNativeStyleLab.app/Contents/MacOS/BeeDazzleNativeStyleLab --test
```

Open `dist/native-style/BeeDazzleNativeStyleLab.app`, click **Apply style**, type in the existing editor, resize the window, then choose **Undo appearance**. It is a clearly named test app, not a replica of Notes. The app and module use ad-hoc development signatures.

The automated test dynamically loads the module and checks original window/editor identity, no new or child windows, focus preservation, native styling, click-through decoration, resizing, invalid-plan atomicity, secure/ambiguous targets, reapply without duplicates, and Undo without discarding document content. The first successful CI run is https://github.com/paulantir0/beedazzle/actions/runs/47399677133. The lab was also opened on the development Mac: Apply changed native colors and font size and displayed cats inside the same window; typing continued in the original editor; Undo retained the new text; reapplying and zooming the window kept the cats anchored at the bottom. This verifies the lab, not compatibility with a third-party app.

## The deployment constraint

This approach needs code to run inside the target application's process. Accessibility alone cannot hand BeeDazzle another app's `NSView` or `NSWindow` objects. There are three practical routes:

| Target | Styling route | Current status |
| --- | --- | --- |
| Electron / exposed CEF web frontend | Existing DOM engine in the real renderer | Implemented; live Minecraft acceptance still outstanding |
| Native app with a supported in-process plugin API | Load this module through that API, select the app's real window, map stable view identifiers | Module proof implemented; app adapters not implemented |
| Developer-owned or cooperating native app | Link/load the module with the app's own signing identity | Demonstrated by the lab |
| Native third-party app that permits runtime libraries | A separately tested, explicit launcher could load the module | Not implemented or claimed compatible |
| Protected Apple app, including the inspected Notes and Photo Booth installations | Vendor cooperation or a different app frontend | No supported generic in-process loading route established |

On this Mac, Notes and Photo Booth reside under `/System/Applications`. Photo Booth is hardened and sandboxed, and its displayed entitlements do not grant DYLD environment loading or third-party library validation exceptions. Minecraft is also hardened and does not grant these exceptions in the inspected launcher signature; use its CEF path, not native runtime loading.

Apple documents that protected processes reject attachment and strip DYLD environment variables. Hardened applications normally validate loaded libraries against their signing team. The DYLD entitlement alone is not sufficient when library validation also rejects the module. These are target-app restrictions, not missing Accessibility permission in BeeDazzle.

No system protection, target app signature, entitlement, permission or installed application is changed by this proof. A copied/re-signed app or turning off protection is not part of the distribution plan; it can break app identity, updates, sandbox containers and permissions and is not a reliable universal product route.

## Next work to ship this

1. Select a real native app with a documented plugin API or a cooperating developer. Load the module there with the appropriate signing identity and verify an actual window.
2. Add an opt-in, app-bound connection to the companion. Treat IPC authentication, lifecycle, main-thread dispatch and app identity as prerequisites before exposing the module to an agent.
3. Discover stable selectors within the participating app; the prototype requires identifiers supplied by the host and does not traverse private SwiftUI internals.
4. Integrate persistent styles, Undo history, window lifecycles and app-update invalidation. Custom-drawn and SwiftUI views may need app-specific render adapters.

## Primary references

- [AppKit view hierarchy](https://developer.apple.com/documentation/appkit/view-hierarchy)
- [Inserting a subview](https://developer.apple.com/documentation/appkit/nsview/addsubview(_:positioned:relativeto:))
- [System Integrity Protection: runtime protections](https://developer.apple.com/library/archive/documentation/Security/Conceptual/System_Integrity_Protection_Guide/RuntimeProtections/RuntimeProtections.html)
- [Allow DYLD environment variables](https://developer.apple.com/documentation/bundleresources/entitlements/com.apple.security.cs.allow-dyld-environment-variables)
- [Library validation](https://developer.apple.com/documentation/bundleresources/entitlements/com.apple.security.cs.disable-library-validation)
