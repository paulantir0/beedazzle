import AppKit

@main
struct GeometryTests {
    static func main() throws {
        let primary = CGRect(x: 0, y: 0, width: 1440, height: 900)
        let secondary = CGRect(x: -1920, y: -100, width: 1920, height: 1080)
        let quartz = CGRect(x: -1800, y: 50, width: 1300, height: 800)
        let window = DesktopGeometry.screenRect(quartz, primaryHeight: primary.height)
        precondition(window == CGRect(x: -1800, y: 50, width: 1300, height: 800))
        let toggle = DesktopGeometry.toggle(window: window, screen: secondary)
        precondition(secondary.contains(toggle) && toggle.maxX < 0)
        precondition(secondary.contains(DesktopGeometry.composer(toggle: toggle, screen: secondary)))
        for placement in ["top-left", "top-right", "bottom-left", "bottom-right"] {
            let panel = DesktopGeometry.panel(window: window, screen: secondary, size: CGSize(width: 340, height: 300), placement: placement)
            precondition(secondary.contains(panel))
        }
        let tiny = CGRect(x: 100, y: 200, width: 280, height: 400)
        let clamped = DesktopGeometry.clamp(CGRect(x: -900, y: 1000, width: 600, height: 700), to: tiny)
        precondition(clamped == tiny)
        let offscreen = CGRect(x: 2000, y: -300, width: 1600, height: 900)
        precondition(primary.contains(DesktopGeometry.toggle(window: offscreen, screen: primary)))
        print("Desktop geometry passed: multiple screens, coordinate conversion, offscreen windows, oversized panels.")
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString), app = folder.appendingPathComponent("Unfamiliar.app")
        defer { try? FileManager.default.removeItem(at: folder) }
        try FileManager.default.createDirectory(at: app.appendingPathComponent("Contents"), withIntermediateDirectories: true)
        let info: [String: Any] = ["CFBundleIdentifier": "dev.unfamiliar.Editor", "CFBundleName": "Unfamiliar", "CFBundlePackageType": "APPL", "CFBundleVersion": "1"]
        try PropertyListSerialization.data(fromPropertyList: info, format: .xml, options: 0).write(to: app.appendingPathComponent("Contents/Info.plist"))
        let spec = InstalledAppSpec(name: "Unfamiliar", bundleID: "dev.unfamiliar.Editor")
        precondition(!spec.isElectron(app))
        try FileManager.default.createDirectory(at: app.appendingPathComponent("Contents/Frameworks/Electron Framework.framework"), withIntermediateDirectories: true)
        precondition(spec.isElectron(app))
        precondition(!InstalledAppSpec(name: "Wrong", bundleID: "dev.other.App").isElectron(app))
        precondition(InstalledAppSpec.resolve("mac:../../secret") == nil)
        print("Runtime detection passed on a new bundle without an app-specific adapter.")
    }
}
