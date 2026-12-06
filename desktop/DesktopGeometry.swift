import AppKit

enum DesktopGeometry {
    // GLFW full-screen windows use mainMenu + 1 (the status-bar level).
    // Keep the composer above them, but below native popup menus.
    static let requestPanelLevel = NSWindow.Level(rawValue: NSWindow.Level.statusBar.rawValue + 1)
    static func configureRequestPanel(_ panel: NSPanel) {
        // AppKit resets level to .floating when this flag changes. Set our
        // game-overlay level last so it survives the panel configuration.
        panel.isFloatingPanel = true
        panel.hidesOnDeactivate = false
        panel.collectionBehavior = [.canJoinAllSpaces, .canJoinAllApplications, .fullScreenAuxiliary, .ignoresCycle]
        panel.level = requestPanelLevel
    }
    static func screenRect(_ quartz: CGRect, primaryHeight: CGFloat) -> CGRect {
        CGRect(x: quartz.minX, y: primaryHeight - quartz.maxY, width: quartz.width, height: quartz.height)
    }
    static func clamp(_ rect: CGRect, to visible: CGRect) -> CGRect {
        let width = min(rect.width, visible.width), height = min(rect.height, visible.height)
        return CGRect(x: max(visible.minX, min(rect.minX, visible.maxX - width)), y: max(visible.minY, min(rect.minY, visible.maxY - height)), width: width, height: height)
    }
    static func toggle(window: CGRect, screen: CGRect) -> CGRect {
        clamp(CGRect(x: window.maxX - 50, y: window.midY - 28, width: 42, height: 56), to: screen.insetBy(dx: 6, dy: 6))
    }
    static func composer(toggle: CGRect, window: CGRect, screen: CGRect) -> CGRect {
        let visibleWindow = window.intersection(screen).insetBy(dx: 8, dy: 8)
        let bounds = !visibleWindow.isNull && visibleWindow.width >= 370 && visibleWindow.height >= 480 ? visibleWindow : screen.insetBy(dx: 8, dy: 8)
        return clamp(CGRect(x: toggle.minX - 380, y: toggle.midY - 240, width: 370, height: 480), to: bounds)
    }
    static func panel(window: CGRect, screen: CGRect, size: CGSize, placement: String) -> CGRect {
        let x = placement.hasSuffix("left") ? window.minX + 12 : window.maxX - size.width - 64
        let y = placement.hasPrefix("top") ? window.maxY - size.height - 48 : window.minY + 16
        return clamp(CGRect(origin: CGPoint(x: x, y: y), size: size), to: screen.insetBy(dx: 8, dy: 8))
    }
    static func surface(region: CGRect, window: CGRect, screen: CGRect) -> CGRect? {
        // Leave native title/window controls available; never move an overlay
        // elsewhere on screen when its actual region is off-screen.
        let content = CGRect(x: window.minX, y: window.minY, width: window.width, height: max(0, window.height - 32))
        let result = region.intersection(content).intersection(screen)
        guard !result.isNull, result.width >= 20, result.height >= 20 else { return nil }
        return result
    }
}
