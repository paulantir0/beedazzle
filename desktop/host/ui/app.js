// The BeeDazzle window on Linux and Windows: your apps on the left, a conversation with your agent
// about the one you pick on the right. Everything shown comes from the shell's state stream; app
// names, replies and change titles come from apps and agents, so they are only ever set as text.
const $ = id => document.getElementById(id);
let session = sessionStorage.getItem('bd-session');
let state = null;
let view = localStorage.getItem('bd-view') === 'settings' ? 'settings' : 'chat';
let current = localStorage.getItem('bd-app') || '';
let pendingCopy = false;
let otherOpen = false;
const ANOTHER = '__another';
const drafts = new Map(); // app id -> { text, files }
const draft = id => { if (!drafts.has(id)) drafts.set(id, { text: '', files: [] }); return drafts.get(id); };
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
    history.replaceState(null, '', '/');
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
};

// One hover layer per list or menu that glides to the row under the pointer or focus (Beautiful UI).
function glide(container, selector = '.row, .menu-item') {
  if (container.glider) return container.glider;
  const g = el('span', { class: 'glider', 'aria-hidden': 'true' });
  container.glider = g; container.prepend(g); container.classList.add('glide');
  const hide = () => g.classList.remove('on');
  const move = target => {
    const row = target instanceof Element ? target.closest(selector) : null;
    if (!row || !container.contains(row) || row.disabled) return hide();
    const first = !g.classList.contains('on');
    g.classList.toggle('snap', first);
    g.style.top = `${row.offsetTop}px`; g.style.height = `${row.offsetHeight}px`;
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
function render(next) {
  const first = !state;
  state = next;
  $('gate').hidden = true; $('app').hidden = false;
  if (!appById(current) && current !== ANOTHER) current = (state.apps.find(a => a.group === 'ready' && a.state === 'ready') || state.apps[0])?.id || ANOTHER;
  // A request written under Another app went to the app it named: follow it there.
  if (first) focusSeen = state.focus?.nonce;
  else if (state.focus?.nonce && state.focus.nonce !== focusSeen) {
    focusSeen = state.focus.nonce;
    if (current === ANOTHER && view === 'chat' && appById(state.focus.app)) { const to = state.focus.app; queueMicrotask(() => pick(to)); }
  }
  paintError();
  $('restart').hidden = state.companion !== 'stopped';
  $('pairing').hidden = !state.pairing;
  if (state.pairing) $('pair-code').textContent = state.pairing.code;
  renderSide();
  if (view === 'settings') renderSettings(); else renderChat(first);
  renderDictateCard();
}

let sideKey = '';
function renderSide() {
  const q = $('find').value.trim().toLowerCase();
  const key = JSON.stringify([q, current, view, otherOpen, state.browserConnected, state.apps.map(a => [a.id, a.name, a.state, a.changes, a.icon ? 1 : 0, a.group]), runs().map(r => [r.id, r.app, r.site])]);
  $('settings-dot').hidden = state.browserConnected && state.agents.some(a => a.ready);
  $('another').setAttribute('aria-current', String(view === 'chat' && current === ANOTHER));
  $('open-settings').setAttribute('aria-current', String(view === 'settings'));
  if (key === sideKey) return;
  const focused = document.activeElement?.closest?.('#apps .row')?.dataset.id;
  sideKey = key;
  const match = a => !q || a.name.toLowerCase().includes(q);
  const row = a => el('button', {
    class: 'row' + (a.group === 'other' ? ' unsupported' : ''), type: 'button', 'data-id': a.id, 'aria-current': String(view === 'chat' && current === a.id),
    title: a.group === 'other' ? `${a.name} can’t be changed yet` : a.note || '',
    onclick: () => pick(a.id),
  }, appIcon(a), el('span', { class: 'name', text: a.name }), runFor(a.id) ? el('span', { class: 'spin', 'aria-label': 'Working' }) : a.changes ? el('span', { class: 'count', text: String(a.changes), 'aria-label': `${a.changes} saved changes` }) : null);
  // Working now: every request in flight, to watch or open.
  const runRow = r => {
    const a = appById(r.app), name = r.site ? `${r.site}${r.panel ? ' · Chrome panel' : ''}` : a?.name || 'An app';
    return el('button', { class: 'row run', type: 'button', 'data-id': r.app, 'aria-current': 'false', title: `${name}: ${r.text}`, onclick: () => pick(r.app) },
      a ? appIcon(a) : el('span', { class: 'row-icon' }), el('span', { class: 'name', text: name }), el('time', { class: 'run-time', 'data-since': String(r.since) }), el('span', { class: 'spin', 'aria-hidden': 'true' }));
  };
  const ready = state.apps.filter(a => a.group === 'ready' && match(a));
  const web = state.apps.filter(a => a.group === 'web' && match(a));
  const other = state.apps.filter(a => a.group === 'other' && match(a));
  const groups = [];
  if (runs().length && !q) groups.push(el('div', { class: 'group' }, el('div', { class: 'group-title', text: `Working now (${runs().length})` }), ...runs().map(runRow)));
  if (ready.length) groups.push(el('div', { class: 'group' }, el('div', { class: 'group-title', text: 'Apps you can change' }), ...ready.map(row)));
  if (web.length) groups.push(el('div', { class: 'group' }, el('div', { class: 'group-title', text: 'Websites' }), ...web.map(row)));
  if (other.length) {
    const open = !!q || otherOpen || other.some(a => a.id === current);
    groups.push(el('div', { class: 'group' },
      el('button', { class: 'group-title', type: 'button', 'aria-expanded': String(open), 'aria-controls': 'other-apps', onclick: () => { otherOpen = !open; renderSide(); } },
        svg(ICONS.chevron), document.createTextNode(`Other apps (${other.length})`)),
      el('div', { id: 'other-apps', class: 'fold' + (open ? '' : ' closed'), inert: !open },
        el('div', {}, el('p', { class: 'group-hint', text: 'Not built on web technology, so BeeDazzle can’t change them yet.' }), ...other.map(row)))));
  }
  if (!groups.length) groups.push(el('p', { class: 'group-hint', text: `No app called “${$('find').value.trim()}”. Try Another app.` }));
  const apps = $('apps'), scroll = apps.scrollTop;
  glide(apps);
  fill(apps, ...groups);
  apps.scrollTop = scroll;
  if (focused) apps.querySelector(`.row[data-id="${CSS.escape(focused)}"]`)?.focus();
}

function pick(id) {
  if (dict.on) finishDictation();
  saveDraft();
  closeMenus();
  current = id; view = 'chat';
  localStorage.setItem('bd-app', id); localStorage.setItem('bd-view', view);
  $('chat').hidden = false; $('settings').hidden = true;
  threadKey = '';
  render(state);
  $('prompt').value = draft(id).text; grow(); renderFiles(); syncSend();
  if (!$('prompt').disabled) $('prompt').focus();
}
function saveDraft() { if (current) draft(current).text = $('prompt').value; }

// The app the conversation is about.
function renderChat(first) {
  $('chat').hidden = false; $('settings').hidden = true;
  const another = current === ANOTHER, app = another ? null : appById(current);
  const name = another ? 'Another app' : app.name;
  $('head-icon').replaceWith(Object.assign(appIcon(app, 'large'), { id: 'head-icon' }));
  $('head-name').textContent = name;
  $('head-note').textContent = another ? 'Name an app and say what should change' : headNote(app);
  renderHeadActions(app);
  renderThread(app, another);
  renderComposer(app, another);
  if (first) { $('prompt').value = draft(current).text; grow(); renderFiles(); syncSend(); }
}

function headNote(app) {
  if (app.group === 'other') return 'Can’t be changed yet';
  if (app.group === 'web') return state.browserConnected ? 'Changes the tab you have open in Chrome' : 'Chrome isn’t connected';
  const saved = app.changes ? `${app.changes} ${app.changes === 1 ? 'change' : 'changes'} saved` : '';
  return [app.note, saved].filter(Boolean).join(', ');
}

function renderHeadActions(app) {
  const actions = [];
  const menu = $('app-menu');
  glide(menu);
  if (app && app.group === 'ready') {
    const empty = !(state.chats[app.id] || []).length;
    if (app.state === 'enable' && !empty) actions.push(el('button', { class: 'button small primary', type: 'button', text: `Restart ${app.name}`, disabled: !!runFor(app.id), onclick: () => act('enable-app', { app: app.id }) }));
    if (app.state === 'closed' && !empty) actions.push(el('button', { class: 'button small', type: 'button', text: `Open ${app.name}`, onclick: () => act('open-app', { app: app.id }) }));
    if (app.state === 'missing' && app.download) actions.push(el('button', { class: 'button small', type: 'button', text: `Get ${app.name}`, onclick: () => act('open-link', { link: app.id }) }));
    if (app.changes) actions.push(el('button', { class: 'button small quiet', type: 'button', disabled: !!runFor(app.id), onclick: () => act('undo', { app: app.id }) }, svg(ICONS.undo), document.createTextNode('Undo')));
    if (['ready', 'closed', 'connecting'].includes(app.state)) {
      const item = (icon, text, onclick, extra = {}) => el('button', { class: 'menu-item', type: 'button', role: 'menuitem', ...extra, onclick: () => { menu.hidePopover(); onclick(); } }, svg(icon), document.createTextNode(text));
      fill(menu, ...[
        app.state !== 'closed' && item(ICONS.open, `Show ${app.name}`, () => act('open-app', { app: app.id })),
        item(ICONS.plug, 'Reconnect', () => act('enable-app', { app: app.id })),
        el('hr'),
        item(ICONS.restore, `Restore ${app.name}’s original look`, () => act('reset', { app: app.id }), { disabled: !app.changes }),
        item(ICONS.off, `Turn off changes in ${app.name}`, () => act('disable-app', { app: app.id }), { class: 'menu-item danger' }),
      ].filter(Boolean));
      actions.push(el('button', { class: 'icon-button', type: 'button', 'aria-label': `More for ${app.name}`, 'aria-haspopup': 'menu', popovertarget: 'app-menu' }, svg(ICONS.more)));
    }
  }
  if (app && app.group === 'web' && app.changes) actions.push(el('button', { class: 'button small quiet', type: 'button', onclick: () => act('undo', { app: app.id }) }, svg(ICONS.undo), document.createTextNode('Undo')));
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
function handoffText(h) {
  const how = [h.model, h.effort && `${h.effort.toLowerCase()} thinking`].filter(Boolean).join(', ');
  return `Sent your request to ${h.agent}${how ? ` (${how})` : ''}`;
}
function handoffDetail(h, appName) {
  return `Along with your message, BeeDazzle told ${h.agent} which app to change (${appName || 'this one'}), your last few requests here${h.files ? `, the ${h.files === 1 ? 'file' : `${h.files} files`} you attached` : ''}, and its rules: change only this app, keep your changes undoable, and never send messages or edit your documents.`;
}
function traceStep(key, i, { what, detail, note, error, ok, ms }) {
  const id = `${key}:${i}`, more = !!(detail || note), open = openSteps.has(id);
  const icon = ok === false ? svg(ICONS.close, 'state') : ok === null ? el('span', { class: 'state spin', 'aria-hidden': 'true' }) : svg(ICONS.check, 'state');
  const head = [icon, el('span', { class: 'what', text: what }), ms ? el('span', { class: 'ms', text: fmtSpan(ms) }) : null, more ? svg(ICONS.chevron, 'chev') : null];
  const li = el('li', { class: 'step' + (ok === false ? ' failed' : ok === null ? ' running' : '') + (open ? ' open' : '') },
    more ? el('button', { class: 'step-head', type: 'button', 'aria-expanded': String(open), onclick: e => {
      const on = !openSteps.has(id); on ? openSteps.add(id) : openSteps.delete(id);
      li.classList.toggle('open', on); e.currentTarget.setAttribute('aria-expanded', String(on));
    } }, ...head) : el('div', { class: 'step-head' }, ...head),
    error ? el('p', { class: 'step-error', text: `Didn’t work: ${error}` }) : null,
    detail ? el('pre', { class: 'step-detail' }, el('code', { text: detail })) : null,
    note ? el('p', { class: 'step-note', text: note }) : null);
  return li;
}
function trace(key, { handoff, steps = [], seconds, live, appName }) {
  const open = live ? !closedTraces.has(key) : openTraces.has(key);
  const n = steps.length, who = handoff?.agent || 'The agent';
  const title = live ? `${who} is working` : `${who} worked for ${fmtSeconds(seconds || 0)}`;
  const box = el('div', { class: 'trace' + (open ? ' open' : '') + (live ? ' live' : '') });
  const list = el('ol', { class: 'trace-steps' },
    handoff ? traceStep(key, 'h', { what: handoffText(handoff), note: handoffDetail(handoff, appName), ok: true }) : null,
    ...steps.map((st, i) => traceStep(key, i, st)));
  box.append(el('button', { class: 'trace-head', type: 'button', 'aria-expanded': String(open), onclick: e => {
    const on = !box.classList.contains('open');
    if (live) on ? closedTraces.delete(key) : closedTraces.add(key); else on ? openTraces.add(key) : openTraces.delete(key);
    box.classList.toggle('open', on); e.currentTarget.setAttribute('aria-expanded', String(on));
  } }, el('span', { class: 'title', text: title }), n ? el('span', { class: 'count', text: `${n} step${n === 1 ? '' : 's'}` }) : null, svg(ICONS.chevron, 'chev')), list);
  return box;
}
function renderThread(app, another) {
  const thread = $('thread');
  const chat = state.chats[current] || [];
  const run = runFor(current);
  const key = JSON.stringify([current, app?.state, app?.changes, state.browserConnected, chat.map(m => [m.id, m.undone])]);
  if (key !== threadKey) {
    const fresh = !threadKey.startsWith(JSON.stringify([current]).slice(0, -1) + ',');
    threadKey = key;
    const near = thread.scrollHeight - thread.scrollTop - thread.clientHeight < 120;
    const lastChange = [...chat].reverse().find(m => m.role === 'change' && !m.undone);
    const items = chat.length ? chat.map(m => { const node = message(m, app, m === lastChange); if (!fresh && !seen.has(m.id)) node.classList.add('enter'); seen.add(m.id); return node; }) : [welcome(app, another)];
    thread.replaceChildren(el('div', { class: 'column' }, ...items, el('div', { id: 'working', class: 'working', hidden: true })));
    if (near || fresh || !chat.length) thread.scrollTop = thread.scrollHeight;
  }
  const working = $('working');
  working.hidden = !run;
  if (!run) { working.replaceChildren(); return; }
  // While it works: the steps so far (open unless closed), then the bee with what it's doing now.
  const { text = '', steps = [], handoff } = run;
  const running = steps.find(st => st.ok === null);
  const connected = steps.length || /^(Agent connected|Waiting for the agent|Change saved|Agent is handling)/.test(text);
  const live = running ? running.what : connected ? 'Thinking' : handoff ? `Starting ${handoff.agent}` : 'Starting';
  const stepsKey = JSON.stringify([live, steps, handoff]);
  if (working.dataset.key !== stepsKey) {
    const atBottom = thread.scrollHeight - thread.scrollTop - thread.clientHeight < 120 || !working.dataset.key;
    working.dataset.key = stepsKey;
    working.replaceChildren(
      trace(`live:${run.since}`, { handoff, steps: steps.filter(st => st.ok !== null), live: true, appName: app?.name }),
      el('div', { class: 'top', role: 'status' }, el('div', { class: 'crew', role: 'img', 'aria-label': 'Working' }), el('span', { class: 'shimmer', text: live }), el('time')));
    if (atBottom) thread.scrollTop = thread.scrollHeight;
  }
  tick();
}
function tick() {
  const t = document.querySelector('#working time'), run = state && runFor(current);
  if (t && run?.since) t.textContent = fmtElapsed(Math.max(0, Math.round((Date.now() - run.since) / 1000)));
  for (const r of document.querySelectorAll('#apps time[data-since]')) r.textContent = fmtElapsed(Math.max(0, Math.round((Date.now() - Number(r.dataset.since)) / 1000)));
}
setInterval(tick, 1000);

function fileChip(name, remove) {
  return el('span', { class: 'file' + (remove?.loading ? ' loading' : '') }, svg(ICONS.file), el('span', { text: name }),
    remove ? el('button', { type: 'button', 'aria-label': `Remove ${name}`, onclick: remove.onclick }, svg(ICONS.close)) : null);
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
  if (m.role === 'you') return el('div', { class: 'msg you' }, el('div', { class: 'bubble', text: m.text }), m.files?.length ? el('div', { class: 'attached' }, ...m.files.map(f => fileChip(f))) : null);
  if (m.role === 'bee' || m.role === 'error') return el('div', { class: 'msg bee' + (m.role === 'error' ? ' error' : '') }, el('img', { src: '/icon.png', alt: '' }), el('p', {}, ...richText(m.text)));
  if (m.role === 'work') return trace(m.id, { handoff: m.handoff, steps: m.steps || [], seconds: m.seconds, appName: app?.name });
  if (m.role === 'change') return el('div', { class: 'change' + (m.undone ? ' undone' : '') },
    el('span', { class: 'tile' }, svg(ICONS.check)),
    el('div', { class: 'what' }, el('strong', { text: m.title }), m.undone ? el('small', { text: 'Undone' }) : m.detail ? el('small', { text: m.detail }) : null),
    undoable && app ? el('button', { class: 'button small quiet', type: 'button', disabled: !!runFor(app.id), onclick: () => act('undo', { app: app.id }) }, svg(ICONS.undo), document.createTextNode('Undo')) : null);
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
    enable: state.os === 'Linux'
      ? `BeeDazzle can only change apps it started itself. Restarting closes ${app.name} and opens it again, so anything running in it stops. You only do this once: after it, ${app.name} opens ready for your changes from its menu, its dock icon or at login.`
      : `BeeDazzle can only change apps it started itself. Restarting closes ${app.name} and opens it again, so anything running in it stops. BeeDazzle never closes ${app.name} on its own: if you open it yourself later, click Restart here to bring your changes back.`,
    closed: `Open ${app.name} to change it. Your saved changes come back when it opens.`,
    missing: `BeeDazzle can’t find ${app.name} on this computer. Install it, then it shows up here.`,
    connecting: `Restarting ${app.name}…`,
  }[app.state] || (app.group === 'web' ? 'Say what should change on the page you have open. The change stays for that site until you undo it.' : 'Describe it in your own words. Changes stay until you undo them, and come back whenever the app reopens.');
  const canAsk = app.state === 'ready';
  const ideas = canAsk ? (state.suggestions?.[app.id] || []) : [];
  const next = app.group !== 'ready' ? null
    : app.state === 'enable' ? el('button', { class: 'button primary', type: 'button', text: `Restart ${app.name}`, disabled: !!runFor(app.id), onclick: () => act('enable-app', { app: app.id }) })
    : app.state === 'closed' ? el('button', { class: 'button', type: 'button', text: `Open ${app.name}`, onclick: () => act('open-app', { app: app.id }) })
    : null;
  return el('div', { class: 'welcome' }, appIcon(app, 'huge'),
    el('h2', { text: app.group === 'web' ? 'What should change on this site?' : app.state === 'enable' ? `Restart ${app.name} to change it` : `What should change in ${app.name}?` }),
    el('p', { text: intro }),
    next ? el('div', { class: 'actions' }, next) : null,
    ideas.length ? el('div', { class: 'actions' }, ...ideas.map(idea => el('button', { class: 'button', type: 'button', text: idea, onclick: () => { $('prompt').value = idea; grow(); $('prompt').focus(); syncSend(); } }))) : null);
}

// ---------- composer ----------
function renderComposer(app, another) {
  const agent = agentOf(state.selectedAgent), anyReady = state.agents.some(a => a.ready);
  const usable = another || (app.group === 'ready' && app.state === 'ready') || (app.group === 'web' && state.browserConnected);
  $('composer').hidden = !another && app.group === 'other';
  const busyHere = !!ownRun(current);
  let note = '';
  if (!anyReady) note = 'Sign in to Claude Code or Codex first (Settings)';
  else if (!agent?.ready) note = `${agent?.label || 'This agent'} isn’t signed in`;
  else if (!usable && app?.state === 'enable') note = `Enable ${app.name} first`;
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
function syncSend() {
  const d = draft(current);
  $('send').disabled = !!$('send').dataset.blocked || dict.on || !$('prompt').value.trim() || d.files.some(f => f.uploading);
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
const MENUS = { model: ['model-menu', 'model'] };
const menuItems = menu => [...menu.querySelectorAll('.menu-item:not(:disabled)')];
function openMenu(name) {
  closeMenus();
  const [menuId, triggerId] = MENUS[name], menu = $(menuId), trigger = $(triggerId);
  const left = trigger.getBoundingClientRect().left - $('composer').getBoundingClientRect().left - 4;
  menu.style.left = `${Math.max(0, left)}px`;
  menu.hidden = false; menu.classList.add('open');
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
  f.removed = true;
  if (f.id) command('drop-upload', { id: f.id }).catch(() => {});
}
function renderFiles() {
  const list = draft(current);
  $('files').replaceChildren(...list.files.map(f => fileChip(f.name, { loading: f.uploading, onclick: () => { removeFile(list, f); renderFiles(); syncSend(); } })));
}
async function attach(fileList) {
  const list = draft(current);
  for (const file of fileList) {
    if (list.files.length >= 6) { showError('Attach up to 6 files.'); break; }
    if (file.size > 10 * 1024 * 1024) { showError(`${file.name} is larger than 10 MB.`); continue; }
    const entry = { name: file.name, uploading: true }; list.files.push(entry); renderFiles(); syncSend();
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
    await command('ask', { app: id, text: sent.text, uploads: sent.files.map(f => f.id) });
    if (current === id && $('prompt').value === sent.text) { $('prompt').value = ''; d.text = ''; grow(); }
  } catch (e) { showError(e.message); }
  // The shell drops attached files once a request is sent or refused.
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
}
async function startDictation() {
  if (dict.on) return;
  if (!state.account?.signedIn) { dictateCard = true; renderDictateCard(); return; }
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') return showError('This window can’t use a microphone.');
  // Each start is its own run: a stop or a newer start while the mic or the server is still answering wins.
  const run = {};
  Object.assign(dict, { run, on: true, live: false, stopping: false, stopSent: false, app: current, id: null, finals: '', interim: '' });
  const t = $('prompt'); dict.prefix = t.value.replace(/\s+$/, ''); if (dict.prefix) dict.prefix += ' ';
  renderDictate(); syncSend(); $('composer-note').textContent = '';
  let media, id;
  try {
    media = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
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
function levels() {
  const ctx = new AudioContext(), analyser = ctx.createAnalyser();
  analyser.fftSize = 512;
  ctx.createMediaStreamSource(dict.media).connect(analyser);
  dict.ctx = ctx;
  const data = new Uint8Array(analyser.fftSize), bars = [...$('dictate').querySelectorAll('.bars i')];
  let level = 0;
  const step = () => {
    if (!dict.on || dict.ctx !== ctx) return;
    analyser.getByteTimeDomainData(data);
    let sum = 0; for (const v of data) { const x = (v - 128) / 128; sum += x * x; }
    level = Math.max(Math.min(1, Math.sqrt(sum / data.length) * 5), level * .82);
    [.7, 1, .55].forEach((k, i) => { bars[i].style.transform = `scaleY(${(.3 + .7 * level * k).toFixed(3)})`; });
    dict.raf = requestAnimationFrame(step);
  };
  step();
}
// Stop listening: the last piece is sent, the server settles the last words, then it closes.
function stopDictation() {
  if (!dict.on || dict.stopping) return;
  dict.stopping = true;
  if (dict.rec && dict.rec.state !== 'inactive') dict.rec.stop(); else if (dict.id) sendStop(dict.id);
  dict.media?.getTracks().forEach(t => t.stop());
  renderDictate();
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
  const text = dict.prefix + dict.finals;
  draft(dict.app).text = sameApp ? $('prompt').value : text;
  Object.assign(dict, { run: null, on: false, live: false, stopping: false, rec: null, media: null, ctx: null, id: null });
  $('dictate').querySelectorAll('.bars i').forEach(b => { b.style.transform = ''; });
  renderDictate();
  if (state && view === 'chat') renderComposer(appById(current), current === ANOTHER);
  if (error) showError(error);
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
    $('dictate-text').replaceChildren(document.createTextNode('Your browser opened BeeDazzle. Sign in there and check that it shows this code:'), el('span', { class: 'code', text: account.linking.code }));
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

// ---------- settings ----------
function openSettings() { if (dict.on) finishDictation(); saveDraft(); closeMenus(); dictateCard = false; view = 'settings'; localStorage.setItem('bd-view', view); render(state); $('settings').scrollTop = 0; }
function renderSettings() {
  $('chat').hidden = true; $('settings').hidden = false;
  const account = state.account || {};
  $('account-state').replaceChildren(el('i', { class: account.signedIn ? 'on' : '' }), document.createTextNode(account.signedIn ? `Signed in${account.email ? ` as ${account.email}` : ''}` : account.linking ? `Waiting for you to approve code ${account.linking.code} in your browser` : account.message || 'Not signed in'));
  $('account-actions').replaceChildren(
    account.signedIn ? el('button', { class: 'button small', type: 'button', text: 'Sign out', onclick: () => act('account-signout') })
      : account.linking ? el('button', { class: 'button small quiet', type: 'button', text: 'Cancel', onclick: () => act('account-cancel') })
      : el('button', { class: 'button small primary', type: 'button', text: 'Sign in', onclick: () => act('account-link') }));
  $('ext-state').replaceChildren(linkRow({ name: 'Chrome', on: state.browserConnected, status: state.browserConnected ? 'Connected' : 'Not connected',
    detail: state.browserConnected ? 'The BeeDazzle extension is paired with this app' : 'Follow the steps below to add the extension' }));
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
  $('connections-list').replaceChildren(...state.connections.map(c => el('li', {},
    el('span', { class: 'label' }, el('span', { text: c.name })),
    el('button', { class: 'button small', type: 'button', text: 'Copy setup', onclick: () => { pendingCopy = true; act('export-connection', { id: c.id }); } }),
    el('button', { class: 'button small quiet danger', type: 'button', text: 'Revoke', onclick: () => act('revoke-connection', { id: c.id }) }))));
  $('autostart').checked = !!state.autostart;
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
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
  const rows = [...$('apps').querySelectorAll('button.row, button.group-title')].filter(r => !r.closest('[inert]'));
  const i = rows.indexOf(document.activeElement); if (i < 0) return;
  e.preventDefault();
  if (e.key === 'ArrowUp' && i === 0) return $('find').focus();
  rows[Math.min(rows.length - 1, Math.max(0, i + (e.key === 'ArrowDown' ? 1 : -1)))].focus();
});
addEventListener('keydown', e => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); $('find').focus(); $('find').select(); }
  if (e.key === 'Escape' && dict.on) { e.preventDefault(); stopDictation(); }
  else if (e.key === 'Escape' && dictateCard) { dictateCard = false; renderDictateCard(); }
});
addEventListener('pointerdown', e => {
  if (!e.target.closest('#model-menu, #model')) closeMenus();
  if (dictateCard && !state?.account?.linking && !e.target.closest('#dictate-card, #dictate')) { dictateCard = false; renderDictateCard(); }
});
$('another').addEventListener('click', () => pick(ANOTHER));
$('open-settings').addEventListener('click', openSettings);
$('prompt').addEventListener('input', () => { grow(); syncSend(); });
$('prompt').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (dict.on) stopDictation(); else send(); } });
$('composer').addEventListener('submit', e => { e.preventDefault(); send(); });
$('file-input').addEventListener('change', e => { attach([...e.target.files]); e.target.value = ''; });
const composer = $('composer');
composer.addEventListener('dragover', e => { if ($('file-input').disabled) return; e.preventDefault(); composer.classList.add('drop'); });
composer.addEventListener('dragleave', () => composer.classList.remove('drop'));
composer.addEventListener('drop', e => { e.preventDefault(); composer.classList.remove('drop'); if (!$('file-input').disabled) attach([...e.dataTransfer.files]); });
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
$('quit').addEventListener('click', () => act('quit').then(() => gate('BeeDazzle has quit. Open it again from your apps menu.')));

connect();
