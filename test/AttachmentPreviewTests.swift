import Foundation
import AppKit
import CoreText
import ImageIO

@main
struct AttachmentPreviewTests {
    static func main() async throws {
        let logo = try Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1]))
        let image = try await AttachmentPreview.make(["data": logo.base64EncodedString(), "mime": "image/png"])
        precondition((image["width"] as? Int ?? 0) > 0 && (image["width"] as? Int ?? 2000) <= 1536)
        let rendered = Data(base64Encoded: image["image"] as! String)!
        precondition(CGImageSourceCreateWithData(rendered as CFData, nil) != nil)

        let document = NSMutableData()
        let consumer = CGDataConsumer(data: document)!
        var page = CGRect(x: 0, y: 0, width: 300, height: 200)
        let context = CGContext(consumer: consumer, mediaBox: &page, nil)!
        context.beginPDFPage(nil)
        let text = NSAttributedString(string: "BeeDazzle attachment reference", attributes: [.font: CTFontCreateWithName("Helvetica" as CFString, 14, nil)])
        context.textPosition = CGPoint(x: 20, y: 100); CTLineDraw(CTLineCreateWithAttributedString(text), context)
        context.endPDFPage(); context.closePDF()
        let pdf = try await AttachmentPreview.make(["data": (document as Data).base64EncodedString(), "mime": "application/pdf"])
        precondition((pdf["text"] as? String ?? "").contains("BeeDazzle attachment reference"))
        precondition(pdf["pages"] as? Int == 1)
        precondition(pdf["truncated"] as? Bool == false)
        do { _ = try await AttachmentPreview.make(["data": "not base64", "mime": "image/png"]); preconditionFailure("Invalid input was accepted") } catch {}
        do { _ = try RequestFile(URL(fileURLWithPath: NSTemporaryDirectory())); preconditionFailure("Directory was accepted") } catch {}
        print("Native image preview, PDF text extraction and invalid-file checks passed.")
    }
}
