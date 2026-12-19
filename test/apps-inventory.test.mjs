// The Linux app list (desktop/host/linux-apps.mjs) and the Linux adapter's app:<slug> support,
// on a fake system in a temp folder: desktop entries, fake app folders (app.asar, libcef.so,
// Chromium .pak files), a snap, flatpaks, icon themes and a fake /proc. No real process is
// listed, signalled or started.
import test from 'node:test';
import { allowedAppURL, captureRendererScope } from '../desktop/cdp.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { createAdapter, desktopExec } from '../desktop/host/linux.mjs';
import { parseDesktopEntry, parseExec, unescapeValue, localeKeys, localized, shownIn, shellWords, scriptTargets, snapYaml, flatpakRun, parseTheme, execTokens, execWithFlags, rewriteEntry } from '../desktop/host/linux-apps.mjs';
import { slug, assignIds, withFlags, iconUrl, sniffImage, isAppId, runtimeOf, ICON_MAX } from '../desktop/host/apps.mjs';

const ELF = Buffer.from([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1, 0, 0, 0, 0, 0]);
function png(size, pad = 0) {
  const b = Buffer.alloc(33 + pad);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8); b.write('IHDR', 12, 'ascii'); b.writeUInt32BE(size, 16); b.writeUInt32BE(size, 20);
  return b;
}
const SVG = '<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64"/></svg>\n';
const entry = fields => '[Desktop Entry]\n' + Object.entries(fields).map(([k, v]) => `${k}=${v}`).join('\n') + '\n';
const FLAGS = port => ['--remote-debugging-address=127.0.0.1', `--remote-debugging-port=${port}`];

test('Exec values: quoting, escapes and field codes, the inverse of desktopExec', () => {
  assert.deepEqual(parseExec('"/opt/My App/app" --flag %U'), ['/opt/My App/app', '--flag']);
  assert.deepEqual(parseExec('app --open-url bluray://%f 100%% "%U"'), ['app', '--open-url', 'bluray://', '100%', '']);
  assert.deepEqual(parseExec('a "b \\"c\\" \\$d \\`e\\`"'), ['a', 'b "c" $d `e`']);
  assert.equal(parseExec('a "unterminated'), null);
  assert.deepEqual(parseExec(unescapeValue('"a \\\\\\\\ b"')), ['a \\ b'], 'four backslashes in the file are one in the argument');
  for (const argv of [['/opt/Example App/app', '--x=1'], ['/usr/bin/app', 'a "quoted" word', '$HOME', '`tick`', 'back\\slash', '50%', '']]) {
    assert.deepEqual(parseExec(unescapeValue(desktopExec(argv))), argv);
  }
});

test('Exec with the debugging flags: right after the program, field codes and quoting kept, old flags replaced', () => {
  const f = FLAGS(9333);
  assert.equal(execWithFlags('/usr/bin/slack %U', 0, f), `/usr/bin/slack ${f.join(' ')} %U`);
  assert.equal(execWithFlags('env A=B /snap/bin/discord %U', 2, f), `env A=B /snap/bin/discord ${f.join(' ')} %U`);
  assert.equal(execWithFlags('flatpak run --branch=stable --command=discord com.discordapp.Discord @@u %U @@', 4, f), `flatpak run --branch=stable --command=discord com.discordapp.Discord ${f.join(' ')} @@u %U @@`);
  assert.equal(execWithFlags('"/opt/My App/app" --remote-debugging-port=1 --x -- %U', 0, f), `"/opt/My App/app" ${f.join(' ')} --x -- %U`);
  assert.equal(execWithFlags('"unterminated', 0, f), null);
  assert.equal(execWithFlags('/a', 3, f), null);
  // The same split as parseExec, with positions.
  const value = 'env "A B" %U x';
  assert.deepEqual(execTokens(value).filter(t => t.kept).map(t => value.slice(t.start, t.end)), ['env', '"A B"', 'x']);
  assert.deepEqual(execTokens(value).filter(t => t.kept).map(t => t.value), parseExec(value));
  // Only the [Desktop Entry] Exec changes; marks are replaced; values are escaped back.
  const text = '[Desktop Entry]\nName=Chat\nExec=chat %U\nX-BeeDazzle-Port=1\nIcon=chat\n\n[Desktop Action new]\nExec=chat --new\n';
  assert.equal(rewriteEntry(text, v => execWithFlags(v, 0, f), { App: 'app:chat', Port: 9333 }),
    `[Desktop Entry]\nName=Chat\nExec=chat ${f.join(' ')} %U\nX-BeeDazzle-App=app:chat\nX-BeeDazzle-Port=9333\nIcon=chat\n\n[Desktop Action new]\nExec=chat --new\n`);
  const slashed = rewriteEntry('[Desktop Entry]\nExec="/opt/a\\\\b/app" %F\n', v => execWithFlags(v, 0, f));
  assert.deepEqual(parseExec(parseDesktopEntry(slashed).Exec), ['/opt/a\\b/app', ...f]);
  assert.equal(rewriteEntry('[Desktop Entry]\nName=No exec\n', v => v), null);
});
test('desktop entries: the [Desktop Entry] group only, the first key wins, localized names and desktops', () => {
  const e = parseDesktopEntry('# comment\n[Desktop Entry]\nName=Example\nName[de]=Beispiel\nName[sr@latin]=Primer\nName=Second\nComment=a\\sb\\nc\n\n[Desktop Action new]\nName=New Window\nExec=other\n');
  assert.equal(e.Name, 'Example'); assert.equal(e.Comment, 'a b\nc'); assert.equal(e.Exec, undefined);
  assert.deepEqual(localeKeys({ LANG: 'de_DE.UTF-8' }), ['de_DE', 'de']);
  assert.deepEqual(localeKeys({ LANG: 'en_US.UTF-8', LC_MESSAGES: 'sr_RS.UTF-8@latin' }), ['sr_RS@latin', 'sr_RS', 'sr@latin', 'sr']);
  assert.deepEqual(localeKeys({ LANG: 'C.UTF-8' }), []);
  assert.equal(localized(e, 'Name', localeKeys({ LC_ALL: 'de_AT.UTF-8' })), 'Beispiel');
  assert.equal(localized(e, 'Name', localeKeys({ LANG: 'sr_RS@latin' })), 'Primer');
  assert.equal(localized(e, 'Name', localeKeys({ LANG: 'fr_FR' })), 'Example');
  assert.equal(shownIn({ OnlyShowIn: 'KDE;' }, ['ubuntu', 'GNOME']), false);
  assert.equal(shownIn({ OnlyShowIn: 'gnome;KDE' }, ['ubuntu', 'GNOME']), true);
  assert.equal(shownIn({ NotShowIn: 'GNOME;' }, ['ubuntu', 'GNOME']), false);
  assert.equal(shownIn({ OnlyShowIn: 'KDE' }, []), false);
  assert.equal(shownIn({ NotShowIn: 'KDE' }, []), true);
});

