import AppKit


struct SideTarget: Equatable {
    let bundle: String, name: String, pid: pid_t
    var electron = false
    var java = false
    var isBrowser: Bool { BrowserSupport.kind(bundle) != nil }
    var macID: String { "mac:" + bundle }
    var adapter: String? { InstalledAppSpec.apps.first { $0.value.bundleID == bundle }?.key }
    var frontendApp: String? { adapter ?? (electron ? macID : nil) }
}

// Window ownership, not an allowlist or a bundle identifier, defines a target.
// Java/SDL applications often have no bundle ID and are accessory applications.
enum RunningApps {
    static func windows(onScreenOnly: Bool = true) -> [[String: Any]] {
        (CGWindowListCopyWindowInfo(onScreenOnly ? [.optionOnScreenOnly, .excludeDesktopElements] : [.optionAll, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []).filter {
            guard ($0[kCGWindowLayer as String] as? Int) == 0,
                  let bounds = $0[kCGWindowBounds as String] as? NSDictionary,
                  let rect = CGRect(dictionaryRepresentation: bounds) else { return false }
            return rect.width >= 80 && rect.height >= 60 && ($0[kCGWindowAlpha as String] as? Double ?? 1) > 0
        }
    }
    static func identifier(_ app: NSRunningApplication) -> String {
        if !isJava(app), let bundle = app.bundleIdentifier, !bundle.isEmpty { return bundle }
        // Unbundled processes have session identities: never reuse a PID after exit.
        return "process.\(app.processIdentifier).\((try? ProcessIdentity.startTime(app.processIdentifier)) ?? 0)"
    }
    static func resolve(_ id: String) -> NSRunningApplication? {
        NSWorkspace.shared.runningApplications.first { !$0.isTerminated && identifier($0) == id }
    }
    static func targets() -> [SideTarget] {
        let visible = windows(onScreenOnly: false)
        let pids = Set(visible.compactMap { $0[kCGWindowOwnerPID as String] as? Int })
        return NSWorkspace.shared.runningApplications.compactMap { app in
            guard app.processIdentifier != ProcessInfo.processInfo.processIdentifier, !app.isTerminated,
                  pids.contains(Int(app.processIdentifier)) else { return nil }
            return target(app, windows: visible)
        }.sorted { $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending }
    }
    static func target(_ app: NSRunningApplication, windows: [[String: Any]]? = nil) -> SideTarget? {
        guard !app.isTerminated, app.processIdentifier != ProcessInfo.processInfo.processIdentifier else { return nil }
        let window = (windows ?? self.windows()).first { ($0[kCGWindowOwnerPID as String] as? Int) == Int(app.processIdentifier) }
        guard window != nil else { return nil }
        let id = identifier(app)
        let renderer = app.bundleURL.flatMap { InstalledAppSpec.resolve("mac:" + id)?.renderer($0) }
        let title = window?[kCGWindowName as String] as? String ?? ""
        var name = app.localizedName ?? window?[kCGWindowOwnerName as String] as? String ?? "App"
        if isJava(app), title.lowercased().contains("minecraft") { name = "Minecraft" }
        return SideTarget(bundle: id, name: name, pid: app.processIdentifier, electron: renderer != nil, java: isJava(app))
    }
    static func isJava(_ app: NSRunningApplication) -> Bool {
        ["java", "javaw"].contains(app.executableURL?.lastPathComponent.lowercased() ?? "")
    }
    static func metadata(_ id: String) throws -> [String: Any] {
        guard let app = resolve(id) else { throw InstalledAppHost.failure("This app closed. Choose its new window in BeeDazzle.") }
        let process = try ProcessIdentity.read(app.processIdentifier)
        if id.hasPrefix("process."), id != "process.\(process.pid).\(process.startedAt)" { throw InstalledAppHost.failure("This process restarted. Choose its new window in BeeDazzle.") }
        guard !app.isTerminated, app.executableURL?.resolvingSymlinksInPath().path == process.executable else { throw InstalledAppHost.failure("The selected executable changed. Choose the app again.") }
        let bundle = app.bundleURL.flatMap { Bundle(url: $0) }
        let runtime = isJava(app) ? "jvm" : app.bundleURL.flatMap { InstalledAppSpec.resolve("mac:" + id)?.renderer($0) } ?? "native"
        return ["bundleID": id, "name": target(app)?.name ?? app.localizedName ?? id,
                "path": app.bundleURL?.path ?? process.executable, "executable": process.executable,
                "version": bundle?.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "unknown",
                "build": bundle?.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "unknown",
                "runtime": runtime, "pid": Int(app.processIdentifier),
                "startedAt": process.startedAt, "processIdentitySource": "kernel",
                "accessibility": AccessibilityAccess.granted, "accessibilityClient": AccessibilityAccess.snapshot()]
    }
}
