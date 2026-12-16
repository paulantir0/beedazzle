// The kits' Node side (desktop/windows-native/kits/index.mjs, uia/uia.mjs) on any OS, and, when a
// Python with frida is around (BEEDAZZLE_FRIDA_PYTHON or CI's python), the prelude inside a real
// Frida script: it loads, never throws at load, and builds each kit only when used. The kits on
// real Windows apps are test/windows-kits.windows.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { kitPrelude, kitsFor, KITS, KIT_GUIDE, KIT_HELPERS, KIT_RULES } from '../desktop/windows-native/kits/index.mjs';
import { createUia, uiaTool, UIA_TOOLS, UIA_ACTIONS } from '../desktop/windows-native/kits/uia/uia.mjs';
const exec = promisify(execFile);
const root = path.resolve(import.meta.dirname, '..');

test('kitsFor picks kits from module names, most specific first, whatever their case or path', () => {
  assert.deepEqual(kitsFor(['ntdll.dll', 'USER32.dll', 'Qt6Core.dll', 'Qt6Widgets.dll']), ['qt', 'win32']);
  assert.deepEqual(kitsFor(['user32.dll', 'Qt5Widgetsd.dll']), ['qt', 'win32']);
  assert.deepEqual(kitsFor(['C:\\Windows\\System32\\Windows.UI.Xaml.dll', 'user32.dll']), ['xaml', 'win32']);
  assert.deepEqual(kitsFor(['Microsoft.UI.Xaml.dll', 'coreclr.dll', 'user32.dll']), ['xaml', 'dotnet', 'win32']);
  assert.deepEqual(kitsFor(['clr.dll', 'user32.dll']), ['dotnet', 'win32']);
  assert.deepEqual(kitsFor([{ name: 'USER32.DLL' }]), ['win32']);
  assert.deepEqual(kitsFor(['Qt6Quick.dll', 'Qt6Core.dll', 'user32.dll']), ['win32']); // QML only: no widgets
  assert.deepEqual(kitsFor([]), []);
  assert.deepEqual(kitsFor(undefined), []);
});

test('every kit has rules and a guide, and helper entries are well formed', async () => {
  for (const kit of KITS) {
    assert.ok(KIT_RULES[kit].length, kit);
    assert.ok(KIT_GUIDE[kit].includes(`ctx.kit.${kit}`), kit);
    await fs.access(path.join(root, 'desktop/windows-native/kits', kit, 'kit.js'));
  }
  for (const helper of KIT_HELPERS) {
    assert.match(helper.sha256, /^[a-f0-9]{64}$/);
    assert.ok(!helper.file.includes('..') && !path.isAbsolute(helper.file));
  }
});

test('the prelude is one self-contained expression that adds ctx.kit', async () => {
  for (const arch of ['x64', 'ia32', 'arm64']) {
    const source = await kitPrelude({ arch });
    assert.doesNotThrow(() => new vm.Script(source), arch);
    assert.match(source, /^\(function \(ctx\) \{/);
    assert.match(source, /\}\)\(ctx\);\s*$/);
    assert.ok(source.includes(`"arch":"${arch}"`));
  }
  await assert.rejects(kitPrelude({ arch: 'mips' }));
  // Loading it touches nothing of Frida's: only using a kit does.
  const ctx = { onCleanup() {} };
  vm.runInNewContext(await kitPrelude({ arch: 'x64' }), { ctx });
  assert.deepEqual(Object.keys(ctx.kit), KITS);
});

test('uia: values travel in environment variables, ids and actions are checked', async () => {
  const calls = [];
  const uia = createUia({ run: async (script, vars) => { calls.push({ script, vars }); return vars.BEEDAZZLE_UIA_OP === 'act' ? '{"ok":true}' : '[]'; } });
  assert.deepEqual(await uia.tree(42, { depth: 3, limit: 9 }), []);
  assert.equal(calls[0].vars.BEEDAZZLE_UIA_PID, '42');
  assert.equal(calls[0].vars.BEEDAZZLE_UIA_DEPTH, '3');
  assert.match(calls[0].script, /BEEDAZZLE_UIA_OP/);
  await uia.act(42, '42.1.7', 'click', 'x; rm -rf /');
  assert.equal(calls[1].vars.BEEDAZZLE_UIA_ACTION, 'invoke');
  assert.equal(calls[1].vars.BEEDAZZLE_UIA_VALUE, 'x; rm -rf /');
  assert.ok(!calls[1].script.includes('rm -rf'));
  await uia.act(42, '42.1.7', 'bounds', { x: 1, y: 2 });
  assert.deepEqual(JSON.parse(calls[2].vars.BEEDAZZLE_UIA_VALUE), { x: 1, y: 2 });
  await uia.find(42, { text: 'Fixture label', other: 'ignored' });
  assert.deepEqual(JSON.parse(calls[3].vars.BEEDAZZLE_UIA_MATCH), { text: 'Fixture label' });
  await assert.rejects(uia.tree(0));
  await assert.rejects(uia.tree('42'));
  await assert.rejects(uia.act(42, 'abc', 'invoke'));
  await assert.rejects(uia.act(42, '1.2', 'format-disk'));
  assert.deepEqual(UIA_TOOLS.map(t => t.name), ['read_app_controls', 'use_app_control']);
  assert.deepEqual(UIA_TOOLS[1].inputSchema.properties.action.enum, UIA_ACTIONS);
  const result = await uiaTool('use_app_control', { app: 'app:x', id: '1.2', action: 'toggle' }, { pid: 7, uia });
  assert.deepEqual(JSON.parse(result.content), { ok: true });
  assert.equal(calls.at(-1).vars.BEEDAZZLE_UIA_PID, '7');
});

