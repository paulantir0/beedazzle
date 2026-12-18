// The Mac app's parts of the BeeDazzle window (MAC-WINDOW.md). BeeDazzle.app shows this page in its main
// window (MainWindow.swift, ?frame=mac): the traffic lights sit over the sidebar's brand row, and as the
// page covers the title bar, pressing on the brand row or a header moves the window and a double click
// zooms it, as a title bar would. Settings gets the Mac's own sections from state.mac (desktop/host/mac.mjs):
// the floating bee, Accessibility, Safari and Chrome. Linux and Windows never send state.mac and have no
// window.webkit, so nothing here shows or runs there.
const $ = id => document.getElementById(id);
const native = window.webkit?.messageHandlers?.beedazzleWindow || null;

// ---------- the title bar ----------
// The same places style.css makes draggable in Electron (app-region), which WebKit ignores.
const DRAG = '.titlebar, .brand-row, .head';
const NO_DRAG = 'button, input, a, label, textarea, select, dialog, [popover], .menu, .dictate-card, .head-actions, .find';
if (native) {
  addEventListener('mousedown', e => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || !(e.target instanceof Element) || !e.target.closest(DRAG) || e.target.closest(NO_DRAG)) return;
    e.preventDefault();
    native.postMessage({ op: e.detail === 2 ? 'zoom' : 'drag' });
  });
}

// Mac shortcuts are written with ⌘ (app.js takes Ctrl or ⌘).
if (document.documentElement.classList.contains('frame-mac')) for (const k of document.querySelectorAll('.find kbd')) k.textContent = '⌘K';

// ---------- older WebKit (Safari 16, macOS 13): the "More" menu without popover ----------
// app.js opens its one popover menu with popovertarget and closes it with hidePopover(); where WebKit has no
// popover, those work on an .open class here (mac.css), with the same beforetoggle app.js places it from.
if (!('popover' in HTMLElement.prototype)) {
  document.documentElement.classList.add('no-popover');
  const announce = (menu, newState) => { const e = new Event('beforetoggle'); Object.defineProperty(e, 'newState', { value: newState }); menu.onbeforetoggle?.(e); };
  const show = menu => { if (!menu.classList.contains('open')) { announce(menu, 'open'); menu.classList.add('open'); } };
  const hide = menu => { if (menu.classList.contains('open')) { announce(menu, 'closed'); menu.classList.remove('open'); } };
  Object.assign(HTMLElement.prototype, { showPopover() { show(this); }, hidePopover() { hide(this); }, togglePopover() { if (this.classList.contains('open')) hide(this); else show(this); } });
  addEventListener('click', e => {
    const trigger = e.target instanceof Element ? e.target.closest('[popovertarget]') : null, menu = trigger && $(trigger.getAttribute('popovertarget'));
    if (menu) { e.preventDefault(); menu.togglePopover(); }
  }, true);
  // As a popover closes: a press anywhere else, or Escape.
  addEventListener('pointerdown', e => { for (const menu of document.querySelectorAll('[popover].open')) if (!menu.contains(e.target) && !e.target.closest?.('[popovertarget]')) hide(menu); }, true);
  addEventListener('keydown', e => { if (e.key === 'Escape') for (const menu of document.querySelectorAll('[popover].open')) hide(menu); }, true);
}

// ---------- what BeeDazzle.app asks of the page ----------
let state = null, pending = '';
window.beeDazzleMac = {
  // An app's chat ('discord', 'web', …), 'home', 'settings', or 'mac' (Settings at the Mac sections). Before the
  // first state arrives, it waits for it.
  show(where) { pending = String(where || ''); apply(); },
  // In full screen the traffic lights hide, and the brand moves back to the edge.
  fullScreen(on) { document.documentElement.classList.toggle('mac-fullscreen', !!on); },
  // The window closed: dictation stops as Escape stops it (app.js), so the microphone isn't left on.
  hidden() { if ($('dictate')?.getAttribute('aria-pressed') === 'true') dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); },
};
function apply() {
  if (!pending || !state || !window.beeDazzleWindow) return;
  const where = pending; pending = '';
  if (where !== 'mac') { window.beeDazzleWindow.open(where); return; }
  window.beeDazzleWindow.open('settings');
  requestAnimationFrame(() => $('mac-bee-title')?.scrollIntoView({ block: 'start' }));
}
addEventListener('beedazzle:render', e => { state = e.detail; render(); renderBox(); apply(); });

