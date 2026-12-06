import { isMacApp } from './mac-apps.mjs';

export const OVERLAY_TOOLS = new Set(['save_panel', 'save_surface']);
export const ORIGINAL_WINDOW_INSTRUCTIONS = 'This side-toggle request must change the original app window. Do not create a companion panel, replacement surface, opaque cover, or imitation window. Select the engine reported by discover_app before inspecting or changing the app. For a native Cocoa/SwiftUI app without an injection provider, use only an appearance setting or action actually exposed by the app. Accessibility permission does not enable arbitrary colors, fonts or native view rewriting. If the requested styling has no real supported control or runtime, say that this change is unsupported; do not substitute an overlay. A denied Accessibility check blocks only Accessibility tools. Do not retry those tools; show their repair instructions if they are needed for this request. It does not block Java Attach, native injection or a connected DOM engine.';
export const JVM_REQUEST_INSTRUCTIONS = 'This is a Java app request using the in-process Java Attach engine. BeeDazzle has connected to and verified the selected JVM before starting this agent. Start with runtime_status to inspect saved changes, then list_runtime_classes and inspect_runtime_class. Implement inside the original app using run_runtime_code and save_runtime_mod, preserve existing mods, and register complete cleanup. Accessibility permission is not required for this route. A false Accessibility permission field does not deny Java Attach; do not ask the user to repair Accessibility for this JVM request or call inspect_app. Report actual runtime errors. Never weaken JVM or macOS attachment restrictions. For Minecraft, use its real input and rendering classes; no separate windows. Execution is not visual verification.';

export function assertOriginalWindowTool(name) {
  if (OVERLAY_TOOLS.has(name)) throw new Error('This request must change the original app window. Overlay and companion-panel creation are unavailable here. Use an exposed app setting, or explain that this native styling change is unsupported.');
}

export async function nativeRequestContext(target, discover, attachRuntime) {
  if (target.kind === 'browser' || !isMacApp(target.key)) return null;
  const metadata = await discover(target.key);
  if (metadata.runtime === 'jvm') {
    if (typeof attachRuntime !== 'function') throw new Error('Java request preflight has no runtime connector.');
    const attached = await attachRuntime(target.key);
    if (attached?.inProcess !== true || attached.pid !== metadata.pid) throw new Error('Java attachment did not verify the selected process.');
    return { runtime: 'jvm', engine: 'injection', ui_mode: 'original_window', accessibility_required: false,
      attachment: { provider: 'jvm-attach', pid: attached.pid, in_process: true, verified: true, reapplied: attached.reapplied || 0 },
      instructions: JVM_REQUEST_INSTRUCTIONS };
  }
  if (metadata.runtime === 'native' && !metadata.accessibility && !metadata.engines?.injection?.available) {
    throw new Error(metadata.accessibilityClient?.message || 'macOS has not granted Accessibility to this running copy of BeeDazzle. Remove the old BeeDazzle entry in System Settings → Privacy & Security → Accessibility, add the current BeeDazzle.app, enable it, then quit and reopen BeeDazzle.');
  }
  return { runtime: metadata.runtime, ui_mode: 'original_window', instructions: ORIGINAL_WINDOW_INSTRUCTIONS };
}
