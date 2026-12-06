// The side panel: one conversation with your agent about the site in the current tab, a composer with
// an agent picker (agent, model and how long it thinks) and dictation, and the site's saved changes
// behind the site name at the top.
import { activeTab, editable, modsFor, setEnabled, deleteMod, undoLatest } from './actions.js';
import { companionFetch } from './companion.js';
import { userScriptsOn } from './shared.js';
import { Dictation } from './dictate.js';

const $ = (id) => document.getElementById(id);
const DEFAULT_API = 'https://api.beedazzle.app';
// The app sends each agent's models, the model picked for it and the thinking level (resolved there,
// so High unless another was picked). An older app sends neither: each agent is then one row.
const AGENT_LABELS = { claude: 'Claude Code', codex: 'Codex' };
const ICON = {
  check: '<svg viewBox="0 0 16 16"><path d="m3.5 8.5 3 3 6-7"/></svg>',
  cross: '<svg viewBox="0 0 16 16"><path d="m4.5 4.5 7 7m0-7-7 7"/></svg>',
  chev: '<svg class="chev" viewBox="0 0 16 16"><path d="m4 6 4 4 4-4"/></svg>',
};

let current = null; // the active tab
let status = {}; // the background's connection status
let account = {}; // sign-in in progress, from the background
let signedIn = false;
let log = [];
const ui = { open: new Set(), more: new Set(), busySince: 0, pairCode: null, connecting: false, dictation: null, waitingForMic: false, drawn: '', scripts: userScriptsOn(), openedScripts: false };

const hostOf = (tab) => (editable(tab) && /^https?:/.test(tab?.url) ? new URL(tab.url).hostname.replace(/^www\./, '') : null);
const showError = (e) => { $('error').textContent = e ? String(e.message || e) : ''; };
const el = (tag, cls, text) => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = text;
  return node;
};

async function refresh() {
  current = await activeTab();
  const [session, local] = await Promise.all([
    chrome.storage.session.get(['bridgeStatus', 'agentLog', 'account']),
    chrome.storage.local.get(['accountToken']),
  ]);
  status = session.bridgeStatus || {};
  log = session.agentLog || [];
  account = session.account || {};
  signedIn = !!local.accountToken;
  if (status.busy && !ui.busySince) ui.busySince = Date.now();
  if (!status.busy) ui.busySince = 0;
  if (status.connected) ui.pairCode = null;
  renderHeader();
  renderThread();
  renderDock();
  if (!$('site-menu').hidden) await renderMods();
}

// ---------- header ----------

function renderHeader() {
  const host = hostOf(current);
  $('host').textContent = host || 'No website';
  $('menu-host').textContent = host || 'this page';
  const icon = host && current.favIconUrl;
  $('favicon').hidden = !icon;
  if (icon && $('favicon').src !== icon) $('favicon').src = icon;
  $('me-state').textContent = signedIn ? 'Signed in to BeeDazzle' : 'Not signed in';
  $('sign').textContent = signedIn ? 'Sign out' : 'Sign in';
}

async function renderMods() {
  const rows = [];
  for (const mod of editable(current) ? await modsFor(current) : []) {
    const row = el('div', 'mod');
    const toggle = el('input', 'switch');
    toggle.type = 'checkbox';
    toggle.checked = mod.enabled !== false;
    toggle.setAttribute('aria-label', `Turn “${mod.name}” on or off`);
    toggle.addEventListener('change', () => setEnabled(mod.id, toggle.checked, current).then(refresh).catch(showError));
    const remove = el('button', 'remove');
    remove.type = 'button';
    remove.title = 'Remove';
    remove.setAttribute('aria-label', `Remove “${mod.name}”`);
    remove.innerHTML = ICON.cross;
    remove.addEventListener('click', () => deleteMod(mod.id).then(refresh).catch(showError));
    row.append(toggle, el('span', 'name', mod.name), remove);
    rows.push(row);
  }
  if (!rows.length) rows.push(el('p', 'none', 'No changes yet.'));
  $('mods').replaceChildren(...rows);
  $('undo').disabled = !editable(current);
}

// ---------- the conversation ----------

