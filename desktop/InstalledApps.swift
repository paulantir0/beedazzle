import AppKit

struct InstalledAppSpec {
    let name: String
    let bundleID: String
    static let apps = ["discord": InstalledAppSpec(name: "Discord", bundleID: "com.hnc.Discord"), "notion": InstalledAppSpec(name: "Notion", bundleID: "notion.id")]

    func isElectron(_ url: URL) -> Bool {
        guard Bundle(url: url)?.bundleIdentifier == bundleID else { return false }
        return FileManager.default.fileExists(atPath: url.appendingPathComponent("Contents/Frameworks/Electron Framework.framework").path)
    }
    func running() -> NSRunningApplication? {
        NSRunningApplication.runningApplications(withBundleIdentifier: bundleID).first { app in
            !app.isTerminated && app.bundleURL.map(isElectron) == true
        }
    }
    func installedURL() -> URL? {
        if let url = running()?.bundleURL { return url }
        let home = FileManager.default.homeDirectoryForCurrentUser
        let candidates = [NSWorkspace.shared.urlForApplication(withBundleIdentifier: bundleID), URL(fileURLWithPath: "/Applications/\(name).app"), home.appendingPathComponent("Applications/\(name).app")].compactMap { $0 }
        if let url = candidates.first(where: isElectron) { return url }
        // Recent Discord installs keep a small launcher in /Applications and the
        // signed Electron bundle in their versioned updater directory.
        if name == "Discord" {
            let folder = home.appendingPathComponent("Library/Application Support/discord")
            let versions = ((try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)) ?? [])
                .filter { $0.lastPathComponent.hasPrefix("app-") }
                .sorted { $0.lastPathComponent.compare($1.lastPathComponent, options: .numeric) == .orderedDescending }
            for version in versions {
                let url = version.appendingPathComponent("Discord.app")
                if isElectron(url) { return url }
            }
        }
        return nil
    }
}

@MainActor
enum InstalledAppHost {
    static func inventory() -> [[String: Any]] {
        InstalledAppSpec.apps.sorted { $0.key < $1.key }.map { app, spec in
            let url = spec.installedURL(), running = spec.running()
            return ["app": app, "installed": url != nil, "path": url?.path ?? "", "pid": Int(running?.processIdentifier ?? 0)]
        }
    }
    static func launch(app: String, expectedPID: Int, port: Int) async throws -> [String: Any] {
        guard let spec = InstalledAppSpec.apps[app], (1024...65535).contains(port), let url = spec.installedURL() else {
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
        return ["pid": Int(launched.processIdentifier), "path": path]
    }
    static func focus(_ app: String) throws {
        guard let spec = InstalledAppSpec.apps[app], let url = spec.installedURL() else { throw failure("Install the app first.") }
        if let running = spec.running() { running.activate(options: [.activateAllWindows, .activateIgnoringOtherApps]) }
        else { NSWorkspace.shared.openApplication(at: url, configuration: NSWorkspace.OpenConfiguration()) }
    }
    nonisolated static func failure(_ text: String) -> NSError { NSError(domain: "BeeDazzle", code: 1, userInfo: [NSLocalizedDescriptionKey: text]) }
}
