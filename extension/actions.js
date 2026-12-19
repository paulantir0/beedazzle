// What BeeDazzle can do in the browser: read and act on tabs, save/apply/switch off mods, and
// debug pages. Used by the side panel (Claude API mode, the mod list) and by the background
// worker (agents over the cloud or the local bridge), so nothing here touches the panel's DOM.
import { getMods, putMods, newModId, registerAll, runInTab, updateCSS, jsCode, undoCode, userScriptsOn } from './shared.js';
import { pageOutline, pageText, queryPage, findText } from './page-tools.js';
import { act, captureTab, consoleLog, networkLog, send as cdpSend } from './cdp.js';
import { track } from './analytics.js';
import { forTab, gardenUpdate, isPackaged, packagedChange, sameChange, sameSite } from './featured-mods.js';

const J = JSON.stringify;
// Usage analytics: which kind of change on which site (its domain), never its code.
const changed = (event, mod, props = {}) => track(event, { domain: mod?.matches?.[0], ...props });
const kindOf = (mod) => [mod.css?.trim() && 'css', mod.js?.trim() && 'js'].filter(Boolean).join('+');
export const OUTLINE_CHARS = 40000;

// The panel asks for its own window's tab. The background worker passes 'focused' for the tab the
// user is looking at in their browser windows. It reads the full window list rather than Chrome's
// "last focused window", which can be an empty window another app or extension opened.
export async function activeTab(where = { currentWindow: true }) {
  if (where === 'focused') {
    const wins = await chrome.windows.getAll({ populate: true, windowTypes: ['normal'] });
    const candidates = wins.map((w) => ({ w, tab: w.tabs?.find((t) => t.active) })).filter((c) => c.tab);
    const byRecent = (a, b) => (b.tab.lastAccessed ?? 0) - (a.tab.lastAccessed ?? 0);
    return (candidates.find((c) => c.w.focused) ?? candidates.sort(byRecent)[0])?.tab;
  }
  const [tab] = await chrome.tabs.query({ active: true, ...where });
  return tab;
}

export function editable(tab) {
  let url;
  try {
    url = new URL(tab?.url);
  } catch {
    return false;
  }
  if (!['http:', 'https:', 'file:'].includes(url.protocol)) return false;
  return url.hostname !== 'chromewebstore.google.com' && !(url.hostname === 'chrome.google.com' && url.pathname.startsWith('/webstore'));
}

export async function appliesTo(mod, tab) {
  try {
    return (await chrome.tabs.query({ url: mod.matches })).some((t) => t.id === tab.id);
  } catch {
    return false;
  }
}

export async function modsFor(tab) {
  const mods = Object.values(await getMods());
  const hits = await Promise.all(mods.map((m) => appliesTo(m, tab)));
  return mods.filter((_, i) => hits[i]).sort((a, b) => a.createdAt - b.createdAt);
}

export const modSummary = (m) => ({ id: m.id, name: m.name, description: m.description ?? '', matches: m.matches, enabled: m.enabled !== false, css: m.css, js: m.js });

export async function applyNow(mod, tab) {
  const errors = [];
  if (userScriptsOn()) await runInTab(tab.id, undoCode(mod.id));
  const origin = mod.featuredKey ? new URL(mod.matches[0]).origin : null;
  try { await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: updateCSS, args: [mod.id, mod.css || '', origin] }); }
  catch (e) { errors.push(`CSS: ${e.message}`); }
  if (mod.js.trim()) {
    const r = await runInTab(tab.id, jsCode(mod));
    if (!r.ok) errors.push(`JS: ${r.error}`);
  }
  return errors;
}

// All packaged changes register cleanup. Stop them in place so switching off
// Record room leaves Spotify playing. For other scripts, keep the reload.
export async function takeOff(mod) {
  let tabs = [];
  try {
    tabs = await chrome.tabs.query({ url: mod.matches });
  } catch {}
  const clean = mod.featuredKey && mod.js.trim() && userScriptsOn() && await isPackaged(mod, mod.featuredKey);
  for (const t of tabs) {
    if (clean && (await runInTab(t.id, undoCode(mod.id))).ok) continue;
    if (mod.js.trim()) chrome.tabs.reload(t.id);
    else await chrome.scripting.executeScript({ target: { tabId: t.id }, func: updateCSS, args: [mod.id, ''] }).catch(() => {});
  }
}

export async function saveMod(input, tab) {
  return navigator.locks.request('beedazzle-mod-edit', () => saveModLocked(input, tab));
}

