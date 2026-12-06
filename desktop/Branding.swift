import SwiftUI
import AppKit

enum BeeDazzleBrand {
    static let sidePanelIcon: NSImage = {
        guard let url = Bundle.main.resourceURL?.appendingPathComponent("desktop/assets/CatBee.png"),
              let image = NSImage(contentsOf: url) else { return icon }
        image.isTemplate = false
        return image
    }()
    static let icon: NSImage = {
        guard let url = Bundle.main.url(forResource: "BeeDazzle", withExtension: "icns"),
              let image = NSImage(contentsOf: url) else {
            return NSImage(named: NSImage.applicationIconName) ?? NSImage(size: NSSize(width: 32, height: 32))
        }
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
    var sidePanel = false

    var body: some View {
        Image(nsImage: sidePanel ? BeeDazzleBrand.sidePanelIcon : BeeDazzleBrand.icon)
            .resizable()
            .renderingMode(.original)
            .interpolation(.high)
            .scaledToFit()
            .frame(width: size, height: size)
            .accessibilityHidden(true)
    }
}
