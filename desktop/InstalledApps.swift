import AppKit
import ApplicationServices

struct InstalledAppSpec {
    let name: String
    let bundleID: String
    static let apps = ["discord": InstalledAppSpec(name: "Discord", bundleID: "com.hnc.Discord"), "notion": InstalledAppSpec(name: "Notion", bundleID: "notion.id")]
    static func resolve(_ app: String) -> InstalledAppSpec? {
        if let known = apps[app] { return known }
        guard app.hasPrefix("mac:"), app.range(of: "^mac:[A-Za-z0-9][A-Za-z0-9.-]{1,240}$", options: .regularExpression) != nil else { return nil }
        let bundle = String(app.dropFirst(4))
        let running = NSRunningApplication.runningApplications(withBundleIdentifier: bundle).first { !$0.isTerminated && $0.activationPolicy == .regular }
        return InstalledAppSpec(name: running?.localizedName ?? bundle, bundleID: bundle)
    }

    func renderer(_ url: URL) -> String? {
        guard Bundle(url: url)?.bundleIdentifier == bundleID else { return nil }
        if FileManager.default.fileExists(atPath: url.appendingPathComponent("Contents/Frameworks/Electron Framework.framework").path) { return "electron" }
        if rendererBundles(url).contains(where: { FileManager.default.fileExists(atPath: $0.appendingPathComponent("Contents/Frameworks/Chromium Embedded Framework.framework").path) }) { return "cef" }
        return nil
    }
    func rendererBundles(_ url: URL) -> [URL] {
        var bundles = [url]
        // Minecraft's signed launcher loads its CEF frontend from its updater bundle.
        if bundleID == "com.mojang.minecraftlauncher" {
            bundles.append(FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Application Support/minecraft/launcher/launcher.bundle"))
        }
        return bundles
    }
    func resources(_ url: URL) -> String {
        let frontend = rendererBundles(url).first { FileManager.default.fileExists(atPath: $0.appendingPathComponent("Contents/Frameworks/Chromium Embedded Framework.framework").path) } ?? url
        return frontend.appendingPathComponent("Contents/Resources").path + "/"
    }
    func running() -> NSRunningApplication? {
        NSRunningApplication.runningApplications(withBundleIdentifier: bundleID).first { app in
            !app.isTerminated && app.bundleURL.flatMap(renderer) != nil
        }
    }
    func installedURL() -> URL? {
        if let url = running()?.bundleURL { return url }
        let home = FileManager.default.homeDirectoryForCurrentUser
        let candidates = [NSWorkspace.shared.urlForApplication(withBundleIdentifier: bundleID), URL(fileURLWithPath: "/Applications/\(name).app"), home.appendingPathComponent("Applications/\(name).app")].compactMap { $0 }
        if let url = candidates.first(where: { renderer($0) != nil }) { return url }
        // Recent Discord installs keep a small launcher in /Applications and the
        // signed Electron bundle in their versioned updater directory.
        if name == "Discord" {
            let folder = home.appendingPathComponent("Library/Application Support/discord")
            let versions = ((try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)) ?? [])
                .filter { $0.lastPathComponent.hasPrefix("app-") }
                .sorted { $0.lastPathComponent.compare($1.lastPathComponent, options: .numeric) == .orderedDescending }
            for version in versions {
                let url = version.appendingPathComponent("Discord.app")
                if renderer(url) != nil { return url }
            }
        }
        return nil
    }
}

@MainActor
enum InstalledAppHost {
    static func inventory(_ requested: [String] = []) -> [[String: Any]] {
        Array(Set(Array(InstalledAppSpec.apps.keys) + requested)).sorted().compactMap { app in
            guard let spec = InstalledAppSpec.resolve(app) else { return nil }
            let url = spec.installedURL(), running = spec.running()
            return ["app": app, "installed": url != nil, "path": url?.path ?? "", "pid": Int(running?.processIdentifier ?? 0)]
        }
    }
    static func launch(app: String, expectedPID: Int, port: Int) async throws -> [String: Any] {
        guard let spec = InstalledAppSpec.resolve(app), (1024...65535).contains(port), let url = spec.installedURL() else {
            throw failure("Install the app first, then refresh BeeDazzle.")
        }
        let running = spec.running()
        guard Int(running?.processIdentifier ?? 0) == expectedPID else {
            throw failure("The app restarted while connecting. Click Reconnect.")
        }
        if let running {
            guard running.terminate() else { throw failure("\(spec.name) declined to quit. Finish any save or confirmation in that app, quit it yourself, then click Reconnect.") }
            for _ in 0..<100 {
                if running.isTerminated { break }
                try await Task.sleep(nanoseconds: 100_000_000)
            }
            guard running.isTerminated else { throw failure("\(spec.name) is still open. Finish any save or confirmation, quit it yourself, then click Reconnect. BeeDazzle did not force it to quit.") }
        }
        // Launch the real, signed bundle with its normal profile. No copies,
        // alternate user-data directories, binary patches or security overrides.
        let config = NSWorkspace.OpenConfiguration()
        config.arguments = ["--remote-debugging-address=127.0.0.1", "--remote-debugging-port=\(port)"]
        config.activates = true
        let launched: NSRunningApplication = try await withCheckedThrowingContinuation { continuation in
            NSWorkspace.shared.openApplication(at: url, configuration: config) { application, error in
                if let error { continuation.resume(throwing: error) }
                else if let application { continuation.resume(returning: application) }
                else { continuation.resume(throwing: failure("The installed app could not start.")) }
            }
        }
        guard launched.bundleIdentifier == spec.bundleID, let path = launched.bundleURL?.path else {
            throw failure("The launched app did not match the selected app.")
        }
        return ["pid": Int(launched.processIdentifier), "path": path, "resources": spec.resources(url)]
    }
    static func focus(_ app: String) throws {
        guard let spec = InstalledAppSpec.resolve(app), let url = spec.installedURL() else { throw failure("Install the app first.") }
        if let running = spec.running() { running.activate(options: [.activateAllWindows, .activateIgnoringOtherApps]) }
        else { NSWorkspace.shared.openApplication(at: url, configuration: NSWorkspace.OpenConfiguration()) }
    }
    static func metadata(_ app: String) throws -> [String: Any] {
        guard let spec = InstalledAppSpec.resolve(app) else { throw failure("Unknown app identifier.") }
        let running = NSRunningApplication.runningApplications(withBundleIdentifier: spec.bundleID).first { !$0.isTerminated && $0.activationPolicy == .regular }
        guard let url = running?.bundleURL ?? NSWorkspace.shared.urlForApplication(withBundleIdentifier: spec.bundleID), let bundle = Bundle(url: url), bundle.bundleIdentifier == spec.bundleID else { throw failure("Open this installed app first.") }
        return ["bundleID": spec.bundleID, "name": running?.localizedName ?? spec.name, "path": url.path, "version": bundle.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "unknown", "build": bundle.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "unknown", "runtime": spec.renderer(url) ?? "native", "pid": Int(running?.processIdentifier ?? 0), "accessibility": AccessibilityAccess.granted, "accessibilityClient": AccessibilityAccess.snapshot()]
    }
    nonisolated static func failure(_ text: String) -> NSError { NSError(domain: "BeeDazzle", code: 1, userInfo: [NSLocalizedDescriptionKey: text]) }
}
