import AppKit

enum BrowserSupport {
    static func kind(_ bundleID: String) -> String? {
        switch bundleID {
        case "com.google.Chrome": return "chrome"
        case "com.apple.Safari", "com.apple.SafariTechnologyPreview": return "safari"
        default: return nil
        }
    }

    static func setupHint(_ bundleID: String) -> String {
        if kind(bundleID) == "safari" {
            return "In Safari → Settings → Advanced, show features for web developers. Under Developer, enable Allow JavaScript from Apple Events."
        }
        return "In Chrome → View → Developer, enable Allow JavaScript from Apple Events."
    }

    // Keep paths, queries, fragments and credentials out of the worker and agent.
    static func origin(_ raw: String) -> String? {
        guard let parts = URLComponents(string: raw), let scheme = parts.scheme?.lowercased(),
              ["http", "https"].contains(scheme), parts.user == nil, parts.password == nil,
              let host = parts.url?.host?.lowercased(), !host.isEmpty,
              host != "chromewebstore.google.com",
              !(host == "chrome.google.com" && parts.path.hasPrefix("/webstore")) else { return nil }
        let name = host.contains(":") && !host.hasPrefix("[") ? "[\(host)]" : host
        let base = "\(scheme)://\(name)"
        guard let port = parts.port, port != (scheme == "https" ? 443 : 80) else { return base }
        return "\(base):\(port)"
    }
}

// The browser's scripting dictionary is the only bridge. Use typed descriptors
// so neither a page string nor a user's request can become AppleScript source.
// Apple events can wait for the user's approval. Keep them off the UI thread.
actor BrowserEvents {
    private typealias AE = NSAppleEventDescriptor
    private static func code(_ word: String) -> OSType {
        precondition(word.utf8.count == 4)
        return word.utf8.reduce(0) { $0 << 8 | UInt32($1) }
    }
    private static func object(_ kind: String, _ form: String, _ data: AE, in container: AE) throws -> AE {
        let record = AE.record()
        record.setDescriptor(AE(typeCode: code(kind)), forKeyword: code("want"))
        record.setDescriptor(AE(enumCode: code(form)), forKeyword: code("form"))
        record.setDescriptor(data, forKeyword: code("seld"))
        record.setDescriptor(container, forKeyword: code("from"))
        guard let result = record.coerce(toDescriptorType: code("obj ")) else {
            throw InstalledAppHost.failure("Could not address this browser tab.")
        }
        return result
    }
    private static func property(_ name: String, of item: AE) throws -> AE {
        try object("prop", "prop", AE(typeCode: code(name)), in: item)
    }

    // Return the actual event for transport tests as well as the running app.
    static func event(_ command: String, pid: pid_t, tab: NSAppleEventDescriptor? = nil,
                      script: String? = nil) throws -> NSAppleEventDescriptor {
        let target = AE(processIdentifier: pid)
        let event = AE(eventClass: code(String(command.prefix(4))), eventID: code(String(command.suffix(4))),
                       targetDescriptor: target, returnID: -1, transactionID: 0)
        if let tab, let script {
            let chrome = command == "CrSuExJa"
            event.setParam(chrome ? tab : AE(string: script), forKeyword: code("----"))
            event.setParam(chrome ? AE(string: script) : tab, forKeyword: code(chrome ? "JvSc" : "dcnm"))
        }
        return event
    }

    func call(_ input: [String: Any]) throws -> [String: Any] {
        guard let bundle = input["bundle"] as? String, let kind = BrowserSupport.kind(bundle),
              let pid = input["pid"] as? Int32, let app = NSRunningApplication(processIdentifier: pid),
              !app.isTerminated, app.bundleIdentifier == bundle else {
            throw InstalledAppHost.failure("Choose the open Safari or Chrome window again.")
        }
        let automatic = input["automatic"] as? Bool == true
        if automatic {
            let address = AE(processIdentifier: pid)
            guard app.isActive, let desc = address.aeDesc,
                  AEDeterminePermissionToAutomateTarget(desc, typeWildCard, typeWildCard, false) == noErr else {
                return [:]
            }
        }
        let choose = "Open a regular HTTP or HTTPS website in \(app.localizedName ?? "your browser") and try again."
        let hint = BrowserSupport.setupHint(bundle)
        func send(_ event: AE, runningScript: Bool = false) throws -> AE {
            do {
                let reply = try event.sendEvent(options: [.waitForReply, .neverInteract], timeout: automatic ? 1 : 6)
                if let err = reply.paramDescriptor(forKeyword: Self.code("errn")), err.int32Value != 0 {
                    throw NSError(domain: NSOSStatusErrorDomain, code: Int(err.int32Value))
                }
                if let result = reply.paramDescriptor(forKeyword: Self.code("----")), result.descriptorType != typeNull { return result }
            } catch {
                switch (error as NSError).code {
                case -1743, -1744, -10004:
                    throw InstalledAppHost.failure("Allow BeeDazzle to control \(app.localizedName ?? "this browser") in System Settings → Privacy & Security → Automation, then retry.")
                case -1712: throw InstalledAppHost.failure("The browser took too long to answer. Close any dialogs and retry.")
                case -1728, -600: throw InstalledAppHost.failure(choose)
                default: break
                }
            }
            throw InstalledAppHost.failure(runningScript ? hint : choose)
        }
        func get(_ item: AE) throws -> AE {
            let event = try Self.event("coregetd", pid: pid)
            event.setParam(item, forKeyword: Self.code("----"))
            return try send(event)
        }
        let chrome = kind == "chrome"
        let front = try Self.object("cwin", "indx", AE(int32: 1), in: AE.null())
        let tab = try get(Self.property(chrome ? "acTa" : "cTab", of: front))
        guard let raw = try get(Self.property(chrome ? "URL " : "pURL", of: tab)).stringValue,
              let origin = BrowserSupport.origin(raw) else { throw InstalledAppHost.failure(choose) }
        guard let script = input["script"] as? String else { return ["origin": origin] }
        guard input["origin"] as? String == origin, script.utf8.count <= 512_000 else {
            throw InstalledAppHost.failure("The site changed or the style is too large. Return to the original page and retry.")
        }
        let run = try Self.event(chrome ? "CrSuExJa" : "sfridojs", pid: pid, tab: tab, script: script)
        guard let text = try send(run, runningScript: true).stringValue, text.utf8.count <= 256_000,
              let response = try? JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any] else {
            throw InstalledAppHost.failure("The browser did not return a page result. \(hint)")
        }
        return response
    }
}
