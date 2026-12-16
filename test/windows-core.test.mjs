import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { detectAgents, parseCmdShim, runAgent, launchSpec, subscriptionEnvironment, agentNotes, agentUsage, INSTRUCTIONS, CHECK_INSTRUCTIONS, PRICES } from '../desktop/agents.mjs';
import { parseNetstat, windowsOwnsListener, splitEndpoint } from '../desktop/listeners-windows.mjs';

// ---- netstat ---------------------------------------------------------------------------------

const v4 = (rows, header = '  Proto  Local Address          Foreign Address        State           PID') =>
  `\r\nActive Connections\r\n\r\n${header}\r\n${rows.map(r => '  ' + r.join('    ')).join('\r\n')}\r\n`;
const fakeNetstat = (tcp, tcp6, calls = []) => async (file, args, opts) => {
  calls.push({ file, args, opts });
  return { stdout: args[2] === 'TCP' ? tcp : tcp6, stderr: '' };
};

test('netstat listeners are found by structure, not by the localized state word', () => {
  const english = v4([['TCP', '0.0.0.0:135', '0.0.0.0:0', 'LISTENING', '1088'], ['TCP', '127.0.0.1:9222', '0.0.0.0:0', 'LISTENING', '4242'], ['TCP', '127.0.0.1:9222', '127.0.0.1:50123', 'ESTABLISHED', '4242'], ['TCP', '127.0.0.1:50123', '127.0.0.1:9222', 'ESTABLISHED', '777']]);
  assert.deepEqual(parseNetstat([english], 9222), [{ address: '127.0.0.1', pid: 4242 }]);
  // German, Spanish (two words) and French headers/states; the parser reads none of those words.
  const german = v4([['TCP', '127.0.0.1:9222', '0.0.0.0:0', 'ABHÖREN', '4242']], '  Proto  Lokale Adresse         Remoteadresse          Status           PID');
  const spanish = v4([['TCP', '[::1]:9222', '[::]:0', 'EN ESCUCHA', '4242']], '  Proto  Dirección local          Dirección remota        Estado           PID');
  const french = v4([['TCP', '[::]:9222', '[::]:0', "À L'ÉCOUTE", '9']], '  Proto  Adresse locale         Adresse distante       État');
  assert.deepEqual(parseNetstat([german, spanish], 9222), [{ address: '127.0.0.1', pid: 4242 }, { address: '::1', pid: 4242 }]);
  assert.deepEqual(parseNetstat([french], 9222), [{ address: '::', pid: 9 }]);
  assert.deepEqual(parseNetstat([english], 135), [{ address: '0.0.0.0', pid: 1088 }]);
  assert.deepEqual(parseNetstat(['garbage\nTCP x y z 1\n'], 9222), []);
  assert.deepEqual(splitEndpoint('[fe80::1%7]:9222'), { address: 'fe80::1%7', port: 9222 });
});

