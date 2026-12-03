import AppKit

// Semantic regions, never remembered screen coordinates or short-lived AX IDs.
enum NativeSurface {
    static func failure(_ text: String) -> NSError { NSError(domain: "BeeDazzle.Surface", code: 1, userInfo: [NSLocalizedDescriptionKey: text]) }
    static func rect(_ value: Any?) -> CGRect? {
        guard let row = value as? [String: Any], let x = row["x"] as? Double, let y = row["y"] as? Double, let width = row["width"] as? Double, let height = row["height"] as? Double,
              [x, y, width, height].allSatisfy({ $0.isFinite }), width > 0, height > 0 else { return nil }
        return CGRect(x: x, y: y, width: width, height: height)
    }
    static func matches(_ row: [String: Any], _ locator: [String: Any]) -> Bool {
        locator.filter { $0.key != "ancestor" }.allSatisfy { key, value in
            guard ["role", "identifier", "title", "description"].contains(key), let text = value as? String else { return false }
            return row[key] as? String == text
        }
    }
    static func resolve(_ rows: [[String: Any]], truncated: Bool, locator: [String: Any]) throws -> CGRect {
        guard !truncated else { throw failure("The native region could not be fully inspected. The original interface remains visible.") }
        guard ["identifier", "title", "description"].contains(where: { (locator[$0] as? String)?.isEmpty == false }) else { throw failure("The region needs an observed semantic locator.") }
        let found = rows.filter { row in
            guard row["protected"] as? Bool != true, matches(row, locator) else { return false }
            guard let ancestor = locator["ancestor"] as? [String: Any] else { return true }
            var parent = row["parent"] as? String
            for _ in 0..<12 {
                guard let id = parent, let node = rows.first(where: { $0["id"] as? String == id }) else { return false }
                if matches(node, ancestor) { return true }
                parent = node["parent"] as? String
            }
            return false
        }
        guard found.count == 1, let row = found.first, row["enabled"] as? Bool != false, let frame = rect(row["frame"]), frame.width >= 20, frame.height >= 20 else {
            throw failure("The native region is missing, ambiguous, disabled or has no usable bounds. The original interface remains visible.")
        }
        return frame
    }
    static func identityMatches(_ identity: [String: Any], bundle: Bundle) -> Bool {
        identity["bundleID"] as? String == bundle.bundleIdentifier &&
        identity["version"] as? String == (bundle.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "unknown") &&
        identity["build"] as? String == (bundle.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "unknown") &&
        identity["path"] as? String == bundle.bundleURL.path
    }
}