// Tool calls between two messages fold into one row, like a trace.
function groups() {
  const items = [];
  for (const e of log) {
    if (e.type === 'tool') {
      const last = items.at(-1);
      if (last?.type === 'tools') last.entries.push(e);
      else items.push({ type: 'tools', id: e.id, entries: [e] });
    } else items.push(e);
  }
  return items;
}

function toolGroup(g) {
  const box = el('div', 'tools');
  const running = g.entries.findLast((e) => e.state === 'working');
  const failed = g.entries.filter((e) => e.state === 'error').length;
  const open = ui.open.has(g.id);
  const head = el('button');
  head.type = 'button';
  head.setAttribute('aria-expanded', String(open));
  head.innerHTML = running ? '<span class="spin"></span>' : ICON.chev;
  const n = g.entries.length;
  head.append(el('span', 'text', running ? running.text : `${n} tool call${n === 1 ? '' : 's'}`));
  if (failed) head.append(el('span', 'failed', `· ${failed} failed`));
  head.addEventListener('click', () => { ui.open.has(g.id) ? ui.open.delete(g.id) : ui.open.add(g.id); renderThread(true); });
  box.append(head);
  if (open) {
    const list = el('ul');
    for (const e of g.entries) {
      const li = el('li', e.state || 'done');
      if (e.state === 'working') li.append(el('span', 'spin'));
      else li.insertAdjacentHTML('beforeend', e.state === 'error' ? ICON.cross : ICON.check);
      li.append(el('span', null, e.text));
      list.append(li);
    }
    box.append(list);
  }
  return box;
}

function renderThread(force = false) {
  const key = JSON.stringify([log, [...ui.open], [...ui.more]]);
  const thread = $('thread');
  if (!force && key === ui.drawn) return renderWorking();
  ui.drawn = key;
  const atBottom = thread.scrollHeight - thread.scrollTop - thread.clientHeight < 48;
  const nodes = [];
  for (const item of groups()) {
    if (item.type === 'tools') { nodes.push(toolGroup(item)); continue; }
    const kind = item.type === 'user' ? 'user' : item.type === 'reply' ? 'reply' : 'notice';
    const msg = el('div', `msg ${kind}`, item.text);
    nodes.push(msg);
    const long = kind === 'reply' && (item.text.length > 700 || item.text.split('\n').length > 9);
    if (long) {
      const more = ui.more.has(item.id);
      msg.classList.toggle('clamp', !more);
      const button = el('button', 'more', more ? 'Show less' : 'Show more');
      button.type = 'button';
      button.addEventListener('click', () => { more ? ui.more.delete(item.id) : ui.more.add(item.id); renderThread(true); });
      nodes.push(button);
    }
  }
  $('log').replaceChildren(...nodes);
  $('empty').hidden = nodes.length > 0 || !!status.busy;
  renderWorking();
  if (atBottom && !force) thread.scrollTop = thread.scrollHeight;
}

function renderWorking() {
  $('working').hidden = !status.busy;
  if (status.busy) $('elapsed').textContent = `${Math.max(0, Math.round((Date.now() - ui.busySince) / 1000))}s`;
  $('empty').hidden = $('log').childElementCount > 0 || !!status.busy;
}
setInterval(() => { if (status.busy) renderWorking(); }, 1000);

// ---------- setup, notes and the composer ----------

