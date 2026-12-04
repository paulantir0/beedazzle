import AppKit
import ApplicationServices

enum AccessibilityAccess {
    static var granted: Bool { AXIsProcessTrusted() }
    static var appPath: String { Bundle.main.bundleURL.path }
    static var missingMessage: String {
        "macOS has not granted Accessibility to this running copy of BeeDazzle. In System Settings → Privacy & Security → Accessibility, remove the old BeeDazzle entry, add the app at \(appPath), and enable it. Then quit and reopen BeeDazzle. An enabled entry for an older build can remain in Settings."
    }
    static func snapshot() -> [String: Any] {
        let allowed = granted
        return ["granted": allowed, "app_path": appPath,
                "app_version": Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "unknown",
                "message": allowed ? "Accessibility is granted to this running copy of BeeDazzle." : missingMessage]
    }
    static func request() {
        _ = AXIsProcessTrustedWithOptions([kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true] as CFDictionary)
        NSWorkspace.shared.open(URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility")!)
    }
}
