import SwiftUI
import WebKit
import AppKit
import ApplicationServices


final class FloatingPanel: NSPanel {
    var onCancel: (() -> Void)?
    var escapeRevealsOriginal = false
    override var canBecomeKey: Bool { true }
    override var canBecomeMain: Bool { false }
    override func cancelOperation(_ sender: Any?) { onCancel?(); orderOut(nil) }
    override func sendEvent(_ event: NSEvent) {
        if escapeRevealsOriginal && event.type == .keyDown && event.keyCode == 53 { onCancel?(); orderOut(nil); return }
        super.sendEvent(event)
    }
}

@MainActor
final class SideToggleController: NSObject, ObservableObject, WKNavigationDelegate, WKScriptMessageHandlerWithReply, NSWindowDelegate {
    weak var model: HarnessModel?
    @Published var target: SideTarget?
    @Published var availableTargets: [SideTarget] = []
    private var inventoryUpdated = Date.distantPast
    // The shell hears when the box opens or closes (its page follows the bee: SideBox.swift, MAC-WINDOW.md).
    @Published var expanded = false { didSet { if expanded != oldValue { model?.sideBeeChanged() } } }
    @Published var drafts: [String: String] = [:]
    @Published var agent = "builtin:codex"
    @Published var accessibility = AccessibilityAccess.granted
    @Published var draftFiles: [String: [RequestFile]] = [:]
    @Published var submitting = false
    private var pickingFiles = false
    private var explicitComposerTarget: SideTarget?
    private var lastTargetWindow: CGRect?
    private var observers: [NSObjectProtocol] = []
    private var timer: Timer?
    let browserSetup = BrowserSetupPrompt()
    private var lastRestore = Date.distantPast
    private var togglePanel: FloatingPanel?, promptPanel: FloatingPanel?, featurePanel: FloatingPanel?
    private var documents: [String: [String: Any]] = [:]
    private var webViews: [String: WKWebView] = [:]
    private var revisions: [String: String] = [:]
    private var hiddenPanels = Set<String>()
    private let ax = MacAccessibility()
    private var enabledApps = Set<String>()
    private var suspended = false
    private var previousApp: String?
    private var featureMode = "panel"
    private var surfaceEpoch = 0
    private var surfaceResolving = false
    private var lastSurfaceCheck = Date.distantPast
    private var surfaceWindow: CGRect?
    private var surfaceInfo: [String: Any] = [:]
    private var surfaceScriptErrors: [String: String] = [:]
    private var surfaceLoaded = Set<String>()

