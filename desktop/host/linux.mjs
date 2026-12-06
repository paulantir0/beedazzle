import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile, spawn as spawnChild } from 'node:child_process';
import { promisify } from 'node:util';
import { defaultDataDir } from '../paths.mjs';

// The Linux adapter for desktop/host/host.mjs (contract: PLATFORMS.md). Discord ships official
// Linux builds (deb, rpm, tar, Snap, Flatpak); Notion has no official Linux app, so it is reported
// as not installed rather than guessed from unofficial wrappers.

const execFileP = promisify(execFile);
const SIZE = 1536, PDF_PAGES = 200, PDF_CHARS = 200000;
const QUIT_WAIT = 10000, START_WAIT = 15000;
const FLATPAK_DISCORD = 'com.discordapp.Discord';
const CHROMES = ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'brave-browser', 'microsoft-edge', 'microsoft-edge-stable', 'vivaldi'];

export const fail = text => Object.assign(new Error(text), { expected: true });

// Desktop Entry Exec quoting: quote every argument, escape " ` $ \ inside, double %, then apply
// the string-level backslash escaping that the spec applies before unquoting.
// https://specifications.freedesktop.org/desktop-entry-spec/latest/exec-variables.html
export function desktopExec(argv) {
  return argv.map(a => {
    if (/[\n\r\0]/.test(a)) throw new Error('Unsupported character in a launcher path.');
    const quoted = '"' + a.replace(/[\\"`$]/g, c => '\\' + c).replace(/%/g, '%%') + '"';
    return quoted.replace(/\\/g, '\\\\');
  }).join(' ');
}

export function pngSize(buffer) {
  if (buffer.length < 24 || !buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) || buffer.toString('ascii', 12, 16) !== 'IHDR') return null;
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

export function createAdapter({
  env = process.env, home = os.homedir(), fs = fsp, run = (file, args, opts) => execFileP(file, args, opts),
  spawn = spawnChild, kill = (pid, signal) => process.kill(pid, signal), now = Date.now,
  sleep = ms => new Promise(r => setTimeout(r, ms)), proc = '/proc', tmp = os.tmpdir(), installs: findInstalls,
} = {}) {
  const exists = p => fs.access(p).then(() => true, () => false);
  const which = async name => {
    for (const dir of (env.PATH || '').split(':').filter(d => path.isAbsolute(d))) {
      const candidate = path.join(dir, name);
      try { await fs.access(candidate, fsp.constants?.X_OK ?? 1); return candidate; } catch {}
    }
    return null;
  };
  const launchDetached = (file, args) => {
    const child = spawn(file, args, { detached: true, stdio: 'ignore', env });
    child.on?.('error', () => {});
    child.unref?.();
    return child;
  };

  // Each supported install: `id` is the stable path installed.mjs compares, `command` starts it,
  // `owns(exe, pid)` says whether a running executable belongs to it.
  async function discordInstalls() {
    const found = [];
    for (const dir of ['/usr/share/discord', '/opt/discord', '/opt/Discord', '/usr/lib/discord', path.join(home, '.local/share/discord'), path.join(home, 'Discord')]) {
      const exe = path.join(dir, 'Discord');
      if (await exists(exe)) found.push({ kind: 'native', id: exe, command: [exe], resources: path.join(dir, 'resources'), owns: async p => p === exe });
    }
    if (await exists('/snap/bin/discord')) {
      found.push({ kind: 'snap', id: '/snap/bin/discord', command: ['/snap/bin/discord'], resources: '/snap/discord/current/usr/share/discord/resources',
        owns: async p => /^\/snap\/discord\/[^/]+\/usr\/share\/discord\/Discord$/.test(p) });
    }
    for (const base of [path.join(home, '.local/share/flatpak'), '/var/lib/flatpak']) {
      const app = path.join(base, 'app', FLATPAK_DISCORD);
      if (!await exists(app)) continue;
      found.push({ kind: 'flatpak', id: app, command: ['flatpak', 'run', FLATPAK_DISCORD], resources: path.join(app, 'current/active/files/discord/resources'),
        owns: async (p, pid) => p === '/app/discord/Discord' && (await fs.readFile(`${proc}/${pid}/root/.flatpak-info`, 'utf8').catch(() => '')).includes(`name=${FLATPAK_DISCORD}`) });
      break;
    }
    return found;
  }
  // Tests (and only tests) pass `installs` to describe fake installs.
  const installs = findInstalls || (async app => app === 'discord' ? discordInstalls() : []);

  // One pass over /proc: every Discord browser process (no --type= switch) with its real
  // executable. Chromium rewrites its process title, so /proc/<pid>/cmdline is often one
  // space-joined string rather than NUL-separated arguments: switches are matched on the joined
  // text, and identity comes from the exe link, never from the command line. Called every 2 s,
  // so it reads cmdline first and resolves exe only for the few candidates.
  async function processes() {
    const out = [];
    let entries = [];
    try { entries = await fs.readdir(proc); } catch { return out; }
    for (const name of entries) {
      if (!/^\d+$/.test(name)) continue;
      const pid = Number(name);
      let raw;
      try { raw = await fs.readFile(`${proc}/${pid}/cmdline`, 'utf8'); } catch { continue; }
      if (!raw.includes('Discord')) continue;
      const cmdline = raw.split('\0').filter(Boolean).join(' ');
      if (/(^|\s)--type=/.test(cmdline)) continue;
      const exe = await fs.readlink(`${proc}/${pid}/exe`).catch(() => '');
      if (exe) out.push({ pid, exe: exe.replace(/ \(deleted\)$/, ''), cmdline });
    }
    return out;
  }
  const hasSwitch = (p, value) => new RegExp(`(^|\\s)${value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\s|$)`).test(p.cmdline);
  async function mainProcess(install, filter = () => true) {
    for (const p of await processes()) if (filter(p) && await install.owns(p.exe, p.pid)) return p;
    return null;
  }
  async function located(app) {
    const list = await installs(app);
    if (!list.length) return null;
    // Prefer the copy that is running, then the first found in the order above.
    for (const install of list) { const running = await mainProcess(install); if (running) return { install, running }; }
    return { install: list[0], running: null };
  }
  async function startTime(pid) {
    try {
      const stat = await fs.readFile(`${proc}/${pid}/stat`, 'utf8');
      const ticks = Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19]);
      const boot = Number(/^btime (\d+)$/m.exec(await fs.readFile(`${proc}/stat`, 'utf8'))?.[1]);
      return Number.isFinite(ticks) && boot ? boot * 1000 + Math.round(ticks * 10) : 0; // USER_HZ is 100 on Linux
    } catch { return 0; }
  }
  const alive = async (pid, started) => (await startTime(pid)) === started && started !== 0;
  const name = app => app === 'discord' ? 'Discord' : 'Notion';
  const known = app => app === 'discord' || app === 'notion';

  async function chrome() { for (const c of CHROMES) { const p = await which(c); if (p) return p; } return null; }

  return {
    os: 'linux',
    label: 'Linux',
    dataDir: () => defaultDataDir({ platform: 'linux', env, home }),
    async agentPath() {
      const dirs = [path.join(home, '.local/bin'), path.join(home, '.npm-global/bin'), path.join(home, '.bun/bin'), path.join(home, '.volta/bin'), path.join(home, '.local/share/pnpm'), '/usr/local/bin', '/snap/bin'];
      try {
        const versions = (await fs.readdir(path.join(home, '.nvm/versions/node'))).filter(v => /^v\d+\.\d+\.\d+$/.test(v))
          .sort((a, b) => b.slice(1).localeCompare(a.slice(1), 'en', { numeric: true }));
        if (versions[0]) dirs.push(path.join(home, '.nvm/versions/node', versions[0], 'bin'));
      } catch {}
      const present = [];
      for (const d of dirs) if (await exists(d)) present.push(d);
      return present;
    },
    async inventory(apps = []) {
      const ids = [...new Set(['discord', 'notion', ...apps])].sort();
      const result = [];
      for (const app of ids) {
        const found = known(app) ? await located(app) : null;
        result.push(found ? { app, installed: true, path: found.install.id, pid: found.running?.pid || 0 } : { app, installed: false, path: '', pid: 0 });
      }
      return result;
    },
    async launch({ app, expectedPID = 0, port } = {}) {
      if (!known(app) || !Number.isInteger(port) || port < 1024 || port > 65535) throw fail('Install the app first, then refresh BeeDazzle.');
      const found = await located(app);
      if (!found) throw fail(app === 'notion' ? 'Notion has no official Linux app.' : 'Install Discord first, then refresh BeeDazzle.');
      const { install, running } = found;
      if ((running?.pid || 0) !== (expectedPID || 0)) throw fail('The app restarted while connecting. Click Reconnect.');
      if (running) {
        // SIGTERM is the normal "please quit" on Linux; Electron saves and exits on it. It is
        // never followed by SIGKILL: an app that stays open is the user's to close.
        const started = await startTime(running.pid);
        try { kill(running.pid, 'SIGTERM'); } catch (e) { if (e.code !== 'ESRCH') throw fail(`${name(app)} declined to quit. Quit it yourself, then click Reconnect.`); }
        const until = now() + QUIT_WAIT;
        while (await alive(running.pid, started) && now() < until) await sleep(100);
        if (await alive(running.pid, started)) throw fail(`${name(app)} is still open. Finish any upload or call, quit it from its tray icon, then click Reconnect. BeeDazzle never force-quits apps.`);
      }
      const flag = `--remote-debugging-port=${port}`;
      launchDetached(install.command[0], [...install.command.slice(1), '--remote-debugging-address=127.0.0.1', flag]);
      const until = now() + START_WAIT;
      while (now() < until) {
        const started = await mainProcess(install, p => hasSwitch(p, flag));
        if (started) return { pid: started.pid, path: install.id };
        await sleep(250);
      }
      throw fail(`${name(app)} did not start. Open it normally and click Reconnect.`);
    },
    async focus(app) {
      const found = known(app) ? await located(app) : null;
      if (!found) throw fail(`Install ${name(app)} first.`);
      if (found.running) return; // Linux desktops don't let one app raise another's window reliably.
      launchDetached(found.install.command[0], found.install.command.slice(1));
    },
    async metadata(app) {
      const found = known(app) ? await located(app) : null;
      if (!found) throw fail(known(app) ? `Install ${name(app)} first.` : 'Unknown app identifier.');
      let version = 'unknown', build = 'unknown';
      try { const info = JSON.parse(await fs.readFile(path.join(found.install.resources, 'build_info.json'), 'utf8')); version = String(info.version || 'unknown'); build = String(info.releaseChannel || 'unknown'); } catch {}
      const pid = found.running?.pid || 0;
      return { bundleID: app, name: name(app), path: found.install.id, executable: found.running?.exe || found.install.command[0], version, build, runtime: 'electron', pid,
        startedAt: pid ? await startTime(pid) : 0, processIdentitySource: 'kernel', accessibility: false,
        accessibilityClient: { granted: false, message: 'The Linux app changes Discord through its web frontend. Native accessibility controls are available in the Mac app only.' } };
    },
    async preview({ data, mime } = {}) {
      if (typeof data !== 'string' || data.length > 14 * 1024 * 1024) throw fail('Invalid attachment data.');
      const bytes = Buffer.from(data, 'base64');
      if (!bytes.length || bytes.length > 10 * 1024 * 1024) throw fail('Invalid attachment data.');
      const dir = await fs.mkdtemp(path.join(tmp, 'beedazzle-preview-'));
      try {
        const input = path.join(dir, 'input');
        await fs.writeFile(input, bytes, { mode: 0o600 });
        if (mime === 'application/pdf') {
          const pdftotext = await which('pdftotext');
          if (!pdftotext) throw fail('Reading PDFs needs pdftotext. Install poppler-utils (sudo apt install poppler-utils), then try again.');
          let pages = 0;
          const pdfinfo = await which('pdfinfo');
          if (pdfinfo) { try { pages = Number(/^Pages:\s+(\d+)/m.exec((await run(pdfinfo, [input], { timeout: 20000, maxBuffer: 1 << 20 })).stdout)?.[1]) || 0; } catch {} }
          let stdout;
          try { ({ stdout } = await run(pdftotext, ['-l', String(PDF_PAGES), '-enc', 'UTF-8', input, '-'], { timeout: 60000, maxBuffer: 64 << 20 })); }
          catch { throw fail('This PDF is unreadable or password protected.'); }
          const text = stdout.split('\f').map((page, i) => page.trim() ? `\n[Page ${i + 1}]\n${page}` : '').join('');
          return { text: text.slice(0, PDF_CHARS), pages, truncated: text.length > PDF_CHARS || pages > PDF_PAGES };
        }
        const format = { 'image/png': 'png', 'image/jpeg': 'jpeg', 'image/gif': 'gif', 'image/webp': 'webp', 'image/heic': 'heic' }[mime];
        if (!format) throw fail('Image preview is unavailable for this file type.');
        const size = format === 'png' ? pngSize(bytes) : null;
        if (size && size.width <= SIZE && size.height <= SIZE) return { image: bytes.toString('base64'), ...size };
        const output = path.join(dir, 'preview.png');
        const magick = await which('magick'), convert = magick ? null : await which('convert'), pixbuf = await which('gdk-pixbuf-thumbnailer');
        // The format prefix pins the decoder to the type already sniffed from the bytes.
        if (magick || convert) await run(magick || convert, [`${format}:${input}${format === 'gif' ? '[0]' : ''}`, '-auto-orient', '-resize', `${SIZE}x${SIZE}>`, `png:${output}`], { timeout: 30000, maxBuffer: 1 << 20 }).catch(() => { throw fail('The image could not be decoded.'); });
        else if (pixbuf) await run(pixbuf, ['-s', String(SIZE), input, output], { timeout: 30000, maxBuffer: 1 << 20 }).catch(() => { throw fail('The image could not be decoded.'); });
        else throw fail('Image previews need ImageMagick (sudo apt install imagemagick).');
        const png = await fs.readFile(output), dims = pngSize(png);
        if (!dims || dims.width > SIZE || dims.height > SIZE) throw fail('Image preview could not be created.');
        return { image: png.toString('base64'), ...dims };
      } finally { await fs.rm(dir, { recursive: true, force: true }); }
    },
    autostart: {
      file() { const config = env.XDG_CONFIG_HOME && path.isAbsolute(env.XDG_CONFIG_HOME) ? env.XDG_CONFIG_HOME : path.join(home, '.config'); return path.join(config, 'autostart', 'beedazzle.desktop'); },
      async enabled() { return exists(this.file()); },
      async set(on, { command, args = [], icon } = {}) {
        const file = this.file();
        if (!on) { await fs.rm(file, { force: true }); return; }
        if (typeof command !== 'string' || !path.isAbsolute(command)) throw new Error('Unknown BeeDazzle location.');
        await fs.mkdir(path.dirname(file), { recursive: true });
        const entry = ['[Desktop Entry]', 'Type=Application', 'Name=BeeDazzle', 'Comment=Keeps your BeeDazzle changes in your apps', `Exec=${desktopExec([command, ...args])}`,
          ...(icon ? [`Icon=${icon}`] : []), 'Terminal=false', 'X-GNOME-Autostart-enabled=true', ''].join('\n');
        await fs.writeFile(file + '.tmp', entry, { mode: 0o644 }); await fs.rename(file + '.tmp', file);
      },
    },
    async openWindow(url) {
      const browser = await chrome();
      if (browser) launchDetached(browser, [`--app=${url}`]);
      else { const opener = await which('xdg-open'); if (!opener) throw fail('Open BeeDazzle’s address in your browser: no browser opener was found.'); launchDetached(opener, [url]); }
    },
    async openExternal(url) {
      if (!/^https:\/\//.test(String(url))) throw fail('Only web links can be opened.');
      const opener = await which('xdg-open'); if (!opener) throw fail('No browser opener was found.');
      launchDetached(opener, [url]);
    },
    async reveal(dir) {
      const opener = await which('xdg-open'); if (!opener) throw fail(`Open this folder yourself: ${dir}`);
      launchDetached(opener, [dir]);
    },
    async openExtensionsPage() {
      for (const c of CHROMES.slice(0, 4)) { const p = await which(c); if (p) { launchDetached(p, ['chrome://extensions']); return; } }
      throw fail('Install Google Chrome to add the BeeDazzle extension, then try again.');
    },
    downloads: { discord: 'https://discord.com/download', notion: null },
  };
}