test('launcher scripts are followed without running them', () => {
  const self = { self: '/usr/bin/example', real: '/opt/Example/example.sh' };
  assert.deepEqual(shellWords('"$(dirname "$(readlink -f "$0")")/Example" "$@"', self), ['/opt/Example/Example', null]);
  assert.deepEqual(shellWords('"$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/x"', self), ['/usr/bin/x']);
  assert.deepEqual(shellWords('"$UNKNOWN/app" $(cat "$0") ${MISSING:-/opt/default}', self), [{ guess: '/app' }, null, '/opt/default']);
  assert.deepEqual(shellWords("'$NOT' \"a b\" c\\ d # comment", self), ['$NOT', 'a b', 'c d']);
  // Chrome's wrapper: the binary beside the real script, after redirections that are not programs.
  const chrome = 'export WRAPPER="`readlink -f "$0"`"\nHERE="`dirname "$WRAPPER"`"\nexec < /dev/null\nexec > >(exec cat)\nexec -a "$0" "$HERE/browser" "$@"\n';
  assert.deepEqual(scriptTargets(chrome, { file: '/usr/bin/example-browser', real: '/opt/example/browser/wrapper', home: '/home/a' }).filter(t => t.exec && typeof t.program === 'string' && t.program.startsWith('/')),
    [{ program: '/opt/example/browser/browser', args: [], exec: true }]);
  // A variable set earlier, env in front, and a plain (non-exec) command line run with a variable.
  assert.deepEqual(scriptTargets('APP_DIR=/opt/Example\nexec env FOO=1 "$APP_DIR/app" --x "$@"\n', { file: '/f', real: '/f', home: '/h' }), [{ program: '/opt/Example/app', args: ['--x'], exec: true }]);
  assert.deepEqual(scriptTargets('ROOT="$(dirname "$(dirname "$(realpath "$0")")")"\nBIN="$ROOT/app"\nVAR=1 "$BIN" "$@"\nexit $?\n', { file: '/opt/E/bin/e', real: '/opt/E/bin/e', home: '/h' }),
    [{ program: '/opt/E/app', args: [], exec: false }]);
  assert.deepEqual(scriptTargets('exec "$SNAP/opt/app/app" "$@"', { file: '/f', real: '/f', home: '/h', vars: { SNAP: '/snap/example/current' } })[0].program, '/snap/example/current/opt/app/app');
});

test('snap.yaml, flatpak run and index.theme parsing', () => {
  const yaml = "name: example\nversion: '2.1'\napps:\n  example:\n    command: bin/launcher --x\n    plugs: [network]\n  helper:\n    command: bin/helper\nparts: {}\n";
  assert.deepEqual(snapYaml(yaml, 'example'), { command: 'bin/launcher --x', version: '2.1' });
  assert.deepEqual(snapYaml(yaml, 'helper').command, 'bin/helper');
  assert.deepEqual(flatpakRun(['/usr/bin/flatpak', 'run', '--branch=stable', '--command', 'notes', 'org.example.Notes', '@@u', '@@'], 0), { opts: { branch: 'stable', command: 'notes' }, appIndex: 5, appId: 'org.example.Notes' });
  const theme = parseTheme('[Icon Theme]\nName=Example\nInherits=Base,hicolor\nDirectories=48x48/apps,scalable/apps,../escape\nScaledDirectories=32x32@2x/apps\n\n[48x48/apps]\nSize=48\n\n[scalable/apps]\nSize=48\nType=Scalable\n\n[32x32@2x/apps]\nSize=32\nScale=2\n');
  assert.deepEqual(theme, { inherits: ['Base', 'hicolor'], dirs: [{ dir: '48x48/apps', size: 48, scale: 1, scalable: false }, { dir: 'scalable/apps', size: 48, scale: 1, scalable: true }, { dir: '32x32@2x/apps', size: 32, scale: 2, scalable: false }] });
});

test('shared helpers: ids, flags, icons', () => {
  assert.equal(slug('Visual Studio Code'), 'visual-studio-code');
  assert.equal(slug('Café Ünïcode!'), 'cafe-unicode');
  assert.equal(slug('__.leading'), 'leading');
  assert.equal(slug('com.example.App'), 'com.example.app');
  assert.equal(slug('x'.repeat(200)).length, 81);
  assert.equal(slug('微信'), '');
  const items = assignIds([{ n: 'a' }, { n: 'a' }, { n: 'b' }, { n: '' }], i => slug(i.n));
  assert.deepEqual(items.map(i => i.app), ['app:a', 'app:a-2', 'app:b', 'app:app']);
  assert.deepEqual(assignIds([{}, {}], () => 'y'.repeat(81)).map(i => i.app.length), [85, 85]);
  for (const i of [...items, { app: 'app:' + 'y'.repeat(79) + '-2' }]) assert.ok(isAppId(i.app), i.app);
  assert.ok(!isAppId('app:Bad') && !isAppId('app:-x') && !isAppId('discord') && !isAppId('app:' + 'z'.repeat(82)));
  assert.deepEqual(withFlags(['app', '--a', '--', 'url'], 0, FLAGS(9)), ['app', '--a', ...FLAGS(9), '--', 'url']);
  assert.deepEqual(withFlags(['flatpak', 'run', 'org.x', '--y'], 2, FLAGS(9)), ['flatpak', 'run', 'org.x', '--y', ...FLAGS(9)]);
  assert.equal(sniffImage(png(64)), 'image/png');
  assert.equal(sniffImage(Buffer.from(SVG)), 'image/svg+xml');
  assert.equal(sniffImage(Buffer.from('<!-- c -->\n<svg viewBox="0 0 1 1"></svg>')), 'image/svg+xml');
  assert.equal(sniffImage(Buffer.from('/* XPM */')), null);
  assert.match(iconUrl(png(64)), /^data:image\/png;base64,/);
  assert.equal(iconUrl(png(256, 40000)), null, 'over the cap');
  assert.ok(iconUrl(png(64, 20000)).length <= ICON_MAX);
  assert.deepEqual(['electron', 'chromium', null].map(runtimeOf), ['electron', 'cef', 'native']);
});

