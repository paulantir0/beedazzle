// The side panel: one conversation with your agent about the site in the current tab, a composer with
// a model picker (a local model through the app, or a cloud one; how long it thinks) and dictation, and
// the site's saved changes behind the site name at the top.
import { activeTab, editable, modsFor, deleteMod, undoLatest } from './actions.js';
import { availableChanges, forTab } from './featured-mods.js';
import { bindSwitch, renderFeatured } from './featured-panel.js';
import { companionFetch, pairWithApp } from './companion.js';
import { userScriptsOn, openChat, forgetChat } from './shared.js';
import { Dictation } from './dictate.js';
import { renderMarkdown } from './markdown.js';
import { track, analyticsOn, setAnalytics } from './analytics.js';
import { PROVIDERS, API_SETTING_KEYS, apiSettings, beedazzleModels, addKeyUrl } from './providers.js';
import { loadBalance, creditsText, outOfCredits } from './credits.js';

const $ = (id) => document.getElementById(id);
const DEFAULT_API = 'https://api.beedazzle.app';
// The app sends each agent's models, the model picked for it and the thinking level (resolved there,
// so High unless another was picked). An older app sends neither: each agent is then one row.
const AGENT_LABELS = { claude: 'Claude Code', codex: 'Codex' };
const MODES = ['companion', 'cloud', 'local', 'api'];
const ICON = {
  check: '<svg viewBox="0 0 16 16"><path d="m3.5 8.5 3 3 6-7"/></svg>',
  cross: '<svg viewBox="0 0 16 16"><path d="m4.5 4.5 7 7m0-7-7 7"/></svg>',
  chev: '<svg class="chev" viewBox="0 0 16 16"><path d="m4 6 4 4 4-4"/></svg>',
  laptop: '<svg class="place" viewBox="0 0 16 16"><rect x="3" y="3" width="10" height="7" rx="1.2"/><path d="M1.5 12.8h13"/></svg>',
  cloud: '<svg class="place" viewBox="0 0 16 16"><path d="M4.6 12.5h6.6a2.8 2.8 0 0 0 .5-5.55 3.9 3.9 0 0 0-7.5-.85A3.25 3.25 0 0 0 4.6 12.5Z"/></svg>',
  share: '<svg viewBox="0 0 16 16"><path d="M8 10V2.5M5 5.5l3-3 3 3"/><path d="M3 9v4h10V9"/></svg>',
};

let current = null; // the active tab
let status = {}; // the background's connection status
let account = {}; // sign-in in progress, from the background
let signedIn = false;
let paired = false; // paired with the BeeDazzle app (it may be closed right now)
let log = []; // the shown chat's entries
let chats = []; // kept chats, newest first (shared.js)
let chatId = ''; // the chat this site shows
let run = { chat: '', started: 0 }; // the chat the last request was sent from, and when
let ai = {}; // API mode's provider, model and sign-in (providers.js apiSettings)
let balance = null; // BeeDazzle's AI credits (credits.js)
let appAgents = {}; // the app's agents as last reported (background.js), for when it's closed or not in use
let linked = false; // this browser is linked to the account, for agents that connect through it
const ui = { open: new Set(), busySince: 0, pairCode: null, connecting: false, opening: false, dictation: null, waitingForMic: false, micAfterSignIn: false, pick: null, tab: 'local', drawn: '', jump: false, sending: false, scripts: userScriptsOn(), openedScripts: false };

const hostOf = (tab) => (editable(tab) && /^https?:/.test(tab?.url) ? new URL(tab.url).hostname.replace(/^www\./, '') : null);
const site = () => hostOf(current) || '';
// The request working in a chat: the app runs each chat's on its own. (An older app reports one
// request at a time, as busy.)
const runOf = (id) => (Array.isArray(status.runs) ? status.runs.find((r) => r.chat === id) : status.busy && status.browserBusy !== false && run.chat === id ? { chat: id, started: run.started } : null);
const workingHere = () => !!chatId && !!runOf(chatId);
// API mode with BeeDazzle's own AI, which the BeeDazzle sign-in pays for.
const beeAI = () => status.mode === 'api' && ai.provider === 'beedazzle';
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
    chrome.storage.session.get(['bridgeStatus', 'account', 'runChat', 'runStarted', 'syncState']),
    chrome.storage.local.get(['accountToken', 'cloudToken', 'companionToken', 'chats', 'siteChats', 'brain', 'appAgents', ...API_SETTING_KEYS]),
  ]);
  ai = apiSettings(local);
  // A model picked just now counts at once: the background catches up in a moment.
  status = { ...session.bridgeStatus, mode: MODES.includes(local.brain) ? local.brain : 'companion' };
  appAgents = local.appAgents || {};
  linked = !!local.cloudToken;
  applyPick();
  chats = Array.isArray(local.chats) ? local.chats : [];
  chatId = local.siteChats?.[site()] || '';
  log = chats.find((c) => c.id === chatId)?.log || [];
  run = { chat: session.runChat || '', started: session.runStarted || 0 };
  account = session.account || {};
  signedIn = !!local.accountToken;
  paired = !!local.companionToken;
  renderSync(signedIn || !!local.cloudToken, session.syncState || {});
  // The mic asked to sign in first: once the sign-in lands, it carries on into dictation.
  if (signedIn && ui.micAfterSignIn) { ui.micAfterSignIn = false; toggleMic().catch(showError); }
  if (status.busy && !ui.busySince) ui.busySince = Date.now();
  if (!status.busy) ui.busySince = 0;
  if (status.connected) ui.pairCode = null;
  // The credits come from the server once a minute at most (credits.js), and after each request.
  if (beeAI()) showBalance();
  renderHeader();
  renderThread();
  renderChats();
  renderDock();
  if (!$('site-menu').hidden) await renderMods();
}