// Invoked only by the two extension panels. The key selects packaged assets,
// never caller-supplied paths, match patterns, or code. Loading may take long
// enough for the user to switch tabs, so re-check inside the shared edit lock.
export async function addFeatured(key, tab, updateId) {
  const item = forTab(tab).find((entry) => entry.key === key);
  if (!item) throw new Error('This change is unavailable on this site.');
  const input = await packagedChange(key);
  const result = await navigator.locks.request('beedazzle-mod-edit', async () => {
    if (!updateId) return saveModLocked(input, tab, key);
    // Re-read under the edit lock. Another window might have edited this
    // copy, changed its switch or installed a second copy since rendering.
    if (await gardenUpdate(key, Object.values(await getMods()), input) !== updateId)
      throw new Error('The saved copy changed. Reopen the site menu to check it.');
    return saveModLocked({ ...input, id: updateId }, tab, key);
  });
  if (result.isError) {
    let reason = result.content;
    try { reason = JSON.parse(reason).errors?.join(' ') || reason; } catch {}
    throw new Error(reason);
  }
  return JSON.parse(result.content);
}
async function remember(before, after) {
  const { modHistory = [] } = await chrome.storage.local.get('modHistory');
  await chrome.storage.local.set({ modHistory: [...modHistory, { before, after }].slice(-30) });
}
async function saveModLocked(input, tab, addedKey) {
  const mods = await getMods();
  const existing = input.id ? mods[input.id] : null;
  if (input.id && !existing) return { content: `No saved mod has id "${input.id}". Leave out id to create a new mod.`, isError: true };
  if (!input.name?.trim() || !Array.isArray(input.matches) || !input.matches.length) return { content: 'A name and at least one site match are required.', isError: true };
  // The desktop's existing save_mod command sends the first-party source
  // without a key. Keep the same provenance and avoid double installation.
  let key = addedKey || (existing?.featuredKey && sameSite(existing, input) ? existing.featuredKey : null);
  if (!key && !existing) {
    const item = forTab(tab).find((entry) => entry.name === input.name && input.matches[0] === 'https://' + entry.host + '/*');
    if (item && await isPackaged(input, item.key)) key = item.key;
  }
  if (key && !existing) {
    const saved = Object.values(mods).find((m) => (m.featuredKey === key && sameSite(m, input)) || sameChange(m, input));
    if (saved) {
      if (saved.source?.removed || saved.enabled === false || !sameChange(saved, input))
        return { isError: true, content: 'A saved copy already exists. Check its switch or edits in your site menu.' };
      return { content: J({ id: saved.id, saved: true, alreadyInstalled: true, ranOnCurrentTab: false }) };
    }
    if (Object.values(mods).some((m) => sameSite(m, input) && m.name === input.name))
      return { isError: true, content: 'A different change already has this name. Rename or remove that copy first.' };
  }
  if (input.js?.trim() && !userScriptsOn()) return { content: 'Turn on Allow User Scripts in Chrome → Extensions → BeeDazzle → Details to save JavaScript. CSS works without it.', isError: true };
  const now = Date.now();
  const mod = {
    id: existing?.id ?? newModId(),
    name: input.name.trim(),
    description: String(input.description ?? existing?.description ?? '').trim().slice(0, 300),
    matches: input.matches.map((m) => m.trim()),
    css: input.css ?? '',
    js: input.js ?? '',
    enabled: true,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
    ...(key ? { featuredKey: key } : {}),
    // A mod from the hub (hub.js) stays someone else's, now changed here.
    ...(existing?.source ? { source: { ...existing.source, edited: true } } : {}),
  };
  if (existing?.source?.removed) return { content: 'BeeDazzle took this mod down from the hub, so it stays off. Remove it, or save your change as a new mod (leave out id).', isError: true };
  if (!mod.css.trim() && !mod.js.trim()) return { content: 'Give css, js, or both.', isError: true };
  let here;
  try {
    here = (await chrome.tabs.query({ url: mod.matches })).some((t) => t.id === tab?.id);
  } catch (e) {
    return { content: `Invalid match pattern: ${e?.message || e}`, isError: true };
  }
  if (addedKey && (!here || !isCurrentSite(await activeTab(), tab, addedKey)))
    return { isError: true, content: 'The selected tab changed. Open the site menu and try again.' };
  mods[mod.id] = mod;
  await putMods(mods);
  const registerErrors = await registerAll();
  if (registerErrors.length && mod.js.trim()) {
    if (existing) mods[mod.id] = existing; else delete mods[mod.id];
    await putMods(mods); await registerAll();
    return { content: `Change was not saved: ${registerErrors.join('; ')}`, isError: true };
  }
  if (!here) {
    await remember(existing, mod);
    changed('mod_saved', mod, { kind: kindOf(mod), new: !existing });
    return { content: J({ id: mod.id, saved: true, ranOnCurrentTab: false, note: 'The tab does not match these patterns, so nothing changed on it yet.' }) };
  }
  const errors = await applyNow(mod, tab);
  if (errors.length) {
    if (existing) mods[mod.id] = existing; else delete mods[mod.id];
    await putMods(mods); await registerAll();
    if (existing?.enabled !== false && existing) await applyNow(existing, tab); else await takeOff(mod);
    return { content: J({ saved: false, rolledBack: true, errors }), isError: true };
  }
  await remember(existing, mod);
  changed('mod_saved', mod, { kind: kindOf(mod), new: !existing });
  return { content: J({ id: mod.id, saved: true, ranOnCurrentTab: true, errors: [] }) };
}

