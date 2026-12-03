import SwiftUI
import WebKit
import AppKit
import ApplicationServices

struct SideTarget: Equatable {
    let bundle: String, name: String, pid: pid_t
    var electron = false
    var macID: String { "mac:" + bundle }
    var adapter: String? { InstalledAppSpec.apps.first { $0.value.bundleID == bundle }?.key }
    var frontendApp: String? { adapter ?? (electron ? macID : nil) }
}

final class FloatingPanel: NSPanel {
    var onCancel: (() -> Void)?
    override var canBecomeKey: Bool { true }
    override var canBecomeMain: Bool { false }
    override func cancelOperation(_ sender: Any?) { onCancel?(); orderOut(nil) }
}

@MainActor
final class SideToggleController: NSObject, ObservableObject, WKNavigationDelegate, WKScriptMessageHandlerWithReply, NSWindowDelegate {
    weak var model: HarnessModel?
    @Published var target: SideTarget?
    @Published var expanded = false
    @Published var drafts: [String: String] = [:]
    @Published var agent = "builtin:codex"
    @Published var accessibility = AXIsProcessTrusted()
    @Published var nativePanelMode = false
    private var observers: [NSObjectProtocol] = []
    private var timer: Timer?
    private var togglePanel: FloatingPanel?, promptPanel: FloatingPanel?, featurePanel: FloatingPanel?
    private var documents: [String: [String: Any]] = [:]
    private var webViews: [String: WKWebView] = [:]
    private var revisions: [String: String] = [:]
    private var hiddenPanels = Set<String>()
    private let ax = MacAccessibility()
    private var enabledApps = Set<String>()
    private var suspended = false
    private var previousApp: String?

