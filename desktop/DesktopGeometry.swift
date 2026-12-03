import AppKit

enum DesktopGeometry {
    static func screenRect(_ quartz: CGRect, primaryHeight: CGFloat) -> CGRect {
        CGRect(x: quartz.minX, y: primaryHeight - quartz.maxY, width: quartz.width, height: quartz.height)
    }
    static func clamp(_ rect: CGRect, to visible: CGRect) -> CGRect {
        let width = min(rect.width, visible.width), height = min(rect.height, visible.height)
        return CGRect(x: max(visible.minX, min(rect.minX, visible.maxX - width)), y: max(visible.minY, min(rect.minY, visible.maxY - height)), width: width, height: height)
    }
    static func toggle(window: CGRect, screen: CGRect) -> CGRect {
        clamp(CGRect(x: window.maxX - 50, y: window.midY - 28, width: 42, height: 56), to: screen.insetBy(dx: 6, dy: 6))
    }
    static func composer(toggle: CGRect, screen: CGRect) -> CGRect {
        clamp(CGRect(x: toggle.minX - 380, y: toggle.midY - 240, width: 370, height: 480), to: screen.insetBy(dx: 8, dy: 8))
    }
    static func panel(window: CGRect, screen: CGRect, size: CGSize, placement: String) -> CGRect {
        let x = placement.hasSuffix("left") ? window.minX + 12 : window.maxX - size.width - 64
        let y = placement.hasPrefix("top") ? window.maxY - size.height - 48 : window.minY + 16
        return clamp(CGRect(origin: CGPoint(x: x, y: y), size: size), to: screen.insetBy(dx: 8, dy: 8))
    }
}
