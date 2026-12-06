import SwiftUI
import AppKit
import UniformTypeIdentifiers
import ImageIO
import PDFKit

struct RequestFile: Identifiable, Equatable {
    let id = UUID()
    let url: URL
    let bytes: Int
    var name: String { url.lastPathComponent }
    init(_ input: URL) throws {
        let resolved = input.resolvingSymlinksInPath()
        let values = try resolved.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey])
        guard resolved.isFileURL, values.isRegularFile == true else { throw InstalledAppHost.failure("Choose individual files, not folders.") }
        let size = values.fileSize ?? 0
        guard size <= 10 * 1024 * 1024 else { throw InstalledAppHost.failure("\(resolved.lastPathComponent) exceeds 10 MB.") }
        url = resolved; bytes = size
    }
}

final class FileDropTextView: NSTextView {
    var receiveFiles: ([URL]) -> Void = { _ in }
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
    func focusForTyping() {
        guard let window, window.isVisible, isEditable else { return }
        window.orderFrontRegardless(); window.makeKey()
        NSApp.activate(ignoringOtherApps: true)
        window.makeKeyAndOrderFront(nil)
        window.makeFirstResponder(self)
    }
    override func mouseDown(with event: NSEvent) {
        focusForTyping()
        super.mouseDown(with: event)
    }
    private func urls(_ pasteboard: NSPasteboard) -> [URL] {
        (pasteboard.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL]) ?? []
    }
    override func draggingEntered(_ sender: NSDraggingInfo) -> NSDragOperation { urls(sender.draggingPasteboard).isEmpty ? super.draggingEntered(sender) : .copy }
    override func draggingUpdated(_ sender: NSDraggingInfo) -> NSDragOperation { urls(sender.draggingPasteboard).isEmpty ? super.draggingUpdated(sender) : .copy }
    override func prepareForDragOperation(_ sender: NSDraggingInfo) -> Bool { !urls(sender.draggingPasteboard).isEmpty || super.prepareForDragOperation(sender) }
    override func performDragOperation(_ sender: NSDraggingInfo) -> Bool {
        let files = urls(sender.draggingPasteboard)
        guard !files.isEmpty else { return super.performDragOperation(sender) }
        receiveFiles(files); return true
    }
    override func paste(_ sender: Any?) {
        let files = urls(.general)
        if files.isEmpty { super.paste(sender) } else { receiveFiles(files) }
    }
}

private struct RequestTextEditor: NSViewRepresentable {
    @Binding var text: String
    let receiveFiles: ([URL]) -> Void
    final class Coordinator: NSObject, NSTextViewDelegate {
        var parent: RequestTextEditor
        init(_ parent: RequestTextEditor) { self.parent = parent }
        func textDidChange(_ notification: Notification) { if let view = notification.object as? NSTextView { parent.text = view.string } }
    }
    func makeCoordinator() -> Coordinator { Coordinator(self) }
    func makeNSView(context: Context) -> NSScrollView {
        let scroll = NSScrollView(); scroll.hasVerticalScroller = true; scroll.drawsBackground = false
        let view = FileDropTextView(); view.isRichText = false; view.allowsUndo = true; view.drawsBackground = false
        view.font = .systemFont(ofSize: NSFont.systemFontSize); view.textColor = .labelColor
        view.textContainerInset = NSSize(width: 8, height: 8); view.isVerticallyResizable = true
        view.autoresizingMask = [.width]; view.textContainer?.widthTracksTextView = true
        view.delegate = context.coordinator; view.receiveFiles = receiveFiles; view.string = text
        view.setAccessibilityLabel("What do you want to change?")
        view.registerForDraggedTypes([.fileURL]); scroll.documentView = view
        DispatchQueue.main.async { if view.window?.isKeyWindow == true { view.window?.makeFirstResponder(view) } }
        return scroll
    }
    func updateNSView(_ scroll: NSScrollView, context: Context) {
        context.coordinator.parent = self
        guard let view = scroll.documentView as? FileDropTextView else { return }
        if view.string != text { view.string = text; view.undoManager?.removeAllActions() }
        view.receiveFiles = receiveFiles
    }
}