    init(model: HarnessModel) {
        self.model = model
        super.init()
        let center = NSWorkspace.shared.notificationCenter
        for name in [NSWorkspace.didActivateApplicationNotification, NSWorkspace.didTerminateApplicationNotification, NSWorkspace.activeSpaceDidChangeNotification] {
            observers.append(center.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in Task { @MainActor in self?.update() } })
        }
        observers.append(center.addObserver(forName: NSWorkspace.sessionDidResignActiveNotification, object: nil, queue: .main) { [weak self] _ in Task { @MainActor in self?.suspended = true; self?.hide() } })
        observers.append(center.addObserver(forName: NSWorkspace.sessionDidBecomeActiveNotification, object: nil, queue: .main) { [weak self] _ in Task { @MainActor in self?.suspended = false; self?.update() } })
        timer = Timer.scheduledTimer(withTimeInterval: 0.7, repeats: true) { [weak self] _ in Task { @MainActor in self?.update() } }
        update()
    }
    var targetKey: String? {
        guard let target else { return nil }
        return !nativePanelMode && target.adapter != nil ? target.adapter! + ":installed" : target.macID
    }
    var enabled: Bool {
        guard let target else { return false }
        if !nativePanelMode, let app = target.frontendApp { return model?.installedApps.first { $0.app == app }?.status == "ready" }
        return enabledApps.contains(target.macID)
    }
    func hide() { togglePanel?.orderOut(nil); promptPanel?.orderOut(nil); featurePanel?.orderOut(nil); expanded = false }
    func update() {
        guard let model, model.sideToggleEnabled, !suspended else { hide(); return }
        accessibility = AXIsProcessTrusted()
        guard let app = NSWorkspace.shared.frontmostApplication, app.activationPolicy == .regular, let bundle = app.bundleIdentifier, app.processIdentifier != ProcessInfo.processInfo.processIdentifier else { hide(); return }
        let electron = app.bundleURL.map { FileManager.default.fileExists(atPath: $0.appendingPathComponent("Contents/Frameworks/Electron Framework.framework").path) } ?? false
        let next = SideTarget(bundle: bundle, name: app.localizedName ?? bundle, pid: app.processIdentifier, electron: electron)
        if target != next {
            promptPanel?.orderOut(nil); expanded = false; nativePanelMode = false
            target = next
            if previousApp != bundle { featurePanel?.orderOut(nil); previousApp = bundle }
        }
        if togglePanel == nil {
            togglePanel = makePanel(size: CGSize(width: 42, height: 56))
            togglePanel?.contentView = NSHostingView(rootView: SideToggleButton(controller: self))
        }
        let (window, screen) = geometry(next)
        let frame = DesktopGeometry.toggle(window: window, screen: screen)
        togglePanel?.setFrame(frame, display: true); togglePanel?.orderFrontRegardless()
        if expanded { promptPanel?.setFrame(DesktopGeometry.composer(toggle: frame, screen: screen), display: true) }
        showFeature(next, window: window, screen: screen)
    }
    private func geometry(_ target: SideTarget) -> (CGRect, CGRect) {
        let windows = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
        let window = windows.first { ($0[kCGWindowOwnerPID as String] as? Int) == Int(target.pid) && ($0[kCGWindowLayer as String] as? Int) == 0 }
        let main = NSScreen.screens.first?.frame ?? CGRect(x: 0, y: 0, width: 1440, height: 900)
        var frame = NSScreen.main?.visibleFrame ?? main
        if let bounds = window?[kCGWindowBounds as String] as? NSDictionary, let rect = CGRect(dictionaryRepresentation: bounds) {
            frame = DesktopGeometry.screenRect(rect, primaryHeight: main.height)
        }
        let screen = NSScreen.screens.max { $0.frame.intersection(frame).area < $1.frame.intersection(frame).area }?.visibleFrame ?? main
        return (frame, screen)
    }
    private func makePanel(size: CGSize) -> FloatingPanel {
        let panel = FloatingPanel(contentRect: CGRect(origin: .zero, size: size), styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        panel.level = .floating; panel.isFloatingPanel = true; panel.hidesOnDeactivate = false
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
        panel.isOpaque = false; panel.backgroundColor = .clear; panel.hasShadow = true
        panel.isReleasedWhenClosed = false
        return panel
    }
    func toggle() {
        guard target != nil else { return }
        if expanded { expanded = false; promptPanel?.orderOut(nil); return }
        if let ready = model?.agents.first(where: { $0.ready }), !((model?.agents.contains { "builtin:" + $0.name == agent && $0.ready }) ?? false), !((model?.connections.contains { "external:" + $0.id == agent }) ?? false) { agent = "builtin:" + ready.name }
        if promptPanel == nil {
            promptPanel = makePanel(size: CGSize(width: 370, height: 480))
            promptPanel?.onCancel = { [weak self] in self?.expanded = false }
            promptPanel?.contentView = NSHostingView(rootView: SideComposer(controller: self, model: model!))
        }
        expanded = true; update(); promptPanel?.makeKeyAndOrderFront(nil)
    }
    func enable() {
        guard let target, let model else { return }
        model.error = ""
        if !nativePanelMode, let app = target.adapter { model.send(["type": "enable-app", "app": app]) }
        else if !nativePanelMode && target.electron { model.send(["type": "enable-engine", "app": target.macID, "name": target.name]) }
        else { model.send(["type": "enable-mac-app", "app": target.macID, "name": target.name]) }
    }
    func ask() {
        guard let target, let key = targetKey, enabled, let model else { return }
        var text = (drafts[target.bundle] ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return }
        if nativePanelMode { text = "Create or modify a companion panel for this request. Use saved mappings for app controls.\n" + text }
        model.error = ""
        if agent.hasPrefix("external:") {
            model.send(["type": "queue-request", "connection": String(agent.dropFirst(9)), "target": key, "text": text])
        } else {
            model.replies[key] = "Working on: \(text)"
            model.send(["type": "ask", "target": key, "text": text, "agent": String(agent.dropFirst(8))])
        }
        drafts[target.bundle] = ""
    }
    func undo() {
        guard let key = targetKey else { return }
        if !nativePanelMode, target?.electron == true, target?.adapter == nil {
            model?.send(["type": "undo-engine", "app": key]); return
        }
        model?.send(key.hasPrefix("mac:") ? ["type": "undo-panel", "app": key] : ["type": "undo", "target": key])
    }
    func permission() {
        _ = AXIsProcessTrustedWithOptions([kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true] as CFDictionary)
        NSWorkspace.shared.open(URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility")!)
    }
    func sample() {
        guard let target else { return }; nativePanelMode = true
        model?.send(["type": "sample-panel", "app": target.macID, "name": target.name])
    }
    func sync(_ input: [String: Any]) {
        enabledApps = Set((input["apps"] as? [[String: Any]] ?? []).compactMap { $0["app"] as? String })
        documents = (input["panels"] as? [String: Any] ?? [:]).compactMapValues { $0 as? [String: Any] }
        for (app, view) in webViews where !enabledApps.contains(app) || documents[app]?["revision"] as? String != revisions[app] {
            view.configuration.userContentController.removeAllScriptMessageHandlers(); view.stopLoading(); webViews.removeValue(forKey: app); revisions.removeValue(forKey: app); hiddenPanels.remove(app)
        }
        objectWillChange.send(); update()
    }
    func showPanel() { if let target { hiddenPanels.remove(target.macID); update() } }
    private func showFeature(_ target: SideTarget, window: CGRect, screen: CGRect) {
        guard enabledApps.contains(target.macID), let source = documents[target.macID], !hiddenPanels.contains(target.macID) else { featurePanel?.orderOut(nil); return }
        let view: WKWebView
        if let existing = webViews[target.macID] { view = existing }
        else {
            let configuration = WKWebViewConfiguration(); configuration.websiteDataStore = .nonPersistent()
            configuration.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "beedazzlePanel")
            view = WKWebView(frame: .zero, configuration: configuration); view.navigationDelegate = self
            webViews[target.macID] = view; revisions[target.macID] = source["revision"] as? String
            let html = (try? String(contentsOf: model!.resources.appendingPathComponent("desktop/web/panel-shell.html"), encoding: .utf8)) ?? "<p>Panel template is missing. Reinstall BeeDazzle.</p>"
            view.loadHTMLString(html, baseURL: nil)
        }
        if featurePanel == nil {
            featurePanel = FloatingPanel(contentRect: .zero, styleMask: [.titled, .closable, .nonactivatingPanel], backing: .buffered, defer: false)
            featurePanel?.level = .floating; featurePanel?.hidesOnDeactivate = false; featurePanel?.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]; featurePanel?.isReleasedWhenClosed = false; featurePanel?.delegate = self
            featurePanel?.onCancel = { [weak self] in if let self, let target = self.target { self.hiddenPanels.insert(target.macID) } }
        }
        if featurePanel?.contentView !== view { featurePanel?.contentView = view }
        featurePanel?.title = "\(source["name"] as? String ?? "Custom panel") · \(target.name)"
        let size = CGSize(width: source["width"] as? Int ?? 340, height: source["height"] as? Int ?? 280)
        featurePanel?.setFrame(DesktopGeometry.panel(window: window, screen: screen, size: size, placement: source["placement"] as? String ?? "bottom-right"), display: true)
        featurePanel?.orderFrontRegardless()
        if expanded { promptPanel?.orderFrontRegardless() }
    }
    func windowShouldClose(_ sender: NSWindow) -> Bool { if sender === featurePanel, let target { hiddenPanels.insert(target.macID) }; sender.orderOut(nil); return false }
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        decisionHandler(action.navigationType == .other && action.request.url?.absoluteString == "about:blank" ? .allow : .cancel)
    }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard let app = webViews.first(where: { $0.value === webView })?.key, let source = documents[app] else { return }
        Task { @MainActor in
            do {
                let runtime = try String(contentsOf: model!.resources.appendingPathComponent("desktop/panel-runtime.js"), encoding: .utf8)
                _ = try await webView.callAsyncJavaScript(runtime, arguments: ["html": source["html"] as? String ?? "", "css": source["css"] as? String ?? ""], in: nil, contentWorld: .page)
                _ = try await webView.callAsyncJavaScript(source["js"] as? String ?? "", arguments: [:], in: nil, contentWorld: .page)
            } catch {
                _ = try? await webView.callAsyncJavaScript("(globalThis.__beeErrors ||= []).push(error);", arguments: ["error": error.localizedDescription], in: nil, contentWorld: .page)
                model?.error = "Panel script: \(error.localizedDescription)"
            }
        }
    }
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage, replyHandler: @escaping (Any?, String?) -> Void) {
        guard message.frameInfo.isMainFrame, let view = message.webView, let app = webViews.first(where: { $0.value === view })?.key, enabledApps.contains(app), let body = message.body as? [String: Any], let operation = body["operation"] as? String else { replyHandler(nil, "Panel is no longer enabled."); return }
        Task { @MainActor in
            do {
                if operation.hasPrefix("storage_") { replyHandler(try panelStorage(app: app, operation: operation, body: body), nil); return }
                guard target?.macID == app, !hiddenPanels.contains(app), view === featurePanel?.contentView else { throw InstalledAppHost.failure("Open this app’s panel before using its controls.") }
                guard ["inspect_app", "perform_action", "set_value", "read_mapping", "run_mapping"].contains(operation) else { throw InstalledAppHost.failure("Unsupported panel operation.") }
                // WebKit's transient user activation is checked in the host, so
                // a generated panel cannot replay real app actions at startup.
                if !["inspect_app", "read_mapping"].contains(operation) {
                    let active = try await view.callAsyncJavaScript("return navigator.userActivation.isActive;", arguments: [:], in: nil, contentWorld: WKContentWorld.world(name: "BeeDazzlePanelGate")) as? Bool ?? false
                    guard active else { throw InstalledAppHost.failure("Click a panel control to perform this action.") }
                }
                if ["read_mapping", "run_mapping"].contains(operation) {
                    guard let model else { throw InstalledAppHost.failure("Companion is unavailable.") }
                    var input = body; input.removeValue(forKey: "operation")
                    replyHandler(try await model.panelTool(app: app, name: operation, input: input), nil); return
                }
                replyHandler(try await call(operation, input: body.merging(["app": app]) { _, new in new }), nil)
            } catch { replyHandler(nil, error.localizedDescription) }
        }
    }
    private func panelStorage(app: String, operation: String, body: [String: Any]) throws -> [String: Any] {
        guard let key = body["key"] as? String, key.count <= 120, !key.isEmpty else { throw InstalledAppHost.failure("Use a storage key up to 120 characters.") }
        let name = "panelStorage:" + app
        var values = (UserDefaults.standard.data(forKey: name).flatMap { try? JSONSerialization.jsonObject(with: $0) } as? [String: Any]) ?? [:]
        if operation == "storage_get" { return ["found": values[key] != nil, "value": values[key] ?? NSNull()] }
        guard operation == "storage_set", let value = body["value"] else { throw InstalledAppHost.failure("Unknown storage operation.") }
        values[key] = value
        let encoded = try JSONSerialization.data(withJSONObject: values)
        guard encoded.count <= 262144, values.count <= 100 else { throw InstalledAppHost.failure("This panel’s local storage is full (256 KB).") }
        UserDefaults.standard.set(encoded, forKey: name); return ["ok": true]
    }
    func call(_ operation: String, input: [String: Any]) async throws -> [String: Any] {
        guard let app = input["app"] as? String, enabledApps.contains(app), app.hasPrefix("mac:") else { throw InstalledAppHost.failure("Enable this app using its side toggle first.") }
        let bundle = String(app.dropFirst(4))
        guard let running = NSRunningApplication.runningApplications(withBundleIdentifier: bundle).first(where: { !$0.isTerminated && $0.activationPolicy == .regular }) else { throw InstalledAppHost.failure("Open the target app first.") }
        if operation == "focus_app" { running.activate(options: [.activateIgnoringOtherApps]); return ["ok": true] }
        if operation == "inspect_panel" {
            guard let view = webViews[app] else { throw InstalledAppHost.failure("Focus the app to load its saved panel.") }
            return try await view.callAsyncJavaScript("return {text:document.body.innerText.slice(0,10000), controls:[...document.querySelectorAll('button,input,textarea,select')].slice(0,80).map(e=>({tag:e.tagName,id:e.id,label:e.getAttribute('aria-label')||e.textContent.slice(0,120)})), errors:globalThis.__beeErrors||[]};", arguments: [:], in: nil, contentWorld: .page) as? [String: Any] ?? [:]
        }
        return try await ax.call(operation, bundle: bundle, pid: running.processIdentifier, input: input)
    }
}