// ---------- Settings: the Mac sections ----------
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
const svg = paths => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 20 20'); s.setAttribute('aria-hidden', 'true'); s.innerHTML = paths; return s; };
const ICONS = {
  person: '<circle cx="10" cy="4.75" r="1.75"/><path d="M4 7.75c2 .6 4 .9 6 .9s4-.3 6-.9M10 8.65v3.6M7.25 17l2.75-4.75L12.75 17"/>',
  safari: '<circle cx="10" cy="10" r="7"/><path d="m12.75 7.25-1.6 3.9-3.9 1.6 1.6-3.9Z"/>',
};

async function command(op, extra = {}) {
  const response = await fetch('/api/command', { method: 'POST', headers: { 'content-type': 'application/json', 'x-beedazzle-session': sessionStorage.getItem('bd-session') || '' }, body: JSON.stringify({ type: 'mac', op, ...extra }) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'Something went wrong.');
}
let note = '';
const act = (op, extra) => { note = ''; key = ''; boxKey = ''; pickKey = ''; render(); renderBox(); return command(op, extra).catch(e => { note = e.message; key = ''; boxKey = ''; pickKey = ''; render(); renderBox(); }); };
// An app's icon where the state has one (Discord, Notion, the Mac apps turned on), else its first letter.
const BUNDLES = { 'com.hnc.Discord': 'discord', 'notion.id': 'notion' };
const iconOf = id => state?.mac?.icons?.[BUNDLES[id] || `mac:${id}`] || null;
const appTile = (name, icon) => icon ? el('span', { class: 'app-icon', 'aria-hidden': 'true' }, el('img', { src: icon, alt: '' }))
  : el('span', { class: 'app-icon', 'aria-hidden': 'true', text: [...String(name).trim()][0]?.toUpperCase() || '?' });

// A row like Settings' Chrome and agent rows: a tile, a name with a detail line, and what's on the right.
const row = ({ tile, name, detail, end, cls = '' }) => el('li', { class: cls }, tile, el('span', { class: 'label' }, el('span', { text: name }), detail ? el('small', { text: detail }) : null), ...[end].flat());
const pill = (on, text) => el('span', { class: on ? 'link-state on' : 'link-state' }, el('i'), document.createTextNode(text));
const toggle = (id, label, on, op) => el('label', { class: 'switch mac-switch', title: on ? 'On: click to turn it off' : 'Off: click to turn it on' },
  el('input', { id, type: 'checkbox', role: 'switch', checked: on, 'aria-label': label, 'data-key': id, onchange: e => act(op, { on: e.target.checked }) }), el('span', { class: 'track', 'aria-hidden': 'true' }));

// ---------- the floating bee's box (/box) on a Mac ----------
// The box is the window's page (app.js, box mode) for the box's app: the last app in front that isn't BeeDazzle
// (SideToggle.swift says which, in the state's bee, with its name and kind). The Mac adds: its list of open apps
// when there is no app (app.js leaves #box-picker to this file on a Mac), Turn on for an app the bee hasn't changed
// yet (the window doesn't list it), and under the chat, Accessibility for an app changed through its own controls,
// or a note for a Java app.
const boxMode = location.pathname === '/box';
let boxKey = '', pickKey = '';
function renderBox() {
  if (!boxMode || !state?.mac) return;
  const bee = state.bee || {}, info = bee.mac || {}, ax = state.mac.accessibility || {};
  const listed = !!bee.app && state.apps.some(a => a.id === bee.app), name = info.name || 'this app';
  if (!listed) renderPicker(bee);
  // Not turned on yet: the app's name still switches to the list of open apps (app.js turns it off without an app).
  const off = !!bee.app && !listed && !!info.kind;
  if (off && $('box-switch')) $('box-switch').disabled = false;
  const next = JSON.stringify([bee.app, listed, info, ax.granted, note]);
  if (next === boxKey) return;
  boxKey = next;
  let card = $('mac-box-card'), line = $('mac-box-line');
  if (!card) { card = el('div', { id: 'mac-box-card', class: 'box-picker mac-box-card' }); $('box-picker').after(card); }
  if (!line) { line = el('div', { id: 'mac-box-line', class: 'mac-box-line' }); $('box-foot').after(line); }
  // Not turned on yet: the app's name, and Turn on (Restart for an app BeeDazzle reopens to reach its web frontend).
  card.hidden = !off;
  if (off) {
    $('box-picker').hidden = true;
    $('box-name').textContent = info.name || 'This app';
    if (info.icon) $('box-icon').replaceWith(el('span', { id: 'box-icon', class: 'app-icon large', 'aria-hidden': 'true' }, el('img', { src: info.icon, alt: '' })));
    $('box-note').textContent = 'Not turned on yet';
    const electron = info.kind === 'electron';
    card.replaceChildren(el('div', { class: 'welcome' },
      el('h2', { text: electron ? `Restart ${name} to change it` : `Turn on BeeDazzle for ${name}` }),
      el('p', { text: electron ? `BeeDazzle reopens ${name} once so it can reach its interface. After that, open it as usual.`
        : info.kind === 'java' ? `BeeDazzle changes ${name} from inside while it runs. Reconnect after you restart it.`
        : `BeeDazzle changes ${name} through the controls it offers to Accessibility, without restarting it.` }),
      el('div', { class: 'actions' }, el('button', { class: 'button primary', type: 'button', text: electron ? `Restart ${name}` : `Turn on for ${name}`, onclick: () => act('enable-bee') })),
      note ? el('p', { class: 'fine mac-note', role: 'status', text: note }) : null));
  }
  // Changed through its own controls: whether Accessibility lets this copy of BeeDazzle do that.
  const parts = !listed ? [] : info.kind === 'native' ? (ax.granted
    ? [el('span', { class: 'state-line' }, el('i', { class: 'on' }), document.createTextNode('Accessibility is allowed for BeeDazzle'))]
    : [el('span', { class: 'state-line' }, el('i'), document.createTextNode('Accessibility is off for BeeDazzle')),
      // BeeDazzle.app reads it again every two seconds, so this line changes by itself once it is allowed.
      el('button', { class: 'button small primary', type: 'button', text: 'Settings…', title: 'Allow BeeDazzle in System Settings → Privacy & Security → Accessibility', onclick: () => act('accessibility') })])
    : info.kind === 'java' ? [el('span', { class: 'fine', text: 'Changes go into this Java app while it runs. Reconnect after you restart it.' })] : [];
  line.hidden = !parts.length;
  line.replaceChildren(...parts);
}

// No app in the box (nothing was in front yet, the menu bar's Choose an open app…, or the box's switch button): the
// open apps, from Swift's list. Choosing one brings it forward and opens the box for it (open-bee); Safari and
// Chrome open their own box, which is how websites are changed on a Mac.
function renderPicker(bee) {
  const running = state.mac.running || [], box = $('box-picker');
  const next = JSON.stringify([bee.app || '', running.map(a => [a.id, a.name, !!iconOf(a.id)]), note]);
  if (!box || (next === pickKey && box.querySelector(':scope > .mac-picker'))) return;
  pickKey = next;
  // An app the window doesn't list yet (BeeDazzle just started): its Turn on card shows once it knows the app.
  const list = bee.app ? [el('p', { class: 'group-hint', text: 'Getting your apps ready…' })]
    : [el('div', { class: 'group-title', text: 'Choose an open app' }),
      ...(running.length ? running.map(a => el('button', { class: 'row', type: 'button', 'data-id': a.id, title: `Change ${a.name}`, onclick: () => act('open-bee', { id: a.id }) },
        appTile(a.name, iconOf(a.id)), el('span', { class: 'name', text: a.name })))
        : [el('p', { class: 'group-hint', text: 'No app windows are open. Open an app, then choose it here.' })]),
      note ? el('p', { class: 'fine mac-note', role: 'status', text: note }) : null];
  box.replaceChildren(...[box.glider, el('div', { class: 'mac-picker' }, ...list)].filter(Boolean));
}

let key = '';
function render() {
  if (boxMode) return;
  const mac = state?.mac, anchor = $('app-title')?.closest('section');
  let box = $('mac-settings');
  if (!mac || !anchor) { box?.remove(); key = ''; return; }
  const next = JSON.stringify([mac, note]);
  if (next === key && box) return;
  key = next;
  const focused = document.activeElement?.closest?.('#mac-settings [data-key]')?.dataset.key;
  const picked = $('mac-running')?.value;
  if (!box) { box = el('div', { id: 'mac-settings', class: 'mac-settings' }); anchor.before(box); }
  const ax = mac.accessibility || {}, running = mac.running || [], apps = mac.apps || [];

  const bee = el('section', { class: 'setting', 'aria-labelledby': 'mac-bee-title' },
    el('h2', { id: 'mac-bee-title', text: 'The floating bee' }),
    el('ul', { class: 'rows links' }, row({
      tile: el('span', { class: mac.sideBee ? 'mac-tile bee on' : 'mac-tile bee' }, el('img', { src: '/cat-bee.png', alt: '' })),
      name: 'Show the bee', detail: 'A small bee that floats above your apps. Drag it anywhere, and click it to change the app you were using.',
      end: toggle('mac-side-bee', 'Show the floating bee', !!mac.sideBee, 'side-bee'),
    })),
    el('p', { class: 'fine', text: 'It works with Mac apps and games too. Changes stay on this Mac.' }),
    apps.length ? el('h3', { class: 'mac-sub', text: 'Apps you turned on' }) : null,
    apps.length ? el('ul', { class: 'rows' }, ...apps.map(a => row({ name: a.name, end: el('button', { class: 'button small quiet danger', type: 'button', text: 'Turn off', 'data-key': `off:${a.app}`, 'aria-label': `Turn off BeeDazzle for ${a.name}`, onclick: () => act('disable-mac-app', { app: a.app }) }) }))) : null,
    el('h3', { class: 'mac-sub', text: 'Change an app that won’t come to the front' }),
    el('div', { class: 'inline-form' },
      el('select', { id: 'mac-running', class: 'field mac-select', 'aria-label': 'An open app', 'data-key': 'mac-running', disabled: !running.length },
        ...(running.length ? running.map(a => el('option', { value: a.id, text: a.name, selected: a.id === picked })) : [el('option', { value: '', text: 'No app windows are open' })])),
      el('button', { class: 'button small', type: 'button', text: 'Open the box', 'data-key': 'mac-open-bee', disabled: !running.length, onclick: () => { const id = $('mac-running').value; if (id) act('open-bee', { id }); } }),
      el('button', { class: 'button small quiet', type: 'button', text: 'Check again', 'data-key': 'mac-running-refresh', onclick: () => act('running') })),
    el('p', { class: 'fine' }, document.createTextNode('Like some games: choose it here and the bee’s box opens for it. To try BeeDazzle without your own apps, '),
      el('button', { class: 'link', type: 'button', text: 'open the local demo', 'data-key': 'mac-demo', onclick: () => act('demo') }), document.createTextNode('.')),
    note ? el('p', { class: 'fine mac-note', role: 'status', text: note }) : null);

  const access = el('section', { class: 'setting', 'aria-labelledby': 'mac-ax-title' },
    el('h2', { id: 'mac-ax-title', text: 'Accessibility' }),
    el('ul', { class: 'rows links' }, row({
      tile: el('span', { class: ax.granted ? 'plug on' : 'plug' }, svg(ICONS.person)),
      name: 'Accessibility', detail: ax.granted ? 'Allowed for this copy of BeeDazzle' : 'Needed to change Mac apps through their own controls',
      end: pill(ax.granted, ax.granted ? 'Allowed' : 'Not allowed'), cls: ax.granted ? 'on' : '',
    })),
    el('div', { class: 'inline-form' },
      ax.granted ? null : el('button', { class: 'button small primary', type: 'button', text: 'Open System Settings', 'data-key': 'mac-ax-open', onclick: () => act('accessibility') }),
      el('button', { class: 'button small', type: 'button', text: 'Check again', 'data-key': 'mac-ax-check', onclick: () => act('accessibility-check') }),
      el('button', { class: 'button small quiet', type: 'button', text: 'Show BeeDazzle in Finder', 'data-key': 'mac-ax-reveal', onclick: () => act('reveal-app') })),
    el('p', { class: 'fine' }, document.createTextNode('After an update, macOS may keep the old entry: remove BeeDazzle from the list in System Settings, then add this copy again'),
      ...(ax.path ? [document.createTextNode(': '), el('code', { text: ax.path })] : []), document.createTextNode('.')));

  const browsers = el('section', { class: 'setting', 'aria-labelledby': 'mac-browsers-title' },
    el('h2', { id: 'mac-browsers-title', text: 'Safari and Chrome' }),
    el('p', { class: 'fine', text: 'The bee can restyle the site in your Safari or Chrome tab without the extension. Turn on one setting in the browser you use:' }),
    el('ol', { class: 'steps' },
      el('li', {}, el('strong', { text: 'Safari: ' }), document.createTextNode('Settings → Advanced, show features for web developers. Then Settings → Developer, turn on Allow JavaScript from Apple Events.')),
      el('li', {}, el('strong', { text: 'Chrome: ' }), document.createTextNode('View → Developer → Allow JavaScript from Apple Events.'))),
    el('p', { class: 'fine', text: 'The first time, macOS asks whether BeeDazzle may control the browser. You can change that in System Settings → Privacy & Security → Automation.' }),
    el('ul', { class: 'rows links' }, row({
      tile: el('span', { class: mac.restoreSites ? 'plug on' : 'plug' }, svg(ICONS.safari)),
      name: 'Bring website styles back', detail: 'When you return to a site you styled, while the bee is on. Each browser keeps its own.',
      end: toggle('mac-restore', 'Bring website styles back when I return to a site', !!mac.restoreSites, 'restore-sites'),
    })));

  box.replaceChildren(bee, access, browsers);
  if (focused) box.querySelector(`[data-key="${CSS.escape(focused)}"]`)?.focus();
}