test('windowsOwnsListener requires every listener on the port to be the pid on loopback', async () => {
  const row = (addr, pid, foreign = addr.startsWith('[') ? '[::]:0' : '0.0.0.0:0') => ['TCP', addr, foreign, 'LISTENING', String(pid)];
  const check = (tcp, tcp6, port = 9222) => windowsOwnsListener(4242, port, { run: fakeNetstat(v4(tcp), v4(tcp6)), env: {} });
  assert.equal(await check([row('127.0.0.1:9222', 4242)], []), true);
  assert.equal(await check([], [row('[::1]:9222', 4242)]), true);
  assert.equal(await check([row('127.0.0.1:9222', 4242)], [row('[::1]:9222', 4242)]), true);
  assert.equal(await check([row('0.0.0.0:9222', 4242)], []), false, 'all interfaces');
  assert.equal(await check([], [row('[::]:9222', 4242)]), false, 'all IPv6 interfaces');
  assert.equal(await check([row('127.0.0.1:9222', 4242)], [row('[::1]:9222', 999)]), false, 'someone else on ::1');
  assert.equal(await check([row('127.0.0.1:9222', 999)], []), false, 'someone else');
  assert.equal(await check([row('127.0.0.1:9223', 4242)], []), false, 'other port');
  assert.equal(await check([row('192.0.2.5:9222', 4242)], []), false);
  assert.equal(await check([['TCP', '127.0.0.1:9222', '127.0.0.1:50000', 'ESTABLISHED', '4242']], []), false, 'not a listener');
  assert.equal(await windowsOwnsListener(4242, 9222, { run: async () => { throw new Error('timeout'); } }), false);
  assert.equal(await windowsOwnsListener(4242, 9222, { run: async (f, a) => { if (a[2] === 'TCPv6') throw new Error('x'); return { stdout: v4([row('127.0.0.1:9222', 4242)]) }; } }), false);
  for (const [pid, port] of [[0, 9222], [4242, 80], [4242, 70000], ['4242', 9222]]) assert.equal(await windowsOwnsListener(pid, port, { run: () => assert.fail('ran') }), false);
  const calls = [];
  await windowsOwnsListener(4242, 9222, { run: fakeNetstat('', '', calls), env: { SystemRoot: 'D:\\Win' } });
  assert.deepEqual(calls.map(c => [c.file, c.args]), [['D:\\Win\\System32\\netstat.exe', ['-ano', '-p', 'TCP']], ['D:\\Win\\System32\\netstat.exe', ['-ano', '-p', 'TCPv6']]]);
  assert(calls.every(c => c.opts.windowsHide && c.opts.timeout > 0));
});

// ---- Windows agent discovery -----------------------------------------------------------------

// What `npm install -g @anthropic-ai/claude-code` writes today (npm/cmd-shim lib/index.js).
const shim = target => '@ECHO off\r\nGOTO start\r\n:find_dp0\r\nSET dp0=%~dp0\r\nEXIT /b\r\n:start\r\nSETLOCAL\r\nCALL :find_dp0\r\n\r\n' +
  'IF EXIST "%dp0%\\node.exe" (\r\n  SET "_prog=%dp0%\\node.exe"\r\n) ELSE (\r\n  SET "_prog=node"\r\n)\r\n\r\n' +
  `endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & set PATHEXT=%PATHEXT:;.JS;=;% & "%_prog%"  "%dp0%\\${target}" %*\r\n`;
// The format npm 6 and earlier wrote.
const oldShim = target => `@IF EXIST "%~dp0\\node.exe" (\r\n  "%~dp0\\node.exe"  "%~dp0\\${target}" %*\r\n) ELSE (\r\n  @SETLOCAL\r\n  @SET PATHEXT=%PATHEXT:;.JS;=;%\r\n  node  "%~dp0\\${target}" %*\r\n)`;
const CLAUDE_JS = 'node_modules\\@anthropic-ai\\claude-code\\cli.js', CODEX_JS = 'node_modules\\@openai\\codex\\bin\\codex.js';

test('cmd-shim parsing follows current and old npm shims and refuses anything else', () => {
  assert.deepEqual(parseCmdShim(shim(CLAUDE_JS)), { target: CLAUDE_JS, node: true });
  assert.deepEqual(parseCmdShim(oldShim(CODEX_JS)), { target: CODEX_JS, node: true });
  assert.deepEqual(parseCmdShim('@ECHO off\r\nGOTO start\r\n:find_dp0\r\nSET dp0=%~dp0\r\nEXIT /b\r\n:start\r\nSETLOCAL\r\nCALL :find_dp0\r\n "%dp0%\\node_modules\\x\\bin\\claude.exe"   %*\r\n'), { target: 'node_modules\\x\\bin\\claude.exe', node: false });
  assert.equal(parseCmdShim(shim('node_modules\\%EVIL%\\cli.js')), null, 'unexpanded variable');
  assert.equal(parseCmdShim(shim(CLAUDE_JS) + `"%dp0%\\other.js" %*`), null, 'two targets');
  assert.equal(parseCmdShim(shim(CLAUDE_JS).replace('%*', '')), null, 'no argument forwarding');
  assert.equal(parseCmdShim(shim('node_modules\\x\\run.sh').replace('_prog=node', '_prog=sh')), null, 'not a node script');
  assert.equal(parseCmdShim('@echo off\r\npowershell -File "%~dp0\\claude.ps1" %*'), null);
  assert.equal(parseCmdShim(shim('C:\\abs\\cli.js')), null);
  assert.equal(parseCmdShim(42), null);
});