function isCurrentSite(active, tab, key) {
  return active?.id === tab.id && forTab(active).some((item) => item.key === key);
}

export async function undoLatest(tab) {
  return navigator.locks.request('beedazzle-mod-edit', async () => {
    const { modHistory = [] } = await chrome.storage.local.get('modHistory');
    let index = -1;
    for (let i = modHistory.length - 1; i >= 0; i--) if (await appliesTo(modHistory[i].after || modHistory[i].before, tab)) { index = i; break; }
    if (index < 0) return { content: 'No changes to undo on this site.', isError: true };
    const { before, after } = modHistory[index];
    const mods = await getMods();
    if (before) mods[before.id] = before; else delete mods[after.id];
    await putMods(mods); await registerAll();
    if (after) await takeOff(after);
    if (before?.enabled !== false && before) await applyNow(before, tab);
    modHistory.splice(index, 1); await chrome.storage.local.set({ modHistory });
    changed('mod_undone', after || before);
    return { content: 'Undid the last change on this site.' };
  });
}

export async function deleteMod(id) {
  return navigator.locks.request('beedazzle-mod-edit', () => deleteModLocked(id));
}
async function deleteModLocked(id) {
  const mods = await getMods();
  const mod = mods[id];
  if (!mod) return { content: `No saved mod has id "${id}".`, isError: true };
  delete mods[id];
  await putMods(mods);
  await registerAll();
  await takeOff(mod);
  await remember(mod, null);
  changed('mod_deleted', mod);
  return { content: J({ deleted: id, name: mod.name }) };
}

export async function setEnabled(id, enabled, tab) {
  return navigator.locks.request('beedazzle-mod-edit', async () => {
    const mods = await getMods(), before = mods[id];
    if (!before) return null;
    if (enabled && before.source?.removed) throw new Error('BeeDazzle took this mod down from the hub, so it stays off. You can delete it.');
    if (enabled && before.js?.trim() && !userScriptsOn()) throw new Error('Turn on Allow User Scripts first: this change uses JavaScript.');
    const mod = { ...before, enabled, updatedAt: Date.now() };
    mods[id] = mod; await putMods(mods);
    const registrationErrors = await registerAll();
    const errors = mod.js?.trim() ? registrationErrors : [];
    if (enabled && tab && await appliesTo(mod, tab)) errors.push(...await applyNow(mod, tab));
    if (enabled && errors.length) {
      mods[id] = before; await putMods(mods); await registerAll(); await takeOff(mod);
      throw new Error(errors.join('; '));
    }
    if (!enabled) await takeOff(mod);
    await remember(before, mod);
    changed('mod_toggled', mod, { on: enabled });
    return mod;
  });
}

const inPage = async (tab, func, ...args) => (await chrome.scripting.executeScript({ target: { tabId: tab.id }, func, args }))[0]?.result;

export async function readPage(tab, { mode = 'outline', selector, max_chars: max = OUTLINE_CHARS } = {}) {
  if (mode === 'text') {
    const p = await inPage(tab, pageText, max, selector ?? null);
    if (!p) throw new Error('The page did not answer (it may be loading or navigating).');
    if (p.error) throw new Error(p.error);
    return `<page url=${J(p.url)} title=${J(p.title)}>\n${p.text}${p.truncated ? `\n(cut at ${max} characters)` : ''}\n</page>`;
  }
  const p = await inPage(tab, pageOutline, max, selector ?? null);
  if (!p) throw new Error('The page did not answer (it may be loading or navigating).');
  if (p.error) throw new Error(p.error);
  const cut = p.truncated ? `\n(outline cut at ${max.toLocaleString()} characters; scope it with selector, or use query_page / find)` : '';
  return `<page url=${J(p.url)} title=${J(p.title)}>\n${p.outline}${cut}\n</page>`;
}

