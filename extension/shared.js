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
  document.querySelectorAll('style[data-tamperagent="' + id + '"]').forEach((e) => e.remove());
  const s = document.createElement('style');
  s.dataset.tamperagent = id;
  s.textContent = ${J(mod.css)};
  (document.head || document.documentElement).append(s);
  return { ok: true };
})()`;
}

// Runs the mod's JS. Before it runs, cleanups registered by an earlier run of the same mod
// on this page are called, so revising a mod doesn't stack two copies of it.
export function jsCode(mod) {
  return `(async () => {
  const __ta = (globalThis.__tamperagent ??= {});
  for (const fn of (__ta[${J(mod.id)}] ?? []).splice(0)) { try { fn(); } catch {} }
  const __cleanups = (__ta[${J(mod.id)}] = []);
  const onCleanup = (fn) => { __cleanups.push(fn); };
${mod.js}
})().then(() => ({ ok: true }), (e) => {
  const message = String((e && e.stack) || e);
  console.error('[BeeDazzle] ' + ${J(mod.name)} + ':', e);
  try { chrome.runtime.sendMessage({ tamperagent: 'error', mod: ${J(mod.id)}, message, url: location.href }); } catch {}
  return { ok: false, error: message };
})`;
}

// Undoes a mod on the current page as far as it can without a reload.
export function undoCode(modId) {
  return `(() => {
  for (const fn of (globalThis.__tamperagent?.[${J(modId)}] ?? []).splice(0)) { try { fn(); } catch {} }
  document.querySelectorAll('style[data-tamperagent=${J(modId)}]').forEach((e) => e.remove());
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
  return navigator.locks.request('tamperagent-register', async () => {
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
export function updateCSS(id, css) {
  for (const el of document.querySelectorAll('style[data-tamperagent]')) if (el.dataset.tamperagent === id) el.remove();
  if (css) {
    const el = document.createElement('style'); el.dataset.tamperagent = id; el.textContent = css;
    (document.head || document.documentElement).append(el);
  }
  return { ok: true };
}

// The local-agent chat, kept in session storage so the panel can show what happened while it
// was closed. Entries: { id, type: 'user' | 'tool' | 'reply' | 'notice', text, state? }.
export async function editLog(fn) {
  return navigator.locks.request('tamperagent-log', async () => {
    const { agentLog = [] } = await chrome.storage.session.get('agentLog');
    fn(agentLog);
    await chrome.storage.session.set({ agentLog: agentLog.slice(-200) });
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

