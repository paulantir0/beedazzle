import path from 'node:path';
import { ICON_SIZE, iconUrl, debugFlags, withFlags, mapLimit, DEBUG_SWITCH } from './apps.mjs';

// The app list of the Linux adapter (linux.mjs; contract in PLATFORMS.md): the apps the desktop's
// menu shows, read from Desktop Entry files, with each one's icon from the icon theme and whether
// it is built on Electron or Chromium/CEF, so BeeDazzle can relaunch it with a DevTools port the
// way it does Discord. Nothing here starts, signals or changes an app.
// https://specifications.freedesktop.org/desktop-entry-spec/latest/
// https://specifications.freedesktop.org/icon-theme-spec/latest/

// Files beside a Chromium binary that are never the app's main process.
export const HELPER = /^(chrome-sandbox|chrome_crashpad_handler|crashpad_handler|chrome-management-service|nacl_helper.*|zypak-.*|.*\.so(\.\d+)*)$/;
const SHELLS = new Set(['sh', 'bash', 'dash', 'zsh']);
// A program that runs a script: its binary says nothing about which app is running.
const INTERPRETER = /^(python[\d.]*|pypy[\d.]*|perl[\d.]*|ruby[\d.]*|node|nodejs|bun|deno|java|gjs|wish[\d.]*|tclsh[\d.]*|lua[\d.]*|luajit|php[\d.]*|bash|sh|dash|zsh|ksh|mono|dotnet|qmlscene)$/;
// Launchers whose Chromium frontend lives in the home folder (the Mac app knows the same one).
const FRONTENDS = { 'minecraft-launcher': { dir: '.minecraft/launcher', exe: 'minecraft-launcher' } };
// `flatpak run` options that take a value (when not written as --name=value).
const FLATPAK_VALUE = new Set(['--arch', '--branch', '--command', '--cwd', '--runtime', '--runtime-version', '--commit', '--runtime-commit', '--filesystem', '--nofilesystem',
  '--env', '--unset-env', '--socket', '--nosocket', '--device', '--nodevice', '--share', '--unshare', '--allow', '--disallow', '--talk-name', '--no-talk-name', '--own-name',
  '--system-talk-name', '--system-no-talk-name', '--system-own-name', '--add-policy', '--remove-policy', '--persist', '--app-path', '--usr-path', '--parent-pid', '--instance-id-fd', '--env-fd']);
// Folders an Electron/CEF app never lives in, skipped when looking through a snap or flatpak.
const SKIP_SEARCH = new Set(['locale', 'locales', 'icons', 'doc', 'docs', 'man', 'info', 'fonts', 'include', 'x86_64-linux-gnu', 'i386-linux-gnu', 'aarch64-linux-gnu',
  'arm-linux-gnueabihf', 'python2.7', 'python3', 'perl', 'perl5', 'gconv', 'gtk-2.0', 'gtk-3.0', 'gtk-4.0', 'girepository-1.0', 'gir-1.0', 'mime', 'themes', 'X11', 'meta',
  'snap', 'node_modules', 'resources', 'app.asar.unpacked', 'swiftshader', 'pixmaps', 'applications', 'glib-2.0', 'dri', 'gstreamer-1.0', 'gdk-pixbuf-2.0', 'terminfo',
  'zoneinfo', 'ca-certificates', 'ssl', 'licenses', 'metainfo', 'appdata', 'bash-completion', 'dbus-1', 'systemd', 'udev', 'polkit-1', 'sounds', 'help', 'gnome', 'qt5', 'qt6']);
const SEARCH_DEPTH = 4, SEARCH_BUDGET = 300;

// ---- Desktop Entry files ----

// String values: \s \n \t \r and \\ (applied before Exec's own quoting).
export const unescapeValue = value => String(value).replace(/\\([sntr\\;])/g, (_, c) => ({ s: ' ', n: '\n', t: '\t', r: '\r', '\\': '\\', ';': ';' })[c]);

// The keys of the [Desktop Entry] group, values unescaped. Other groups (actions) are ignored.
export function parseDesktopEntry(text) {
  const entry = Object.create(null);
  let group = null;
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    if (line.startsWith('[')) { if (group === 'Desktop Entry') break; group = line.slice(1, line.indexOf(']') > 0 ? line.indexOf(']') : undefined); continue; }
    if (group !== 'Desktop Entry') continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    if (!(key in entry)) entry[key] = unescapeValue(line.slice(eq + 1).trim());
  }
  return entry;
}

// Exec: arguments split on spaces, double quotes group (with \" \` \$ \\ inside), field codes
// (%f %U …) dropped and %% kept as %. The inverse of desktopExec() in linux.mjs. null: bad quoting.
export function parseExec(value) {
  const args = [];
  let cur = '', inToken = false, quoted = false, open = false;
  const text = String(value || '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (open) {
      if (c === '\\' && i + 1 < text.length && '"`$\\'.includes(text[i + 1])) { cur += text[++i]; continue; }
      if (c === '"') { open = false; continue; }
      cur += c; continue;
    }
    if (c === '"') { open = true; quoted = true; inToken = true; continue; }
    if (c === ' ' || c === '\t' || c === '\n') { if (inToken) args.push({ cur, quoted }); cur = ''; inToken = false; quoted = false; continue; }
    cur += c; inToken = true;
  }
  if (open) return null;
  if (inToken) args.push({ cur, quoted });
  const out = [];
  for (const a of args) {
    const v = a.cur.replace(/%(.)/g, (_, c) => c === '%' ? '%' : '');
    if (v || a.quoted) out.push(v);
  }
  return out;
}