// ---- a fake Linux system ----

async function world({ running = true, discord = true } = {}) {
  const R = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'bd-apps-test-')));
  const p = (...x) => path.join(R, ...x);
  const put = async (file, data = '', mode) => { await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, data); if (mode) await fs.chmod(file, mode); };
  const link = async (target, file) => { await fs.mkdir(path.dirname(file), { recursive: true }); await fs.symlink(target, file); };
  const exe = file => put(file, ELF, 0o755);
  const script = (file, text) => put(file, text, 0o755);
  const HOME = p('home'), USER_APPS = p('home/.local/share/applications'), APPS = p('usr/share/applications');

  // PATH programs.
  for (const name of ['flatpak', 'python3', 'sh', 'gdk-pixbuf-thumbnailer']) await exe(p('bin', name));
  // Electron app behind a symlink on PATH, with a renderer and a zygote that are not the main process.
  await exe(p('opt/Chat/chat')); await put(p('opt/Chat/resources/app.asar'), 'asar');
  await link(p('opt/Chat/chat'), p('bin/chat'));
  await put(p('usr/share/applications/chat.desktop'), entry({ Type: 'Application', Name: 'System Chat', Exec: 'chat %U' }));
  await put(path.join(USER_APPS, 'chat.desktop'), entry({ Type: 'Application', Name: 'Chat', 'Name[de]': 'Plaudern', Exec: 'chat %U', Icon: 'chat' }));
  await put(path.join(USER_APPS, 'chat-work.desktop'), entry({ Type: 'Application', Name: 'Chat Work', Exec: `sh -c "${p('opt/Chat/chat')} --profile work"`, Icon: 'chat' }));
  // CEF app started through a launcher script that execs the binary beside its real path.
  await script(p('opt/Player/player.sh'), '#!/bin/sh\nexec "$(dirname "$(readlink -f "$0")")/player-bin" "$@"\n');
  await exe(p('opt/Player/player-bin')); await put(p('opt/Player/libcef.so'), ELF); await put(p('opt/Player/player.svg'), SVG);
  await link(p('opt/Player/player.sh'), p('bin/player'));
  await put(path.join(APPS, 'player.desktop'), entry({ Type: 'Application', Name: 'Player', Exec: 'player %F', Icon: p('opt/Player/player.svg') }));
  // A Chromium browser with a bare -- before the URL field code.
  await exe(p('opt/Browser/browser')); await put(p('opt/Browser/chrome_100_percent.pak'), 'pak'); await put(p('opt/Browser/resources.pak'), 'pak');
  await put(path.join(APPS, 'browser.desktop'), entry({ Type: 'Application', Name: 'Browser', Exec: `${p('opt/Browser/browser')} --new-window -- %U`, Icon: 'browser' }));
  await put(p('usr/share/pixmaps/browser.png'), png(48));
  // A native app, several entries for it, one in a subfolder, and two whose ids clash once lower-cased.
  await exe(p('opt/Editor/editor'));
  await put(path.join(APPS, 'editor.desktop'), entry({ Type: 'Application', Name: 'Editor', Exec: `${p('opt/Editor/editor')} %F`, Icon: 'editor' }));
  await put(path.join(APPS, 'Foo Bar.desktop'), entry({ Type: 'Application', Name: 'Foo One', Exec: `${p('opt/Editor/editor')} --one` }));
  await put(path.join(APPS, 'foo-bar.desktop'), entry({ Type: 'Application', Name: 'Foo Two', Exec: `${p('opt/Editor/editor')} --two` }));
  await put(path.join(APPS, 'kde/thing.desktop'), entry({ Type: 'Application', Name: 'Thing', Exec: `${p('opt/Editor/editor')} --thing` }));
  await put(path.join(APPS, 'big.desktop'), entry({ Type: 'Application', Name: 'Big', Exec: `${p('opt/Editor/editor')} --big`, Icon: 'big' }));
  // A script run by an interpreter.
  await put(p('opt/tool/main.py'), 'print(1)\n');
  await put(path.join(APPS, 'pytool.desktop'), entry({ Type: 'Application', Name: 'Python Tool', Exec: `python3 ${p('opt/tool/main.py')}` }));
  // Entries that are not listed.
  await put(path.join(APPS, 'old.desktop'), entry({ Type: 'Application', Name: 'Old', Exec: p('opt/Editor/editor') }));
  await put(path.join(USER_APPS, 'old.desktop'), entry({ Type: 'Application', Name: 'Old', Exec: p('opt/Editor/editor'), Hidden: 'true' }));
  const skipped = {
    nodisplay: { NoDisplay: 'true' }, kdeonly: { OnlyShowIn: 'KDE;' }, notgnome: { NotShowIn: 'GNOME;' }, link: { Type: 'Link', URL: 'https://example.com' },
    terminal: { Terminal: 'true' }, tryexec: { TryExec: 'missing-program' }, missing: { Exec: p('opt/Nowhere/app') }, webapp: { Exec: `${p('opt/Browser/browser')} --app-id=abcdef` },
    beedazzle: { Name: 'BeeDazzle' }, noexec: { Exec: '' }, badquote: { Exec: '"unterminated' },
  };
  for (const [id, extra] of Object.entries(skipped)) await put(path.join(APPS, `${id}.desktop`), entry({ Type: 'Application', Name: 'Skipped ' + id, Exec: p('opt/Editor/editor'), ...extra }));
  // Discord, found by the adapter's own install list (injected here).
  await exe(p('opt/discord/Discord'));
  await put(path.join(APPS, 'discord.desktop'), entry({ Type: 'Application', Name: 'Discord', Exec: p('opt/discord/Discord'), Icon: 'discord' }));

  // A per-user flatpak (Electron, through a launcher script inside the sandbox) and a system one
  // whose own binary is native but which carries a CEF plugin.
  const notes = p('home/.local/share/flatpak/app/org.example.Notes');
  await link('x86_64/stable', path.join(notes, 'current'));
  await put(path.join(notes, 'x86_64/stable/active/metadata'), '[Application]\nname=org.example.Notes\ncommand=notes\n');
  await script(path.join(notes, 'x86_64/stable/active/files/bin/notes'), '#!/bin/sh\nexec /app/notes/notes "$@"\n');
  await exe(path.join(notes, 'x86_64/stable/active/files/notes/notes')); await put(path.join(notes, 'x86_64/stable/active/files/notes/resources/app.asar'), 'asar');
  await put(p('home/.local/share/flatpak/exports/share/applications/org.example.Notes.desktop'),
    entry({ Type: 'Application', Name: 'Notes', Exec: 'flatpak run --branch=stable --arch=x86_64 --command=notes --file-forwarding org.example.Notes @@u %U @@', Icon: 'org.example.Notes' }));
  await put(p('home/.local/share/flatpak/exports/share/icons/hicolor/64x64/apps/org.example.Notes.png'), png(64));
  const studio = p('var/lib/flatpak/app/org.example.Studio');
  await put(path.join(studio, 'current/active/metadata'), '[Application]\nname=org.example.Studio\ncommand=studio\n');
  await exe(path.join(studio, 'current/active/files/bin/studio')); await put(path.join(studio, 'current/active/files/lib/plugins/libcef.so'), ELF);
  await put(path.join(studio, 'current/active/files/lib/plugins/chrome_100_percent.pak'), 'pak'); await put(path.join(studio, 'current/active/files/lib/plugins/resources.pak'), 'pak');
  await put(p('var/lib/flatpak/exports/share/applications/org.example.Studio.desktop'), entry({ Type: 'Application', Name: 'Studio', Exec: 'flatpak run org.example.Studio' }));

  // Snaps: one whose launcher leads to its binary, one found by looking through the snap.
  await exe(p('snap/bin/notes2')); await exe(p('snap/bin/tool2'));
  await link('x1', p('snap/notes2/current'));
  await put(p('snap/notes2/x1/meta/snap.yaml'), "name: notes2\nversion: '2.1'\napps:\n  notes2:\n    command: bin/launcher\n");
  await script(p('snap/notes2/x1/bin/launcher'), '#!/bin/bash\nexec "$SNAP/opt/notes2/notes2" "$@"\n');
  await exe(p('snap/notes2/x1/opt/notes2/notes2')); await put(p('snap/notes2/x1/opt/notes2/resources/app.asar'), 'asar');
  await put(p('snap/notes2/x1/meta/gui/icon.png'), png(64));
  await link('x3', p('snap/tool2/current'));
  await put(p('snap/tool2/x3/meta/snap.yaml'), 'name: tool2\nversion: 3\napps:\n  tool2:\n    command: desktop-launch $SNAP/bin/start\n');
  await script(p('snap/tool2/x3/bin/start'), '#!/bin/sh\nexec "$UNKNOWN_DIR/run" "$@"\n');
  await exe(p('snap/tool2/x3/usr/share/tool2/tool2')); await put(p('snap/tool2/x3/usr/share/tool2/resources/app.asar'), 'asar');
  await exe(p('snap/tool2/x3/usr/share/tool2/chrome-sandbox'));
  await put(p('var/lib/snapd/desktop/applications/notes2_notes2.desktop'), entry({ Type: 'Application', Name: 'Notes 2', Exec: `${p('snap/bin/notes2')} %U`, Icon: p('snap/notes2/current/meta/gui/icon.png') }));
  await put(p('var/lib/snapd/desktop/applications/tool2_tool2.desktop'), entry({ Type: 'Application', Name: 'Tool 2', Exec: p('snap/bin/tool2') }));

  // Icons: the current theme inherits hicolor (which has no index.theme here); its 48 px icon
  // beats hicolor's, 64 px beats 256 px, and a 256 px icon over the size cap is scaled.
  await put(p('usr/share/icons/Example/index.theme'), '[Icon Theme]\nName=Example\nInherits=hicolor\nDirectories=48x48/apps\n\n[48x48/apps]\nSize=48\nType=Fixed\n');
  await put(p('usr/share/icons/Example/48x48/apps/editor.png'), png(48, 1));
  await put(p('usr/share/icons/hicolor/48x48/apps/editor.png'), png(48, 2));
  await put(p('usr/share/icons/hicolor/256x256/apps/chat.png'), png(256, 3));
  await put(p('usr/share/icons/hicolor/64x64/apps/chat.png'), png(64, 4));
  await put(p('usr/share/icons/hicolor/256x256/apps/big.png'), png(256, 60000));
  await put(p('usr/share/icons/hicolor/64x64/apps/discord.png'), png(64, 5));

  // /proc
  const PROC = p('proc');
  await put(path.join(PROC, 'stat'), 'cpu 1\nbtime 1700000000\n');
  await put(path.join(PROC, 'net/tcp'), '  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode\n');
  const procs = {
    async add(pid, exePath, argv, { start = 100, parent = 1, flatpak, socket } = {}) {
      const d = path.join(PROC, String(pid));
      await put(path.join(d, 'cmdline'), argv.join('\0') + '\0');
      await put(path.join(d, 'stat'), `${pid} (x) S ${parent} ${'0 '.repeat(17)}${start} 0 0`);
      await link(exePath, path.join(d, 'exe'));
      if (flatpak) await put(path.join(d, 'root/.flatpak-info'), `[Application]\nname=${flatpak}\n`);
      if (socket) await link(`socket:[${socket}]`, path.join(d, 'fd/3'));
    },
    remove: pid => fs.rm(path.join(PROC, String(pid)), { recursive: true, force: true }),
    async listen(port, inode) {
      await fs.appendFile(path.join(PROC, 'net/tcp'), `   0: 0100007F:${port.toString(16).toUpperCase().padStart(4, '0')} 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 ${inode} 1 0000000000000000 100 0 0 10 0\n`);
    },
  };
  if (running) {
    await procs.add(4100, p('opt/Chat/chat'), [p('opt/Chat/chat'), '--enable-features=X']);
    await procs.add(4101, p('opt/Chat/chat'), [p('opt/Chat/chat') + ' --type=renderer --lang=en'], { parent: 4100 });
    await procs.add(4200, '/app/notes/notes', ['/app/notes/notes'], { flatpak: 'org.example.Notes' });
    await procs.add(4201, '/app/notes/notes', ['/app/notes/notes'], { flatpak: 'org.example.Other' });
    await procs.add(4300, p('snap/notes2/x0/opt/notes2/notes2'), ['notes2']);
    await procs.add(4400, p('snap/tool2/x3/usr/share/tool2/chrome-sandbox'), ['chrome-sandbox']);
    await procs.add(4500, p('bin/python3'), ['python3', '/elsewhere/other.py']);
  }

  const signals = [], spawned = [], converted = [];
  let clock = 0, onSpawn = null, onKill = (pid) => procs.remove(pid);
  const env = { PATH: p('bin'), HOME, XDG_DATA_HOME: p('home/.local/share'), XDG_DATA_DIRS: p('usr/share'), XDG_CURRENT_DESKTOP: 'ubuntu:GNOME', LANG: 'de_DE.UTF-8', ELECTRON_RUN_AS_NODE: '1', NODE_OPTIONS: '--inspect' };
  const discordExe = p('opt/discord/Discord');
  const installs = async app => discord && app === 'discord' ? [{ kind: 'native', name: 'Discord', engine: 'electron', needle: 'Discord', id: discordExe, command: [discordExe], resources: p('opt/discord/resources'), owns: async x => x === discordExe }] : [];
  const make = (extra = {}) => createAdapter({
    env, home: HOME, proc: PROC, tmp: R, snapRoot: p('snap'), flatpakRoots: [p('home/.local/share/flatpak'), p('var/lib/flatpak')], snapdDesktop: p('var/lib/snapd/desktop'),
    iconTheme: 'Example', installs, now: () => clock, sleep: async ms => { clock += ms; },
    kill: (pid, signal) => { signals.push([pid, signal]); return onKill(pid); },
    spawn: (file, args, opts) => { spawned.push({ argv: [file, ...args], opts }); const child = new EventEmitter(); child.unref = () => {}; onSpawn?.([file, ...args]); return child; },
    run: async (file, args) => {
      if (path.basename(file) !== 'gdk-pixbuf-thumbnailer') throw new Error('unexpected ' + file);
      converted.push(args.slice(0, 3));
      await fs.writeFile(args[3], png(64, 6));
      return { stdout: '', stderr: '' };
    },
    ...extra,
  });
  return { R, p, put, procs, signals, spawned, converted, make, set spawnHook(fn) { onSpawn = fn; }, set killHook(fn) { onKill = fn; }, time: () => clock, done: () => fs.rm(R, { recursive: true, force: true }) };
}

