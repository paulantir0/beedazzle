// Which UI framework a Windows app is built with, and which apps the native engine refuses, with the
// message the person sees. Pure functions over names the caller gathered: module names (loaded in
// the running process when Windows lets BeeDazzle read them, else the program's imports and the DLLs
// beside it), .NET references and resource markers from pe.mjs, a packaged app's manifest
// (manifests.mjs), and the probe of the process.
// Contract: docs/WINDOWS-NATIVE.md ("Discovery", "Refuse with a clear message").

const base = name => String(name || '').split(/[\\/]/).pop().toLowerCase();
const any = (names, re) => names.find(n => re.test(n)) || null;

// Most specific first. `evidence` says what decided it, for discover_app.
const RULES = [
  ['java', ({ names, exe }) => any(names, /^jvm\.dll$/) || (/^javaw?\.exe$/.test(exe) ? exe : null)],
  ['flutter', ({ names }) => any(names, /^flutter_windows\.dll$/)],
  ['qt6', ({ names }) => any(names, /^qt6(core|gui|widgets)d?\.dll$/)],
  ['qt5', ({ names }) => any(names, /^qt5(core|gui|widgets)d?\.dll$/)],
  // A package that depends on WinUI 2 (Microsoft.UI.Xaml.*) or WinUI 3 (Microsoft.WindowsAppRuntime.*)
  // is XAML before it runs; Microsoft.VCLibs, which every packaged C++ app has, says nothing.
  ['xaml', ({ names, references, packages }) => any(names, /^(microsoft|windows)\.ui\.xaml\.dll$/) || references.find(r => /^(Microsoft\.UI\.Xaml|Microsoft\.WinUI|Microsoft\.WindowsAppSDK|Microsoft\.Maui)$/.test(r)) || packages.find(p => /^Microsoft\.(UI\.Xaml|WindowsAppRuntime)\./i.test(p)) || null],
  ['wpf', ({ names, references }) => any(names, /^(presentationframework|presentationcore|wpfgfx_(v0400|cor3))(\.ni)?\.dll$/) || references.find(r => /^Presentation(Framework|Core)$/.test(r)) || null],
  ['winforms', ({ names, references }) => any(names, /^system\.windows\.forms(\.ni)?\.dll$/) || references.find(r => r === 'System.Windows.Forms') || null],
  ['gtk', ({ names }) => any(names, /^libgtk-(3-0|4-1|win32-2\.0-0)\.dll$/)],
  ['wx', ({ names }) => any(names, /^wx(msw|base)\d+u?[\w-]*\.dll$/)],
  ['vcl', ({ names, rcdata }) => rcdata.find(r => /^(DVCLAL|PACKAGEINFO)$/i.test(r)) || any(names, /^(rtl|vcl)\d+\.bpl$|^borlndmm\.dll$/)],
  ['game', ({ names, exe }) => any(names, /^(unityplayer|gameassembly|d3d12|vulkan-1|steam_api(64)?|eossdk-win(64|32)-shipping|fmod(studio)?|bink2w(64|32)|nvngx_dlss|amd_ags_x64|xinput1_[34])\.dll$/) || (/-win(64|32)-shipping\.exe$/.test(exe) ? exe : null)],
  // A UWP app (not a desktop program in a package) draws with Windows.UI.Xaml, unless it is a game.
  ['xaml', ({ uwp }) => uwp ? 'UWP app' : null],
];

// { framework, evidence }. Anything else on Windows is a classic window program: 'win32'.
// packages: the names of the framework packages a packaged app depends on; uwp: it is a UWP app.
export function frameworkOf({ names = [], references = [], rcdata = [], exe = '', packages = [], uwp = false } = {}) {
  const input = { names: names.map(base), references, rcdata, exe: base(exe), packages, uwp };
  for (const [framework, test] of RULES) { const evidence = test(input); if (evidence) return { framework, evidence }; }
  return { framework: 'win32', evidence: null };
}

