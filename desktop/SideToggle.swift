import SwiftUI
import WebKit
import AppKit
import ApplicationServices

// The bee's own settings: "Show the bee" (`sideToggleEnabled`, the key it always had, so people's choice carries over)
// and where it was put (BeeSpots). The Mac window test (--window-test) gets a throwaway suite, emptied at start, so
// running it never changes the bee of the Mac it runs on.
enum BeeSettings {
    static let testing = CommandLine.arguments.contains("--window-test")
    static let suite = "app.beedazzle.window-test"
    static let defaults: UserDefaults = {
        guard testing, let defaults = UserDefaults(suiteName: suite) else { return .standard }
        defaults.removePersistentDomain(forName: suite)
        return defaults
    }()
}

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

// The floating bee (FloatingBee.swift) and its box. The bee floats where it was put, above every app, and never follows,
// docks on or shows beside an app's window. Clicking it opens the box next to it for the last app in front that isn't
// BeeDazzle (`target`): the shared box (SideBox.swift) for Discord, Notion and Mac apps, or with no app yet its list of
// open apps; Safari's and Chrome's own box (SideComposer). The shell hears when the app or the box changes, and the
// box's page follows (HarnessModel.sideBeeChanged, MAC-WINDOW.md).
@MainActor
final class SideToggleController: NSObject, ObservableObject, WKNavigationDelegate, WKScriptMessageHandlerWithReply, NSWindowDelegate {
    weak var model: HarnessModel?
    @Published var target: SideTarget? {
        didSet {
            guard target != oldValue else { return }
            surfaceEpoch += 1; surfaceWindow = nil; featurePanel?.orderOut(nil)
            beeView?.toolTip = target.map { "Change \($0.name) with BeeDazzle" } ?? "BeeDazzle"
            choosing = false
            if expanded { showBox() }
            model?.sideBeeChanged()
        }
    }
    @Published var expanded = false { didSet { if expanded != oldValue { beeView?.look.open = expanded; model?.sideBeeChanged() } } }
    // The box shows its list of open apps (the menu bar's Choose an open app…) until an app is chosen or it closes.
    private(set) var choosing = false
    @Published var drafts: [String: String] = [:]
    @Published var agent = "builtin:codex"
    @Published var accessibility = AccessibilityAccess.granted
    @Published var draftFiles: [String: [RequestFile]] = [:]
    @Published var submitting = false
    // The Mac window test: the bee and the box as they show or move (a nil window: the bee hid).
    var placed: ((String, NSWindow?) -> Void)?
    private var pickingFiles = false
    private var explicitComposerTarget: SideTarget?
    private var observers: [NSObjectProtocol] = []
    let browserSetup = BrowserSetupPrompt(defaults: BeeSettings.defaults)
    private var restoreTimer: Timer?
    private var beePanel: BeePanel?, beeView: FloatingBeeView?
    private var beeFrame = CGRect.zero
    private var beeShown = false
    private let spots = BeeSpots(defaults: BeeSettings.defaults)
    private var promptPanel: FloatingPanel?, featurePanel: FloatingPanel?
    private var documents: [String: [String: Any]] = [:]
    private var webViews: [String: WKWebView] = [:]
    private var revisions: [String: String] = [:]
    private var hiddenPanels = Set<String>()
    private let ax = MacAccessibility()
    private var enabledApps = Set<String>()
    private var suspended = false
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
        // The app in front is only watched to know the last one that isn't BeeDazzle; the bee doesn't move.
        observers.append(center.addObserver(forName: NSWorkspace.didActivateApplicationNotification, object: nil, queue: .main) { [weak self] note in
            let app = note.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication
            Task { @MainActor in self?.activated(app) }
        })
        observers.append(center.addObserver(forName: NSWorkspace.didTerminateApplicationNotification, object: nil, queue: .main) { [weak self] note in
            let pid = (note.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication)?.processIdentifier
            Task { @MainActor in self?.terminated(pid) }
        })
        // Full-screen apps and Space changes: the bee and an open box stay on top (canJoinAllSpaces), never moved.
        observers.append(center.addObserver(forName: NSWorkspace.activeSpaceDidChangeNotification, object: nil, queue: .main) { [weak self] _ in Task { @MainActor in self?.raise() } })
        observers.append(center.addObserver(forName: NSWorkspace.sessionDidResignActiveNotification, object: nil, queue: .main) { [weak self] _ in Task { @MainActor in self?.suspend(true) } })
        observers.append(center.addObserver(forName: NSWorkspace.sessionDidBecomeActiveNotification, object: nil, queue: .main) { [weak self] _ in Task { @MainActor in self?.suspend(false) } })
        observers.append(NotificationCenter.default.addObserver(forName: NSApplication.didChangeScreenParametersNotification, object: nil, queue: .main) { [weak self] _ in Task { @MainActor in self?.screensChanged() } })
        beeFrame = DesktopGeometry.bee(saved: spots.spot(screenFrames), screens: screens)
        activated(NSWorkspace.shared.frontmostApplication)
        refresh()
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
    // The screens' visible frames and frames, the main screen (with the menu bar) first.
    private var screens: [CGRect] { NSScreen.screens.isEmpty ? [CGRect(x: 0, y: 0, width: 1440, height: 900)] : NSScreen.screens.map { $0.visibleFrame } }
    private var screenFrames: [CGRect] { NSScreen.screens.map { $0.frame } }

