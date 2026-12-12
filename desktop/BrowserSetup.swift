import AppKit
import SwiftUI

/// Driven only by the foreground window tracker. The guide needs neither
/// Automation permission nor the address of the page the user is viewing.
@MainActor
final class BrowserSetupPrompt {
    private let defaults: UserDefaults
    private var candidate: SideTarget?
    private var showAfter: TimeInterval?
    private(set) var panel: NSPanel?

    init(defaults: UserDefaults = .standard) { self.defaults = defaults }

    private func key(_ target: SideTarget) -> String { "browserSetupShown." + target.bundle }

    func dismiss() {
        panel?.orderOut(nil)
        panel = nil
        showAfter = nil
        candidate = nil
    }

    func didShow(_ target: SideTarget) {
        defaults.set(true, forKey: key(target))
    }

    func update(_ target: SideTarget, toggle: CGRect, screen: CGRect,
                now: TimeInterval = ProcessInfo.processInfo.systemUptime) {
        guard target.isBrowser else { dismiss(); return }
        if candidate != target {
            dismiss()
            candidate = target
            // Don't use up the introduction while cycling through applications.
            if !defaults.bool(forKey: key(target)) { showAfter = now + 0.6 }
        }
        if let showAfter, now >= showAfter {
            let guide = BrowserSetupGuide(target: target) { [weak self] in self?.dismiss() }
            let view = NSHostingView(rootView: guide)
            let popup = NSPanel(contentRect: CGRect(origin: .zero, size: view.fittingSize),
                                styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
            DesktopGeometry.configureRequestPanel(popup)
            popup.becomesKeyOnlyIfNeeded = true
            popup.isReleasedWhenClosed = false
            popup.isOpaque = false
            popup.backgroundColor = .clear
            popup.hasShadow = true
            popup.contentView = view
            popup.title = "Set up \(target.name) with BeeDazzle"
            panel = popup
        }
        guard let panel else { return }
        let size = panel.frame.size
        let rect = CGRect(x: toggle.minX - size.width - 10, y: toggle.midY - size.height / 2,
                          width: size.width, height: size.height)
        let frame = DesktopGeometry.clamp(rect, to: screen.insetBy(dx: 8, dy: 8))
        if frame != panel.frame { panel.setFrame(frame, display: true) }
        if showAfter != nil {
            panel.orderFrontRegardless()
            if panel.isVisible {
                didShow(target)
                showAfter = nil
            } else { dismiss() }
        }
    }
}

/// The same steps appear on first use and under the bee's Setup button.
struct BrowserSetupGuide: View {
    let target: SideTarget
    let dismiss: () -> Void
    private let honey = Color(red: 1, green: 0.843, blue: 0.224)

    private func step(_ number: Int, _ text: LocalizedStringKey) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            Text(String(number)).font(.caption.bold()).foregroundStyle(.black)
                .frame(width: 20, height: 20).background(honey, in: Circle())
            Text(text).fixedSize(horizontal: false, vertical: true)
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 13) {
            HStack(spacing: 10) {
                BeeDazzleLogo(size: 36)
                VStack(alignment: .leading, spacing: 2) {
                    Text("Set up \(target.name)").font(.system(size: 18, weight: .semibold, design: .serif))
                    Text("Style websites without an extension.").font(.callout).foregroundStyle(.secondary)
                }
                Spacer()
                Button(action: dismiss) { Image(systemName: "xmark").frame(width: 22, height: 22) }
                    .buttonStyle(.plain).accessibilityLabel("Dismiss setup")
            }
            if BrowserSupport.kind(target.bundle) == "safari" {
                step(1, "In **Safari → Settings → Advanced**, turn on **Show features for web developers**.")
                step(2, "In **Settings → Developer**, turn on **Allow JavaScript from Apple Events**.")
            } else {
                step(1, "In Chrome’s menu bar, open **View → Developer**.")
                step(2, "Turn on **Allow JavaScript from Apple Events**.")
            }
            step(3, "On a website, click the bee and ask for a change. When macOS asks, allow BeeDazzle to control \(target.name).")
            Text("Apps with Automation access can run scripts on pages. Only allow apps you trust.")
                .font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            Divider()
            HStack {
                Text("Reopen from the bee → **Setup**.").font(.caption)
                Spacer()
                Button(action: dismiss) {
                    Text("Got it").fontWeight(.semibold).foregroundStyle(.black)
                        .padding(.horizontal, 16).padding(.vertical, 7)
                        .background(honey, in: RoundedRectangle(cornerRadius: 7))
                }.buttonStyle(.plain)
            }
        }
        .padding(18).frame(width: 358).fixedSize(horizontal: false, vertical: true)
        .background(Color(nsColor: .windowBackgroundColor), in: RoundedRectangle(cornerRadius: 16))
        .overlay(RoundedRectangle(cornerRadius: 16).stroke(Color.primary.opacity(0.12)))
    }
}
