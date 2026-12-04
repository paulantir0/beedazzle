import Foundation

enum BrowserSupport {
    static func kind(_ bundleID: String) -> String? {
        switch bundleID {
        case "com.google.Chrome": return "chrome"
        case "com.apple.Safari", "com.apple.SafariTechnologyPreview": return "safari"
        default: return nil
        }
    }
    static func setupURL(_ bundleID: String = "com.google.Chrome") -> URL {
        var parts = URLComponents(string: "https://beedazzle.app/")!
        parts.queryItems = [URLQueryItem(name: "browser", value: kind(bundleID) ?? "chrome")]
        parts.fragment = "extension"
        return parts.url!
    }
    static func connected(_ bundleID: String, chromeConnected: Bool) -> Bool {
        bundleID == "com.google.Chrome" && chromeConnected
    }
}
