#!/usr/bin/env node
// BeeDazzle launcher: answers what you type in the BeeDazzle panel or Ctrl+Shift+K menu with an
// agent on this computer, without an agent session left open and listening.
//
// It waits for your messages on BeeDazzle (the wait_for_message tool, so the extension shows that
// an agent is listening), and for each one starts your agent's command-line tool in the background:
// Claude Code, Codex, Cursor's agent or Gemini CLI. The agent gets your message, the page it was
// sent from and BeeDazzle's browser tools, and nothing else on this computer: no shell, no files.
// What it says at the end is shown in your BeeDazzle chat. One message at a time; the rest wait.
//
//   BEEDAZZLE_TOKEN=ta_agent_… node beedazzle-launcher.mjs
//
// Options:
//   --agent claude|codex|cursor|gemini   which agent to start (default: the first one installed, in that order)
//   --command "my-agent --prompt {prompt}"   any other agent: {prompt} becomes the message; without it the
//                                        message goes to the command's stdin. Its stdout is the answer.
//   --timeout 600                        seconds an agent may take before it is stopped (default 600)
//   --once                               answer one message, then exit
// Environment:
//   BEEDAZZLE_TOKEN      an agent token from https://beedazzle.app/dashboard/connect (needs "Read" at least;
//                        the agent can only do what the token allows). Without it, the token is read from
//                        ~/.beedazzle/token (keep that file private: chmod 600), which suits a login service.
//   BEEDAZZLE_MCP_URL    default https://api.beedazzle.app/mcp; http://127.0.0.1:8799/mcp for the local bridge
//
// No dependencies: Node 18 or later.

import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const VERSION = '1.2.0';
// BEEDAZZLE_* names, or the TAMPERAGENT_* ones from before the rename.
const MCP_URL = process.env.BEEDAZZLE_MCP_URL || process.env.TAMPERAGENT_MCP_URL || 'https://api.beedazzle.app/mcp';
const TOKEN_FILE = path.join(os.homedir(), '.beedazzle', 'token');
const OLD_TOKEN_FILE = path.join(os.homedir(), '.tamperagent', 'token');
const TOKEN = (() => {
  const fromEnv = process.env.BEEDAZZLE_TOKEN || process.env.TAMPERAGENT_TOKEN;
  if (fromEnv) return fromEnv.trim();
  for (const file of [TOKEN_FILE, OLD_TOKEN_FILE]) {
    try {
      return fs.readFileSync(file, 'utf8').trim();
    } catch {}
  }
  return '';
})();
const WAIT_SECONDS = 240;

// ---------- options ----------

function options(argv) {
  const o = { agent: null, command: null, timeout: 600, once: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const value = () => {
      if (i + 1 >= argv.length) fail(`${a} needs a value.`);
      return argv[++i];
    };
    if (a === '--agent') o.agent = value();
    else if (a === '--command') o.command = value();
    else if (a === '--timeout') o.timeout = Math.max(30, Number(value()) || 600);
    else if (a === '--once') o.once = true;
    else if (a === '--version') {
      console.log(VERSION);
      process.exit(0);
    } else if (a === '--help' || a === '-h') {
      const lines = fs.readFileSync(new URL(import.meta.url), 'utf8').split('\n').slice(1);
      console.log(lines.slice(0, lines.findIndex((l) => !l.startsWith('//'))).map((l) => l.replace(/^\/\/ ?/, '')).join('\n'));
      process.exit(0);
    } else fail(`Unknown option ${a}. Try --help.`);
  }
  return o;
}

function fail(text) {
  console.error(`beedazzle-launcher: ${text}`);
  process.exit(1);
}

const log = (text) => console.log(`${new Date().toLocaleTimeString()}  ${text}`);

// ---------- BeeDazzle over MCP (plain JSON-RPC over HTTP; the endpoint is stateless) ----------

