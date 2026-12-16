import { isMacApp } from './mac-apps.mjs';
import { isGenericApp } from './generic-apps.mjs';

export const OVERLAY_TOOLS = new Set(['save_panel', 'save_surface']);
export const ORIGINAL_WINDOW_INSTRUCTIONS = 'This side-toggle request must change the original app window. Do not create a companion panel, replacement surface, opaque cover, or imitation window. Select the engine reported by discover_app before inspecting or changing the app. For a native Cocoa/SwiftUI app without an injection provider, use only an appearance setting or action actually exposed by the app. Accessibility permission does not enable arbitrary colors, fonts or native view rewriting. If the requested styling has no real supported control or runtime, say that this change is unsupported; do not substitute an overlay. A denied Accessibility check blocks only Accessibility tools. Do not retry those tools; show their repair instructions if they are needed for this request. It does not block Java Attach, native injection or a connected DOM engine.';
export const JVM_REQUEST_INSTRUCTIONS = 'This is a Java app request using the in-process Java Attach engine. BeeDazzle has connected to and verified the selected JVM before starting this agent. Start with runtime_status to inspect saved changes, then list_runtime_classes and inspect_runtime_class. Implement inside the original app using run_runtime_code and save_runtime_mod, preserve existing mods, and register complete cleanup. Accessibility permission is not required for this route. A false Accessibility permission field does not deny Java Attach; do not ask the user to repair Accessibility for this JVM request or call inspect_app. Report actual runtime errors. Never weaken JVM or macOS attachment restrictions. For Minecraft, use its real input and rendering classes; no separate windows. Execution is not visual verification.';

export function assertOriginalWindowTool(name) {
  if (OVERLAY_TOOLS.has(name)) throw new Error('This request must change the original app window. Overlay and companion-panel creation are unavailable here. Use an exposed app setting, or explain that this native styling change is unsupported.');
}

export const WINDOWS_NATIVE_INSTRUCTIONS = 'This Windows app has no web frontend. BeeDazzle’s native engine (Frida, bundled) has attached inside its running process and verified it (pid, start time, program file); its saved changes are applied. Change the original window only: no overlays, new windows or substitute apps. Start with runtime_status (saved changes and their version). Inspect with run_native_code through ctx.kit.<kit> for the app’s framework (kits below; first is the best fit): ctx.kit.<kit>.tree({ depth: 6, limit: 300 }) to find controls, style(spec) and act(id, action, value) to try a change; without a kit use Frida directly (Frida 17 API). Register ctx.onCleanup for anything you change. Save the finished change with save_runtime_mod (keep the other saved changes), then check it really shows in the app (tree again, or ask the person). Saved changes come back each time the app starts; undo_runtime_mod restores the previous set. Never weaken Windows protections; report a refusal as given. Code runs with the app’s rights: do only what was asked and never read credentials.';
let kitGuide;
async function guideFor(kits) {
  kitGuide ??= await import('./windows-native/kits/index.mjs').then(m => m.KIT_GUIDE || {}, () => ({}));
  return kits.map(k => typeof kitGuide[k] === 'string' ? `${k}: ${kitGuide[k]}` : null).filter(Boolean).join(' ');
}

export async function nativeRequestContext(target, discover, attachRuntime) {
  if (target.kind === 'browser') return null;
  if (isGenericApp(target.key)) {
    // Windows apps without a web frontend: attach (and reapply) before the agent starts.
    const metadata = await discover(target.key);
    if (metadata.runtime !== 'native') return null;
    if (typeof attachRuntime !== 'function') throw new Error('Native request preflight has no runtime connector.');
    const attached = await attachRuntime(target.key, 'native');
    if (attached?.inProcess !== true || attached.pid !== metadata.pid) throw new Error('BeeDazzle could not confirm it reached the right process. Nothing was changed.');
    const kits = Array.isArray(attached.kits) ? attached.kits : metadata.kits || [];
    return { runtime: 'native', engine: 'injection', ui_mode: 'original_window', framework: metadata.framework, arch: metadata.arch, kits,
      attachment: { provider: 'frida', pid: attached.pid, in_process: true, verified: true, reapplied: attached.reapplied || 0 },
      instructions: `${WINDOWS_NATIVE_INSTRUCTIONS} Framework: ${metadata.framework}. Kits: ${kits.length ? kits.join(', ') : 'none for this framework yet'}. ${await guideFor(kits)}`.trim() };
  }
  if (!isMacApp(target.key)) return null;
  const metadata = await discover(target.key);
  if (metadata.runtime === 'jvm') {
    if (typeof attachRuntime !== 'function') throw new Error('Java request preflight has no runtime connector.');
    const attached = await attachRuntime(target.key, 'jvm');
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
