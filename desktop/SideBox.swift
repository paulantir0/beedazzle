import AppKit
import WebKit

// The side bee's box for apps (SideToggle.swift shows it in its 370×480 panel): BeeDazzle's window page in its
// compact view, /box, the same box Linux and Windows show, with the app's live steps, the agent's screenshots,
// the cost, dictation, and the Mac's own lines (desktop/host/ui/mac.js). The page follows the app the bee is at
// through the shell's state (HarnessModel.sideBeeChanged → mac.mjs). It loads when the shell is ready, so it
// opens at once. Safari and Chrome keep the SwiftUI box (SideComposer). See MAC-WINDOW.md.
@MainActor
final class SideBox: NSObject, WKNavigationDelegate, WKUIDelegate {
    // Asks the shell for a fresh one-time link to /box; load(_:) gets it.
    var requestLink: () -> Void = {}
    // The file chooser is open (the side toggle steps its panels aside meanwhile).
    var picking: (Bool) -> Void = { _ in }
    // The box's panel number when it first shows (the Mac window test's screenshots).
    var presented: ((Int) -> Void)?
    let view: NSView
    let web: WKWebView
    private var page = LocalPage()
    private var loaded = false, retries = 0

    override init() {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = LocalPage.store
        web = WKWebView(frame: NSRect(x: 0, y: 0, width: 370, height: 480), configuration: config)
        view = NSView(frame: web.frame)
        super.init()
        web.navigationDelegate = self; web.uiDelegate = self
        web.allowsBackForwardNavigationGestures = false
        if #available(macOS 13.3, *) { web.isInspectable = ProcessInfo.processInfo.environment["BEEDAZZLE_DEVTOOLS"] == "1" }
        // The page draws the box's rounded card on a clear background; the corners are clipped here as well, in case
        // this WebKit draws a background anyway.
        web.underPageBackgroundColor = .clear
        if web.responds(to: NSSelectorFromString("_setDrawsBackground:")) || web.responds(to: NSSelectorFromString("setDrawsBackground:")) { web.setValue(false, forKey: "drawsBackground") }
        web.autoresizingMask = [.width, .height]
        view.wantsLayer = true; view.layer?.cornerRadius = 14; view.layer?.masksToBounds = true
        view.addSubview(web)
    }

    func load(_ link: String) {
        guard let address = page.address(link, path: "/box") else { return }
        loaded = false
        web.load(URLRequest(url: address))
    }
    // Opened in its panel: a page that never loaded (or whose shell restarted) is asked for again.
    func shown(in panel: NSPanel) {
        if !loaded { requestLink() }
        panel.invalidateShadow()
        if let presented { self.presented = nil; presented(panel.windowNumber) }
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if page.ours(action.request.url) && action.targetFrame?.isMainFrame != false { decisionHandler(.allow); return }
        decisionHandler(.cancel)
        if action.navigationType == .linkActivated { LocalPage.outside(action.request.url) }
    }
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        LocalPage.outside(action.request.url); return nil
    }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard page.ours(webView.url) else { return }
        loaded = true; retries = 0
        webView.window?.invalidateShadow()
    }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { failed(error) }
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { failed(error) }
    private func failed(_ error: Error) {
        guard (error as NSError).code != NSURLErrorCancelled else { return }
        NSLog("BeeDazzle box: the page didn’t load: %@", error.localizedDescription)
        loaded = false
        guard retries < 5 else { return }
        retries += 1
        DispatchQueue.main.asyncAfter(deadline: .now() + 1) { [weak self] in self?.requestLink() }
    }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { loaded = false; requestLink() }
    // Dictation: the microphone, for this page only.
    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin, initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType, decisionHandler: @escaping (WKPermissionDecision) -> Void) {
        decisionHandler(frame.isMainFrame && page.ours(origin) && type == .microphone ? .grant : .deny)
    }
    // Attach files: the panels step aside while the chooser is open, as they did for the SwiftUI box.
    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        guard frame.isMainFrame else { completionHandler(nil); return }
        let chooser = NSOpenPanel()
        chooser.canChooseFiles = true; chooser.canChooseDirectories = false; chooser.allowsMultipleSelection = parameters.allowsMultipleSelection
        picking(true)
        NSApp.activate(ignoringOtherApps: true)
        chooser.begin { [weak self] response in
            completionHandler(response == .OK ? chooser.urls : nil)
            self?.picking(false)
        }
    }
}
