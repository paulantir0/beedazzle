# Runtime injection in 0.15.2

Open an app or game, choose it under **Choose an open app**, and open its bee panel. The picker uses window owners across Spaces, including unbundled Java processes. Java processes receive separate session identities even if their interpreter shares a bundle ID. The bee joins full-screen Spaces. Minecraft’s launcher and its Java game are separate targets: select the game to change gameplay UI.

## Actual in-process execution

| Runtime | Provider | Capability |
| --- | --- | --- |
| Electron / CEF | Existing CDP connection | Persistent CSS and JavaScript in the original renderer |
| Java 17+ | Java Attach + bundled instrumentation agent | Loaded-class inspection, in-memory Java compilation, exact-class retransformation, cleanup and Undo |
| Native | Optional Frida Python package | Module/export inspection and JavaScript instrumentation inside a process that permits debugger attachment |
| Protected or unsupported runtime | Actual exposed controls | Report the blocked capability; never replace the app with an overlay |

There is no universal permission to inject into every macOS process. SIP, hardened runtime, library validation, target attachment policy, missing compiler modules and runtime versions can prevent attachment. BeeDazzle does not alter these protections, re-sign third-party applications, or silently restart them. The availability probe reports a candidate mechanism; only a successful attach and in-process PID receipt establish a connection.

The Java agent is built with JDK 17+ and targets Java 17 bytecode. Runtime snippets compile using the target JVM’s compiler and classpath. The application must include the `jdk.attach`, `jdk.httpserver` and compiler modules. Minecraft 26.1.2 ships a Java 25 runtime; compatibility with an individual game version still requires inspecting its actual classes and verifying its rendering and input behavior. No Fabric loader or external HUD is required by this provider.

The optional native provider uses a locally installed official `frida` Python package. Set `BEEDAZZLE_FRIDA_PYTHON` to its Python executable or install it in `~/.local/share/beedazzle/frida`. This dependency is not bundled. Frida being installed does not mean that macOS will permit attachment to a particular app. Its low-level APIs work without an Objective-C bridge; additional language bridges must be provided before using their APIs.

## Agent workflow

1. `discover_app` identifies the actual selected process and available engines.
2. `attach_runtime` attempts attachment without restarting the app and checks PID, launch time and executable.
3. JVM: `list_runtime_classes` and `inspect_runtime_class` expose class names and signatures. Native: `list_runtime_modules` and `inspect_runtime_module` expose module/export metadata.
4. `run_runtime_code` executes a Java method body with `BeeRuntime.Context ctx`. `run_native_code` executes a Frida JavaScript function body with `ctx.onCleanup(fn)`. Both must return a result and replace the previous experiment.
5. Register cleanup before changing state. For Java bytecode, use `ctx.transform(type, transformer)` to limit retransformation to the exact class and automatically restore its bytes. For UI changes, schedule work on the app’s actual UI/render thread.
6. Verify the real interface and input behavior. An execution receipt does not establish that a click counter renders or counts correctly.
7. `save_runtime_mod` persists named source with an optimistic version check. `undo_runtime_mod` restores the preceding set of saved changes. `detach_runtime` runs cleanup and removes the live connection.

Saved source is reapplied on explicit attachment only when the runtime identity matches. Unbundled processes use session identities to avoid applying code to a recycled PID; after restart, select the new process and review/reapply its code. Runtime attachment is not silently re-established in the background.

On macOS, process identity comes from `proc_pidinfo(PROC_PIDTBSDINFO)` and `proc_pidpath`. `NSRunningApplication.launchDate` is unavailable for processes started outside LaunchServices, including Minecraft started by its launcher. Missing identity is reported before attachment and is not a JVM policy refusal. Accessibility is not required for Java Attach. Version 0.15.2 replaces earlier zero-date Java target IDs; choose and enable the current game once after updating. Old zero-date IDs are not migrated because they cannot establish that a PID still belongs to the same process.

Java snippets execute with the target application’s privileges. Agent instructions constrain them to the requested feature and prohibit credential access or unrelated actions; they are not a sandbox inside the target JVM. Runtime tools inherit the existing enabled-app and agent scopes and accept no caller-selected PID. Code changes can still crash or hang an app; cleanup cannot reverse arbitrary application side effects. Agents must use hooks with cleanup and avoid blocking application threads.

The Java bridge binds an ephemeral IPv4 loopback port, requires a per-session random token, rejects browser origins, and checks the selected process before every call. Tokens live in a private temporary handshake directory and are removed after attachment. The native bridge uses child-process stdin/stdout. Java hooks are removed after the helper misses its heartbeat for a minute; native scripts unload when their helper exits. Saved source stays on this Mac.

## Build and verify

`BEEDAZZLE_JAVA_HOME=/path/to/jdk bash scripts/build-macos.sh` builds the agent and Mac app. `npm run test:quickstart` checks routing, scope, state, rollback and the existing desktop features. `BEEDAZZLE_JAVA_HOME=/path/to/jdk node --test test/injection-integration.test.mjs` starts a separate JVM directly without LaunchServices, reads its identity through the production Swift kernel reader, attaches to it, inspects its loaded class, changes real method bytecode, verifies execution, and restores the original method with Undo. Run this in an environment that permits the JVM’s local attach socket. The test is mandatory in the macOS preview CI workflow.

Native provider integration is exercised in Linux CI with a disposable C process: the real process output changes from 7 to 42 after a Frida hook and returns to 7 after Undo. This does not establish attachment support for protected macOS binaries.