// Exec's arguments as parseExec splits them, each with where it starts and ends in `value`;
// `kept` marks the ones parseExec returns (a lone field code like %U is not). null: bad quoting.
export function execTokens(value) {
  const text = String(value || ''), out = [];
  let cur = '', start = -1, quoted = false, open = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (open) {
      if (c === '\\' && i + 1 < text.length && '"`$\\'.includes(text[i + 1])) { cur += text[++i]; continue; }
      if (c === '"') { open = false; continue; }
      cur += c; continue;
    }
    if (c === '"') { if (start < 0) start = i; open = quoted = true; continue; }
    if (c === ' ' || c === '\t' || c === '\n') { if (start >= 0) out.push({ start, end: i, cur, quoted }); cur = ''; start = -1; quoted = false; continue; }
    if (start < 0) start = i;
    cur += c;
  }
  if (open) return null;
  if (start >= 0) out.push({ start, end: text.length, cur, quoted });
  return out.map(({ start, end, cur, quoted }) => {
    const value = cur.replace(/%(.)/g, (_, c) => c === '%' ? '%' : '');
    return { start, end, value, kept: !!(value || quoted) };
  });
}

// An Exec value with `flags` right after its program (argument `program` of parseExec's result)
// and any debugging switches it had removed. Field codes (%U …) stay where they were, so the app
// still gets the files and links it is opened with. null when there is no such argument.
export function execWithFlags(value, program, flags) {
  const tokens = execTokens(value), target = tokens?.filter(t => t.kept)[program];
  if (!target) return null;
  let out = String(value);
  for (const t of [...tokens].reverse()) {
    if (t === target) out = out.slice(0, t.end) + ' ' + flags.join(' ') + out.slice(t.end);
    else if (t.kept && t.start > target.end && DEBUG_SWITCH.test(t.value)) out = out.slice(0, t.start).replace(/[ \t]+$/, '') + out.slice(t.end);
  }
  return out;
}

// A desktop entry's text with its [Desktop Entry] Exec changed (`exec` gets the unescaped value
// and returns the new one, or null to give up) and its X-BeeDazzle-* keys replaced by `marks`.
// Every other line and group is kept as it was. null when there is no Exec to change.
export function rewriteEntry(text, exec, marks = {}) {
  const escape = v => String(v).replace(/\\/g, '\\\\').replace(/\n/g, '\\n');
  const out = [];
  let group = null, done = false;
  for (const raw of String(text).split('\n')) {
    const line = raw.replace(/\r$/, '').trim();
    if (line.startsWith('[')) { group = line.slice(1, line.indexOf(']') > 0 ? line.indexOf(']') : undefined); out.push(raw); continue; }
    const eq = line.indexOf('='), key = eq > 0 && !line.startsWith('#') ? line.slice(0, eq).trim() : null;
    if (group === 'Desktop Entry' && key?.startsWith('X-BeeDazzle-')) continue;
    if (group === 'Desktop Entry' && key === 'Exec' && !done) {
      done = true;
      const value = exec(unescapeValue(line.slice(eq + 1).trim()));
      if (value == null) return null;
      out.push('Exec=' + escape(value), ...Object.entries(marks).map(([k, v]) => `X-BeeDazzle-${k}=${escape(v)}`));
      continue;
    }
    out.push(raw);
  }
  return done ? out.join('\n') : null;
}

// Name[xx] lookup order for the message locale: lang_COUNTRY@MODIFIER, lang_COUNTRY, lang@MODIFIER, lang.
export function localeKeys(env) {
  const m = /^([a-zA-Z]{2,3})(?:_([a-zA-Z0-9]+))?(?:\.[^@]*)?(?:@(.+))?$/.exec(env.LC_ALL || env.LC_MESSAGES || env.LANG || '');
  if (!m) return [];
  const [, lang, country, modifier] = m, keys = [];
  if (country && modifier) keys.push(`${lang}_${country}@${modifier}`);
  if (country) keys.push(`${lang}_${country}`);
  if (modifier) keys.push(`${lang}@${modifier}`);
  keys.push(lang);
  return keys;
}
export function localized(entry, key, locales) {
  for (const l of locales) { const v = entry[`${key}[${l}]`]; if (v) return v; }
  return entry[key] || '';
}

const list = value => String(value || '').split(';').map(s => s.trim().toLowerCase()).filter(Boolean);
export function shownIn(entry, desktops) {
  const current = desktops.map(d => d.toLowerCase()), only = list(entry.OnlyShowIn), not = list(entry.NotShowIn);
  if (only.length && !only.some(d => current.includes(d))) return false;
  return !not.some(d => current.includes(d));
}

// ---- shell-script launchers ----

