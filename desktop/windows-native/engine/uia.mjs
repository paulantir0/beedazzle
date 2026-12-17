// The uia kit's tools (desktop/windows-native/kits/uia, UI Automation from outside the app), offered
// on Windows next to the runtime tools for apps the native engine changes. engines.mjs calls them
// with the process id the engine has identified, never one a caller chose. No kit or another OS: none.
const kit = process.platform === 'win32' ? await import('../kits/uia/uia.mjs').catch(() => null) : null;
export const UIA_TOOLS = kit?.UIA_TOOLS || [];
export const uiaTool = kit?.uiaTool || null;