struct RequestComposer: View {
    @MainActor
    static func focus(in window: NSWindow) {
        func editor(in view: NSView) -> FileDropTextView? {
            if let text = view as? FileDropTextView { return text }
            for child in view.subviews { if let text = editor(in: child) { return text } }
            return nil
        }
        guard let content = window.contentView else { return }
        content.layoutSubtreeIfNeeded()
        editor(in: content)?.focusForTyping()
    }
    @Binding var text: String
    @Binding var files: [RequestFile]
    var onPickerChanged: (Bool) -> Void = { _ in }
    @State private var error = ""
    @State private var picker: NSOpenPanel?
    @State private var dropping = false
    private func add(_ urls: [URL]) {
        do {
            var next = files
            for url in urls {
                let file = try RequestFile(url)
                if !next.contains(where: { $0.url == file.url }) { next.append(file) }
            }
            guard next.count <= 6 else { throw InstalledAppHost.failure("Attach up to 6 files.") }
            guard next.reduce(0, { $0 + $1.bytes }) <= 25 * 1024 * 1024 else { throw InstalledAppHost.failure("Keep attachments under 25 MB in total.") }
            files = next; error = ""
        } catch { self.error = error.localizedDescription }
    }
    private func choose() {
        let panel = NSOpenPanel(); panel.canChooseDirectories = false; panel.canChooseFiles = true
        panel.allowsMultipleSelection = true; panel.prompt = "Attach"; panel.message = "Choose reference files for your agent."
        picker = panel; onPickerChanged(true)
        panel.begin { response in
            if response == .OK { add(panel.urls) }
            picker = nil; onPickerChanged(false)
        }
    }
    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            RequestTextEditor(text: $text, receiveFiles: add).frame(height: 82)
            if !files.isEmpty {
                ScrollView(.horizontal) {
                    HStack(spacing: 6) {
                        ForEach(files) { file in
                            HStack(spacing: 4) {
                                Image(systemName: "doc").accessibilityHidden(true)
                                Text(file.name).lineLimit(1).truncationMode(.middle).frame(maxWidth: 135)
                                Button { files.removeAll { $0.id == file.id } } label: { Image(systemName: "xmark.circle.fill") }.buttonStyle(.plain).accessibilityLabel("Remove \(file.name)")
                            }.font(.caption).padding(6).background(Color.primary.opacity(0.06), in: RoundedRectangle(cornerRadius: 7)).help(file.name)
                        }
                    }
                }.frame(height: 32).padding(.horizontal, 8)
            }
            HStack {
                Button(action: choose) { Label("Attach files", systemImage: "paperclip") }.buttonStyle(.plain).font(.caption).disabled(picker != nil)
                Spacer()
                Text(files.isEmpty ? "or drop files here" : "\(files.count)/6 · \(ByteCountFormatter.string(fromByteCount: Int64(files.reduce(0) { $0 + $1.bytes }), countStyle: .file))").font(.system(size: 10)).foregroundStyle(.secondary)
            }.padding(.horizontal, 10).padding(.bottom, 8)
            if !error.isEmpty { Text(error).font(.caption).foregroundStyle(.red).padding(.horizontal, 8).padding(.bottom, 6) }
        }.background(Color.primary.opacity(0.035), in: RoundedRectangle(cornerRadius: 10))
            .overlay(RoundedRectangle(cornerRadius: 10).stroke(dropping ? Color.accentColor : Color.primary.opacity(0.15)))
            .onDrop(of: [UTType.fileURL.identifier], isTargeted: $dropping) { providers in
                Task { @MainActor in
                    var urls: [URL] = []
                    for provider in providers {
                        let url: URL? = await withCheckedContinuation { continuation in
                            provider.loadItem(forTypeIdentifier: UTType.fileURL.identifier, options: nil) { item, _ in
                                if let url = item as? URL { continuation.resume(returning: url) }
                                else if let data = item as? Data { continuation.resume(returning: URL(dataRepresentation: data, relativeTo: nil)) }
                                else { continuation.resume(returning: nil) }
                            }
                        }
                        if let url { urls.append(url) }
                    }
                    add(urls)
                }
                return true
            }
    }
}

enum AttachmentPreview {
    static func make(_ input: [String: Any]) async throws -> [String: Any] {
        guard let encoded = input["data"] as? String, encoded.count <= 14 * 1024 * 1024,
              let data = Data(base64Encoded: encoded), data.count <= 10 * 1024 * 1024 else { throw InstalledAppHost.failure("Invalid attachment data.") }
        let mime = input["mime"] as? String ?? ""
        return try await Task.detached(priority: .userInitiated) {
            if mime == "application/pdf" {
                guard let pdf = PDFDocument(data: data), !pdf.isLocked else { throw InstalledAppHost.failure("This PDF is unreadable or password protected.") }
                var text = ""; var truncated = false
                for index in 0..<min(pdf.pageCount, 200) {
                    let remaining = 200000 - text.utf16.count
                    guard remaining > 0 else { truncated = true; break }
                    let page = pdf.page(at: index)?.string ?? ""
                    if !page.isEmpty { text += "\n[Page \(index + 1)]\n" + String(page.prefix(remaining)) }
                    if page.count > remaining { truncated = true; break }
                }
                return ["text": text, "pages": pdf.pageCount, "truncated": truncated || pdf.pageCount > 200]
            }
            guard mime.hasPrefix("image/"), let source = CGImageSourceCreateWithData(data as CFData, nil),
                  let image = CGImageSourceCreateThumbnailAtIndex(source, 0, [kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceThumbnailMaxPixelSize: 1536, kCGImageSourceCreateThumbnailWithTransform: true] as CFDictionary) else { throw InstalledAppHost.failure("This image could not be previewed.") }
            let output = NSMutableData()
            guard let destination = CGImageDestinationCreateWithData(output, UTType.png.identifier as CFString, 1, nil) else { throw InstalledAppHost.failure("Image preview is unavailable.") }
            CGImageDestinationAddImage(destination, image, nil)
            guard CGImageDestinationFinalize(destination) else { throw InstalledAppHost.failure("Image preview could not be created.") }
            return ["image": (output as Data).base64EncodedString(), "width": image.width, "height": image.height]
        }.value
    }
}
