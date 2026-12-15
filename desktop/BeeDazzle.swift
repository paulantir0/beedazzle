import SwiftUI
import WebKit
import AppKit
import ServiceManagement

final class AppDelegate: NSObject, NSApplicationDelegate {
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { false }
}

@main
struct BeeDazzleApp: App {
    @NSApplicationDelegateAdaptor(AppDelegate.self) var delegate
    @StateObject private var model = HarnessModel()
    var body: some Scene {
        WindowGroup("BeeDazzle", id: "main") {
            HarnessView(model: model).frame(minWidth: 480, minHeight: 660)
        }.defaultSize(width: 540, height: 820)
        .commands { CommandGroup(replacing: .newItem) {} }
        MenuBarExtra { BeeDazzleMenu(model: model) } label: {
            Image(nsImage: BeeDazzleBrand.menuBarIcon).renderingMode(.original).accessibilityLabel("BeeDazzle")
        }
    }
}

struct BeeDazzleMenu: View {
    @ObservedObject var model: HarnessModel
    @Environment(\.openWindow) private var openWindow
    func show(_ app: String? = nil) {
        if let app { model.app = app } else { model.chooseFrontmost() }
        model.demo = false; openWindow(id: "main"); NSApp.activate(ignoringOtherApps: true)
    }
    var body: some View {
        Button("Change the current app…") { model.sideToggle?.toggle() }
        Button("Choose an open app…") { show() }
        Divider()
        Toggle("Show side toggle", isOn: $model.sideToggleEnabled)
        Button("Undo in the current app") { model.sideToggle?.undo() }.disabled(model.busy)
        Button("Open BeeDazzle") { show(model.app) }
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
    @Published var launchAtLogin = SMAppService.mainApp.status == .enabled
    @Published var prompt = ""
    @Published var draftFiles: [String: [RequestFile]] = [:]
    @Published var submitting = false
    var requestPending: [String: CheckedContinuation<Void, Error>] = [:]
    @Published var status = "Starting your companion…"
    @Published var replies: [String: String] = [:]
    @Published var error = ""
    @Published var busy = false
    struct ActiveRequest {
        let id: String, text: String, detail: String
    }
    @Published var running: [String: ActiveRequest] = [:]
    @Published var restoreSites = UserDefaults.standard.bool(forKey: "restoreSites") {
        didSet { UserDefaults.standard.set(restoreSites, forKey: "restoreSites") }
    }
    let browserEvents = BrowserEvents()
    func stop(_ target: String) {
        if let run = running[target] { send(["type": "cancel", "runID": run.id]) }
    }
    @Published var agents: [AgentInfo] = []
    @Published var selectedAgent = "codex"
    @Published var pairing: [String: String]?
    @Published var connectionName = "My agent"
    @Published var connections: [AgentConnection] = []
    @Published var connectionExport: [String: String] = [:]
    @Published var copyStatus = ""
    @Published var externalActivity = ""
    @Published var allowMacApps = true
    @Published var macApps: [[String: String]] = []
    @Published var sideToggleEnabled = UserDefaults.standard.object(forKey: "sideToggleEnabled") as? Bool ?? true {
        didSet { UserDefaults.standard.set(sideToggleEnabled, forKey: "sideToggleEnabled"); sideToggle?.update() }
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
    var appName: String { app == "notion" ? "Notion" : "Discord" }
    var currentApp: InstalledInfo? { installedApps.first { $0.app == app } }
    var targetReady: Bool { demo || currentApp?.status == "ready" }
    var agentReady: Bool { agents.contains { $0.ready } }

    override init() {
        resources = Bundle.main.resourceURL!
        super.init()
        sideToggle = SideToggleController(model: self)
        startWorker()
    }
    func workerStopped() {
        workerInput = nil
        busy = false
        running = [:]
        status = "Companion stopped. Reopen BeeDazzle."
        error = status
        let failure = InstalledAppHost.failure(status)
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
    func startWorker() {
        let process = Process(), input = Pipe(), output = Pipe(), errors = Pipe()
        process.executableURL = Bundle.main.bundleURL.appendingPathComponent("Contents/MacOS/node")
        process.arguments = [resources.appendingPathComponent("desktop/companion.mjs").path]
        process.standardInput = input; process.standardOutput = output; process.standardError = errors
        workerInput = input.fileHandleForWriting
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
        process.terminationHandler = { [weak self] _ in Task { @MainActor in self?.workerStopped() } }
        do { try process.run(); worker = process; send(["type": "mac-apps"]) }
        catch { workerStopped(); self.error = "Could not start bundled runtime: \(error.localizedDescription)" }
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
                selectedAgent = m["selectedAgent"] as? String ?? "codex"
                busy = m["busy"] as? Bool ?? false
                var active: [String: ActiveRequest] = [:]
                for run in m["runs"] as? [[String: Any]] ?? [] {
                    // Chrome extension chats have their own Stop button and progress.
                    guard run["chat"] == nil, let target = run["target"] as? String, let id = run["id"] as? String else { continue }
                    let progress = run["progress"] as? [String: Any] ?? [:]
                    active[target] = ActiveRequest(id: id, text: progress["text"] as? String ?? "Working…", detail: progress["detail"] as? String ?? "")
                }
                running = active
                status = agentReady ? "Your agent is ready" : "Sign in to Claude Code or Codex"
            case "pair": pairing = ["id": m["id"] as? String ?? "", "code": m["code"] as? String ?? "", "origin": m["origin"] as? String ?? ""]
            case "paired": pairing = nil
            case "browser-setup": error = BrowserSupport.setupHint(m["bundle"] as? String ?? "com.google.Chrome")
            case "connections":
                connections = (m["connections"] as? [[String: Any]] ?? []).filter { $0["revoked"] as? Bool != true }.map { AgentConnection(id: $0["id"] as? String ?? "", name: $0["name"] as? String ?? "Agent", apps: $0["apps"] as? [String] ?? []) }
                if !connections.contains(where: { $0.id == connectionExport["id"] }) { connectionExport = [:] }
            case "agent-export":
                connectionExport = m.compactMapValues { $0 as? String }
                copyConnection("setup")
            case "external-activity": externalActivity = "\(m["name"] as? String ?? "Agent") · \(m["tool"] as? String ?? "") · \(m["app"] as? String ?? "")"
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
            case "mac-apps": macApps = (m["apps"] as? [[String: Any]] ?? []).map { $0.compactMapValues { $0 as? String } }
            case "installed-status":
                installedApps = (m["apps"] as? [[String: Any]] ?? []).map { a in
                    InstalledInfo(app: a["app"] as? String ?? "", status: a["status"] as? String ?? "checking", message: a["message"] as? String ?? "", path: a["path"] as? String ?? "", installed: a["installed"] as? Bool ?? false, enabled: a["enabled"] as? Bool ?? false, changes: a["changes"] as? Int ?? 0)
                }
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
                case let operation where operation.hasPrefix("mac-"):
                    guard let sideToggle else { throw InstalledAppHost.failure("The side toggle is not ready.") }
                    result = try await sideToggle.call(String(operation.dropFirst(4)), input: input)
                default: throw InstalledAppHost.failure("Unknown app operation.")
                }
                send(["type": "host-result", "id": id, "result": result])
            } catch { send(["type": "host-result", "id": id, "error": error.localizedDescription]) }
        }
    }
    func chooseFrontmost() {
        let id = NSWorkspace.shared.frontmostApplication?.bundleIdentifier
        if let pair = InstalledAppSpec.apps.first(where: { $0.value.bundleID == id }) { app = pair.key }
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
    func focusApp() {
        do { try InstalledAppHost.focus(app) } catch { self.error = error.localizedDescription }
    }
    func copyConnection(_ kind: String) {
        let value = kind == "http" ? "URL: \(connectionExport["url"] ?? "")\nAuthorization: Bearer \(connectionExport["token"] ?? "")" : connectionExport[kind] ?? ""
        guard !value.isEmpty else { return }
        NSPasteboard.general.clearContents(); NSPasteboard.general.setString(value, forType: .string)
        copyStatus = "Copied. Paste into your agent's MCP setup."
    }
    func loginChanged(_ enabled: Bool) {
        Task { @MainActor in
            do {
                if enabled { try SMAppService.mainApp.register() }
                else { try await SMAppService.mainApp.unregister() }
                launchAtLogin = SMAppService.mainApp.status == .enabled
                if SMAppService.mainApp.status == .requiresApproval { SMAppService.openSystemSettingsLoginItems() }
            } catch { self.error = "Could not update Open at login: \(error.localizedDescription)"; launchAtLogin = SMAppService.mainApp.status == .enabled }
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
    func ask() {
        let text = prompt.trimmingCharacters(in: .whitespacesAndNewlines), target = key
        let files = draftFiles[target] ?? []
        guard !text.isEmpty, !submitting else { return }
        error = ""
        if !demo {
            do { try InstalledAppHost.focus(app) }
            catch { self.error = error.localizedDescription; return }
        }
        submitting = true
        Task { @MainActor in
            defer { submitting = false }
            do {
                try await submit(["type": "ask", "target": target, "text": text, "files": files.map { $0.url.path }])
                if key == target && prompt.trimmingCharacters(in: .whitespacesAndNewlines) == text { prompt = "" }
                draftFiles[target]?.removeAll { file in files.contains { $0.id == file.id } }
            } catch { self.error = error.localizedDescription }
        }
    }
    func action(_ type: String, name: String? = nil) { error = ""; var m: [String:Any] = ["type":type,"target":key]; if let name { m["name"] = name }; send(m) }
    // The extension's Chrome Web Store page, opened in Chrome: it installs only there, whatever the default browser is.
    static let chromeStore = URL(string: "https://chromewebstore.google.com/detail/beedazzle/jmoopafffmkmfelghfnokdpeinhifgba")!
    func loadExtensionInChrome() {
        if let chrome = NSWorkspace.shared.urlForApplication(withBundleIdentifier: "com.google.Chrome") {
            NSWorkspace.shared.open([HarnessModel.chromeStore], withApplicationAt: chrome, configuration: NSWorkspace.OpenConfiguration())
        } else { error = "Install Chrome, then add BeeDazzle from the Chrome Web Store." }
    }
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

struct HarnessView: View {
    @ObservedObject var model: HarnessModel
    let honey = Color(red: 1, green: 0.84, blue: 0.22)
    @State private var showDemo = false
    private var attachmentFiles: Binding<[RequestFile]> {
        let target = model.key
        return Binding(get: { model.draftFiles[target] ?? [] }, set: { model.draftFiles[target] = $0 })
    }
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                HStack {
                    BeeDazzleLogo(size: 52)
                    VStack(alignment: .leading) { Text("BeeDazzle").font(.title2.bold()); Text("Your apps. Your interface.").foregroundStyle(.secondary) }
                    Spacer()
                }
                VStack(alignment: .leading, spacing: 8) {
                    Toggle("Show the side toggle in my apps", isOn: $model.sideToggleEnabled).font(.headline)
                    Text("Switch to an app and click its yellow tab. BeeDazzle detects the app’s runtime, including Java games, web-based apps and native controls. Saved changes stay on this Mac. Reconnect after restarting a Java game.").font(.caption).foregroundStyle(.secondary)
                    if !model.macApps.isEmpty {
                        DisclosureGroup("Enabled Mac apps (\(model.macApps.count))") {
                            ForEach(model.macApps, id: \.self) { item in
                                HStack { Text(item["name"] ?? "App"); Spacer(); Button("Disable") { model.send(["type": "disable-mac-app", "app": item["app"] ?? ""]) } }.font(.caption)
                            }
                        }
                    }
                }.padding(14).background(honey.opacity(0.10), in: RoundedRectangle(cornerRadius: 12))
                if let controller = model.sideToggle { RunningAppPicker(controller: controller) }
                DisclosureGroup("Discord & Notion connections") {
                Picker("App", selection: $model.app) { Text("Discord").tag("discord"); Text("Notion").tag("notion") }.pickerStyle(.segmented)
                VStack(alignment: .leading, spacing: 10) {
                    HStack {
                        Circle().fill(model.currentApp?.status == "ready" ? Color.green : Color.orange).frame(width: 8, height: 8)
                        Text(model.currentApp?.status == "ready" ? "Connected to installed \(model.appName)" : "Installed \(model.appName)").font(.headline)
                        Spacer()
                        if model.currentApp?.enabled == true { Text("\(model.currentApp?.changes ?? 0) saved").font(.caption).foregroundStyle(.secondary) }
                    }
                    Text(model.currentApp?.message ?? "Looking for your app…").font(.callout).foregroundStyle(.secondary)
                    if model.currentApp?.installed == true {
                        if model.currentApp?.enabled != true {
                            Text("BeeDazzle will reopen \(model.appName) once to connect. After that, use its usual Dock icon. Saved changes return while BeeDazzle runs in the menu bar.").font(.caption)
                            Button("Enable & reopen \(model.appName)") { model.error = ""; model.send(["type": "enable-app", "app": model.app]) }.buttonStyle(.borderedProminent).tint(honey).foregroundStyle(.black).disabled(model.busy)
                        } else {
                            HStack {
                                Button("Open \(model.appName) ↗") { model.focusApp() }
                                if model.currentApp?.status != "connecting" { Button("Reconnect") { model.error = ""; model.send(["type": "enable-app", "app": model.app]) }.disabled(model.busy) }
                            }
                        }
                    } else {
                        HStack {
                            Link("Get \(model.appName) ↗", destination: URL(string: model.app == "notion" ? "https://www.notion.com/desktop" : "https://discord.com/download")!)
                            Button("Refresh apps") { model.send(["type": "refresh-apps"]) }
                        }
                    }
                }.padding(16).background(Color.primary.opacity(0.04), in: RoundedRectangle(cornerRadius: 12))
                }
                VStack(alignment: .leading, spacing: 10) {
                    Text("Connect any agent").font(.headline)
                    Text("Connect your agent to app tools and side-toggle requests. Works with MCP clients on this Mac. Connected agents must watch the request queue; Codex and Claude Code can start directly from the popup.").font(.callout).foregroundStyle(.secondary)
                    Toggle("Include Mac apps I enable with the side toggle", isOn: $model.allowMacApps).font(.caption)
                    HStack {
                        TextField("Agent name", text: $model.connectionName).textFieldStyle(.roundedBorder)
                        Button("Create & copy setup") { model.error = ""; model.send(["type": "create-connection", "name": model.connectionName, "macos": model.allowMacApps]) }.disabled(model.connectionName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                    }
                    if !model.connectionExport.isEmpty {
                        HStack { Button("Copy MCP JSON") { model.copyConnection("config") }; Button("Copy HTTP credentials") { model.copyConnection("http") } }.font(.caption)
                    }
                    if !model.copyStatus.isEmpty { Text(model.copyStatus).font(.caption).foregroundStyle(.secondary) }
                    if !model.externalActivity.isEmpty { Text(model.externalActivity).font(.caption).textSelection(.enabled) }
                    if !model.connections.isEmpty {
                        DisclosureGroup("Connected agents (\(model.connections.count))") {
                            ForEach(model.connections) { connection in
                                HStack { Text(connection.name); Spacer(); Button("Copy setup") { model.send(["type": "export-connection", "id": connection.id]) }; Button("Revoke") { model.send(["type": "revoke-connection", "id": connection.id]) } }.font(.caption).padding(.vertical, 4)
                            }
                        }.font(.caption)
                    }
                }.padding(16).background(Color.primary.opacity(0.035), in: RoundedRectangle(cornerRadius: 12))
                DisclosureGroup("Discord & Notion requests") {
                HStack {
                    Text("Or ask here").font(.headline)
                    Spacer()
                    Text(model.running[model.key]?.text ?? model.status).font(.caption).foregroundStyle(.secondary)
                }
                Picker("Agent", selection: $model.selectedAgent) {
                    ForEach(model.agents) { a in Text("\(a.name == "codex" ? "Codex" : "Claude Code") · \(a.ready ? "ready" : a.installed ? "sign in" : "not installed")").tag(a.name) }
                }.onChange(of: model.selectedAgent) { model.send(["type": "select-agent", "name": $0]) }
                if !model.agentReady {
                    Text("Sign in to Codex with ChatGPT or Claude Code with your Claude subscription, then refresh. BeeDazzle has no agent time limit; use Stop whenever you need. API-key logins are not used.").font(.caption).foregroundStyle(.secondary)
                    Button("Refresh agents") { model.send(["type": "agents"]) }
                }
                RequestComposer(text: $model.prompt, files: attachmentFiles).disabled(model.submitting)
                if let run = model.running[model.key], !run.detail.isEmpty { Text(run.detail).font(.caption).foregroundStyle(.secondary) }
                Text(model.app == "discord" ? "Try: Hide the member list and make messages easier to read." : "Try: Turn the sidebar into a compact top navigation bar.").font(.caption).foregroundStyle(.secondary)
                HStack {
                    Button(model.running[model.key] != nil ? "Working…" : "Change \(model.appName) ↗") { model.demo = false; model.ask() }.buttonStyle(.borderedProminent).tint(honey).foregroundStyle(.black).disabled(model.running[model.key] != nil || model.submitting || !model.targetReady || !model.agentReady || model.prompt.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                    if model.running[model.key] != nil { Button("Stop") { model.stop(model.key) } }
                    Spacer()
                    Button("Undo") { model.demo = false; model.action("undo") }.disabled(model.running[model.key] != nil || !model.targetReady)
                    Button("Restore original") { model.demo = false; model.action("reset") }.disabled(model.running[model.key] != nil || !model.targetReady)
                }
                if let reply = model.replies[model.key], !reply.isEmpty { Text(reply).font(.callout).textSelection(.enabled).padding(12).background(honey.opacity(0.12), in: RoundedRectangle(cornerRadius: 10)) }
                }
                if !model.error.isEmpty { Text(model.error).font(.caption).foregroundStyle(.red).textSelection(.enabled); Button("Dismiss") { model.error = "" } }
                if let p = model.pairing {
                    VStack(alignment: .leading, spacing: 8) {
                        Text("Connect your browser").bold(); Text(p["code"] ?? "").font(.system(size: 29, design: .monospaced)); Text("Approve if this matches the code in your BeeDazzle extension.").font(.caption)
                        Button("Allow this browser") { model.send(["type": "approve-pair", "id": p["id"] ?? ""]) }
                    }.padding(12).background(honey.opacity(0.2), in: RoundedRectangle(cornerRadius: 10))
                }
                Divider()
                Toggle("Open BeeDazzle at login", isOn: Binding(get: { model.launchAtLogin }, set: model.loginChanged)).font(.callout)
                Text("You can close this window. BeeDazzle stays in your menu bar to restore saved changes and take requests.").font(.caption).foregroundStyle(.secondary)
                DisclosureGroup("Safari, Chrome & testing") {
                    VStack(alignment: .leading, spacing: 10) {
                        Text("Click the bee on a website to change its appearance. Allow BeeDazzle when macOS asks for Automation access.").font(.callout)
                        Text(BrowserSupport.setupHint("com.apple.Safari")).font(.caption)
                        Text(BrowserSupport.setupHint("com.google.Chrome")).font(.caption)
                        Toggle("Restore styles when I revisit websites", isOn: $model.restoreSites)
                        Text("While the bee is on, BeeDazzle checks the active site in a browser you’ve styled. It keeps styles separate for each browser.").font(.caption).foregroundStyle(.secondary)
                        Button("Optional Chrome extension…") { model.loadExtensionInChrome() }
                        Button("Open local reconstruction demo") { model.demo = true; showDemo = true }.disabled(model.busy)
                        Button("Refresh agents") { model.send(["type": "agents"]) }
                        if model.currentApp?.enabled == true { Button("Disable changes in \(model.appName)") { model.send(["type": "disable-app", "app": model.app]) }.disabled(model.busy) }
                    }.padding(.top, 10)
                }.font(.callout)
            }.padding(26)
        }.sheet(isPresented: $showDemo, onDismiss: { model.demo = false }) {
            VStack(spacing: 12) {
                HStack { Text("\(model.appName) · local demo").font(.headline); Spacer(); Button("Reconstruct navigation") { model.action("preset", name: "reconstruct") }; Button("Undo") { model.action("undo") }; Button("Done") { showDemo = false } }.padding()
                HarnessWebView(model: model, target: "\(model.app):demo")
            }.frame(minWidth: 1000, minHeight: 700)
        }
    }
}

struct RunningAppPicker: View {
    @ObservedObject var controller: SideToggleController
    @State private var selected = ""
    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("Choose an open app").font(.headline)
            Text("Open an app or game, choose its window here, then tell your agent what to change.").font(.callout).foregroundStyle(.secondary)
            Picker("App", selection: $selected) {
                Text("Choose an app…").tag("")
                ForEach(controller.availableTargets, id: \.bundle) { app in Text(app.name).tag(app.bundle) }
            }
            HStack {
                Button("Open bee panel") { if let app = controller.availableTargets.first(where: { $0.bundle == selected }) { controller.openTarget(app) } }
                    .buttonStyle(.borderedProminent).tint(.yellow).foregroundStyle(.black)
                    .disabled(!controller.availableTargets.contains { $0.bundle == selected })
                Button("Refresh") { controller.availableTargets = RunningApps.targets() }
            }
            Text("Changes run in the app where its runtime permits. Protected apps can limit what is possible.").font(.caption).foregroundStyle(.secondary)
        }.padding(16).background(Color.yellow.opacity(0.08), in: RoundedRectangle(cornerRadius: 12))
        .onAppear { controller.availableTargets = RunningApps.targets() }
    }
}