// Waits for a tab to finish loading (or gives up after `ms`).
export function loaded(tabId, ms = 15000) {
  return new Promise((resolve) => {
    const done = () => {
      chrome.tabs.onUpdated.removeListener(listener);
      clearTimeout(timer);
      chrome.tabs.get(tabId).then(resolve, () => resolve(null));
    };
    const listener = (id, info) => id === tabId && info.status === 'complete' && done();
    const timer = setTimeout(done, ms);
    chrome.tabs.onUpdated.addListener(listener);
  });
}

// Page tools: the ones that act on one tab.
export async function execTool(name, input, tab) {
  switch (name) {
    case 'delete_mod': return deleteMod(input.id);
    case 'toggle_mod': {
      const mod = await setEnabled(input.id, input.enabled, tab);
      return mod ? { content: J({ id: mod.id, enabled: mod.enabled }) } : { content: 'Mod not found.', isError: true };
    }
    case 'get_page':
      try {
        return { content: await readPage(tab, input) };
      } catch (e) {
        return { content: e.message, isError: true };
      }
    case 'query_page': {
      const result = (await inPage(tab, queryPage, input.selector, input.limit ?? 5)) ?? { error: 'The page did not answer (it may be loading or navigating).' };
      return { content: J(result), isError: !!result.error };
    }
    case 'find': {
      const result = (await inPage(tab, findText, input.text, input.limit ?? 10)) ?? { error: 'The page did not answer.' };
      return { content: J(result), isError: !!result.error };
    }
    case 'screenshot': {
      const data = await captureTab(tab, input);
      return { content: `Screenshot of ${tab.title} (${tab.url})${input.full_page ? ', full page' : ''}`, image: { mimeType: 'image/jpeg', data } };
    }
    case 'act':
      return act(tab, input.steps);
    case 'run_js':
      return runJs(tab, input.code, input.world);
    case 'reload_tab':
      await chrome.tabs.reload(tab.id, { bypassCache: !!input.bypass_cache });
      await loaded(tab.id);
      return { content: J({ reloaded: tab.id }) };
    case 'network_log':
      return networkLog(tab.id, input);
    case 'console_log':
      return consoleLog(tab.id, input);
    case 'cdp': {
      const result = await cdpSend(tab.id, input.method, input.params ?? {});
      let text = J(result ?? {});
      if (text.length > 200000) text = text.slice(0, 200000) + '…(cut)';
      return { content: text };
    }
    case 'save_mod':
      return saveMod(input, tab);
    case 'list_mods': {
      const mods = input.all ? Object.values(await getMods()) : await modsFor(tab);
      return { content: J(mods.map(modSummary)) };
    }
  }
  return { content: `Unknown tool ${name}`, isError: true };
}

// ---------- whole-browser tools ----------

const tabSummary = (t) => ({ id: t.id, windowId: t.windowId, active: t.active, title: t.title, url: t.url ?? t.pendingUrl, lastAccessed: t.lastAccessed ? new Date(t.lastAccessed).toISOString() : undefined });

// Tools that don't need a page. Return null for names they don't handle.
export async function browserTool(name, input) {
  switch (name) {
    case 'list_tabs': {
      const wins = await chrome.windows.getAll({ populate: true, windowTypes: ['normal'] });
      const current = await activeTab('focused');
      return {
        content: J({
          currentTabId: current?.id ?? null,
          windows: wins.map((w) => ({ id: w.id, focused: w.focused, state: w.state, tabs: (w.tabs ?? []).map(tabSummary) })),
        }),
      };
    }
    case 'open_tab': {
      const tab = await chrome.tabs.create({ url: input.url, active: input.active !== false });
      return { content: J(tabSummary((await loaded(tab.id)) ?? tab)) };
    }
    case 'navigate': {
      const target = input.tab_id ?? (await activeTab('focused'))?.id;
      if (target == null) return { content: 'No tab to navigate.', isError: true };
      const wait = loaded(target);
      if (input.url === 'back') await chrome.tabs.goBack(target);
      else if (input.url === 'forward') await chrome.tabs.goForward(target);
      else await chrome.tabs.update(target, { url: input.url });
      return { content: J(tabSummary((await wait) ?? { id: target })) };
    }
    case 'activate_tab': {
      const tab = await chrome.tabs.update(input.tab_id, { active: true });
      await chrome.windows.update(tab.windowId, { focused: true });
      return { content: J(tabSummary(tab)) };
    }
    case 'close_tab':
      await chrome.tabs.remove(input.tab_id);
      return { content: J({ closed: input.tab_id }) };
    case 'delete_mod':
      return deleteMod(input.id);
    case 'toggle_mod': {
      const tab = await activeTab('focused');
      const mod = await setEnabled(input.id, input.enabled, tab);
      return mod ? { content: J({ id: mod.id, name: mod.name, enabled: mod.enabled }) } : { content: `No saved mod has id "${input.id}".`, isError: true };
    }
    case 'cookies': {
      const list = await chrome.cookies.getAll({ url: input.url });
      return {
        content: J(list.map((c) => ({
          name: c.name, domain: c.domain, path: c.path, secure: c.secure, httpOnly: c.httpOnly, sameSite: c.sameSite,
          expires: c.expirationDate ? new Date(c.expirationDate * 1000).toISOString() : 'session', ...(input.include_values ? { value: c.value } : {}),
        }))),
      };
    }
  }
  return null;
}