const showBalance = () => ai.token && loadBalance().then((b) => { if (JSON.stringify(b) !== JSON.stringify(balance)) { balance = b; renderDock(); } }).catch(() => {});

// ---------- header ----------

function renderHeader() {
  const host = hostOf(current);
  $('host').textContent = host || 'No website';
  $('menu-host').textContent = host || 'this page';
  const suggestions = forTab(current);
  $('site-offer').hidden = !suggestions.length;
  $('offer-name').textContent = suggestions.length ? 'Explore ' + suggestions.map(s => s.name).join(' and ') : '';
  const icon = host && current.favIconUrl;
  $('favicon').hidden = !icon;
  if (icon && $('favicon').src !== icon) $('favicon').src = icon;
  $('me-state').textContent = signedIn ? 'Signed in to BeeDazzle' : 'Not signed in';
  $('sign').textContent = signedIn ? 'Sign out' : 'Sign in';
  renderLink();
}

// Under the site name: what the agent works through. With the app (the usual way) that is whether the
// BeeDazzle app is connected; a paired app that is closed can be opened from here, and is opened on its
// own when a message is sent. With a cloud model picked (or, in Advanced settings, the local bridge) it
// says that instead.
const ELSEWHERE = { cloud: 'your BeeDazzle account', local: 'the local bridge' };
function renderLink() {
  const mode = status.mode || 'companion';
  const companion = mode === 'companion';
  let text = '', state = 'off', open = false;
  if (companion && status.opening) [text, state] = ['Opening the BeeDazzle app…', 'busy'];
  else if (companion && status.connected) [text, state] = ['Connected to the BeeDazzle app', 'on'];
  else if (companion && paired) [text, open] = ['The BeeDazzle app is closed', true];
  else if (companion) text = 'Not connected to the BeeDazzle app';
  else if (ELSEWHERE[mode]) [text, state] = [`${status.connected ? 'Connected to' : 'Not connected to'} ${ELSEWHERE[mode]}`, status.connected ? 'on' : 'off'];
  else if (beeAI()) [text, state] = ai.token ? ['Using BeeDazzle AI', 'on'] : ['Sign in to use BeeDazzle AI', 'off'];
  else if (mode === 'api') [text, state] = status.connected ? [`Using your ${PROVIDERS[ai.provider].name} API key`, 'on'] : ['No API key yet', 'off'];
  $('link').hidden = !text;
  $('link').dataset.state = state;
  $('link-text').textContent = text;
  $('open-app').hidden = !open;
  $('open-app').disabled = ui.opening;
}

// Whether this site's changes are on the account, and so in its other browsers (sync.js).
function renderSync(has, { error, skipped }) {
  const ask = (text) => {
    const button = el('button', 'quiet', text);
    button.type = 'button';
    button.addEventListener('click', () => { closeMenus(); chrome.runtime.sendMessage({ type: 'beedazzle-account-link' }).catch(showError); });
    return button;
  };
  const line = !has ? [ask('Sign in'), ' to have your changes on all your computers.']
    : error === 'signin' ? ['Your sign-in ended. ', ask('Sign in'), ' to keep syncing.']
      : error ? ['Couldn’t sync just now. BeeDazzle keeps trying.']
        : [skipped ? `Synced, except ${skipped} ${skipped === 1 ? 'change that is' : 'changes that are'} too big.` : 'Synced to your account.'];
  $('sync').replaceChildren(...line);
}

// Mods from the hub (hub.js) say where they came from, and what the hub last said about them. The
// list asks the background for a fresh check at most every 5 minutes.
let hubAsked = 0;
function hubLine(source, st) {
  const line = el('div', 'hub');
  const link = (text, url) => {
    const a = el('a', '', text);
    if (/^https?:/.test(url || '')) Object.assign(a, { href: url, target: '_blank', rel: 'noopener' });
    return a;
  };
  line.append(link(`From @${source.handle} · version ${source.version}${source.edited ? ', changed here' : ''}`, source.url));
  if (source.removed) {
    const why = typeof source.removed === 'string' ? `: ${source.removed.replace(/[.\s]+$/, '')}` : '';
    line.append(el('p', 'bad', `BeeDazzle took this mod down${why}. It’s turned off.`));
  } else if (st?.head > source.version) {
    const note = el('p', 'new', `Version ${st.head} is out · `);
    note.append(link('See what changed', `${st.url || source.url}/history`));
    line.append(note);
  }
  return line;
}