    init(model: HarnessModel) {
        self.model = model
        super.init()
        let center = NSWorkspace.shared.notificationCenter
        for name in [NSWorkspace.didActivateApplicationNotification, NSWorkspace.didTerminateApplicationNotification, NSWorkspace.activeSpaceDidChangeNotification] {
            observers.append(center.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in Task { @MainActor in self?.update() } })
        }
        observers.append(center.addObserver(forName: NSWorkspace.sessionDidResignActiveNotification, object: nil, queue: .main) { [weak self] _ in Task { @MainActor in self?.suspended = true; self?.hide() } })
        observers.append(center.addObserver(forName: NSWorkspace.sessionDidBecomeActiveNotification, object: nil, queue: .main) { [weak self] _ in Task { @MainActor in self?.suspended = false; self?.update() } })
        timer = Timer.scheduledTimer(withTimeInterval: 0.2, repeats: true) { [weak self] _ in Task { @MainActor in self?.update() } }
        update()
    }
    var targetKey: String? {
        guard let target else { return nil }
        return target.adapter != nil ? target.adapter! + ":installed" : target.macID
    }
    var enabled: Bool {
        guard let target else { return false }
        if target.isBrowser { return true }
        if let app = target.frontendApp { return model?.installedApps.first { $0.app == app }?.status == "ready" }
        return enabledApps.contains(target.macID)
    }
    func hide() { browserSetup.dismiss(); surfaceEpoch += 1; togglePanel?.orderOut(nil); promptPanel?.orderOut(nil); featurePanel?.orderOut(nil); expanded = false; explicitComposerTarget = nil }
    func update() {
        if pickingFiles { return }
        guard let model, model.sideToggleEnabled, !suspended else { hide(); return }
        accessibility = AccessibilityAccess.granted
        if Date().timeIntervalSince(inventoryUpdated) > 1 {
            let available = RunningApps.targets(); if availableTargets != available { availableTargets = available }; inventoryUpdated = Date()
        }
        // Accessory apps (including Java games) may refuse activation. A target
        // explicitly chosen in the picker must not silently become another app
        // while activation/Spaces/focus changes settle. Closing releases the pin.
        if expanded, let selected = explicitComposerTarget {
            guard RunningApps.resolve(selected.bundle)?.processIdentifier == selected.pid else { hide(); return }
            present(selected); return
        }
        guard let app = NSWorkspace.shared.frontmostApplication else { hide(); return }
        if app.processIdentifier == ProcessInfo.processInfo.processIdentifier && expanded {
            if let target { present(target) }; return
        }
        guard let next = RunningApps.target(app) else { hide(); return }
        if next.isBrowser, model.restoreSites, Date().timeIntervalSince(lastRestore) >= 1.5 {
            lastRestore = Date()
            model.send(["type": "restore-browser", "browser": next.macID, "browserPID": Int(next.pid)])
        }
        present(next, foreground: true)
    }
    private func present(_ next: SideTarget, foreground: Bool = false) {
        let bundle = next.bundle
        if target != next {
            surfaceEpoch += 1; surfaceWindow = nil
            lastTargetWindow = nil
            promptPanel?.orderOut(nil); expanded = false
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
        if foreground && next.isBrowser && !expanded {
            browserSetup.update(next, toggle: frame, screen: screen)
        } else {
            browserSetup.dismiss()
        }
        if expanded {
            promptPanel?.setFrame(DesktopGeometry.composer(toggle: frame, window: window, screen: screen), display: true)
            // Restore visibility after game/full-screen transitions without
            // stealing keyboard focus back from the game on each tracking tick.
            promptPanel?.orderFrontRegardless()
        }
        // Saved auxiliary windows from older releases must never reopen as app edits.
        featurePanel?.orderOut(nil)
    }
    private func windowFrame(_ target: SideTarget) -> CGRect? {
        let windows = RunningApps.windows(onScreenOnly: false).filter { ($0[kCGWindowOwnerPID as String] as? Int) == Int(target.pid) }
        let window = windows.first { $0[kCGWindowIsOnscreen as String] as? Bool == true } ?? windows.first
        guard let bounds = window?[kCGWindowBounds as String] as? NSDictionary, let rect = CGRect(dictionaryRepresentation: bounds) else { return nil }
        return DesktopGeometry.screenRect(rect, primaryHeight: NSScreen.screens.first?.frame.height ?? 900)
    }
    private func geometry(_ target: SideTarget) -> (CGRect, CGRect) {
        let main = NSScreen.screens.first?.frame ?? CGRect(x: 0, y: 0, width: 1440, height: 900)
        if let observed = windowFrame(target) { lastTargetWindow = observed }
        let frame = lastTargetWindow ?? NSScreen.main?.visibleFrame ?? main
        let screen = NSScreen.screens.max { $0.frame.intersection(frame).area < $1.frame.intersection(frame).area }?.visibleFrame ?? main
        return (frame, screen)
    }
    private func makePanel(size: CGSize, acceptsTyping: Bool = false) -> FloatingPanel {
        // The request composer must activate BeeDazzle to receive physical keys.
        // Passive side tabs can remain nonactivating over the selected app.
        let style: NSWindow.StyleMask = acceptsTyping ? [.borderless] : [.borderless, .nonactivatingPanel]
        let panel = FloatingPanel(contentRect: CGRect(origin: .zero, size: size), styleMask: style, backing: .buffered, defer: false)
        DesktopGeometry.configureRequestPanel(panel)
        panel.isOpaque = false; panel.backgroundColor = .clear; panel.hasShadow = true
        panel.isReleasedWhenClosed = false
        return panel
    }
    private func focusComposer() {
        guard expanded, let panel = promptPanel else { return }
        // Establish the composer as the key window in the game's Space before
        // activation, so the main BeeDazzle window does not choose another Space.
        panel.orderFrontRegardless(); panel.makeKey()
        NSApp.activate(ignoringOtherApps: true)
        panel.makeKeyAndOrderFront(nil)
        focusContent(panel)
        // Hosting may install its AppKit editor on the next main-loop turn.
        // Do this only on explicit open/return, never in the tracking timer.
        DispatchQueue.main.async { [weak self, weak panel] in
            guard let self, self.expanded, !self.pickingFiles, let panel, panel.isKeyWindow else { return }
            self.focusContent(panel)
        }
    }
    // The shared box takes the keys in its web view (its page puts them in the text box); Safari's and Chrome's
    // SwiftUI box in its editor.
    private func focusContent(_ panel: NSPanel) {
        if let box = model?.sideBox, panel.contentView === box.view { panel.makeFirstResponder(box.web) }
        else { RequestComposer.focus(in: panel) }
    }
    // Closes the box: its X, Escape, the page's close, the bee clicked again.
    func closeBox() {
        guard expanded else { return }
        expanded = false; explicitComposerTarget = nil; promptPanel?.orderOut(nil)
    }
    func openTarget(_ selected: SideTarget) {
        guard let running = RunningApps.resolve(selected.bundle) else { model?.error = "This app closed. Refresh the app list."; return }
        model?.sideToggleEnabled = true
        model?.error = ""
        // Space changes and app activation are asynchronous. Bind the composer to
        // the user's explicit selection now; window tracking adjusts its geometry
        // when the selected app becomes frontmost.
        explicitComposerTarget = selected; present(selected)
        running.activate(options: [.activateAllWindows, .activateIgnoringOtherApps])
        if !expanded { toggle() }
    }
    func toggle() {
        guard let target else { return }
        if expanded { closeBox(); return }
        if let ready = model?.agents.first(where: { $0.ready }), !((model?.agents.contains { "builtin:" + $0.name == agent && $0.ready }) ?? false), !((model?.connections.contains { "external:" + $0.id == agent }) ?? false) { agent = "builtin:" + ready.name }
        if promptPanel == nil {
            promptPanel = makePanel(size: CGSize(width: 370, height: 480), acceptsTyping: true)
            promptPanel?.onCancel = { [weak self] in self?.expanded = false; self?.explicitComposerTarget = nil }
        }
        // Apps get the window's own box (SideBox.swift: live steps, screenshots, cost, dictation). Safari and Chrome
        // keep this SwiftUI box, which styles the site in front over Apple Events.
        if let box = model?.sideBox, !target.isBrowser { if promptPanel?.contentView !== box.view { promptPanel?.contentView = box.view } }
        else if !(promptPanel?.contentView is NSHostingView<SideComposer>) { promptPanel?.contentView = NSHostingView(rootView: SideComposer(controller: self, model: model!)) }
        hiddenPanels.remove(target.macID)
        expanded = true; present(target); focusComposer()
        if let panel = promptPanel, !target.isBrowser { model?.sideBox.shown(in: panel) }
    }
    func enable() {
        guard let target, let model else { return }
        model.error = ""
        if target.isBrowser { return }
        if let app = target.adapter { model.send(["type": "enable-app", "app": app]) }
        else if target.electron { model.send(["type": "enable-engine", "app": target.macID, "name": target.name]) }
        else { model.send(["type": "enable-mac-app", "app": target.macID, "name": target.name]) }
    }
    func filePickerChanged(_ active: Bool) {
        if active {
            pickingFiles = true; promptPanel?.orderOut(nil); togglePanel?.orderOut(nil); return
        }
        Task { @MainActor in
            try? await Task.sleep(nanoseconds: 150_000_000)
            pickingFiles = false; expanded = true; update(); focusComposer()
        }
    }
    func ask() {
        guard let target, let key = targetKey, let model, !submitting else { return }
        guard enabled else { return }
        accessibility = AccessibilityAccess.granted
        let text = (drafts[target.bundle] ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let files = draftFiles[target.bundle] ?? []
        guard !text.isEmpty else { return }
        model.error = ""; submitting = true
        var message: [String: Any] = ["target": key, "text": text, "browser": target.macID, "files": files.map { $0.url.path }]
        if target.isBrowser { message["browserPID"] = Int(target.pid) }
        if agent.hasPrefix("external:") { message["type"] = "queue-request"; message["connection"] = String(agent.dropFirst(9)) }
        else { message["type"] = target.isBrowser ? "ask-browser" : "ask"; message["agent"] = String(agent.dropFirst(8)) }
        Task { @MainActor in
            defer { submitting = false }
            do {
                try await model.submit(message)
                if drafts[target.bundle]?.trimmingCharacters(in: .whitespacesAndNewlines) == text { drafts[target.bundle] = "" }
                draftFiles[target.bundle]?.removeAll { file in files.contains { $0.id == file.id } }
            } catch { model.error = error.localizedDescription }
        }
    }
    func undo() {
        guard let key = targetKey else { return }
        if let target, target.isBrowser {
            model?.send(["type": "undo-browser", "browser": target.macID, "browserPID": Int(target.pid)]); return
        }
        if target?.electron == true, target?.adapter == nil {
            model?.send(["type": "undo-engine", "app": key]); return
        }
        if target?.frontendApp == nil { model?.send(["type": "undo-runtime", "app": key]); return }
        model?.send(key.hasPrefix("mac:") ? ["type": "undo-panel", "app": key] : ["type": "undo", "target": key])
    }
    func permission() {
        AccessibilityAccess.request()
    }
    func recheckPermission() { accessibility = AccessibilityAccess.granted; model?.error = accessibility ? "" : AccessibilityAccess.missingMessage }
    func revealCurrentApp() { NSWorkspace.shared.activateFileViewerSelecting([Bundle.main.bundleURL]) }
    func sync(_ input: [String: Any]) {
        surfaceEpoch += 1; surfaceWindow = nil; featurePanel?.orderOut(nil)
        enabledApps = Set((input["apps"] as? [[String: Any]] ?? []).compactMap { $0["app"] as? String })
        documents = [:] // Legacy designs remain archived on disk; they are not app-window changes.
        for (app, view) in webViews where !enabledApps.contains(app) || documents[app]?["revision"] as? String != revisions[app] {
            surfaceScriptErrors.removeValue(forKey: app)
            surfaceLoaded.remove(app)
            view.configuration.userContentController.removeAllScriptMessageHandlers(); view.stopLoading(); webViews.removeValue(forKey: app); revisions.removeValue(forKey: app); hiddenPanels.remove(app)
        }
        objectWillChange.send(); update()
    }
    private func showFeature(_ target: SideTarget, window: CGRect, screen: CGRect) {
        guard !target.isBrowser, enabledApps.contains(target.macID), let source = documents[target.macID], !hiddenPanels.contains(target.macID) else { featurePanel?.orderOut(nil); return }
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
        let mode = source["mode"] as? String ?? "panel"
        if featurePanel == nil || featureMode != mode {
            featurePanel?.orderOut(nil); featureMode = mode
            let style: NSWindow.StyleMask = mode == "surface" ? [.borderless, .nonactivatingPanel] : [.titled, .closable, .nonactivatingPanel]
            featurePanel = FloatingPanel(contentRect: .zero, styleMask: style, backing: .buffered, defer: false)
            featurePanel?.level = .floating; featurePanel?.hidesOnDeactivate = false; featurePanel?.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]; featurePanel?.isReleasedWhenClosed = false; featurePanel?.delegate = self
            featurePanel?.escapeRevealsOriginal = mode == "surface"; featurePanel?.hasShadow = mode != "surface"
            featurePanel?.onCancel = { [weak self] in if let self, let target = self.target { self.hiddenPanels.insert(target.macID) } }
        }
        if featurePanel?.contentView !== view { featurePanel?.contentView = view }
        if mode == "surface" { showSurface(target, source: source, window: window, screen: screen); return }
        featurePanel?.title = "\(source["name"] as? String ?? "Custom panel") · \(target.name)"
        let size = CGSize(width: source["width"] as? Int ?? 340, height: source["height"] as? Int ?? 280)
        featurePanel?.setFrame(DesktopGeometry.panel(window: window, screen: screen, size: size, placement: source["placement"] as? String ?? "bottom-right"), display: true)
        featurePanel?.orderFrontRegardless()
        if expanded { promptPanel?.orderFrontRegardless() }
    }
    private func showSurface(_ selected: SideTarget, source: [String: Any], window: CGRect, screen: CGRect) {
        if let error = surfaceScriptErrors[selected.macID] { featurePanel?.orderOut(nil); surfaceInfo = ["status": "original_visible", "reason": error]; return }
        guard surfaceLoaded.contains(selected.macID) else { featurePanel?.orderOut(nil); surfaceInfo = ["status": "loading"]; return }
        if surfaceWindow != window { featurePanel?.orderOut(nil) }
        guard !surfaceResolving, Date().timeIntervalSince(lastSurfaceCheck) >= 0.7 else { return }
        surfaceResolving = true; lastSurfaceCheck = Date()
        let epoch = surfaceEpoch, revision = source["revision"] as? String
        Task { @MainActor in
            defer { surfaceResolving = false }
            do {
                guard let anchor = source["anchor"] as? [String: Any], let identity = anchor["identity"] as? [String: Any], let locator = anchor["locator"] as? [String: Any],
                      let running = NSRunningApplication(processIdentifier: selected.pid), let url = running.bundleURL, let bundle = Bundle(url: url), NativeSurface.identityMatches(identity, bundle: bundle) else {
                    throw NativeSurface.failure("The app changed. Ask your agent to inspect and rebuild this region.")
                }
                let result = try await ax.call("locate_surface", bundle: selected.bundle, pid: selected.pid, input: ["locator": locator, "depth": 12, "max_elements": 400])
                guard epoch == surfaceEpoch, target == selected, enabledApps.contains(selected.macID), !hiddenPanels.contains(selected.macID), !suspended,
                      documents[selected.macID]?["revision"] as? String == revision, NSWorkspace.shared.frontmostApplication?.processIdentifier == selected.pid,
                      windowFrame(selected) == window else { return }
                guard let region = NativeSurface.rect(result["frame"]), let nativeWindow = NativeSurface.rect(result["window"]) else { throw NativeSurface.failure("The app did not expose this region’s bounds.") }
                let primaryHeight = NSScreen.screens.first?.frame.height ?? 900
                let actualWindow = DesktopGeometry.screenRect(nativeWindow, primaryHeight: primaryHeight)
                guard abs(actualWindow.minX - window.minX) < 3, abs(actualWindow.minY - window.minY) < 3, abs(actualWindow.width - window.width) < 3, abs(actualWindow.height - window.height) < 3,
                      let rect = DesktopGeometry.surface(region: DesktopGeometry.screenRect(region, primaryHeight: primaryHeight), window: actualWindow, screen: screen) else {
                    throw NativeSurface.failure("The region is outside the active app window. The original interface remains visible.")
                }
                surfaceWindow = window; surfaceInfo = ["anchor": anchor["key"] ?? "", "frame": ["x": rect.minX, "y": rect.minY, "width": rect.width, "height": rect.height], "status": "attached"]
                featurePanel?.setFrame(rect, display: true); featurePanel?.orderFrontRegardless()
                togglePanel?.orderFrontRegardless(); if expanded { promptPanel?.orderFrontRegardless() }
            } catch {
                guard epoch == surfaceEpoch, target == selected else { return }
                featurePanel?.orderOut(nil); surfaceInfo = ["status": "original_visible", "reason": error.localizedDescription]
            }
        }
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
                if source["mode"] as? String == "surface" {
                    _ = try await webView.callAsyncJavaScript("document.body.style.margin='0';document.documentElement.style.minHeight='100%';document.body.style.minHeight='100vh';", arguments: [:], in: nil, contentWorld: .page)
                }
                _ = try await webView.callAsyncJavaScript(source["js"] as? String ?? "", arguments: [:], in: nil, contentWorld: .page)
                if documents[app]?["revision"] as? String == source["revision"] as? String { surfaceLoaded.insert(app) }
            } catch {
                _ = try? await webView.callAsyncJavaScript("(globalThis.__beeErrors ||= []).push(error);", arguments: ["error": error.localizedDescription], in: nil, contentWorld: .page)
                if source["mode"] as? String == "surface", documents[app]?["revision"] as? String == source["revision"] as? String {
                    surfaceScriptErrors[app] = error.localizedDescription
                    if target?.macID == app { featurePanel?.orderOut(nil) }
                }
                model?.error = "Panel script: \(error.localizedDescription)"
            }
        }
    }
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage, replyHandler: @escaping (Any?, String?) -> Void) {
        guard message.frameInfo.isMainFrame, let view = message.webView, let app = webViews.first(where: { $0.value === view })?.key, enabledApps.contains(app), let body = message.body as? [String: Any], let operation = body["operation"] as? String else { replyHandler(nil, "Panel is no longer enabled."); return }
        Task { @MainActor in
            do {
                if operation.hasPrefix("storage_") { replyHandler(try panelStorage(app: app, operation: operation, body: body), nil); return }
                let initializingRead = documents[app]?["mode"] as? String == "surface" && ["inspect_app", "read_mapping"].contains(operation)
                guard target?.macID == app, !hiddenPanels.contains(app), view === featurePanel?.contentView, featurePanel?.isVisible == true || initializingRead, NSWorkspace.shared.frontmostApplication?.bundleIdentifier == String(app.dropFirst(4)) else { throw InstalledAppHost.failure("Open this app’s custom interface before using its controls.") }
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
        guard let running = RunningApps.resolve(bundle) else { throw InstalledAppHost.failure("Open the target app first.") }
        if operation == "focus_app" { running.activate(options: [.activateIgnoringOtherApps]); return ["ok": true] }
        if operation == "inspect_panel" || operation == "inspect_surface" {
            if operation == "inspect_surface" && documents[app]?["mode"] as? String != "surface" { throw NativeSurface.failure("This app has no saved native reconstruction.") }
            guard let view = webViews[app] else { throw InstalledAppHost.failure("Focus the app to load its saved panel.") }
            var result = try await view.callAsyncJavaScript("return {text:document.body.innerText.slice(0,10000), controls:[...document.querySelectorAll('button,input,textarea,select')].slice(0,80).map(e=>({tag:e.tagName,id:e.id,label:e.getAttribute('aria-label')||e.textContent.slice(0,120)})), errors:globalThis.__beeErrors||[]};", arguments: [:], in: nil, contentWorld: .page) as? [String: Any] ?? [:]
            result["visible"] = target?.macID == app && featurePanel?.isVisible == true && featurePanel?.contentView === view
            if operation == "inspect_surface" { result["surface"] = surfaceInfo }
            return result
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
    private var target: SideTarget? { controller.target }
    private var run: HarnessModel.ActiveRequest? { controller.targetKey.flatMap { model.running[$0] } }
    @State private var showBrowserHelp = false
    private var canAsk: Bool {
        if controller.agent.hasPrefix("external:") {
            guard let connection = model.connections.first(where: { "external:" + $0.id == controller.agent }) else { return false }
            return (controller.targetKey?.hasPrefix("mac:") == true ? connection.apps.contains("macos") : connection.apps.contains(target?.adapter ?? ""))
        }
        return model.agents.contains { "builtin:" + $0.name == controller.agent && $0.ready }
    }
    private var draft: Binding<String> {
        let bundle = target?.bundle ?? ""
        return Binding(get: { controller.drafts[bundle] ?? "" }, set: { controller.drafts[bundle] = $0 })
    }
    private var files: Binding<[RequestFile]> {
        let bundle = target?.bundle ?? ""
        return Binding(get: { controller.draftFiles[bundle] ?? [] }, set: { controller.draftFiles[bundle] = $0 })
    }
    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                BeeDazzleLogo(size: 28)
                if let target, let app = NSRunningApplication(processIdentifier: target.pid), let icon = app.icon { Image(nsImage: icon).resizable().frame(width: 24, height: 24) }
                Text(target?.name ?? "Current app").font(.headline).lineLimit(1); Spacer()
                Button { controller.toggle() } label: { Image(systemName: "xmark") }.buttonStyle(.plain).accessibilityLabel("Close change box")
            }
            Text("What do you want to change?").font(.system(size: 21, weight: .semibold))
            if let target, target.isBrowser {
                HStack {
                    Text("Style the active \(target.name) tab with CSS.").font(.caption).foregroundStyle(.secondary)
                    Spacer()
                    Button("Setup") { showBrowserHelp.toggle() }.font(.caption)
                        .popover(isPresented: $showBrowserHelp) {
                            BrowserSetupGuide(target: target) { showBrowserHelp = false }
                                .onAppear { controller.browserSetup.didShow(target) }
                        }
                }
                Toggle("Restore website styles on return", isOn: $model.restoreSites).font(.caption)
                    .help("Check the foreground site in browsers you’ve styled while the bee is on.")
            } else {
                Text(target?.java == true ? "Inject changes into this running Java app. Your agent can inspect classes and change its real interface." : target?.frontendApp == nil ? "Uses this app’s available runtime or native controls." : "Describe the change. Attach a screenshot or file if helpful.").font(.caption).foregroundStyle(.secondary)
            }
            if !controller.enabled {
                Button(target?.frontendApp != nil ? "Enable & reopen \(target?.name ?? "app")" : "Enable for \(target?.name ?? "this app")") { controller.enable() }.buttonStyle(.borderedProminent).tint(.yellow).foregroundStyle(.black).disabled(model.busy)
            }
            RequestComposer(text: draft, files: files, onPickerChanged: controller.filePickerChanged).disabled(controller.submitting)
            Picker("Agent", selection: $controller.agent) {
                ForEach(model.agents) { a in Text("\(a.name == "codex" ? "Codex" : "Claude Code")\(a.ready ? "" : " · sign in")").tag("builtin:" + a.name) }
                ForEach(model.connections) { a in Text(a.name + " · connected").tag("external:" + a.id) }
            }.font(.caption)
            Text(controller.agent.hasPrefix("external:") ? "Connected agent · your agent controls its session" : "Local subscription · runs until finished or stopped").font(.system(size: 10)).foregroundStyle(.secondary)
            HStack {
                Button(run != nil ? "Working…" : controller.agent.hasPrefix("external:") ? "Send to agent" : "Make the change") { controller.ask() }.buttonStyle(.borderedProminent).tint(.yellow).foregroundStyle(.black).disabled(run != nil || controller.submitting || !controller.enabled || !canAsk || draft.wrappedValue.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                Button("Undo") { controller.undo() }.disabled(run != nil || controller.submitting || !controller.enabled)
                if run != nil, let key = controller.targetKey { Button("Stop") { model.stop(key) } }
            }
            ScrollView {
                VStack(alignment: .leading, spacing: 6) {
                    if let run {
                        Text(run.text).font(.caption).textSelection(.enabled)
                        if !run.detail.isEmpty { Text(run.detail).font(.caption).foregroundStyle(.secondary) }
                    }
                    if let key = controller.targetKey, let reply = model.replies[key] { Text(reply).font(.caption).textSelection(.enabled) }
                    if !model.error.isEmpty { Text(model.error).font(.caption).foregroundStyle(.red).textSelection(.enabled) }
                    if !canAsk { Text("Sign in to the selected agent, or create a connection with Mac app access in BeeDazzle.").font(.caption).foregroundStyle(.secondary) }
                    if controller.agent.hasPrefix("external:") {
                        Text("Your connected agent must be watching BeeDazzle requests.").font(.caption).foregroundStyle(.secondary)
                        Button("Cancel queued request") { if let key = controller.targetKey { model.send(["type": "cancel-request", "target": key]) } }.font(.caption)
                    }
                }.frame(maxWidth: .infinity, alignment: .leading)
            }.frame(maxHeight: .infinity)
            if target?.frontendApp == nil && target?.java != true && target?.isBrowser != true {
                VStack(alignment: .leading, spacing: 4) {
                    Text(controller.accessibility ? "Accessibility: granted to this copy" : "Accessibility: not granted to this copy").font(.caption)
                    HStack {
                        Button("Recheck") { controller.recheckPermission() }
                        Button("Settings…") { controller.permission() }
                        if !controller.accessibility { Button("Show this app") { controller.revealCurrentApp() } }
                    }.font(.caption)
                }
            }
        }.padding(18).frame(width: 370, height: 480).background(.regularMaterial, in: RoundedRectangle(cornerRadius: 18))
    }
}
