// The kits: one Frida JavaScript module per Windows UI framework, which the native engine puts into
// every script it runs inside an app, so the agent's code can call ctx.kit.<name>. See README.md.
// Importing this module does no I/O; kitPrelude reads the kit files once and keeps them.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const here = path.dirname(fileURLToPath(import.meta.url));

// In-process kits, most specific first. uia is not here: it runs outside the app (uia/uia.mjs).
export const KITS = ['xaml', 'qt', 'dotnet', 'win32'];

// Which loaded modules (DLL names, matched without regard to case) make a kit apply. The kits'
// own detect() uses the same rules inside the process.
export const KIT_RULES = {
  xaml: ['^windows\\.ui\\.xaml\\.dll$', '^microsoft\\.ui\\.xaml\\.dll$'],
  qt: ['^qt[56]widgets(d)?([._-]\\w+)?\\.dll$'],
  dotnet: ['^(clr|coreclr|mscorwks)\\.dll$'],
  win32: ['^user32\\.dll$'],
};

// Binaries the kits load into apps, built by .github/workflows/windows-kits.yml from the sources
// beside them and committed. build-windows.mjs refuses a bundle whose copies differ.
// name: what the kit asks for (env.helpers[name]); arch: only for that Process.arch.
export const KIT_HELPERS = [
  { name: 'dotnet', file: 'dotnet/bin/BeeDazzle.DotnetKit.dll', sha256: 'aacef69b2c99d52fa7a0079eeeba9ec81ce741acc17b8c7ea53660ceca788df7' },
  { name: 'dotnet-config', file: 'dotnet/bin/BeeDazzle.DotnetKit.runtimeconfig.json', sha256: 'e9ed66284d119834daa3814b2260d71557053cb44438cbe8d92aa08e74ff3326' },
  { name: 'xaml', arch: 'x64', file: 'xaml/bin/x64/beedazzle-xaml.dll', sha256: 'daa1653fbfec70abea468c5384cb99f79707302dfc8364756f3cebe8008c078d' },
  { name: 'xaml', arch: 'ia32', file: 'xaml/bin/x86/beedazzle-xaml.dll', sha256: '422be69ddda13aef3aa1adcfa1dd7f1ffa175942739ab648c85210bff2b867eb' },
  { name: 'xaml', arch: 'arm64', file: 'xaml/bin/arm64/beedazzle-xaml.dll', sha256: 'b9dfa6aff92002b6711cd2b9ed854f5f7738655bb34ecafa13e62e0544e93fff' },
];

export const KIT_GUIDE = {
  win32: 'ctx.kit.win32 works on any classic Windows window (dialogs, buttons, edit boxes, lists; MFC, Delphi/VCL, wxWidgets, plain C). Start with ctx.kit.win32.tree({ depth: 8, limit: 300 }) to see the windows (id, type = window class, name = control id, text, bounds in screen pixels). Change looks with const h = ctx.kit.win32.style({ background, foreground, fields: { background, foreground }, dark: true, colors: { window, windowText, btnFace, btnText, highlight }, font: { face, size, weight, italic, everywhere }, controls: [{ match: { type, name, text }, hide, show, bounds, text, enabled }] }); it also reaches windows that open later, and cleanup undoes it. Drive controls with ctx.kit.win32.act(id, "invoke" | "toggle" | "set-value" | "select" | "focus" | "show" | "hide" | "bounds", value). Themed push buttons and check boxes keep the system look for their own text; dark: true covers title bars, scroll bars, lists, edit boxes and buttons.',
  qt: 'ctx.kit.qt works on Qt 5 and Qt 6 Widgets apps. Qt style sheets are the main tool: const h = ctx.kit.qt.style({ css: "QPushButton { border-radius: 6px; }" }) adds rules to the app-wide style sheet (they reach windows that open later; cleanup takes them out again, leaving the app\'s own rules); style({ css, match: { type, name } }) sets them on matching widgets only; style({ background, foreground }) colours window backgrounds and text. ctx.kit.qt.tree({ depth: 8, limit: 300 }) lists widgets (type = class name, name = objectName, text, bounds in Qt\'s logical pixels). ctx.kit.qt.act(id, "invoke" | "toggle" | "set-value" | "focus" | "show" | "hide" | "bounds", value) drives buttons, check boxes and line edits. Qt Quick / QML apps have no widgets; use ctx.kit.win32 for their window.',
  xaml: 'ctx.kit.xaml works on UWP, WinUI 2, XAML Islands and WinUI 3 apps (Windows 11 inbox apps such as Calculator and Paint included) through XAML diagnostics, the way Visual Studio\'s Live Visual Tree does; ctx.kit.xaml.framework() says "system" or "winui3". ctx.kit.xaml.tree({ depth: 12, limit: 400 }) lists elements (type = XAML type, name = x:Name, text, bounds). const h = ctx.kit.xaml.style({ background, foreground }) colours the window\'s root layers and the RichEdit text areas hosted beside the XAML (Notepad\'s editor); style({ set: [{ match: { type, name }, props: { Background: "#1E3A5F", FontSize: "16", Visibility: "Collapsed" } }] }) sets properties from strings; style({ resources: { SystemAccentColor: "#FFB000" } }) adds app resources. Cleanup restores every value. act(id, "invoke" | "toggle" | "set-value" | "focus") drives controls.',
  dotnet: 'ctx.kit.dotnet works on WPF and Windows Forms apps (.NET Framework 4.x and .NET 6+). It loads a small BeeDazzle helper into the app\'s .NET runtime and runs on the app\'s UI thread. ctx.kit.dotnet.frameworks() says which of "wpf" and "winforms" the app uses. ctx.kit.dotnet.tree({ depth: 12, limit: 400 }) lists the visual tree (WPF) or controls (WinForms): type = .NET type name, name = Name / x:Name, text, bounds in screen pixels. const h = ctx.kit.dotnet.style({ background, foreground }) colours windows; style({ set: [{ match: { type, name }, props: { Background: "#1E3A5F", FontSize: "14", Margin: "8" } }] }) sets properties from strings (WinForms: BackColor, ForeColor, Font, Visible, …); WPF also takes style({ xaml: "<ResourceDictionary …>…</ResourceDictionary>" }) and style({ resources: { key: value } }). Cleanup restores every value. act(id, "invoke" | "toggle" | "set-value" | "select" | "focus" | "show" | "hide") drives controls.',
};