let modsRender = 0;
async function renderMods() {
  const ticket = ++modsRender, tab = current;
  const rows = [];
  const mods = editable(tab) ? await modsFor(tab) : [];
  const { hubStatus = {} } = await chrome.storage.local.get('hubStatus');
  const { installed, available } = await availableChanges(tab, mods);
  if (ticket !== modsRender || tab !== current) return;
  if (mods.some((m) => m.source) && Date.now() - hubAsked > 5 * 60e3) {
    hubAsked = Date.now();
    chrome.runtime.sendMessage({ type: 'beedazzle-hub-check' }).catch(() => {});
  }
  for (const mod of mods) {
    const row = el('div', 'mod');
    if (installed.has(mod.id)) row.dataset.featured = installed.get(mod.id);
    const toggle = el('input', 'switch');
    toggle.type = 'checkbox';
    bindSwitch(toggle, mod, tab, refresh);
    toggle.setAttribute('aria-label', `Turn “${mod.name}” on or off`);
    const remove = el('button', 'remove');
    remove.type = 'button';
    remove.title = 'Delete';
    remove.setAttribute('aria-label', `Delete “${mod.name}”`);
    remove.innerHTML = ICON.cross;
    remove.addEventListener('click', () => deleteMod(mod.id).then(refresh).catch(showError));
    row.append(toggle, el('span', 'name', mod.name));
    // Your own changes can go on the hub: a draft opens on beedazzle.app to review and publish.
    if (!mod.source && !mod.featuredKey && !installed.has(mod.id)) {
      const share = el('button', 'share');
      share.type = 'button';
      share.title = 'Share publicly';
      share.setAttribute('aria-label', `Share “${mod.name}” publicly`);
      share.innerHTML = ICON.share;
      share.addEventListener('click', async () => {
        share.disabled = true;
        showError('');
        const r = await chrome.runtime.sendMessage({ type: 'beedazzle-hub-share', id: mod.id }).catch((e) => ({ error: e.message }));
        if (!r?.ok) showError(r?.error || 'Couldn’t share it.');
        share.disabled = false;
      });
      row.append(share);
    }
    row.append(remove);
    rows.push(row);
    if (mod.source) rows.push(hubLine(mod.source, hubStatus[mod.source.repo_id]));
  }
  if (!rows.length && !available.length) rows.push(el('p', 'none', 'No changes yet.'));
  $('mods').replaceChildren(...rows);
  renderFeatured(tab, available, refresh);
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
      // A step with something to show (what it was given, why it failed) opens to show it.
      const more = e.error || e.detail, key = `tool:${e.id}`, shown = ui.open.has(key);
      const row = el(more ? 'button' : 'div', 'step');
      if (more) {
        row.type = 'button';
        row.setAttribute('aria-expanded', String(shown));
        row.addEventListener('click', () => { ui.open.has(key) ? ui.open.delete(key) : ui.open.add(key); renderThread(true); });
      }
      if (e.state === 'working') row.append(el('span', 'spin'));
      else row.insertAdjacentHTML('beforeend', e.state === 'error' ? ICON.cross : ICON.check);
      row.append(el('span', null, e.text));
      li.append(row);
      if (more && shown) {
        if (e.error) li.append(el('p', 'step-error', e.error));
        if (e.detail) li.append(el('pre', 'step-detail', e.detail));
      }
      list.append(li);
    }
    box.append(list);
  }
  return box;
}

function renderThread(force = false) {
  const key = JSON.stringify([chatId, log, [...ui.open]]);
  const thread = $('thread');
  if (!force && key === ui.drawn) return renderWorking();
  ui.drawn = key;
  const atBottom = thread.scrollHeight - thread.scrollTop - thread.clientHeight < 48;
  const nodes = [];
  for (const item of groups()) {
    if (item.type === 'tools') { nodes.push(toolGroup(item)); continue; }
    const kind = item.type === 'user' ? 'user' : item.type === 'reply' ? 'reply' : 'notice';
    const msg = el('div', `msg ${kind}${item.action ? ' alert' : ''}`, kind === 'reply' ? null : item.text);
    if (kind === 'reply') msg.append(renderMarkdown(item.text));
    if (item.action) msg.append(offer(item.action));
    nodes.push(msg);
  }
  $('log').replaceChildren(...nodes);
  renderWorking();
  if ((atBottom && !force) || ui.jump) thread.scrollTop = thread.scrollHeight;
  ui.jump = false;
}

// What a BeeDazzle AI error offers (providers.js errorAction): signing in again, or the dashboard page
// where people add their own key once the free credits are gone.
function offer(action, cls = 'small') {
  if (action === 'sign-in') {
    const button = el('button', cls, 'Sign in');
    button.type = 'button';
    button.addEventListener('click', () => chrome.runtime.sendMessage({ type: 'beedazzle-account-link' }).catch(showError));
    return button;
  }
  const link = el('a', cls, 'Add your own key');
  link.href = addKeyUrl(ai.api);
  link.target = '_blank';
  link.rel = 'noreferrer';
  link.addEventListener('click', () => track('add_own_key_clicked', { from: 'panel' }));
  return link;
}

// ---------- kept chats ----------