test('listApps: what the menu shows, with ids, names, icons, engines, paths and running state', async () => {
  const w = await world();
  try {
    const a = w.make();
    const apps = await a.listApps();
    const { p } = w;
    const notes = p('home/.local/share/flatpak/app/org.example.Notes');
    assert.deepEqual(apps.map(({ icon, ...x }) => x), [
      { id: 'app:big', name: 'Big', engine: null, path: p('opt/Editor/editor'), running: false },
      { id: 'app:browser', name: 'Browser', engine: 'chromium', path: p('opt/Browser/browser'), running: false },
      { id: 'app:chat-work', name: 'Chat Work', engine: 'electron', path: p('opt/Chat/chat'), running: true },
      { id: 'discord', name: 'Discord', engine: 'electron', path: p('opt/discord/Discord'), running: false },
      { id: 'app:editor', name: 'Editor', engine: null, path: p('opt/Editor/editor'), running: false },
      { id: 'app:foo-bar', name: 'Foo One', engine: null, path: p('opt/Editor/editor'), running: false },
      { id: 'app:foo-bar-2', name: 'Foo Two', engine: null, path: p('opt/Editor/editor'), running: false },
      { id: 'app:org.example.notes', name: 'Notes', engine: 'electron', path: notes, running: true },
      { id: 'app:notes2_notes2', name: 'Notes 2', engine: 'electron', path: p('snap/bin/notes2'), running: true },
      { id: 'app:chat', name: 'Plaudern', engine: 'electron', path: p('opt/Chat/chat'), running: true },
      { id: 'app:player', name: 'Player', engine: 'chromium', path: p('opt/Player/player-bin'), running: false },
      { id: 'app:pytool', name: 'Python Tool', engine: null, path: p('opt/tool/main.py'), running: false },
      { id: 'app:org.example.studio', name: 'Studio', engine: null, path: p('var/lib/flatpak/app/org.example.Studio'), running: false },
      { id: 'app:kde-thing', name: 'Thing', engine: null, path: p('opt/Editor/editor'), running: false },
      { id: 'app:tool2_tool2', name: 'Tool 2', engine: 'electron', path: p('snap/bin/tool2'), running: false },
    ]);
    const icon = id => apps.find(x => x.id === id).icon;
    const bytes = id => Buffer.from(icon(id).split(',')[1], 'base64');
    assert.deepEqual(bytes('app:chat'), png(64, 4), 'hicolor 64 px before 256 px');
    assert.deepEqual(bytes('app:editor'), png(48, 1), 'the current theme before hicolor');
    assert.deepEqual(bytes('app:browser'), png(48), 'pixmaps');
    assert.deepEqual(bytes('app:org.example.notes'), png(64), 'flatpak exports');
    assert.deepEqual(bytes('app:notes2_notes2'), png(64), 'an absolute Icon path');
    assert.deepEqual(bytes('discord'), png(64, 5));
    assert.equal(icon('app:player'), 'data:image/svg+xml;base64,' + Buffer.from(SVG).toString('base64'));
    assert.deepEqual(bytes('app:big'), png(64, 6), 'scaled to 64 px');
    assert.deepEqual(w.converted, [['-s', '64', p('usr/share/icons/hicolor/256x256/apps/big.png')]]);
    for (const id of ['app:foo-bar', 'app:org.example.studio', 'app:pytool']) assert.equal(icon(id), null, id);
    for (const x of apps) assert.ok(!x.icon || x.icon.length <= ICON_MAX);

    // Cached until refresh: a removed entry stays, icons are not made again; running is fresh.
    await fs.rm(p('usr/share/applications/kde/thing.desktop'));
    await w.procs.remove(4100);
    const again = await a.listApps();
    assert.ok(again.some(x => x.id === 'app:kde-thing'));
    assert.equal(again.find(x => x.id === 'app:chat').running, false);
    assert.equal(w.converted.length, 1);
    const fresh = await a.listApps({ refresh: true });
    assert.ok(!fresh.some(x => x.id === 'app:kde-thing'));
    assert.equal(w.converted.length, 2);
    assert.deepEqual(fresh.filter(x => x.id !== 'app:kde-thing').map(x => x.id), again.filter(x => x.id !== 'app:kde-thing').map(x => x.id), 'ids are stable');
    assert.deepEqual(w.signals, []); assert.deepEqual(w.spawned, []);
  } finally { await w.done(); }
});