private extension CGRect { var area: CGFloat { isNull ? 0 : width * height } }

struct SideToggleButton: View {
    @ObservedObject var controller: SideToggleController
    var body: some View {
        Button { controller.toggle() } label: {
            Group {
                if controller.expanded {
                    Image(systemName: "xmark").font(.system(size: 18, weight: .medium)).foregroundStyle(.black)
                } else {
                    BeeDazzleLogo(size: 40)
                }
            }.frame(width: 42, height: 56).background(Color(red: 1, green: 0.92, blue: 0.68), in: RoundedRectangle(cornerRadius: 16))
        }.buttonStyle(.plain).help("Change \(controller.target?.name ?? "this app") with BeeDazzle").accessibilityLabel("BeeDazzle: change this app")
    }
}

struct SideComposer: View {
    @ObservedObject var controller: SideToggleController
    @ObservedObject var model: HarnessModel
    @FocusState private var focused: Bool
    private var target: SideTarget? { controller.target }
    private var canAsk: Bool {
        if controller.agent.hasPrefix("external:") {
            guard let connection = model.connections.first(where: { "external:" + $0.id == controller.agent }) else { return false }
            return (controller.targetKey?.hasPrefix("mac:") == true ? connection.apps.contains("macos") : connection.apps.contains(target?.adapter ?? ""))
        }
        return model.agents.contains { "builtin:" + $0.name == controller.agent && $0.ready }
    }
    private var draft: Binding<String> { Binding(get: { controller.drafts[target?.bundle ?? ""] ?? "" }, set: { if let target { controller.drafts[target.bundle] = $0 } }) }
    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                if let target, let app = NSRunningApplication(processIdentifier: target.pid), let icon = app.icon { Image(nsImage: icon).resizable().frame(width: 24, height: 24) }
                Text(target?.name ?? "Current app").font(.headline).lineLimit(1); Spacer()
                Button { controller.toggle() } label: { Image(systemName: "xmark") }.buttonStyle(.plain).accessibilityLabel("Close change box")
            }
            Text("What do you want to change?").font(.system(size: 21, weight: .semibold))
            if target?.frontendApp != nil {
                Picker("Change", selection: $controller.nativePanelMode) { Text("App interface").tag(false); Text("Add a panel").tag(true) }.pickerStyle(.segmented)
            }
            Text(controller.nativePanelMode || target?.frontendApp == nil ? "Your agent maps this app’s controls to persistent panels and workflows." : "Shared web engine · rebuild layouts and behavior. Your agent discovers the controls.").font(.caption).foregroundStyle(.secondary)
            if !controller.enabled {
                Button(target?.frontendApp != nil && !controller.nativePanelMode ? "Enable & reopen \(target?.name ?? "app")" : "Enable for \(target?.name ?? "this app")") { controller.enable() }.buttonStyle(.borderedProminent).tint(.yellow).foregroundStyle(.black).disabled(model.busy)
            }
            TextEditor(text: draft).font(.body).frame(minHeight: 70, maxHeight: 90).padding(6).background(Color.primary.opacity(0.04), in: RoundedRectangle(cornerRadius: 8)).overlay(RoundedRectangle(cornerRadius: 8).stroke(Color.primary.opacity(0.12))).focused($focused).accessibilityLabel("What do you want to change?")
            Picker("Agent", selection: $controller.agent) {
                ForEach(model.agents) { a in Text("\(a.name == "codex" ? "Codex" : "Claude Code")\(a.ready ? "" : " · sign in")").tag("builtin:" + a.name) }
                ForEach(model.connections) { a in Text(a.name + " · connected").tag("external:" + a.id) }
            }.font(.caption)
            Text(controller.agent.hasPrefix("external:") ? "Connected agent · your agent controls its session" : "Local subscription · runs until finished or stopped").font(.system(size: 10)).foregroundStyle(.secondary)
            HStack {
                Button(model.busy ? "Working…" : controller.agent.hasPrefix("external:") ? "Send to agent" : "Make the change") { controller.ask() }.buttonStyle(.borderedProminent).tint(.yellow).foregroundStyle(.black).disabled(model.busy || !controller.enabled || !canAsk || draft.wrappedValue.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                Button("Undo") { controller.undo() }.disabled(model.busy || !controller.enabled)
                if model.busy { Button("Stop") { model.send(["type": "cancel"]) } }
            }
            ScrollView {
                VStack(alignment: .leading, spacing: 6) {
                    if let key = controller.targetKey, let reply = model.replies[key] { Text(reply).font(.caption).textSelection(.enabled) }
                    if !model.error.isEmpty { Text(model.error).font(.caption).foregroundStyle(.red).textSelection(.enabled) }
                    if !canAsk { Text("Sign in to the selected agent, or create a connection with Mac app access in BeeDazzle.").font(.caption).foregroundStyle(.secondary) }
                    if controller.agent.hasPrefix("external:") {
                        Text("Your connected agent must be watching BeeDazzle requests.").font(.caption).foregroundStyle(.secondary)
                        Button("Cancel queued request") { if let key = controller.targetKey { model.send(["type": "cancel-request", "target": key]) } }.font(.caption)
                    }
                }.frame(maxWidth: .infinity, alignment: .leading)
            }.frame(maxHeight: .infinity)
            HStack {
                Button("Try sample panel") { controller.sample() }.font(.caption)
                Button("Show panel") { controller.showPanel() }.font(.caption)
                Spacer()
            }
            if !controller.accessibility && (controller.nativePanelMode || target?.frontendApp == nil) { Button("Allow app controls…") { controller.permission() }.font(.caption).help("Opens macOS Accessibility settings. Custom panels work without this permission.") }
        }.padding(18).frame(width: 370, height: 480).background(.regularMaterial, in: RoundedRectangle(cornerRadius: 18)).onAppear { focused = true }
    }
}