function renderDock() {
  const host = hostOf(current);
  const app = !!status.connected;
  ui.scripts = userScriptsOn();
  $('setup').hidden = signedIn && app && ui.scripts;
  $('row-account').classList.toggle('done', signedIn);
  $('account-label').textContent = signedIn ? 'Signed in' : account.linking ? `Approve ${account.linking.code} on beedazzle.app` : 'BeeDazzle account';
  $('sign-in').textContent = account.linking ? 'Reopen' : 'Sign in';
  $('row-app').classList.toggle('done', app);
  const label = $('app-label');
  label.firstChild.textContent = app ? 'BeeDazzle app connected ' : ui.pairCode ? `Approve ${ui.pairCode} in the BeeDazzle app ` : 'BeeDazzle app ';
  label.querySelector('a').hidden = !!ui.pairCode;
  $('connect').disabled = ui.connecting;
  // Chrome runs a mod's JavaScript only with this switch on; CSS works without it.
  $('row-scripts').classList.toggle('done', ui.scripts);
  $('scripts-label').textContent = ui.scripts ? 'User Scripts allowed' : ui.openedScripts ? 'Turn on Allow User Scripts in the tab that opened' : 'Allow User Scripts';
  $('scripts').textContent = ui.openedScripts ? 'Reopen' : 'Turn on';

  const hint = account.notice || (app && !status.agentListening ? status.notice || 'Sign in to Claude Code or Codex on this computer.' : '');
  $('hint').textContent = hint;
  $('hint').hidden = !hint;

  $('prompt').placeholder = host ? `What do you want to change on ${host}?` : 'Open a website to change it';
  const busy = !!status.busy;
  $('send').classList.toggle('busy', busy);
  $('send').title = busy ? 'Stop' : 'Send';
  $('send').setAttribute('aria-label', busy ? 'Stop' : 'Send');
  $('send').disabled = !busy && (!host || !app || !status.agentListening || !$('prompt').value.trim());

  const picker = status.mode === 'companion' && app;
  $('agent').hidden = !picker;
  if (!picker && !$('agent-menu').hidden) closeMenus();
  renderPicker();
  if (picker && !$('agent-menu').hidden) renderAgents();
}

// ---------- the agent picker: agent, model and thinking ----------

function agentList() {
  const info = status.agents || [];
  const names = [...new Set([...Object.keys(AGENT_LABELS), ...info.map((a) => a.name)])];
  return names.map((name) => {
    const a = info.find((x) => x.name === name) || { name };
    return { ...a, label: a.label || AGENT_LABELS[name] || name };
  });
}
const modelOf = (a) => a?.models?.find((m) => m.id === (a.model ?? '')) || a?.models?.[0];
// The thinking levels the selected agent's model offers, and which one is picked.
function thinking() {
  const a = agentList().find((x) => x.name === status.agent);
  const levels = (a?.ready && modelOf(a)?.efforts) || [];
  return { a, levels, at: levels.findIndex((l) => l.id === a?.effort) };
}
const barHeight = (i, n, low, high) => `${Math.round(low + ((high - low) * i) / Math.max(1, n - 1))}px`;

// The button: agent and model in full (wrapping rather than cut off), and small bars for the thinking level.
function renderPicker() {
  const { a, levels, at } = thinking();
  const m = modelOf(a);
  const name = [el('span', null, a?.label || 'Agent')];
  if (m) name.push(el('span', null, `·\u00a0${m.label}`));
  $('agent-name').replaceChildren(...name);
  const glyph = $('agent-level');
  glyph.hidden = at < 0;
  glyph.replaceChildren(...levels.map((l, i) => {
    const bar = el('i', i <= at ? 'on' : '');
    bar.style.setProperty('--h', barHeight(i, levels.length, 4, 11));
    return bar;
  }));
  const said = [a?.label, m?.label].filter(Boolean).join(', ');
  const label = `Agent and model: ${said || 'none'}${at >= 0 ? `. Thinking: ${levels[at].label}` : ''}`;
  $('agent').setAttribute('aria-label', label);
  $('agent').title = [a?.label, m?.label, at >= 0 && `${levels[at].label} thinking`].filter(Boolean).join(' · ');
}