    // ---- the bee ----
    // Shown while "Show the bee" is on and the session is active; out of the way while a file chooser is open.
    func refresh() {
        guard !pickingFiles else { return }
        if model?.sideToggleEnabled == true && !suspended { showBee() } else { hideBee() }
    }
    // "Show the bee" changed (the menu bar, Settings, the bee's own Hide, the Dock icon): hidden, its box closes too.
    func settingChanged() {
        if model?.sideToggleEnabled != true { closeBox(); browserSetup.dismiss() }
        refresh()
    }
    private func suspend(_ on: Bool) {
        suspended = on
        if on { closeBox(); browserSetup.dismiss(); surfaceEpoch += 1; featurePanel?.orderOut(nil) }
        refresh()
    }
    private func showBee() {
        let panel = beePanel ?? makeBee()
        if panel.frame != beeFrame { panel.setFrame(beeFrame, display: true) }
        if !panel.isVisible || !beeShown { panel.orderFrontRegardless(); beeShown = true; placed?("BEE", panel) }
    }
    private func hideBee() {
        beePanel?.orderOut(nil); beeView?.look.hover = false
        if beeShown { beeShown = false; placed?("BEE", nil) }
    }
    private func raise() {
        if beeShown { beePanel?.orderFrontRegardless() }
        if expanded && !pickingFiles { promptPanel?.orderFrontRegardless() }
    }
    private func makeBee() -> BeePanel {
        let panel = BeePanel(contentRect: beeFrame, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        DesktopGeometry.configureRequestPanel(panel)
        panel.isOpaque = false; panel.backgroundColor = .clear; panel.hasShadow = false
        panel.isReleasedWhenClosed = false; panel.isMovable = false
        panel.title = "BeeDazzle bee"
        let view = FloatingBeeView(frame: CGRect(origin: .zero, size: DesktopGeometry.beeSize))
        view.look.open = expanded
        view.toolTip = target.map { "Change \($0.name) with BeeDazzle" } ?? "BeeDazzle"
        view.clicked = { [weak self] in self?.toggle() }
        view.hide = { [weak self] in self?.model?.sideToggleEnabled = false }
        view.openBeeDazzle = { [weak self] in guard let model = self?.model else { return }; model.mainWindow.show(model.frontmostChat) }
        view.dragged = { [weak self] origin in self?.moveBee(to: origin, save: false) }
        view.dropped = { [weak self] in guard let self else { return }; self.moveBee(to: self.beeFrame.origin, save: true) }
        panel.contentView = view
        beePanel = panel; beeView = view
        return panel
    }
    // The bee moved (dragged, or the window test's `bee move`): kept on a screen, with the box beside it. Dropped, it
    // stays exactly there, also after a restart with the same screens.
    func moveBee(to origin: CGPoint, save: Bool) {
        let frame = DesktopGeometry.bee(saved: origin, screens: screens)
        if frame != beeFrame {
            beeFrame = frame
            beePanel?.setFrame(frame, display: true)
            if beeShown, let beePanel { placed?("BEE", beePanel) }
            if expanded { placeBox() }
            browserSetup.dismiss()
        }
        if save { spots.save(frame.origin, screenFrames) }
    }
    // Another screen setup: the bee's spot for it, else where it is while that is still on a screen, else the nearest
    // screen. A setup seen for the first time keeps that spot.
    private func screensChanged() {
        let saved = spots.spot(screenFrames)
        moveBee(to: saved ?? beeFrame.origin, save: saved == nil)
        if expanded { placeBox() }
    }
    // The window test's `bee where`.
    func report() { placed?("BEE", beeShown ? beePanel : nil) }

    // ---- the app the box is for ----
    // Another app came to the front. The bee stays where it is; the box is for the last app in front that isn't
    // BeeDazzle and has a window.
    private func activated(_ app: NSRunningApplication?) {
        guard let app else { return }
        if app.processIdentifier == ProcessInfo.processInfo.processIdentifier { browserSetup.dismiss(); stopRestoring(); return }
        if pickingFiles { return }
        guard let next = RunningApps.target(app) else {
            browserSetup.dismiss(); stopRestoring()
            // An app that is just opening may have no window yet: looked at again shortly, while it is still in front.
            for delay in [0.5, 1.5] {
                DispatchQueue.main.asyncAfter(deadline: .now() + delay) { [weak self] in
                    guard let self, NSWorkspace.shared.frontmostApplication?.processIdentifier == app.processIdentifier,
                          self.target?.pid != app.processIdentifier, let next = RunningApps.target(app) else { return }
                    self.follow(next)
                }
            }
            return
        }
        follow(next)
    }
    private func follow(_ next: SideTarget) {
        // An app chosen from a list stays the box's app while the box is open: some (accessory apps, Java games) won't
        // come to the front, and activation and Spaces settle late.
        if !(expanded && explicitComposerTarget != nil) { target = next }
        if next.isBrowser { restoreSites(next); guide(next) } else { browserSetup.dismiss(); stopRestoring() }
        raise()
    }
    // The box's app quit. Its box stays open for an app that restarts (Restart in the box) and follows the new copy
    // when it comes to the front; Safari's and Chrome's box closes.
    private func terminated(_ pid: pid_t?) {
        guard let pid, let target, target.pid == pid else { return }
        if expanded && !target.isBrowser { return }
        closeBox()
        self.target = nil
    }
    // Restore website styles on return: the site in front is checked when a browser comes forward and every 1.5 s
    // while it stays there, as long as the bee shows.
    private func restoreSites(_ browser: SideTarget) {
        stopRestoring()
        guard model?.restoreSites == true, beeShown else { return }
        restore(browser)
        restoreTimer = Timer.scheduledTimer(withTimeInterval: 1.5, repeats: true) { [weak self] _ in Task { @MainActor in
            guard let self, let model = self.model, model.restoreSites, self.beeShown, let target = self.target, target.isBrowser,
                  NSWorkspace.shared.frontmostApplication?.processIdentifier == target.pid else { self?.stopRestoring(); return }
            self.restore(target)
        } }
    }
    private func restore(_ browser: SideTarget) { model?.send(["type": "restore-browser", "browser": browser.macID, "browserPID": Int(browser.pid)]) }
    private func stopRestoring() { restoreTimer?.invalidate(); restoreTimer = nil }
    // Safari's or Chrome's setup guide, once per browser, beside the bee: it waits a moment, so cycling through apps
    // doesn't use it up (BrowserSetupPrompt).
    private func guide(_ browser: SideTarget) {
        guard beeShown, !expanded else { browserSetup.dismiss(); return }
        let screen = DesktopGeometry.nearest(beeFrame, screens: screens)
        browserSetup.update(browser, bee: beeFrame, screen: screen)
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.7) { [weak self] in
            guard let self, self.beeShown, !self.expanded, self.target == browser,
                  NSWorkspace.shared.frontmostApplication?.processIdentifier == browser.pid else { return }
            self.browserSetup.update(browser, bee: self.beeFrame, screen: DesktopGeometry.nearest(self.beeFrame, screens: self.screens))
        }
    }
    // The legacy native surface only (showSurface): the bee and its box never look at an app's windows.
    private func windowFrame(_ target: SideTarget) -> CGRect? {
        let windows = RunningApps.windows(onScreenOnly: false).filter { ($0[kCGWindowOwnerPID as String] as? Int) == Int(target.pid) }
        let window = windows.first { $0[kCGWindowIsOnscreen as String] as? Bool == true } ?? windows.first
        guard let bounds = window?[kCGWindowBounds as String] as? NSDictionary, let rect = CGRect(dictionaryRepresentation: bounds) else { return nil }
        return DesktopGeometry.screenRect(rect, primaryHeight: NSScreen.screens.first?.frame.height ?? 900)
    }

