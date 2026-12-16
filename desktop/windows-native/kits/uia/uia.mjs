// The uia kit: any Windows app's controls through UI Automation, from outside the app. Nothing is
// loaded into the app, so it works where injection is refused and it checks that an in-process
// change really shows. The work is uia.ps1, run by Windows PowerShell as -EncodedCommand with its
// values in environment variables (never on a command line). Importing this module does no I/O.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';

const here = path.dirname(fileURLToPath(import.meta.url));
export const UIA_ACTIONS = ['invoke', 'toggle', 'set-value', 'select', 'expand', 'collapse', 'focus', 'bounds'];
const ALIASES = { click: 'invoke', 'set-text': 'set-value' };

// run(script, env, timeout) → stdout. The companion passes its own PowerShell runner; this one is
// for tests and tools on Windows.
export function powershellRunner({ env = process.env } = {}) {
  const root = env.SystemRoot && path.win32.isAbsolute(env.SystemRoot) ? env.SystemRoot : 'C:\\Windows';
  const exe = path.win32.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  return (script, vars, timeout = 60000) => new Promise((resolve, reject) => {
    execFile(exe, ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')],
      { env: { ...env, ...vars }, windowsHide: true, timeout, maxBuffer: 32 << 20 },
      (error, stdout, stderr) => error ? reject(new Error(powershellError(String(stderr)) || error.message)) : resolve(String(stdout)));
  });
}
// The first error line PowerShell wrote. With stderr redirected it writes CLIXML: the errors are
// <S S="Error"> elements with _xHHHH_ escapes.
export function powershellError(stderr) {
  let lines = stderr.split(/\r?\n/);
  if (/^#< CLIXML/.test(stderr)) {
    lines = [...stderr.matchAll(/<S S="Error">([^<]*)<\/S>/g)].map(m => m[1].replace(/_x([0-9A-F]{4})_/g, (_, h) => String.fromCharCode(parseInt(h, 16))).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')).join('').split(/\r?\n/);
  }
  const line = lines.map(l => l.trim()).find(l => l && !/^(At |\+|CategoryInfo|FullyQualifiedErrorId|#< CLIXML)/.test(l));
  return line ? line.replace(/^[\w-]+ : /, '') : '';
}

function checkPid(pid) { if (!Number.isInteger(pid) || pid <= 0) throw new Error('UI Automation needs the app\'s verified process id.'); }

export function createUia({ run } = {}) {
  run ||= powershellRunner();
  let script = null;
  async function call(vars, timeout) {
    script ||= (await fs.readFile(path.join(here, 'uia.ps1'), 'utf8')).replace(/^\uFEFF/, '');
    const out = String(await run(script, vars, timeout)).trim();
    return out ? JSON.parse(out) : null;
  }
  return {
    // The app's windows and controls: [{ id, type, name (automation id), text, bounds, enabled, checked?, children }].
    async tree(pid, { depth = 8, limit = 500 } = {}) {
      checkPid(pid);
      return (await call({ BEEDAZZLE_UIA_OP: 'tree', BEEDAZZLE_UIA_PID: String(pid), BEEDAZZLE_UIA_DEPTH: String(depth), BEEDAZZLE_UIA_LIMIT: String(limit) }, 90000)) || [];
    },
    // Elements whose type, name (automation id), text or id equal the given strings, without children.
    async find(pid, match = {}, { depth = 64, limit = 5000 } = {}) {
      checkPid(pid);
      const wanted = Object.fromEntries(['type', 'name', 'text', 'id'].filter(k => match[k] !== undefined).map(k => [k, String(match[k])]));
      return (await call({ BEEDAZZLE_UIA_OP: 'find', BEEDAZZLE_UIA_PID: String(pid), BEEDAZZLE_UIA_DEPTH: String(depth), BEEDAZZLE_UIA_LIMIT: String(limit), BEEDAZZLE_UIA_MATCH: JSON.stringify(wanted) }, 90000)) || [];
    },
    async act(pid, id, action, value) {
      checkPid(pid);
      action = ALIASES[action] || action;
      if (typeof id !== 'string' || !/^-?\d+(\.-?\d+)*$/.test(id)) throw new Error('UI Automation ids look like "42.1234.5"; take one from the tree.');
      if (!UIA_ACTIONS.includes(action)) throw new Error(`Unknown action ${JSON.stringify(action)}. UI Automation can ${UIA_ACTIONS.join(', ')}.`);
      const text = action === 'bounds' ? JSON.stringify(value || {}) : value === undefined ? '' : String(value);
      if (text.length > 100000) throw new Error('The value is too long.');
      return call({ BEEDAZZLE_UIA_OP: 'act', BEEDAZZLE_UIA_PID: String(pid), BEEDAZZLE_UIA_ID: id, BEEDAZZLE_UIA_ACTION: action, BEEDAZZLE_UIA_VALUE: text }, 30000);
    },
  };
}

const string = { type: 'string' };
// MCP tools for the engine to register on Windows native apps. The engine supplies the pid it has
// verified for `app`; callers never choose a process.
export const UIA_TOOLS = [
  { name: 'read_app_controls', description: 'Read the selected Windows app\'s windows and controls through UI Automation, from outside the app (no injection). Returns [{ id, type, name (automation id), text, bounds in screen pixels, enabled, checked, children }]. Use it to find controls and to check that a change really shows.',
    inputSchema: { type: 'object', properties: { app: string, depth: { type: 'integer', minimum: 0, maximum: 64 }, limit: { type: 'integer', minimum: 1, maximum: 5000 } }, required: ['app'], additionalProperties: false } },
  { name: 'use_app_control', description: 'Use one control of the selected Windows app through UI Automation, like a person would: invoke (press), toggle, set-value (type into it), select, expand, collapse, focus, or bounds ({ x, y, width, height } for windows). id comes from read_app_controls.',
    inputSchema: { type: 'object', properties: { app: string, id: string, action: { type: 'string', enum: UIA_ACTIONS }, value: {} }, required: ['app', 'id', 'action'], additionalProperties: false } },
];

export async function uiaTool(name, input, { pid, uia = createUia() }) {
  if (name === 'read_app_controls') return { content: JSON.stringify(await uia.tree(pid, { depth: input.depth ?? 8, limit: input.limit ?? 500 })) };
  if (name === 'use_app_control') return { content: JSON.stringify(await uia.act(pid, input.id, input.action, input.value)) };
  throw new Error(`Unknown UI Automation tool ${name}.`);
}