let seq = 0;
async function callTool(name, args = {}) {
  const id = ++seq;
  let res;
  try {
    res = await fetch(MCP_URL, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'user-agent': `beedazzle-launcher/${VERSION}`,
        ...(TOKEN ? { authorization: `Bearer ${TOKEN}` } : {}),
      },
      body: JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } }),
      signal: AbortSignal.timeout((WAIT_SECONDS + 60) * 1000),
    });
  } catch (e) {
    throw Object.assign(new Error(`can't reach ${MCP_URL}: ${e?.cause?.code || e?.message || e}`), { retry: true });
  }
  if (res.status === 401) throw Object.assign(new Error('BeeDazzle rejected the token. Make one at https://beedazzle.app/dashboard/connect and set BEEDAZZLE_TOKEN.'), { fatal: true });
  if (res.status === 429 || res.status >= 500) throw Object.assign(new Error(`BeeDazzle answered ${res.status}`), { retry: true });
  if (!res.ok) throw new Error(`BeeDazzle answered ${res.status}: ${(await res.text()).slice(0, 300)}`);
  let msg;
  if ((res.headers.get('content-type') || '').includes('text/event-stream')) {
    for (const line of (await res.text()).split('\n')) {
      if (!line.startsWith('data:')) continue;
      try {
        const m = JSON.parse(line.slice(5));
        if (m.id === id) msg = m;
      } catch {}
    }
  } else msg = await res.json();
  if (!msg) throw new Error('BeeDazzle sent an empty answer');
  if (msg.error) throw new Error(msg.error.message || 'MCP error');
  const content = msg.result?.content ?? [];
  return { text: content.filter((c) => c.type === 'text').map((c) => c.text).join('\n'), isError: !!msg.result?.isError };
}

// ---------- the agents ----------

const has = (bin) => {
  const r = spawnSync(process.platform === 'win32' ? 'where' : 'which', [bin], { stdio: 'ignore' });
  return r.status === 0;
};

// A folder of its own to work in, so an agent never starts inside one of your projects.
const WORKDIR = path.join(os.homedir(), '.beedazzle', 'launcher');
fs.mkdirSync(WORKDIR, { recursive: true });

// Each agent: the program, its arguments for one message, whether the message goes in on stdin
// (Claude Code; the others take it as an argument, cut to fit), and where its final answer ends up.
const AGENTS = {
  claude: {
    bin: 'claude',
    label: 'Claude Code',
    // Its own MCP config with only BeeDazzle in it, no built-in tools (no shell, no files), and
    // nothing that isn't allowed up front, since nobody is there to approve it.
    args(prompt, files) {
      const config = { mcpServers: { beedazzle: { type: 'http', url: MCP_URL, ...(TOKEN ? { headers: { Authorization: `Bearer ${TOKEN}` } } : {}) } } };
      fs.writeFileSync(files.mcp, JSON.stringify(config), { mode: 0o600 });
      return [
        '-p',
        '--mcp-config', files.mcp,
        '--strict-mcp-config',
        '--tools', '',
        '--allowedTools', 'mcp__beedazzle',
        '--disallowedTools', 'mcp__beedazzle__wait_for_message', 'mcp__beedazzle__reply',
        '--permission-mode', 'dontAsk',
        '--output-format', 'text',
      ];
    },
    stdin: true,
  },
  codex: {
    bin: 'codex',
    label: 'Codex',
    // BeeDazzle as an MCP server for this run (the token comes from the environment), a read-only
    // sandbox for anything else, and the last message written to a file.
    args(prompt, files) {
      return [
        'exec', '--skip-git-repo-check', '--ephemeral', '--sandbox', 'read-only', '--cd', WORKDIR,
        '-c', `mcp_servers.beedazzle.url=${JSON.stringify(MCP_URL)}`,
        ...(TOKEN ? ['-c', 'mcp_servers.beedazzle.bearer_token_env_var="BEEDAZZLE_TOKEN"'] : []),
        '-c', 'approval_policy="never"',
        '--output-last-message', files.last,
        prompt,
      ];
    },
    answerFile: true,
  },
  cursor: {
    bin: 'cursor-agent',
    label: 'Cursor',
    // Uses the beedazzle server from ~/.cursor/mcp.json (the dashboard's setup prompt adds it).
    args: (prompt) => ['-p', prompt, '--output-format', 'text', '--approve-mcps'],
  },
  gemini: {
    bin: 'gemini',
    label: 'Gemini CLI',
    // Uses the beedazzle server from ~/.gemini/settings.json; give it "trust": true there so its
    // tools can run with nobody to approve them.
    args: (prompt) => ['-p', prompt, '--allowed-mcp-server-names', 'beedazzle'],
  },
};

