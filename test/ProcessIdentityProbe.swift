import AppKit

@main struct ProcessIdentityProbe {
    static func main() {
        do {
            guard CommandLine.arguments.count == 2, let pid = Int32(CommandLine.arguments[1]) else { throw NSError(domain: "Probe", code: 1, userInfo: [NSLocalizedDescriptionKey: "Expected PID"]) }
            let identity = try ProcessIdentity.read(pid)
            let value: [String: Any] = ["pid": Int(identity.pid), "executable": identity.executable, "startedAt": identity.startedAt,
                "launchServicesDateAvailable": NSRunningApplication(processIdentifier: pid)?.launchDate != nil]
            let data = try JSONSerialization.data(withJSONObject: value, options: [.sortedKeys])
            print(String(decoding: data, as: UTF8.self))
        } catch { fputs(error.localizedDescription + "\n", stderr); exit(1) }
    }
}
