// The BeeDazzle window on Linux and Windows: your apps on the left, a conversation with your agent
// about the one you pick on the right. Everything shown comes from the shell's state stream; app
// names, replies and change titles come from apps and agents, so they are only ever set as text.
// At /box the same page is the floating bee's box (sidebee.mjs): one app's chat, compact, in a small window
// next to the bee, for the app the bee opened it for (the state's `bee`, or ?app= for a host that names it).
const $ = id => document.getElementById(id);
const boxMode = location.pathname === '/box';
const boxQuery = new URLSearchParams(location.search);
if (boxMode) document.documentElement.classList.add('box-mode', ...(boxQuery.has('solid') ? ['solid'] : []));
// The app window draws its own top bar (window.mjs opens it with ?frame=linux or windows; [mac] the Mac app's
// MainWindow.swift with ?frame=mac); a browser tab never does. Read before connect() drops the query, and kept for reloads.
const frame = (f => /^(linux|windows|mac)$/.test(f || '') ? f : '')(new URLSearchParams(location.search).get('frame') || sessionStorage.getItem('bd-frame'));
if (frame) { sessionStorage.setItem('bd-frame', frame); document.documentElement.classList.add('framed', `frame-${frame}`); }
let session = sessionStorage.getItem('bd-session');
let state = null;
// The window opens on the home page (every change, with its switch); a reload keeps the page you were on.
// homeApp: one app's changes (its Changes row in the sidebar) instead of every app's.
let view = boxMode ? 'chat' : ['chat', 'settings', 'home'].includes(sessionStorage.getItem('bd-view')) ? sessionStorage.getItem('bd-view') : 'home';
let homeApp = sessionStorage.getItem('bd-home-app') || '';
const setView = (v, app = '') => { view = v; homeApp = v === 'home' ? app : ''; sessionStorage.setItem('bd-view', v); sessionStorage.setItem('bd-home-app', homeApp); };
const showSection = name => { $('chat').hidden = name !== 'chat'; $('settings').hidden = name !== 'settings'; $('home-view').hidden = name !== 'home'; };
let current = boxMode ? boxQuery.get('app') || '' : localStorage.getItem('bd-app') || '';
let pendingCopy = false;
let otherOpen = false;
let toggled = null; // the app whose chats just opened, to slide them in
let folding = 0; // until when a closing list is sliding up; the sidebar waits for it before redrawing
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const ANOTHER = '__another';
// Each app has its chats; the window remembers which one is open per app (picks) and which apps
// show their chats in the sidebar (opened). made: chats this page started, kept until the state lists them.
const stored = (key, fallback) => { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } };
// The box keeps its own picks, in this page only: it never moves the main window's.
const picks = boxMode ? {} : stored('bd-chats', {}), opened = new Set(boxMode ? [] : stored('bd-open', [])), showAll = new Set(), made = new Set();
const savePicks = () => { if (!boxMode) localStorage.setItem('bd-chats', JSON.stringify(picks)); };
const saveOpened = () => { if (!boxMode) localStorage.setItem('bd-open', JSON.stringify([...opened])); };
const chatsOf = id => state?.chats?.[id] || [];
function chatOf(id) {
  const p = picks[id];
  if (p && (made.has(p) || chatsOf(id).some(c => c.id === p))) return p;
  return chatsOf(id)[0]?.id || null;
}
const drafts = new Map(); // app|chat -> { text, files }
const draftFor = (id, chat) => { const k = `${id}|${chat || ''}`; if (!drafts.has(k)) drafts.set(k, { text: '', files: [] }); return drafts.get(k); };
const draft = id => draftFor(id, chatOf(id));
// This page instance: the shell frees the files it attached once it is gone (a reload is a new page).
const pageId = crypto.randomUUID();

async function call(route, init = {}) {
  const response = await fetch(route, { ...init, headers: { ...(init.headers || {}), 'x-beedazzle-session': session } });
  const data = await response.json().catch(() => ({}));
  if (response.status === 401) { gate(data.error || 'Open BeeDazzle again from your apps menu.'); throw new Error(data.error || 'Signed out.'); }
  if (!response.ok) throw new Error(data.error || 'Something went wrong.');
  return data;
}
const command = (type, extra = {}) => call('/api/command', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type, ...extra }) });
const act = (type, extra) => command(type, extra).catch(e => showError(e.message));
// Errors from the window's own actions stay until dismissed; the companion's come with its state.
let localError = '';
function paintError() { const text = localError || state?.error || ''; $('error-text').textContent = text; $('error').hidden = !text; }
function showError(text) { localError = text; paintError(); }
function gate(text) { $('app').hidden = true; $('gate').hidden = false; $('gate-text').textContent = text; }
// BeeDazzle quit: from this window, or an installer updating it, which then opens a new window. This one
// closes itself; a browser that keeps it open shows why, and it stops calling a server that is gone.
function closeWindow() { gate('BeeDazzle has quit. Open it again from your apps menu.'); window.close(); }

// Reads a newline-delimited JSON stream, calling `each` per message, until it ends or `each` returns false.
async function readLines(response, each) {
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return;
    buffer += value;
    let end;
    while ((end = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, end).trim(); buffer = buffer.slice(end + 1);
      if (line && each(JSON.parse(line)) === false) { reader.cancel().catch(() => {}); return; }
    }
  }
}

async function connect() {
  const code = location.hash.slice(1);
  if (code) {
    history.replaceState(null, '', location.pathname);
    const response = await fetch('/api/session', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code }) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) { if (!session) return gate(data.error || 'This link has expired. Open BeeDazzle again from your apps menu.'); }
    else { session = data.session; sessionStorage.setItem('bd-session', session); }
  }
  if (!session) return gate('Open BeeDazzle from your apps menu.');
  for (let delay = 500; ;) {
    let quit = false;
    try {
      const response = await fetch(`/api/events?page=${pageId}`, { headers: { 'x-beedazzle-session': session } });
      if (response.status === 401) return gate('Open BeeDazzle again from your apps menu.');
      if (!response.ok || !response.body) throw new Error('stream');
      delay = 500;
      await readLines(response, message => { if (message.type === 'quit') { quit = true; return false; } render(message); });
    } catch {}
    if (quit) return closeWindow();
    gate('BeeDazzle is not running. Open it again from your apps menu.');
    await new Promise(r => setTimeout(r, delay)); delay = Math.min(delay * 2, 5000);
  }
}

// ---------- small DOM helpers ----------
function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (k in node && typeof v !== 'string') node[k] = v;
    else node.setAttribute(k, v === true ? '' : v);
  }
  node.append(...children.filter(c => c != null && c !== false));
  return node;
}
const svg = (paths, cls) => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 20 20'); s.setAttribute('aria-hidden', 'true'); if (cls) s.setAttribute('class', cls); s.innerHTML = paths; return s; };
// A plug, pushed into its socket when connected and pulled out when not.
const PLUG = {
  on: '<path d="M1.75 10H4"/><rect x="4" y="6.5" width="5" height="7" rx="1.5"/><path d="M9 8.5h3M9 11.5h3"/><rect x="11" y="4" width="7.25" height="12" rx="2.25"/>',
  off: '<path d="M1 10h1.75"/><rect x="2.75" y="6.5" width="5" height="7" rx="1.5"/><path d="M7.75 8.5h2.5M7.75 11.5h2.5"/><rect x="12.25" y="4" width="6.5" height="12" rx="2.25"/><path d="M14.75 8.5h1.5M14.75 11.5h1.5"/>',
};
// One connection in Settings: a plug tile, the name with a detail line, and a Connected pill.
const linkRow = ({ name, detail, on, status }) => el('li', { class: on ? 'on' : '' },
  el('span', { class: on ? 'plug on' : 'plug' }, svg(on ? PLUG.on : PLUG.off)),
  el('span', { class: 'label' }, el('span', { text: name }), el('small', { text: detail })),
  el('span', { class: on ? 'link-state on' : 'link-state' }, el('i'), document.createTextNode(status)));
const ICONS = {
  globe: '<circle cx="10" cy="10" r="7"/><path d="M3 10h14M10 3c2 2.2 2.8 4.5 2.8 7s-.8 4.8-2.8 7c-2-2.2-2.8-4.5-2.8-7S8 5.2 10 3Z"/>',
  more: '<circle cx="5" cy="10" r=".9"/><circle cx="10" cy="10" r=".9"/><circle cx="15" cy="10" r=".9"/>',
  undo: '<path d="M7.5 5 4 8.5 7.5 12"/><path d="M4.5 8.5h7a4 4 0 0 1 0 8H9"/>',
  plus: '<path d="M10 4.5v11M4.5 10h11"/>',
  check: '<path d="m4.5 10.5 3.5 3.5 7.5-8"/>',
  chevron: '<path d="m6 8 4 4 4-4"/>',
  close: '<path d="m6 6 8 8M14 6l-8 8"/>',
  file: '<path d="M11.5 2.75H6a1.5 1.5 0 0 0-1.5 1.5v11.5a1.5 1.5 0 0 0 1.5 1.5h8a1.5 1.5 0 0 0 1.5-1.5V6.75Z"/><path d="M11.5 2.75v4h4"/>',
  open: '<path d="M8 4.5H5.5a1 1 0 0 0-1 1v9a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1V12M11 4.5h4.5V9M15.5 4.5 9 11"/>',
  plug: '<path d="M7 3v4M13 3v4M5 7h10v2.5a5 5 0 0 1-10 0V7ZM10 14.5V17"/>',
  restore: '<path d="M3.5 10a6.5 6.5 0 1 0 2-4.7L3.5 7.2"/><path d="M3.5 3.5v3.7h3.7"/>',
  off: '<circle cx="10" cy="10" r="6.5"/><path d="m5.4 5.4 9.2 9.2"/>',
  compose: '<path d="M9.25 4H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2v-3.25"/><path d="m8.5 11.5.5-2.5 6-6a1.4 1.4 0 0 1 2 2l-6 6Z"/>',
  trash: '<path d="M4 6h12M8.5 6V4.5h3V6M5.5 6l.75 9.5a1.5 1.5 0 0 0 1.5 1.5h4.5a1.5 1.5 0 0 0 1.5-1.5L14.5 6"/>',
  toggles: '<rect x="3" y="4.5" width="14" height="5" rx="2.5"/><circle cx="14.5" cy="7" r="1.2"/><rect x="3" y="10.5" width="14" height="5" rx="2.5"/><circle cx="5.5" cy="13" r="1.2"/>',
  copy: '<rect x="7" y="7" width="9.5" height="9.5" rx="2"/><path d="M13 7V5a1.5 1.5 0 0 0-1.5-1.5h-6A1.5 1.5 0 0 0 4 5v6a1.5 1.5 0 0 0 1.5 1.5H7"/>',
  expand: '<path d="m6 7 4-3.5L14 7M6 13l4 3.5 4-3.5"/>',
  collapse: '<path d="m6 3.5 4 3.5 4-3.5M6 16.5l4-3.5 4 3.5"/>',
  share: '<path d="M10 12.5V3.5M6.75 6.5 10 3.25l3.25 3.25"/><path d="M6 9.5H5.5a1.5 1.5 0 0 0-1.5 1.5v4.5A1.5 1.5 0 0 0 5.5 17h9a1.5 1.5 0 0 0 1.5-1.5V11a1.5 1.5 0 0 0-1.5-1.5H14"/>',
  hub: '<rect x="3.5" y="3.5" width="5.5" height="5.5" rx="1.5"/><rect x="11" y="3.5" width="5.5" height="5.5" rx="1.5"/><rect x="3.5" y="11" width="5.5" height="5.5" rx="1.5"/><path d="M13.75 11.25v5M11.25 13.75h5"/>',
};
// How long ago a chat last changed, as the sidebar shows it.
function ago(t) {
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 60) return 'now';
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  if (s < 7 * 86400) return `${Math.floor(s / 86400)}d`;
  return new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

// One hover layer per list or menu that glides to the row under the pointer or focus (Beautiful UI).
function glide(container, selector = '.row, .menu-item') {
  if (container.glider) return container.glider;
  const g = el('span', { class: 'glider', 'aria-hidden': 'true' });
  container.glider = g; container.prepend(g); container.classList.add('glide');
  const hide = () => g.classList.remove('on');
  const move = target => {
    // A row's side button (a chat's delete, an app's fold) keeps the hover on its row.
    const row = target instanceof Element ? target.closest(selector) || target.closest('.line')?.querySelector(selector) : null;
    if (!row || !container.contains(row) || row.disabled) return hide();
    const first = !g.classList.contains('on');
    g.classList.toggle('snap', first);
    let top = 0, left = 0;
    for (let n = row; n && n !== container; n = n.offsetParent) { top += n.offsetTop; left += n.offsetLeft; }
    g.classList.toggle('soft', row.classList.contains('convo')); // a chat's hover is lighter than its app's
    g.style.top = `${top}px`; g.style.left = `${left}px`; g.style.height = `${row.offsetHeight}px`; g.style.width = `${row.offsetWidth}px`;
    if (first) { void g.offsetHeight; g.classList.add('on'); }
  };
  container.addEventListener('mouseover', e => move(e.target));
  container.addEventListener('mouseleave', hide);
  container.addEventListener('focusin', e => { if (e.target.matches(':focus-visible')) move(e.target); });
  container.addEventListener('focusout', e => { if (!container.contains(e.relatedTarget)) hide(); });
  return g;
}
// Replaces a glide container's rows, keeping its hover layer.
const fill = (container, ...children) => container.replaceChildren(...[container.glider, ...children].filter(Boolean));
// Rebuilds a part that holds buttons only when what it shows changed. The state comes again and again
// (a run's progress, a setting changed elsewhere), and a button rebuilt between a press and its release
// never gets the click.
function keyed(node, parts, build) {
  const key = JSON.stringify(parts);
  if (node.dataset.shown === key) return;
  node.dataset.shown = key;
  build();
}
// Times that read "5m" or "Saved 2h ago", kept current in place (tick) rather than by rebuilding their rows.
const agoAt = t => ({ 'data-ago-at': String(t) });
const savedAt = t => ({ 'data-saved-at': String(t || 0) });

function appIcon(app, size = '') {
  const on = app && app.group !== 'other' && app.state === 'ready' && (app.group !== 'web' || state.browserConnected);
  const cls = ['app-icon', size, app?.group === 'web' && 'web', on && 'on'].filter(Boolean).join(' ');
  if (!app) return el('span', { class: cls }, svg(ICONS.plus));
  if (app.icon) return el('span', { class: cls }, el('img', { src: app.icon, alt: '' }));
  if (app.group === 'web') return el('span', { class: cls }, svg(ICONS.globe));
  return el('span', { class: cls, text: [...app.name.trim()][0]?.toUpperCase() || '?' });
}
const agentOf = name => state.agents.find(a => a.name === name);
const appById = id => state.apps.find(a => a.id === id);
// Requests working now (one per app thread or Chrome panel chat, side by side). ownRun: the one sent
// from this window, which its composer can stop; runFor: any, so the thread shows the work live.
const runs = () => state.runs || [];
const ownRun = id => runs().find(r => r.app === id && !r.panel);
const runFor = id => ownRun(id) || runs().find(r => r.app === id);
const fmtElapsed = s => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

// ---------- render ----------
let focusSeen;
let showSeen;
function render(next) {
  const first = !state;
  state = next;
  if (receipt?.app === 'web' && !state.browserConnected) receipt = null;
  $('gate').hidden = true; $('app').hidden = false;
  if (boxMode) { renderBox(); dispatchEvent(new CustomEvent('beedazzle:render', { detail: state })); return; } // [mac] mac.js: the box's Mac parts
  if (!appById(current) && current !== ANOTHER) current = (state.apps.find(a => a.group === 'ready' && a.state === 'ready') || state.apps[0])?.id || ANOTHER;
  // A request written under Another app went to the app it named: follow it there.
  if (first) focusSeen = state.focus?.nonce;
  else if (state.focus?.nonce && state.focus.nonce !== focusSeen) {
    focusSeen = state.focus.nonce;
    if (current === ANOTHER && view === 'chat' && appById(state.focus.app)) { const to = state.focus.app, chat = state.focus.chat; queueMicrotask(() => pick(to, chat)); }
  }
  // "Open in BeeDazzle" in the side bee's box: this window opens that chat (a window it opened, too).
  if (state.show?.nonce && state.show.nonce !== showSeen) {
    showSeen = state.show.nonce;
    if ((!first || Date.now() - state.show.at < 15000) && (appById(state.show.app) || state.show.app === ANOTHER)) { const to = state.show.app, chat = state.show.chat; queueMicrotask(() => pick(to, chat)); }
  }
  paintError();
  $('restart').hidden = state.companion !== 'stopped';
  $('pairing').hidden = !state.pairing;
  if (state.pairing) $('pair-code').textContent = state.pairing.code;
  $('brand-version').textContent = state.version ? `v${state.version}` : '';
  renderUpdate();
  renderSide();
  if (view === 'settings') renderSettings(); else if (view === 'home') renderHome(); else renderChat(first);
  renderDictateCard();
  renderOffer();
  syncViewed();
  dispatchEvent(new CustomEvent('beedazzle:render', { detail: state })); // [mac] mac.js draws Settings' Mac sections
}
// Tells the shell which chat this page shows, so it sends that chat's messages (it sends only each
// app's newest otherwise) and files answers nobody asked for there. Sent again if they don't come.
let viewed = '', viewedAt = 0;
function syncViewed() {
  if (view !== 'chat') return;
  const chat = chatOf(current), key = `${current}|${chat}`;
  if (!chat || (key === viewed && (state.messages?.[chat] || Date.now() - viewedAt < 2000))) return;
  viewed = key; viewedAt = Date.now();
  const app = current;
  command('view-chat', { app, chat, page: pageId }).catch(() => {
    // Deleted meanwhile (in another window, say): fall back to the app's newest.
    if (picks[app] === chat) { delete picks[app]; savePicks(); }
    made.delete(chat); viewed = '';
    if (state) render(state);
  });
}

