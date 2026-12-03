import SwiftUI
import WebKit
import AppKit

@main
struct BeeDazzleApp: App {
    @StateObject private var model = HarnessModel()
    var body: some Scene {
        WindowGroup("BeeDazzle") {
            HarnessView(model: model).frame(minWidth: 980, minHeight: 680)
                .onAppear { NSApp.setActivationPolicy(.regular); NSApp.activate(ignoringOtherApps: true) }
        }.defaultSize(width: 1320, height: 860)
        .commands { CommandGroup(replacing: .newItem) {} }
    }
}

struct AgentInfo: Identifiable {
    var id: String { name }
    let name: String
    let installed: Bool
    let ready: Bool
}

@MainActor
final class HarnessModel: NSObject, ObservableObject, WKNavigationDelegate, WKUIDelegate {
    @Published var app = "notion"
    @Published var live = false
    @Published var prompt = ""
    @Published var status = "Starting your companion…"
    @Published var replies: [String: String] = [:]
    @Published var error = ""
    @Published var busy = false
    @Published var browserConnected = false
    @Published var agents: [AgentInfo] = []
    @Published var selectedAgent = "codex"
    @Published var pairing: [String: String]?
    @Published var locationText = "Local demo · No account needed"
    let world = WKContentWorld.world(name: "BeeDazzle")
    var views: [String: WKWebView] = [:]
    var worker: Process?
    var workerInput: FileHandle?
    var outputBuffer = Data()
    let resources: URL
    var key: String { "\(app):\(live ? "live" : "demo")" }
    var agentReady: Bool { agents.contains { $0.ready } }

