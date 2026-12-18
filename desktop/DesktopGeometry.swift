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
    // The floating bee (FloatingBee.swift): a 64×64 panel, its 48×48 tile 8 pt inside, so its shadow and hide badge fit.
    static let beeSize = CGSize(width: 64, height: 64)
    static let beeMargin: CGFloat = 8
    // In the bee's panel, from its top left: the tile, and the hide badge on the tile's top right corner.
    static let beeTile = CGRect(x: 8, y: 8, width: 48, height: 48)
    static let beeBadge = CGRect(x: 44, y: 2, width: 18, height: 18)
    static let boxSize = CGSize(width: 370, height: 480)
    // Where the bee is, from a spot it was put at (`saved`, the panel's origin) and the screens' visible frames, the
    // main screen first. With no spot, at the right edge of the main screen, centred. A spot is kept as it is while it
    // is on a screen; otherwise it comes back onto the nearest one. Either way 6 pt inside the screen's visible frame.
    static func bee(saved: CGPoint?, screens: [CGRect]) -> CGRect {
        guard let main = screens.first else { return CGRect(origin: saved ?? .zero, size: beeSize) }
        guard let saved else {
            return clamp(CGRect(x: main.maxX - 6 - beeSize.width, y: main.midY - beeSize.height / 2, width: beeSize.width, height: beeSize.height), to: main.insetBy(dx: 6, dy: 6))
        }
        let rect = CGRect(origin: saved, size: beeSize)
        return clamp(rect, to: nearest(rect, screens: screens).insetBy(dx: 6, dy: 6))
    }
    // The screen a rectangle is mostly on, or the nearest one when it is on none.
    static func nearest(_ rect: CGRect, screens: [CGRect]) -> CGRect {
        func area(_ screen: CGRect) -> CGFloat { let part = screen.intersection(rect); return part.isNull ? 0 : part.width * part.height }
        func distance(_ screen: CGRect) -> CGFloat {
            hypot(max(screen.minX - rect.midX, 0, rect.midX - screen.maxX), max(screen.minY - rect.midY, 0, rect.midY - screen.maxY))
        }
        if let on = screens.max(by: { area($0) < area($1) }), area(on) > 0 { return on }
        return screens.min { distance($0) < distance($1) } ?? rect
    }
    // The bee's box (370×480) beside the bee, on the bee's screen.
    static func box(bee: CGRect, screen: CGRect) -> CGRect {
        beside(bee, size: boxSize, screen: screen)
    }
    // A panel next to the bee's tile: to its left when there is room, else to its right, centred on it, kept 8 pt
    // inside the screen's visible frame.
    static func beside(_ bee: CGRect, size: CGSize, screen: CGRect, gap: CGFloat = 8) -> CGRect {
        let tile = bee.insetBy(dx: beeMargin, dy: beeMargin), bounds = screen.insetBy(dx: 8, dy: 8)
        let left = tile.minX - gap - size.width
        let x = left >= bounds.minX ? left : tile.maxX + gap
        return clamp(CGRect(x: x, y: tile.midY - size.height / 2, width: size.width, height: size.height), to: bounds)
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

// Where the floating bee was put, for each screen setup (the screens' frames, sorted), so a laptop on its own and the
// same laptop with a monitor each keep their own spot, across restarts. The newest 12 setups are kept.
struct BeeSpots {
    static let key = "beeSpots", kept = 12
    let defaults: UserDefaults
    static func setup(_ screens: [CGRect]) -> String {
        screens.map { "\(Int($0.minX)),\(Int($0.minY)),\(Int($0.width)),\(Int($0.height))" }.sorted().joined(separator: ";")
    }
    // Each spot is "<x> <y> <setup>", the newest first.
    private func entries() -> [[String]] {
        (defaults.stringArray(forKey: Self.key) ?? []).map { $0.split(separator: " ", maxSplits: 2).map(String.init) }.filter { $0.count == 3 }
    }
    func spot(_ screens: [CGRect]) -> CGPoint? {
        let setup = Self.setup(screens)
        guard let entry = entries().first(where: { $0[2] == setup }), let x = Double(entry[0]), let y = Double(entry[1]), x.isFinite, y.isFinite else { return nil }
        return CGPoint(x: x, y: y)
    }
    func save(_ origin: CGPoint, _ screens: [CGRect]) {
        let setup = Self.setup(screens)
        let others = entries().filter { $0[2] != setup }.map { $0.joined(separator: " ") }
        defaults.set(Array((["\(Double(origin.x)) \(Double(origin.y)) \(setup)"] + others).prefix(Self.kept)), forKey: Self.key)
    }
}