test('inventory: app:<slug> ids from the list (built without icons), with the main process', async () => {
  const w = await world();
  try {
    const a = w.make();
    assert.deepEqual(await a.inventory(['app:chat', 'app:org.example.notes', 'app:notes2_notes2', 'app:tool2_tool2', 'app:pytool', 'app:nope', 'app:Bad!', 'mac:com.example']), [
      { app: 'app:Bad!', installed: false, path: '', pid: 0 },
      { app: 'app:chat', installed: true, path: w.p('opt/Chat/chat'), pid: 4100 },
      { app: 'app:nope', installed: false, path: '', pid: 0 },
      { app: 'app:notes2_notes2', installed: true, path: w.p('snap/bin/notes2'), pid: 4300 },
      { app: 'app:org.example.notes', installed: true, path: w.p('home/.local/share/flatpak/app/org.example.Notes'), pid: 4200 },
      { app: 'app:pytool', installed: true, path: w.p('opt/tool/main.py'), pid: 0 },
      { app: 'app:tool2_tool2', installed: true, path: w.p('snap/bin/tool2'), pid: 0 },
      { app: 'discord', installed: true, path: w.p('opt/discord/Discord'), pid: 0 },
      { app: 'mac:com.example', installed: false, path: '', pid: 0 },
      { app: 'notion', installed: false, path: '', pid: 0 },
    ]);
    assert.deepEqual(w.converted, [], 'no icons for the inventory');
    // An install that disappears is reported as missing at once.
    await fs.rm(w.p('opt/tool/main.py'));
    await fs.rm(w.p('bin/python3'));
    assert.deepEqual(await a.inventory(['app:pytool']).then(r => r.find(x => x.app === 'app:pytool')), { app: 'app:pytool', installed: false, path: '', pid: 0 });
    // The main process is the root of the app's processes, not a launcher or helper beside it.
    await w.procs.add(4600, w.p('opt/Chat/chat'), [w.p('opt/Chat/chat')], { parent: 4100, start: 50 });
    assert.equal((await a.inventory(['app:chat'])).find(x => x.app === 'app:chat').pid, 4100);
  } finally { await w.done(); }
});

