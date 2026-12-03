import AppKit
import ApplicationServices

// All AX calls run off the UI thread and are bounded. Handles are scoped to one
// bundle/PID/snapshot; a relaunch or new inspection invalidates old handles.
final class MacAccessibility: @unchecked Sendable {
    private let queue = DispatchQueue(label: "app.beedazzle.accessibility")
    private struct Handle {
        let element: AXUIElement, bundle: String, pid: pid_t, expires: Date
        let actions: [String], editable: Bool
    }
    private var handles: [String: Handle] = [:]

    func call(_ operation: String, bundle: String, pid: pid_t, input: [String: Any]) async throws -> [String: Any] {
        try await withCheckedThrowingContinuation { continuation in
            queue.async {
                do { continuation.resume(returning: try self.perform(operation, bundle: bundle, pid: pid, input: input)) }
                catch { continuation.resume(throwing: error) }
            }
        }
    }
    private func attribute(_ element: AXUIElement, _ name: String) -> CFTypeRef? {
        var value: CFTypeRef?
        return AXUIElementCopyAttributeValue(element, name as CFString, &value) == .success ? value : nil
    }
    private func text(_ element: AXUIElement, _ name: String) -> String { (attribute(element, name) as? String) ?? "" }
    private func elements(_ element: AXUIElement, _ name: String, limit: Int = 400) -> [AXUIElement] {
        var count: CFIndex = 0
        guard AXUIElementGetAttributeValueCount(element, name as CFString, &count) == .success, count > 0 else { return [] }
        var values: CFArray?
        guard AXUIElementCopyAttributeValues(element, name as CFString, 0, min(count, limit), &values) == .success else { return [] }
        return (values as? [AXUIElement]) ?? []
    }
    private func secure(_ element: AXUIElement) -> Bool {
        text(element, kAXSubroleAttribute) == kAXSecureTextFieldSubrole
    }
    private func frame(_ element: AXUIElement) -> [String: Double]? {
        guard let position = attribute(element, kAXPositionAttribute), let size = attribute(element, kAXSizeAttribute), CFGetTypeID(position) == AXValueGetTypeID(), CFGetTypeID(size) == AXValueGetTypeID() else { return nil }
        var point = CGPoint.zero, extent = CGSize.zero
        guard AXValueGetValue(unsafeBitCast(position, to: AXValue.self), .cgPoint, &point), AXValueGetValue(unsafeBitCast(size, to: AXValue.self), .cgSize, &extent) else { return nil }
        let result = ["x": Double(point.x), "y": Double(point.y), "width": Double(extent.width), "height": Double(extent.height)]
        return result.values.allSatisfy { $0.isFinite } ? result : nil
    }
    private func perform(_ operation: String, bundle: String, pid: pid_t, input: [String: Any]) throws -> [String: Any] {
        guard AXIsProcessTrusted() else { throw InstalledAppHost.failure("Allow BeeDazzle in System Settings → Privacy & Security → Accessibility, then try again.") }
        guard let running = NSRunningApplication(processIdentifier: pid), !running.isTerminated, running.bundleIdentifier == bundle else { throw InstalledAppHost.failure("This app closed or restarted. Inspect it again.") }
        handles = handles.filter { $0.value.expires > Date() }
        if operation == "inspect_app" || operation == "locate_surface" {
            let locating = operation == "locate_surface"
            if !locating { handles = handles.filter { $0.value.bundle != bundle } }
            let root = AXUIElementCreateApplication(pid)
            AXUIElementSetMessagingTimeout(root, 0.15)
            let depthLimit = min(12, max(1, input["depth"] as? Int ?? 5)), limit = min(400, max(20, input["max_elements"] as? Int ?? 200))
            let deadline = Date().addingTimeInterval(3), snapshot = UUID().uuidString
            var output: [[String: Any]] = [], truncated = false
            func visit(_ element: AXUIElement, depth: Int, parent: String?) {
                guard output.count < limit, Date() < deadline else { truncated = true; return }
                let id = "\(snapshot):\(output.count)", protected = secure(element)
                let role = text(element, kAXRoleAttribute)
                var actionNames: CFArray?
                AXUIElementCopyActionNames(element, &actionNames)
                let actions = protected ? [] : (actionNames as? [String] ?? [])
                var settable = DarwinBoolean(false)
                AXUIElementIsAttributeSettable(element, kAXValueAttribute as CFString, &settable)
                let editable = !protected && settable.boolValue
                var row: [String: Any] = ["id": id, "role": role, "actions": actions, "editable": editable]
                if let parent { row["parent"] = parent }
                if protected { row["protected"] = true }
                else {
                    if let bounds = frame(element) { row["frame"] = bounds }
                    for (key, name) in [("title", kAXTitleAttribute), ("description", kAXDescriptionAttribute), ("identifier", kAXIdentifierAttribute)] {
                        let value = text(element, name); if !value.isEmpty { row[key] = String(value.prefix(240)) }
                    }
                    if let value = attribute(element, kAXValueAttribute) as? String { row["value"] = String(value.prefix(1000)) }
                    if let value = attribute(element, kAXEnabledAttribute) as? Bool { row["enabled"] = value }
                }
                if !locating { handles[id] = Handle(element: element, bundle: bundle, pid: pid, expires: Date().addingTimeInterval(60), actions: actions, editable: editable) }
                output.append(row)
                if !protected {
                    for child in elements(element, kAXChildrenAttribute, limit: limit) {
                        guard depth < depthLimit else { truncated = true; break }
                        guard output.count < limit, Date() < deadline else { truncated = true; break }
                        visit(child, depth: depth + 1, parent: id)
                    }
                }
            }
            let scope = locating ? "window" : input["scope"] as? String ?? "app"
            var inspectedWindow: AXUIElement?
            if scope == "app" { visit(root, depth: 0, parent: nil) }
            else {
                let attributeName = scope == "menu" ? kAXMenuBarAttribute : kAXFocusedWindowAttribute
                guard let scoped = attribute(root, attributeName), CFGetTypeID(scoped) == AXUIElementGetTypeID() else { throw InstalledAppHost.failure("Open the app’s target window or menu first.") }
                let element = unsafeBitCast(scoped, to: AXUIElement.self)
                if locating {
                    guard text(element, kAXSubroleAttribute) == kAXStandardWindowSubrole, (attribute(element, kAXModalAttribute) as? Bool) != true else { throw NativeSurface.failure("A dialog or sheet is open. The original interface remains visible.") }
                    inspectedWindow = element
                }
                visit(element, depth: 0, parent: nil)
            }
            // Some apps expose the menu bar separately from AXChildren.
            if scope == "app", let menu = attribute(root, kAXMenuBarAttribute), CFGetTypeID(menu) == AXUIElementGetTypeID() {
                let element = unsafeBitCast(menu, to: AXUIElement.self)
                if !handles.values.contains(where: { $0.bundle == bundle && CFEqual($0.element, element) }) { visit(element, depth: 1, parent: output.first?["id"] as? String) }
            }
            if locating {
                guard !output.contains(where: { ["AXSheet", "AXDialog"].contains($0["role"] as? String ?? "") }) else { throw NativeSurface.failure("A dialog or sheet is open. The original interface remains visible.") }
                guard let locator = input["locator"] as? [String: Any], let inspectedWindow, let focused = attribute(root, kAXFocusedWindowAttribute), CFEqual(inspectedWindow, focused), let windowFrame = frame(inspectedWindow) else { throw NativeSurface.failure("The target window changed. Waiting for its current interface.") }
                let region = try NativeSurface.resolve(output, truncated: truncated, locator: locator)
                return ["frame": ["x": region.minX, "y": region.minY, "width": region.width, "height": region.height], "window": windowFrame]
            }
            return ["app": "mac:" + bundle, "elements": output, "truncated": truncated, "expires_in_seconds": 60, "capability": "accessibility", "note": "Native controls expose actions, values and screen bounds. Use a verified semantic region with save_surface for visual reconstruction."]
        }
        guard let id = input["element_id"] as? String, let handle = handles[id], handle.bundle == bundle, handle.pid == pid, handle.expires > Date(), !secure(handle.element) else { throw InstalledAppHost.failure("This element is stale or belongs to another app. Inspect the target app again.") }
        var elementPID: pid_t = 0
        guard AXUIElementGetPid(handle.element, &elementPID) == .success, elementPID == pid else { throw InstalledAppHost.failure("The target element is no longer available.") }
        let result: AXError
        if operation == "perform_action" {
            guard let action = input["action"] as? String, handle.actions.contains(action) else { throw InstalledAppHost.failure("Choose an action returned by inspect_app.") }
            result = AXUIElementPerformAction(handle.element, action as CFString)
        } else if operation == "set_value" {
            guard handle.editable, let value = input["value"] as? String, value.count <= 10000 else { throw InstalledAppHost.failure("This element has no editable text value, or the value is too long.") }
            result = AXUIElementSetAttributeValue(handle.element, kAXValueAttribute as CFString, value as CFString)
        } else { throw InstalledAppHost.failure("Unsupported accessibility operation.") }
        guard result == .success else { throw InstalledAppHost.failure("The app returned accessibility error \(result.rawValue). Inspect the result before retrying; the action may already have happened.") }
        return ["ok": true]
    }
}
