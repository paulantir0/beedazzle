import AppKit

// How BeeDazzle's main window looks around its page (MainWindow.swift): no title bar of its own, the page
// drawn under where it would be, and the traffic lights over the page's sidebar, centred on its brand row
// (desktop/host/ui/mac.css leaves the row's first 72 points to them). Kept apart so
// scripts/test-mac-window.sh can check it without the rest of the app.
enum MainWindowChrome {
    static let size = NSSize(width: 1120, height: 760)
    // Below this the sidebar and the chat no longer fit side by side.
    static let minimum = NSSize(width: 800, height: 540)
    // The close button's left edge, and the traffic lights' centre line from the window's top: the middle of the
    // page's brand row (8 points of sidebar padding plus half of its 48).
    static let lights = NSPoint(x: 20, y: 32)
    // The page's own background (style.css --page), so nothing flashes white before it paints.
    static let background = NSColor(name: nil) { appearance in
        appearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua
            ? NSColor(srgbRed: 0.094, green: 0.098, blue: 0.106, alpha: 1)
            : NSColor(srgbRed: 0.98, green: 0.98, blue: 0.98, alpha: 1)
    }

    static func configure(_ window: NSWindow) {
        window.title = "BeeDazzle"
        window.titleVisibility = .hidden
        window.titlebarAppearsTransparent = true
        window.titlebarSeparatorStyle = .none
        window.styleMask.insert(.fullSizeContentView)
        window.contentMinSize = minimum
        window.backgroundColor = background
        window.tabbingMode = .disallowed
        window.collectionBehavior.insert(.fullScreenPrimary)
    }

    // The traffic lights, centred on the brand row, as Electron's trafficLightPosition places them: the title bar
    // grows to twice their centre line and the buttons sit in its middle. AppKit lays the title bar out again on
    // resizing, full screen and focus changes, so MainWindow calls this after each.
    static func placeTrafficLights(_ window: NSWindow) {
        guard let close = window.standardWindowButton(.closeButton), let mini = window.standardWindowButton(.miniaturizeButton),
              let zoom = window.standardWindowButton(.zoomButton), let container = close.superview?.superview else { return }
        let height = lights.y * 2
        var frame = container.frame
        frame.size.height = height
        frame.origin.y = window.frame.height - height
        container.frame = frame
        let space = mini.frame.minX - close.frame.minX
        for (index, button) in [close, mini, zoom].enumerated() {
            var place = button.frame
            place.origin.x = lights.x + CGFloat(index) * space
            place.origin.y = (height - place.height) / 2
            button.setFrameOrigin(place.origin)
        }
    }

    // A double click on the title bar does what System Settings → Desktop & Dock says.
    static func doubleClick(_ window: NSWindow) {
        switch UserDefaults.standard.string(forKey: "AppleActionOnDoubleClick") {
        case "Minimize": window.miniaturize(nil)
        case "None": break
        default: window.zoom(nil)
        }
    }

    // Pressing on the page's title bar areas moves the window. The page's message arrives after the mouse went
    // down, so while the button is still held the drag starts from where the pointer is now.
    static func drag(_ window: NSWindow) {
        guard NSEvent.pressedMouseButtons & 1 == 1 else { return }
        if let event = NSApp.currentEvent, event.window === window, event.type == .leftMouseDown || event.type == .leftMouseDragged {
            window.performDrag(with: event); return
        }
        guard let event = NSEvent.mouseEvent(with: .leftMouseDown, location: window.mouseLocationOutsideOfEventStream, modifierFlags: [],
                                             timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber,
                                             context: nil, eventNumber: 0, clickCount: 1, pressure: 1) else { return }
        window.performDrag(with: event)
    }
}