// The shell words of one command, with $VAR, ${VAR}, ${VAR:-x}, "$(dirname "$0")" and the like
// expanded where they can be known without running anything. A word that cannot be is
// { guess: '/rest' } when it is `$UNKNOWN/rest` (tried beside the script), else null. "$@" and
// friends are dropped. Stops at the end of the command (; & | < > ) or a comment).
export function shellWords(text, { vars = new Map(), self, real } = {}) {
  const out = [];
  let cur = '', has = false, bad = false, dropped = false, guess = null, i = 0;
  const flush = () => { if (has) out.push(!bad ? cur : guess !== null && !dropped && cur.startsWith('/') ? { guess: cur } : null); cur = ''; has = false; bad = false; dropped = false; guess = null; };
  const variable = name => name === '0' || name === 'BASH_SOURCE' ? self ?? null : vars.has(name) ? vars.get(name) : null;
  // $(dirname "$0"), $(dirname "$(readlink -f "$0")"), $(cd "$(dirname "$0")" && pwd), `readlink -f "$0"`:
  // only these commands, applied to the script's own path, are worked out.
  const substitute = inner => {
    const ref = [...inner.matchAll(/\$\{?(\w+)(?:\[0\])?\}?/g)].map(m => variable(m[1])).find(v => self && (v === self || v === real));
    const rest = inner.replace(/\$\{?\w+(\[\d+\])?\}?/g, ' ').replace(/[`"'()$]/g, ' ').split(/\s+|&&|;/).filter(Boolean);
    if (!ref || !rest.every(t => /^(dirname|readlink|realpath|cd|pwd|-[femP]+|--|>\/dev\/null|2>&1|2>\/dev\/null)$/.test(t))) return null;
    let p = rest.some(t => t === 'readlink' || t === 'realpath' || t === '-P') ? real : ref;
    for (let n = rest.filter(t => t === 'dirname').length; n > 0; n--) p = path.dirname(p);
    return p;
  };
  const paren = start => { // index after the ) matching the ( at start
    let depth = 0;
    for (let j = start; j < text.length; j++) { if (text[j] === '(') depth++; else if (text[j] === ')' && --depth === 0) return j + 1; }
    return text.length;
  };
  const dollar = () => { // at text[i] === '$'; returns the expansion (undefined for "$@", null when unknown) and moves i
    const n = text[i + 1];
    if (n === '(') { const end = paren(i + 1); const v = substitute(text.slice(i + 2, end - 1)); i = end; return v; }
    if (n === '{') {
      const end = text.indexOf('}', i + 2); const body = text.slice(i + 2, end < 0 ? text.length : end); i = end < 0 ? text.length : end + 1;
      if (/^BASH_SOURCE(\[0\])?$/.test(body)) return variable('BASH_SOURCE');
      const m = /^(\w+)(?::?[-=](.*))?$/.exec(body);
      if (!m) return null;
      if (/^(@|\*|[1-9]\d*)$/.test(m[1])) return undefined;
      const v = variable(m[1]);
      return v !== null && v !== '' ? v : m[2] !== undefined ? m[2] : null;
    }
    const m = /^(\w+|[@*#?$!-])/.exec(text.slice(i + 1));
    if (!m) { i++; return '$'; }
    i += 1 + m[1].length;
    if (/^(@|\*|[1-9]\d*)$/.test(m[1])) return undefined;
    return /^\w+$/.test(m[1]) ? variable(m[1]) : null;
  };
  const add = v => {
    if (v === undefined) { bad = true; dropped = true; has = true; return; }
    if (v === null) { guess = cur === '' && !bad ? '' : null; bad = true; has = true; return; }
    cur += v; has = true;
  };
  const tick = () => { const j = text.indexOf('`', i + 1); add(substitute(text.slice(i + 1, j < 0 ? text.length : j))); i = j < 0 ? text.length : j + 1; };
  while (i < text.length) {
    const c = text[i];
    if (c === ' ' || c === '\t') { flush(); i++; continue; }
    if (!has && c === '#') break;
    if (';&|<>)\n'.includes(c)) break;
    if (c === '\\') { cur += text[i + 1] || ''; has = true; i += 2; continue; }
    if (c === "'") { const j = text.indexOf("'", i + 1); if (j < 0) { bad = true; has = true; break; } cur += text.slice(i + 1, j); has = true; i = j + 1; continue; }
    if (c === '`') { tick(); continue; }
    if (c === '"') {
      has = true; i++;
      while (i < text.length && text[i] !== '"') {
        if (text[i] === '\\' && i + 1 < text.length) { cur += text[i + 1]; i += 2; continue; }
        if (text[i] === '$') { add(dollar()); continue; }
        if (text[i] === '`') { tick(); continue; }
        cur += text[i++];
      }
      i++; continue;
    }
    if (c === '$') { add(dollar()); continue; }
    cur += c; has = true; i++;
  }
  flush();
  return out;
}

// The programs a launcher script may run, in file order: `exec [-a name] [env VAR=x] program …`
// ({ exec: true }), then plain `[VAR=x] /abs/program …` lines, with simple VAR=value assignments
// before them taken into account.
const KEYWORDS = /^(if|then|else|elif|fi|for|while|until|do|done|case|esac|in|function|return|exit|test|\[|\[\[|echo|printf|export|unset|set|shift|cd|source|\.|local|read|trap|wait|true|false|:|eval)$/;
export function scriptTargets(text, { file, real, home, vars: initial = {} }) {
  const vars = new Map([['HOME', home], ...Object.entries(initial)]);
  const words = line => shellWords(line, { vars, self: file, real });
  const program = (w, k) => {
    if (w[k] === 'env' || (typeof w[k] === 'string' && w[k].endsWith('/env'))) { k++; while (k < w.length && typeof w[k] === 'string' && (/^[A-Za-z_]\w*=/.test(w[k]) || w[k].startsWith('-'))) k++; }
    return w[k] === undefined || w[k] === null ? null : { program: w[k], args: w.slice(k + 1).filter(x => typeof x === 'string') };
  };
  const execs = [], plain = [];
  for (const raw of String(text).split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const assign = /^(?:export\s+|readonly\s+|local\s+|declare(?:\s+-\w+)*\s+)?([A-Za-z_]\w*)=(.*)$/.exec(line);
    if (assign) {
      const w = words(assign[2] || "''");
      if (w.length <= 1) { if (typeof w[0] === 'string') vars.set(assign[1], w[0]); else vars.delete(assign[1]); continue; }
    }
    let matched = false;
    for (const m of line.matchAll(/(?:^|[;&|]\s*|\b(?:then|else|do)\s+)exec\s+(.*)$/g)) {
      matched = true;
      const w = words(m[1]);
      let k = 0;
      while (k < w.length && typeof w[k] === 'string' && /^-[a-z]+$/.test(w[k])) k += w[k] === '-a' ? 2 : 1;
      const found = program(w, k);
      if (found) execs.push({ ...found, exec: true });
    }
    if (matched) continue;
    const w = words(line);
    let k = 0;
    while (k < w.length && typeof w[k] === 'string' && /^[A-Za-z_]\w*=/.test(w[k])) k++;
    const found = program(w, k);
    if (found && (typeof found.program === 'object' || (path.isAbsolute(found.program) && !KEYWORDS.test(path.basename(found.program))))) plain.push({ ...found, exec: false });
  }
  return [...execs, ...plain];
}

// ---- snaps and flatpaks ----

// apps.<app>.command and version from meta/snap.yaml (only the few keys needed, by indentation).
export function snapYaml(text, app) {
  let inApps = false, current = null, command = null, version = null;
  for (const line of String(text).split('\n')) {
    if (/^\S/.test(line)) { inApps = /^apps:\s*$/.test(line); current = null; const v = /^version:\s*['"]?([^'"\s]+)/.exec(line); if (v) version = v[1]; continue; }
    if (!inApps) continue;
    const name = /^ {2}([\w.-]+):\s*$/.exec(line);
    if (name) { current = name[1]; continue; }
    const cmd = /^ {4}command:\s*(.+?)\s*$/.exec(line);
    if (cmd && current === app) command = cmd[1].replace(/^(['"])(.*)\1$/, '$2');
  }
  return { command, version };
}

export function flatpakRun(argv, at) {
  const opts = {};
  let i = at + 2;
  for (; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('-')) break;
    const [name, value] = a.includes('=') ? [a.slice(0, a.indexOf('=')), a.slice(a.indexOf('=') + 1)] : [a, FLATPAK_VALUE.has(a) ? argv[++i] : true];
    opts[name.replace(/^--/, '')] = value;
  }
  return { opts, appIndex: i, appId: argv[i] };
}

// ---- the list ----

export function createLinuxApps({ fs, env, home, which, run, tmp, snapRoot = '/snap', flatpakRoots, snapdDesktop = '/var/lib/snapd/desktop', theme, flatpakName = async () => null }) {
  const flatpaks = flatpakRoots || [path.join(home, '.local/share/flatpak'), '/var/lib/flatpak'];
  const exists = p => fs.access(p).then(() => true, () => false);
  const realpath = p => fs.realpath(p).catch(() => null);
  let listings = new Map();
  const listing = dir => { if (!listings.has(dir)) listings.set(dir, fs.readdir(dir, { withFileTypes: true }).catch(() => null)); return listings.get(dir); };
  const names = async dir => { const e = await listing(dir); return e && new Set(e.map(x => x.name)); };

  function dataDirs() {
    const abs = v => v && path.isAbsolute(v) ? v : null;
    const dirs = [abs(env.XDG_DATA_HOME) || path.join(home, '.local/share'), ...(env.XDG_DATA_DIRS || '/usr/local/share:/usr/share').split(':').filter(d => path.isAbsolute(d)),
      ...flatpaks.map(f => path.join(f, 'exports/share')), snapdDesktop];
    return [...new Set(dirs.map(d => path.resolve(d)))];
  }

  // Electron: resources/app.asar (or electron.asar, default_app.asar, or an unpacked resources/app
  // beside Chromium's .pak files). Chromium/CEF: libcef.so, or chrome_100_percent.pak with
  // resources.pak or snapshot_blob.bin (Chrome and the browsers built on it too).
  async function markers(dir) {
    const here = await names(dir);
    if (!here) return null;
    const pak = here.has('chrome_100_percent.pak') && (here.has('resources.pak') || here.has('snapshot_blob.bin'));
    if (here.has('resources')) {
      const res = await names(path.join(dir, 'resources')) || new Set();
      if (res.has('app.asar') || res.has('electron.asar') || res.has('default_app.asar') || (pak && res.has('app') && await exists(path.join(dir, 'resources/app/package.json'))))
        return { engine: 'electron', dir, resources: path.join(dir, 'resources') + '/' };
    }
    // CEF's binary directory isn't an Electron resources directory. Keep file: out of scope.
    if (here.has('libcef.so') || pak) return { engine: 'chromium', dir };
    return null;
  }
  async function near(file) {
    const dir = path.dirname(file);
    return await markers(dir) || (path.basename(dir) === 'bin' ? markers(path.dirname(dir)) : null);
  }
  // Breadth-first through a snap or flatpak, a bounded number of folders.
  async function search(root) {
    const queue = [[root, 0]];
    for (let seen = 0; queue.length && seen < SEARCH_BUDGET; seen++) {
      const [dir, depth] = queue.shift();
      const found = await markers(dir);
      if (found) return found;
      if (depth >= SEARCH_DEPTH) continue;
      const entries = (await listing(dir)) || [];
      for (const e of [...entries].sort((a, b) => a.name < b.name ? -1 : 1)) if (e.isDirectory() && !e.name.startsWith('.') && !SKIP_SEARCH.has(e.name)) queue.push([path.join(dir, e.name), depth + 1]);
    }
    return null;
  }
  // The text of a small shell script, '' for a script in another language (nothing in it is
  // followed), null for anything else. Binaries are never read beyond their first two bytes.
  async function script(file) {
    let handle;
    try {
      handle = await fs.open(file, 'r');
      const { size } = await handle.stat();
      if (!size || size > 256 * 1024) return null;
      const head = Buffer.alloc(2);
      await handle.read(head, 0, 2, 0);
      if (head.toString('latin1') !== '#!') return null;
      const all = Buffer.alloc(size);
      await handle.read(all, 0, size, 0);
      const text = all.toString('utf8');
      const [, first = '', second = ''] = /^#!\s*(\S+)(?:\s+(?:-\S+\s+)*(\S+))?/.exec(text) || [];
      const shell = path.basename(first) === 'env' ? second : path.basename(first);
      return SHELLS.has(path.basename(shell)) || shell === 'ksh' ? text : '';
    } catch { return null; } finally { await handle?.close().catch(() => {}); }
  }
  // Follows a program through symlinks and launcher scripts to the binary it runs, and the
  // Electron/Chromium folder beside it: { binary, found } (binary null when a script's target
  // could not be worked out, or when it is an interpreter such as python3, which says nothing
  // about the app). `map` turns an absolute path inside a sandbox into a real one.
  async function follow(file, { vars = {}, map = p => p } = {}, depth = 0) {
    const real = await realpath(file);
    if (!real) return null;
    const text = depth < 4 ? await script(real) : null;
    if (text === null) {
      if (INTERPRETER.test(path.basename(real))) return { binary: null, found: null, interpreter: true };
      const elsewhere = FRONTENDS[path.basename(real)];
      if (elsewhere) { const dir = path.join(home, elsewhere.dir), found = await markers(dir); if (found) return { binary: path.join(dir, elsewhere.exe), found }; }
      return { binary: real, found: await near(real) };
    }
    const results = [];
    for (const { program, exec } of scriptTargets(text, { file, real, home, vars })) {
      const options = typeof program === 'object' ? [path.join(path.dirname(real), program.guess), path.join(path.dirname(file), program.guess)]
        : path.isAbsolute(program) ? [map(program)] : program.includes('/') ? [path.join(path.dirname(real), program)] : [await which(program)];
      for (const option of options) {
        if (!option || option === real || !await exists(option)) continue;
        const next = await follow(option, { vars, map }, depth + 1);
        if (next?.found) return next;
        if (next) { if (exec) results.push(next); break; }
      }
    }
    const last = results.at(-1);
    return { binary: last?.binary || null, found: await near(real), interpreter: !!last?.interpreter };
  }

  async function desktopFiles(dir, prefix = '', depth = 0) {
    const out = [];
    for (const e of (await listing(dir)) || []) {
      const file = path.join(dir, e.name);
      if (e.isDirectory()) { if (depth < 3) out.push(...await desktopFiles(file, prefix + e.name + '-', depth + 1)); continue; }
      if (e.name.endsWith('.desktop')) out.push({ id: prefix + e.name, file });
    }
    return out.sort((a, b) => a.id < b.id ? -1 : 1);
  }
  async function readText(file, max) {
    try { const s = await fs.stat(file); if (!s.isFile() || s.size > max) return null; return await fs.readFile(file, 'utf8'); } catch { return null; }
  }
  const program = async p => path.isAbsolute(p) ? (await exists(p) ? p : null) : p.includes('/') ? null : which(p);

  // One desktop entry → an install record, or null when it is not a launchable app.
  async function entry({ id, file }, locales, desktops) {
    const text = await readText(file, 256 * 1024);
    if (text === null) return null;
    const e = parseDesktopEntry(text);
    if (e.Type !== 'Application' || e.NoDisplay === 'true' || e.Hidden === 'true' || e.Terminal === 'true' || !e.Exec || !shownIn(e, desktops)) return null;
    if (e.TryExec && !await program(e.TryExec)) return null;
    const name = localized(e, 'Name', locales).trim();
    const argv = parseExec(e.Exec);
    if (!name || !argv?.length || argv.some(a => /^--app-id=/.test(a))) return null; // a browser's web-app shortcut: the browser is listed itself
    // Leading `env VAR=x …`.
    let at = 0;
    if (path.basename(argv[0]) === 'env') {
      at = 1;
      while (at < argv.length && (/^[A-Za-z_]\w*=/.test(argv[at]) || argv[at].startsWith('-'))) at += ['-u', '--unset', '-C', '--chdir'].includes(argv[at]) ? 2 : 1;
    }
    if (at >= argv.length) return null;
    const command = [...argv];
    for (const i of new Set([0, at])) { const p = await program(command[i]); if (!p) return null; command[i] = p; }
    const record = { desktopId: id, base: id.replace(/\.desktop$/, ''), name, iconKey: e.Icon || '', file, command, program: at, cwd: e.Path && path.isAbsolute(e.Path) ? e.Path : undefined,
      kind: 'native', binary: null, engine: null, engineDir: null, resources: null, check: command[at] };
    const exe = command[at], base = path.basename(exe);
    let found = null;
    if (base === 'flatpak' && command[at + 1] === 'run') {
      const { opts, appIndex, appId } = flatpakRun(command, at);
      if (!appId || !/^[\w.-]+$/.test(appId)) return null;
      const roots = opts.system ? [flatpaks[1]] : opts.user ? [flatpaks[0]] : file.startsWith(path.join(flatpaks[1], 'exports')) ? [flatpaks[1], flatpaks[0]] : flatpaks;
      let install = null;
      for (const r of roots) if (r && await exists(path.join(r, 'app', appId))) { install = path.join(r, 'app', appId); break; }
      if (!install) return null;
      const deploy = typeof opts.arch === 'string' && typeof opts.branch === 'string' ? path.join(install, opts.arch, opts.branch, 'active') : path.join(install, 'current/active');
      const files = path.join(deploy, 'files'), realFiles = await realpath(files) || files;
      const inside = p => p.startsWith('/app/') ? path.join(files, p.slice(5)) : null;
      let cmd = typeof opts.command === 'string' ? opts.command : /^command=(.+)$/m.exec(await readText(path.join(deploy, 'metadata'), 64 * 1024) || '')?.[1]?.trim();
      const start = cmd ? (cmd.startsWith('/') ? inside(cmd) : path.join(files, 'bin', cmd)) : null;
      const followed = start && await exists(start) ? await follow(start, { map: inside }) : null;
      // Looked for through the whole app only when its command could not be followed: a plugin
      // that embeds CEF (OBS's browser source) does not make the app itself a Chromium app.
      found = followed?.found || (followed?.binary || followed?.interpreter ? null : await search(files));
      const rel = p => p && (p + '/').startsWith(realFiles + '/') ? path.relative(realFiles, p) : null;
      Object.assign(record, { kind: 'flatpak', flatpak: appId, program: appIndex, id: install, check: install,
        binaryRel: followed?.found && rel(followed.binary), engineRel: found ? rel(await realpath(found.dir) || found.dir) : null });
      // Drop the file-forwarding markers that surrounded the (removed) field codes.
      record.command = command.filter((a, i) => i <= appIndex || !['@@', '@@u'].includes(a));
    } else if (exe.startsWith(snapRoot + '/bin/') || (base === 'snap' && command[at + 1] === 'run')) {
      const cmd = base === 'snap' ? command.slice(at + 2).find(a => !a.startsWith('-')) : path.basename(exe);
      if (!cmd || !/^[\w-]+(\.[\w-]+)?$/.test(cmd)) return null;
      const [snap, app = snap] = cmd.split('.');
      const root = path.join(snapRoot, snap, 'current'), realRoot = await realpath(root);
      if (!realRoot) return null;
      const { command: snapCommand, version } = snapYaml(await readText(path.join(root, 'meta/snap.yaml'), 512 * 1024) || '', app);
      // The command's words that are files in the snap: wrappers first (desktop-launch, a
      // launcher script), the app last.
      let followed = null, program = null;
      for (const word of (snapCommand || '').split(/\s+/).filter(Boolean)) {
        const p = word.replace(/^\$\{?SNAP\}?(?=\/|$)/, root), abs = path.isAbsolute(p) ? p : path.join(root, p);
        if (!abs.startsWith(root + '/') || !await exists(abs)) continue;
        const next = await follow(abs, { vars: { SNAP: root } });
        if (next?.found) { followed = next; break; }
        if (next?.binary || next?.interpreter) program = next;
      }
      followed ||= program;
      found = followed?.found || (followed?.binary || followed?.interpreter ? null : await search(root));
      const rel = p => p && (p + '/').startsWith(realRoot + '/') ? path.relative(realRoot, p) : null;
      Object.assign(record, { kind: 'snap', snap, version, id: path.join(snapRoot, 'bin', cmd), program: base === 'snap' ? command.indexOf(cmd, at + 2) : at,
        binaryRel: followed?.found && rel(followed.binary), engineRel: found ? rel(await realpath(found.dir) || found.dir) : null });
    } else if (SHELLS.has(base) && command[at + 1] === '-c' && typeof command[at + 2] === 'string') {
      // sh -c "…": the debugging flags reach its last command as "$@".
      const words = shellWords(command[at + 2], { vars: new Map([['HOME', home]]) }).filter(w => typeof w === 'string' && !/^[A-Za-z_]\w*=/.test(w));
      const target = words[0] && await program(words[0]);
      const followed = target ? await follow(target) : null;
      found = followed?.found || null;
      Object.assign(record, { kind: 'native', shell: true, binary: followed?.binary || null, id: followed?.binary || exe });
    } else {
      const followed = await follow(exe);
      if (!followed) return null;
      found = followed.found;
      // `python3 /opt/tool/main.py`: the script, not the interpreter, names the install.
      const script = followed.interpreter ? command.slice(at + 1).find(a => path.isAbsolute(a)) : null;
      Object.assign(record, { binary: followed.binary, id: followed.binary || followed.found?.dir || (script && await realpath(script)) || await realpath(exe) || exe });
    }
    if (found) Object.assign(record, { engine: found.engine, engineDir: await realpath(found.dir) || found.dir, resources: found.resources });
    return record;
  }

  // Which running executable belongs to an install. The kernel gives /proc/<pid>/exe as the real
  // path (inside a flatpak, the path in its sandbox, /app/…; a snap's under /snap/<name>/<rev>/).
  function owner(r, learned) {
    const dirMatch = (exe, dir) => path.dirname(exe) === dir && !HELPER.test(path.basename(exe));
    if (r.kind === 'snap') {
      const prefix = path.join(snapRoot, r.snap) + '/';
      return async exe => {
        if (learned.has(exe)) return true;
        if (!exe.startsWith(prefix)) return false;
        const rel = exe.slice(prefix.length).replace(/^[^/]+\//, '');
        return r.binaryRel ? rel === r.binaryRel : r.engineRel !== null && r.engineRel !== undefined ? dirMatch(rel, r.engineRel || '.') : !HELPER.test(path.basename(exe));
      };
    }
    if (r.kind === 'flatpak') {
      return async (exe, pid) => {
        if (!exe.startsWith('/app/') && !learned.has(exe)) return false;
        if (await flatpakName(pid) !== r.flatpak) return false;
        if (learned.has(exe)) return true;
        return r.binaryRel ? exe === '/app/' + r.binaryRel : r.engineRel !== null && r.engineRel !== undefined ? dirMatch(exe, path.join('/app', r.engineRel)) : !HELPER.test(path.basename(exe));
      };
    }
    return async exe => learned.has(exe) || (r.binary ? exe === r.binary : r.engineDir ? dirMatch(exe, r.engineDir) : false);
  }

  // Everything the menu shows, as install records (see linux.mjs), in desktop-file-id order.
  async function scan(learn = () => new Set()) {
    listings = new Map();
    const locales = localeKeys(env), desktops = (env.XDG_CURRENT_DESKTOP || '').split(':').filter(Boolean);
    const seen = new Set(), files = [];
    for (const dir of dataDirs()) for (const f of await desktopFiles(path.join(dir, 'applications'))) { if (!seen.has(f.id)) { seen.add(f.id); files.push(f); } }
    const records = (await mapLimit(files, 8, f => entry(f, locales, desktops).catch(() => null))).filter(Boolean);
    for (const r of records) {
      const learned = { has: exe => learn(r).has(exe) };
      r.owns = owner(r, learned);
      r.start = () => [...r.command];
      r.debug = port => {
        if (!r.shell) return withFlags(r.command, r.program, debugFlags(port));
        const [cmd, ...rest] = r.command.slice(r.program + 2);
        return [...r.command.slice(0, r.program + 2), /"\$@"|\$@/.test(cmd) ? cmd : cmd + ' "$@"', ...(rest.length ? rest : ['sh']), ...debugFlags(port)];
      };
    }
    listings = new Map();
    return records;
  }

  // ---- icons ----

  const SIZES = [ICON_SIZE, 256, 48];
  const DEFAULT_HICOLOR = { inherits: [], dirs: [...[16, 22, 24, 32, 36, 48, 64, 72, 96, 128, 192, 256, 512].map(s => ({ dir: `${s}x${s}/apps`, size: s, scale: 1, scalable: false })), { dir: 'scalable/apps', size: 128, scale: 1, scalable: true }] };
  const rank = d => { const eff = d.size * d.scale, i = SIZES.indexOf(eff); return (d.scalable ? 3 : i >= 0 ? i : 4 + Math.abs(eff - ICON_SIZE) / 10000 + (eff < ICON_SIZE ? 0.5 : 0)) + (d.scale - 1) / 100; };
  let themes = new Map(), icons = new Map(), current, converter;

  function iconBases() { const data = dataDirs(); return { bases: [path.join(home, '.icons'), ...data.map(d => path.join(d, 'icons'))], pixmaps: [...new Set([...data.map(d => path.join(d, 'pixmaps')), '/usr/share/pixmaps'])] }; }
  // name → candidate files of one theme, best first.
  async function themeIndex(name) {
    if (themes.has(name)) return themes.get(name);
    const promise = (async () => {
      const bases = [];
      for (const base of iconBases().bases) if (await exists(path.join(base, name))) bases.push(base);
      let info = null;
      for (const base of bases) { const text = await readText(path.join(base, name, 'index.theme'), 1 << 20); if (text !== null) { info = parseTheme(text); break; } }
      if (!info) { if (name !== 'hicolor') return null; info = DEFAULT_HICOLOR; }
      const index = new Map();
      for (const d of info.dirs) for (const base of bases) {
        const entries = await fs.readdir(path.join(base, name, d.dir)).catch(() => null);
        for (const f of entries || []) {
          const m = /^(.+)\.(png|svg|xpm)$/.exec(f);
          if (!m) continue;
          if (!index.has(m[1])) index.set(m[1], []);
          index.get(m[1]).push({ file: path.join(base, name, d.dir, f), rank: rank(d) + (m[2] === 'xpm' ? 0.001 : 0) });
        }
      }
      for (const v of index.values()) v.sort((a, b) => a.rank - b.rank);
      return { inherits: info.inherits, index };
    })();
    themes.set(name, promise);
    return promise;
  }
  async function themeName() {
    if (current !== undefined) return current;
    let value = theme || null;
    if (!value) {
      const gsettings = await which('gsettings');
      if (gsettings) { try { value = /^'(.*)'$/.exec((await run(gsettings, ['get', 'org.gnome.desktop.interface', 'icon-theme'], { timeout: 3000, maxBuffer: 1 << 16 })).stdout.trim())?.[1]; } catch {} }
    }
    if (!value) value = /^\s*gtk-icon-theme-name\s*=\s*"?([^"\n]+?)"?\s*$/m.exec(await readText(path.join(env.XDG_CONFIG_HOME && path.isAbsolute(env.XDG_CONFIG_HOME) ? env.XDG_CONFIG_HOME : path.join(home, '.config'), 'gtk-3.0/settings.ini'), 1 << 16) || '')?.[1];
    current = value && /^[\w .+-]{1,100}$/.test(value) && !value.includes('..') ? value : null;
    return current;
  }
  async function candidates(name) {
    const chain = [];
    const visit = async t => { if (t === 'hicolor' || chain.includes(t) || chain.length > 16) return; const info = await themeIndex(t); if (!info) return; chain.push(t); for (const p of info.inherits) await visit(p); };
    const first = await themeName();
    if (first) await visit(first);
    chain.push('hicolor');
    for (const t of chain) { const found = (await themeIndex(t))?.index.get(name); if (found?.length) return found.slice(0, 4).map(x => x.file); }
    const out = [];
    for (const dir of iconBases().pixmaps) for (const ext of ['png', 'svg', 'xpm']) if (await exists(path.join(dir, `${name}.${ext}`))) out.push(path.join(dir, `${name}.${ext}`));
    return out;
  }
  async function convertTool() {
    if (converter !== undefined) return converter;
    for (const name of ['gdk-pixbuf-thumbnailer', 'rsvg-convert', 'magick', 'convert']) { const p = await which(name); if (p) return (converter = { name, path: p }); }
    return (converter = null);
  }
  // A 64 px PNG of an icon that is too large (or an XPM), with whatever the desktop has installed.
  async function shrink(file) {
    const tool = await convertTool();
    const ext = path.extname(file).slice(1).toLowerCase();
    if (!tool || (tool.name === 'rsvg-convert' && ext !== 'svg') || (['magick', 'convert'].includes(tool.name) && !['png', 'xpm'].includes(ext))) return null;
    const dir = await fs.mkdtemp(path.join(tmp, 'beedazzle-icon-'));
    try {
      const out = path.join(dir, 'icon.png'), size = String(ICON_SIZE);
      const args = tool.name === 'gdk-pixbuf-thumbnailer' ? ['-s', size, file, out] : tool.name === 'rsvg-convert' ? ['-w', size, '-h', size, '-a', '-o', out, file]
        : [`${ext}:${file}`, '-background', 'none', '-resize', `${size}x${size}`, `png:${out}`];
      await run(tool.path, args, { timeout: 5000, maxBuffer: 1 << 16 });
      return await fs.readFile(out);
    } catch { return null; } finally { await fs.rm(dir, { recursive: true, force: true }).catch(() => {}); }
  }
  async function readIcon(file) {
    try { const s = await fs.stat(file); if (!s.isFile() || s.size > 4 << 20) return null; return await fs.readFile(file); } catch { return null; }
  }
  function icon(key) {
    if (!key || typeof key !== 'string' || key.length > 4096) return Promise.resolve(null);
    if (!icons.has(key)) icons.set(key, (async () => {
      const name = key.replace(/\.(png|svg|svgz|xpm)$/i, '');
      const files = path.isAbsolute(key) ? [key] : name && !name.includes('/') ? await candidates(name) : [];
      let first = null;
      for (const file of files) {
        const bytes = await readIcon(file);
        if (!bytes) continue;
        first ||= file;
        const url = iconUrl(bytes);
        if (url) return url;
      }
      const png = first && await shrink(first);
      return png ? iconUrl(png) : null;
    })().catch(() => null));
    return icons.get(key);
  }
  function forget() { themes = new Map(); icons = new Map(); current = undefined; converter = undefined; }

  // One desktop file as an install record (null when it isn't a launchable app), with `program`
  // the index of the argument the debugging flags follow.
  const read = (file, id = path.basename(file)) => entry({ id, file }, localeKeys(env), (env.XDG_CURRENT_DESKTOP || '').split(':').filter(Boolean)).catch(() => null);

  return { scan, icon, forget, dataDirs, markers, follow, read };
}

// index.theme: Inherits, and each directory's Size, Scale and Type.
export function parseTheme(text) {
  const groups = new Map();
  let group = null;
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    if (line.startsWith('[') && line.endsWith(']')) { group = line.slice(1, -1); if (!groups.has(group)) groups.set(group, Object.create(null)); continue; }
    const eq = line.indexOf('=');
    if (group && eq > 0) { const k = line.slice(0, eq).trim(); if (!(k in groups.get(group))) groups.get(group)[k] = line.slice(eq + 1).trim(); }
  }
  const main = groups.get('Icon Theme') || Object.create(null);
  const split = v => String(v || '').split(',').map(s => s.trim()).filter(s => s && !s.includes('..') && !s.startsWith('/'));
  const dirs = [];
  for (const dir of new Set([...split(main.Directories), ...split(main.ScaledDirectories)])) {
    const g = groups.get(dir);
    const size = Number(g?.Size);
    if (!g || !(size > 0)) continue;
    dirs.push({ dir, size, scale: Number(g.Scale) > 0 ? Number(g.Scale) : 1, scalable: g.Type === 'Scalable' });
  }
  return { inherits: split(main.Inherits), dirs };
}