test('launch quits an app:<slug> with SIGTERM and relaunches it through its own launcher with the two flags', async () => {
  const w = await world();
  try {
    const a = w.make();
    w.spawnHook = argv => w.procs.add(4700, w.p('opt/Chat/chat'), [w.p('opt/Chat/chat') + ' ' + argv.slice(1).join(' ')], { start: 300 });
    await assert.rejects(a.launch({ app: 'app:chat', expectedPID: 4000, port: 9555 }), /restarted while connecting/);
    assert.deepEqual(w.signals, []);
    assert.deepEqual(await a.launch({ app: 'app:chat', expectedPID: 4100, port: 9555 }), { pid: 4700, path: w.p('opt/Chat/chat'), resources: w.p('opt/Chat/resources') + '/' });
    assert.deepEqual(w.signals, [[4100, 'SIGTERM']]);
    assert.deepEqual(w.spawned.map(s => s.argv), [[w.p('bin/chat'), ...FLAGS(9555)]]);
    const { opts } = w.spawned[0];
    assert.equal(opts.detached, true); assert.equal(opts.env.ELECTRON_RUN_AS_NODE, undefined); assert.equal(opts.env.NODE_OPTIONS, undefined); assert.equal(opts.env.LANG, 'de_DE.UTF-8');
    assert.equal((await a.inventory(['app:chat'])).find(x => x.app === 'app:chat').pid, 4700);
    const meta = await a.metadata('app:chat');
    assert.deepEqual({ ...meta, startedAt: undefined }, { bundleID: 'app:chat', name: 'Plaudern', path: w.p('opt/Chat/chat'), executable: w.p('opt/Chat/chat'), version: 'unknown', build: 'unknown',
      runtime: 'electron', engine: 'electron', pid: 4700, startedAt: undefined, processIdentitySource: 'kernel', accessibility: false,
      accessibilityClient: { granted: false, message: 'The Linux app changes apps through their web frontend. Native accessibility controls are available in the Mac app only.' } });
    assert.equal(meta.startedAt, 1700000000 * 1000 + 3000);
  } finally { await w.done(); }
});

test('launch: flags go before a bare --; flatpak run and sh -c keep their shape', async () => {
  const w = await world({ running: false });
  try {
    const a = w.make();
    w.spawnHook = argv => w.procs.add(4800, w.p('opt/Browser/browser'), [w.p('opt/Browser/browser'), ...argv.slice(1)]);
    assert.deepEqual(await a.launch({ app: 'app:browser', expectedPID: 0, port: 9600 }), { pid: 4800, path: w.p('opt/Browser/browser') });
    assert.deepEqual(w.spawned.at(-1).argv, [w.p('opt/Browser/browser'), '--new-window', ...FLAGS(9600), '--']);

    w.spawnHook = argv => w.procs.add(4801, '/app/notes/notes', ['/app/notes/notes', ...argv.slice(6)], { flatpak: 'org.example.Notes' });
    const notes = await a.launch({ app: 'app:org.example.notes', expectedPID: 0, port: 9601 });
    assert.equal(notes.pid, 4801);
    assert.equal(notes.path, w.p('home/.local/share/flatpak/app/org.example.Notes'));
    assert.match(notes.resources, /\/files\/notes\/resources\/$/);
    assert.deepEqual(w.spawned.at(-1).argv, [w.p('bin/flatpak'), 'run', '--branch=stable', '--arch=x86_64', '--command=notes', '--file-forwarding', 'org.example.Notes', ...FLAGS(9601)]);

    w.spawnHook = () => w.procs.add(4802, w.p('opt/Chat/chat'), [w.p('opt/Chat/chat'), '--profile', 'work', ...FLAGS(9602)]);
    assert.equal((await a.launch({ app: 'app:chat-work', expectedPID: 0, port: 9602 })).pid, 4802);
    assert.deepEqual(w.spawned.at(-1).argv, [w.p('bin/sh'), '-c', `${w.p('opt/Chat/chat')} --profile work "$@"`, 'sh', ...FLAGS(9602)]);

    // A snap whose process runs from any revision of it.
    w.spawnHook = argv => w.procs.add(4803, w.p('snap/notes2/x9/opt/notes2/notes2'), ['notes2', ...argv.slice(1)]);
    assert.deepEqual(await a.launch({ app: 'app:notes2_notes2', expectedPID: 0, port: 9603 }), { pid: 4803, path: w.p('snap/bin/notes2'), resources: w.p('snap/notes2/x1/opt/notes2/resources') + '/' });
    assert.deepEqual(w.spawned.at(-1).argv, [w.p('snap/bin/notes2'), ...FLAGS(9603)]);
    assert.equal((await a.metadata('app:notes2_notes2')).version, '2.1');
    assert.deepEqual(w.signals, []);
  } finally { await w.done(); }
});