let sideKey = '';
function renderSide() {
  const q = $('find').value.trim().toLowerCase();
  const key = JSON.stringify([q, current, view, homeApp, otherOpen, state.browserConnected, Object.entries(state.mods || {}).map(([k, v]) => [k, v.length, v.filter(m => m.enabled).length]), state.apps.map(a => [a.id, a.name, a.state, a.changes, a.icon ? 1 : 0, a.group]), runs().map(r => [r.id, r.app, r.site, r.chat]),
    state.chats, Object.keys(state.chats || {}).map(chatOf), [...opened], [...showAll]]);
  $('settings-dot').hidden = state.browserConnected && state.agents.some(a => a.ready);
  $('another').setAttribute('aria-current', String(view === 'chat' && current === ANOTHER));
  $('open-settings').setAttribute('aria-current', String(view === 'settings'));
  $('home').setAttribute('aria-current', String(view === 'home' && !homeApp));
  if (key === sideKey || folding > Date.now()) return;
  const focused = document.activeElement?.closest?.('#apps .row')?.dataset.key;
  sideKey = key;
  const match = a => !q || a.name.toLowerCase().includes(q);
  // An app, and when it is open its chats hanging off a guide line under its icon: New chat, its saved
  // Changes, the newest five chats (or all), then Show more. The app you're in stays honey; its open chat
  // is marked on the line.
  const row = a => {
    const list = a.group === 'other' ? [] : chatsOf(a.id), mods = state.mods?.[a.id] || [], has = list.length > 0 || mods.length > 0;
    const inChat = view === 'chat' && current === a.id, here = inChat || (view === 'home' && homeApp === a.id);
    const open = has && opened.has(a.id), chat = inChat ? chatOf(a.id) : null;
    const shown = !open ? [] : showAll.has(a.id) ? list : list.filter((c, i) => i < 5 || c.id === chat);
    const turned = toggled === a.id;
    const main = el('button', {
      class: 'row' + (a.group === 'other' ? ' unsupported' : '') + (has ? ' folds' : ''), type: 'button', 'data-id': a.id, 'data-key': a.id,
      'aria-current': String(here), 'aria-expanded': has ? String(open) : null,
      title: a.group === 'other' ? `${a.name} can’t be changed yet` : a.note || '',
      onclick: () => inChat && has ? toggleChats(a.id) : pick(a.id),
    }, appIcon(a), el('span', { class: 'name', text: a.name }), runFor(a.id) ? el('span', { class: 'spin', 'aria-label': 'Working' }) : a.changes ? el('span', { class: 'count', text: String(a.changes), 'aria-label': `${a.changes} saved changes` }) : null);
    if (!has) return [main];
    const fold = el('button', { class: 'line-action fold-toggle' + (turned && open ? ' turn' : ''), type: 'button', tabindex: '-1', 'aria-label': `${open ? 'Hide' : 'Show'} ${a.name} chats`, title: open ? 'Hide chats' : 'Show chats', onclick: () => toggleChats(a.id) }, svg(ICONS.chevron));
    const line = el('div', { class: 'line' }, main, fold);
    if (!open) return [line];
    const working = ownRun(a.id)?.chat;
    const chatRow = c => {
      const title = c.title || 'New chat';
      const btn = el('button', { class: 'row convo', type: 'button', 'data-id': a.id, 'data-key': `${a.id}|${c.id}`, 'aria-current': String(chat === c.id), title, onclick: () => pick(a.id, c.id) },
        el('span', { class: 'name', text: title }), working === c.id ? el('span', { class: 'spin', 'aria-label': 'Working' }) : el('span', { class: 'ago', text: ago(c.updated), ...agoAt(c.updated) }));
      return el('div', { class: 'line' }, btn, working === c.id ? null : el('button', { class: 'line-action delete', type: 'button', tabindex: '-1', 'aria-label': `Delete the chat “${title}”`, title: 'Delete chat', onclick: e => deleteChat(e.currentTarget, a.id, c.id) }, svg(ICONS.trash)));
    };
    const more = list.length - shown.length;
    return [line, el('div', { class: 'convos' + (turned ? ' opening' : ''), 'data-app': a.id, role: 'group', 'aria-label': `${a.name} chats` }, el('div', {},
      el('button', { class: 'row convo new', type: 'button', 'data-id': a.id, 'data-key': `${a.id}|new`, onclick: () => startChat(a.id) }, svg(ICONS.plus, 'node'), el('span', { class: 'name', text: 'New chat' })),
      mods.length ? el('button', { class: 'row convo new changes', type: 'button', 'data-id': a.id, 'data-key': `${a.id}|changes`, 'aria-current': String(view === 'home' && homeApp === a.id), title: `${a.name}’s saved changes`, onclick: () => openHome(a.id) },
        svg(ICONS.toggles, 'node'), el('span', { class: 'name', text: 'Changes' }), el('span', { class: 'ago', text: onOf(mods) === mods.length ? String(mods.length) : `${onOf(mods)} of ${mods.length} on` })) : null,
      ...shown.map(chatRow),
      more > 0 || showAll.has(a.id) && list.length > 5 ? el('button', { class: 'row convo more', type: 'button', 'data-id': a.id, 'data-key': `${a.id}|more`, onclick: () => { showAll.has(a.id) ? showAll.delete(a.id) : showAll.add(a.id); renderSide(); } },
        el('span', { class: 'name', text: more > 0 ? `Show ${more} more` : 'Show fewer' })) : null))];
  };
  // Working now: every request in flight, to watch or open.
  const runRow = r => {
    const a = appById(r.app), name = r.site ? `${r.site}${r.panel ? ' · BeeDazzle panel' : ''}` : a?.name || 'An app';
    return el('button', { class: 'row run', type: 'button', 'data-id': r.app, 'aria-current': 'false', title: `${name}: ${r.text}`, onclick: () => pick(r.app, r.chat) },
      a ? appIcon(a) : el('span', { class: 'row-icon' }), el('span', { class: 'name', text: name }), el('time', { class: 'run-time', 'data-since': String(r.since) }), el('span', { class: 'spin', 'aria-hidden': 'true' }));
  };
  const ready = state.apps.filter(a => a.group === 'ready' && match(a));
  const web = state.apps.filter(a => a.group === 'web' && match(a));
  const other = state.apps.filter(a => a.group === 'other' && match(a));
  const groups = [];
  if (runs().length && !q) groups.push(el('div', { class: 'group' }, el('div', { class: 'group-title', text: `Working now (${runs().length})` }), ...runs().map(runRow)));
  if (ready.length) groups.push(el('div', { class: 'group' }, el('div', { class: 'group-title', text: 'Apps you can change' }), ...ready.flatMap(row)));
  if (web.length) groups.push(el('div', { class: 'group' }, el('div', { class: 'group-title', text: 'Websites' }), ...web.flatMap(row)));
  if (other.length) {
    const open = !!q || otherOpen || other.some(a => a.id === current);
    groups.push(el('div', { class: 'group' },
      el('button', { class: 'group-title', type: 'button', 'aria-expanded': String(open), 'aria-controls': 'other-apps', onclick: () => { otherOpen = !open; renderSide(); } },
        document.createTextNode(`Other apps (${other.length})`), svg(ICONS.chevron)),
      el('div', { id: 'other-apps', class: 'fold' + (open ? '' : ' closed'), inert: !open },
        el('div', {}, el('p', { class: 'group-hint', text: 'Not built on web technology, so BeeDazzle can’t change them yet.' }), ...other.flatMap(row)))));
  }
  if (!groups.length) groups.push(el('p', { class: 'group-hint', text: `No app called “${$('find').value.trim()}”. Try Another app.` }));
  const apps = $('apps'), scroll = apps.scrollTop;
  glide(apps);
  fill(apps, ...groups);
  apps.scrollTop = scroll;
  toggled = null;
  if (focused) apps.querySelector(`.row[data-key="${CSS.escape(focused)}"]`)?.focus();
}
// Opening slides an app's chats down; closing slides the open list up first, then redraws.
function toggleChats(id) {
  if (!opened.has(id)) { opened.add(id); saveOpened(); toggled = id; return renderSide(); }
  opened.delete(id); saveOpened();
  const list = $('apps').querySelector(`.convos[data-app="${CSS.escape(id)}"]`);
  if (!list || calm()) return renderSide();
  list.classList.remove('opening'); list.classList.add('closing'); list.inert = true;
  list.previousElementSibling?.querySelector('.row')?.setAttribute('aria-expanded', 'false');
  folding = Date.now() + 190;
  setTimeout(() => { folding = 0; renderSide(); }, 190);
}
// A new chat for the app (an empty one is reused), opened at once.
async function startChat(id) {
  if (dict.on) finishDictation();
  saveDraft();
  let chat;
  try { chat = (await command('new-chat', { app: id, page: pageId })).value.chat; } catch (e) { return showError(e.message); }
  made.add(chat); viewed = `${id}|${chat}`; viewedAt = Date.now();
  pick(id, chat);
}
// Delete asks once more on the button itself: a second click within a few seconds deletes.
function deleteChat(button, id, chat) {
  if (!button.classList.contains('confirm')) {
    button.classList.add('confirm'); button.title = 'Click again to delete';
    button.replaceChildren(el('span', { text: 'Delete' }));
    setTimeout(() => { if (button.isConnected) { sideKey = ''; renderSide(); } }, 3000);
    return;
  }
  if (picks[id] === chat) { delete picks[id]; savePicks(); }
  made.delete(chat);
  act('delete-chat', { app: id, chat });
}

function pick(id, chat) {
  if (dict.on) finishDictation();
  saveDraft();
  closeMenus();
  if (chat) { picks[id] = chat; savePicks(); }
  if ((chatsOf(id).length || chat) && !opened.has(id)) { opened.add(id); saveOpened(); toggled = id; }
  current = id; setView('chat');
  localStorage.setItem('bd-app', id);
  showSection('chat');
  threadKey = '';
  render(state);
  $('prompt').value = draft(id).text; grow(); renderFiles(); syncSend();
  if (!$('prompt').disabled) $('prompt').focus();
}
function saveDraft() { if (current) draft(current).text = $('prompt').value; }

// The app the conversation is about.
function renderChat(first) {
  showSection('chat');
  const another = current === ANOTHER, app = another ? null : appById(current);
  const name = another ? 'Another app' : app.name;
  $('head-icon').replaceWith(Object.assign(appIcon(app, 'large'), { id: 'head-icon' }));
  $('head-name').textContent = name;
  // What this chat's requests would have cost at API prices, after the app's state.
  const spent = chatSpend(state.messages?.[chatOf(current)] || []);
  $('head-note').textContent = [another ? 'Name an app and say what should change' : headNote(app), spent.tokens ? `${costShort(spent)} in this chat` : ''].filter(Boolean).join(' · ');
  $('head-note').title = spent.tokens ? `This chat’s requests would have cost ${costText(spent)}. You pay through your subscription.` : '';
  renderHeadActions(app);
  renderThread(app, another);
  renderComposer(app, another);
  if (first) { $('prompt').value = draft(current).text; grow(); renderFiles(); syncSend(); }
}

// An app BeeDazzle starts itself is restarted once; a native one (Windows) is joined while it runs.
const turnOn = app => app.native ? `Turn on for ${app.name}` : `Restart ${app.name}`;
function headNote(app) {
  if (app.group === 'other') return 'Can’t be changed yet';
  if (app.group === 'web') return state.browserConnected ? 'Changes the tab you have open in Chrome' : 'Chrome isn’t connected';
  const saved = app.changes ? `${app.changes} ${app.changes === 1 ? 'change' : 'changes'} saved` : '';
  return [app.note, saved].filter(Boolean).join(', ');
}

function renderHeadActions(app) {
  const id = app?.id || ANOTHER, said = (state.messages?.[chatOf(id)] || []).length > 0;
  keyed($('head-actions'), [id, app?.name, app?.group, app?.state, app?.changes, !!app?.native, !!app?.download, said, !!runFor(id), hasFeatured(id)], () => headActions(app, id, said));
}
function headActions(app, id, said) {
  const actions = [];
  const menu = $('app-menu');
  glide(menu);
  if (hasFeatured(id) && app?.state === 'ready') actions.push(el('button', { class: 'button small', type: 'button', onclick: () => openHome(id) },
    svg(ICONS.toggles), document.createTextNode('Built-in mods')));
  if (app && app.group === 'ready') {
    const empty = !said;
    if (app.state === 'enable' && !empty) actions.push(el('button', { class: 'button small primary', type: 'button', text: turnOn(app), disabled: !!runFor(app.id), onclick: () => act('enable-app', { app: app.id }) }));
    if (app.state === 'closed' && !empty) actions.push(el('button', { class: 'button small', type: 'button', text: `Open ${app.name}`, onclick: () => act('open-app', { app: app.id }) }));
    if (app.state === 'missing' && app.download) actions.push(el('button', { class: 'button small', type: 'button', text: `Get ${app.name}`, onclick: () => act('open-link', { link: app.id }) }));
    if (app.changes) actions.push(el('button', { class: 'button small quiet', type: 'button', disabled: !!runFor(app.id), onclick: () => act('undo', { app: app.id }) }, svg(ICONS.undo), document.createTextNode('Undo')));
    if (['ready', 'closed', 'connecting'].includes(app.state)) {
      const item = (icon, text, onclick, extra = {}) => el('button', { class: 'menu-item', type: 'button', role: 'menuitem', ...extra, onclick: () => { menu.hidePopover(); onclick(); } }, svg(icon), document.createTextNode(text));
      fill(menu, ...[
        app.state !== 'closed' && item(ICONS.open, `Show ${app.name}`, () => act('open-app', { app: app.id })),
        item(ICONS.plug, 'Reconnect', () => act('enable-app', { app: app.id })),
        item(ICONS.hub, `Browse mods for ${app.name}`, () => act('hub-browse', { app: app.id })),
        el('hr'),
        item(ICONS.restore, `Restore ${app.name}’s original look`, () => act('reset', { app: app.id }), { disabled: !app.changes }),
        item(ICONS.off, `Turn off changes in ${app.name}`, () => act('disable-app', { app: app.id }), { class: 'menu-item danger' }),
      ].filter(Boolean));
      actions.push(el('button', { class: 'icon-button', type: 'button', 'aria-label': `More for ${app.name}`, 'aria-haspopup': 'menu', popovertarget: 'app-menu' }, svg(ICONS.more)));
    }
  }
  if (app && app.group === 'web' && app.changes) actions.push(el('button', { class: 'button small quiet', type: 'button', onclick: () => act('undo', { app: app.id }) }, svg(ICONS.undo), document.createTextNode('Undo')));
  // A new chat about this app, once the open one has something in it.
  if ((!app || app.group !== 'other') && said) actions.unshift(el('button', { class: 'icon-button', type: 'button', 'aria-label': 'New chat', title: 'New chat', onclick: () => startChat(id) }, svg(ICONS.compose)));
  $('head-actions').replaceChildren(...actions);
  const more = $('head-actions').querySelector('[popovertarget]');
  menu.onbeforetoggle = e => {
    more?.setAttribute('aria-expanded', String(e.newState === 'open'));
    if (e.newState !== 'open' || !more) return;
    const r = more.getBoundingClientRect();
    menu.style.top = `${r.bottom + 6}px`; menu.style.left = `${Math.max(8, r.right - 250)}px`; menu.style.width = '250px';
  };
}