// What the window says about an app it can change, by framework: what the person can expect.
export const FRAMEWORK_NOTES = {
  win32: 'Windows app · changed while it runs',
  qt5: 'Qt app · changed while it runs', qt6: 'Qt app · changed while it runs',
  wpf: 'WPF app · changed while it runs', winforms: 'Windows Forms app · changed while it runs',
  xaml: 'WinUI app · changed while it runs',
  java: 'Java app · only small changes for now', flutter: 'Flutter app · only small changes for now',
  vcl: 'Delphi app · changed while it runs', wx: 'wxWidgets app · changed while it runs', gtk: 'GTK app · only small changes for now',
  game: 'Game · only small changes for now',
};

// Part of Windows: system processes, the shell and the pieces of the desktop. Never changed.
export const SYSTEM = new Set(['system', 'registry', 'smss.exe', 'csrss.exe', 'wininit.exe', 'winlogon.exe', 'services.exe', 'lsass.exe', 'lsaiso.exe', 'svchost.exe', 'dwm.exe',
  'fontdrvhost.exe', 'sihost.exe', 'ctfmon.exe', 'taskhostw.exe', 'runtimebroker.exe', 'dllhost.exe', 'conhost.exe', 'wudfhost.exe', 'audiodg.exe', 'spoolsv.exe',
  'searchindexer.exe', 'searchhost.exe', 'searchapp.exe', 'startmenuexperiencehost.exe', 'shellexperiencehost.exe', 'shellhost.exe', 'textinputhost.exe', 'lockapp.exe',
  'logonui.exe', 'userinit.exe', 'consent.exe', 'werfault.exe', 'wermgr.exe', 'applicationframehost.exe', 'smartscreen.exe', 'sgrmbroker.exe', 'taskmgr.exe',
  'widgets.exe', 'widgetservice.exe', 'systemsettings.exe', 'securityhealthsystray.exe', 'mmc.exe', 'regedit.exe', 'msiexec.exe', 'rundll32.exe', 'explorer.exe']);
// Security software: its own processes, which also protect themselves.
const SECURITY = /^(msmpeng|nissrv|mpcmdrun|mpdefendercoreservice|mssense|securityhealth\w*|sechealthui|avp|avpui|avgui|avastui|avastsvc|mbam\w*|bdagent|vsserv|ekrn|egui|mcshield|mcuicnt|ccsvchst|norton\w*|sophos\w*|savservice|csfalconservice|sentinel\w*|cyserver|cytray)\.exe$/;
// Web browsers: websites are the extension's.
const BROWSERS = /^(chrome|msedge|firefox|brave|opera|opera_gx|launcher|vivaldi|iexplore|arc|librewolf|waterfox|chromium|thorium|floorp|zen|palemoon|seamonkey|whale|yandex|browser|tor)\.exe$/;
const BROWSER_PATH = /\\(mozilla firefox|firefox|opera( gx)?|vivaldi|yandex|tor browser|librewolf|waterfox|floorp|zen browser|pale moon|seamonkey)\\/i;

// Anti-cheat: modules and files (in the program's folder and the folders above it) and Windows
// services and drivers. `SERVICES` is a .NET-compatible pattern (probe.ps1 runs it).
export const ANTI_CHEAT = [
  ['EasyAntiCheat', /easyanticheat|^eac_?launcher|^start_protected_game\.exe$/i],
  ['BattlEye', /^battleye$|^be(client|daisy|service|launcher)(_x64|_x86)?(\.(dll|sys|exe))?$/i],
  ['Riot Vanguard', /^(vgk|vgc|vgtray)(\.(sys|exe))?$|^riot vanguard$/i],
  ['FACEIT', /faceit/i],
  ['Ricochet', /ricochet|randgrid/i],
  ['nProtect GameGuard', /^gameguard$|^npgg|^gamemon|^npsc|nprotect/i],
  ['XIGNCODE', /xigncode|^x3\.xem$|^xhunter/i],
  ['PunkBuster', /punkbuster|^pnkbstr|^pb(cl|sv)\.dll$/i],
  ['mhyprot', /^mhyprot/i],
  ['EQU8', /equ8/i],
  ['Anti-Cheat Expert', /^ace-(base|game|core)|anticheatexpert/i],
  ['EA AntiCheat', /^eaanticheat/i],
  ['Hyperion', /^robloxplayerbeta\.exe$/i],
  // Any other anti-cheat module or driver; only files, so a folder that merely says so does not count.
  ['anti-cheat', /anti-?cheat[^\\/]*\.(dll|sys|exe)$/i],
];
export const ANTI_CHEAT_SERVICES = '^(EasyAntiCheat|EasyAntiCheat_EOS|EasyAntiCheatSys|BEService|BEDaisy|vgk|vgc|FACEIT|FACEITService|atvi-randgrid_\\w+|randgrid|npggsvc|xhunter1|PnkBstrA|PnkBstrB|PnkBstrK|mhyprot2|mhyprot3|EQU8_HELPER_\\w+|ACE-BASE|ACE-GAME|AntiCheatExpert Service)$';
// A named product first, so the message names it; the generic pattern only when none matches.
export function antiCheatIn(names = []) {
  const all = names.map(base);
  for (const [label, re] of ANTI_CHEAT) { const name = all.find(n => re.test(n)); if (name) return { label, name }; }
  return null;
}