test('launch finds a relaunched app by the listener on its port, and remembers an unexpected executable', async () => {
  const w = await world({ running: false });
  try {
    const a = w.make();
    // The launcher rewrote the process title: no flag in it, but the app owns the loopback listener.
    w.spawnHook = async () => { await w.procs.add(4900, w.p('opt/Player/player-bin'), ['player'], { socket: 7001 }); await w.procs.listen(9700, 7001); };
    const player = await a.launch({ app: 'app:player', expectedPID: 0, port: 9700 });
    assert.deepEqual(player, { pid: 4900, path: w.p('opt/Player/player-bin') });
    const url = 'https://xpui.app.spotify.com/collection/tracks';
    const scope = captureRendererScope(player.path, [{ type: 'page', url }], player.resources, 'linux');
    assert.equal(scope.resources, null);
    assert.equal(allowedAppURL(scope, url), true);
    assert.equal(allowedAppURL(scope, 'file://' + w.p('opt/Player/local.html')), false);
    assert.deepEqual(w.spawned.at(-1).argv, [w.p('bin/player'), ...FLAGS(9700)]);

    // A launcher that started a binary somewhere else, with exactly this port, listening on it.
    w.spawnHook = async argv => { await w.procs.add(4901, w.p('opt/Elsewhere/notes2-real'), ['notes2-real', ...argv.slice(1)], { socket: 7002 }); await w.procs.listen(9701, 7002); };
    assert.equal((await a.launch({ app: 'app:notes2_notes2', expectedPID: 0, port: 9701 })).pid, 4901);
    assert.equal((await a.inventory(['app:notes2_notes2'])).find(x => x.app === 'app:notes2_notes2').pid, 4901, 'remembered for the inventory');
    assert.equal((await a.listApps()).find(x => x.id === 'app:notes2_notes2').running, true);

    // Same port in the title but nobody listening: not taken.
    w.spawnHook = () => w.procs.add(4902, w.p('opt/Elsewhere/other'), ['other', ...FLAGS(9702)]);
    await assert.rejects(a.launch({ app: 'app:tool2_tool2', expectedPID: 0, port: 9702 }), /Tool 2 did not start/);
    assert.ok(w.time() >= 15000);
  } finally { await w.done(); }
});

test('launch never force-quits, refuses apps without a web engine, and unknown ids', async () => {
  const w = await world();
  try {
    const a = w.make();
    w.killHook = () => {}; // the app ignores SIGTERM
    await assert.rejects(a.launch({ app: 'app:chat', expectedPID: 4100, port: 9555 }), /Plaudern is still open.*never force-quits/);
    assert.deepEqual(w.signals, [[4100, 'SIGTERM']]);
    assert.ok(w.time() >= 10000 && w.time() < 11000);
    await assert.rejects(a.launch({ app: 'app:editor', expectedPID: 0, port: 9555 }), { message: 'Editor isn’t built on Electron or Chromium, so BeeDazzle can’t connect to it.' });
    await assert.rejects(a.launch({ app: 'app:nope', expectedPID: 0, port: 9555 }), /Install the app first/);
    await assert.rejects(a.launch({ app: 'app:chat', expectedPID: 4100, port: 80 }), /Install the app first/);
    await assert.rejects(a.focus('app:nope'), /Install the app first/);
    await assert.rejects(a.metadata('app:nope'), /Install the app first/);
    await assert.rejects(a.metadata('slack'), /Unknown app identifier/);
    assert.deepEqual(w.signals, [[4100, 'SIGTERM']], 'nothing else was signalled');
    assert.deepEqual(w.spawned, []);
    assert.deepEqual({ ...await a.metadata('app:player'), startedAt: 0 }, { bundleID: 'app:player', name: 'Player', path: w.p('opt/Player/player-bin'), executable: w.p('opt/Player/player-bin'),
      version: 'unknown', build: 'unknown', runtime: 'cef', engine: 'chromium', pid: 0, startedAt: 0, processIdentitySource: 'kernel', accessibility: false,
      accessibilityClient: { granted: false, message: 'The Linux app changes apps through their web frontend. Native accessibility controls are available in the Mac app only.' } });
    assert.equal((await a.metadata('app:editor')).runtime, 'native');
  } finally { await w.done(); }
});

test('focus starts a closed app:<slug> normally, without flags, and leaves a running one alone', async () => {
  const w = await world();
  try {
    const a = w.make();
    await a.focus('app:chat');
    await a.focus('app:chat-work'); // the same program as Chat, which runs
    await a.focus('app:org.example.notes');
    await a.focus('app:browser');
    await w.procs.remove(4100);
    await a.focus('app:chat-work');
    assert.deepEqual(w.spawned.map(s => s.argv), [
      [w.p('opt/Browser/browser'), '--new-window', '--'],
      [w.p('bin/sh'), '-c', `${w.p('opt/Chat/chat')} --profile work`],
    ]);
    assert.equal(w.spawned[0].opts.env.ELECTRON_RUN_AS_NODE, undefined);
    assert.deepEqual(w.signals, []);
  } finally { await w.done(); }
});

