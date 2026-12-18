import SwiftUI
import WebKit
import AppKit
import ServiceManagement

// The app delegate owns the model: the Dock icon, launching and quitting reach the main window and the shell.
@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate {
    let model = HarnessModel()
    func applicationDidFinishLaunching(_ notification: Notification) { model.launched() }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { false }
    // The Dock icon (or opening BeeDazzle again from Finder) brings the window back, as with any Mac app, and shows the
    // bee again if it was hidden.
    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        model.sideToggleEnabled = true
        model.mainWindow.show()
        return false
    }
    // Quitting ends the shell's input first: the companion saves and closes its app connections, then BeeDazzle quits.
    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        model.stopShell { NSApp.reply(toApplicationShouldTerminate: true) } ? .terminateLater : .terminateNow
    }
}

// The main window is the shared window page (MainWindow.swift); the menu bar bee is SwiftUI, the floating bee
// AppKit with a SwiftUI look (FloatingBee.swift).
@main
struct BeeDazzleApp: App {
    @NSApplicationDelegateAdaptor(AppDelegate.self) var delegate
    var body: some Scene {
        MenuBarExtra { BeeDazzleMenu(model: delegate.model) } label: {
            Image(nsImage: BeeDazzleBrand.menuBarIcon).renderingMode(.original).accessibilityLabel("BeeDazzle")
        }
    }
}

struct BeeDazzleMenu: View {
    @ObservedObject var model: HarnessModel
    var body: some View {
        Toggle("Show the bee", isOn: $model.sideToggleEnabled)
        Divider()
        Button("Change the current app…") { model.sideToggle?.openBox() }
        Button("Choose an open app…") { model.sideToggle?.choose() }
        Button("Undo in the current app") { model.sideToggle?.undo() }.disabled(model.busy)
        Divider()
        Button("Open BeeDazzle") { model.mainWindow.show(model.frontmostChat) }
        Divider()
        Button("Quit BeeDazzle") { NSApp.terminate(nil) }.keyboardShortcut("q")
    }
}

struct InstalledInfo: Identifiable {
    var id: String { app }
    let app: String, status: String, message: String, path: String
    let installed: Bool, enabled: Bool, changes: Int
}

struct AgentInfo: Identifiable {
    var id: String { name }
    let name: String
    let installed: Bool
    let ready: Bool
}
struct AgentConnection: Identifiable {
    let id: String, name: String
    let apps: [String]
}

@MainActor
final class HarnessModel: NSObject, ObservableObject, WKNavigationDelegate, WKUIDelegate {
    @Published var app = "discord"
    @Published var demo = false
    @Published var installedApps: [InstalledInfo] = []
    var requestPending: [String: CheckedContinuation<Void, Error>] = [:]
    @Published var replies: [String: String] = [:]
    @Published var error = ""
    @Published var busy = false
    struct ActiveRequest {
        let id: String, text: String, detail: String
    }
    @Published var running: [String: ActiveRequest] = [:]
    @Published var restoreSites = UserDefaults.standard.bool(forKey: "restoreSites") {
        didSet { UserDefaults.standard.set(restoreSites, forKey: "restoreSites"); publishMacState() }
    }
    let browserEvents = BrowserEvents()
    func stop(_ target: String) {
        if let run = running[target] { send(["type": "cancel", "runID": run.id]) }
    }
    @Published var agents: [AgentInfo] = []
    @Published var connections: [AgentConnection] = []
    // "Show the bee": the floating bee (SideToggle.swift), under the key the side toggle had, so the choice carries over.
    @Published var sideToggleEnabled = BeeSettings.defaults.object(forKey: "sideToggleEnabled") as? Bool ?? true {
        didSet { BeeSettings.defaults.set(sideToggleEnabled, forKey: "sideToggleEnabled"); sideToggle?.settingChanged(); publishMacState() }
    }
    var sideToggle: SideToggleController?
    var panelPending: [String: CheckedContinuation<Any, Error>] = [:]
    let world = WKContentWorld.world(name: "BeeDazzle")
    var views: [String: WKWebView] = [:]
    var worker: Process?
    var workerInput: FileHandle?
    var outputBuffer = Data()
    let resources: URL
    var key: String { "\(app):\(demo ? "demo" : "installed")" }
    // The main window (the shared window page), the bee's box for apps (the page's /box) and the local demo.
    let mainWindow = MainWindow()
    let sideBox = SideBox()
    private(set) lazy var demoWindow = DemoWindow(model: self)
    // The Node shell (desktop/host/mac-host.mjs): whether its window server is up, its restarts after a crash,
    // and what finishes quitting once it has exited.
    private var shellReady = false
    private var shellRestarts: [Date] = []
    private var quitting: (() -> Void)?
    private var macTimer: Timer?
    private var macSent = ""
    // The Mac apps turned on with the bee (the companion's mac-apps), and the icons the window shows for apps.
    private var macAppIDs: [String] = []
    private var icons: [String: String] = [:]
    // --window-test (test/mac-window-e2e.mjs): prints a session link, the main screen, and the window's, the bee's and
    // the box's numbers and frames, and takes `show <place>`, `probe` and `bee …` lines on stdin.
    let testing = BeeSettings.testing

