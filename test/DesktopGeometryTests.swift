import AppKit

@main
struct GeometryTests {
    @MainActor static func main() throws {
        let primary = CGRect(x: 0, y: 0, width: 1440, height: 900)
        let secondary = CGRect(x: -1920, y: -100, width: 1920, height: 1080)
        let quartz = CGRect(x: -1800, y: 50, width: 1300, height: 800)
        let window = DesktopGeometry.screenRect(quartz, primaryHeight: primary.height)
        precondition(window == CGRect(x: -1800, y: 50, width: 1300, height: 800))
        // The floating bee: at the right edge of the main screen, centred, until it is put somewhere else.
        let screens = [primary, secondary]
        let start = DesktopGeometry.bee(saved: nil, screens: screens)
        precondition(start.size == DesktopGeometry.beeSize && start.maxX == primary.maxX - 6 && start.midY == primary.midY)
        // Put on a screen, it stays exactly there; off every screen, it comes back 6 pt inside the nearest one.
        precondition(DesktopGeometry.bee(saved: CGPoint(x: -1500, y: 300), screens: screens).origin == CGPoint(x: -1500, y: 300))
        precondition(DesktopGeometry.bee(saved: CGPoint(x: 5000, y: 450), screens: screens) == CGRect(x: primary.maxX - 70, y: 450, width: 64, height: 64))
        precondition(DesktopGeometry.bee(saved: CGPoint(x: -2600, y: -900), screens: screens).origin == CGPoint(x: secondary.minX + 6, y: secondary.minY + 6))
        let edge = DesktopGeometry.bee(saved: CGPoint(x: -20, y: 400), screens: screens)
        precondition(primary.insetBy(dx: 6, dy: 6).contains(edge) && edge.minX == 6, "a bee mostly on the main screen stays on it")
        // Its box: to the left when there is room, else to the right; centred on the bee; inside the bee's screen.
        let composer = DesktopGeometry.box(bee: start, screen: primary)
        precondition(primary.insetBy(dx: 8, dy: 8).contains(composer) && composer.size == DesktopGeometry.boxSize)
        precondition(composer.maxX <= start.minX + DesktopGeometry.beeMargin && composer.midY == start.midY)
        let leftBee = DesktopGeometry.bee(saved: CGPoint(x: 20, y: 300), screens: screens)
        let rightBox = DesktopGeometry.box(bee: leftBee, screen: primary)
        precondition(rightBox.minX >= leftBee.maxX - DesktopGeometry.beeMargin && primary.contains(rightBox) && rightBox.midY == leftBee.midY)
        let lowBee = DesktopGeometry.bee(saved: CGPoint(x: -900, y: -95), screens: screens)
        let lowBox = DesktopGeometry.box(bee: lowBee, screen: DesktopGeometry.nearest(lowBee, screens: screens))
        precondition(secondary.insetBy(dx: 8, dy: 8).contains(lowBox) && lowBox.maxX <= lowBee.minX + DesktopGeometry.beeMargin, "near the bottom it slides up, still beside the bee")
        precondition(DesktopGeometry.nearest(CGRect(x: 3000, y: 100, width: 64, height: 64), screens: screens) == primary)
        // The spot is kept per screen setup, whatever order macOS lists the screens in.
        let spotSuite = "app.beedazzle.test.spots." + UUID().uuidString
        let spotPrefs = UserDefaults(suiteName: spotSuite)!
        defer { spotPrefs.removePersistentDomain(forName: spotSuite) }
        let spots = BeeSpots(defaults: spotPrefs)
        precondition(spots.spot(screens) == nil)
        spots.save(CGPoint(x: -1500, y: 300.5), screens)
        spots.save(CGPoint(x: 100, y: 200), [primary])
        precondition(spots.spot([secondary, primary]) == CGPoint(x: -1500, y: 300.5) && spots.spot([primary]) == CGPoint(x: 100, y: 200))
        precondition(BeeSpots(defaults: UserDefaults(suiteName: spotSuite)!).spot(screens) == CGPoint(x: -1500, y: 300.5))
        spots.save(CGPoint(x: 120, y: 220), [primary])
        precondition(spots.spot([primary]) == CGPoint(x: 120, y: 220) && spots.spot(screens) == CGPoint(x: -1500, y: 300.5), "a spot moved again replaces its setup's")
        for i in 1...BeeSpots.kept { spots.save(CGPoint(x: i, y: i), [CGRect(x: 0, y: 0, width: 1000 + i, height: 800)]) }
        precondition(spots.spot(screens) == nil && spots.spot([CGRect(x: 0, y: 0, width: 1001, height: 800)]) == CGPoint(x: 1, y: 1), "only the newest setups are kept")
        print("Floating bee passed: its first spot, a spot kept, brought back onto a screen, its box beside it, spots per screen setup.")
        // A raised GLFW full-screen window must remain a target, and its prompt
        // must be stacked above it and remain on the same display.
        let gameLevel = NSWindow.Level.mainMenu.rawValue + 1
        precondition(DesktopGeometry.requestPanelLevel.rawValue > gameLevel)
        precondition(DesktopGeometry.requestPanelLevel.rawValue < NSWindow.Level.popUpMenu.rawValue)
        // Verify the actual configured AppKit objects: isFloatingPanel can
        // silently reset an explicitly assigned window level to .floating.
        _ = NSApplication.shared
        for style: NSWindow.StyleMask in [[.borderless], [.borderless, .nonactivatingPanel]] {
            let panel = NSPanel(contentRect: composer, styleMask: style, backing: .buffered, defer: false)
            DesktopGeometry.configureRequestPanel(panel)
            precondition(panel.level.rawValue > gameLevel, "Configured panel must stay above the full-screen game")
            precondition(panel.level.rawValue < NSWindow.Level.popUpMenu.rawValue)
            precondition(panel.isFloatingPanel && !panel.hidesOnDeactivate)
            precondition(panel.collectionBehavior.contains(.canJoinAllApplications))
            precondition(panel.styleMask.contains(.nonactivatingPanel) == style.contains(.nonactivatingPanel))
        }
        print("Actual AppKit panels stay above full-screen game windows after configuration.")
        func windowInfo(_ rect: CGRect, layer: Int, alpha: Double = 1) -> [String: Any] {
            [kCGWindowBounds as String: rect.dictionaryRepresentation, kCGWindowLayer as String: layer, kCGWindowAlpha as String: alpha]
        }
        precondition(RunningApps.isTargetWindow(windowInfo(primary, layer: gameLevel), screens: [primary, secondary]))
        precondition(RunningApps.isTargetWindow(windowInfo(secondary, layer: gameLevel), screens: [primary, secondary]))
        precondition(RunningApps.isTargetWindow(windowInfo(window, layer: 0), screens: [primary, secondary]))
        precondition(!RunningApps.isTargetWindow(windowInfo(CGRect(x: 30, y: 10, width: 250, height: 100), layer: gameLevel), screens: [primary]))
        precondition(!RunningApps.isTargetWindow(windowInfo(primary, layer: gameLevel, alpha: 0), screens: [primary]))
        precondition(!RunningApps.isTargetWindow(windowInfo(primary, layer: -1), screens: [primary]))
        precondition(!RunningApps.isTargetWindow(windowInfo(primary, layer: NSWindow.Level.popUpMenu.rawValue), screens: [primary]))
        // The Dock and the rest of macOS's own screen furniture are never in the box's list.
        if let dock = NSRunningApplication.runningApplications(withBundleIdentifier: "com.apple.dock").first { precondition(RunningApps.target(dock) == nil) }
        for placement in ["top-left", "top-right", "bottom-left", "bottom-right"] {
            let panel = DesktopGeometry.panel(window: window, screen: secondary, size: CGSize(width: 340, height: 300), placement: placement)
            precondition(secondary.contains(panel))
        }
        let tiny = CGRect(x: 100, y: 200, width: 280, height: 400)
        let clamped = DesktopGeometry.clamp(CGRect(x: -900, y: 1000, width: 600, height: 700), to: tiny)
        precondition(clamped == tiny)
        let offscreen = CGRect(x: 2000, y: -300, width: 1600, height: 900)
        let surface = DesktopGeometry.surface(region: window, window: window, screen: secondary)!
        precondition(surface.maxY == window.maxY - 32 && surface.minX == window.minX)
        precondition(DesktopGeometry.surface(region: offscreen, window: window, screen: secondary) == nil)
        let region: [String: Any] = ["id": "temporary", "identifier": "sidebar", "parent": "toolbar", "frame": ["x": -1800.0, "y": 100.0, "width": 240.0, "height": 500.0]]
        let rows: [[String: Any]] = [["id": "toolbar", "title": "Toolbar"], region]
        let locator: [String: Any] = ["identifier": "sidebar", "ancestor": ["title": "Toolbar"]]
        let resolvedRegion = try NativeSurface.resolve(rows, truncated: false, locator: locator)
        precondition(resolvedRegion == CGRect(x: -1800, y: 100, width: 240, height: 500))
        for (tree, truncated) in [(rows, true), (rows + [region], false), ([[String: Any]](), false), ([region.merging(["protected": true]) { _, new in new }], false)] {
            do { _ = try NativeSurface.resolve(tree, truncated: truncated, locator: locator); fatalError("Invalid native region was accepted") } catch { }
        }
        print("Desktop geometry passed: multiple screens, coordinate conversion, offscreen windows, oversized panels.")
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString), app = folder.appendingPathComponent("Unfamiliar.app")
        defer { try? FileManager.default.removeItem(at: folder) }
        try FileManager.default.createDirectory(at: app.appendingPathComponent("Contents"), withIntermediateDirectories: true)
        let info: [String: Any] = ["CFBundleIdentifier": "dev.unfamiliar.Editor", "CFBundleName": "Unfamiliar", "CFBundlePackageType": "APPL", "CFBundleVersion": "1"]
        try PropertyListSerialization.data(fromPropertyList: info, format: .xml, options: 0).write(to: app.appendingPathComponent("Contents/Info.plist"))
        let spec = InstalledAppSpec(name: "Unfamiliar", bundleID: "dev.unfamiliar.Editor")
        precondition(spec.renderer(app) == nil)
        try FileManager.default.createDirectory(at: app.appendingPathComponent("Contents/Frameworks/Electron Framework.framework"), withIntermediateDirectories: true)
        precondition(spec.renderer(app) == "electron")
        precondition(InstalledAppSpec(name: "Wrong", bundleID: "dev.other.App").renderer(app) == nil)
        try FileManager.default.removeItem(at: app.appendingPathComponent("Contents/Frameworks/Electron Framework.framework"))
        try FileManager.default.createDirectory(at: app.appendingPathComponent("Contents/Frameworks/Chromium Embedded Framework.framework"), withIntermediateDirectories: true)
        precondition(spec.renderer(app) == "cef")
        let suite = "app.beedazzle.test." + UUID().uuidString
        let prefs = UserDefaults(suiteName: suite)!
        defer { prefs.removePersistentDomain(forName: suite) }
        let guide = BrowserSetupPrompt(defaults: prefs)
        let safariApp = SideTarget(bundle: "com.apple.Safari", name: "Safari", pid: 33)
        let chromeApp = SideTarget(bundle: "com.google.Chrome", name: "Google Chrome", pid: 34)
        let otherApp = SideTarget(bundle: "com.apple.Notes", name: "Notes", pid: 35)
        let bee = DesktopGeometry.bee(saved: nil, screens: [primary])
        func show(_ app: SideTarget, _ time: TimeInterval) {
            guide.update(app, bee: bee, screen: primary, now: time)
        }
        show(safariApp, 0)
        show(otherApp, 0.3)
        show(otherApp, 2)
        precondition(guide.panel == nil)
        show(safariApp, 3)
        precondition(guide.panel == nil)
        show(safariApp, 4)
        let first = guide.panel!
        precondition(first.isVisible && !first.isKeyWindow && first.styleMask.contains(.nonactivatingPanel))
        precondition(primary.contains(first.frame) && first.frame.height > 200 && first.frame.maxX < bee.minX)
        show(safariApp, 5)
        precondition(guide.panel === first)
        show(chromeApp, 6)
        precondition(!first.isVisible && guide.panel == nil)
        show(chromeApp, 7)
        precondition(guide.panel?.title.contains("Chrome") == true)
        guide.dismiss()
        show(chromeApp, 8)
        show(chromeApp, 9)
        precondition(guide.panel == nil)
        let restarted = BrowserSetupPrompt(defaults: UserDefaults(suiteName: suite)!)
        for app in [safariApp, chromeApp] {
            restarted.update(app, bee: bee, screen: primary, now: 12)
            restarted.update(app, bee: bee, screen: primary, now: 14)
            precondition(restarted.panel == nil)
        }
        let preview = SideTarget(bundle: "com.apple.SafariTechnologyPreview", name: "Safari Technology Preview", pid: 36)
        restarted.didShow(preview)
        restarted.update(preview, bee: bee, screen: primary, now: 15)
        restarted.update(preview, bee: bee, screen: primary, now: 17)
        precondition(restarted.panel == nil)
        print("Browser setup passed: no focus change, transient switches, one guide per browser, dismissal, relaunch and manual help.")
        precondition(BrowserSupport.kind("com.apple.Safari") == "safari")
        precondition(BrowserSupport.kind("com.google.Chrome") == "chrome")
        precondition(BrowserSupport.kind("com.apple.Notes") == nil)
        precondition(BrowserSupport.kind("com.apple.SafariTechnologyPreview") == "safari")
        precondition(BrowserSupport.origin("https://EXAMPLE.com:443/news?q=private#details") == "https://example.com")
        precondition(BrowserSupport.origin("http://[::1]:8000/path") == "http://[::1]:8000")
        for url in ["chrome://settings", "about:blank", "file:///home", "https://user:pass@sample.org", "https://chromewebstore.google.com/"] {
            precondition(BrowserSupport.origin(url) == nil)
        }
        let tab = NSAppleEventDescriptor(int32: 7)
        let safari = try BrowserEvents.event("sfridojs", pid: 1, tab: tab, script: "test")
        let chrome = try BrowserEvents.event("CrSuExJa", pid: 1, tab: tab, script: "test")
        precondition(safari.paramDescriptor(forKeyword: 0x2d2d2d2d)?.stringValue == "test")
        precondition(safari.paramDescriptor(forKeyword: 0x64636e6d)?.int32Value == 7)
        precondition(chrome.paramDescriptor(forKeyword: 0x2d2d2d2d)?.int32Value == 7)
        precondition(chrome.paramDescriptor(forKeyword: 0x4a765363)?.stringValue == "test")
        precondition(InstalledAppSpec.resolve("mac:../../secret") == nil)
        let bundle = Bundle(url: app)!
        let identity: [String: Any] = ["bundleID": "dev.unfamiliar.Editor", "version": "unknown", "build": "1", "path": app.path]
        precondition(NativeSurface.identityMatches(identity, bundle: bundle))
        precondition(!NativeSurface.identityMatches(identity.merging(["build": "2"]) { _, new in new }, bundle: bundle))
        print("Runtime detection passed on a new bundle without an app-specific adapter.")
    }
}