// The prelude in a real Frida script, in a disposable local process.
const fridaPython = process.env.BEEDAZZLE_FRIDA_PYTHON || (process.env.CI ? 'python3' : '');
test('inside Frida: the prelude loads, kits build lazily, and the window procedure stubs assemble', { skip: !fridaPython || process.platform === 'win32', timeout: 60000 }, async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bd-kits-'));
  try {
    const common = await fs.readFile(path.join(root, 'desktop/windows-native/kits/common.js'), 'utf8');
    const code = `
      const out = { keys: Object.keys(ctx.kit), available: ctx.kit.available(), win32: typeof ctx.kit.win32.tree };
      try { ctx.kit.qt.tree(); } catch (e) { out.qt = e.message; }
      try { ctx.kit.win32.style({ nope: 1 }); } catch (e) { out.style = e.message; }
      const lib = (${common.trim().replace(/;\s*$/, '')})(ctx, { rules: {} });
      const hex = b => b.map(x => x.toString(16).padStart(2, '0')).join('');
      out.x64 = hex(lib.assemble('x64', ptr('0x1111222233334444'), ptr('0x5555666677778888'), ptr('0x9999aaaabbbbcccc'), [[0x14, 0x14]]));
      out.ia32 = hex(lib.assemble('ia32', ptr('0x11112222'), ptr('0x55556666'), ptr('0x9999aaaa'), [[0x14, 0x14]]));
      out.arm64 = hex(lib.assemble('arm64', ptr('0x1111222233334444'), ptr('0x5555666677778888'), ptr('0x9999aaaabbbbcccc'), [[0x14, 0x14]]));
      out.color = lib.color('#1e3a5f');
      try { lib.color('blue'); } catch (e) { out.badColor = e.message; }
      return out;`;
    await fs.writeFile(path.join(dir, 'prelude.js'), await kitPrelude({ arch: 'x64' }));
    await fs.writeFile(path.join(dir, 'code.js'), code);
    await fs.writeFile(path.join(dir, 'load.py'), `
import frida, json, subprocess, sys, time
prelude = open(sys.argv[1]).read(); code = open(sys.argv[2]).read()
child = subprocess.Popen(['sleep', '30']); time.sleep(0.3)
session = frida.attach(child.pid)
script = session.create_script("const cleanup = [];\\nconst ctx = { onCleanup(fn) { cleanup.push(fn); } };\\n" + prelude + "\\nrpc.exports = { async start() { return await (async function (ctx) { " + code + "\\n })(ctx); } };")
script.load()
try: print(json.dumps(script.exports_sync.start()))
finally: script.unload(); session.detach(); child.terminate()
`);
    const { stdout } = await exec(fridaPython, ['-I', path.join(dir, 'load.py'), path.join(dir, 'prelude.js'), path.join(dir, 'code.js')], { timeout: 50000 });
    const out = JSON.parse(stdout.trim().split('\n').pop());
    assert.deepEqual(out.keys, KITS);
    assert.deepEqual(out.available, []); // not Windows: no user32.dll
    assert.equal(out.win32, 'function');
    assert.match(out.qt, /does not use Qt Widgets/);
    assert.match(out.style, /does not know "nope"/);
    assert.equal(out.color.ref, 0x5f3a1e);
    assert.match(out.badColor, /#RRGGBB/);
    // mov rax, flag; cmp byte [rax], 0; je pass; cmp edx, 0x14; jb next; cmp edx, 0x14; jbe call; next: jmp pass;
    // call: mov rax, target; jmp rax; pass: mov rax, DefSubclassProc; jmp rax
    assert.equal(out.x64, '48b84444333322221111' + '803800' + '0f8429000000' + '81fa14000000' + '0f820c000000' + '81fa14000000' + '0f8605000000' +
      'e90c000000' + '48b88888777766665555' + 'ffe0' + '48b8ccccbbbbaaaa9999' + 'ffe0');
    assert.equal(out.ia32, 'b822221111' + '803800' + '0f8426000000' + '8b442408' + '3d14000000' + '0f820b000000' + '3d14000000' + '0f8605000000' +
      'e907000000' + 'b866665555' + 'ffe0' + 'ff742410'.repeat(4) + 'b8aaaa9999' + 'ffd0' + 'c21800');
    assert.equal(out.arm64.length, 2 * 4 * 20); // 14 instructions (an even count, so no padding) and 3 eight-byte literals
    assert.ok(out.arm64.endsWith('4444333322221111' + '8888777766665555' + 'ccccbbbbaaaa9999'));
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('the committed helper binaries are the ones KIT_HELPERS pins', async () => {
  const { createHash } = await import('node:crypto');
  for (const helper of KIT_HELPERS) {
    const bytes = await fs.readFile(path.join(root, 'desktop/windows-native/kits', ...helper.file.split('/')));
    assert.equal(createHash('sha256').update(bytes).digest('hex'), helper.sha256, helper.file);
  }
  assert.ok(KIT_HELPERS.some(h => h.name === 'dotnet'));
  for (const arch of ['x64', 'ia32', 'arm64']) assert.ok(KIT_HELPERS.some(h => h.name === 'xaml' && h.arch === arch), arch);
  // Each architecture's prelude names its own XAML helper.
  assert.match(await kitPrelude({ arch: 'ia32' }), /xaml[\\/]+bin[\\/]+x86[\\/]+beedazzle-xaml\.dll/);
});