function fakeFs(files) {
  const lower = new Map(Object.entries(files).map(([k, v]) => [k.toLowerCase(), v]));
  const probed = [];
  return {
    probed,
    async stat(p) { probed.push(p); if (!lower.has(p.toLowerCase())) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' }); return { isFile: () => true }; },
    async readFile(p) { const v = lower.get(p.toLowerCase()); if (v === undefined) throw new Error('ENOENT'); return v; },
    async access(p) { probed.push(p); if (!lower.has(p.toLowerCase())) throw new Error('ENOENT'); },
  };
}
const signedIn = calls => async (file, args, opts) => {
  calls.push({ file, args, opts });
  return args.includes('login') ? { stdout: 'Logged in using ChatGPT', stderr: '' } : { stdout: JSON.stringify({ loggedIn: true, authMethod: 'claude.ai' }), stderr: '' };
};
const HOME = 'C:\\Users\\Ada', APPDATA = HOME + '\\AppData\\Roaming', NPM = APPDATA + '\\npm', LOCAL = HOME + '\\AppData\\Local';
const winEnv = extra => ({ Path: `C:\\Windows\\system32;"C:\\Program Files\\nodejs";.;${NPM}`, PATHEXT: '.COM;.EXE;.BAT;.CMD;.VBS;.JS', APPDATA, LOCALAPPDATA: LOCAL, ...extra });

test('Windows: PATH splits on ";", PATHEXT order is honoured, and a real .exe beats any shim', async () => {
  const calls = [], fsx = fakeFs({ [`${HOME}\\.local\\bin\\claude.exe`]: 'MZ', [`${NPM}\\claude.cmd`]: shim(CLAUDE_JS), [`${NPM}\\${CLAUDE_JS}`]: '', [`${NPM}\\codex.cmd`]: shim(CODEX_JS), [`${NPM}\\codex.bat`]: 'nope', [`${NPM}\\codex`]: '#!/bin/sh', [`${NPM}\\${CODEX_JS}`]: '', 'C:\\Program Files\\nodejs\\node.exe': 'MZ' });
  const agents = await detectAgents({ platform: 'win32', env: winEnv(), fs: fsx, home: HOME, run: signedIn(calls), execPath: 'C:\\BeeDazzle\\node.exe' });
  assert.deepEqual(agents, [
    { name: 'codex', binary: `${NPM}\\codex.cmd`, launcher: ['C:\\Program Files\\nodejs\\node.exe', `${NPM}\\${CODEX_JS}`], installed: true, ready: true },
    { name: 'claude', binary: `${HOME}\\.local\\bin\\claude.exe`, installed: true, ready: true },
  ]);
  // Quoted PATH entries are unquoted, relative ones (".") skipped, then the install dirs follow.
  const dirsProbed = [...new Set(fsx.probed.filter(p => /\\codex\.com$/i.test(p)).map(p => path.win32.dirname(p)))];
  assert.deepEqual(dirsProbed, ['C:\\Windows\\system32', 'C:\\Program Files\\nodejs', NPM, `${HOME}\\.local\\bin`, `${LOCAL}\\Programs\\OpenAI\\Codex\\bin`]);
  // Within a directory extensions are tried in PATHEXT order.
  assert.deepEqual(fsx.probed.filter(p => p.startsWith(NPM + '\\codex.')).map(p => path.win32.extname(p)), ['.com', '.exe', '.bat', '.cmd', '.vbs', '.js']);
  // The sign-in check runs the launcher, never the .cmd, hidden.
  assert.deepEqual(calls.map(c => [c.file, c.args]), [['C:\\Program Files\\nodejs\\node.exe', [`${NPM}\\${CODEX_JS}`, 'login', 'status']], [`${HOME}\\.local\\bin\\claude.exe`, ['auth', 'status']]]);
  assert(calls.every(c => c.opts.windowsHide && !c.opts.shell));
});

test('Windows: PATHEXT order picks .bat over .cmd when listed first, and node comes from the shim dir, then PATH, then BeeDazzle', async () => {
  const fsx = fakeFs({ [`${NPM}\\claude.bat`]: oldShim(CLAUDE_JS), [`${NPM}\\claude.cmd`]: shim('elsewhere.js'), [`${NPM}\\${CLAUDE_JS}`]: '', [`${NPM}\\node.exe`]: 'MZ', [`${HOME}\\.local\\bin\\codex.cmd`]: shim(CODEX_JS), [`${HOME}\\.local\\bin\\${CODEX_JS}`]: '' });
  const agents = await detectAgents({ platform: 'win32', env: { PATH: NPM, PATHEXT: '.BAT;.CMD', APPDATA }, fs: fsx, home: HOME, run: signedIn([]), execPath: 'C:\\BeeDazzle\\node.exe' });
  assert.deepEqual(agents.find(a => a.name === 'claude').launcher, [`${NPM}\\node.exe`, `${NPM}\\${CLAUDE_JS}`]);
  // No node.exe beside the codex shim: the first one on PATH.
  assert.deepEqual(agents.find(a => a.name === 'codex').launcher, [`${NPM}\\node.exe`, `${HOME}\\.local\\bin\\${CODEX_JS}`]);
  // None anywhere: BeeDazzle's own Node.
  const bare = await detectAgents({ platform: 'win32', env: { PATH: NPM, APPDATA }, fs: fakeFs({ [`${NPM}\\codex.cmd`]: shim(CODEX_JS), [`${NPM}\\${CODEX_JS}`]: '' }), home: HOME, run: signedIn([]), execPath: 'C:\\BeeDazzle\\node.exe' });
  assert.deepEqual(bare[0].launcher, ['C:\\BeeDazzle\\node.exe', `${NPM}\\${CODEX_JS}`]);
});

test('Windows: a shim BeeDazzle cannot follow is installed but not ready, and nothing runs', async () => {
  const calls = [];
  const fsx = fakeFs({ [`${NPM}\\claude.cmd`]: shim(CLAUDE_JS) /* target missing */, [`${NPM}\\codex.cmd`]: '@echo off\r\n"%~dp0\\a.js" "%~dp0\\b.js" %*' });
  const agents = await detectAgents({ platform: 'win32', env: winEnv(), fs: fsx, home: HOME, run: signedIn(calls) });
  assert.deepEqual(agents, [{ name: 'codex', binary: `${NPM}\\codex.cmd`, installed: true, ready: false }, { name: 'claude', binary: `${NPM}\\claude.cmd`, installed: true, ready: false }]);
  assert.deepEqual(calls, []);
  const none = await detectAgents({ platform: 'win32', env: {}, fs: fakeFs({}), home: HOME, run: signedIn(calls) });
  assert.deepEqual(none, [{ name: 'codex', installed: false, ready: false }, { name: 'claude', installed: false, ready: false }]);
});

test('Windows: billing variables are stripped whatever their case', () => {
  assert.deepEqual(subscriptionEnvironment({ Path: 'C:\\x', openai_api_key: 'k', Anthropic_Api_Key: 'k' }, 'win32'), { Path: 'C:\\x' });
  assert.deepEqual(subscriptionEnvironment({ PATH: '/bin', openai_api_key: 'k' }, 'linux'), { PATH: '/bin', openai_api_key: 'k' });
});

// ---- macOS / Linux unchanged -----------------------------------------------------------------

for (const platform of ['darwin', 'linux']) {
  test(`${platform}: detectAgents probes the same directories and runs the same argv as before`, async () => {
    const home = '/home/ada', calls = [];
    const fsx = fakeFs({ '/usr/local/bin/codex': '', [`${home}/.local/bin/claude`]: '' });
    const env = { PATH: '/usr/bin:/bin:/usr/local/bin', OPENAI_API_KEY: 'k', HOME: home };
    const agents = await detectAgents({ platform, env, fs: fsx, home, run: signedIn(calls) });
    assert.deepEqual(agents, [{ name: 'codex', binary: '/usr/local/bin/codex', installed: true, ready: true }, { name: 'claude', binary: `${home}/.local/bin/claude`, installed: true, ready: true }]);
    // The pre-Windows list: PATH split on ':', then ~/.local/bin, Homebrew, /usr/local/bin, ~/.npm-global/bin.
    assert.deepEqual(fsx.probed, ['/usr/bin/codex', '/bin/codex', '/usr/local/bin/codex', '/usr/bin/claude', '/bin/claude', '/usr/local/bin/claude', `${home}/.local/bin/claude`]);
    const missing = fakeFs({});
    await detectAgents({ platform, env: { PATH: '/usr/bin' }, fs: missing, home, run: signedIn([]) });
    assert.deepEqual(missing.probed.filter(p => p.endsWith('/codex')), ['/usr/bin/codex', `${home}/.local/bin/codex`, '/opt/homebrew/bin/codex', '/usr/local/bin/codex', `${home}/.npm-global/bin/codex`]);
    assert.deepEqual(calls.map(c => [c.file, c.args]), [['/usr/local/bin/codex', ['login', 'status']], [`${home}/.local/bin/claude`, ['auth', 'status']]]);
    assert.deepEqual(calls[0].opts.env, { PATH: '/usr/bin:/bin:/usr/local/bin', HOME: home });
    assert(!('launcher' in agents[0]) && !calls[0].opts.shell);
  });
}

// ---- launcher prefix in launchSpec and runAgent ----------------------------------------------

function fakeChild({ reply = 'Done.', hang = false } = {}) {
  const child = new EventEmitter();
  child.stdout = new PassThrough(); child.stderr = new PassThrough(); child.stdin = new PassThrough();
  child.killed = []; child.pid = 4242;
  child.kill = sig => { child.killed.push(sig); if (hang) setImmediate(() => child.emit('exit', 1, null)); return true; };
  setImmediate(() => {
    child.emit('spawn');
    if (hang) return; // never closes: a grandchild still holds the pipes
    child.stdin.resume(); child.stdout.end(reply); child.stderr.end();
    setImmediate(() => { child.emit('exit', 0, null); child.emit('close', 0); });
  });
  return child;
}

test('launcher prefix is applied to launchSpec, the sign-in check and the spawned agent', async () => {
  const config = { url: 'http://127.0.0.1:8798/mcp', token: 'tok12345', dir: 'C:\\jobs\\job-1', prompt: 'x' };
  const agent = { name: 'claude', binary: `${NPM}\\claude.cmd`, launcher: ['C:\\node\\node.exe', `${NPM}\\${CLAUDE_JS}`] };
  const plain = launchSpec({ name: 'claude', binary: '/a/claude' }, config);
  assert.deepEqual(Object.keys(plain), ['binary', 'args', 'input']);
  const spec = launchSpec(agent, config);
  assert.deepEqual(spec.launcher, agent.launcher); assert.equal(spec.binary, agent.binary); assert.deepEqual(spec.args, plain.args);

  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'beedazzle-win-'));
  try {
    const runs = [], spawns = [];
    const reply = await runAgent(agent, { ...config, jobsDir: dir, platform: 'win32', env: { Path: 'C:\\x', OPENAI_API_KEY: 'k' }, run: signedIn(runs), spawn: (file, args, opts) => { spawns.push({ file, args, opts }); return fakeChild(); } });
    assert.equal(reply, 'Done.');
    assert.deepEqual([runs[0].file, runs[0].args], ['C:\\node\\node.exe', [`${NPM}\\${CLAUDE_JS}`, 'auth', 'status']]);
    assert.equal(spawns[0].file, 'C:\\node\\node.exe');
    assert.equal(spawns[0].args[0], `${NPM}\\${CLAUDE_JS}`);
    assert.deepEqual(spawns[0].args.slice(1, 5), ['-p', '--output-format', 'stream-json', '--verbose']);
    // JSON travels as one argv item; no shell, hidden console.
    assert(spawns[0].args.includes(JSON.stringify({ forceLoginMethod: 'claudeai', disableAllHooks: true })));
    assert(spawns[0].opts.windowsHide && !spawns[0].opts.shell);
    assert.deepEqual(spawns[0].opts.env, { Path: 'C:\\x', BEEDAZZLE_JOB_TOKEN: 'tok12345' });
    assert.deepEqual(await fs.readdir(dir), []);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('Windows: Stop after the agent exited (a grandchild still holds the pipes) settles without a tree kill', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'beedazzle-win-')), controller = new AbortController();
  try {
    let child; const trees = [];
    const running = runAgent({ name: 'codex', binary: 'C:\\codex.exe' }, { url: 'http://127.0.0.1:8798/mcp', token: 'tok12345', prompt: 'x', jobsDir: dir, signal: controller.signal, platform: 'win32', env: {}, run: signedIn([]),
      killTree: async pid => { trees.push(pid); }, spawn: () => (child = fakeChild({ hang: true })) });
    while (!child) await new Promise(r => setImmediate(r));
    await new Promise(r => setImmediate(r));
    child.exitCode = 0; child.emit('exit', 0, null); // its pid may now be reused by another program
    controller.abort();
    await assert.rejects(running, /cancelled/);
    assert.deepEqual(trees, []); assert.deepEqual(child.killed, []);
    assert.deepEqual(await fs.readdir(dir), []);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('Windows: Stop ends the agent tree and settles even if a grandchild keeps its pipes open', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'beedazzle-win-')), controller = new AbortController();
  try {
    let child; const trees = [];
    const running = runAgent({ name: 'codex', binary: 'C:\\codex.exe' }, { url: 'http://127.0.0.1:8798/mcp', token: 'tok12345', prompt: 'x', jobsDir: dir, signal: controller.signal, platform: 'win32', env: { SystemRoot: 'D:\\Win' }, run: signedIn([]),
      killTree: async (pid, env) => { trees.push([pid, env.SystemRoot, [...child.killed]]); },
      spawn: () => (child = fakeChild({ hang: true })) });
    while (!child) await new Promise(r => setImmediate(r));
    await new Promise(r => setImmediate(r));
    controller.abort();
    await assert.rejects(running, /cancelled/);
    // The tree goes first (its parent must still exist for /T to find the children), then the child.
    assert.deepEqual(trees, [[4242, 'D:\\Win', []]]);
    assert.deepEqual(child.killed, ['SIGTERM']);
    assert.deepEqual(await fs.readdir(dir), []);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('the agent’s own words between steps come from its JSON lines, and Claude Code’s reply is its result', async () => {
  assert.deepEqual(agentNotes('codex', { type: 'item.completed', item: { type: 'reasoning', text: '**Checking the sidebar**' } }), [['think', '**Checking the sidebar**']]);
  assert.deepEqual(agentNotes('codex', { type: 'item.completed', item: { type: 'agent_message', text: 'Looking at the layout first.' } }), [['say', 'Looking at the layout first.']]);
  assert.deepEqual(agentNotes('codex', { type: 'item.started', item: { type: 'agent_message', text: 'x' } }), []);
  assert.deepEqual(agentNotes('claude', { type: 'assistant', message: { content: [{ type: 'thinking', thinking: 'Hmm.' }, { type: 'text', text: 'I’ll check it.' }, { type: 'tool_use', name: 'run_js' }] } }), [['think', 'Hmm.'], ['say', 'I’ll check it.']]);
  const config = { url: 'http://127.0.0.1:8798/mcp', token: 'tok12345', prompt: 'x' };
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'beedazzle-notes-'));
  try {
    const lines = [{ type: 'system', subtype: 'init' }, { type: 'assistant', message: { content: [{ type: 'text', text: 'Checking the page.' }] } }, { type: 'result', subtype: 'success', result: 'Done: it is bigger.' }];
    const notes = [];
    const reply = await runAgent({ name: 'claude', binary: '/a/claude' }, { ...config, jobsDir: dir, platform: 'linux', env: {}, run: signedIn([]), onNote: (kind, text) => notes.push([kind, text]),
      spawn: () => fakeChild({ reply: lines.map(l => JSON.stringify(l)).join('\n') + '\n' }) });
    assert.equal(reply, 'Done: it is bigger.');
    assert.deepEqual(notes, [['say', 'Checking the page.']]);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('the built-in agent is told to check every region of the window after a save, without sending anything', () => {
  assert(INSTRUCTIONS.includes(CHECK_INSTRUCTIONS));
  for (const words of ['After you save a change', 'screenshot_app', 'sidebars', 'side panels', 'profile', 'popouts', 'composer', 'user bar',
    'without sending, posting, deleting or changing anything', 'member list', 'settings', 'Fix what you find, save again and check again', 'what you checked'])
    assert(CHECK_INSTRUCTIONS.includes(words), words);
});

test('API-equivalent cost: Claude Code reports its own; Codex is priced only for models with a published price', () => {
  assert.deepEqual(agentUsage('claude', { type: 'result', total_cost_usd: 0.1296, usage: { input_tokens: 2, cache_creation_input_tokens: 129635, cache_read_input_tokens: 0, output_tokens: 4 } }), { tokens: 129641, usd: 0.1296, final: true });
  assert.deepEqual(agentUsage('claude', { type: 'assistant', message: { id: 'msg_1', usage: { input_tokens: 10, output_tokens: 5 } } }), { id: 'msg_1', tokens: 15 });
  assert.equal(agentUsage('claude', { type: 'assistant', message: { content: [] } }), null);
  const turn = { type: 'turn.completed', usage: { input_tokens: 18418, cached_input_tokens: 10880, output_tokens: 5 } };
  const priced = agentUsage('codex', turn, 'gpt-5'), [input, cached, output] = PRICES['gpt-5'];
  assert.equal(priced.tokens, 18423);
  assert.ok(Math.abs(priced.usd - ((18418 - 10880) * input + 10880 * cached + 5 * output) / 1e6) < 1e-12);
  assert.deepEqual(agentUsage('codex', turn, 'gpt-example-astra'), { tokens: 18423 });
  assert.equal(agentUsage('codex', { type: 'item.completed' }, 'gpt-5'), null);
});

test('attached pictures reach the agent as pictures: Codex with --image, Claude Code in a stream-json first message', () => {
  const config = { url: 'http://127.0.0.1:8798/mcp', token: 'tok12345', dir: '/jobs/job-1', prompt: 'Use this as the background' };
  const images = [{ path: '/jobs/job-1/picture-1.png', mime: 'image/png', data: 'iVBORw0KGgo=' }];
  const codex = launchSpec({ name: 'codex', binary: '/a/codex' }, { ...config, images });
  const at = codex.args.indexOf('--image');
  assert(at > 0 && codex.args[at + 1] === images[0].path && at < codex.args.indexOf('--json'));
  assert.equal(codex.args.at(-1), '-'); assert.equal(codex.input, config.prompt);
  assert(!launchSpec({ name: 'codex', binary: '/a/codex' }, config).args.includes('--image'));
  const claude = launchSpec({ name: 'claude', binary: '/a/claude' }, { ...config, images });
  assert.deepEqual(claude.args.slice(0, 6), ['-p', '--output-format', 'stream-json', '--verbose', '--input-format', 'stream-json']);
  const message = JSON.parse(claude.input);
  assert.equal(message.type, 'user');
  assert.deepEqual(message.message.content, [{ type: 'text', text: config.prompt }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'iVBORw0KGgo=' } }]);
  const plain = launchSpec({ name: 'claude', binary: '/a/claude' }, config);
  assert(!plain.args.includes('--input-format')); assert.equal(plain.input, config.prompt);
});