// ---------- thread ----------
let threadKey = '';
const seen = new Set();
// ---------- what the agent did ----------
// A request's trace: a line ("Codex worked for 21s · 6 steps") that opens into each step in plain
// words; a step with details (the code it ran, the change it saved, what went wrong) opens too.
// Which ones are open survives re-renders.
const openTraces = new Set(), closedTraces = new Set(), openSteps = new Set();
const fmtSpan = ms => ms < 100 ? '' : ms < 10000 ? `${(ms / 1000).toFixed(1)}s` : ms < 60000 ? `${Math.round(ms / 1000)}s` : `${Math.floor(ms / 60000)}m ${Math.round(ms % 60000 / 1000)}s`;
const fmtSeconds = s => s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
// API-equivalent cost: what a request would have cost at API prices (people pay by subscription). A model
// whose price BeeDazzle doesn't know shows its tokens only.
const fmtTokens = n => n < 1000 ? String(n) : n < 9950 ? `${(n / 1000).toFixed(1)}k` : n < 1e6 ? `${Math.round(n / 1000)}k` : `${(n / 1e6).toFixed(1)}M`;
const fmtUsd = u => `$${u < .1 ? u.toFixed(3) : u.toFixed(2)}`;
const priced = u => Number.isFinite(u?.usd);
const costText = u => !u?.tokens ? '' : priced(u) ? `≈ ${fmtUsd(u.usd)} at API prices · ${fmtTokens(u.tokens)} tokens` : `${fmtTokens(u.tokens)} tokens`;
const costShort = u => !u?.tokens ? '' : priced(u) ? `≈ ${fmtUsd(u.usd)}` : `${fmtTokens(u.tokens)} tokens`;
function chatSpend(messages) {
  const used = messages.filter(m => m.role === 'work' && m.usage?.tokens).map(m => m.usage);
  return { tokens: used.reduce((a, u) => a + u.tokens, 0), ...(used.length && used.every(priced) ? { usd: used.reduce((a, u) => a + u.usd, 0) } : {}) };
}
const onOf = mods => mods.filter(m => modOn(m)).length;

// Pictures (screenshots the agent took, images you sent) come from /api/media with the session header,
// so they are shown from blob: URLs, fetched once each.
const mediaUrls = new Map();
function mediaUrl(name) {
  if (!mediaUrls.has(name)) {
    const p = fetch(`/api/media?name=${encodeURIComponent(name)}`, { headers: { 'x-beedazzle-session': session } })
      .then(r => r.ok ? r.blob() : Promise.reject(new Error('This picture is no longer kept.'))).then(b => (p.url = URL.createObjectURL(b)));
    p.catch(() => {}); mediaUrls.set(name, p);
  }
  return mediaUrls.get(name);
}
function mediaImg(name, alt = '') {
  const img = el('img', { alt, decoding: 'async', draggable: 'false' }), p = mediaUrl(name);
  if (p.url) img.src = p.url; else p.then(u => { img.src = u; }, () => img.parentElement?.classList.add('gone'));
  return img;
}
// The screenshot viewer: full size, with arrows through every picture of the run (or message).
const viewer = { list: [], at: 0 };
function openViewer(list, at) {
  Object.assign(viewer, { list, at });
  paintViewer();
  if (!$('viewer').open) $('viewer').showModal();
}
function paintViewer() {
  const { list, at } = viewer, item = list[at];
  if (!item) return;
  const img = $('viewer-img'), p = mediaUrl(item.name);
  img.removeAttribute('src'); img.alt = item.caption || 'Screenshot';
  if (p.url) img.src = p.url; else p.then(u => { if (viewer.list[viewer.at] === item) img.src = u; }, () => {});
  $('viewer-caption').textContent = item.caption || '';
  $('viewer-count').textContent = list.length > 1 ? `${at + 1} of ${list.length}` : '';
  $('viewer-prev').hidden = $('viewer-next').hidden = list.length < 2;
  $('viewer-prev').disabled = at === 0; $('viewer-next').disabled = at === list.length - 1;
}
const stepViewer = d => { const n = viewer.at + d; if (n >= 0 && n < viewer.list.length) { viewer.at = n; paintViewer(); } };

