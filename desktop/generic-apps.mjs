// Generic Electron/CEF apps on Linux and Windows: `app:<slug>`, where the shell's platform
// adapter knows which installed app a slug names (see host/PLATFORMS.md). They use the same
// renderer engine as mac:<bundleID> apps. On macOS these ids are refused; Mac apps are enabled
// from the side toggle as mac:<bundleID>.
export const GENERIC_PLATFORMS = new Set(['linux', 'win32']);
// `installed` and `demo` are refused because `<app>:installed` / `<app>:demo` name mod targets.
export const isGenericAppId = app => typeof app === 'string' && /^app:[a-z0-9][a-z0-9._-]{0,80}$/.test(app) && !['app:installed', 'app:demo'].includes(app);
export const isGenericApp = (app, platform = process.platform) => GENERIC_PLATFORMS.has(platform) && isGenericAppId(app);
export const GENERIC_ON_MAC = 'Apps named app:… are available in BeeDazzle for Linux and Windows. On a Mac, enable the app from its side toggle.';
// Added to an automatic agent's prompt for an app:<slug> request.
export const GENERIC_CONTEXT = { engine: 'dom', instructions: 'This desktop app is connected through its Electron/CEF web frontend, like Discord and Notion. Change its original window with the DOM tools: inspect with get_page/query_page/screenshot_app, save lasting CSS/JS with save_mod, verify, and use undo to roll back. Accessibility tools, panels and runtime injection are not available for it.' };

// A display name reported by the shell or its adapter, or null.
export function displayName(value) {
  if (typeof value !== 'string') return null;
  const name = value.trim();
  return name && name.length <= 120 && !/[\x00-\x1f\x7f]/.test(name) ? name : null;
}