    override init() {
        resources = Bundle.main.resourceURL!
        super.init()
        startWorker()
    }
    func send(_ message: [String: Any]) {
        guard let data = try? JSONSerialization.data(withJSONObject: message) else { return }
        do { try workerInput?.write(contentsOf: data + Data([10])) }
        catch { self.error = "The companion stopped. Close BeeDazzle and open it again." }
    }
    func startWorker() {
        let process = Process(), input = Pipe(), output = Pipe(), errors = Pipe()
        process.executableURL = resources.appendingPathComponent("node")
        process.arguments = [resources.appendingPathComponent("desktop/companion.mjs").path]
        process.standardInput = input; process.standardOutput = output; process.standardError = errors
        workerInput = input.fileHandleForWriting
        output.fileHandleForReading.readabilityHandler = { [weak self] handle in
            let data = handle.availableData
            guard !data.isEmpty else { handle.readabilityHandler = nil; return }
            Task { @MainActor in self?.receive(data) }
        }
        errors.fileHandleForReading.readabilityHandler = { [weak self] handle in
            let data = handle.availableData
            guard !data.isEmpty else { handle.readabilityHandler = nil; return }
            let text = String(data: data, encoding: .utf8) ?? "Companion error"
            Task { @MainActor in self?.error = String(text.suffix(1000)) }
        }
        process.terminationHandler = { [weak self] _ in Task { @MainActor in self?.status = "Companion stopped. Reopen BeeDazzle." } }
        do { try process.run(); worker = process }
        catch { self.error = "Could not start bundled runtime: \(error.localizedDescription)" }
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
                busy = m["busy"] as? Bool ?? false; browserConnected = m["browserConnected"] as? Bool ?? false
                status = busy ? "Your agent is working…" : agentReady ? "Your agent is ready" : "Sign in to Claude Code or Codex"
            case "pair": pairing = ["id": m["id"] as? String ?? "", "code": m["code"] as? String ?? "", "origin": m["origin"] as? String ?? ""]
            case "paired": pairing = nil
            case "reply": replies[m["target"] as? String ?? key] = m["text"] as? String ?? ""
            case "error": error = m["text"] as? String ?? "Something went wrong."
            case "native": handleNative(m)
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
        if target.hasSuffix(":live") {
            view.load(URLRequest(url: URL(string: name == "notion" ? "https://www.notion.so" : "https://discord.com/app")!))
        } else {
            var parts = URLComponents(url: resources.appendingPathComponent("desktop/web/demo.html"), resolvingAgainstBaseURL: false)!
            parts.queryItems = [URLQueryItem(name: "app", value: name)]
            view.loadFileURL(parts.url!, allowingReadAccessTo: resources.appendingPathComponent("desktop/web"))
        }
        return view
    }
    func keyFor(_ view: WKWebView) -> String? { views.first { $0.value === view }?.key }
    func allowed(_ view: WKWebView, target: String) -> Bool {
        guard let url = view.url else { return false }
        if target.hasSuffix(":demo") { return url.isFileURL && url.path == resources.appendingPathComponent("desktop/web/demo.html").path }
        guard url.scheme == "https", let host = url.host else { return false }
        let domains = target.hasPrefix("notion") ? ["notion.so", "notion.site", "notion.com"] : ["discord.com", "discordapp.com"]
        return domains.contains { host == $0 || host.hasSuffix("." + $0) }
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
        if target == key { locationText = target.hasSuffix(":demo") ? "Local demo · No account needed" : webView.url?.host ?? "Live account" }
        if allowed(webView, target: target) { send(["type":"loaded", "target":target]) }
    }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        if (error as NSError).code != NSURLErrorCancelled { self.error = "Page could not load: \(error.localizedDescription). The local demo is available offline." }
    }
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url else { decisionHandler(.cancel); return }
        if ["https", "http", "file", "about"].contains(url.scheme ?? "") { decisionHandler(.allow) }
        else { decisionHandler(.cancel); error = "This sign-in flow tried to open another app. Use email sign-in in the live view." }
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
    func ask() { let text = prompt.trimmingCharacters(in: .whitespacesAndNewlines); guard !text.isEmpty else { return }; error = ""; replies[key] = "Working on: \(text)"; send(["type":"ask", "target":key,"text":text]); prompt = "" }
    func action(_ type: String, name: String? = nil) { error = ""; var m: [String:Any] = ["type":type,"target":key]; if let name { m["name"] = name }; send(m) }
    func revealExtension() { NSWorkspace.shared.activateFileViewerSelecting([resources.appendingPathComponent("extension")]) }
    func installHelp() {
        revealExtension()
        if let chrome = NSWorkspace.shared.urlForApplication(withBundleIdentifier: "com.google.Chrome") {
            NSWorkspace.shared.open([URL(string:"chrome://extensions")!], withApplicationAt: chrome, configuration: NSWorkspace.OpenConfiguration())
        } else { error = "Install Chrome, then open chrome://extensions and load the extension folder shown in Finder." }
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
    let honey = Color(red:1,green:0.84,blue:0.22)
    var body: some View {
        HStack(spacing:0) {
            ScrollView {
                VStack(alignment:.leading,spacing:17) {
                    HStack { Text("B").font(.system(size:25,weight:.black)).foregroundStyle(.black).frame(width:36,height:36).background(honey,in:RoundedRectangle(cornerRadius:9)); Text("BeeDazzle").font(.title3.bold()) }
                    Text("Make it feel like you.").font(.system(size:28,design:.serif)).padding(.top,9)
                    Text("YOUR APP").font(.system(size:10,weight:.semibold)).foregroundStyle(.secondary)
                    Picker("App",selection:$model.app) { Text("Notion").tag("notion"); Text("Discord").tag("discord") }.pickerStyle(.segmented)
                    Picker("Workspace",selection:$model.live) { Text("Local demo").tag(false); Text("Live account").tag(true) }.pickerStyle(.segmented)
                    Text(model.live ? "Sign in normally. Your agent sees this view only when you ask for a change. Email sign-in works best; some OAuth providers block embedded browsers." : "Reconstructed, interactive frontends. Demo documents and messages stay on this Mac.").font(.caption).foregroundStyle(.secondary)
                    Divider()
                    HStack { Circle().fill(model.agentReady ? Color.green : Color.orange).frame(width:7,height:7); Text(model.status).font(.caption) }
                    Picker("Agent",selection:$model.selectedAgent) { ForEach(model.agents) { a in Text("\(a.name == "codex" ? "Codex" : "Claude Code") · \(a.ready ? "ready" : a.installed ? "sign in" : "not installed")").tag(a.name) } }.onChange(of:model.selectedAgent) { name in model.send(["type":"select-agent","name":name]) }
                    Button("Refresh agents") { model.send(["type":"agents"]) }.font(.caption)
                    if !model.agentReady {
                        Text("Use your existing subscription. Sign in through the agent's own app or CLI, then refresh here.").font(.caption).foregroundStyle(.secondary)
                        HStack { Link("Get Codex",destination:URL(string:"https://developers.openai.com/codex/quickstart")!); Link("Get Claude Code",destination:URL(string:"https://code.claude.com/docs/en/quickstart")!) }.font(.caption)
                    }
                    TextEditor(text:$model.prompt).font(.body).frame(height:90).padding(7).background(Color.primary.opacity(0.035)).clipShape(RoundedRectangle(cornerRadius:8)).overlay(RoundedRectangle(cornerRadius:8).stroke(Color.primary.opacity(0.12))).accessibilityLabel("Describe an interface change")
                    Text("Try: Turn the sidebar into a top navigation bar.").font(.caption2).foregroundStyle(.secondary)
                    Button(action:model.ask) { Text(model.busy ? "Working…" : "Change this app ↗").frame(maxWidth:.infinity).padding(.vertical,6) }.buttonStyle(.borderedProminent).tint(honey).foregroundStyle(.black).disabled(model.busy || !model.agentReady || model.prompt.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty)
                    HStack { Button("↶ Undo") { model.action("undo") }; Button("Restore original") { model.action("reset") }; if model.busy { Button("Stop") { model.send(["type":"cancel"]) } } }.font(.caption)
                    DisclosureGroup("Instant presets · no agent needed") {
                        VStack(alignment:.leading,spacing:8) {
                            Button("Focus mode") { model.action("preset",name:"focus") }
                            Button("Warm reading") { model.action("preset",name:"warm") }
                            if !model.live { Button("Reconstruct navigation") { model.action("preset",name:"reconstruct") } }
                        }.padding(.top,8)
                    }.font(.caption)
                    if let reply = model.replies[model.key], !reply.isEmpty { Text(reply).font(.caption).textSelection(.enabled).padding(12).background(Color.primary.opacity(0.04),in:RoundedRectangle(cornerRadius:8)) }
                    if !model.error.isEmpty { Text(model.error).font(.caption).foregroundStyle(.red).textSelection(.enabled); Button("Dismiss") { model.error = "" }.font(.caption) }
                    if let p = model.pairing {
                        VStack(alignment:.leading,spacing:9) {
                            Text("Connect your browser").bold(); Text(p["code"] ?? "").font(.system(size:29,weight:.medium,design:.monospaced)); Text("Approve only if this code matches the BeeDazzle extension.").font(.caption); Button("Allow this browser") { model.send(["type":"approve-pair","id":p["id"] ?? ""]) }.buttonStyle(.borderedProminent)
                        }.padding(12).background(honey.opacity(0.2),in:RoundedRectangle(cornerRadius:8))
                    }
                    Divider()
                    Text(model.browserConnected ? "Browser extension connected ✓" : "ALSO CHANGE WEBSITES").font(.caption).foregroundStyle(.secondary)
                    Button("Set up browser extension ↗") { model.installHelp() }.font(.caption)
                    Text("In Chrome: Developer mode → Load unpacked → choose the extension folder. Then click BeeDazzle → Connect.").font(.caption2).foregroundStyle(.secondary)
                }.padding(22)
            }.frame(width:310).background(Color(nsColor:.windowBackgroundColor))
            Divider()
            VStack(spacing:0) {
                HStack { Text(model.app == "notion" ? "Notion" : "Discord").font(.headline); Text(model.live ? "Live workspace" : "Reconstruction lab").font(.caption).foregroundStyle(.secondary); Spacer(); Button("Reload") { model.webView(for:model.key).reload() }.font(.caption) }.padding(.horizontal,20).padding(.vertical,12)
                Divider()
                HarnessWebView(model:model,target:model.key)
            }
        }
    }
}