const ago = (t) => {
  const s = (Date.now() - t) / 1000;
  if (s < 60) return 'now';
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  if (s < 7 * 86400) return `${Math.floor(s / 86400)}d`;
  return new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
};

function chatRow(chat, removable) {
  const row = el('div', `chat${chat.id === chatId ? ' on' : ''}`);
  const open = el('button', 'open');
  open.type = 'button';
  open.append(el('span', 'title', chat.title), el('span', 'meta', [chat.host, runOf(chat.id) ? 'working…' : ago(chat.at)].filter(Boolean).join(' · ')));
  open.addEventListener('click', () => {
    closeMenus();
    showError('');
    ui.open.clear();
    ui.jump = true;
    openChat(site(), chat.id).catch(showError);
  });
  row.append(open);
  if (removable) {
    const remove = el('button', 'remove');
    remove.type = 'button';
    remove.title = 'Delete';
    remove.setAttribute('aria-label', `Delete “${chat.title}”`);
    remove.innerHTML = ICON.cross;
    remove.addEventListener('click', () => forgetChat(chat.id).catch(showError));
    row.append(remove);
  }
  return row;
}

function renderChats() {
  $('history-menu').replaceChildren(el('p', 'menu-title', 'Chats'), ...(chats.length ? chats.map((c) => chatRow(c, true)) : [el('p', 'none', 'No chats yet.')]));
  const others = chats.filter((c) => c.id !== chatId), host = site();
  const recent = [...others.filter((c) => c.host === host), ...others.filter((c) => c.host !== host)].slice(0, 4);
  $('recent').hidden = !recent.length;
  $('recent-list').replaceChildren(...recent.map((c) => chatRow(c, false)));
}

