import AppKit
import WebKit

// BeeDazzle's main window chrome (desktop/MainWindowChrome.swift) on a real window: the traffic lights sit on
// the page's brand row, and clicks under the transparent title bar reach the page, both on the brand row (left,
// beside the traffic lights) and in the header (right). Clicks go through NSWindow.sendEvent, the path a real
// click takes after the window server. Run by scripts/test-mac-window.sh.
@MainActor
final class Check: NSObject, NSApplicationDelegate, WKNavigationDelegate {
    var window: NSWindow!
    var web: WKWebView!
    func fail(_ text: String) -> Never { FileHandle.standardError.write(Data("MainWindowTests: \(text)\n".utf8)); exit(1) }

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.activate(ignoringOtherApps: true)
        window = NSWindow(contentRect: NSRect(origin: .zero, size: MainWindowChrome.size), styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        MainWindowChrome.configure(window)
        web = WKWebView(frame: NSRect(origin: .zero, size: MainWindowChrome.size))
        web.navigationDelegate = self
        window.contentView = web
        window.center()
        window.makeKeyAndOrderFront(nil)
        MainWindowChrome.placeTrafficLights(window)
        // The page's sidebar brand row (x 72–260, y 12–52) and a header button at the right (y 18–46).
        web.loadHTMLString("""
        <body style="margin:0;height:100vh"><button id="brand" style="position:absolute;left:72px;top:12px;width:188px;height:40px">BeeDazzle</button>
        <button id="head" style="position:absolute;right:24px;top:18px;width:80px;height:28px">More</button>
        <script>window.hits = []; for (const b of document.querySelectorAll('button')) b.addEventListener('click', () => hits.push(b.id));</script></body>
        """, baseURL: nil)
        DispatchQueue.main.asyncAfter(deadline: .now() + 20) { self.fail("the page never loaded") }
    }

    // A click at a point given from the window's top left.
    func click(_ x: CGFloat, _ top: CGFloat) {
        for type: NSEvent.EventType in [.leftMouseDown, .leftMouseUp] {
            guard let event = NSEvent.mouseEvent(with: type, location: NSPoint(x: x, y: window.frame.height - top), modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
                                                 windowNumber: window.windowNumber, context: nil, eventNumber: 0, clickCount: 1, pressure: type == .leftMouseDown ? 1 : 0) else { fail("no event") }
            window.sendEvent(event)
        }
    }
    func lights() -> (CGFloat, CGFloat) {
        guard let close = window.standardWindowButton(.closeButton), let frame = close.superview?.convert(close.frame, to: nil) else { fail("no close button") }
        return (frame.minX, window.frame.height - frame.midY)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        // The traffic lights: left edge and centre line as MainWindowChrome.lights says.
        let (left, middle) = lights()
        guard abs(left - MainWindowChrome.lights.x) < 1.5, abs(middle - MainWindowChrome.lights.y) < 1.5 else { fail("traffic lights at x \(left), y \(middle) instead of \(MainWindowChrome.lights)") }
        // Under the title bar, AppKit must hand the click to the page, not keep it for dragging the window.
        for (x, top) in [(CGFloat(160), CGFloat(16)), (window.frame.width - 64, CGFloat(22))] {
            let hit = window.contentView?.superview?.hitTest(NSPoint(x: x, y: window.frame.height - top))
            guard let hit, hit === web || hit.isDescendant(of: web) else { fail("a click at x \(x), \(top) from the top goes to \(String(describing: hit)), not the page") }
        }
        click(160, 16)
        click(window.frame.width - 64, 22)
        DispatchQueue.main.asyncAfter(deadline: .now() + 1) {
            self.web.evaluateJavaScript("hits.join(',')") { value, _ in
                guard value as? String == "brand,head" else { self.fail("the page got clicks \(String(describing: value)), not brand,head") }
                // Still in place after a resize, which lays the title bar out again.
                self.window.setFrame(NSRect(x: 80, y: 80, width: 900, height: 600), display: true)
                MainWindowChrome.placeTrafficLights(self.window)
                let (x, y) = self.lights()
                guard abs(x - MainWindowChrome.lights.x) < 1.5, abs(y - MainWindowChrome.lights.y) < 1.5 else { self.fail("after resizing, traffic lights at x \(x), y \(y)") }
                guard self.window.contentMinSize == MainWindowChrome.minimum, self.window.titlebarAppearsTransparent, self.window.styleMask.contains(.fullSizeContentView) else { self.fail("window style") }
                print("MainWindowTests: traffic lights at x \(x), y \(y); clicks under the title bar reach the page")
                exit(0)
            }
        }
    }
}

@main
struct MainWindowTests {
    @MainActor static func main() {
        let app = NSApplication.shared
        app.setActivationPolicy(.regular)
        let check = Check()
        app.delegate = check
        app.run()
    }
}
