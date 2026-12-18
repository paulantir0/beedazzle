import AppKit
import WebKit

// The window's page and the floating bee's box are pages of the Node shell's server on 127.0.0.1:<port>, opened with
// a one-time code. Nothing else loads in their web views; https links open in the default browser.
struct LocalPage {
    // One store for both, so the page's choices (the microphone) are shared; nothing outlives BeeDazzle.
    @MainActor static let store = WKWebsiteDataStore.nonPersistent()
    private(set) var port = 0
    // The page at `path` from a link the shell made (http://127.0.0.1:<port>/…#<code>), or nil.
    mutating func address(_ link: String, path: String, query: [URLQueryItem] = []) -> URL? {
        guard let url = URL(string: link), url.scheme == "http", url.host == "127.0.0.1", let port = url.port,
              let code = url.fragment, code.range(of: "^[0-9a-f]{64}$", options: .regularExpression) != nil else { return nil }
        self.port = port
        var page = URLComponents()
        page.scheme = "http"; page.host = "127.0.0.1"; page.port = port; page.path = path
        if !query.isEmpty { page.queryItems = query }
        page.fragment = code
        return page.url
    }
    func ours(_ url: URL?) -> Bool { url?.scheme == "http" && url?.host == "127.0.0.1" && url?.port == port && port > 0 }
    func ours(_ origin: WKSecurityOrigin) -> Bool { origin.protocol == "http" && origin.host == "127.0.0.1" && origin.port == port && port > 0 }
    @MainActor static func outside(_ url: URL?) { if let url, url.scheme?.lowercased() == "https" { NSWorkspace.shared.open(url) } }
}