const clock = (s) => (s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`);

// The clock counts from when the request was sent, so closing and reopening the panel keeps it.
function renderWorking() {
  const here = workingHere();
  // A message waiting for the app to open shows that, until the app takes it.
  const opening = !here && ui.sending && !!status.opening;
  $('working').hidden = !here && !opening;
  $('working-text').textContent = opening ? 'Opening the BeeDazzle app' : 'Working';
  $('elapsed').textContent = here ? clock(Math.max(0, Math.round((Date.now() - (runOf(chatId).started || ui.busySince)) / 1000))) : '';
  $('empty').hidden = $('log').childElementCount > 0 || here || opening;
}
setInterval(() => { if (status.busy || status.runs?.length || status.opening) renderWorking(); }, 1000);

// ---------- setup, notes and the composer ----------

// Why a mode other than the app can't take a message yet.
function notReady(mode) {
  // BeeDazzle's AI only needs the sign-in, which the setup row offers.
  if (mode === 'api') return beeAI() ? '' : 'Add your API key in Advanced settings.';
  if (mode === 'local') return 'Start the local bridge (npm run bridge).';
  if (!status.linked) return 'Link this browser to your BeeDazzle account in Advanced settings.';
  return status.connected ? 'Waiting for your agent to connect to BeeDazzle.' : status.notice || 'Reconnecting to your BeeDazzle account…';
}

function renderDock() {
  const host = hostOf(current);
  const mode = status.mode || 'companion';
  const companion = mode === 'companion';
  const app = companion && !!status.connected;
  // A paired app that is closed is started when a message is sent, so it needs no setup row.
  const canOpen = companion && paired;
  // The app needs an agent signed in on the computer; the other modes say when they're ready
  // (own key: the chosen provider has a key; Cloud and the bridge: an agent is listening).
  const ready = companion ? (app ? !!status.agentListening : canOpen) : !!status.connected && !!status.agentListening;
  ui.scripts = userScriptsOn();
  // BeeDazzle's AI needs the BeeDazzle sign-in (or this browser's Cloud link). Without an app to use (or
  // an agent signed in on it), it is offered as the way in that needs no subscription or key.
  const signInForAI = beeAI() && !ai.token;
  const offerAI = companion && !ready;
  // The app row is the app's setup; every mode needs User Scripts for JavaScript mods. With the app the
  // account is only for dictation, so its row shows while a sign-in the mic started is waiting for approval.
  $('setup').hidden = ui.scripts && (!companion || app || canOpen) && !account.linking && !signInForAI && !offerAI;
  $('row-bee').hidden = !offerAI;
  $('row-account').hidden = !signInForAI && (!companion || signedIn || !account.linking);
  $('row-app').hidden = !companion;
  $('row-account').classList.toggle('done', signedIn);
  $('account-label').textContent = signedIn ? 'Signed in' : account.linking ? `Approve ${account.linking.code} on beedazzle.app` : 'BeeDazzle account';
  $('sign-in').textContent = account.linking ? 'Reopen' : 'Sign in';
  $('row-app').classList.toggle('done', app || canOpen);
  const label = $('app-label');
  label.firstChild.textContent = app ? 'BeeDazzle app connected ' : canOpen ? 'BeeDazzle app closed ' : ui.pairCode ? `Approve ${ui.pairCode} in the BeeDazzle app ` : 'BeeDazzle app ';
  label.querySelector('a').hidden = !!ui.pairCode;
  $('connect').disabled = ui.connecting;
  // Chrome runs a mod's JavaScript only with this switch on; CSS works without it.
  $('row-scripts').classList.toggle('done', ui.scripts);
  $('scripts-label').textContent = ui.scripts ? 'User Scripts allowed' : ui.openedScripts ? 'Turn on Allow User Scripts in the tab that opened' : 'Allow User Scripts';
  $('scripts').textContent = ui.openedScripts ? 'Reopen' : 'Turn on';

  const here = workingHere();
  // BeeDazzle's free credits for this model are gone: a key of their own, added on the dashboard, carries
  // on. (Not again right under the chat's own note saying so.)
  const usedUp = beeAI() && !!ai.token && outOfCredits(balance, ai.model) && log.at(-1)?.action !== 'add-key';
  const hint = account.notice || (app && !status.agentListening ? status.notice || 'Sign in to Claude Code or Codex on this computer.' : !companion && !ready ? notReady(mode) : '')
    || (usedUp ? (balance.credits.granted ? 'Your free credits are used up.' : 'BeeDazzle AI’s free credits have all been given out.') : '');
  $('hint').replaceChildren(hint, ...(usedUp && !account.notice ? [' ', offer('add-key', 'go')] : []));
  $('hint').hidden = !hint;

  $('prompt').placeholder = host ? `What do you want to change on ${host}?` : 'Open a website to change it';
  // Working here: with nothing typed the button stops the agent; with a message it stops the agent
  // and sends the message instead.
  const typed = !!$('prompt').value.trim(), stop = here && !typed;
  $('send').classList.toggle('busy', stop);
  $('send').title = stop ? 'Stop' : here ? 'Stop and send' : 'Send';
  $('send').setAttribute('aria-label', $('send').title);
  $('send').disabled = !stop && (ui.sending || !host || !typed || !ready);

  renderPicker();
  if (!$('agent-menu').hidden) renderModels();
}

// ---------- the model picker ----------
// Two lists behind one button. Local: Claude Code and Codex on this computer, through the app. Cloud:
// BeeDazzle AI with the account's credits, then the person's own API keys and the agents connected to
// their account, when they have any. Picking a model is all it takes to switch between them.

const onApp = () => status.mode === 'companion';
// The app's agents: as it says now, or as it last said when it's closed or a cloud model is in use. None
// until this Chrome is connected to the app.
const known = () => (onApp() && status.agents?.length ? status : appAgents);
function agentList() {
  const info = known().agents || [];
  if (!paired || !info.length) return [];
  const names = [...new Set([...Object.keys(AGENT_LABELS), ...info.map((a) => a.name)])];
  return names.map((name) => {
    const a = info.find((x) => x.name === name) || { name };
    return { ...a, label: a.label || AGENT_LABELS[name] || name };
  });
}
const modelOf = (a) => a?.models?.find((m) => m.id === (a.model ?? '')) || a?.models?.[0];
// The thinking levels the local model in use offers, and which one is picked.
function thinking() {
  const a = onApp() ? agentList().find((x) => x.name === known().agent) : null;
  const levels = (a?.ready && modelOf(a)?.efforts) || [];
  return { a, levels, at: levels.findIndex((l) => l.id === a?.effort) };
}
const labelOf = (id) => beedazzleModels(balance).find((m) => m.id === id)?.label || id;

// The model in use: where it runs, its name, and a quiet word after it (the thinking level, or the credits left).
function inUse() {
  if (onApp()) {
    const { a, levels, at } = thinking();
    const m = modelOf(a);
    return { place: 'local', name: m?.label || a?.label || 'Choose a model', from: a?.label, extra: levels[at]?.label, said: at >= 0 ? `Thinking: ${levels[at].label}` : '' };
  }
  if (status.mode === 'local') return { place: 'local', name: 'Your agent', from: 'Local bridge' };
  if (status.mode === 'cloud') return { place: 'cloud', name: 'Your agent', from: 'BeeDazzle account' };
  const extra = beeAI() ? (ai.token ? creditsText(balance, ai.model) : '') : 'your own key';
  return { place: 'cloud', name: labelOf(ai.model), from: beeAI() ? 'BeeDazzle AI' : PROVIDERS[ai.provider].name, extra, said: extra };
}
// The button: where the model runs, its name and the quiet word ("Opus 5.5 · High"), wrapping rather than cut off.
function renderPicker() {
  const { place, name, from, extra, said } = inUse();
  $('agent-place').innerHTML = place === 'cloud' ? ICON.cloud : ICON.laptop;
  $('agent-name').replaceChildren(el('span', 'model', name), ...(extra ? [el('span', 'level', `·\u00a0${extra}`)] : []));
  $('agent').setAttribute('aria-label', `${place === 'cloud' ? 'Cloud' : 'Local'} model: ${[from, name].filter(Boolean).join(', ')}${said ? `. ${said}` : ''}`);
  $('agent').title = [place === 'cloud' ? 'Cloud' : 'Local', from, name, said].filter(Boolean).join(' · ');
}

// One group of the list: a title with a quiet note, then a row for each choice.
// choice: { key, label, note, on (in use), off (can't be picked), pick }
function group(title, note, choices) {
  const head = el('p', 'group');
  head.setAttribute('role', 'presentation');
  head.append(el('span', null, title));
  if (note) head.append(el('span', 'state', note));
  return [head, ...choices.map((c) => {
    const row = el('button', 'item model');
    row.type = 'button';
    row.disabled = !!c.off;
    row.tabIndex = -1;
    row.dataset.key = c.key;
    row.setAttribute('role', 'menuitemradio');
    row.setAttribute('aria-checked', String(!!c.on));
    row.append(el('span', 'name', c.label), ...(c.note ? [el('span', 'state', c.note)] : []));
    row.insertAdjacentHTML('beforeend', ICON.check.replace('<svg', '<svg class="check" aria-hidden="true"'));
    row.addEventListener('click', () => { closeMenus(); $('prompt').focus(); c.pick(); });
    return row;
  })];
}

function localModels() {
  const list = agentList();
  const groups = list.map((a) => group(a.label, a.ready ? '' : a.installed ? 'Not signed in' : 'Not installed',
    (a.models?.length ? a.models : [null]).map((m) => ({
      key: `model:${a.name}:${m?.id ?? ''}`,
      label: m ? m.label : a.label,
      on: onApp() && a.name === known().agent && (!m || m.id === modelOf(a)?.id),
      off: !a.ready,
      pick: () => choose(a.name, m ? { model: m.id } : {}),
    }))));
  // Nothing known yet: the app has to connect, or (an update) to be open once.
  if (!list.length) groups.push(group('Claude Code and Codex', '', [{ key: 'app', label: paired ? 'Open the BeeDazzle app' : 'Connect the BeeDazzle app', pick: useApp }]));
  if (status.mode === 'local') groups.push(group('Your agents', '', [{ key: 'bridge', label: 'Through the local bridge', on: true, pick: () => {} }]));
  return groups.flat();
}

function cloudModels() {
  const bee = ai.models.beedazzle || PROVIDERS.beedazzle.fallbackModel;
  const out = balance?.available === false;
  const groups = [group('BeeDazzle AI', ai.token ? creditsText(balance, '') : 'Sign in to use', beedazzleModels(balance).map((m) => ({
    key: `bee:${m.id}`, label: m.label, note: m.via === 'own_key' ? 'Your own key' : '', on: beeAI() && m.id === bee, off: out && m.via !== 'own_key', pick: () => useCloud('beedazzle', m.id),
  })))];
  const keys = Object.keys(PROVIDERS).filter((p) => p !== 'beedazzle' && ai.keys[p]);
  if (keys.length) {
    groups.push(group('Your own key', '', keys.map((p) => ({
      key: `key:${p}`, label: labelOf(ai.models[p] || PROVIDERS[p].fallbackModel), note: PROVIDERS[p].name, on: status.mode === 'api' && ai.provider === p, pick: () => useCloud(p),
    }))));
  }
  if (linked || status.mode === 'cloud') groups.push(group('Your agents', '', [{ key: 'account', label: 'Through your BeeDazzle account', on: status.mode === 'cloud', pick: () => useMode('cloud') }]));
  return groups.flat();
}

// The menu: Local or Cloud, the chosen one's models, then (Local) the model's thinking levels as a meter,
// each level named under its segment. One click picks a model or a level.
let pickerDrawn = '';
function renderModels(force = false) {
  const key = JSON.stringify([ui.tab, status.mode, known(), ai, balance, paired, linked]);
  if (!force && key === pickerDrawn) return;
  pickerDrawn = key;
  const menu = $('agent-menu');
  const focused = menu.contains(document.activeElement) ? document.activeElement.dataset.key : null;

  const tabs = el('div', 'tabs');
  tabs.setAttribute('role', 'tablist');
  tabs.setAttribute('aria-label', 'Where the model runs');
  for (const [id, label, icon] of [['local', 'Local', ICON.laptop], ['cloud', 'Cloud', ICON.cloud]]) {
    const tab = el('button', 'tab');
    tab.type = 'button';
    tab.id = `tab-${id}`;
    tab.dataset.key = `tab:${id}`;
    tab.tabIndex = ui.tab === id ? 0 : -1;
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-selected', String(ui.tab === id));
    tab.setAttribute('aria-controls', 'models');
    tab.innerHTML = icon;
    tab.append(label);
    tab.addEventListener('click', () => { ui.tab = id; renderModels(); });
    tabs.append(tab);
  }

  const models = el('div', 'models');
  models.id = 'models';
  models.setAttribute('role', 'menu');
  models.setAttribute('aria-label', ui.tab === 'cloud' ? 'Cloud models' : 'Local models');
  models.append(...(ui.tab === 'cloud' ? cloudModels() : localModels()));
  // One stop for Tab: the checked model, else the first one that can be picked.
  const rows = [...models.querySelectorAll('.item:not(:disabled)')];
  const stop = rows.find((r) => r.getAttribute('aria-checked') === 'true') || rows[0];
  if (stop) stop.tabIndex = 0;

  const parts = [tabs, models];
  const { a, levels, at } = thinking();
  if (ui.tab === 'local' && levels.length) {
    const box = el('div', 'thinking');
    const title = el('p', 'group', 'Thinking');
    title.id = 'thinking-title';
    const meter = el('div', 'meter');
    meter.setAttribute('role', 'radiogroup');
    meter.setAttribute('aria-labelledby', 'thinking-title');
    meter.style.setProperty('--n', levels.length);
    levels.forEach((l, i) => {
      const seg = el('button', `seg${i <= at ? ' on' : ''}${i === at ? ' at' : ''}`);
      seg.type = 'button';
      seg.tabIndex = i === Math.max(0, at) ? 0 : -1;
      seg.dataset.key = `level:${l.id}`;
      seg.setAttribute('role', 'radio');
      seg.setAttribute('aria-checked', String(i === at));
      seg.append(el('i'), el('span', null, l.label));
      seg.addEventListener('click', () => { closeMenus(); $('prompt').focus(); choose(a.name, { effort: l.id }); });
      meter.append(seg);
    });
    box.append(title, meter);
    parts.push(box);
  }
  menu.replaceChildren(...parts);
  if (focused) menu.querySelector(`[data-key="${CSS.escape(focused)}"]`)?.focus();
}

// A local model or thinking level on its way to the app, shown as picked until the app has it.
function applyPick() {
  if (!ui.pick || !onApp()) return;
  const { name, patch } = ui.pick, from = known();
  status = { ...status, agent: name, agents: (from.agents || []).map((x) => (x.name === name ? { ...x, ...patch } : x)) };
}

// A local model: switches to the app if a cloud model was in use, starts the app if it's closed, then
// tells it. The app keeps the choice (and settles the level for the new model).
async function choose(name, patch) {
  showError('');
  track('setting_changed', { setting: 'effort' in patch ? 'thinking' : 'model' in patch ? 'model' : 'agent' });
  const ready = onApp() && status.connected;
  const pick = (ui.pick = { name, patch });
  if (!onApp()) status = { ...status, mode: 'companion' };
  applyPick();
  renderLink();
  renderDock();
  try {
    if (!ready) {
      await chrome.storage.local.set({ brain: 'companion' });
      await openApp();
      if (ui.pick !== pick) return;
    }
    const r = await companionFetch('/ext/agent', { name, ...patch });
    if (ui.pick !== pick) return;
    if ('model' in r) pick.patch = { model: r.model, effort: r.effort };
    applyPick();
    renderDock();
  } catch (e) {
    if (ui.pick === pick) showError(e);
  } finally {
    if (ui.pick === pick) ui.pick = null;
  }
}

async function useMode(brain, rest = {}) {
  showError('');
  ui.pick = null;
  await chrome.storage.local.set({ ...rest, brain });
}

// A cloud model: BeeDazzle AI's `model` (signing in first when needed), or the one kept for an own key.
// The keys kept for other providers stay.
async function useCloud(provider, model) {
  track('setting_changed', { setting: 'model' });
  if (status.mode !== 'api' || ai.provider !== provider) track('ai_provider_chosen', { provider });
  try {
    const { models = {} } = await chrome.storage.local.get('models');
    await useMode('api', { provider, ...(model ? { models: { ...models, [provider]: model } } : {}) });
    if (provider !== 'beedazzle' || ai.token) return;
    const r = await chrome.runtime.sendMessage({ type: 'beedazzle-account-link' });
    if (r?.ok === false) throw new Error(r.error);
  } catch (e) { showError(e); }
}

// No local model is known yet: the app's setup rows take over, and it opens (or Connect is pressed).
async function useApp() {
  await useMode('companion');
  $(paired ? 'open-app' : 'connect').click();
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
  if (e.target.closest('.tabs')) {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      ui.tab = ui.tab === 'local' ? 'cloud' : 'local';
      renderModels();
      $(`tab-${ui.tab}`).focus();
    } else if (e.key === 'ArrowDown') { e.preventDefault(); menu.querySelector('.models [tabindex="0"]')?.focus(); }
  } else if (e.target.closest('.models')) {
    const items = [...menu.querySelectorAll('.models .item:not(:disabled)')];
    const i = items.indexOf(e.target);
    const go = (n) => items[(n + items.length) % items.length]?.focus();
    const moves = { ArrowDown: () => go(i + 1), ArrowUp: () => go(i - 1), Home: () => go(0), End: () => go(-1) };
    if (moves[e.key]) { e.preventDefault(); moves[e.key](); }
  } else if (e.target.closest('.meter')) {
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

const MENUS = [['site', 'site-menu'], ['history', 'history-menu'], ['me', 'me-menu'], ['agent', 'agent-menu']];
$('site-offer').addEventListener('click', (event) => {
  event.stopPropagation();
  $('site').focus();
  if ($('site-menu').hidden) $('site').click();
});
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
      if (menu === 'agent-menu') { ui.tab = inUse().place; renderModels(true); showBalance(); }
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
  const r = await chrome.runtime.sendMessage({ type: signedIn ? 'beedazzle-account-signout' : 'beedazzle-account-link' });
  if (r?.ok === false) throw new Error(r.error);
}
$('sign').addEventListener('click', () => { closeMenus(); signInOrOut().catch(showError); });
$('sign-in').addEventListener('click', () => signInOrOut().catch(showError));

async function openApp(start = false) {
  const r = await chrome.runtime.sendMessage({ type: 'beedazzle-open-app', start });
  if (r?.ok === false) throw new Error(r.error);
}
$('open-app').addEventListener('click', async () => {
  if (ui.opening) return;
  ui.opening = true;
  showError('');
  renderLink();
  try { await openApp(); } catch (e) { showError(e); } finally { ui.opening = false; renderLink(); }
});

$('connect').addEventListener('click', async () => {
  if (ui.connecting) return;
  ui.connecting = true;
  showError('');
  renderDock();
  try {
    // Pairing needs the app running: start it if Chrome can (an up-to-date app can, even before pairing).
    await openApp(true).catch(() => {});
    await pairWithApp((code) => { ui.pairCode = code; renderDock(); });
  } catch (e) {
    showError(e instanceof TypeError ? 'Open the BeeDazzle app first, then click Connect.' : e);
    track('error', { type: 'pairing', message: e instanceof TypeError ? 'app not running' : e?.message });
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
// BeeDazzle's own AI, offered while there is no app to use; the model picker switches back.
$('use-bee').addEventListener('click', () => { track('use_beedazzle_ai_clicked'); useCloud('beedazzle'); });

// The switch has no event: look every couple of seconds while it's off.
setInterval(() => { if (userScriptsOn() !== ui.scripts) renderDock(); }, 2000);

$('new-chat').addEventListener('click', () => {
  showError('');
  ui.open.clear();
  openChat(site()).catch(showError);
});

$('undo').addEventListener('click', () => undoLatest(current).then((r) => { if (r.isError) throw new Error(r.content); return refresh(); }).catch(showError));

// Sent while the agent works on this chat: it stops, then gets this message.
async function send() {
  const text = $('prompt').value.trim();
  if (!text || ui.sending) return;
  if (ui.dictation) { ui.dictation.h.onText = null; ui.dictation.stop(); }
  showError('');
  ui.sending = true;
  $('prompt').value = '';
  grow();
  renderDock();
  try {
    const r = await chrome.runtime.sendMessage({ type: 'beedazzle-chat', text, tabId: current.id, interrupt: workingHere() });
    if (!r?.ok) throw new Error(r?.error || 'The request didn’t start.');
  } catch (e) {
    if (!$('prompt').value.trim()) { $('prompt').value = text; grow(); }
    throw e;
  } finally {
    ui.sending = false;
    renderDock();
  }
}
$('composer').addEventListener('submit', (e) => {
  e.preventDefault();
  // The app stops its own requests; a cloud model's run in the background.
  const stop = () => ((runOf(chatId).via || status.mode) === 'api' ? chrome.runtime.sendMessage({ type: 'beedazzle-stop', chat: chatId }) : companionFetch('/ext/cancel', { chat: chatId }));
  if (workingHere() && !$('prompt').value.trim()) stop().catch(showError);
  else send().catch(showError);
});
$('prompt').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    if (!$('send').disabled && $('prompt').value.trim()) send().catch(showError);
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
  if (!signedIn) { ui.micAfterSignIn = true; return signInOrOut().catch((e) => { ui.micAfterSignIn = false; throw e; }); }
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
  let listening = 0;
  const dictation = (ui.dictation = new Dictation({
    onText: (words) => {
      $('prompt').value = before + (before && words ? ' ' : '') + words;
      grow();
      renderDock();
    },
    onLevel: setLevel,
    onError: showError,
    onState: (state) => {
      if (state === 'listening') listening = Date.now();
      if (state === 'idle' && listening) { track('dictation_used', { seconds: (Date.now() - listening) / 1000, language: 'multi' }); listening = 0; }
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
    track('error', { type: 'dictation', message: e.code || 'failed to start' });
    if (e.code === 'unauthorized') await chrome.runtime.sendMessage({ type: 'beedazzle-account-signout' });
    throw e;
  }
}
$('mic').addEventListener('click', () => toggleMic().catch(showError));

// ---------- wiring ----------

// The analytics queue (analytics.js) changes often and shows nothing here.
chrome.storage.onChanged.addListener((changes) => { if (Object.keys(changes).some((k) => !k.startsWith('analytics'))) refresh().catch(showError); });
chrome.tabs.onActivated.addListener(() => refresh().catch(showError));
chrome.tabs.onUpdated.addListener((id, info) => { if (id === current?.id && (info.url || info.status === 'complete' || info.favIconUrl)) refresh().catch(showError); });
chrome.runtime.sendMessage({ type: 'beedazzle-kick' }).catch(() => {});
// Tells the background the panel is open (it clears the reply count on the toolbar icon), and again
// after the background restarts.
(function present() {
  try { chrome.runtime.connect({ name: 'panel' }).onDisconnect.addListener(() => setTimeout(present, 1000)); } catch {}
})();
refresh().then(() => { $('thread').scrollTop = $('thread').scrollHeight; $('prompt').focus(); }).catch(showError);
analyticsOn().then((on) => { $('analytics').checked = on; });
$('analytics').addEventListener('change', () => setAnalytics($('analytics').checked).catch(showError));
track('panel_opened', { view: 'chat' });