    override init() {
        resources = Bundle.main.resourceURL!
        super.init()
        sideToggle = SideToggleController(model: self)
        mainWindow.requestLink = { [weak self] in if self?.shellReady == true { self?.send(["type": "shell-link"]) } }
        mainWindow.diagnose = testing
        sideBox.requestLink = { [weak self] in if self?.shellReady == true { self?.send(["type": "shell-link", "view": "/box"]) } }
        sideBox.picking = { [weak self] on in self?.sideToggle?.filePickerChanged(on) }
        if testing { startTestControl() }
        macTimer = Timer.scheduledTimer(withTimeInterval: 2, repeats: true) { [weak self] _ in Task { @MainActor in self?.publishMacState() } }
        startWorker()
    }
    // At launch the window opens; on --show's place when given (an app's chat, home, settings or mac: the Mac
    // window test uses it). BEEDAZZLE_APPEARANCE=light|dark sets the look for screenshots.
    func launched() {
        switch ProcessInfo.processInfo.environment["BEEDAZZLE_APPEARANCE"] {
        case "dark": NSApp.appearance = NSAppearance(named: .darkAqua)
        case "light": NSApp.appearance = NSAppearance(named: .aqua)
        default: break
        }
        let args = CommandLine.arguments
        mainWindow.show(args.firstIndex(of: "--show").flatMap { $0 + 1 < args.count ? args[$0 + 1] : nil })
    }
    private func say(_ line: String) { FileHandle.standardOutput.write(Data((line + "\n").utf8)) }
    private func startTestControl() {
        mainWindow.presented = { [weak self] number in self?.say("BEEDAZZLE_WINDOW \(number)") }
        // The main screen's frame and visible frame, then the bee and its box each time they show or move, in AppKit's
        // screen coordinates (from the bottom left of the main screen): BEEDAZZLE_BEE <number> <x> <y> <w> <h>, or
        // BEEDAZZLE_BEE hidden; BEEDAZZLE_BOX the same.
        if let screen = NSScreen.screens.first {
            let f = screen.frame, v = screen.visibleFrame
            say("BEEDAZZLE_SCREEN \(Double(f.minX)) \(Double(f.minY)) \(Double(f.width)) \(Double(f.height)) \(Double(v.minX)) \(Double(v.minY)) \(Double(v.width)) \(Double(v.height))")
        }
        sideToggle?.placed = { [weak self] kind, window in
            guard let window else { self?.say("BEEDAZZLE_\(kind) hidden"); return }
            let f = window.frame
            self?.say("BEEDAZZLE_\(kind) \(window.windowNumber) \(Double(f.minX)) \(Double(f.minY)) \(Double(f.width)) \(Double(f.height))")
        }
        sideToggle?.report()
        FileHandle.standardInput.readabilityHandler = { [weak self] handle in
            let data = handle.availableData
            guard !data.isEmpty else { handle.readabilityHandler = nil; return }
            let lines = String(decoding: data, as: UTF8.self).split(separator: "\n").map(String.init)
            Task { @MainActor in
                for line in lines {
                    let parts = line.split(separator: " ", maxSplits: 1).map(String.init)
                    if parts.first == "show" { self?.mainWindow.show(parts.count > 1 ? parts[1] : nil) }
                    if parts.first == "probe" { self?.mainWindow.probe { self?.say("BEEDAZZLE_PROBE \($0)") } }
                    // bee <bundle id>: the box for that running app, as Choose an open app opens it; bee close; bee choose
                    // (the menu bar's Choose an open app…); bee show and bee hide (Show the bee); bee move <x> <y> (the bee
                    // dropped there); bee where (prints it).
                    if parts.first == "bee", parts.count > 1 {
                        let words = parts[1].split(separator: " ").map(String.init)
                        switch words.first ?? "" {
                        case "close": self?.sideToggle?.closeBox()
                        case "choose": self?.sideToggle?.choose()
                        case "show": self?.sideToggleEnabled = true
                        case "hide": self?.sideToggleEnabled = false
                        case "where": self?.sideToggle?.report()
                        case "move":
                            if words.count == 3, let x = Double(words[1]), let y = Double(words[2]) { self?.sideToggle?.moveBee(to: CGPoint(x: x, y: y), save: true) }
                        default:
                            if let target = RunningApps.targets().first(where: { $0.bundle == words[0] }) { self?.sideToggle?.openTarget(target) }
                        }
                    }
                }
            }
        }
    }
    // The bee's box, for the shell: the app it is for (Discord, Notion, a Mac app), whether it is open, and whether it
    // shows its list of open apps (no app yet, or Choose an open app…); the box's page follows it. Safari and Chrome
    // have their own box, so the shared one is closed for them.
    func sideBeeChanged() {
        guard shellReady, let controller = sideToggle else { return }
        if controller.choosing || controller.target == nil {
            send(["type": "shell-bee", "open": controller.expanded, "picking": true]); return
        }
        guard let target = controller.target, !target.isBrowser else { send(["type": "shell-bee", "open": false]); return }
        let app = target.adapter ?? target.macID
        var message: [String: Any] = ["type": "shell-bee", "app": app, "name": target.name, "open": controller.expanded,
                                      "kind": target.java ? "java" : target.adapter != nil || target.electron ? "electron" : "native"]
        if let icon = icon(app) { message["icon"] = icon }
        send(message)
    }
    // Discord or Notion when it is the app in front: Open BeeDazzle opens its chat.
    var frontmostChat: String? {
        let id = NSWorkspace.shared.frontmostApplication?.bundleIdentifier
        return InstalledAppSpec.apps.first { $0.value.bundleID == id }?.key
    }
    func workerStopped() {
        workerInput = nil
        busy = false
        running = [:]
        error = "Companion stopped. Reopen BeeDazzle."
        let failure = InstalledAppHost.failure(error)
        for request in requestPending.values { request.resume(throwing: failure) }
        for panel in panelPending.values { panel.resume(throwing: failure) }
        requestPending.removeAll()
        panelPending.removeAll()
    }
    func send(_ message: [String: Any]) {
        guard let data = try? JSONSerialization.data(withJSONObject: message) else { return }
        guard let workerInput else { workerStopped(); return }
        do { try workerInput.write(contentsOf: data + Data([10])) }
        catch { workerStopped() }
    }
    // The shared Node shell (desktop/host/mac-host.mjs) runs the companion and serves the window page; this
    // app stays the companion's host. Every line below is the companion's own protocol, plus the shell's
    // shell-* lines (MAC-WINDOW.md).
    func startWorker() {
        let process = Process(), input = Pipe(), output = Pipe(), errors = Pipe()
        process.executableURL = Bundle.main.bundleURL.appendingPathComponent("Contents/MacOS/node")
        process.arguments = [resources.appendingPathComponent("desktop/host/mac-host.mjs").path] + (testing ? ["--print-link"] : [])
        process.standardInput = input; process.standardOutput = output; process.standardError = errors
        workerInput = input.fileHandleForWriting
        outputBuffer = Data()
        output.fileHandleForReading.readabilityHandler = { [weak self] handle in
            let data = handle.availableData
            guard !data.isEmpty else { handle.readabilityHandler = nil; return }
            DispatchQueue.main.async { self?.receive(data) }
        }
        errors.fileHandleForReading.readabilityHandler = { [weak self] handle in
            let data = handle.availableData
            guard !data.isEmpty else { handle.readabilityHandler = nil; return }
            let text = String(data: data, encoding: .utf8) ?? "Companion error"
            Task { @MainActor in self?.error = String(text.suffix(1000)) }
        }
        process.terminationHandler = { [weak self] process in Task { @MainActor in self?.shellExited(process) } }
        do { try process.run(); worker = process }
        catch { workerStopped(); self.error = "Could not start bundled runtime: \(error.localizedDescription)" }
    }
    // Exit 0 is Quit (in the window, or BeeDazzle quitting); anything else is a crash, restarted up to three
    // times a minute.
    private func shellExited(_ process: Process) {
        guard process === worker else { return }
        worker = nil; shellReady = false
        workerStopped()
        if let quitting { self.quitting = nil; quitting(); return }
        if process.terminationReason == .exit && process.terminationStatus == 0 { NSApp.terminate(nil); return }
        shellRestarts = shellRestarts.filter { Date().timeIntervalSince($0) < 60 }
        guard shellRestarts.count < 3 else { error = "BeeDazzle keeps stopping. Quit it and open it again."; return }
        shellRestarts.append(Date())
        DispatchQueue.main.asyncAfter(deadline: .now() + 1) { [weak self] in self?.startWorker() }
    }
    // Quitting: the shell's input ends; the companion saves and closes its app connections, then the shell exits
    // and `done` runs (after six seconds at most). False when there is nothing to wait for.
    func stopShell(_ done: @escaping () -> Void) -> Bool {
        guard let worker, worker.isRunning else { return false }
        quitting = done
        try? workerInput?.close(); workerInput = nil
        DispatchQueue.main.asyncAfter(deadline: .now() + 6) { [weak self] in
            guard let self, let quitting = self.quitting else { return }
            self.quitting = nil; quitting()
        }
        return true
    }
    // What Settings' Mac sections show (desktop/host/mac.mjs, cleanMac), sent whenever it changes.
    func publishMacState() {
        guard shellReady else { return }
        var appIcons: [String: String] = [:]
        for app in ["discord", "notion"] + macAppIDs { if let icon = icon(app) { appIcons[app] = icon } }
        let state: [String: Any] = ["sideBee": sideToggleEnabled, "restoreSites": restoreSites,
                                    "accessibility": ["granted": AccessibilityAccess.granted, "path": AccessibilityAccess.appPath],
                                    "running": RunningApps.targets().prefix(80).map { ["id": $0.bundle, "name": $0.name] }, "icons": appIcons]
        guard let data = try? JSONSerialization.data(withJSONObject: state, options: .sortedKeys), let text = String(data: data, encoding: .utf8), text != macSent else { return }
        macSent = text
        send(["type": "shell-mac", "state": state])
    }
    // An app's icon for the window's sidebar: a 64-pixel PNG, kept once made.
    private func icon(_ app: String) -> String? {
        if let made = icons[app] { return made }
        var image: NSImage?
        if let spec = InstalledAppSpec.apps[app] { image = spec.installedURL().map { NSWorkspace.shared.icon(forFile: $0.path) } }
        else if app.hasPrefix("mac:") {
            let id = String(app.dropFirst(4))
            image = NSWorkspace.shared.urlForApplication(withBundleIdentifier: id).map { NSWorkspace.shared.icon(forFile: $0.path) } ?? RunningApps.resolve(id)?.icon
        }
        guard let image, let png = Self.png(image, side: 64) else { return nil }
        icons[app] = "data:image/png;base64," + png.base64EncodedString()
        return icons[app]
    }
    static func png(_ image: NSImage, side: Int) -> Data? {
        guard let bitmap = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: side, pixelsHigh: side, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0) else { return nil }
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: bitmap)
        image.draw(in: NSRect(x: 0, y: 0, width: side, height: side), from: .zero, operation: .copy, fraction: 1)
        NSGraphicsContext.restoreGraphicsState()
        return bitmap.representation(using: .png, properties: [:])
    }
    func receive(_ data: Data) {
        outputBuffer.append(data)
        while let end = outputBuffer.firstIndex(of: 10) {
            let line = outputBuffer.prefix(upTo: end)
            outputBuffer.removeSubrange(...end)
            guard let m = (try? JSONSerialization.jsonObject(with: line)) as? [String: Any], let type = m["type"] as? String else { continue }
            switch type {
            case "status":
                agents = (m["agents"] as? [[String: Any]] ?? []).map { AgentInfo(name: $0["name"] as? String ?? "", installed: $0["installed"] as? Bool ?? false, ready: $0["ready"] as? Bool ?? false) }
                busy = m["busy"] as? Bool ?? false
                var active: [String: ActiveRequest] = [:]
                for run in m["runs"] as? [[String: Any]] ?? [] {
                    // Chrome extension chats have their own Stop button and progress.
                    guard run["chat"] == nil, let target = run["target"] as? String, let id = run["id"] as? String else { continue }
                    let progress = run["progress"] as? [String: Any] ?? [:]
                    active[target] = ActiveRequest(id: id, text: progress["text"] as? String ?? "Working…", detail: progress["detail"] as? String ?? "")
                }
                running = active
            // The window asks whether to allow Chrome.
            case "pair": mainWindow.show()
            case "browser-setup": error = BrowserSupport.setupHint(m["bundle"] as? String ?? "com.google.Chrome")
            case "connections":
                connections = (m["connections"] as? [[String: Any]] ?? []).filter { $0["revoked"] as? Bool != true }.map { AgentConnection(id: $0["id"] as? String ?? "", name: $0["name"] as? String ?? "Agent", apps: $0["apps"] as? [String] ?? []) }
            case "reply": replies[m["target"] as? String ?? key] = m["text"] as? String ?? ""
            case "error": error = m["text"] as? String ?? "Something went wrong."
            case "native": handleNative(m)
            case "host": handleHost(m)
            case "request-result":
                if let id = m["id"] as? String, let pending = requestPending.removeValue(forKey: id) {
                    if let error = m["error"] as? String { pending.resume(throwing: InstalledAppHost.failure(error)) }
                    else { pending.resume() }
                }
            case "panel-result":
                if let id = m["id"] as? String, let pending = panelPending.removeValue(forKey: id) {
                    if let error = m["error"] as? String { pending.resume(throwing: InstalledAppHost.failure(error)) }
                    else { pending.resume(returning: m["value"] ?? NSNull()) }
                }
            case "mac-apps":
                macAppIDs = (m["apps"] as? [[String: Any]] ?? []).compactMap { $0["app"] as? String }
                publishMacState()
            case "installed-status":
                installedApps = (m["apps"] as? [[String: Any]] ?? []).map { a in
                    InstalledInfo(app: a["app"] as? String ?? "", status: a["status"] as? String ?? "checking", message: a["message"] as? String ?? "", path: a["path"] as? String ?? "", installed: a["installed"] as? Bool ?? false, enabled: a["enabled"] as? Bool ?? false, changes: a["changes"] as? Int ?? 0)
                }
            // The shell's window server is up (again, after a restart): a window open or wanted loads the page.
            case "shell-ready":
                shellReady = true
                if let print = m["print"] as? String { say("BEEDAZZLE_LINK \(print)") }
                if mainWindow.needsPage, let link = m["link"] as? String { mainWindow.load(link) }
                if let box = m["box"] as? String { sideBox.load(box) }
                macSent = ""; publishMacState(); sideBeeChanged()
            case "shell-link":
                if let link = m["link"] as? String { if m["view"] as? String == "/box" { sideBox.load(link) } else { mainWindow.load(link) } }
            case "shell-open": mainWindow.show()
            // An answer landed while BeeDazzle was in the background: the Dock icon asks for attention.
            case "shell-activity": if m["done"] != nil, !NSApp.isActive { NSApp.requestUserAttention(.informationalRequest) }
            default: break
            }
        }
    }
    func webView(for target: String) -> WKWebView {
        if let view = views[target] { return view }
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()
        config.preferences.javaScriptCanOpenWindowsAutomatically = true
        if let source = try? String(contentsOf: resources.appendingPathComponent("desktop/runtime.js"), encoding: .utf8) {
            config.userContentController.addUserScript(WKUserScript(source: source, injectionTime: .atDocumentEnd, forMainFrameOnly: true, in: world))
        }
        let view = WKWebView(frame: .zero, configuration: config)
        view.navigationDelegate = self; view.uiDelegate = self
        view.allowsBackForwardNavigationGestures = true
        views[target] = view
        let name = target.hasPrefix("notion") ? "notion" : "discord"
        var parts = URLComponents(url: resources.appendingPathComponent("desktop/web/demo.html"), resolvingAgainstBaseURL: false)!
        parts.queryItems = [URLQueryItem(name: "app", value: name)]
        view.loadFileURL(parts.url!, allowingReadAccessTo: resources.appendingPathComponent("desktop/web"))
        return view
    }
    func keyFor(_ view: WKWebView) -> String? { views.first { $0.value === view }?.key }
    func allowed(_ view: WKWebView, target: String) -> Bool {
        guard let url = view.url else { return false }
        return target.hasSuffix(":demo") && url.isFileURL && url.path == resources.appendingPathComponent("desktop/web/demo.html").path
    }
    func handleHost(_ m: [String: Any]) {
        guard let id = m["id"] as? String, let name = m["name"] as? String else { return }
        let input = m["input"] as? [String: Any] ?? [:]
        Task { @MainActor in
            do {
                let result: [String: Any]
                switch name {
                case "browser-tab": result = try await browserEvents.call(input)
                case "attachment-preview": result = try await AttachmentPreview.make(input)
                case "accessibility-status": result = AccessibilityAccess.snapshot()
                case "inventory": result = ["apps": InstalledAppHost.inventory(input["apps"] as? [String] ?? [])]
                case "engine-discover": result = try InstalledAppHost.metadata(input["app"] as? String ?? "")
                case "launch-installed": result = try await InstalledAppHost.launch(app: input["app"] as? String ?? "", expectedPID: input["expectedPID"] as? Int ?? 0, port: input["port"] as? Int ?? 0)
                case "focus-installed": try InstalledAppHost.focus(input["app"] as? String ?? ""); result = ["ok": true]
                case "mac-sync": sideToggle?.sync(input); result = ["ok": true]
                // The shell's own calls (ids shell-…; mac.mjs never passes these on from the companion).
                case "window-login-item" where id.hasPrefix("shell-"):
                    if let on = input["on"] as? Bool { try await setLoginItem(on) }
                    result = ["enabled": SMAppService.mainApp.status == .enabled]
                case "window-mac" where id.hasPrefix("shell-"): result = try windowSetting(input)
                // The box's X and Escape (its page, through the shell).
                case "window-bee" where id.hasPrefix("shell-"): sideToggle?.closeBox(); result = ["ok": true]
                case let operation where operation.hasPrefix("mac-"):
                    guard let sideToggle else { throw InstalledAppHost.failure("The bee isn’t ready yet.") }
                    result = try await sideToggle.call(String(operation.dropFirst(4)), input: input)
                default: throw InstalledAppHost.failure("Unknown app operation.")
                }
                send(["type": "host-result", "id": id, "result": result])
            } catch { send(["type": "host-result", "id": id, "error": error.localizedDescription]) }
        }
    }
    // Settings' Mac sections in the window (desktop/host/ui/mac.js, through mac.mjs).
    func windowSetting(_ input: [String: Any]) throws -> [String: Any] {
        switch input["op"] as? String ?? "" {
        case "side-bee": if let on = input["on"] as? Bool { sideToggleEnabled = on }
        case "restore-sites": if let on = input["on"] as? Bool { restoreSites = on }
        case "accessibility": AccessibilityAccess.request()
        case "accessibility-check", "running": break // read again below
        case "reveal-app": NSWorkspace.shared.activateFileViewerSelecting([Bundle.main.bundleURL])
        case "demo": demoWindow.show()
        // The box's Turn on (or Restart) for its app.
        case "enable-bee": sideToggle?.enable()
        // An app from the box's list or Settings' Change an app that won't come to the front: the box opens for it.
        case "open-bee":
            guard let id = input["id"] as? String, let target = RunningApps.targets().first(where: { $0.bundle == id }) else { throw InstalledAppHost.failure("This app closed. Choose it again.") }
            sideToggle?.openTarget(target)
        default: throw InstalledAppHost.failure("Unknown Mac setting.")
        }
        macSent = ""; publishMacState()
        return ["ok": true]
    }
    // Open at login (the window's Settings): Apple's SMAppService, as before.
    func setLoginItem(_ on: Bool) async throws {
        do {
            if on { try SMAppService.mainApp.register() } else { try await SMAppService.mainApp.unregister() }
        } catch { throw InstalledAppHost.failure("Open at login didn’t change: \(error.localizedDescription)") }
        if SMAppService.mainApp.status == .requiresApproval { SMAppService.openSystemSettingsLoginItems() }
    }
    func panelTool(app: String, name: String, input: [String: Any]) async throws -> Any {
        let id = UUID().uuidString
        return try await withCheckedThrowingContinuation { continuation in
            panelPending[id] = continuation
            send(["type": "panel-tool", "id": id, "app": app, "name": name, "input": input])
            Task { @MainActor [weak self] in
                try? await Task.sleep(nanoseconds: 25_000_000_000)
                if let pending = self?.panelPending.removeValue(forKey: id) { pending.resume(throwing: InstalledAppHost.failure("The mapped control did not answer. Inspect the app before retrying.")) }
            }
        }
    }
    func handleNative(_ m: [String: Any]) {
        guard let id = m["id"] as? String, let target = m["target"] as? String, let name = m["name"] as? String else { return }
        guard let view = views[target], allowed(view, target: target) else {
            send(["type":"native-result", "id":id, "result":["isError":true, "content":"Open the selected app view and finish signing in before changing its interface."]]); return
        }
        let input = m["input"] as? [String: Any] ?? [:]
        Task { @MainActor in
            do {
                let value = try await view.callAsyncJavaScript("if (!globalThis.BeeDazzleHarness) throw new Error('Page is still loading'); return await globalThis.BeeDazzleHarness.invoke(name, input);", arguments: ["name":name,"input":input], in: nil, contentWorld: world)
                self.send(["type":"native-result", "id":id, "result":value as? [String: Any] ?? ["content":"Done"]])
            } catch {
                self.send(["type":"native-result", "id":id, "result":["isError":true,"content":error.localizedDescription]])
            }
        }
    }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard let target = keyFor(webView) else { return }
        if allowed(webView, target: target) { send(["type":"loaded", "target":target]) }
    }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        if (error as NSError).code != NSURLErrorCancelled { self.error = "Page could not load: \(error.localizedDescription). The local demo is available offline." }
    }
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url else { decisionHandler(.cancel); return }
        if ["https", "http", "file", "about"].contains(url.scheme ?? "") { decisionHandler(.allow) }
        else { decisionHandler(.cancel); error = "Open external links in your browser." }
    }
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if action.targetFrame == nil, let url = action.request.url, ["https", "http"].contains(url.scheme ?? "") { webView.load(action.request) }
        return nil
    }
    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let alert = NSAlert(); alert.messageText = message; alert.runModal(); completionHandler()
    }
    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let alert = NSAlert(); alert.messageText = message; alert.addButton(withTitle: "OK"); alert.addButton(withTitle: "Cancel"); completionHandler(alert.runModal() == .alertFirstButtonReturn)
    }
    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (String?) -> Void) {
        let alert = NSAlert(); alert.messageText = prompt; alert.addButton(withTitle: "OK"); alert.addButton(withTitle: "Cancel")
        let field = NSTextField(frame: NSRect(x: 0, y: 0, width: 260, height: 24)); field.stringValue = defaultText ?? ""; alert.accessoryView = field
        completionHandler(alert.runModal() == .alertFirstButtonReturn ? field.stringValue : nil)
    }
    func submit(_ message: [String: Any]) async throws {
        let id = UUID().uuidString
        try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
            requestPending[id] = continuation
            var payload = message; payload["requestID"] = id; send(payload)
            Task { @MainActor [weak self] in
                try? await Task.sleep(nanoseconds: 30_000_000_000)
                if let pending = self?.requestPending.removeValue(forKey: id) { pending.resume(throwing: InstalledAppHost.failure("The request was not acknowledged. Check BeeDazzle before sending again.")) }
            }
        }
    }
    func action(_ type: String, name: String? = nil) { error = ""; var m: [String:Any] = ["type":type,"target":key]; if let name { m["name"] = name }; send(m) }
}

struct HarnessWebView: NSViewRepresentable {
    let model: HarnessModel
    let target: String
    func makeNSView(context: Context) -> NSView { let host = NSView(); mount(host); return host }
    func updateNSView(_ host: NSView, context: Context) { mount(host) }
    func mount(_ host: NSView) {
        let web = model.webView(for: target)
        if web.superview !== host { host.subviews.forEach { $0.removeFromSuperview() }; web.removeFromSuperview(); host.addSubview(web); web.translatesAutoresizingMaskIntoConstraints = false; NSLayoutConstraint.activate([web.leadingAnchor.constraint(equalTo:host.leadingAnchor),web.trailingAnchor.constraint(equalTo:host.trailingAnchor),web.topAnchor.constraint(equalTo:host.topAnchor),web.bottomAnchor.constraint(equalTo:host.bottomAnchor)]) }
    }
}