// Runs JavaScript in a tab and returns what it returns (as JSON). `code` is the body of an
// async function. world 'main' sees the page's own JS; the default isolated world sees the DOM only.
export async function runJs(tab, code, world) {
  const wrapped = `(async () => {\n${code}\n})().then(
  (v) => { try { return { ok: true, value: v === undefined ? null : JSON.parse(JSON.stringify(v)) }; } catch { return { ok: true, value: String(v) }; } },
  (e) => ({ ok: false, error: String((e && e.stack) || e) }))`;
  const r = await runInTab(tab.id, wrapped, world === 'main' ? 'MAIN' : 'USER_SCRIPT');
  if (!r.ok) return { content: r.error ?? 'The script failed.', isError: true };
  let text = J(r.value ?? null);
  if (text.length > 100000) text = text.slice(0, 100000) + `…(cut at 100,000 of ${text.length} characters)`;
  return { content: text };
}

// ---------- short descriptions of tool calls for the chat ----------

const LABELS = {
  query_page: (i) => [`Looking at ${i.selector}`, `Looked at ${i.selector}`],
  find: (i) => [`Finding “${i.text}”`, `Found “${i.text}”`],
  get_page: () => ['Reading the page', 'Read the page'],
  list_mods: () => ['Checking saved changes', 'Checked saved changes'],
  list_tabs: () => ['Looking at your tabs', 'Looked at your tabs'],
  open_tab: (i) => [`Opening ${i.url}`, `Opened ${i.url}`],
  navigate: (i) => [`Going to ${i.url}`, `Went to ${i.url}`],
  activate_tab: () => ['Switching tabs', 'Switched tabs'],
  close_tab: () => ['Closing a tab', 'Closed a tab'],
  reload_tab: () => ['Reloading the page', 'Reloaded the page'],
  run_js: () => ['Running JavaScript on the page', 'Ran JavaScript on the page'],
  screenshot: () => ['Taking a screenshot', 'Took a screenshot'],
  act: (i) => [`Doing ${i.steps?.length ?? 0} step${i.steps?.length === 1 ? '' : 's'} on the page`, `Did ${i.steps?.length ?? 0} step${i.steps?.length === 1 ? '' : 's'} on the page`],
  network_log: () => ['Reading network requests', 'Read network requests'],
  console_log: () => ['Reading the console', 'Read the console'],
  cdp: (i) => [`Running ${i.method}`, `Ran ${i.method}`],
  cookies: () => ['Reading cookies', 'Read cookies'],
  toggle_mod: (i) => [i.enabled ? 'Turning a change on' : 'Turning a change off', i.enabled ? 'Turned a change on' : 'Turned a change off'],
  delete_mod: () => ['Deleting a change', 'Deleted a change'],
};

export function describeTool(name, input) {
  if (name === 'save_mod') return `Applying “${input.name}”`;
  return (LABELS[name]?.(input) ?? [name])[0];
}

export function describeResult(name, input, content, isError) {
  let data = {};
  try {
    data = JSON.parse(content);
  } catch {}
  if (name === 'save_mod') {
    if (!isError) return data.ranOnCurrentTab === false ? `Saved “${input.name}” (doesn't apply to this page)` : `Applied “${input.name}”`;
    const why = data.errors?.[0] ?? content;
    return `“${input.name}” hit an error: ${String(why).split('\n')[0]}`;
  }
  if (isError) return `${describeTool(name, input)} failed: ${String(data.error ?? content).split('\n')[0].slice(0, 160)}`;
  if (name === 'query_page' || name === 'find') return `${LABELS[name](input)[1]} (${data.count ?? 0})`;
  if (name === 'list_mods') return `Checked saved changes (${Array.isArray(data) ? data.length : 0})`;
  if (name === 'delete_mod') return `Deleted “${data.name ?? 'change'}”`;
  return (LABELS[name]?.(input) ?? [name, name])[1];
}