    // ---- the box ----
    private func makePanel(size: CGSize, acceptsTyping: Bool = false) -> FloatingPanel {
        // The request composer must activate BeeDazzle to receive physical keys.
        // Passive panels can remain nonactivating over the selected app.
        let style: NSWindow.StyleMask = acceptsTyping ? [.borderless] : [.borderless, .nonactivatingPanel]
        let panel = FloatingPanel(contentRect: CGRect(origin: .zero, size: size), styleMask: style, backing: .buffered, defer: false)
        DesktopGeometry.configureRequestPanel(panel)
        panel.isOpaque = false; panel.backgroundColor = .clear; panel.hasShadow = true
        panel.isReleasedWhenClosed = false
        return panel
    }
    func toggle() { if expanded { closeBox() } else { openBox() } }
    // Opens the box beside the bee for the box's app (the menu bar's Change the current app…, the bee clicked), or
    // with `choosing` its list of open apps (Choose an open app…).
    func openBox(choosing: Bool = false) {
        // The app quit since (or restarted): its new copy if there is one, else the list.
        if let target, NSRunningApplication(processIdentifier: target.pid)?.isTerminated != false {
            self.target = RunningApps.resolve(target.bundle).flatMap { RunningApps.target($0) }
        }
        self.choosing = choosing
        if let ready = model?.agents.first(where: { $0.ready }), !((model?.agents.contains { "builtin:" + $0.name == agent && $0.ready }) ?? false), !((model?.connections.contains { "external:" + $0.id == agent }) ?? false) { agent = "builtin:" + ready.name }
        if promptPanel == nil {
            promptPanel = makePanel(size: DesktopGeometry.boxSize, acceptsTyping: true)
            promptPanel?.onCancel = { [weak self] in self?.closeBox() }
        }
        if let target { hiddenPanels.remove(target.macID) }
        browserSetup.dismiss()
        if expanded { showBox(); model?.sideBeeChanged() } else { expanded = true; showBox() }
        focusComposer()
    }
    // The menu bar's Choose an open app…: the box with its list of open apps.
    func choose() { explicitComposerTarget = nil; openBox(choosing: true) }
    // The box's content for its app, beside the bee. Apps (and the list of open apps) get the window's own box
    // (SideBox.swift: live steps, screenshots, cost, dictation); Safari and Chrome keep the SwiftUI box, which styles
    // the site in front over Apple Events.
    private func showBox() {
        guard expanded, !pickingFiles, let panel = promptPanel, let model else { return }
        let shared = choosing || target?.isBrowser != true
        if shared { if panel.contentView !== model.sideBox.view { panel.contentView = model.sideBox.view } }
        else if !(panel.contentView is NSHostingView<SideComposer>) { panel.contentView = NSHostingView(rootView: SideComposer(controller: self, model: model)) }
        placeBox(shown: !panel.isVisible)
        panel.orderFrontRegardless()
        if shared { model.sideBox.shown(in: panel) }
    }
    // Next to the bee: to its left when there is room, else to its right, on the bee's screen. It moves with the bee.
    private func placeBox(shown: Bool = false) {
        guard let panel = promptPanel else { return }
        let frame = DesktopGeometry.box(bee: beeFrame, screen: DesktopGeometry.nearest(beeFrame, screens: screens))
        let moved = panel.frame != frame
        if moved { panel.setFrame(frame, display: true) }
        if moved || shown { placed?("BOX", panel) }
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
        // Do this only on explicit open/return.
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
    // Closes the box: its X, Escape, the page's close, the bee clicked again, the bee hidden.
    func closeBox() {
        choosing = false
        guard expanded else { return }
        expanded = false; explicitComposerTarget = nil; promptPanel?.orderOut(nil)
    }
    // An app chosen from a list (the box's, Settings', the window test's): it comes to the front and the box opens for
    // it, and stays with it while open.
    func openTarget(_ selected: SideTarget) {
        guard let running = RunningApps.resolve(selected.bundle) else { model?.error = "This app closed. Choose it again."; return }
        model?.error = ""
        explicitComposerTarget = selected; target = selected
        running.activate(options: [.activateAllWindows, .activateIgnoringOtherApps])
        openBox()
    }
    func enable() {
        guard let target, let model else { return }
        model.error = ""
        if target.isBrowser { return }
        if let app = target.adapter { model.send(["type": "enable-app", "app": app]) }
        else if target.electron { model.send(["type": "enable-engine", "app": target.macID, "name": target.name]) }
        else { model.send(["type": "enable-mac-app", "app": target.macID, "name": target.name]) }
    }
    // The file chooser covers neither the bee nor the box: both step aside while it is open.
    func filePickerChanged(_ active: Bool) {
        if active {
            pickingFiles = true; promptPanel?.orderOut(nil); beePanel?.orderOut(nil); return
        }
        Task { @MainActor in
            try? await Task.sleep(nanoseconds: 150_000_000)
            pickingFiles = false; beeShown = false; refresh()
            if expanded { showBox(); focusComposer() }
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
        objectWillChange.send(); refresh()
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
                raise()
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
        guard let app = input["app"] as? String, enabledApps.contains(app), app.hasPrefix("mac:") else { throw InstalledAppHost.failure("Turn on BeeDazzle for this app with the bee first.") }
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
