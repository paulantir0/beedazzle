import { isMacApp } from './mac-apps.mjs';

export const OVERLAY_TOOLS = new Set(['save_panel', 'save_surface']);
export const ORIGINAL_WINDOW_INSTRUCTIONS = 'This side-toggle request must change the original app window. Do not create a companion panel, replacement surface, opaque cover, or imitation window. For a native Cocoa/SwiftUI app, use only an appearance setting or action actually exposed by the app. Accessibility permission does not enable arbitrary colors, fonts or native view rewriting. If the requested styling has no real supported control, say that this change is unsupported; do not substitute an overlay. Stop on a denied Accessibility check and show its repair instructions instead of retrying.';

export function assertOriginalWindowTool(name) {
  if (OVERLAY_TOOLS.has(name)) throw new Error('This request must change the original app window. Overlay and companion-panel creation are unavailable here. Use an exposed app setting, or explain that this native styling change is unsupported.');
}

export async function nativeRequestContext(target, discover) {
  if (target.kind === 'browser' || !isMacApp(target.key)) return null;
  const metadata = await discover(target.key);
  if (metadata.runtime === 'native' && !metadata.accessibility && !metadata.engines?.injection?.available) {
    throw new Error(metadata.accessibilityClient?.message || 'macOS has not granted Accessibility to this running copy of BeeDazzle. Remove the old BeeDazzle entry in System Settings → Privacy & Security → Accessibility, add the current BeeDazzle.app, enable it, then quit and reopen BeeDazzle.');
  }
  return { runtime: metadata.runtime, ui_mode: 'original_window', instructions: ORIGINAL_WINDOW_INSTRUCTIONS };
}