// BeeDazzle's main window: the window page Linux and Windows show (desktop/host/ui), served on 127.0.0.1 by
// the Node shell (desktop/host/mac-host.mjs) with a one-time code, shown here in a WKWebView. See
// desktop/MAC-WINDOW.md. Only that page loads in it; https links open in the default browser. The page may
// use the microphone (dictation) and choose files; nothing else. Closing the window keeps it (and the
// page's drafts) for the next time; the shell and the floating bee keep running.
@MainActor
final class MainWindow: NSObject, NSWindowDelegate, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
    // Asks the shell for a fresh one-time link to the page; load(_:) gets it.
    var requestLink: () -> Void = {}
    // The window's number once it first shows (the Mac window test's screenshots).
    var presented: ((Int) -> Void)?
    // The Mac window test: the page's errors are kept for probe(_:).
    var diagnose = false
    private(set) var window: NSWindow?
    private var web: WKWebView?
    private var page = LocalPage()  // the page's server: http://127.0.0.1:<port> is the only origin shown
    private var loaded = false      // the page has loaded
    private var wanted = false      // bring the window forward once it has
    private var pending: String?    // where the page should open (mac.js, beeDazzleMac.show)
    private var retries = 0         // loads that failed in a row
    private var asked = Date.distantPast // when a link was last asked for
    private var keys: Any?

    // Brings the window forward, on an app's chat, the home page, Settings or Settings' Mac sections
    // ("discord", "home", "settings", "mac") when `place` is given.
    func show(_ place: String? = nil) {
        if let place, place.range(of: "^[A-Za-z0-9:._-]{1,250}$", options: .regularExpression) != nil { pending = place }
        make()
        if loaded { present(); return }
        wanted = true
        // Clicked again while the page loads: one link is enough.
        if Date().timeIntervalSince(asked) > 2 { asked = Date(); requestLink() }
        // Shown anyway if the page is slow, so choosing BeeDazzle never seems to do nothing.
        DispatchQueue.main.asyncAfter(deadline: .now() + 3) { [weak self] in if self?.wanted == true { self?.present() } }
    }
    // Whether a link from the shell should be loaded now: the window is wanted or already showing the page.
    var needsPage: Bool { wanted || window != nil }

    func load(_ link: String) {
        make()
        guard let address = page.address(link, path: "/", query: [URLQueryItem(name: "frame", value: "mac")]) else { return }
        loaded = false
        NSLog("BeeDazzle window: loading the page from port %d", page.port)
        web?.load(URLRequest(url: address))
    }

    private func present() {
        guard let window else { return }
        wanted = false
        if window.isMiniaturized { window.deminiaturize(nil) }
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        MainWindowChrome.placeTrafficLights(window)
        openPending()
        if let presented { self.presented = nil; presented(window.windowNumber) }
    }
    // What this WebKit offers the page (the Mac window test logs it): a secure context, the microphone,
    // MediaRecorder's formats, popovers and light-dark() colours.
    func probe(_ done: @escaping (String) -> Void) {
        let script = "return JSON.stringify({ page: location.origin + location.pathname, ready: document.readyState, secure: isSecureContext, uuid: typeof crypto.randomUUID === 'function', microphone: !!navigator.mediaDevices?.getUserMedia, recorder: typeof MediaRecorder === 'function', webm: typeof MediaRecorder === 'function' && MediaRecorder.isTypeSupported('audio/webm;codecs=opus'), mp4: typeof MediaRecorder === 'function' && MediaRecorder.isTypeSupported('audio/mp4'), popover: 'popover' in HTMLElement.prototype, lightDark: CSS.supports('color', 'light-dark(#000, #fff)'), app: typeof window.beeDazzleWindow, mac: typeof window.beeDazzleMac, shown: !document.getElementById('app')?.hidden, errors: window.__beeErrors || [], clipboard: !!navigator.clipboard?.writeText, frame: document.documentElement.className, agent: navigator.userAgent })"
        guard let web else { done("{}"); return }
        web.callAsyncJavaScript(script, arguments: [:], in: nil, in: .page) { result in
            if case .success(let value) = result, let text = value as? String { done(text) } else { done("{}") }
        }
    }
    private func openPending() {
        guard loaded, let place = pending, let web else { return }
        pending = nil
        web.callAsyncJavaScript("window.beeDazzleMac && window.beeDazzleMac.show(place)", arguments: ["place": place], in: nil, in: .page, completionHandler: nil)
    }

    private func make() {
        if window != nil { return }
        let config = WKWebViewConfiguration()
        config.websiteDataStore = LocalPage.store
        config.userContentController.add(self, name: "beedazzleWindow")
        if diagnose {
            config.userContentController.addUserScript(WKUserScript(source: "window.__beeErrors = []; addEventListener('error', e => __beeErrors.push(String(e.message || (e.target && (e.target.src || e.target.href)) || 'error')), true); addEventListener('unhandledrejection', e => __beeErrors.push(String(e.reason)));", injectionTime: .atDocumentStart, forMainFrameOnly: true))
        }
        let devtools = ProcessInfo.processInfo.environment["BEEDAZZLE_DEVTOOLS"] == "1"
        let web = WKWebView(frame: NSRect(origin: .zero, size: MainWindowChrome.size), configuration: config)
        web.navigationDelegate = self; web.uiDelegate = self
        web.allowsBackForwardNavigationGestures = false
        if #available(macOS 13.3, *) { web.isInspectable = devtools }
        // Hidden until the page has painted: the window's own colour shows meanwhile, never white.
        web.isHidden = true
        let window = NSWindow(contentRect: NSRect(origin: .zero, size: MainWindowChrome.size), styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        MainWindowChrome.configure(window)
        window.contentView = web
        window.delegate = self
        window.isReleasedWhenClosed = false
        if !window.setFrameUsingName("BeeDazzle") { window.center() }
        window.setFrameAutosaveName("BeeDazzle")
        MainWindowChrome.placeTrafficLights(window)
        self.window = window; self.web = web
        // ⌘W closes, ⌘+ ⌘- ⌘0 zoom the page, as in Safari.
        keys = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] event in
            guard let self, let window = self.window, event.window === window,
                  event.modifierFlags.intersection([.command, .option, .control]) == .command else { return event }
            switch event.charactersIgnoringModifiers?.lowercased() {
            case "w": window.performClose(nil)
            case "=", "+": self.zoom(by: 0.1)
            case "-": self.zoom(by: -0.1)
            case "0": self.web?.pageZoom = 1
            default: return event
            }
            return nil
        }
    }
    private func zoom(by step: CGFloat) {
        guard let web else { return }
        web.pageZoom = min(2, max(0.6, ((web.pageZoom + step) * 10).rounded() / 10))
    }

    // ---- the page ----
    private func ours(_ url: URL?) -> Bool { page.ours(url) }
    private func ours(_ origin: WKSecurityOrigin) -> Bool { page.ours(origin) }
    private func outside(_ url: URL?) { LocalPage.outside(url) }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if ours(action.request.url) && action.targetFrame?.isMainFrame != false { decisionHandler(.allow); return }
        decisionHandler(.cancel)
        NSLog("BeeDazzle window: kept the window on its page instead of %@://%@", action.request.url?.scheme ?? "", action.request.url?.host ?? "")
        if action.navigationType == .linkActivated { outside(action.request.url) }
    }
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        outside(action.request.url); return nil
    }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard ours(webView.url) else { return }
        loaded = true; retries = 0; webView.isHidden = false
        if let window { MainWindowChrome.placeTrafficLights(window); fullScreen(window.styleMask.contains(.fullScreen)) }
        if wanted { present() } else { openPending() }
    }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { failed(error) }
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { failed(error) }
    // A page that didn't load is asked for again with a fresh link, a few times, a second apart.
    private func failed(_ error: Error) {
        guard (error as NSError).code != NSURLErrorCancelled else { return }
        NSLog("BeeDazzle window: the page didn’t load: %@", error.localizedDescription)
        loaded = false
        guard retries < 5, wanted || window?.isVisible == true else { return }
        retries += 1
        DispatchQueue.main.asyncAfter(deadline: .now() + 1) { [weak self] in self?.requestLink() }
    }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        loaded = false
        if window?.isVisible == true { wanted = true; requestLink() }
    }
    // Dictation: the microphone, for this page only.
    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin, initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType, decisionHandler: @escaping (WKPermissionDecision) -> Void) {
        decisionHandler(frame.isMainFrame && ours(origin) && type == .microphone ? .grant : .deny)
    }
    // Attach files.
    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        guard let window, frame.isMainFrame else { completionHandler(nil); return }
        let panel = NSOpenPanel()
        panel.canChooseFiles = true; panel.canChooseDirectories = false; panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.beginSheetModal(for: window) { completionHandler($0 == .OK ? panel.urls : nil) }
    }
    // The page's title bar areas (mac.js): drag to move, double-click as the system's title bar would.
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, ours(message.frameInfo.securityOrigin), let window,
              let body = message.body as? [String: Any], let op = body["op"] as? String else { return }
        if op == "drag" { MainWindowChrome.drag(window) }
        else if op == "zoom" { MainWindowChrome.doubleClick(window) }
    }

    // ---- the window ----
    func windowDidResize(_ notification: Notification) { if let window { MainWindowChrome.placeTrafficLights(window) } }
    func windowDidBecomeKey(_ notification: Notification) { if let window { MainWindowChrome.placeTrafficLights(window) } }
    func windowDidResignKey(_ notification: Notification) { if let window { MainWindowChrome.placeTrafficLights(window) } }
    func windowDidEnterFullScreen(_ notification: Notification) { fullScreen(true) }
    func windowDidExitFullScreen(_ notification: Notification) { fullScreen(false); if let window { MainWindowChrome.placeTrafficLights(window) } }
    // A closed window doesn't keep listening: dictation stops as Escape would stop it.
    func windowWillClose(_ notification: Notification) {
        web?.evaluateJavaScript("window.beeDazzleMac && window.beeDazzleMac.hidden()", completionHandler: nil)
    }
    private func fullScreen(_ on: Bool) {
        web?.callAsyncJavaScript("window.beeDazzleMac && window.beeDazzleMac.fullScreen(on)", arguments: ["on": on], in: nil, in: .page, completionHandler: nil)
    }
}
