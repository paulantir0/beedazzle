// Games, game launchers and anti-cheat, on every OS: what BeeDazzle never changes, with the words
// the person sees. A launcher works inside the games it starts and an online game can get an
// account banned for a change, so both are refused, naming the product; so is anything with
// anti-cheat. Used by the Windows native engine (windows-native/engine/policy.mjs), and before an
// Electron or CEF app is restarted with a debugging port: by the Windows and Linux adapters (they
// see the program and its folder) and by installed.mjs (a Mac app's bundle). Pure; paths may use
// / or \.

const base = name => String(name || '').split(/[\\/]/).pop().toLowerCase();

// Anti-cheat: modules and files (in the program's folder and the folders above it) and Windows
// services and drivers. `ANTI_CHEAT_SERVICES` is a .NET-compatible pattern (probe.ps1 runs it).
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

// Game stores and their launchers. `path` is tested on the program's path (\ separators; a Mac
// app's bundle or a Linux program counts too), first for every store in order; then `files` on the
// names in its folder and the folders above it (the store's own files in every game it installs).
const STORES = [
  { kind: 'game', product: 'Steam', path: /\\steamapps\\/i },
  { kind: 'launcher', product: 'Steam', path: /\\(steam|steamwebhelper|steamservice|gameoverlayui(64)?)\.exe$|\\steam\.app(\\|$)|\\steam(\.sh|webhelper)?$/i },
  { kind: 'game', product: 'Battle.net', path: /\\_(retail|classic|classic_era|ptr|beta)_\\/i, files: /^\.(build\.info|product\.db|flavor\.info)$/i },
  // Battle.net itself and Blizzard's Agent (ProgramData\Battle.net\Agent), which updates the games.
  { kind: 'launcher', product: 'Battle.net', path: /\\battle\.net\\|\\battle\.net( launcher)?\.exe$|\\battle\.net\.app(\\|$)/i },
  { kind: 'launcher', product: 'Epic Games', path: /\\epic games\\(launcher|epic online services)\\|\\(epicgameslauncher|epiconlineservices\w*)\.exe$|\\epic games launcher\.app(\\|$)/i },
  { kind: 'game', product: 'Epic Games', path: /\\epic games\\/i, files: /^\.egstore$/i },
  { kind: 'launcher', product: 'EA', path: /\\electronic arts\\ea desktop\\|\\origin\\origin\.exe$|\\(eadesktop|ealauncher|eabackgroundservice)\.exe$|\\(ea app|origin)\.app(\\|$)/i },
  { kind: 'game', product: 'EA', path: /\\(ea games|origin games)\\/i, files: /^__installer$/i },
  { kind: 'game', product: 'Ubisoft Connect', path: /\\ubisoft game launcher\\games\\/i, files: /^(uplay|upc)_r\d_loader(64)?\.dll$/i },
  { kind: 'launcher', product: 'Ubisoft Connect', path: /\\ubisoft game launcher\\|\\(ubisoftconnect|upc|uplaywebcore)\.exe$|\\ubisoft connect\.app(\\|$)/i },
  { kind: 'launcher', product: 'Riot Games', path: /\\riot client(\.app)?(\\|$)|\\riotclient\w*\.exe$/i },
  { kind: 'game', product: 'Riot Games', path: /\\riot games\\|\\league of legends\.app(\\|$)/i },
  // The Xbox app's games (XboxGames\<game>\Content) and Xbox Live games from the Microsoft Store.
  { kind: 'game', product: 'Xbox', path: /\\xboxgames\\/i, files: /^(microsoftgame|xboxservices)\.config$/i },
  { kind: 'game', product: 'GOG Galaxy', path: /\\gog galaxy\\games\\|\\gog games\\/i, files: /^goggame-\d+\.(info|dll)$/i },
  { kind: 'launcher', product: 'GOG Galaxy', path: /\\gog galaxy(\.app)?(\\|$)/i },
  { kind: 'launcher', product: 'Rockstar Games', path: /\\rockstar games\\(launcher|social club)\\/i },
  { kind: 'game', product: 'Rockstar Games', path: /\\rockstar games\\/i },
  { kind: 'launcher', product: 'Amazon Games', path: /\\amazon games\\app\\/i },
  { kind: 'game', product: 'Amazon Games', path: /\\amazon games\\library\\/i },
  // Linux and Mac launchers for the stores above (Heroic: Epic, GOG and Amazon; itch.io; Lutris).
  { kind: 'launcher', product: 'Heroic', path: /\\heroic(\\heroic)?$|\\heroic\.app(\\|$)/i },
  { kind: 'launcher', product: 'itch', path: /\\\.?itch\\itch$|\\itch\.app(\\|$)/i },
];
// By identity: a Windows package name, a Mac bundle ID, a flatpak ID or a snap name.
const IDENTITIES = [
  ['launcher', 'Xbox', /^Microsoft\.(GamingApp|XboxApp)$/i],
  ['launcher', 'Minecraft', /^Microsoft\.4297127D64EC6$/i],
  ['game', 'Xbox', /^Microsoft\.(MinecraftUWP|MicrosoftSolitaireCollection|MicrosoftMahjong|MicrosoftMinesweeper|MicrosoftSudoku|MicrosoftJigsaw)$/i],
  ['launcher', 'Steam', /^(com\.valvesoftware\.steam|steam)$/i],
  ['launcher', 'Battle.net', /^net\.battle\./i],
  ['launcher', 'Epic Games', /^com\.epicgames\.epicgameslauncher$/i],
  ['launcher', 'EA', /^com\.ea\.(origin|ealauncher|eadesktop|eaapp)$/i],
  ['launcher', 'Riot Games', /^com\.riotgames\.riotgames\.riotclient$/i],
  ['game', 'Riot Games', /^com\.riotgames\./i],
  ['launcher', 'GOG Galaxy', /^com\.gog\.galaxy$/i],
  ['launcher', 'Heroic', /^com\.heroicgameslauncher\.hgl$/i],
  ['launcher', 'itch', /^io\.itch\.(itch|mac)$/i],
  ['launcher', 'Lutris', /^net\.lutris\.lutris$/i],
];
// Whether a file name is one a game store leaves in its games (inspect.mjs keeps those it finds).
export const isGameFile = name => STORES.some(s => s.files?.test(base(name)));
// { kind: 'game' | 'launcher', product } or null. exe: the program's path (or a Mac app's bundle);
// files: names in its folder and above; identity: its package name, bundle ID, flatpak or snap.
export function gameIn({ exe = '', files = [], identity = '' } = {}) {
  for (const [kind, product, re] of IDENTITIES) if (re.test(identity)) return { kind, product };
  const where = String(exe).replace(/\//g, '\\');
  for (const { kind, product, path } of STORES) if (path.test(where)) return { kind, product };
  const all = files.map(base);
  for (const { kind, product, files: re } of STORES) if (re && all.some(n => re.test(n))) return { kind, product };
  return null;
}
// A game engine's or a game store's own library beside a program: a game, whatever draws its
// windows. Unlike the native engine's other game signals (vulkan-1.dll, d3d12.dll, …), Electron
// and Chromium never ship these.
export const gameEngineIn = (names = []) => names.map(base).find(n => /^(unityplayer|gameassembly|steam_api(64)?|eossdk-win(64|32)-shipping|bink2w(64|32))\.dll$|^(lib)?(unityplayer|steam_api)\.(so|dylib)$|-win(64|32)-shipping\.exe$/.test(n)) || null;

// The answer for one app: null, or { code, message } with the agreed words.
//   name, exe, identity       the app (identity: see gameIn)
//   names, files              its modules and the files in and above its folder
//   services                  anti-cheat services running now (probe.ps1)
//   framework                 'game' when its modules say it is one
export function gameRefusal({ name = 'This app', exe = '', names = [], files = [], identity = '', services = [], framework = '' } = {}) {
  const refuse = (code, message) => ({ code, message });
  const cheat = antiCheatIn([...names, ...files]);
  if (cheat) return refuse('anti_cheat', `${name} uses anti-cheat (${cheat.label}). Changing it could get your account banned, so BeeDazzle doesn’t change games with anti-cheat.`);
  const game = gameIn({ exe, files, identity });
  if (game?.kind === 'launcher') {
    const who = ` ${name} `.toLowerCase().includes(` ${game.product.toLowerCase()} `) ? name : `${name} (${game.product})`;
    return refuse('game', `${who} is a game launcher. Changing it could get your account banned, so BeeDazzle doesn’t change game launchers.`);
  }
  const service = services[0];
  if (service && (game || framework === 'game')) return refuse('anti_cheat', `${name} looks like a game, and anti-cheat (${service}) is running on this computer. Changing it could get your account banned, so BeeDazzle doesn’t change it.`);
  // When in doubt, a game is refused: nothing on disk says whether it plays online.
  if (game) return refuse('game', `${name} is a game from ${game.product}. Changing it could get your account banned, so BeeDazzle doesn’t change games.`);
  if (framework === 'game') return refuse('game', `${name} looks like a game. Changing it could get your account banned, so BeeDazzle doesn’t change games.`);
  return null;
}