// Game stores and their launchers. A launcher works inside the games it starts (overlays, its own
// checks) and an online game can get an account banned for a change, so both are refused, naming
// the store. `path` is tested on the program's path, first for every store in order; then `files` on
// the names in its folder and the folders above it (the store's own files in every game it installs).
const STORES = [
  { kind: 'game', product: 'Steam', path: /\\steamapps\\/i },
  { kind: 'launcher', product: 'Steam', path: /\\(steam|steamwebhelper|steamservice|gameoverlayui(64)?)\.exe$/i },
  { kind: 'game', product: 'Battle.net', path: /\\_(retail|classic|classic_era|ptr|beta)_\\/i, files: /^\.(build\.info|product\.db|flavor\.info)$/i },
  // Battle.net itself and Blizzard's Agent (ProgramData\Battle.net\Agent), which updates the games.
  { kind: 'launcher', product: 'Battle.net', path: /\\battle\.net\\|\\battle\.net( launcher)?\.exe$/i },
  { kind: 'launcher', product: 'Epic Games', path: /\\epic games\\(launcher|epic online services)\\|\\(epicgameslauncher|epiconlineservices\w*)\.exe$/i },
  { kind: 'game', product: 'Epic Games', path: /\\epic games\\/i, files: /^\.egstore$/i },
  { kind: 'launcher', product: 'EA', path: /\\electronic arts\\ea desktop\\|\\origin\\origin\.exe$|\\(eadesktop|ealauncher|eabackgroundservice)\.exe$/i },
  { kind: 'game', product: 'EA', path: /\\(ea games|origin games)\\/i, files: /^__installer$/i },
  { kind: 'game', product: 'Ubisoft Connect', path: /\\ubisoft game launcher\\games\\/i, files: /^(uplay|upc)_r\d_loader(64)?\.dll$/i },
  { kind: 'launcher', product: 'Ubisoft Connect', path: /\\ubisoft game launcher\\|\\(ubisoftconnect|upc|uplaywebcore)\.exe$/i },
  { kind: 'launcher', product: 'Riot Games', path: /\\riot client\\|\\riotclient\w*\.exe$/i },
  { kind: 'game', product: 'Riot Games', path: /\\riot games\\/i },
  // The Xbox app's games (XboxGames\<game>\Content) and Xbox Live games from the Microsoft Store.
  { kind: 'game', product: 'Xbox', path: /\\xboxgames\\/i, files: /^(microsoftgame|xboxservices)\.config$/i },
  { kind: 'game', product: 'GOG Galaxy', path: /\\gog galaxy\\games\\|\\gog games\\/i, files: /^goggame-\d+\.(info|dll)$/i },
  { kind: 'launcher', product: 'GOG Galaxy', path: /\\gog galaxy\\/i },
  { kind: 'launcher', product: 'Rockstar Games', path: /\\rockstar games\\(launcher|social club)\\/i },
  { kind: 'game', product: 'Rockstar Games', path: /\\rockstar games\\/i },
  { kind: 'launcher', product: 'Amazon Games', path: /\\amazon games\\app\\/i },
  { kind: 'game', product: 'Amazon Games', path: /\\amazon games\\library\\/i },
];
// Packaged apps by package name: Xbox's launchers and Microsoft's own games.
const GAME_PACKAGES = [
  ['launcher', 'Xbox', /^Microsoft\.(GamingApp|XboxApp)$/i],
  ['launcher', 'Minecraft', /^Microsoft\.4297127D64EC6$/i],
  ['game', 'Xbox', /^Microsoft\.(MinecraftUWP|MicrosoftSolitaireCollection|MicrosoftMahjong|MicrosoftMinesweeper|MicrosoftSudoku|MicrosoftJigsaw)$/i],
];
// Packages that are part of Windows although the Store updates them: Game Bar and its overlays.
const SYSTEM_PACKAGES = /^Microsoft\.(XboxGamingOverlay|XboxGameOverlay|XboxSpeechToTextOverlay|Xbox\.TCUI|XboxIdentityProvider|GamingServices)$/i;
// Whether a file name is one a game store leaves in its games (inspect.mjs keeps those it finds).
export const isGameFile = name => STORES.some(s => s.files?.test(base(name)));
// { kind: 'game' | 'launcher', product } or null. exe: the program's path; files: names in its
// folder and above; identity: its package name, if it is packaged.
export function gameIn({ exe = '', files = [], identity = '' } = {}) {
  for (const [kind, product, re] of GAME_PACKAGES) if (re.test(identity)) return { kind, product };
  for (const { kind, product, path } of STORES) if (path.test(exe)) return { kind, product };
  const all = files.map(base);
  for (const { kind, product, files: re } of STORES) if (re && all.some(n => re.test(n))) return { kind, product };
  return null;
}