test('kept launchers: menu and login entries open the app with its port; forget puts every one back', async () => {
  const w = await world();
  try {
    const a = w.make();
    const USER_APPS = w.p('home/.local/share/applications'), AUTOSTART = w.p('home/.config/autostart');
    const backups = w.p('home/.local/share/beedazzle/launchers');
    const read = file => fs.readFile(file, 'utf8');
    const ownChat = await read(path.join(USER_APPS, 'chat.desktop'));
    const loginChat = entry({ Type: 'Application', Name: 'Chat', Exec: 'chat --hidden', 'X-GNOME-Autostart-enabled': 'true' });
    await w.put(path.join(AUTOSTART, 'chat.desktop'), loginChat);
    await w.put(path.join(AUTOSTART, 'other.desktop'), entry({ Type: 'Application', Name: 'Editor', Exec: w.p('opt/Editor/editor') }));
    const system = await read(w.p('usr/share/applications/player.desktop'));

    // A system entry: a copy in the user's folder that names it and carries the port.
    assert.deepEqual(await a.launcher.keep({ app: 'app:player', port: 9555 }), { kept: [path.join(USER_APPS, 'player.desktop')] });
    const player = parseDesktopEntry(await read(path.join(USER_APPS, 'player.desktop')));
    assert.deepEqual([player.Exec, player['X-BeeDazzle-App'], player['X-BeeDazzle-Port'], player['X-BeeDazzle-From'], player.Icon],
      [`player ${FLAGS(9555).join(' ')} %F`, 'app:player', '9555', w.p('usr/share/applications/player.desktop'), w.p('opt/Player/player.svg')]);
    assert.equal(await read(w.p('usr/share/applications/player.desktop')), system);
    // The user's own entry and a login entry for the same app: changed in place, originals kept.
    assert.deepEqual(await a.launcher.keep({ app: 'app:chat', port: 9556 }), { kept: [path.join(USER_APPS, 'chat.desktop'), path.join(AUTOSTART, 'chat.desktop')] });
    assert.equal(parseDesktopEntry(await read(path.join(USER_APPS, 'chat.desktop'))).Exec, `chat ${FLAGS(9556).join(' ')} %U`);
    assert.equal(parseDesktopEntry(await read(path.join(AUTOSTART, 'chat.desktop'))).Exec, `chat ${FLAGS(9556).join(' ')} --hidden`);
    assert.equal(await read(path.join(backups, 'applications-chat.desktop')), ownChat);
    assert.equal(await read(path.join(backups, 'autostart-chat.desktop')), loginChat);
    // Kept again on a new port: rebuilt from the original, never stacked.
    await a.launcher.keep({ app: 'app:chat', port: 9557 });
    assert.equal(parseDesktopEntry(await read(path.join(USER_APPS, 'chat.desktop'))).Exec, `chat ${FLAGS(9557).join(' ')} %U`);
    assert.equal(await read(path.join(backups, 'applications-chat.desktop')), ownChat);
    // A launcher run through sh -c is left as it is.
    assert.deepEqual(await a.launcher.keep({ app: 'app:chat-work', port: 9558 }), { kept: [] });
    // The list reads the kept entries; launch and focus use the port they are given, once.
    assert.ok((await a.listApps()).some(x => x.id === 'app:chat' && x.name === 'Plaudern'));
    w.spawnHook = argv => w.procs.add(4700, w.p('opt/Chat/chat'), [w.p('opt/Chat/chat') + ' ' + argv.slice(1).join(' ')], { start: 300 });
    await a.launch({ app: 'app:chat', expectedPID: 4100, port: 9557 });
    w.spawnHook = null;
    await a.focus('app:player', { port: 9555 });
    await a.focus('app:browser', { port: 0 });
    assert.deepEqual(w.spawned.map(s => s.argv), [[w.p('bin/chat'), ...FLAGS(9557)], [w.p('bin/player'), ...FLAGS(9555)], [w.p('opt/Browser/browser'), '--new-window', '--']]);
    // Forget: the user's files come back as they were, BeeDazzle's copy goes, other files untouched.
    assert.deepEqual((await a.launcher.forget({ app: 'app:chat' })).restored.sort(), [path.join(AUTOSTART, 'chat.desktop'), path.join(USER_APPS, 'chat.desktop')]);
    assert.equal(await read(path.join(USER_APPS, 'chat.desktop')), ownChat);
    assert.equal(await read(path.join(AUTOSTART, 'chat.desktop')), loginChat);
    await a.launcher.forget({ app: 'app:player' });
    await assert.rejects(fs.access(path.join(USER_APPS, 'player.desktop')));
    assert.equal(await read(w.p('usr/share/applications/player.desktop')), system);
    assert.deepEqual(await fs.readdir(backups), []);
    await assert.rejects(a.launcher.keep({ app: 'app:chat', port: 80 }), /Unknown app or port/);
  } finally { await w.done(); }
});

test('Discord starts from its menu entry, so a wrapper the user put there still runs', async () => {
  const w = await world({ running: false });
  try {
    const wrap = w.p('home/.local/bin/discord-wrap'), discord = w.p('opt/discord/Discord');
    await w.put(wrap, `#!/bin/sh\nexec ${discord} --gpu "$@"\n`, 0o755);
    await w.put(w.p('home/.local/share/applications/discord.desktop'), entry({ Type: 'Application', Name: 'Discord', Exec: `${wrap} --url -- %u`, StartupWMClass: 'discord' }));
    const a = w.make();
    w.spawnHook = argv => w.procs.add(4600, discord, [discord + ' --gpu ' + argv.slice(1).join(' ')], { start: 300 });
    assert.equal((await a.launch({ app: 'discord', expectedPID: 0, port: 9600 })).pid, 4600);
    w.spawnHook = null;
    await w.procs.remove(4600);
    await a.focus('discord', { port: 9601 });
    await a.focus('discord');
    assert.deepEqual(w.spawned.map(s => s.argv), [[wrap, '--url', ...FLAGS(9600), '--'], [wrap, '--url', ...FLAGS(9601), '--'], [wrap, '--url', '--']]);
  } finally { await w.done(); }
});

test('Discord stays Discord: its desktop entry becomes the discord item, synthesized when it has none', async () => {
  const w = await world({ running: false });
  try {
    await fs.rm(w.p('usr/share/applications/discord.desktop'));
    const apps = await w.make().listApps();
    const d = apps.find(x => x.id === 'discord');
    assert.deepEqual({ ...d, icon: !!d.icon }, { id: 'discord', name: 'Discord', icon: true, engine: 'electron', path: w.p('opt/discord/Discord'), running: false });
    assert.ok(!apps.some(x => /discord/i.test(x.id) && x.id !== 'discord'));
    const none = await world({ running: false, discord: false });
    try { assert.ok((await none.make().listApps()).some(x => x.id === 'app:discord' && x.engine === null)); } finally { await none.done(); }
  } finally { await w.done(); }
});

test('both adapters expose listApps', async () => {
  for (const file of ['linux.mjs', 'windows.mjs']) {
    const mod = await import(`../desktop/host/${file}`);
    assert.equal(typeof mod.createAdapter({ env: {}, home: '/nowhere' }).listApps, 'function', file);
  }
});