// The menu: every agent's models under the agent's name, then the selected model's thinking levels as
// bars, taller for more thinking. One click picks a model or a level.
let pickerDrawn = '';
function renderAgents(force = false) {
  const list = agentList();
  const key = JSON.stringify([list, status.agent]);
  if (!force && key === pickerDrawn) return;
  pickerDrawn = key;
  const menu = $('agent-menu');
  const focused = menu.contains(document.activeElement) ? document.activeElement.dataset.key : null;

  const models = el('div', 'models');
  models.setAttribute('role', 'menu');
  models.setAttribute('aria-label', 'Agent and model');
  const rows = [];
  for (const a of list) {
    const head = el('p', 'group');
    head.setAttribute('role', 'presentation');
    head.append(el('span', null, a.label));
    if (!a.ready) head.append(el('span', 'state', a.installed ? 'Not signed in' : 'Not installed'));
    models.append(head);
    for (const m of a.models?.length ? a.models : [null]) {
      const checked = a.name === status.agent && (!m || m.id === modelOf(a)?.id);
      const row = el('button', 'item model');
      row.type = 'button';
      row.disabled = !a.ready;
      row.tabIndex = -1;
      row.dataset.key = `model:${a.name}:${m?.id ?? ''}`;
      row.setAttribute('role', 'menuitemradio');
      row.setAttribute('aria-checked', String(checked));
      row.append(el('span', 'name', m ? m.label : a.label));
      if (m?.note) row.append(el('span', 'note', m.note));
      row.insertAdjacentHTML('beforeend', ICON.check.replace('<svg', '<svg class="check" aria-hidden="true"'));
      if (m?.note) row.title = `${m.label}: ${m.note}`;
      row.addEventListener('click', () => { closeMenus(); $('prompt').focus(); choose(a.name, m ? { model: m.id } : {}); });
      models.append(row);
      rows.push(row);
    }
  }
  // One stop for Tab: the checked model, else the first one that can be picked.
  const stop = rows.find((r) => r.getAttribute('aria-checked') === 'true' && !r.disabled) || rows.find((r) => !r.disabled);
  if (stop) stop.tabIndex = 0;

  const parts = [models];
  const { a, levels, at } = thinking();
  if (levels.length) {
    const box = el('div', 'thinking');
    const title = el('p', 'group', 'Thinking');
    title.id = 'thinking-title';
    const bars = el('div', 'bars');
    bars.setAttribute('role', 'radiogroup');
    bars.setAttribute('aria-labelledby', 'thinking-title');
    const text = el('span', 'level');
    const show = (i = at) => {
      const l = levels[i];
      text.replaceChildren(el('b', null, l?.label || 'Default'));
      if (l?.note) text.append(el('span', 'note', ` · ${l.note}`));
    };
    levels.forEach((l, i) => {
      const bar = el('button', `lvl${i <= at ? ' on' : ''}`);
      bar.type = 'button';
      bar.tabIndex = i === Math.max(0, at) ? 0 : -1;
      bar.dataset.key = `level:${l.id}`;
      bar.setAttribute('role', 'radio');
      bar.setAttribute('aria-checked', String(i === at));
      bar.setAttribute('aria-label', l.label);
      bar.title = l.note ? `${l.label}: ${l.note}` : l.label;
      bar.style.setProperty('--h', barHeight(i, levels.length, 6, 18));
      bar.append(el('i'));
      bar.addEventListener('click', () => { closeMenus(); $('prompt').focus(); choose(a.name, { effort: l.id }); });
      bar.addEventListener('pointerenter', () => show(i));
      bars.append(bar);
    });
    bars.addEventListener('pointerleave', () => show());
    show();
    const row = el('div', 'row');
    row.append(bars, text);
    box.append(title, row);
    parts.push(box);
  }
  menu.replaceChildren(...parts);
  if (focused) menu.querySelector(`[data-key="${CSS.escape(focused)}"]`)?.focus();
}

// Shown at once; the app keeps the choice (and settles the level for the new model).
async function choose(name, pick) {
  showError('');
  const apply = (patch) => {
    status = { ...status, agent: name, agents: (status.agents || []).map((x) => (x.name === name ? { ...x, ...patch } : x)) };
    renderDock();
  };
  apply(pick);
  try {
    const r = await companionFetch('/ext/agent', { name, ...pick });
    if ('model' in r) apply({ model: r.model, effort: r.effort });
  } catch (e) {
    showError(e);
    refresh().catch(() => {});
  }
}

// Opens upward from the composer: as tall as the room above it allows, the list scrolling inside.
function fitPicker() {
  $('agent-menu').style.maxHeight = `${Math.max(160, Math.floor($('agent').getBoundingClientRect().top) - 14)}px`;
}
addEventListener('resize', () => { if (!$('agent-menu').hidden) fitPicker(); });