// Splits a --command template into arguments (quotes respected, no shell), with {prompt} filled in.
function commandArgs(template, prompt) {
  const parts = template.match(/"[^"]*"|'[^']*'|\S+/g) ?? [];
  const args = parts.map((p) => (/^(["']).*\1$/.test(p) ? p.slice(1, -1) : p));
  const usesPrompt = args.some((a) => a.includes('{prompt}'));
  return { args: args.map((a) => a.replaceAll('{prompt}', prompt)), stdin: usesPrompt ? null : prompt };
}

function promptFor(message) {
  return [
    'You are answering a message the user typed in BeeDazzle, the Chrome extension that lets you read, operate and change the websites open in their browser. You have BeeDazzle\'s tools and nothing else.',
    '',
    'Do what they ask, in their browser, with those tools. Read the page before changing it. For a change that should last, save a mod (CSS for looks, JavaScript with a MutationObserver for pages that re-render); check your work with a screenshot or by reading the page. Act only as far as the request needs. The tabs are signed in as the user: never enter passwords or payment details, and don\'t send page data anywhere.',
    '',
    'When you are done, end with one or two plain sentences for the user about what you did, or what stopped you. That text is shown in their BeeDazzle chat. Don\'t call wait_for_message or reply.',
    '',
    'Their message, with the page it was sent from:',
    message,
  ].join('\n');
}

function runAgent(o, agent, message) {
  const prompt = promptFor(message);
  const files = { mcp: path.join(WORKDIR, `mcp-${process.pid}.json`), last: path.join(WORKDIR, `answer-${process.pid}.txt`) };
  fs.rmSync(files.last, { force: true });
  let bin;
  let args;
  let stdin = null;
  if (o.command) {
    const c = commandArgs(o.command, prompt);
    [bin, ...args] = c.args;
    stdin = c.stdin;
  } else {
    bin = agent.bin;
    // One command-line argument can't be longer than 128 KB on Linux; a page's saved mods can be.
    const fitted = agent.stdin || prompt.length <= 100_000 ? prompt : `${prompt.slice(0, 100_000)}\n…(cut to fit)`;
    args = agent.args(fitted, files);
    if (agent.stdin) stdin = prompt;
  }
  return new Promise((resolve) => {
    let out = '';
    let err = '';
    const child = spawn(bin, args, {
      cwd: WORKDIR,
      env: { ...process.env, BEEDAZZLE_TOKEN: TOKEN, BEEDAZZLE_MCP_URL: MCP_URL, TAMPERAGENT_TOKEN: TOKEN, TAMPERAGENT_MCP_URL: MCP_URL },
      stdio: [stdin == null ? 'ignore' : 'pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    if (stdin != null) child.stdin.end(stdin);
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    const timer = setTimeout(() => {
      err += `\nStopped after ${o.timeout} seconds.`;
      child.kill('SIGTERM');
      setTimeout(() => child.kill('SIGKILL'), 5000).unref();
    }, o.timeout * 1000);
    const done = (code, spawnError) => {
      clearTimeout(timer);
      fs.rmSync(files.mcp, { force: true });
      let answer = out.trim();
      if (agent?.answerFile && !o.command) {
        try {
          answer = fs.readFileSync(files.last, 'utf8').trim() || answer;
        } catch {}
        fs.rmSync(files.last, { force: true });
      }
      resolve({ ok: code === 0 && !spawnError, answer, err: spawnError ? String(spawnError.message || spawnError) : err.trim() });
    };
    child.on('error', (e) => done(-1, e));
    child.on('close', (code) => done(code));
  });
}

// ---------- the loop ----------

const o = options(process.argv.slice(2));
let agent = null;
if (!o.command) {
  const name = o.agent ?? Object.keys(AGENTS).find((k) => has(AGENTS[k].bin));
  if (!name) fail('No agent found. Install Claude Code, Codex, Cursor\'s agent or Gemini CLI, or pass --command.');
  agent = AGENTS[name] ?? fail(`--agent must be one of: ${Object.keys(AGENTS).join(', ')}.`);
  if (!has(agent.bin)) fail(`${agent.label} (${agent.bin}) isn't installed or isn't on your PATH.`);
}
const who = o.command ? `"${o.command.split(/\s+/)[0]}"` : agent.label;

async function answer(message) {
  const ask = /<request>\n([\s\S]*?)\n<\/request>/.exec(message)?.[1] ?? message;
  const browserId = /browser_id="([^"]+)"/.exec(message)?.[1];
  log(`Message: ${ask.length > 80 ? `${ask.slice(0, 77)}…` : ask}`);
  log(`Starting ${who}…`);
  const started = Date.now();
  const r = await runAgent(o, agent, message);
  const secs = Math.round((Date.now() - started) / 1000);
  let text;
  if (r.ok && r.answer) text = r.answer;
  else if (r.ok) text = 'Done.';
  else {
    const why = (r.err || r.answer || 'no output').split('\n').filter(Boolean).slice(-3).join(' ').slice(0, 400);
    text = `${who} on ${os.hostname()} couldn't finish this: ${why}`;
  }
  if (text.length > 4000) text = `${text.slice(0, 3990)}…`;
  log(`${r.ok ? 'Done' : 'Failed'} in ${secs}s. Answering in the chat.`);
  await callTool('reply', { text, ...(browserId ? { browser_id: browserId } : {}) }).catch((e) => log(`Couldn't post the answer: ${e.message}`));
}

async function main() {
  if (!TOKEN && !/127\.0\.0\.1|localhost/.test(MCP_URL)) fail(`Set BEEDAZZLE_TOKEN, or put the token in ${TOKEN_FILE}. Make one at https://beedazzle.app/dashboard/connect.`);
  const status = await callTool('status').catch((e) => fail(e.message));
  let ready = null;
  try {
    ready = JSON.parse(status.text).ready;
  } catch {}
  log(`BeeDazzle launcher ${VERSION}: ${who} answers your messages from the BeeDazzle panel and menu.`);
  if (ready === false) log('No browser is connected right now; messages will wait until one is.');
  let backoff = 2;
  for (;;) {
    let r;
    try {
      r = await callTool('wait_for_message', { timeout_seconds: WAIT_SECONDS });
      backoff = 2;
    } catch (e) {
      if (e.fatal) fail(e.message);
      log(`${e.message}. Trying again in ${backoff}s.`);
      await new Promise((res) => setTimeout(res, backoff * 1000));
      backoff = Math.min(60, backoff * 2);
      continue;
    }
    if (r.isError) {
      log(`wait_for_message failed: ${r.text}`);
      await new Promise((res) => setTimeout(res, 5000));
      continue;
    }
    if (!r.text.includes('<request>')) continue; // nothing arrived in time; listen again
    await answer(r.text);
    if (o.once) return;
  }
}

process.on('SIGINT', () => {
  log('Stopped.');
  process.exit(0);
});
await main();
