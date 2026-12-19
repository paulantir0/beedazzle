import { execTool, modsFor, modSummary, activeTab, editable, undoLatest, loaded } from './actions.js';
import { getMods } from './shared.js';
import { track } from './analytics.js';
export const COMPANION = 'http://127.0.0.1:8798';
export async function companionFetch(route, body) {
  const { companionToken } = await chrome.storage.local.get('companionToken');
  const response = await fetch(COMPANION + route, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'content-type': 'application/json', 'x-beedazzle': '1', 'x-beedazzle-extension': chrome.runtime.id, ...(companionToken ? { authorization: `Bearer ${companionToken}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(5000), cache: 'no-store',
  });
  const data = await response.json();
  if (!response.ok) { if (response.status === 401) await chrome.storage.local.remove('companionToken'); throw new Error(data.error || 'The BeeDazzle app could not connect.'); }
  return data;
}

// Pairs with the BeeDazzle app on this computer. The app approves the store extension at once; any other
// copy gets a code to allow in the app, which onCode shows. Resolves once the token is saved.
export async function pairWithApp(onCode = () => {}) {
  const pair = await companionFetch('/pair/start', {});
  if (!pair.approved) onCode(pair.code);
  for (let first = true, deadline = Date.now() + 120000; Date.now() < deadline; first = false) {
    if (!pair.approved || !first) await new Promise((r) => setTimeout(r, 1000));
    const result = await companionFetch('/pair/poll', { id: pair.id });
    if (!result.token) continue;
    await chrome.storage.local.set({ companionToken: result.token, brain: 'companion' });
    await chrome.runtime.sendMessage({ type: 'beedazzle-kick' }).catch(() => {});
    track('app_paired', { kind: pair.approved ? 'store' : 'code' });
    return;
  }
  throw new Error('The code expired. Click Connect to try again.');
}

// One dictation sign-in for the app and this extension: send ours if we have one, keep the app's if we
// don't (the app's /ext/account). After "Sign out" here we don't take the app's back until the next Sign in.
const DESKTOP_TOKEN = /^bd_desktop_[A-Za-z0-9]+$/;
export async function shareAccount() {
  const { companionToken, accountToken, accountSignedOut } = await chrome.storage.local.get(['companionToken', 'accountToken', 'accountSignedOut']);
  if (!companionToken) return null;
  const ours = DESKTOP_TOKEN.test(accountToken ?? '') ? accountToken : null;
  const r = await companionFetch('/ext/account', ours ? { token: ours } : {});
  if (ours) return ours;
  if (accountSignedOut || !DESKTOP_TOKEN.test(r?.token ?? '')) return null;
  await chrome.storage.local.set({ accountToken: r.token });
  return r.token;
}

// Every call is pinned to the exact tab and origin selected when the user sent the request.
export async function scopedBrowserCall(command) {
  const { name, input = {}, target } = command;
  if (!target || target.kind !== 'browser') throw new Error('Invalid target.');
  const tab = await chrome.tabs.get(target.tabId);
  if (!editable(tab) || new URL(tab.url).origin !== target.origin) throw new Error('The selected tab navigated to another site. Send a new request there.');
  const allowed = ['get_page', 'query_page', 'find', 'screenshot', 'act', 'run_js', 'reload_tab', 'navigate', 'console_log', 'network_log', 'list_mods', 'save_mod', 'toggle_mod', 'delete_mod', 'undo'];
  if (!allowed.includes(name)) throw new Error('This tool isn’t available through the BeeDazzle app.');
  if ('tab_id' in input || 'matches' in input || 'all' in input) throw new Error('The target is fixed by the user.');
  if (name === 'undo') return undoLatest(tab);
  // Other pages of the same site only: the request stays pinned to it.
  if (name === 'navigate') {
    let url;
    try { url = new URL(input.url, tab.url); } catch { throw new Error('Give a URL on this site.'); }
    if (url.origin !== target.origin) throw new Error(`Stay on ${target.origin}: this request is pinned to it.`);
    const done = loaded(tab.id);
    await chrome.tabs.update(tab.id, { url: url.href });
    const after = await done;
    return { content: JSON.stringify({ url: after?.url ?? url.href, title: after?.title ?? '' }) };
  }
  const site = new URL(target.origin);
  const matches = [`${site.protocol}//${site.hostname}/*`];
  if (input.id) {
    const mod = (await getMods())[input.id];
    if (!mod || mod.matches.length !== 1 || mod.matches[0] !== matches[0]) throw new Error('This change belongs to a different site.');
  }
  if (name === 'list_mods') return { content: JSON.stringify((await modsFor(tab)).filter(m => m.matches.length === 1 && m.matches[0] === matches[0]).map(modSummary)) };
  return execTool(name, { ...input, ...(name === 'save_mod' ? { matches } : {}) }, tab);
}

export async function currentBrowserTarget() {
  const tab = await activeTab('focused');
  if (!editable(tab) || !/^https?:/.test(tab.url)) throw new Error('Open a regular website, not Chrome settings or the Web Store.');
  return { content: JSON.stringify({ protocol: 'beedazzle-browser-1', tab_id: tab.id, url: tab.url, title: tab.title }) };
}

// Whether the BeeDazzle app answers on this computer (asking needs no pairing).
export async function appRunning() {
  try { return (await fetch(COMPANION + '/health', { headers: { 'x-beedazzle': '1' }, signal: AbortSignal.timeout(1500), cache: 'no-store' })).ok; } catch { return false; }
}

// Starts the app through the script it registered with Chrome for this extension when they were paired
// (desktop/native-host.mjs), then waits until it answers. The script exits without answering, which
// Chrome reports as an error; only a missing or refused script means the app can't be started.
export const NATIVE_HOST = 'app.beedazzle.open';
export async function startApp() {
  if (await appRunning()) return;
  try {
    await Promise.race([chrome.runtime.sendNativeMessage(NATIVE_HOST, { open: true }), new Promise((r) => setTimeout(r, 4000))]);
  } catch (e) {
    if (!chrome.runtime.sendNativeMessage || /not found|forbidden/i.test(e?.message || '')) throw new Error('Open the BeeDazzle app on this computer. (Chrome can start it once the app is updated and opened once.)');
  }
  for (const until = Date.now() + 30000; Date.now() < until;) {
    await new Promise((r) => setTimeout(r, 700));
    await chrome.storage.session.get('bridgeStatus'); // any extension call keeps the worker awake
    if (await appRunning()) return;
  }
  throw new Error('The BeeDazzle app didn’t start. Open it from your apps menu.');
}

// Runs in the background worker, not the panel: requests keep going with the panel closed. A missed
// poll (the app busy for a moment) is tried again within seconds; after a few in a row the app counts
// as closed and the keepalive alarm looks again every 30 seconds. With another model picked, it carries on
// only until the app's own requests are done.
let polling = false;
const working = (data) => data.browserBusy !== false && (Array.isArray(data.runs) ? data.runs.length > 0 : !!data.busy);
export async function companionLoop({ status, reply, tool }) {
  if (polling) return;
  polling = true;
  let missed = 0, shared = false, left = 0;
  try {
    while (true) {
      const { brain, companionToken } = await chrome.storage.local.get(['brain', 'companionToken']);
      if (brain && brain !== 'companion' && !left) return;
      if (!companionToken) { await status({ mode: 'companion', connected: false, agentListening: false, notice: 'Open the BeeDazzle app on this computer, then click Connect.' }); return; }
      try {
        const data = await companionFetch('/ext/poll');
        missed = 0;
        left = working(data) ? 2 : Math.max(0, left - 1); // once more after the last one, for its answer
        if (!shared) { shared = true; shareAccount().catch(() => {}); }
        await status({ mode: 'companion', linked: true, connected: true, agentListening: data.agentReady, busy: data.busy, browserBusy: data.browserBusy, runs: Array.isArray(data.runs) ? data.runs.filter((r) => r?.chat).map((r) => ({ chat: r.chat, started: r.started })) : undefined, agent: data.agent, agents: data.agents || [], notice: data.agentReady ? null : 'Sign in to Claude Code or Codex on this computer, then check again in the BeeDazzle app.' });
        for (const c of data.commands || []) {
          if (c.kind === 'reply') { await reply(c.text, !!c.error, c.chat, c.stats); continue; }
          let result;
          try { result = await (c.name === '__current_tab' ? currentBrowserTarget() : scopedBrowserCall(c)); } catch (e) { result = { content: e.message, isError: true }; }
          if (c.name !== '__current_tab') await tool(c, result);
          await companionFetch('/ext/result', { id: c.id, result });
        }
      } catch (e) {
        missed += 1;
        if (missed >= 2) await status({ mode: 'companion', connected: false, agentListening: false, notice: e.message });
        if (missed >= 4) return;
        await new Promise((r) => setTimeout(r, 1000 * missed));
        continue;
      }
      await new Promise(r => setTimeout(r, 1000));
    }
  } finally { polling = false; }
}
/** A chat's last few requests with their answers, for a model that starts in the middle of it. */
export function earlier(log) {
  const pairs = [];
  for (const e of log) {
    if (e.type === 'user') pairs.push({ request: e.text, reply: '' });
    else if (e.type === 'reply' && pairs.length && !pairs.at(-1).reply) pairs.at(-1).reply = e.text;
  }
  pairs.pop(); // the request being sent now
  return pairs.filter((p) => p.reply).slice(-4).map((p) => ({ request: p.request.slice(0, 2000), reply: p.reply.slice(0, 4000) }));
}
export async function companionChat(text, tab, chat) {
  tab ||= await activeTab('focused');
  if (!editable(tab)) throw new Error('Open a website first.');
  // The chat's id and its earlier requests and replies: the app remembers each chat apart, and a chat
  // opened again after the app restarted still has what was said.
  const { chats = [] } = await chrome.storage.local.get('chats');
  await companionFetch('/ext/chat', { text, tab_id: tab.id, url: tab.url, title: tab.title, chat, earlier: earlier(chats.find((c) => c.id === chat)?.log || []) });
  return { ok: true, agentListening: true };
}
