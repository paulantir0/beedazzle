import SwiftUI
import AppKit

enum BeeDazzleBrand {
    // The same cat bee is used by the app, menu bar, main window and side panels.
    static let icon: NSImage = {
        let urls = [
            Bundle.main.resourceURL?.appendingPathComponent("desktop/assets/CatBee.png"),
            Bundle.main.url(forResource: "CatBee", withExtension: "icns")
        ].compactMap { $0 }
        let image = urls.compactMap { NSImage(contentsOf: $0) }.first
            ?? NSImage(named: NSImage.applicationIconName)
            ?? NSImage(size: NSSize(width: 32, height: 32))
        image.isTemplate = false
        return image
    }()

    static let menuBarIcon: NSImage = {
        let image = icon.copy() as! NSImage
        image.size = NSSize(width: 22, height: 22)
        image.isTemplate = false
        return image
    }()
}

struct BeeDazzleLogo: View {
    var size: CGFloat = 42

    var body: some View {
        Image(nsImage: BeeDazzleBrand.icon)
            .resizable()
            .renderingMode(.original)
            .interpolation(.high)
            .scaledToFit()
            .frame(width: size, height: size)
            .accessibilityHidden(true)
    }
}