$('agent').addEventListener('keydown', (e) => {
  if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && $('agent-menu').hidden) { e.preventDefault(); $('agent').click(); }
});
$('agent-menu').addEventListener('keydown', (e) => {
  const menu = $('agent-menu');
  if (e.target.closest('.models')) {
    const items = [...menu.querySelectorAll('.models .item:not(:disabled)')];
    const i = items.indexOf(e.target);
    const go = (n) => items[(n + items.length) % items.length]?.focus();
    const moves = { ArrowDown: () => go(i + 1), ArrowUp: () => go(i - 1), Home: () => go(0), End: () => go(-1) };
    if (moves[e.key]) { e.preventDefault(); moves[e.key](); }
  } else if (e.target.closest('.bars')) {
    // Arrows move the level at once, like any radio group, and keep the menu open.
    const step = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const { a, levels, at } = thinking();
    const next = levels[Math.min(levels.length - 1, Math.max(0, at + step))];
    if (next && next.id !== levels[at]?.id) {
      menu.querySelector(`[data-key="${CSS.escape(`level:${next.id}`)}"]`)?.focus();
      choose(a.name, { effort: next.id });
    }
  }
});

function grow() {
  const box = $('prompt');
  box.style.height = 'auto';
  box.style.height = `${Math.min(box.scrollHeight, 220)}px`;
}

// ---------- menus ----------

const MENUS = [['site', 'site-menu'], ['me', 'me-menu'], ['agent', 'agent-menu']];
function closeMenus(except) {
  for (const [button, menu] of MENUS) {
    if (button === except) continue;
    $(menu).hidden = true;
    $(button).setAttribute('aria-expanded', 'false');
  }
}
for (const [button, menu] of MENUS) {
  $(button).addEventListener('click', async (e) => {
    e.stopPropagation();
    const opening = $(menu).hidden;
    closeMenus(button);
    if (opening) {
      if (menu === 'site-menu') await renderMods().catch(showError);
      if (menu === 'agent-menu') renderAgents(true);
    }
    $(menu).hidden = !opening;
    $(button).setAttribute('aria-expanded', String(opening));
    if (opening && menu === 'agent-menu') {
      fitPicker();
      $(menu).querySelector('.models [tabindex="0"]')?.focus();
    }
  });
  $(menu).addEventListener('click', (e) => e.stopPropagation());
  // Tabbing out of a menu closes it.
  $(menu).parentElement.addEventListener('focusout', (e) => {
    if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget) && !$(menu).hidden) closeMenus();
  });
}
document.addEventListener('click', () => closeMenus());
// Escape closes the open menu, and puts the focus back on its button when it was in the menu.
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  const open = MENUS.find(([, menu]) => !$(menu).hidden);
  if (!open) return;
  const inside = $(open[1]).contains(document.activeElement);
  closeMenus();
  if (inside) $(open[0]).focus();
});

// ---------- actions ----------

async function signInOrOut() {
  showError('');
  const r = await chrome.runtime.sendMessage({ type: signedIn ? 'tamperagent-account-signout' : 'tamperagent-account-link' });
  if (r?.ok === false) throw new Error(r.error);
}
$('sign').addEventListener('click', () => { closeMenus(); signInOrOut().catch(showError); });
$('sign-in').addEventListener('click', () => signInOrOut().catch(showError));

$('connect').addEventListener('click', async () => {
  if (ui.connecting) return;
  ui.connecting = true;
  showError('');
  renderDock();
  try {
    const pair = await companionFetch('/pair/start', {});
    ui.pairCode = pair.code;
    renderDock();
    const deadline = Date.now() + 120000;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 1000));
      const result = await companionFetch('/pair/poll', { id: pair.id });
      if (!result.token) continue;
      await chrome.storage.local.set({ companionToken: result.token, brain: 'companion' });
      await chrome.runtime.sendMessage({ type: 'tamperagent-kick' });
      return;
    }
    throw new Error('The code expired. Click Connect to try again.');
  } catch (e) {
    showError(e instanceof TypeError ? 'Open the BeeDazzle app first, then click Connect.' : e);
  } finally {
    ui.connecting = false;
    ui.pairCode = null;
    renderDock();
  }
});

