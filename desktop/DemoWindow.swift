import SwiftUI
import AppKit

// The local WebKit demo (desktop/web/demo.html): a Discord or Notion lookalike the agent can rebuild, with no
// account. It was a sheet of the old settings window; Settings → The bee beside your apps → open the local demo
// opens it now.
@MainActor
final class DemoWindow: NSObject, NSWindowDelegate {
    weak var model: HarnessModel?
    private var window: NSWindow?
    init(model: HarnessModel) { self.model = model }

    func show() {
        guard let model else { return }
        model.demo = true
        if window == nil {
            let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1000, height: 700), styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
            window.title = "BeeDazzle demo"
            window.contentMinSize = NSSize(width: 760, height: 520)
            window.contentView = NSHostingView(rootView: DemoView(model: model))
            window.isReleasedWhenClosed = false
            window.delegate = self
            window.center()
            self.window = window
        }
        window?.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }
    func windowWillClose(_ notification: Notification) { model?.demo = false }
}

struct DemoView: View {
    @ObservedObject var model: HarnessModel
    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Picker("App", selection: $model.app) { Text("Discord").tag("discord"); Text("Notion").tag("notion") }.pickerStyle(.segmented).frame(width: 200)
                Spacer()
                Button("Reconstruct navigation") { model.action("preset", name: "reconstruct") }
                Button("Undo") { model.action("undo") }
            }.padding(12)
            if !model.error.isEmpty { Text(model.error).font(.caption).foregroundStyle(.red).textSelection(.enabled).padding(.horizontal, 12).padding(.bottom, 8) }
            HarnessWebView(model: model, target: "\(model.app):demo")
        }
    }
}
