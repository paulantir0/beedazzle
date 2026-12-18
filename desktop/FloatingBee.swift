import SwiftUI
import AppKit

// The floating bee: one small honey tile with the cat-bee, above every app and on every Space (SideToggle.swift shows
// it, DesktopGeometry.bee says where). Drag it anywhere; click it for the box beside it, and again to close the box.
// On hover a small dark badge hides it, as does "Hide the bee" in its right-click menu. It never takes the focus from
// the app you're in, and it never moves by itself when you switch apps.
final class BeePanel: NSPanel {
    override var canBecomeKey: Bool { false }
    override var canBecomeMain: Bool { false }
}

// What the bee shows: the pointer over it (a little darker, with the hide badge), being dragged, its box open (an X).
@MainActor
final class FloatingBeeLook: ObservableObject {
    @Published var hover = false
    @Published var dragging = false
    @Published var open = false
}

// AppKit takes the bee's mouse, since SwiftUI's gestures in a nonactivating panel are less predictable: a press that
// moves 3 pt is a drag, anything less a click. Positions are the screen's (NSEvent.mouseLocation), which don't move
// with the panel being dragged. The SwiftUI tile inside only draws.
@MainActor
final class FloatingBeeView: NSView {
    let look = FloatingBeeLook()
    var clicked: () -> Void = {}
    var hide: () -> Void = {}
    var openBeeDazzle: () -> Void = {}
    // The panel's new origin while it is dragged (the controller keeps it on a screen), and the drop.
    var dragged: (CGPoint) -> Void = { _ in }
    var dropped: () -> Void = {}
    private var press: (mouse: CGPoint, origin: CGPoint, badge: Bool)?
    private var moving = false

    override init(frame: NSRect) {
        super.init(frame: frame)
        let host = NSHostingView(rootView: FloatingBeeTile(look: look))
        host.frame = bounds; host.autoresizingMask = [.width, .height]
        addSubview(host)
        addTrackingArea(NSTrackingArea(rect: .zero, options: [.mouseEnteredAndExited, .activeAlways, .inVisibleRect], owner: self))
        setAccessibilityElement(true)
        setAccessibilityRole(.button)
        setAccessibilityLabel("BeeDazzle: change an app")
    }
    required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }
    override var isFlipped: Bool { true }
    override var mouseDownCanMoveWindow: Bool { false }
    // A click works while BeeDazzle is in the background.
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
    // Every press is the bee's, never the SwiftUI view's inside it.
    override func hitTest(_ point: NSPoint) -> NSView? { super.hitTest(point) == nil ? nil : self }

    override func mouseEntered(with event: NSEvent) { look.hover = true }
    override func mouseExited(with event: NSEvent) { if !moving { look.hover = false } }
    private func onBadge(_ point: CGPoint) -> Bool { DesktopGeometry.beeBadge.insetBy(dx: -3, dy: -3).contains(point) }

    override func mouseDown(with event: NSEvent) {
        if event.modifierFlags.contains(.control) {
            if let menu = menu(for: event) { NSMenu.popUpContextMenu(menu, with: event, for: self) }
            return
        }
        let point = convert(event.locationInWindow, from: nil)
        let badge = look.hover && !look.open && onBadge(point)
        guard badge || DesktopGeometry.beeTile.contains(point) else { return }
        press = (NSEvent.mouseLocation, window?.frame.origin ?? .zero, badge)
        moving = false
    }
    override func mouseDragged(with event: NSEvent) {
        guard let press, !press.badge else { return }
        let now = NSEvent.mouseLocation, dx = now.x - press.mouse.x, dy = now.y - press.mouse.y
        if !moving {
            guard hypot(dx, dy) >= 3 else { return }
            moving = true; look.dragging = true
        }
        dragged(CGPoint(x: press.origin.x + dx, y: press.origin.y + dy))
    }
    override func mouseUp(with event: NSEvent) {
        guard let press else { return }
        self.press = nil
        let point = convert(event.locationInWindow, from: nil)
        if moving {
            moving = false; look.dragging = false
            look.hover = bounds.contains(point)
            dropped()
            return
        }
        if press.badge { if onBadge(point) { hide() }; return }
        if bounds.contains(point) { clicked() }
    }

    override func menu(for event: NSEvent) -> NSMenu? {
        let menu = NSMenu()
        menu.addItem(withTitle: "Hide the bee", action: #selector(hideChosen), keyEquivalent: "").target = self
        menu.addItem(withTitle: "Open BeeDazzle", action: #selector(openChosen), keyEquivalent: "").target = self
        return menu
    }
    @objc private func hideChosen() { hide() }
    @objc private func openChosen() { openBeeDazzle() }
    override func accessibilityPerformPress() -> Bool { clicked(); return true }
}

// Diana's look: the pale honey tile (a little darker under the pointer) with the cat-bee, a black X while the box is
// open, a soft shadow in the panel's margin, and the hide badge on hover.
struct FloatingBeeTile: View {
    @ObservedObject var look: FloatingBeeLook
    private static let honey = Color(red: 1, green: 0.92, blue: 0.68)
    private static let honeyHover = Color(red: 0.98, green: 0.87, blue: 0.56)
    var body: some View {
        ZStack(alignment: .topLeading) {
            ZStack {
                RoundedRectangle(cornerRadius: 16, style: .continuous)
                    .fill(look.hover || look.dragging ? Self.honeyHover : Self.honey)
                    .shadow(color: .black.opacity(0.22), radius: 4, x: 0, y: 2)
                if look.open {
                    Image(systemName: "xmark").font(.system(size: 18, weight: .medium)).foregroundStyle(.black)
                } else {
                    BeeDazzleLogo(size: 40)
                }
            }
            .frame(width: DesktopGeometry.beeTile.width, height: DesktopGeometry.beeTile.height)
            .offset(x: DesktopGeometry.beeTile.minX, y: DesktopGeometry.beeTile.minY)
            if look.hover && !look.open && !look.dragging {
                Image(systemName: "xmark").font(.system(size: 8, weight: .bold)).foregroundStyle(.white)
                    .frame(width: DesktopGeometry.beeBadge.width, height: DesktopGeometry.beeBadge.height)
                    .background(Circle().fill(Color(white: 0.13)))
                    .overlay(Circle().strokeBorder(Color.white.opacity(0.9), lineWidth: 1.25))
                    .offset(x: DesktopGeometry.beeBadge.minX, y: DesktopGeometry.beeBadge.minY)
                    .accessibilityLabel("Hide the bee")
            }
        }
        .frame(width: DesktopGeometry.beeSize.width, height: DesktopGeometry.beeSize.height, alignment: .topLeading)
    }
}