// Opens BeeDazzle's Details page in chrome://extensions, where the switch is.
$('scripts').addEventListener('click', () => {
  ui.openedScripts = true;
  chrome.tabs.create({ url: `chrome://extensions/?id=${chrome.runtime.id}` }).catch(showError);
  renderDock();
});
// The switch has no event: look every couple of seconds while it's off.
setInterval(() => { if (userScriptsOn() !== ui.scripts) renderDock(); }, 2000);

$('new-chat').addEventListener('click', () => {
  showError('');
  ui.open.clear();
  ui.more.clear();
  chrome.storage.session.set({ agentLog: [] }).catch(showError);
});

$('undo').addEventListener('click', () => undoLatest(current).then((r) => { if (r.isError) throw new Error(r.content); return refresh(); }).catch(showError));

async function send() {
  const text = $('prompt').value.trim();
  if (!text) return;
  if (ui.dictation) { ui.dictation.h.onText = null; ui.dictation.stop(); }
  showError('');
  const r = await chrome.runtime.sendMessage({ type: 'tamperagent-chat', text, tabId: current.id });
  if (!r?.ok) throw new Error(r?.error || 'The request didn’t start.');
  $('prompt').value = '';
  grow();
  renderDock();
}
$('composer').addEventListener('submit', (e) => {
  e.preventDefault();
  if (status.busy) companionFetch('/ext/cancel', {}).catch(showError);
  else send().catch(showError);
});
$('prompt').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    if (!$('send').disabled && !status.busy) send().catch(showError);
  }
});
$('prompt').addEventListener('input', () => { grow(); renderDock(); });

// ---------- dictation ----------

function setLevel(level) {
  const bars = $('mic').querySelectorAll('.bars i');
  [0.55, 1, 0.8, 0.45].forEach((k, i) => { bars[i].style.height = `${4 + Math.round(level * 12 * k * (0.8 + Math.random() * 0.4))}px`; });
}

async function toggleMic() {
  if (ui.dictation) return ui.dictation.stop();
  showError('');
  if (!signedIn) return signInOrOut();
  const permission = await navigator.permissions.query({ name: 'microphone' }).catch(() => null);
  if (permission && permission.state !== 'granted') {
    // The side panel can't show Chrome's prompt: a tab asks once, then dictation starts here.
    ui.waitingForMic = true;
    permission.onchange = () => {
      if (permission.state !== 'granted' || !ui.waitingForMic) return;
      ui.waitingForMic = false;
      toggleMic().catch(showError);
    };
    await chrome.tabs.create({ url: chrome.runtime.getURL('mic.html') });
    return;
  }
  const { accountToken, cloudApi } = await chrome.storage.local.get(['accountToken', 'cloudApi']);
  const before = $('prompt').value.replace(/\s+$/, '');
  const dictation = (ui.dictation = new Dictation({
    onText: (words) => {
      $('prompt').value = before + (before && words ? ' ' : '') + words;
      grow();
      renderDock();
    },
    onLevel: setLevel,
    onError: showError,
    onState: (state) => {
      $('mic').dataset.state = state;
      $('mic').title = state === 'idle' ? 'Dictate' : 'Stop dictating';
      if (state === 'idle' && ui.dictation === dictation) {
        ui.dictation = null;
        $('prompt').focus();
      }
    },
  }));
  try {
    await dictation.start((cloudApi || DEFAULT_API).replace(/\/$/, ''), accountToken);
  } catch (e) {
    if (e.code === 'unauthorized') await chrome.runtime.sendMessage({ type: 'tamperagent-account-signout' });
    throw e;
  }
}
$('mic').addEventListener('click', () => toggleMic().catch(showError));

// ---------- wiring ----------

chrome.storage.onChanged.addListener(() => refresh().catch(showError));
chrome.tabs.onActivated.addListener(() => refresh().catch(showError));
chrome.tabs.onUpdated.addListener((id, info) => { if (id === current?.id && (info.url || info.status === 'complete' || info.favIconUrl)) refresh().catch(showError); });
chrome.runtime.sendMessage({ type: 'tamperagent-kick' }).catch(() => {});
refresh().then(() => { $('thread').scrollTop = $('thread').scrollHeight; $('prompt').focus(); }).catch(showError);
