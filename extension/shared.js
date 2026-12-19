// Mods: how BeeDazzle stores site changes and turns them into Chrome user scripts.
// A mod is { id, name, matches: [match patterns], css, js, enabled, createdAt, updatedAt },
// kept in chrome.storage.local under "mods" (an object keyed by id).

const J = JSON.stringify;

export async function getMods() {
  return (await chrome.storage.local.get('mods')).mods ?? {};
}

export async function putMods(mods) {
  await chrome.storage.local.set({ mods });
}

export function newModId() {
  return `mod-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

// chrome.userScripts only exists once the user turns on "Allow User Scripts" for this
// extension (chrome://extensions → BeeDazzle → Details).
export function userScriptsOn() {
  try {
    chrome.userScripts.getScripts().catch(() => {});
    return true;
  } catch {
    return false;
  }
}

// Injects the mod's CSS as a <style> tag, replacing an earlier copy of it.
export function cssCode(mod) {
  return `(() => {
  const id = ${J(mod.id)};
  document.querySelectorAll('style[data-beedazzle="' + id + '"]').forEach((e) => e.remove());
  const s = document.createElement('style');
  s.dataset.beedazzle = id;
  s.textContent = ${J(mod.css)};
  (document.head || document.documentElement).append(s);
  return { ok: true };
})()`;
}

// Runs the mod's JS. Before it runs, cleanups registered by an earlier run of the same mod
// on this page are called, so revising a mod doesn't stack two copies of it.
export function jsCode(mod) {
  const guard = mod.featuredKey ? `\n  if (location.origin !== ${J(new URL(mod.matches[0]).origin)}) throw new Error('The tab changed sites.');` : '';
  return `(async () => {${guard}
  const __bd = (globalThis.__beedazzle ??= {});
  for (const fn of (__bd[${J(mod.id)}] ?? []).splice(0)) { try { fn(); } catch {} }
  const __cleanups = (__bd[${J(mod.id)}] = []);
  const onCleanup = (fn) => { __cleanups.push(fn); };
${mod.js}
})().then(() => ({ ok: true }), (e) => {
  const message = String((e && e.stack) || e);
  console.error('[BeeDazzle] ' + ${J(mod.name)} + ':', e);
  try { chrome.runtime.sendMessage({ beedazzle: 'error', mod: ${J(mod.id)}, message, url: location.href }); } catch {}
  return { ok: false, error: message };
})`;
}

// Undoes a mod on the current page as far as it can without a reload.
export function undoCode(modId) {
  return `(() => {
  for (const fn of (globalThis.__beedazzle?.[${J(modId)}] ?? []).splice(0)) { try { fn(); } catch {} }
  document.querySelectorAll('style[data-beedazzle=${J(modId)}]').forEach((e) => e.remove());
  return { ok: true };
})()`;
}

export function toUserScripts(mod) {
  const out = [];
  if (mod.js?.trim()) {
    out.push({ id: `${mod.id}--js`, matches: mod.matches, js: [{ code: jsCode(mod) }], runAt: 'document_idle', world: 'USER_SCRIPT' });
  }
  return out;
}

// Makes Chrome's registered user scripts match the enabled mods in storage.
// Returns a list of registration errors (for example an invalid match pattern).
export async function registerAll() {
  if (!userScriptsOn()) return Object.values(await getMods()).some(m => m.enabled !== false && m.js?.trim())
    ? ['JavaScript reconstruction needs Allow User Scripts in Chrome → Extensions → BeeDazzle → Details. CSS changes work without it.'] : [];
  return navigator.locks.request('beedazzle-register', async () => {
    try {
      await chrome.userScripts.configureWorld({ messaging: true });
    } catch {}
    const wanted = new Map();
    for (const mod of Object.values(await getMods())) {
      if (mod.enabled === false) continue;
      for (const script of toUserScripts(mod)) wanted.set(script.id, script);
    }
    const current = await chrome.userScripts.getScripts();
    const same = (a, b) => a.js?.[0]?.code === b.js?.[0]?.code && J(a.matches) === J(b.matches);
    const stale = current.filter((s) => !wanted.has(s.id) || !same(wanted.get(s.id), s)).map((s) => s.id);
    if (stale.length) await chrome.userScripts.unregister({ ids: stale });
    const kept = new Set(current.map((s) => s.id).filter((id) => !stale.includes(id)));
    const errors = [];
    for (const script of wanted.values()) {
      if (kept.has(script.id)) continue;
      try {
        await chrome.userScripts.register([script]);
      } catch (e) {
        errors.push(`${script.id}: ${e?.message || e}`);
      }
    }
    return errors;
  });
}

// A bundled function, never eval: safe to run with chrome.scripting before User Scripts is enabled.
export function updateCSS(id, css, origin) {
  if (origin && location.origin !== origin) throw new Error('The tab changed sites.');
  for (const el of document.querySelectorAll('style[data-beedazzle]')) if (el.dataset.beedazzle === id) el.remove();
  if (css) {
    const el = document.createElement('style'); el.dataset.beedazzle = id; el.textContent = css;
    (document.head || document.documentElement).append(el);
  }
  return { ok: true };
}

// Chats are kept on this computer (local storage `chats`, newest first, up to 30), so a new chat or a
// browser restart loses none: { id, title, host, at, log }. Log entries: { id, type: 'user' | 'tool' |
// 'reply' | 'notice', text, state?, host? }. Each site shows its own chat (`siteChats`: host → chat id),
// like the app keeps one per app. A request belongs to the chat it was sent from (session `runChat`,
// started at `runStarted`): its tool calls and reply land there whichever site is open by then.
// Session `agentLog` mirrors that chat's log for the older side panel.
const CHATS_KEPT = 30;
const LOG_KEPT = 200;
export const newChatId = () => `chat-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
export const siteOf = (url) => { try { return /^https?:/.test(url || '') ? new URL(url).hostname.replace(/^www\./, '') : ''; } catch { return ''; } };
const chatLock = (fn) => navigator.locks.request('beedazzle-log', fn);

// `chat`: the chat to write to (the app's requests, each filed under the chat it came from); without
// it, the chat of the last request (cloud and API modes, one request at a time).
export async function editLog(fn, chat) {
  return chatLock(async () => {
    const [{ runChat }, { chats = [] }] = await Promise.all([chrome.storage.session.get('runChat'), chrome.storage.local.get('chats')]);
    const id = chat || runChat || newChatId();
    const log = [...(chats.find((c) => c.id === id)?.log || [])];
    fn(log);
    if (!chat || chat === runChat) await chrome.storage.session.set({ agentLog: log.slice(-LOG_KEPT), runChat: id });
    await keepChat(id, log, chats);
  });
}

async function keepChat(id, log, chats) {
  if (!log.length) return;
  const first = log.find((e) => e.type === 'user') || log[0];
  const chat = { id, title: String(first.text || '').slice(0, 160), host: log.find((e) => e.host)?.host || '', at: Date.now(), log: log.slice(-LOG_KEPT) };
  let kept = [chat, ...chats.filter((c) => c.id !== id)].slice(0, CHATS_KEPT);
  // Storage is full: drop the oldest chats until it fits.
  for (;;) {
    try { return await chrome.storage.local.set({ chats: kept }); } catch (e) {
      if (kept.length <= 1) throw e;
      kept = kept.slice(0, Math.ceil(kept.length / 2));
    }
  }
}

// The chat a site shows (a new one when it has none yet).
export async function chatFor(host) {
  return chatLock(async () => {
    const { siteChats = {} } = await chrome.storage.local.get('siteChats');
    if (siteChats[host]) return siteChats[host];
    const id = newChatId();
    await chrome.storage.local.set({ siteChats: { ...siteChats, [host]: id } });
    return id;
  });
}

// Shows a kept chat on a site, or a new one with no id.
export async function openChat(host, id) {
  return chatLock(async () => {
    const { siteChats = {} } = await chrome.storage.local.get('siteChats');
    await chrome.storage.local.set({ siteChats: { ...siteChats, [host]: id || newChatId() } });
  });
}

// The chat a request from `host` goes to; its tool calls and reply follow it there.
export async function startRun(host) {
  const id = await chatFor(host);
  await chrome.storage.session.set({ runChat: id, runStarted: Date.now() });
  return id;
}

export async function forgetChat(id) {
  return chatLock(async () => {
    const { chats = [], siteChats = {} } = await chrome.storage.local.get(['chats', 'siteChats']);
    const sites = Object.fromEntries(Object.entries(siteChats).filter(([, c]) => c !== id));
    await chrome.storage.local.set({ chats: chats.filter((c) => c.id !== id), siteChats: sites });
  });
}

// Runs code in a tab's isolated user-script world and returns { ok, error }.
export async function runInTab(tabId, code, world = 'USER_SCRIPT') {
  try {
    const [res] = await chrome.userScripts.execute({ target: { tabId }, js: [{ code }], world });
    if (res?.error) return { ok: false, error: String(res.error) };
    return res?.result ?? { ok: true };
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  }
}