// Code in a step, lightly coloured: comments, strings, numbers and colours, and keywords. Built from
// text nodes, never as HTML: it is whatever the agent ran.
const KEYWORDS = new Set('const let var function return if else for of in while do new await async true false null undefined this typeof instanceof class try catch finally throw break continue switch case default import export from important'.split(' '));
const TOKEN = /(\/\*[\s\S]*?\*\/|\/\/[^\n]*)|("(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`)|(#[0-9a-fA-F]{3,8}\b|\b\d+(?:\.\d+)?(?:px|em|rem|%|ms|s|vh|vw|deg)?\b)|([A-Za-z_$][\w$]*)/g;
function highlight(text) {
  const out = []; let at = 0;
  for (const m of text.matchAll(TOKEN)) {
    if (m[4] && !KEYWORDS.has(m[4])) continue;
    if (m.index > at) out.push(document.createTextNode(text.slice(at, m.index)));
    out.push(el('span', { class: m[1] ? 'tk-c' : m[2] ? 'tk-s' : m[3] ? 'tk-n' : 'tk-k', text: m[0] }));
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push(document.createTextNode(text.slice(at)));
  return out;
}
// A labelled block in an open step (the code it ran, what it was given, what came back), with Copy.
function ioBlock(label, text, { code = false, cls = '' } = {}) {
  const button = el('button', { class: 'copy', type: 'button', 'aria-label': `Copy ${label.toLowerCase()}`, title: 'Copy', onclick: async () => {
    try { await navigator.clipboard.writeText(text); button.classList.add('done'); button.replaceChildren(svg(ICONS.check), document.createTextNode('Copied')); }
    catch { button.replaceChildren(svg(ICONS.close), document.createTextNode('Blocked')); }
    setTimeout(() => { button.classList.remove('done'); button.replaceChildren(svg(ICONS.copy)); }, 1400);
  } }, svg(ICONS.copy));
  return el('div', { class: `io ${cls}`.trim() }, el('div', { class: 'io-head' }, el('span', { text: label }), button),
    el('pre', {}, el('code', {}, ...(code ? highlight(text) : [document.createTextNode(text)]))));
}
const shotsOf = steps => steps.flatMap(st => (st.shots || []).map(name => ({ name, caption: st.what })));
function shotStrip(shots, all) {
  return el('div', { class: 'shots' }, ...shots.map(name => {
    const at = all.findIndex(x => x.name === name), caption = all[at]?.caption || 'Screenshot';
    return el('button', { class: 'shot', type: 'button', title: 'Open the screenshot', 'aria-label': `Open the screenshot: ${caption}`, onclick: () => openViewer(all, Math.max(0, at)) }, mediaImg(name));
  }));
}
function handoffText(h) {
  const how = [h.model, h.effort && `${h.effort.toLowerCase()} thinking`].filter(Boolean).join(', ');
  return `Sent your request to ${h.agent}${how ? ` (${how})` : ''}`;
}
function handoffDetail(h, appName) {
  return `Along with your message, BeeDazzle told ${h.agent} which app to change (${appName || 'this one'}), your last few requests here${h.files ? `, the ${h.files === 1 ? 'file' : `${h.files} files`} you attached` : ''}, and its rules: change only this app, keep your changes undoable, and never send messages or edit your documents.`;
}
// One step of the work. A tool call: what it did (while it runs, what it is doing, with its own clock
// and the first line of the code it runs), how long it took, and opened, what it was given and what
// came back or went wrong. What the agent said between steps is a plain line; its thinking a quieter one.
const peek = text => (String(text).split('\n').map(l => l.trim()).find(Boolean) || '').slice(0, 160);
function traceStep(key, i, { what, detail, about, note, error, ok, ms, at, result, tool, input, shots }, all = []) {
  const id = `${key}:${i}`, open = openSteps.has(id);
  const toggle = li => e => {
    const on = !openSteps.has(id); on ? openSteps.add(id) : openSteps.delete(id);
    li.classList.toggle('open', on); e.currentTarget.setAttribute('aria-expanded', String(on));
  };
  if (note) {
    if (note === 'think') what = what.replace(/\n\s*\n/g, '\n');
    const long = what.length > 180 || what.split('\n').length > 3;
    const li = el('li', { class: `step said ${note}` + (open ? ' open' : '') });
    li.append(el(long ? 'button' : 'p', { class: 'said-text', text: what, ...(long ? { type: 'button', 'aria-expanded': String(open), title: 'Show all', onclick: toggle(li) } : {}), ...(note === 'think' ? { 'aria-label': `Thinking: ${what}` } : {}) }));
    return li;
  }
  const running = ok === null, more = !!(detail || about || result || input || (error && tool));
  const icon = ok === false ? svg(ICONS.close, 'state') : running ? el('span', { class: 'state spin', 'aria-hidden': 'true' }) : svg(ICONS.check, 'state');
  const clock = running && at ? el('time', { class: 'ms', 'data-since': String(at), 'data-span': '' }) : ms ? el('span', { class: 'ms', text: fmtSpan(ms) }) : null;
  const head = [icon, el('span', { class: 'what', text: what }), tool ? el('code', { class: 'tool-name', text: tool }) : null, clock, more ? svg(ICONS.chevron, 'chev') : null];
  const li = el('li', { class: 'step' + (ok === false ? ' failed' : running ? ' running' : '') + (open ? ' open' : ''), ...(more ? { 'data-step': id } : {}) });
  // Opened: the code it ran (coloured), the rest of what it was given, then what came back or went wrong.
  const code = /^(\s*[.#@:\[*a-z-][^\n]*\{|\s*(const|let|var|function|document|return|await|\(|\/\/|\/\*|[a-z_$][\w$]*\s*\())/im.test(detail || '');
  const body = more ? el('div', { class: 'step-body' }, ...[
    detail ? ioBlock(code ? 'Code' : 'Details', detail, { code }) : null,
    input ? ioBlock('Input', input, { code: true }) : null,
    result ? ioBlock('Output', result) : null,
    error && tool ? ioBlock('Error', error, { cls: 'bad' }) : null,
    about ? el('p', { class: 'step-note', text: about }) : null].filter(Boolean)) : null;
  li.append(...[more ? el('button', { class: 'step-head', type: 'button', 'aria-expanded': String(open), onclick: toggle(li) }, ...head) : el('div', { class: 'step-head' }, ...head),
    running && detail && peek(detail) ? el('code', { class: 'step-peek', text: peek(detail) }) : null,
    error ? el('p', { class: 'step-error', text: `Didn’t work: ${error}` }) : null,
    shots?.length ? shotStrip(shots, all) : null,
    body].filter(Boolean));
  return li;
}
function trace(key, { handoff, steps = [], seconds, live, since, appName, usage }) {
  const open = live ? !closedTraces.has(key) : openTraces.has(key);
  const n = steps.filter(st => !st.note).length, who = handoff?.agent || 'The agent';
  const title = live ? `${who} is working` : `${who} worked for ${fmtSeconds(seconds || 0)}`;
  const box = el('div', { class: 'trace' + (open ? ' open' : '') + (live ? ' live' : '') });
  const all = shotsOf(steps);
  const list = el('ol', { class: 'trace-steps' },
    handoff ? traceStep(key, 'h', { what: handoffText(handoff), about: handoffDetail(handoff, appName), ok: true }) : null,
    ...steps.map((st, i) => traceStep(key, i, st, all)));
  // Over the steps: what it would have cost, and one control to open or close every step.
  const expandable = () => [...list.querySelectorAll('li[data-step]')];
  const allOpen = () => expandable().every(li => li.classList.contains('open'));
  const expand = expandable().length > 1 ? el('button', { class: 'trace-expand', type: 'button', onclick: e => {
    const on = !allOpen();
    for (const li of expandable()) { on ? openSteps.add(li.dataset.step) : openSteps.delete(li.dataset.step); li.classList.toggle('open', on); li.querySelector('.step-head')?.setAttribute('aria-expanded', String(on)); }
    e.currentTarget.replaceChildren(svg(on ? ICONS.collapse : ICONS.expand), document.createTextNode(on ? 'Collapse all' : 'Expand all'));
  } }, svg(allOpen() ? ICONS.collapse : ICONS.expand), document.createTextNode(allOpen() ? 'Collapse all' : 'Expand all')) : null;
  const how = handoff ? [handoff.model, handoff.effort && `${handoff.effort.toLowerCase()} thinking`].filter(Boolean).join(', ') : '';
  const tools = usage?.tokens || expand ? el('div', { class: 'trace-tools' }, el('span', { class: 'cost', text: costText(usage), title: usage?.tokens ? (priced(usage) ? 'What this request would have cost on the API. You pay through your subscription.' : 'BeeDazzle doesn’t know this model’s API price, so it shows tokens only.') : '' }), expand) : null;
  // The whole line on hover, for when the column is too narrow to show all of it.
  const whole = [title, n && `${n} step${n === 1 ? '' : 's'}`, how, usage?.tokens && costShort(usage)].filter(Boolean).join(' · ');
  box.append(el('button', { class: 'trace-head', type: 'button', title: whole, 'aria-expanded': String(open), onclick: e => {
    const on = !box.classList.contains('open');
    if (live) on ? closedTraces.delete(key) : closedTraces.add(key); else on ? openTraces.add(key) : openTraces.delete(key);
    box.classList.toggle('open', on); e.currentTarget.setAttribute('aria-expanded', String(on));
  } }, el('span', { class: 'title', text: title }), live && since ? el('time', { class: 'count', 'data-since': String(since), 'data-span': '' }) : null,
    n ? el('span', { class: 'count', text: `${n} step${n === 1 ? '' : 's'}` }) : null, how ? el('span', { class: 'count model', text: how }) : null,
    usage?.tokens ? el('span', { class: 'count', text: costShort(usage) }) : null, svg(ICONS.chevron, 'chev')), tools, list);
  return box;
}
// The request working in the chat on screen: this window's (in the chat it was sent from), or else
// one from elsewhere, like a Chrome panel chat on the Websites row.
function runHere() {
  const own = ownRun(current);
  if (own) return !own.chat || own.chat === chatOf(current) ? own : null;
  return runFor(current);
}
function renderThread(app, another) {
  const thread = $('thread');
  const chatId = chatOf(current), loading = !!chatId && !state.messages?.[chatId];
  const chat = state.messages?.[chatId] || [];
  const run = runHere();
  const key = JSON.stringify([current, chatId, loading, app?.state, app?.changes, state.browserConnected, state.lastChange?.[current], chat.map(m => [m.id, m.undone]), (state.mods?.[current] || []).map(m => [m.id, modOn(m)])]);
  if (key !== threadKey) {
    const fresh = !threadKey.startsWith(JSON.stringify([current, chatId]).slice(0, -1) + ',');
    threadKey = key;
    const near = thread.scrollHeight - thread.scrollTop - thread.clientHeight < 120;
    const lastChange = chat.find(m => m.id === state.lastChange?.[current]);
    const items = chat.length ? (boxMode ? lastExchange(chat) : chat).map(m => { const node = message(m, app, m === lastChange); if (!fresh && !seen.has(m.id)) node.classList.add('enter'); seen.add(m.id); return node; }) : loading ? [] : [welcome(app, another)];
    thread.replaceChildren(el('div', { class: 'column' }, ...items, el('div', { id: 'working', class: 'working', hidden: true })));
    if (near || fresh || !chat.length) thread.scrollTop = thread.scrollHeight;
  }
  const working = $('working');
  working.hidden = !run;
  if (!run) { working.replaceChildren(); return; }
  // While it works: every step so far (open unless closed), the one running now with its own clock,
  // then the bee: working, or thinking and how long since its last step finished.
  const { text = '', steps = [], handoff, usage } = run;
  const running = steps.some(st => !st.note && st.ok === null), last = steps.findLast(st => !st.note), now = steps.findLast(st => !st.note && st.ok === null);
  const connected = steps.length || /^(Agent connected|Waiting for the agent|Change saved|Agent is handling)/.test(text);
  const live = running ? 'Working' : connected ? 'Thinking' : handoff ? `Starting ${handoff.agent}` : 'Starting';
  const lastEnd = !running && last?.at ? last.at + (last.ms || 0) : 0;
  const stepsKey = JSON.stringify([live, steps, handoff, lastEnd, usage]);
  if (working.dataset.key !== stepsKey) {
    const atBottom = thread.scrollHeight - thread.scrollTop - thread.clientHeight < 120 || !working.dataset.key;
    working.dataset.key = stepsKey;
    working.replaceChildren(
      trace(`live:${run.since}`, { handoff, steps, live: true, since: run.since, appName: app?.name, usage }),
      // Pinned to the bottom of the thread while it works: the step running now and its clock, or how
      // long since the last one, and the tokens so far.
      el('div', { class: 'top', role: 'status' }, el('div', { class: 'crew', role: 'img', 'aria-label': 'Working' }), el('span', { class: 'shimmer', text: live }),
        now ? el('span', { class: 'now', text: now.what }) : null,
        now?.at ? el('time', { 'data-since': String(now.at), 'data-span': '' }) : lastEnd ? el('time', { 'data-ago': String(lastEnd) }) : running ? null : el('time', { 'data-since': String(run.since) }),
        usage?.tokens ? el('span', { class: 'spent', text: costShort(usage), title: costText(usage) }) : null));
    if (atBottom) thread.scrollTop = thread.scrollHeight;
  }
  tick();
}
// Live clocks: how long a run or a step has been going, and how long since the last step finished.
function tick() {
  for (const t of document.querySelectorAll('[data-ago-at]')) { const text = ago(Number(t.dataset.agoAt)); if (t.textContent !== text) t.textContent = text; }
  for (const t of document.querySelectorAll('[data-saved-at]')) { const text = savedAgo(Number(t.dataset.savedAt)); if (t.textContent !== text) t.textContent = text; }
  const secs = t => Math.max(0, Math.round((Date.now() - Number(t)) / 1000));
  for (const t of document.querySelectorAll('time[data-since]')) t.textContent = 'span' in t.dataset ? fmtSeconds(secs(t.dataset.since)) : fmtElapsed(secs(t.dataset.since));
  for (const t of document.querySelectorAll('#working time[data-ago]')) t.textContent = `last step ${fmtSeconds(secs(t.dataset.ago))} ago`;
}
setInterval(tick, 1000);

function fileChip(name, remove, thumb) {
  return el('span', { class: 'file' + (thumb ? ' pic' : '') + (remove?.loading ? ' loading' : '') }, thumb ? el('img', { src: thumb, alt: '' }) : svg(ICONS.file), el('span', { text: name }),
    remove ? el('button', { type: 'button', 'aria-label': `Remove ${name}`, onclick: remove.onclick }, svg(ICONS.close)) : null);
}
// Pictures you sent show as pictures (and open full size); other files as their names.
function sentFiles(files) {
  const pics = files.filter(f => f && typeof f === 'object' && f.media).map(f => ({ name: f.media, caption: f.name }));
  return files.map(f => typeof f === 'string' ? fileChip(f) : f?.media
    ? el('button', { class: 'sent-pic', type: 'button', title: f.name, 'aria-label': `Open ${f.name}`, onclick: () => openViewer(pics, pics.findIndex(x => x.name === f.media)) }, mediaImg(f.media, f.name))
    : fileChip(String(f?.name || 'File')));
}
// Agents answer in Markdown: [text](https://…) links and bare https addresses become links (a bare one
// shows only its site), **bold** becomes bold; everything else stays plain text.
const INLINE = /\[([^\]\n]{1,200})\]\((https:\/\/[^\s)]{1,2000})\)|(https:\/\/[^\s<>()]{1,2000}[^\s<>().,;:!?'"])|\*\*([^*\n]{1,300})\*\*/g;
function richText(text) {
  const out = []; let at = 0;
  for (const m of String(text || '').matchAll(INLINE)) {
    if (m.index > at) out.push(document.createTextNode(text.slice(at, m.index)));
    const href = m[2] || m[3];
    if (href) {
      let label = m[1];
      if (!label) { try { label = new URL(href).hostname; } catch { label = href; } }
      out.push(el('a', { href, target: '_blank', rel: 'noopener noreferrer', title: href, text: label }));
    } else out.push(el('strong', { text: m[4] }));
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push(document.createTextNode(text.slice(at)));
  return out;
}
function message(m, app, undoable) {
  if (m.role === 'you') return el('div', { class: 'msg you' }, m.files?.length ? el('div', { class: 'attached' }, ...sentFiles(m.files)) : null, el('div', { class: 'bubble', text: m.text }));
  if (m.role === 'bee' || m.role === 'error') return el('div', { class: 'msg bee' + (m.role === 'error' ? ' error' : '') }, el('img', { src: '/icon.png', alt: '' }), el('p', {}, ...richText(m.text)));
  if (m.role === 'work') return trace(m.id, { handoff: m.handoff, steps: m.steps || [], seconds: m.seconds, appName: app?.name, usage: m.usage });
  if (m.role === 'change') {
    // A change that is still saved has its switch here too, in step with the home page.
    const mod = !m.undone && m.mod && app ? (state.mods?.[app.id] || []).find(x => x.id === m.mod) : null, off = mod && !modOn(mod);
    return el('div', { class: 'change' + (m.undone ? ' undone' : '') + (off ? ' off' : '') },
      el('span', { class: 'tile' }, svg(ICONS.check)),
      el('div', { class: 'what' }, el('strong', { text: m.title }), m.undone ? el('small', { text: 'Undone' }) : off ? el('small', { text: 'Off' }) : m.detail ? el('small', { text: m.detail }) : null),
      mod ? modSwitch(app.id, mod) : null,
      undoable && app && !boxMode ? el('button', { class: 'button small quiet', type: 'button', disabled: !!runFor(app.id), onclick: () => act('undo', { app: app.id }) }, svg(ICONS.undo), document.createTextNode('Undo')) : null);
  }
  return el('p', { class: 'msg note', text: m.text });
}

function welcome(app, another) {
  if (another) return el('div', { class: 'welcome' }, appIcon(null, 'huge'),
    el('h2', { text: 'Change another app' }),
    el('p', { text: 'BeeDazzle can change apps built on web technology (Electron or Chromium), like Discord, Slack and Visual Studio Code. Name the app and say what should change; BeeDazzle finds it and checks whether it can connect.' }));
  if (app.group === 'other') return el('div', { class: 'welcome' }, appIcon(app, 'huge'),
    el('h2', { text: `BeeDazzle can’t change ${app.name} yet` }),
    el('p', { text: `${app.name} isn’t built on web technology. BeeDazzle changes apps built on Electron or Chromium, and websites in Chrome.` }));
  if (app.group === 'web' && !state.browserConnected) return el('div', { class: 'welcome' }, appIcon(app, 'huge'),
    el('h2', { text: 'Connect Chrome first' }),
    el('p', { text: 'Add the BeeDazzle extension from the Chrome Web Store with this app open. It connects by itself.' }),
    el('div', { class: 'actions' },
      el('button', { class: 'button primary', type: 'button', text: 'Add to Chrome', onclick: () => act('open-extension-store') }),
      el('button', { class: 'button', type: 'button', text: 'Show the steps', onclick: () => openSettings() })));
  const intro = {
    enable: app.native ? `BeeDazzle changes ${app.name} while it runs, without restarting it. Your saved changes come back each time it starts.`
      : state.os === 'Linux'
      ? `BeeDazzle can only change apps it started itself. Restarting closes ${app.name} and opens it again, so anything running in it stops. You only do this once: after it, ${app.name} opens ready for your changes from its menu, its dock icon or at login.`
      : `BeeDazzle can only change apps it started itself. Restarting closes ${app.name} and opens it again, so anything running in it stops. BeeDazzle never closes ${app.name} on its own: if you open it yourself later, click Restart here to bring your changes back.`,
    closed: `Open ${app.name} to change it. Your saved changes come back when it opens.`,
    missing: `BeeDazzle can’t find ${app.name} on this computer. Install it, then it shows up here.`,
    connecting: app.native ? `Connecting to ${app.name}…` : `Restarting ${app.name}…`,
  }[app.state] || (app.group === 'web' ? 'Say what should change on the page you have open. The change stays for that site until you undo it.' : 'Describe it in your own words. Changes stay until you undo them, and come back whenever the app reopens.');
  const canAsk = app.state === 'ready';
  const ideas = canAsk ? (state.suggestions?.[app.id] || []) : [];
  const next = app.group !== 'ready' ? null
    : app.state === 'enable' ? el('button', { class: 'button primary', type: 'button', text: turnOn(app), disabled: !!runFor(app.id), onclick: () => act('enable-app', { app: app.id }) })
    : app.state === 'closed' ? el('button', { class: 'button', type: 'button', text: `Open ${app.name}`, onclick: () => act('open-app', { app: app.id }) })
    : null;
  // The box has its own title ("What do you want to change?") and the app's icon in its header.
  return el('div', { class: 'welcome' }, boxMode ? null : appIcon(app, 'huge'),
    boxMode && app.state !== 'enable' ? null : el('h2', { text: app.group === 'web' ? 'What should change on this site?' : app.state === 'enable' ? (app.native ? `Turn on BeeDazzle for ${app.name}` : `Restart ${app.name} to change it`) : `What should change in ${app.name}?` }),
    el('p', { text: intro }),
    next ? el('div', { class: 'actions' }, next) : null,
    ideas.length ? el('div', { class: 'actions' }, ...ideas.map(idea => el('button', { class: 'button', type: 'button', text: idea, onclick: () => { $('prompt').value = idea; grow(); $('prompt').focus(); syncSend(); } }))) : null);
}

// ---------- composer ----------
function renderComposer(app, another) {
  const agent = agentOf(state.selectedAgent), anyReady = state.agents.some(a => a.ready);
  const usable = another || (app.group === 'ready' && app.state === 'ready') || (app.group === 'web' && state.browserConnected);
  $('composer').hidden = !another && app.group === 'other';
  const busyHere = !!ownRun(current), elsewhere = busyHere && ownRun(current).chat && ownRun(current).chat !== chatOf(current);
  let note = '';
  if (elsewhere) note = 'Working in another chat about this app';
  else if (!anyReady) note = 'Sign in to Claude Code or Codex first (Settings)';
  else if (!agent?.ready) note = `${agent?.label || 'This agent'} isn’t signed in`;
  else if (!usable && app?.state === 'enable') note = app.native ? `Turn on BeeDazzle for ${app.name} first` : `Restart ${app.name} first`;
  else if (!usable && app?.state === 'closed') note = `Open ${app.name} first`;
  $('composer-note').textContent = dict.on ? '' : note;
  const blocked = !anyReady || !agent?.ready || !usable;
  $('prompt').disabled = !usable;
  $('file-input').disabled = !usable;
  $('dictate').disabled = !usable && !dict.on;
  placeholder = another ? 'Which app, and what should change?' : app?.group === 'web' ? 'What should change on this page?' : `What should change in ${app?.name}?`;
  $('stop').hidden = !busyHere;
  $('send').hidden = !!busyHere;
  $('send').dataset.blocked = blocked ? '1' : '';
  renderModels();
  renderDictate();
  syncSend();
}
let placeholder = '';
// While you dictate, Send stays live: it stops the mic, waits for the last words, then sends (Finishing…).
function syncSend() {
  const d = draft(current), b = $('send'), finishing = dict.on && !!dict.sendAfter;
  b.classList.toggle('finishing', finishing);
  b.disabled = !!b.dataset.blocked || (dict.on ? !!dict.stopping : !$('prompt').value.trim()) || d.files.some(f => f.uploading);
  b.setAttribute('aria-label', finishing ? 'Finishing dictation, then sending' : dict.on ? 'Stop dictating and send' : 'Send');
  b.title = dict.on && !finishing ? 'Stop dictating and send (Enter)' : '';
}
function submit() {
  if (!dict.on) return send();
  if ($('send').dataset.blocked || dict.sendAfter) return;
  dict.sendAfter = true;
  if (dict.stopping) syncSend(); else stopDictation();
}

// The model menu (every agent's models, grouped by agent), opening above the composer, and the
// thinking bars beside it (the levels the chosen model offers).
let modelKey = '', effortKey = '';
const selectedModelOf = agent => (agent?.models || []).find(x => x.id === (state.selectedModel?.[agent.name] || '')) || agent?.models?.[0];
function modelLabel() {
  const agent = agentOf(state.selectedAgent);
  if (!agent) return 'Choose an agent';
  const m = selectedModelOf(agent);
  return !m || !m.id ? agent.label : m.label;
}
function renderModels() {
  $('model-label').textContent = modelLabel();
  renderEffort();
  const key = JSON.stringify([state.agents, state.selectedAgent, state.selectedModel]);
  if (key === modelKey) return;
  modelKey = key;
  const menu = $('model-menu');
  glide(menu);
  const items = [];
  state.agents.forEach((a, i) => {
    if (i) items.push(el('hr'));
    items.push(el('div', { class: 'label', role: 'presentation' }, el('span', { text: a.label }), a.ready ? null : el('span', { text: a.installed ? 'Not signed in' : 'Not installed' })));
    for (const m of a.models?.length ? a.models : [{ id: '', label: a.label }]) {
      const checked = state.selectedAgent === a.name && (state.selectedModel?.[a.name] || '') === m.id;
      items.push(el('button', { class: 'menu-item', type: 'button', role: 'menuitemradio', tabindex: '-1', 'aria-checked': String(checked), disabled: !a.ready, onclick: () => chooseModel(a.name, m.id) },
        el('span', { class: 'n', text: m.label }), svg(ICONS.check, 'c')));
    }
  });
  const hadFocus = menu.contains(document.activeElement);
  fill(menu, ...items);
  if (hadFocus) (menu.querySelector('[aria-checked=true]') || menu.querySelector('.menu-item:not(:disabled)'))?.focus();
}
// Thinking: one bar per level the chosen model offers, taller for more thinking. One click picks a level;
// the name beside the bars says which, and previews the level under the pointer.
function effortLevels() {
  const agent = agentOf(state.selectedAgent), model = selectedModelOf(agent);
  const levels = agent?.ready ? model?.efforts || [] : [];
  return { levels, at: levels.findIndex(l => l.id === (state.selectedEffort?.[agent?.name] || '')) };
}
const showEffort = i => { const { levels, at } = effortLevels(); $('effort-label').textContent = levels[i ?? at]?.label || ''; };
function renderEffort() {
  const { levels, at } = effortLevels(), box = $('effort');
  box.hidden = !levels.length;
  const key = JSON.stringify([levels, at]);
  if (key === effortKey) return;
  effortKey = key;
  const hadFocus = box.contains(document.activeElement), last = Math.max(1, levels.length - 1);
  fill($('effort-bars'), ...levels.map((l, i) => el('button', {
    class: 'lvl' + (i <= at ? ' on' : ''), type: 'button', role: 'radio', 'aria-checked': String(i === at), 'aria-label': l.label,
    title: l.label, tabindex: i === Math.max(0, at) ? '0' : '-1',
    onclick: () => chooseEffort(l.id), onpointerenter: () => showEffort(i),
  }, el('i'))));
  // Set through the CSSOM: the window's CSP blocks style attributes.
  [...$('effort-bars').querySelectorAll('.lvl i')].forEach((bar, i) => bar.style.setProperty('height', `${Math.round(5 + 9 * i / last)}px`));
  showEffort();
  if (hadFocus) box.querySelector('[aria-checked=true]')?.focus();
}
$('effort-bars').addEventListener('pointerleave', () => showEffort());
$('effort-bars').addEventListener('keydown', e => {
  const step = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key];
  if (!step) return;
  e.preventDefault();
  const { levels, at } = effortLevels(), next = levels[Math.min(levels.length - 1, Math.max(0, at + step))];
  if (next && next.id !== levels[at]?.id) chooseEffort(next.id);
});
function chooseModel(name, model) {
  state.selectedAgent = name; state.selectedModel = { ...state.selectedModel, [name]: model };
  closeMenus(); renderModels(); syncSend();
  $('prompt').focus();
  act('select-agent', { name, model });
}
function chooseEffort(effort) {
  const name = state.selectedAgent;
  state.selectedEffort = { ...state.selectedEffort, [name]: effort };
  closeMenus(); renderModels();
  act('select-agent', { name, effort });
}
// Each menu: its element, its trigger, and what fills it as it opens.
const MENUS = { model: ['model-menu', 'model'], mic: ['mic-menu', 'mic-choose', () => fillMicMenu()] };
const menuItems = menu => [...menu.querySelectorAll('.menu-item:not(:disabled)')];
async function openMenu(name) {
  closeMenus();
  const [menuId, triggerId, prepare] = MENUS[name], menu = $(menuId), trigger = $(triggerId);
  if (prepare) await prepare();
  menu.hidden = false; menu.classList.add('open');
  const box = $('composer').getBoundingClientRect(), left = trigger.getBoundingClientRect().left - box.left - 4;
  menu.style.left = `${Math.max(0, Math.min(left, box.width - menu.offsetWidth - 4))}px`;
  trigger.setAttribute('aria-expanded', 'true');
  (menu.querySelector('[aria-checked=true]:not(:disabled)') || menuItems(menu)[0])?.focus({ focusVisible: true });
}
function closeMenu(name, refocus) {
  const [menuId, triggerId] = MENUS[name], menu = $(menuId);
  if (menu.hidden) return;
  menu.hidden = true; menu.classList.remove('open');
  $(triggerId).setAttribute('aria-expanded', 'false');
  if (refocus) $(triggerId).focus();
}
function closeMenus() { for (const name of Object.keys(MENUS)) closeMenu(name); }
for (const [name, [menuId, triggerId]] of Object.entries(MENUS)) {
  $(triggerId).addEventListener('click', () => $(menuId).hidden ? openMenu(name) : closeMenu(name));
  $(triggerId).addEventListener('keydown', e => { if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); openMenu(name); } });
  $(menuId).addEventListener('keydown', e => {
    const items = menuItems($(menuId)), i = items.indexOf(document.activeElement);
    const go = n => items[(n + items.length) % items.length]?.focus();
    if (e.key === 'ArrowDown') { e.preventDefault(); go(i + 1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); go(i - 1); }
    else if (e.key === 'Home') { e.preventDefault(); go(0); }
    else if (e.key === 'End') { e.preventDefault(); go(-1); }
    else if (e.key === 'Escape') { e.preventDefault(); closeMenu(name, true); }
    else if (e.key === 'Tab') closeMenu(name);
  });
}

function grow() { const t = $('prompt'); t.style.height = 'auto'; t.style.height = `${Math.min(t.scrollHeight, innerHeight * .38)}px`; }

// Removing a chip frees the file in the shell too; one still uploading is freed when it lands.
function removeFile(list, f) {
  const i = list.files.indexOf(f); if (i >= 0) list.files.splice(i, 1);
  f.removed = true; if (f.thumb) URL.revokeObjectURL(f.thumb);
  if (f.id) command('drop-upload', { id: f.id }).catch(() => {});
}
function renderFiles() {
  const list = draft(current);
  $('files').replaceChildren(...list.files.map(f => fileChip(f.name, { loading: f.uploading, onclick: () => { removeFile(list, f); renderFiles(); syncSend(); } }, f.thumb)));
}
async function attach(fileList) {
  const list = draft(current);
  for (const file of fileList) {
    if (list.files.length >= 6) { showError('Attach up to 6 files.'); break; }
    if (file.size > 10 * 1024 * 1024) { showError(`${file.name} is larger than 10 MB.`); continue; }
    const entry = { name: file.name, uploading: true, ...(/^image\/(png|jpeg|gif|webp)$/.test(file.type) ? { thumb: URL.createObjectURL(file) } : {}) }; list.files.push(entry); renderFiles(); syncSend();
    try {
      const data = await call(`/api/upload?page=${pageId}&name=${encodeURIComponent(file.name)}`, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: file });
      Object.assign(entry, { id: data.id, name: data.name, uploading: false });
      if (entry.removed) command('drop-upload', { id: data.id }).catch(() => {});
    } catch (e) { if (!entry.removed) { removeFile(list, entry); showError(e.message); } }
    if (list === draft(current)) { renderFiles(); syncSend(); }
  }
}

async function send() {
  if ($('send').disabled) return;
  const id = current, d = draft(id);
  const sent = { text: $('prompt').value, files: d.files.slice() };
  try {
    const answer = (await command('ask', { app: id, chat: chatOf(id), page: pageId, text: sent.text, uploads: sent.files.map(f => f.id), from: boxMode ? 'side bee' : 'window' })).value;
    if (current === id && $('prompt').value === sent.text) { $('prompt').value = ''; d.text = ''; grow(); }
    // A first request starts a chat: this window opens it.
    if (answer?.chat && answer.app === id && picks[id] !== answer.chat) { made.add(answer.chat); picks[id] = answer.chat; savePicks(); if (current === id) { threadKey = ''; render(state); } }
  } catch (e) { showError(e.message); }
  // The shell drops attached files once a request is sent or refused.
  for (const f of sent.files) if (f.thumb) URL.revokeObjectURL(f.thumb);
  d.files = d.files.filter(f => !sent.files.includes(f));
  if (current === id) { renderFiles(); syncSend(); }
}

// ---------- dictation ----------
// The mic records in small webm/opus pieces and posts them in order to the shell, which relays them to
// BeeDazzle's server (your account) and on to Deepgram. Transcripts come back on their own stream and
// are written into the box as you speak: settled words stay, the words still being heard follow them.
const dict = { on: false };
function renderDictate() {
  const b = $('dictate');
  b.setAttribute('aria-pressed', String(dict.on));
  b.setAttribute('aria-label', dict.on ? 'Stop dictation' : 'Dictate');
  b.title = dict.on ? 'Stop dictation (Esc)' : 'Dictate';
  b.classList.toggle('waiting', dict.on && (!dict.live || dict.stopping));
  $('composer').classList.toggle('listening', dict.on);
  $('prompt').readOnly = dict.on;
  $('prompt').placeholder = dict.on ? 'Listening…' : placeholder;
  if (dict.on) drawWave();
}
// The waveform across the tool row: a thin bar per moment, newest on the right, a dot where it's quiet.
const wave = { bars: [] };
function drawWave() {
  const c = $('wave'), dpr = devicePixelRatio || 1, w = Math.round(c.clientWidth * dpr), h = Math.round(c.clientHeight * dpr);
  if (!w || !h) return;
  if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
  const ctx = c.getContext('2d'), pitch = 5 * dpr, n = Math.floor(w / pitch), mid = h / 2, max = h - 8 * dpr;
  const bars = wave.bars.slice(-n), empty = n - bars.length;
  ctx.clearRect(0, 0, w, h);
  ctx.strokeStyle = getComputedStyle(c).color; ctx.lineWidth = 2 * dpr; ctx.lineCap = 'round';
  ctx.beginPath();
  for (let i = 0; i < n; i++) {
    const x = w - (n - i - .5) * pitch, half = Math.max(.25, (i < empty ? 0 : bars[i - empty]) * max / 2);
    ctx.moveTo(x, mid - half); ctx.lineTo(x, mid + half);
  }
  ctx.stroke();
}
// The microphone dictation uses: the system's, or one picked in the menu beside the mic.
const micId = () => localStorage.getItem('bd-mic') || '';
async function fillMicMenu() {
  let inputs = [];
  try { inputs = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audioinput' && d.deviceId && !['default', 'communications'].includes(d.deviceId)); } catch {}
  const chosen = inputs.some(d => d.deviceId === micId()) ? micId() : '', menu = $('mic-menu');
  glide(menu);
  const item = (id, label) => el('button', { class: 'menu-item', type: 'button', role: 'menuitemradio', tabindex: '-1', 'aria-checked': String(chosen === id),
    onclick: () => { if (id) localStorage.setItem('bd-mic', id); else localStorage.removeItem('bd-mic'); closeMenu('mic', true); } }, el('span', { class: 'n', text: label }), svg(ICONS.check, 'c'));
  fill(menu, el('div', { class: 'label', role: 'presentation' }, el('span', { text: 'Microphone' })), item('', 'System default'),
    ...inputs.map((d, i) => item(d.deviceId, d.label || `Microphone ${i + 1}`)),
    inputs.length && !inputs.some(d => d.label) ? el('p', { class: 'menu-hint', text: 'Their names show once you have dictated here.' }) : null);
}
async function startDictation() {
  if (dict.on) return;
  if (!state.account?.signedIn) { dictateCard = true; renderDictateCard(); return; }
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') return showError('This window can’t use a microphone.');
  // Each start is its own run: a stop or a newer start while the mic or the server is still answering wins.
  const run = {};
  Object.assign(dict, { run, on: true, live: false, stopping: false, stopSent: false, sendAfter: false, app: current, id: null, finals: '', interim: '' });
  wave.bars = [];
  const t = $('prompt'); dict.prefix = t.value.replace(/\s+$/, ''); if (dict.prefix) dict.prefix += ' ';
  renderDictate(); syncSend(); $('composer-note').textContent = '';
  let media, id;
  const ask = mic => navigator.mediaDevices.getUserMedia({ audio: { ...(mic ? { deviceId: { exact: mic } } : {}), echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  try {
    // A picked microphone that is gone falls back to the system's.
    media = await ask(micId()).catch(e => { if (!micId() || !['OverconstrainedError', 'NotFoundError'].includes(e.name)) throw e; localStorage.removeItem('bd-mic'); return ask(''); });
  } catch (e) {
    if (dict.run === run) finishDictation(e.name === 'NotAllowedError' ? 'BeeDazzle isn’t allowed to use the microphone. Allow it for this window, then try again.'
      : e.name === 'NotFoundError' ? 'No microphone found. Connect one, then try again.' : `The microphone didn’t start: ${e.message}`);
    return;
  }
  if (dict.run !== run || dict.stopping) { media.getTracks().forEach(track => track.stop()); if (dict.run === run) finishDictation(); return; }
  dict.media = media;
  try { id = (await command('dictation-start', { page: pageId, app: dict.app })).value.id; }
  catch (e) { if (dict.run === run) finishDictation(e.message); return; }
  if (dict.run !== run || dict.stopping) { command('dictation-stop', { id }).catch(() => {}); if (dict.run === run) finishDictation(); return; }
  dict.id = id;
  listen(id);
  levels();
  const type = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/webm'].find(m => MediaRecorder.isTypeSupported(m));
  const rec = new MediaRecorder(media, type ? { mimeType: type, audioBitsPerSecond: 32000 } : {});
  let seq = 0, chain = Promise.resolve();
  rec.ondataavailable = e => {
    if (!e.data.size) return;
    const n = seq++, piece = e.data;
    chain = chain.then(() => call(`/api/dictation-audio?id=${encodeURIComponent(id)}&seq=${n}`, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: piece }))
      .catch(err => { if (dict.id === id) finishDictation(err.message); });
  };
  rec.onstop = () => { chain.then(() => sendStop(id)); };
  dict.rec = rec;
  rec.start(250);
  dict.live = true;
  renderDictate();
}
function sendStop(id) { if (dict.id === id && dict.stopSent) return; if (dict.id === id) dict.stopSent = true; command('dictation-stop', { id }).catch(() => {}); }
async function listen(id) {
  let error = '';
  try {
    const response = await fetch(`/api/dictation-events?id=${encodeURIComponent(id)}`, { headers: { 'x-beedazzle-session': session } });
    if (!response.ok || !response.body) throw new Error((await response.json().catch(() => ({}))).error || 'Dictation stopped.');
    await readLines(response, m => {
      if (dict.id !== id) return false;
      if (m.type === 'Results') {
        const words = (m.transcript || '').trim();
        if (m.is_final) { if (words) dict.finals += (dict.finals ? ' ' : '') + words; dict.interim = ''; } else dict.interim = words;
        paintDictation();
      } else if (m.type === 'Error') { error = m.message || 'Dictation stopped.'; return false; }
      else if (m.type === 'Closed') return false;
    });
  } catch (e) { error = e.message; }
  if (dict.id === id) finishDictation(error);
}
function paintDictation() {
  const t = $('prompt');
  t.value = dict.prefix + [dict.finals, dict.interim].filter(Boolean).join(' ');
  grow(); t.scrollTop = t.scrollHeight;
}
// The microphone's loudness: the loudest moment of each short slice becomes the next bar.
function levels() {
  const ctx = new AudioContext(), analyser = ctx.createAnalyser();
  analyser.fftSize = 512;
  ctx.createMediaStreamSource(dict.media).connect(analyser);
  dict.ctx = ctx; ctx.resume().catch(() => {});
  const data = new Uint8Array(analyser.fftSize), every = matchMedia('(prefers-reduced-motion: reduce)').matches ? 180 : 70;
  let peak = 0, last = performance.now();
  const step = now => {
    if (!dict.on || dict.ctx !== ctx) return;
    analyser.getByteTimeDomainData(data);
    let sum = 0; for (const v of data) { const x = (v - 128) / 128; sum += x * x; }
    peak = Math.max(peak, Math.min(1, Math.sqrt(sum / data.length) * 6));
    // One bar per slice of time, however often frames come (a busy or hidden window draws fewer).
    const slices = Math.min(40, Math.floor((now - last) / every));
    if (slices) {
      last += slices * every; if (now - last > every) last = now;
      for (let i = 0; i < slices; i++) wave.bars.push(peak < .05 ? 0 : peak);
      peak = 0;
      if (wave.bars.length > 600) wave.bars.splice(0, wave.bars.length - 400);
      drawWave();
    }
    dict.raf = requestAnimationFrame(step);
  };
  dict.raf = requestAnimationFrame(step);
}
// Stop listening: the last piece is sent, the server settles the last words, then it closes.
function stopDictation() {
  if (!dict.on || dict.stopping) return;
  dict.stopping = true;
  if (dict.rec && dict.rec.state !== 'inactive') dict.rec.stop(); else if (dict.id) sendStop(dict.id);
  dict.media?.getTracks().forEach(t => t.stop());
  renderDictate(); syncSend();
  dict.timer = setTimeout(() => finishDictation(), 5000);
  if (!dict.id) finishDictation();
}
function finishDictation(error) {
  if (!dict.on) { if (error) showError(error); return; }
  clearTimeout(dict.timer); cancelAnimationFrame(dict.raf);
  if (dict.rec && dict.rec.state !== 'inactive') { dict.rec.onstop = null; dict.rec.stop(); }
  if (dict.id) sendStop(dict.id);
  dict.media?.getTracks().forEach(t => t.stop());
  dict.ctx?.close().catch(() => {});
  if (dict.interim) { dict.finals += (dict.finals ? ' ' : '') + dict.interim; dict.interim = ''; }
  const sameApp = dict.app === current;
  if (sameApp) paintDictation();
  const text = dict.prefix + dict.finals, sendNow = dict.sendAfter && !error && sameApp && view === 'chat';
  draft(dict.app).text = sameApp ? $('prompt').value : text;
  Object.assign(dict, { run: null, on: false, live: false, stopping: false, sendAfter: false, rec: null, media: null, ctx: null, id: null });
  renderDictate();
  if (state && view === 'chat') renderComposer(appById(current), current === ANOTHER);
  if (error) showError(error);
  if (sendNow) return send();
  if (sameApp && !$('prompt').disabled) { const t = $('prompt'); t.focus(); t.setSelectionRange(t.value.length, t.value.length); }
}

// Dictation needs your BeeDazzle account: this card signs this computer in.
let dictateCard = false;
function renderDictateCard() {
  const card = $('dictate-card');
  const account = state?.account || {};
  if (account.signedIn && dictateCard && !account.linking) { dictateCard = false; $('dictate').focus(); }
  const wasHidden = card.hidden;
  card.hidden = !dictateCard || view !== 'chat';
  if (card.hidden) return;
  if (wasHidden) card.style.right = `${Math.max(0, $('composer').getBoundingClientRect().right - $('dictate').getBoundingClientRect().right - 6)}px`;
  const key = JSON.stringify(account);
  if (card.dataset.key === key) return;
  card.dataset.key = key;
  const actions = [];
  if (account.linking) {
    $('dictate-title').textContent = 'Approve this computer';
    $('dictate-text').replaceChildren(document.createTextNode('Your browser opened beedazzle.app. Sign in there, then approve it if it shows this code:'), el('span', { class: 'code', text: account.linking.code }));
    actions.push(el('button', { class: 'button small quiet', type: 'button', text: 'Cancel', onclick: () => act('account-cancel') }),
      el('button', { class: 'button small', type: 'button', text: 'Open the page again', onclick: () => act('account-open') }));
  } else {
    $('dictate-title').textContent = 'Dictate with your voice';
    $('dictate-text').textContent = account.message || 'Speak and your words appear here as you talk. Dictation runs through your BeeDazzle account, so sign this computer in once.';
    actions.push(el('button', { class: 'button small quiet', type: 'button', text: 'Not now', onclick: () => { dictateCard = false; renderDictateCard(); } }),
      el('button', { class: 'button small primary', type: 'button', text: 'Sign in', onclick: () => act('account-link') }));
  }
  $('dictate-actions').replaceChildren(...actions);
}

// ---------- home: every saved change, with its switch ----------
// A switch flips at once; the change is applied in the app (or kept for when it opens) and the state
// that comes back agrees. Until it does, the window shows what you chose.
const pendingMods = new Map(); // mod id -> on
const modOn = m => pendingMods.has(m.id) ? pendingMods.get(m.id) : m.enabled !== false;
async function setMod(app, mod, on) {
  if (receipt?.app === app && receipt.key === mod.featuredKey) receipt = null;
  pendingMods.set(mod.id, on); repaint();
  try { await command('toggle-mod', { app, id: mod.id, on }); }
  catch (e) { showError(e.message); }
  pendingMods.delete(mod.id); repaint();
}
// Redraws whatever on screen shows switches: the home page, or the chat's change cards.
function repaint() { if (!state) return; homeKey = ''; threadKey = ''; sideKey = ''; render(state); }
function modSwitch(app, mod, label = mod.name) {
  const input = el('input', { type: 'checkbox', role: 'switch', checked: modOn(mod), 'aria-label': `${label}: ${modOn(mod) ? 'on' : 'off'}`, disabled: pendingMods.has(mod.id), onchange: e => setMod(app, mod, e.target.checked) });
  return el('label', { class: 'switch mod-switch', title: modOn(mod) ? 'On: click to turn it off' : 'Off: click to turn it on' }, input, el('span', { class: 'track' }));
}
// Delete asks once more on the button itself, like a chat's.
function deleteMod(button, app, mod) {
  if (!button.classList.contains('confirm')) {
    button.classList.add('confirm'); button.title = 'Click again to delete'; button.setAttribute('aria-label', `Click again to delete “${mod.name}”`);
    button.replaceChildren(el('span', { text: 'Delete' }));
    setTimeout(() => { if (button.isConnected && button.classList.contains('confirm')) { homeKey = ''; renderHome(); } }, 3000);
    return;
  }
  button.disabled = true;
  act('delete-mod', { app, id: mod.id });
}
const savedAgo = t => !t ? '' : Date.now() - t < 60e3 ? 'Saved just now' : `Saved ${ago(t)}${/^\d+[mhd]$/.test(ago(t)) ? ' ago' : ''}`;
function openHome(app = '') {
  if (dict.on) finishDictation();
  saveDraft(); closeMenus(); dictateCard = false;
  setView('home', app);
  receipt = null;
  if (app && !opened.has(app)) { opened.add(app); saveOpened(); toggled = app; }
  homeKey = '';
  render(state); $('home-body').scrollTop = 0;
}

// One button adds one built-in mod, to exactly one destination. The shell sends
// metadata only. The site changes keep their switches in Chrome.
const hasFeatured = id => state.featured?.some(f => id === 'web' || f.targets.includes(id));
let featuredMode = 'desktop';
const adding = new Map();
let receipt = null;
async function addFeatured(f, app) {
  if (adding.has(app.id)) return;
  adding.set(app.id, f.key);
  receipt = null;
  repaint();
  try {
    const { value } = await command('featured-install', { app: app.id, key: f.key });
    const action = { 'already-on': 'is already on', enabled: 'is back on', added: 'was added' }[value.status];
    if (!action) throw Error('Check your changes before trying again. The app did not confirm the install.');
    const web = app.group === 'web';
    receipt = { app: app.id, key: f.key, badge: value.status === 'added' ? 'Added' : 'On', text: web
      ? `${f.name} ${action} for ${f.host}.` + (value.reload ? ' Reload the tab to see it.' : '')
      : `${f.name} ${action} for ${app.name}.` + (app.state === 'closed' ? ' It will apply when the app opens.' : '') };
  } catch (e) {
    receipt = { app: app.id, key: f.key, error: true, text: e.message };
  } finally {
    adding.delete(app.id);
    repaint();
  }
}
function featuredRow(f, app) {
  const web = app.group === 'web', pending = adding.get(app.id) === f.key;
  const saved = !web && state.mods?.[app.id]?.find(m => m.featuredKey === f.key);
  const busy = state.companion !== 'running' || adding.has(app.id) || state.adding?.includes(app.id) || !!runFor(app.id);
  const setup = app.state === 'enable', waiting = app.state === 'connecting';
  const title = waiting ? 'Connecting…' : pending ? 'Adding…' : setup ? `Set up ${app.name}`
    : web ? 'Add to Chrome' : app.state === 'closed' ? `Save for ${app.name}` : `Add to ${app.name}`;
  const result = receipt?.app === app.id && receipt.key === f.key && (web ? state.browserConnected : receipt.error || (saved && modOn(saved))) ? receipt : null;
  const manage = () => {
    const row = $('home-body').querySelector(`[data-key="${CSS.escape(app.id + '|' + saved.id)}"]`);
    row?.scrollIntoView({ block: 'center' });
    row?.querySelector('input')?.focus({ preventScroll: true });
  };
  const button = web && result && !result.error ? el('span', { class: 'feature-done' }, svg(ICONS.check), document.createTextNode(result.badge))
    : saved ? el('button', { class: 'button small quiet', type: 'button',
    'aria-label': `Manage ${f.name} in ${app.name}`, onclick: manage }, svg(ICONS.toggles), document.createTextNode('Manage'))
    : web && !state.browserConnected ? null : el('button', { class: 'button small', type: 'button',
      disabled: busy || waiting, 'aria-label': `${title} · ${f.name}${web ? ' · ' + f.host : ''}`,
      title: web ? `Open ${f.host} in Chrome first` : app.state === 'closed' ? `Apply when ${app.name} opens` : title,
      onclick: () => setup ? pick(app.id) : addFeatured(f, app) },
      !setup && !pending && !waiting ? svg(ICONS.plus) : null, document.createTextNode(title));
  return el('li', { class: 'mod featured-row', 'data-key': `builtin|${app.id}|${f.key}` },
    web ? null : appIcon(app, 'large'),
    el('div', { class: 'mod-text' }, el('strong', {}, document.createTextNode(f.name),
      el('small', { text: web ? f.host : app.name })),
    el('p', { text: saved ? (modOn(saved) ? 'On' : 'Off') + ' in Your changes' : f.description }),
    result ? el('p', { class: result.error ? 'feature-error' : 'feature-ok', role: result.error ? 'alert' : 'status', text: result.text }) : null),
    button);
}
function featuredGroup(one) {
  const entries = state.featured || [], browser = appById('web');
  if (!entries.length) return null;
  const desktop = entries.flatMap(f => f.targets.filter(id => !one || id === one.id).map(id => [f, appById(id)]));
  const web = one ? one.group === 'web' : browser && (featuredMode === 'web' || !desktop.length);
  const list = web ? entries.map(f => [f, browser]) : desktop;
  if (!list.length) return null;
  const choice = (mode, name) => el('button', { type: 'button', 'aria-pressed': String(featuredMode === mode),
    text: name, onclick: () => {
      featuredMode = mode;
      receipt = null;
      repaint();
      $('home-body').querySelector('.featured-choose [aria-pressed=true]')?.focus({ preventScroll: true });
    } });
  const picker = !one && browser && desktop.length ? el('div', { class: 'featured-choose', role: 'group', 'aria-label': 'Mod destination' },
    choice('desktop', 'Desktop'), choice('web', 'Chrome')) : null;
  const intro = web ? state.browserConnected
    ? 'Open the site in your active Chrome tab. Manage its switches in the BeeDazzle extension.'
    : 'Connect the BeeDazzle extension to use these mods on websites.'
    : 'Choose a mod for a desktop app. Its switch appears in Your changes.';
  return el('section', { class: 'mod-group featured', 'aria-label': 'Built-in mods' },
    el('header', {}, el('div', { class: 'who' }, el('h2', { text: 'Built-in mods' })), picker),
    el('div', { class: 'featured-intro' }, el('p', { text: intro }),
      web && !state.browserConnected ? el('button', { type: 'button', class: 'button small', text: 'Set up Chrome', onclick: () => {
        openSettings();
        $('ext-title').scrollIntoView({ block: 'center' });
        $('open-extension-store').focus({ preventScroll: true });
      } }) : null),
    el('ul', { class: 'mods' }, ...list.map(([f, app]) => featuredRow(f, app))));
}
// A connected private Minecraft world has two explicit local switches. It never appears as
// an attachable desktop process and cannot receive JavaScript or a replacement jar from the hub.
function minecraftGroup(mc) {
  const apply = (rule, on, target) => {
    target.disabled = true;
    const send = rule === 'preset'
      ? command('minecraft-preset', { world: mc.world })
      : command('minecraft-rule', { world: mc.world, rule, on });
    send.catch(e => {
      showError(e.message); homeKey = ''; renderHome();
    }).finally(() => {
      setTimeout(() => { if (target.isConnected) { homeKey = ''; renderHome(); } }, 1700);
    });
  };
  const row = (rule, name, copy) => {
    const input = el('input', { type: 'checkbox', role: 'switch', checked: mc[rule], 'aria-label': name,
      onchange: e => apply(rule, e.target.checked, e.target) });
    return el('li', { class: 'mod' + (mc[rule] ? '' : ' off'), 'data-key': 'minecraft|' + rule },
      el('label', { class: 'switch mod-switch' }, input, el('span', { class: 'track' })),
      el('div', { class: 'mod-text' }, el('strong', { text: name }), el('p', { text: copy })));
  };
  const both = mc.gold && mc.bees;
  const preset = el('button', { class: 'button small' + (both ? ' quiet' : ' primary'), type: 'button',
    disabled: both || mc.restore, text: both ? 'Applied' : 'Apply', 'aria-label': 'Apply Gold & honey',
    onclick: e => apply('preset', true, e.currentTarget) });
  const undo = el('button', { class: 'button small', type: 'button', disabled: !mc.blocks || mc.restore,
    text: mc.restore ? 'Restoring…' : 'Restore blocks', onclick: e => apply('restore', true, e.currentTarget) });
  return el('section', { class: 'mod-group', 'aria-label': 'Minecraft changes' },
    el('header', {}, el('div', { class: 'who' }, el('h2', { text: 'Minecraft: Java Edition' }),
      el('small', { text: 'Connected  ·  Saved for this world  ·  F8 in game' })),
      el('span', { class: 'tally', text: (Number(mc.gold) + Number(mc.bees)) + ' of 2 on' })),
    el('ul', { class: 'mods' },
      el('li', { class: 'mod', 'data-key': 'minecraft|preset' }, el('div', { class: 'mod-text' },
        el('strong', { text: 'Gold & honey' }),
        el('p', { text: 'Turn blocks I touch to gold. Release 12 bees when my arrows hit.' })), preset),
      row('gold', 'Gold touch', 'Changes solid blocks and paths in this save. Tap with an empty hand or walk into them.'),
      row('bees', 'Bee arrows', 'Twelve bees fly out when one of your arrows lands.'),
      el('li', { class: 'mod', 'data-key': 'minecraft|restore' }, el('div', { class: 'mod-text' },
        el('strong', { text: mc.blocks + (mc.blocks === 1 ? ' block tracked' : ' blocks tracked') }),
        el('p', { text: mc.restore ? 'Visit any distant areas to finish restoring.' : 'Restoring turns off gold touch and keeps later edits.' })), undo)));
}
let homeKey = '';
function renderHome() {
  showSection('home');
  const withMods = state.apps.filter(a => (state.mods?.[a.id] || []).length);
  const one = homeApp ? appById(homeApp) : null;
  if (homeApp && !one) { setView('home'); return renderHome(); }
  const apps = one ? [one] : withMods, mods = apps.flatMap(a => state.mods?.[a.id] || []), on = onOf(mods);
  const key = JSON.stringify([homeApp, apps.map(a => [a.id, a.name, a.state, a.note, a.icon ? 1 : 0, (state.mods?.[a.id] || []).map(m => [m.id, m.name, m.description, m.featuredKey, modOn(m), m.updatedAt, pendingMods.has(m.id)])]), state.spend, state.browserConnected, !!runFor(homeApp),
    state.hub?.links, state.hub?.shares, !!state.hub?.signedIn, sharing, state.minecraft, state.featured, state.adding,
    state.companion, runs().map(r => r.app), state.featured?.flatMap(f => f.targets.map(id => {
      const app = appById(id);
      return [app?.state, app?.name, !!app?.icon];
    }))]);
  if (key === homeKey) return;
  homeKey = key;
  const focused = document.activeElement?.closest?.('#home-body [data-key]')?.dataset.key;
  // The header: the mark (or the app), and how many changes are on.
  const icon = one ? appIcon(one, 'large') : el('img', { src: '/icon.png', alt: '', width: 26, height: 26 });
  $('home-icon').replaceChildren(icon);
  $('home-title').textContent = one?.group === 'web' ? 'Chrome mods' : one ? `${one.name} changes` : 'Your changes';
  const game = one ? null : state.minecraft;
  const totalChanges = mods.length + (game ? 2 : 0);
  const activeChanges = on + (game ? Number(game.gold) + Number(game.bees) : 0);
  $('home-note').textContent = !totalChanges ? '' : activeChanges === totalChanges
    ? (totalChanges === 1 ? 'Your change is on' : 'All ' + totalChanges + ' are on')
    : activeChanges + ' of ' + totalChanges + ' on';
  $('home-actions').replaceChildren(...(one && one.group !== 'other' ? [browseButton(one), el('button', { class: 'button small', type: 'button', onclick: () => pick(one.id) }, svg(ICONS.compose), document.createTextNode('Open chat'))] : [browseButton(null)]));
  // What the agents' work would have cost at API prices: today and since BeeDazzle started counting.
  const spend = state.spend || {}, today = spend.today || {}, total = spend.total || {};
  const figure = (label, u) => el('div', { class: 'figure' }, el('span', { class: 'label', text: label }),
    el('strong', { text: u.usd ? fmtUsd(u.usd) : u.tokens ? '–' : '$0' }), el('small', { text: u.tokens ? `${fmtTokens(u.tokens)} tokens` : 'No requests yet' }));
  const ledger = !one && (today.tokens || total.tokens) ? el('section', { class: 'ledger', 'aria-label': 'Cost at API prices' },
    figure('Today', today), figure('All time', total),
    el('p', { text: 'What your agents’ work would have cost at API prices. You pay through your Claude or ChatGPT subscription; models without a published price count tokens only.' })) : null;
  // Each app: its icon and name, then a row per change with its switch.
  const group = a => {
    const list = [...(state.mods?.[a.id] || [])].sort((x, y) => (y.updatedAt || 0) - (x.updatedAt || 0)), n = onOf(list);
    const where = a.state === 'ready' ? 'Changes apply right away' : a.state === 'closed' ? `Not open: changes apply when ${a.name} opens` : a.note || '';
    return el('section', { class: 'mod-group', 'aria-label': `${a.name} changes` },
      one ? null : el('header', {}, appIcon(a, 'large'), el('div', { class: 'who' }, el('h2', { text: a.name }), el('small', { text: where })),
        el('span', { class: 'tally', text: n === list.length ? `${n} on` : `${n} of ${list.length} on` }),
        el('button', { class: 'button small quiet', type: 'button', 'data-key': `${a.id}|open`, onclick: () => pick(a.id) }, document.createTextNode('Open chat'))),
      one && where ? el('p', { class: 'mod-where', text: where }) : null,
      el('ul', { class: 'mods' }, ...list.map(m => el('li', { class: 'mod' + (modOn(m) ? '' : ' off'), 'data-key': `${a.id}|${m.id}` },
        modSwitch(a.id, m),
        el('div', { class: 'mod-text' }, el('strong', { text: m.name || 'A change' }), m.description ? el('p', { text: m.description }) : null, modHub(a, m)),
        el('small', { class: 'mod-when', text: savedAgo(m.updatedAt), ...savedAt(m.updatedAt) }),
        shareButton(a, m),
        el('button', { class: 'icon-button mod-delete', type: 'button', 'aria-label': `Delete “${m.name}”`, title: 'Delete', disabled: !!runFor(a.id), onclick: e => deleteMod(e.currentTarget, a.id, m) }, svg(ICONS.trash))))));
  };
  const web = state.apps.find(a => a.group === 'web');
  const builtins = featuredGroup(one);
  const sites = !one && web && !builtins ? el('p', { class: 'home-sites' }, svg(ICONS.globe), document.createTextNode(state.browserConnected
    ? 'Website changes live in Chrome: open the site and click BeeDazzle in the toolbar to turn them on or off.'
    : 'Website changes live in Chrome once the BeeDazzle extension is connected.')) : null;
  const world = game ? minecraftGroup(game) : null;
  const empty = !mods.length && !world && !builtins ? el('div', { class: 'welcome home-empty' }, el('img', { src: '/icon.png', alt: '', width: 52, height: 52, class: 'mark' }),
    el('h2', { text: one ? `No saved changes in ${one.name}` : 'No saved changes yet' }),
    el('p', { text: one ? `Ask for a change in ${one.name} and it shows up here with a switch.` : 'Pick an app on the left and say what should change. Every change you keep shows up here with a switch to turn it off and on.' }),
    one ? el('div', { class: 'actions' }, el('button', { class: 'button primary', type: 'button', text: 'Ask for a change', onclick: () => pick(one.id) }), browseButton(one, 'button')) : null) : null;
  const body = $('home-body'), scroll = body.scrollTop;
  body.replaceChildren(el('div', { class: 'home-inner' }, ...[world, ledger, empty, ...(mods.length ? apps.map(group) : []), builtins, sites].filter(Boolean)));
  body.scrollTop = scroll;
  if (focused) body.querySelector(`[data-key="${CSS.escape(focused)}"] :is(input, button)`)?.focus();
}

// ---------- the mod hub (host/hub.mjs) ----------
// A mod from beedazzle.app waits here for a yes: the website's confirm, pinned to one version, with its
// code and the app it changes; nothing changes until Install. "Share publicly" turns a saved change into a
// draft that opens on beedazzle.app, where it is checked and published.
const hubOf = () => state?.hub || { offers: [], links: {}, shares: {}, signedIn: false };
const HUB_FILES = ['style.css', 'script.js', 'native.js', 'minecraft.json'];
let sharing = ''; // app|change id whose "Share publicly?" is open
function browseButton(app, cls = 'button small quiet') {
  return el('button', { class: cls, type: 'button', title: app ? `Mods other people made for ${app.name}, on beedazzle.app` : 'Mods other people made, on beedazzle.app',
    onclick: () => act('hub-browse', app ? { app: app.id } : {}) }, svg(ICONS.hub), document.createTextNode('Browse mods'));
}
// Under a change: where it came from on the hub (or that it was shared), an author's update, and Share.
function modHub(app, mod) {
  const link = hubOf().links?.[app.id]?.[mod.id], share = hubOf().shares?.[`${app.id}|${mod.id}`], key = `${app.id}|${mod.id}`;
  const parts = [];
  if (link) {
    parts.push(el('span', { class: 'hub-chip' + (link.removed ? ' bad' : link.own ? ' own' : '') }, svg(ICONS.hub), document.createTextNode(link.removed ? 'Taken down from the mod hub'
      : link.own ? `Shared · version ${link.version}${link.edited ? ' · edited since' : ''}` : `From the mod hub · version ${link.version}${link.edited ? ' · edited here' : ''}`)));
    parts.push(el('button', { class: 'link small', type: 'button', onclick: () => act('hub-open', { app: app.id, id: mod.id }) }, document.createTextNode('See it on beedazzle.app')));
    if (link.update) parts.push(el('button', { class: 'button small primary', type: 'button', onclick: () => act('hub-update', { app: app.id, id: mod.id }) }, document.createTextNode(`Update to version ${link.update}`)));
    if (link.own && link.edited) parts.push(el('button', { class: 'link small', type: 'button', onclick: () => openShare(key) }, document.createTextNode('Share your edits')));
  }
  if (share?.status === 'open') parts.push(el('span', { class: 'hub-wait' }, document.createTextNode('Finish sharing on beedazzle.app')),
    el('button', { class: 'link small', type: 'button', onclick: () => act('hub-open', { app: app.id, id: mod.id }) }, document.createTextNode('Open the page again')));
  else if (share?.status === 'expired') parts.push(el('span', { class: 'hub-wait' }, document.createTextNode('That share page expired. Share it again to get a new one.')));
  const line = parts.length ? el('div', { class: 'mod-hub' }, ...parts) : null;
  if (sharing !== key) return line;
  const signedIn = hubOf().signedIn;
  const card = el('div', { class: 'mod-share', role: 'group', 'aria-label': `Share “${mod.name}” publicly` },
    el('p', { text: signedIn ? `Anyone will be able to see this change’s code and install it in ${app.name}. You’ll check its name and description on beedazzle.app before it goes public.`
      : 'Sign in to share. BeeDazzle opens beedazzle.app, where you check the change before it goes public.' }),
    el('div', { class: 'card-actions' },
      el('button', { class: 'button small quiet', type: 'button', text: 'Cancel', onclick: () => { sharing = ''; homeKey = ''; renderHome(); } }),
      signedIn ? el('button', { class: 'button small primary', type: 'button', text: 'Continue on beedazzle.app', onclick: e => { e.currentTarget.disabled = true; sharing = ''; act('hub-share', { app: app.id, id: mod.id }).finally(() => { homeKey = ''; renderHome(); }); } })
        : el('button', { class: 'button small primary', type: 'button', text: state.account?.linking ? 'Waiting for you to sign in…' : 'Sign in to share', disabled: !!state.account?.linking, onclick: () => act('account-link') })));
  return el('div', {}, line, card);
}
function openShare(key) { sharing = sharing === key ? '' : key; homeKey = ''; renderHome(); }
function shareButton(app, mod) {
  const link = hubOf().links?.[app.id]?.[mod.id];
  // Someone else's mod (its page has Suggest a change and Remix): the space stays, so the rows line up.
  if (mod.featuredKey || (link && !link.own)) return el('span', { class: 'icon-button mod-share-button placeholder', 'aria-hidden': 'true' });
  return el('button', { class: 'icon-button mod-share-button', type: 'button', 'aria-label': `Share “${mod.name}” publicly`, title: 'Share publicly', 'aria-expanded': String(sharing === `${app.id}|${mod.id}`),
    onclick: () => openShare(`${app.id}|${mod.id}`) }, svg(ICONS.share));
}

// The confirm: one mod at a time, the code of each file (for an update, what changes), and Install.
let offerAt = 0, offerTab = '', offerWhole = false, offerKey = '';
function renderOffer() {
  const offers = hubOf().offers || [], dialog = $('hub-offer');
  if (!offers.length) { if (dialog.open) dialog.close(); offerKey = ''; return; }
  offerAt = Math.min(offerAt, offers.length - 1);
  const o = offers[offerAt], app = o.app ? appById(o.app.id) : null;
  const key = JSON.stringify([o.key, o.busy, o.problem, o.needsEnable && app?.state, offers.length, offerAt, offerTab, offerWhole, app?.name, app?.icon ? 1 : 0]);
  if (key !== offerKey) { offerKey = key; paintOffer(o, app, offers.length); }
  if (!dialog.open) dialog.showModal();
}
function paintOffer(o, app, count) {
  const name = o.app?.name || o.mod.appName || 'the app', by = o.version.author || o.mod.handle;
  const files = HUB_FILES.filter(f => o.files[f] != null || o.previous?.files?.[f] != null);
  if (!files.includes(offerTab)) offerTab = files[0] || '';
  const update = o.kind === 'update';
  $('hub-offer-icon').replaceChildren(app ? appIcon(app, 'large') : el('span', { class: 'app-icon large' }, svg(ICONS.hub)));
  $('hub-offer-title').textContent = o.problem ? `“${o.mod.name}” can’t be installed` : update ? `Update “${o.mod.name}” to version ${o.version.n}?` : `Install “${o.mod.name}” in ${name}?`;
  $('hub-offer-meta').textContent = [`by ${by}`, `version ${o.version.n}`, o.mod.license, o.mod.installs ? `${o.mod.installs.toLocaleString()} ${o.mod.installs === 1 ? 'install' : 'installs'}` : ''].filter(Boolean).join(' · ');
  $('hub-offer-count').textContent = count > 1 ? `${offerAt + 1} of ${count}` : '';
  $('hub-offer-prev').hidden = $('hub-offer-next').hidden = count < 2;
  $('hub-offer-prev').disabled = offerAt === 0; $('hub-offer-next').disabled = offerAt === count - 1;
  const runsCode = !!(o.files['script.js'] || o.files['native.js']);
  const game = !o.problem && o.app?.id === 'minecraft-java';
  const preset = game ? JSON.parse(o.files['minecraft.json']) : null;
  const notes = [
    o.mod.summary && el('p', { class: 'hub-summary', text: o.mod.summary }),
    update && o.version.message && el('p', { class: 'hub-summary' }, el('strong', { text: 'What’s new: ' }), document.createTextNode(o.version.message)),
    o.problem ? el('p', { class: 'hub-note bad', text: o.problem })
      : game ? el('p', { class: 'hub-note' }, svg(ICONS.check), document.createTextNode(
          'This world will use gold touch ' + (preset.touch === 'gold' ? 'on' : 'off') + ' and bee arrows ' + (preset.arrows === 'bees' ? 'on' : 'off') + '. Gold changes actual blocks and paths in your save. Use Restore blocks or F8 to undo.'))
      : el('p', { class: 'hub-note' + (runsCode ? ' warn' : '') }, svg(runsCode ? ICONS.off : ICONS.check), document.createTextNode(runsCode
        ? `This mod runs code inside ${name}${o.files['native.js'] ? ' while it runs' : ''}. Code can read what ${name} shows and act as you, so install it only if you trust ${by}.`
        : `This mod only changes how ${name} looks (CSS). It can’t run code.`)),
    !o.problem && update && o.previous?.edited && el('p', { class: 'hub-note warn', text: `You changed this mod in ${name} after installing it. Updating replaces your edits; Undo brings them back.` }),
    !o.problem && o.needsEnable && app?.state === 'enable' && el('div', { class: 'hub-note warn' }, el('span', { text: `${name} isn’t turned on in BeeDazzle yet.` }),
      el('button', { class: 'button small', type: 'button', text: turnOn(app), onclick: () => act('enable-app', { app: app.id }) })),
    !o.problem && app && app.state !== 'ready' && !(o.needsEnable && app.state === 'enable') && el('p', { class: 'hub-note', text: `${name} isn’t connected to BeeDazzle right now. The mod is saved and shows once it is.` }),
  ].filter(Boolean);
  const tabs = files.length ? el('div', { class: 'hub-tabs', role: 'tablist', 'aria-label': 'Files' },
    ...files.map(f => el('button', { class: 'hub-tab', type: 'button', role: 'tab', 'aria-selected': String(f === offerTab), onclick: () => { offerTab = f; offerKey = ''; renderOffer(); } },
      document.createTextNode(f), o.files[f] == null ? el('small', { text: 'removed' }) : update && o.previous?.files?.[f] == null ? el('small', { text: 'new' }) : null)),
    update ? el('label', { class: 'hub-whole' }, el('input', { type: 'checkbox', checked: offerWhole, onchange: e => { offerWhole = e.target.checked; offerKey = ''; renderOffer(); } }), document.createTextNode('Whole file')) : null) : null;
  const code = files.length ? codeView(o.previous?.files?.[offerTab] ?? '', o.files[offerTab] ?? '', update && !offerWhole) : null;
  const body = $('hub-offer-body'), scroll = body.scrollTop;
  body.replaceChildren(...notes, ...(tabs ? [el('div', { class: 'hub-files' }, tabs, code)] : []));
  body.scrollTop = scroll;
  const actions = o.problem ? [el('button', { class: 'button primary', type: 'button', text: 'Close', onclick: () => answerOffer(o, false) })]
    : [el('button', { class: 'button quiet', type: 'button', text: 'Not now', disabled: o.busy, onclick: () => answerOffer(o, false) }),
      el('button', { class: 'button primary', type: 'button', text: o.busy ? (update ? 'Updating…' : 'Installing…') : update ? 'Update' : 'Install', disabled: o.busy || (o.needsEnable && app?.state === 'enable'), onclick: () => answerOffer(o, true) })];
  $('hub-offer-foot').replaceChildren(
    el('button', { class: 'link small', type: 'button', onclick: () => act('hub-open-url', { key: o.key }) }, document.createTextNode('See it on beedazzle.app')),
    el('span', { class: 'hub-undo', text: o.problem ? '' : game ? 'Change these rules in Your changes or with F8.' : 'Undo takes it back, like any change.' }), ...actions);
}
async function answerOffer(o, yes) {
  try {
    if (!yes) { await command('hub-decline', { key: o.key }); return; }
    const done = (await command('hub-accept', { key: o.key })).value;
    if (done?.app && !boxMode) openHome(done.app === 'minecraft-java' ? '' : done.app);
  } catch (e) { showError(e.message); }
}
// The code, or for an update the lines that change with a little context around them.
function codeView(before, after, changesOnly) {
  if (!changesOnly) return el('pre', { class: 'hub-code', tabindex: '0' }, document.createTextNode(after || before));
  const rows = lineDiff(before, after);
  if (!rows) return el('pre', { class: 'hub-code', tabindex: '0' }, document.createTextNode(after));
  const near = rows.map((r, i) => rows.slice(Math.max(0, i - 2), i + 3).some(x => x[0] !== ' '));
  const out = [];
  for (let i = 0; i < rows.length; i++) {
    if (near[i]) { out.push(el('span', { class: rows[i][0] === '+' ? 'add' : rows[i][0] === '-' ? 'del' : '' }, document.createTextNode(`${rows[i][0]} ${rows[i][1]}`))); continue; }
    let j = i; while (j < rows.length && !near[j]) j++;
    out.push(el('span', { class: 'same', text: `  ⋯ ${j - i} unchanged ${j - i === 1 ? 'line' : 'lines'}` })); i = j - 1;
  }
  if (!rows.some(r => r[0] !== ' ')) out.splice(0, out.length, el('span', { class: 'same', text: 'No changes in this file.' }));
  return el('pre', { class: 'hub-code diff', tabindex: '0' }, ...out);
}
function lineDiff(a, b) {
  const x = a ? a.split('\n') : [], y = b ? b.split('\n') : [];
  if (x.length * y.length > 1e6) return null;
  const n = x.length, m = y.length, t = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) t[i][j] = x[i] === y[j] ? t[i + 1][j + 1] + 1 : Math.max(t[i + 1][j], t[i][j + 1]);
  const out = []; let i = 0, j = 0;
  while (i < n && j < m) { if (x[i] === y[j]) { out.push([' ', x[i]]); i++; j++; } else if (t[i + 1][j] >= t[i][j + 1]) out.push(['-', x[i++]]); else out.push(['+', y[j++]]); }
  while (i < n) out.push(['-', x[i++]]);
  while (j < m) out.push(['+', y[j++]]);
  return out;
}

// ---------- the floating bee's box (/box) ----------
// One app's chat in a small window next to the bee: its last request and everything after it (the rest is a
// click away, in BeeDazzle's window), Undo, and the same composer as the window's. The app's name in its head
// switches to another app or to websites.
function lastExchange(chat) {
  const at = chat.findLastIndex(m => m.role === 'you');
  return at < 0 ? chat.slice(-3) : chat.slice(at);
}
let openedSeen, boxOpen = false;
function renderBox() {
  const bee = state.bee, app = appById(bee ? bee.app || '' : boxQuery.get('app') || '');
  if (app && app.id !== current) {
    if (dict.on) finishDictation();
    saveDraft(); closeMenus(); dictateCard = false;
    current = app.id; threadKey = '';
    $('prompt').value = draft(current).text; grow(); renderFiles();
  }
  // Each time the bee opens the box, straight to typing; closed, nothing is left listening or open.
  if (bee?.open && bee.opened !== openedSeen) { openedSeen = bee.opened; queueMicrotask(() => { if (!$('prompt').disabled && !$('composer').hidden) $('prompt').focus(); }); }
  if (boxOpen && bee && !bee.open) { closeMenus(); if (dict.on) finishDictation(); if ($('viewer').open) $('viewer').close(); }
  boxOpen = !!bee?.open;
  paintError();
  $('box-head').hidden = $('box-title').hidden = false;
  $('box-picker').hidden = !!app; $('thread').hidden = $('box-foot').hidden = !app;
  $('box-icon').replaceWith(Object.assign(app ? appIcon(app, 'large') : el('span', { class: 'app-icon large mark' }, el('img', { src: '/cat-bee.png', alt: '' })), { id: 'box-icon' }));
  $('box-name').textContent = app ? app.name : 'BeeDazzle';
  $('box-note').textContent = app ? headNote(app) : bee?.app ? '' : 'Choose what to change';
  $('box-switch').disabled = !app;
  if (!app) { $('composer').hidden = true; return renderPicker(!!bee?.app); }
  renderThread(app, false);
  renderComposer(app, false);
  renderBoxFoot(app);
  renderDictateCard();
  syncViewed();
}
// What the box can change instead: the open apps BeeDazzle can change, and websites. Where the bee can't tell
// which app you were using (Wayland), the box starts here.
let pickerKey = '';
// loading: the bee is at an app the window's list doesn't have yet (BeeDazzle just started).
function renderPicker(loading) {
  if (state.mac) return; // [mac] mac.js lists the Mac's open apps here
  const ids = state.bee?.running, list = loading ? null : Array.isArray(ids) ? ids.map(appById).filter(a => a?.group === 'ready') : null, web = appById('web');
  const key = JSON.stringify([loading, ids, list?.map(a => [a.id, a.name, a.state, a.icon ? 1 : 0]), web?.state]);
  if (key === pickerKey) return;
  pickerKey = key;
  const box = $('box-picker');
  glide(box);
  if (loading) return fill(box, el('p', { class: 'group-hint', text: 'Getting your apps ready…' }));
  const row = a => el('button', { class: 'row', type: 'button', 'data-id': a.id, onclick: () => act('bee', { op: 'pick', app: a.id }) },
    appIcon(a), el('span', { class: 'name', text: a.name }), a.state === 'ready' ? null : el('span', { class: 'count', text: a.group === 'web' ? 'Needs the extension' : a.note }));
  fill(box, el('div', { class: 'group-title', text: 'Your open apps' }), ...(!list ? [el('p', { class: 'group-hint', text: 'Looking for your open apps…' })]
    : !list.length ? [el('p', { class: 'group-hint', text: 'None of the apps BeeDazzle can change is open. Open one, then click the bee again.' })]
    : list.map(row)), ...(web ? [row(web)] : []));
}
function renderBoxFoot(app) {
  keyed($('box-foot'), [app.id, app.name, app.group, app.changes, !!runFor(app.id)], () => boxFoot(app));
}
function boxFoot(app) {
  const items = [];
  if (app.group === 'ready' && app.changes) items.push(el('button', { class: 'button small quiet', type: 'button', disabled: !!runFor(app.id), onclick: () => act('undo', { app: app.id }) }, svg(ICONS.undo), document.createTextNode('Undo')));
  items.push(el('span', { class: 'spacer' }), el('button', { class: 'button small quiet', type: 'button', title: `${app.name}’s chat in BeeDazzle’s window`, onclick: openInMain }, svg(ICONS.open), document.createTextNode('Open in BeeDazzle')));
  $('box-foot').replaceChildren(...items);
}
async function openInMain() {
  const app = current, chat = chatOf(app);
  try { await command('show-chat', { app, ...(chat ? { chat } : {}) }); await command('bee', { op: 'close' }); } catch (e) { showError(e.message); }
}
function closeBox() { if (dict.on) finishDictation(); act('bee', { op: 'close' }); }

// ---------- updates (desktop/host/updater.mjs) ----------
// By the version: a quiet "Latest" (click: check again), or under it a button for what is going on: an
// update to install, one waiting for the agent, its download, the restart, a failure and its retry,
// and once, after an update, what it updated to. Every element is updated in place, never rebuilt.
function updateLook(u) {
  if (!u) return { quiet: '', pill: null };
  const v = u.version, latest = u.latest;
  const quiet = u.status === 'current' ? { text: 'Latest', title: `BeeDazzle ${v} is the latest version. Click to check again.` }
    : u.status === 'checking' ? { text: 'Checking…', title: 'Looking for a newer BeeDazzle.' }
    : u.status === 'check-failed' ? { text: 'Couldn’t check', title: `${u.error} Click to try again.` } : null;
  const pill = u.status === 'available' ? { kind: 'go', text: `Update to ${latest}`, title: u.installable ? `Download BeeDazzle ${latest} and restart into it. Your chats and settings stay.` : 'This copy runs from its source folder.', op: 'install', why: u.error }
    : u.status === 'waiting' ? { kind: 'wait', text: 'Update when the agent finishes', title: `BeeDazzle updates to ${latest} as soon as the agent working now is done. Click to update later instead.`, op: 'cancel' }
    : u.status === 'downloading' ? { kind: 'busy', text: `Downloading ${u.progress || 0}%`, title: `Downloading BeeDazzle ${latest}.`, progress: u.progress || 0 }
    : u.status === 'installing' ? { kind: 'busy', text: 'Restarting…', title: `Installing BeeDazzle ${latest}. It opens again by itself.`, progress: 100 }
    : u.status === 'failed' ? { kind: 'bad', text: 'Couldn’t update. Try again', title: u.error, op: 'install', why: plainWhy(u.error) }
    : u.updated ? { kind: 'done', text: `Updated to ${u.updated}`, title: 'Click to hide.', op: 'seen' } : null;
  return { quiet, pill };
}
// The reason under the button, without repeating what the button says.
const plainWhy = text => { const t = String(text || '').replace(/^Couldn’t update:\s*/, ''); return t ? t[0].toUpperCase() + t.slice(1) : ''; };
let seenTimer = null;
function renderUpdate() {
  const u = state.update, { quiet, pill } = updateLook(u), check = $('update-check'), button = $('update-pill');
  check.hidden = !quiet;
  if (quiet && check.textContent !== quiet.text) check.textContent = quiet.text;
  if (quiet) check.title = quiet.title;
  button.hidden = !pill;
  $('update-why').hidden = !pill?.why;
  if (!pill) return;
  if ($('update-text').textContent !== pill.text) $('update-text').textContent = pill.text;
  button.title = pill.title; button.dataset.kind = pill.kind; button.dataset.op = pill.op || '';
  button.disabled = !pill.op;
  $('update-fill').style.setProperty('width', `${pill.progress ?? 0}%`);
  if (pill.why && $('update-why').textContent !== pill.why) $('update-why').textContent = pill.why;
  // "Updated to …" is said once: seen a few seconds after it shows.
  if (pill.kind === 'done' && !seenTimer) seenTimer = setTimeout(() => { seenTimer = null; command('update-seen').catch(() => {}); }, 8000);
}
// Settings: the same status in words, its button, and "Update BeeDazzle by itself".
function renderUpdateSettings() {
  const u = state.update;
  $('update-row').hidden = $('update-auto-row').hidden = $('update-note').hidden = !u;
  if (!u) return;
  const said = u.status === 'current' ? `Version ${u.version} is the latest` : u.status === 'available' ? `Version ${u.latest} is out (you have ${u.version})`
    : u.status === 'waiting' ? `Updating to ${u.latest} when the agent finishes` : u.status === 'downloading' ? `Downloading ${u.latest}: ${u.progress || 0}%`
    : u.status === 'installing' ? `Installing ${u.latest}; BeeDazzle restarts by itself` : u.status === 'failed' ? u.error
    : u.status === 'check-failed' ? u.error : u.status === 'checking' ? 'Looking for a newer version…' : `Version ${u.version}`;
  $('update-state').replaceChildren(el('i', { class: u.status === 'current' ? 'on' : '' }), document.createTextNode(said));
  const op = u.status === 'available' ? ['install', `Update to ${u.latest}`, true] : u.status === 'failed' ? ['install', 'Try again', true]
    : u.status === 'waiting' ? ['cancel', 'Update later', false] : ['downloading', 'installing', 'checking'].includes(u.status) ? null : ['check', 'Check now', false];
  keyed($('update-actions'), op, () => $('update-actions').replaceChildren(...(op ? [el('button', { class: `button small${op[2] ? ' primary' : ''}`, type: 'button', text: op[1], onclick: () => act(`update-${op[0]}`) })] : [])));
  $('update-auto').checked = u.auto !== false;
  $('update-auto').disabled = !u.installable;
  $('update-note').textContent = u.installable
    ? 'It installs a new version once no agent is working and you haven’t used BeeDazzle for 10 minutes, then opens again the way it was. The previous copy is kept next to it.'
    : 'This copy runs from its source folder, so it can’t replace itself: update it with git, or install BeeDazzle from beedazzle.app.';
}

// ---------- settings ----------
function openSettings() { if (dict.on) finishDictation(); saveDraft(); closeMenus(); dictateCard = false; setView('settings'); render(state); $('settings').scrollTop = 0; }
function renderSettings() {
  showSection('settings');
  const account = state.account || {};
  $('account-state').replaceChildren(el('i', { class: account.signedIn ? 'on' : '' }), document.createTextNode(account.signedIn ? `Signed in${account.email ? ` as ${account.email}` : ''}` : account.linking ? `Waiting for you to approve ${account.linking.code} on beedazzle.app` : account.message || 'Not signed in'));
  keyed($('account-actions'), [!!account.signedIn, !!account.linking], () => $('account-actions').replaceChildren(
    account.signedIn ? el('button', { class: 'button small', type: 'button', text: 'Sign out', onclick: () => act('account-signout') })
      : account.linking ? el('button', { class: 'button small quiet', type: 'button', text: 'Cancel', onclick: () => act('account-cancel') })
      : el('button', { class: 'button small primary', type: 'button', text: 'Sign in', onclick: () => act('account-link') })));
  $('ext-state').replaceChildren(linkRow({ name: 'Chrome', on: state.browserConnected, status: state.browserConnected ? 'Connected' : 'Not connected',
    detail: state.browserConnected ? 'The BeeDazzle extension is connected to this app' : 'Follow the steps below to add the extension' }));
  $('ext-steps').hidden = state.browserConnected;
  $('agent-list').replaceChildren(...state.agents.map(a => {
    const n = (a.models || []).length - 1;
    const models = n > 0 ? ` · ${n} model${n === 1 ? '' : 's'}` : '';
    return linkRow({ name: a.label, on: a.ready, status: a.ready ? 'Connected' : a.installed ? 'Not signed in' : 'Not installed',
      detail: a.ready ? `Signed in${models}` : a.installed ? (a.name === 'codex' ? 'Installed. Run codex in a terminal and sign in with ChatGPT (an API key isn’t enough).'
        : 'Installed. Run claude in a terminal and sign in with your Claude subscription (an API key isn’t enough).') : 'Not installed on this computer' });
  }));
  $('export').hidden = !state.connectionExport;
  if (state.connectionExport && pendingCopy) { pendingCopy = false; copy(state.connectionExport.setup || state.connectionExport.config, 'Setup copied. Paste it into your agent.'); }
  $('activity').hidden = !state.externalActivity; $('activity').textContent = state.externalActivity ? `Last agent call: ${state.externalActivity}` : '';
  keyed($('connections-list'), state.connections.map(c => [c.id, c.name]), () => $('connections-list').replaceChildren(...state.connections.map(c => el('li', {},
    el('span', { class: 'label' }, el('span', { text: c.name })),
    el('button', { class: 'button small', type: 'button', text: 'Copy setup', onclick: () => { pendingCopy = true; act('export-connection', { id: c.id }); } }),
    el('button', { class: 'button small quiet danger', type: 'button', text: 'Revoke', onclick: () => act('revoke-connection', { id: c.id }) })))));
  $('autostart').checked = !!state.autostart;
  renderUpdateSettings();
  // The floating bee, where this desktop lets BeeDazzle keep a small window above the others (sidebee.mjs).
  const bee = state.bee, beeOn = state.sideBee !== false;
  $('side-bee-row').hidden = !bee?.available;
  $('side-bee').checked = beeOn;
  const beeNote = !bee?.available ? ''
    : !beeOn ? 'The bee is hidden. Show it again here, from BeeDazzle’s icon in the tray, or by opening BeeDazzle again.'
    : bee.mode === 'ask' ? 'A small bee floats above your apps. Drag it anywhere. Your desktop doesn’t tell BeeDazzle which app you’re using, so the bee asks when you click it.'
    : 'A small bee floats above your apps. Drag it anywhere, and click it to change the app you were using. To hide it, click the x that shows when you point at it.';
  $('side-bee-note').hidden = !beeNote; $('side-bee-note').textContent = beeNote;
  // Usage analytics (desktop/analytics.mjs): the switch, and a copy that never sends says so.
  $('analytics').checked = state.analytics?.on !== false;
  $('analytics-off').hidden = state.analytics?.sends !== false;
  $('about').textContent = `BeeDazzle ${state.version || ''} for ${state.os}`.replace('  ', ' ');
}
async function copy(text, done) {
  try { await navigator.clipboard.writeText(text); $('copy-status').textContent = done; }
  catch { $('copy-status').textContent = 'Copying was blocked. Click Copy again.'; }
}

// ---------- wiring ----------
glide($('side-foot'));
$('find').addEventListener('input', () => state && renderSide());
$('find').addEventListener('keydown', e => {
  if (e.key === 'Escape') { $('find').value = ''; renderSide(); }
  if (e.key === 'Enter') { const first = $('apps').querySelector('button.row'); if (first) first.click(); }
  if (e.key === 'ArrowDown') { e.preventDefault(); $('apps').querySelector('button.row')?.focus(); }
});
$('apps').addEventListener('keydown', e => {
  const row = document.activeElement?.closest?.('#apps .row');
  if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && row) {
    const id = row.dataset.id, isApp = row.dataset.key === id;
    if (e.key === 'ArrowRight' && isApp && row.getAttribute('aria-expanded') === 'false') { e.preventDefault(); toggleChats(id); }
    else if (e.key === 'ArrowLeft' && isApp && row.getAttribute('aria-expanded') === 'true') { e.preventDefault(); toggleChats(id); }
    else if (e.key === 'ArrowLeft' && !isApp) { e.preventDefault(); $('apps').querySelector(`.row[data-key="${CSS.escape(id)}"]`)?.focus(); }
    return;
  }
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
  const rows = [...$('apps').querySelectorAll('button.row, button.group-title')].filter(r => !r.closest('[inert]'));
  const i = rows.indexOf(document.activeElement); if (i < 0) return;
  e.preventDefault();
  if (e.key === 'ArrowUp' && i === 0) return $('find').focus();
  rows[Math.min(rows.length - 1, Math.max(0, i + (e.key === 'ArrowDown' ? 1 : -1)))].focus();
});
addEventListener('keydown', e => {
  if (!boxMode && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); $('find').focus(); $('find').select(); }
  if (e.key === 'Escape' && $('viewer').open) return;
  if (e.key === 'Escape' && dict.on) { e.preventDefault(); dict.sendAfter = false; stopDictation(); syncSend(); }
  else if (e.key === 'Escape' && dictateCard) { dictateCard = false; renderDictateCard(); }
  // The box closes on Escape once nothing in it (a menu, dictation, the viewer) took it.
  else if (e.key === 'Escape' && boxMode && !e.defaultPrevented) closeBox();
});
addEventListener('pointerdown', e => {
  if (!e.target.closest('#model-menu, #model, #mic-menu, #mic-choose')) closeMenus();
  if (dictateCard && !state?.account?.linking && !e.target.closest('#dictate-card, #dictate')) { dictateCard = false; renderDictateCard(); }
});
$('another').addEventListener('click', () => pick(ANOTHER));
$('open-settings').addEventListener('click', openSettings);
$('prompt').addEventListener('input', () => { grow(); syncSend(); });
$('prompt').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); submit(); } });
$('composer').addEventListener('submit', e => { e.preventDefault(); submit(); });
$('file-input').addEventListener('change', e => { attach([...e.target.files]); e.target.value = ''; });
// Pictures pasted into the box (a screenshot from the clipboard) attach like chosen files.
$('prompt').addEventListener('paste', e => {
  const files = [...(e.clipboardData?.files || [])];
  if (!files.length || $('file-input').disabled) return;
  e.preventDefault();
  const stamp = new Date().toTimeString().slice(0, 8).replace(/:/g, '.');
  attach(files.map((f, i) => f.name && f.name !== 'image.png' ? f : new File([f], `Pasted image ${stamp}${i ? ` (${i + 1})` : ''}.${(f.type.split('/')[1] || 'png').replace('jpeg', 'jpg')}`, { type: f.type })));
});
// Files dropped anywhere on the chat attach to the message being written.
const composer = $('composer'), chatPane = $('chat');
const carriesFiles = e => [...(e.dataTransfer?.types || [])].includes('Files');
chatPane.addEventListener('dragover', e => { if ($('file-input').disabled || !carriesFiles(e)) return; e.preventDefault(); composer.classList.add('drop'); });
chatPane.addEventListener('dragleave', e => { if (!chatPane.contains(e.relatedTarget)) composer.classList.remove('drop'); });
chatPane.addEventListener('drop', e => { if (!carriesFiles(e)) return; e.preventDefault(); composer.classList.remove('drop'); if (!$('file-input').disabled) attach([...e.dataTransfer.files]); });
// The screenshot viewer.
$('viewer-close').addEventListener('click', () => $('viewer').close());
$('viewer-prev').addEventListener('click', () => stepViewer(-1));
$('viewer-next').addEventListener('click', () => stepViewer(1));
$('viewer').addEventListener('keydown', e => { if (e.key === 'ArrowLeft') { e.preventDefault(); stepViewer(-1); } if (e.key === 'ArrowRight') { e.preventDefault(); stepViewer(1); } });
$('viewer').addEventListener('click', e => { if (e.target === $('viewer') || e.target.classList.contains('viewer-stage')) $('viewer').close(); });
// The mod hub's confirm: Escape and the X are "Not now"; arrows move between waiting mods.
$('hub-offer').addEventListener('cancel', e => { e.preventDefault(); const o = hubOf().offers?.[offerAt]; if (o && !o.busy) answerOffer(o, false); });
$('hub-offer-close').addEventListener('click', () => { const o = hubOf().offers?.[offerAt]; if (o && !o.busy) answerOffer(o, false); });
$('hub-offer-prev').addEventListener('click', () => { offerAt = Math.max(0, offerAt - 1); offerKey = ''; renderOffer(); });
$('hub-offer-next').addEventListener('click', () => { offerAt += 1; offerKey = ''; renderOffer(); });
// The home page, from the BeeDazzle mark.
$('home').addEventListener('click', () => openHome());
// The window's own minimise, maximise and close (the Linux app window; Windows draws its own).
$('window-controls').hidden = frame !== 'linux';
for (const [id, op] of [['win-min', 'minimize'], ['win-max', 'maximize'], ['win-close', 'close']]) $(id).addEventListener('click', () => act('window', { op }));
addEventListener('dblclick', e => { if (frame === 'linux' && e.target.closest('.brand-row, .head, .titlebar') && !e.target.closest('button, input, a, [popover]')) act('window', { op: 'maximize' }); });
$('dictate').addEventListener('click', () => dict.on ? stopDictation() : startDictation());
$('stop').addEventListener('click', () => act('cancel', { app: current }));
$('agents-refresh').addEventListener('click', () => act('agents'));
$('pair-allow').addEventListener('click', () => act('approve-pair', { id: state.pairing.id }));
$('pair-deny').addEventListener('click', () => act('deny-pair'));
$('error-dismiss').addEventListener('click', () => { localError = ''; if (state) state.error = ''; paintError(); act('dismiss-error'); });
$('restart').addEventListener('click', () => act('restart-companion'));
$('open-extension-store').addEventListener('click', () => act('open-extension-store'));
$('connect-form').addEventListener('submit', e => { e.preventDefault(); pendingCopy = true; $('copy-status').textContent = ''; act('create-connection', { name: $('connect-name').value }); });
$('copy-config').addEventListener('click', () => copy(state.connectionExport.config, 'MCP JSON copied. Paste it into your agent’s MCP settings.'));
$('copy-http').addEventListener('click', () => copy(`URL: ${state.connectionExport.url}\nAuthorization: Bearer ${state.connectionExport.token}`, 'HTTP credentials copied.'));
$('autostart').addEventListener('change', e => act('autostart', { on: e.target.checked }));
$('side-bee').addEventListener('change', e => act('side-bee', { on: e.target.checked }));
$('update-auto').addEventListener('change', e => act('update-auto', { on: e.target.checked }));
$('analytics').addEventListener('change', e => act('analytics', { on: e.target.checked }));
$('update-check').addEventListener('click', () => act('update-check'));
$('update-pill').addEventListener('click', () => { const op = $('update-pill').dataset.op; if (op) act(`update-${op}`); });
$('box-close').addEventListener('click', closeBox);
$('box-switch').addEventListener('click', () => act('bee', { op: 'choose' }));
if (boxMode) $('chat').setAttribute('aria-labelledby', 'box-name');
$('quit').addEventListener('click', () => act('quit').then(() => gate('BeeDazzle has quit. Open it again from your apps menu.')));

// [mac] The Mac app opens the window on an app's chat, the home page or Settings (mac.js, MainWindow.swift).
window.beeDazzleWindow = { open(where) {
  if (!state) return false;
  if (where === 'home') openHome(); else if (where === 'settings') openSettings(); else if (appById(where) || where === ANOTHER) pick(where); else return false;
  return true;
} };
connect();