// Windows integrity levels (the last part of the S-1-16-… label).
export const INTEGRITY = { untrusted: 0, low: 0x1000, medium: 0x2000, mediumPlus: 0x2100, high: 0x3000, system: 0x4000 };
const SERVICE_ACCOUNTS = new Set(['S-1-5-18', 'S-1-5-19', 'S-1-5-20']);

// The engine's answer for one app: null (it may attach) or { code, message }.
//   app: { name, exe, arch, framework, level, identity }  static facts (pe.mjs, frameworkOf, manifests.mjs)
//   place: { systemRoot, bundleDir }                       where Windows and BeeDazzle are installed
//   seen: { names, files }                                 modules and nearby files (antiCheatIn)
//   probe: { self, target?, services? } | null            BeeDazzle and the running process (probe.ps1)
export function refusal({ app = {}, place = {}, seen = {}, probe = null } = {}) {
  const name = app.name || 'This app', exe = String(app.exe || ''), file = base(exe);
  const inside = (root, f) => !!root && f.toLowerCase().startsWith(root.toLowerCase().replace(/\\?$/, '\\'));
  const refuse = (code, message) => ({ code, message });
  if (file === 'beedazzle.exe' || inside(place.bundleDir, exe)) return refuse('self', 'BeeDazzle doesn’t change itself.');
  if (file === 'explorer.exe') return refuse('system', 'File Explorer, the taskbar and the Start menu are part of Windows, so BeeDazzle doesn’t change them.');
  if (SYSTEM.has(file)) return refuse('system', `${name} is part of Windows, so BeeDazzle doesn’t change it.`);
  if (SECURITY.test(file)) return refuse('security', `${name} is security software, so BeeDazzle doesn’t change it.`);
  // Everything else in the Windows folder (System32, SysWOW64, SystemApps, …) too. Notepad and Paint
  // there only open their packaged apps, which the app list shows instead.
  if (inside(place.systemRoot, exe) && !/^(notepad|mspaint)\.exe$/.test(file) || SYSTEM_PACKAGES.test(app.identity || '')) return refuse('system', `${name} is part of Windows, so BeeDazzle doesn’t change it.`);
  if (BROWSERS.test(file) && (file !== 'launcher.exe' || BROWSER_PATH.test(exe)) || BROWSER_PATH.test(exe) && /\\(firefox|browser)\.exe$/i.test(exe)) {
    return refuse('browser', `${name} is a web browser. Change websites with the BeeDazzle extension in Chrome instead.`);
  }
  const cheat = antiCheatIn([...(seen.names || []), ...(seen.files || [])]);
  if (cheat) return refuse('anti_cheat', `${name} uses anti-cheat (${cheat.label}). Changing it could get your account banned, so BeeDazzle doesn’t change games with anti-cheat.`);
  const game = gameIn({ exe, files: seen.files || [], identity: app.identity || '' });
  if (game?.kind === 'launcher') {
    const who = ` ${name} `.toLowerCase().includes(` ${game.product.toLowerCase()} `) ? name : `${name} (${game.product})`;
    return refuse('game', `${who} is a game launcher. Changing it could get your account banned, so BeeDazzle doesn’t change game launchers.`);
  }
  const service = (probe?.services || [])[0];
  if (service && (game || app.framework === 'game')) return refuse('anti_cheat', `${name} looks like a game, and anti-cheat (${service}) is running on this computer. Changing it could get your account banned, so BeeDazzle doesn’t change it.`);
  // When in doubt, a game is refused: nothing on disk says whether it plays online.
  if (game) return refuse('game', `${name} is a game from ${game.product}. Changing it could get your account banned, so BeeDazzle doesn’t change games.`);
  if (app.framework === 'game') return refuse('game', `${name} looks like a game. Changing it could get your account banned, so BeeDazzle doesn’t change games.`);
  if (app.arch && !['x64', 'x86'].includes(app.arch)) return refuse('architecture', `${name} is built for ${app.arch.toUpperCase()} processors. BeeDazzle can change x64 and 32-bit apps for now.`);
  const self = probe?.self || {}, target = probe?.target || {};
  if (target.protected === true) return refuse('protected', `Windows protects ${name} from other apps, so BeeDazzle can’t change it.`);
  if (target.user && SERVICE_ACCOUNTS.has(target.user)) {
    return refuse('system', inside(place.systemRoot, exe) ? `${name} is part of Windows, so BeeDazzle doesn’t change it.` : `${name} runs as a system process, so BeeDazzle doesn’t change it.`);
  }
  if (target.session === 0 && self.session !== 0) return refuse('service', `${name} runs as a background service outside your session, so BeeDazzle doesn’t change it.`);
  const above = Number.isInteger(target.integrity) && Number.isInteger(self.integrity) ? target.integrity > self.integrity : target.elevated === true && self.elevated !== true;
  // Reading its modules was refused (access denied) although it is ours and not protected: Windows
  // does that only for a process above BeeDazzle's level (the probe without Add-Type cannot ask).
  const denied = !Number.isInteger(target.integrity) && target.modulesError === 5 && (!target.user || target.user === self.user) && self.elevated !== true;
  if (above || denied) return refuse('elevated', `${name} is running as administrator. BeeDazzle doesn’t run as administrator, so it can’t change it. Close ${name} and open it normally (not as administrator) to change it.`);
  if (target.user && self.user && target.user !== self.user) return refuse('other_user', `${name} runs under another Windows account, so BeeDazzle can’t change it.`);
  // Not running yet: a program whose manifest demands administrator rights always starts above an
  // ordinary BeeDazzle.
  if (!target.pid && app.level === 'requireAdministrator' && !(self.integrity >= INTEGRITY.high || self.elevated === true)) {
    return refuse('elevated', `${name} always runs as administrator. BeeDazzle doesn’t run as administrator, so it can’t change it.`);
  }
  return null;
}

// Whether a running process is above BeeDazzle: the `elevated` discover_app reports.
export function elevatedOf(probe) {
  const self = probe?.self || {}, target = probe?.target || {};
  if (Number.isInteger(target.integrity)) return target.integrity >= INTEGRITY.high || (Number.isInteger(self.integrity) && target.integrity > self.integrity);
  if (typeof target.elevated === 'boolean') return target.elevated;
  return null;
}