// Which in-process kits apply to an app, from its loaded module names, most specific first.
// win32 comes last and applies to everything with windows.
export function kitsFor(moduleNames) {
  const names = (moduleNames || []).map(n => String(typeof n === 'string' ? n : n && n.name || '').split(/[\\/]/).pop().toLowerCase()).filter(Boolean);
  return KITS.filter(kit => KIT_RULES[kit].some(rule => names.some(name => new RegExp(rule, 'i').test(name))));
}

const ARCHES = new Set(['x64', 'ia32', 'arm64']);
let sources = null;
async function readSources() {
  const read = name => fs.readFile(path.join(here, name), 'utf8');
  const [common, ...kits] = await Promise.all(['common.js', ...KITS.map(k => `${k}/kit.js`)].map(read));
  return { common, kits: Object.fromEntries(KITS.map((k, n) => [k, kits[n]])) };
}
// Absolute paths of the helper binaries for this architecture, as the kits load them.
function helperPaths(arch) {
  const out = {};
  for (const helper of KIT_HELPERS) {
    if (helper.arch && helper.arch !== arch) continue;
    out[helper.name] = path.join(here, ...helper.file.split('/'));
  }
  return out;
}

// UWP apps (Calculator, say) run in an AppContainer that cannot read the user's folders, where
// BeeDazzle is installed. The engine calls this once before attaching: it opens the helper folders
// to ALL APPLICATION PACKAGES, read and run only, the way Frida treats its own agent. Windows only.
export async function prepareHelpers({ run = promisify(execFile), env = process.env } = {}) {
  if (process.platform !== 'win32') return [];
  const icacls = path.win32.join(env.SystemRoot || 'C:\\Windows', 'System32', 'icacls.exe');
  const dirs = [...new Set(KIT_HELPERS.map(h => path.dirname(path.join(here, ...h.file.split('/')))))];
  for (const dir of dirs) await run(icacls, [dir, '/grant', '*S-1-15-2-1:(OI)(CI)(RX)', '/Q'], { windowsHide: true, timeout: 30000 });
  return dirs;
}
const body = source => source.trim().replace(/;\s*$/, '');

// The JavaScript that goes between `const ctx = …` and the agent's code in every script. It adds
// ctx.kit with one lazy getter per kit: a kit is only built when the code first uses it, and a kit
// that cannot be built throws then, never while the script loads.
// helpers overrides the helper paths ({ xaml: 'C:\\…\\beedazzle-xaml.dll' }), for tests of fresh builds.
export async function kitPrelude({ arch = 'x64', helpers } = {}) {
  if (!ARCHES.has(arch)) throw new Error(`Unknown architecture ${arch}.`);
  sources ||= await readSources();
  const env = { arch, rules: KIT_RULES, helpers: { ...helperPaths(arch), ...helpers } };
  const factories = KITS.map(k => `    ${JSON.stringify(k)}: ${body(sources.kits[k])},`).join('\n');
  return `(function (ctx) {
  'use strict';
  const env = ${JSON.stringify(env)};
  for (const name of Object.keys(env.rules)) env.rules[name] = env.rules[name].map(rule => new RegExp(rule, 'i'));
  let lib = null;
  const common = ${body(sources.common)};
  const library = () => lib || (lib = common(ctx, env));
  const factories = {
${factories}
  };
  const built = {};
  const kit = {};
  for (const name of Object.keys(factories)) {
    Object.defineProperty(kit, name, {
      enumerable: true,
      get() {
        if (built[name]) return built[name];
        try { return built[name] = factories[name](library(), ctx); }
        catch (error) { throw new Error('The ' + name + ' kit could not start: ' + (error && error.message || error)); }
      },
    });
  }
  // The kits that apply to this process, most specific first.
  Object.defineProperty(kit, 'available', { value() {
    const modules = Process.enumerateModules();
    return Object.keys(factories).filter(name => { try { return kit[name].detect(modules); } catch (error) { return false; } });
  } });
  ctx.kit = kit;
})(ctx);
`;
}
