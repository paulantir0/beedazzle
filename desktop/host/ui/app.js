// The BeeDazzle window on Linux and Windows. Everything shown comes from the shell's state
// stream; replies and names come from agents and apps, so they are only ever set as text.
const $ = id => document.getElementById(id);
const APPS = { discord: 'Discord', notion: 'Notion' };
let session = sessionStorage.getItem('bd-session');
let state = null, app = sessionStorage.getItem('bd-app') === 'notion' ? 'notion' : 'discord';
let pendingCopy = false;
const drafts = { discord: { text: '', files: [] }, notion: { text: '', files: [] } };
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
    try {
      const response = await fetch(`/api/events?page=${pageId}`, { headers: { 'x-beedazzle-session': session } });
      if (response.status === 401) return gate('Open BeeDazzle again from your apps menu.');
      if (!response.ok || !response.body) throw new Error('stream');
      delay = 500;
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += value;
        let end;
        while ((end = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, end).trim(); buffer = buffer.slice(end + 1);
          if (!line) continue;
          const message = JSON.parse(line);
          if (message.type === 'quit') { reader.cancel().catch(() => {}); return closeWindow(); }
          render(message);
        }
      }
    } catch {}
    gate('BeeDazzle is not running. Open it again from your apps menu.');
    await new Promise(r => setTimeout(r, delay)); delay = Math.min(delay * 2, 5000);
  }
}

function el(tag, text, attrs = {}) { const node = document.createElement(tag); if (text != null) node.textContent = text; Object.assign(node, attrs); return node; }
function button(text, onClick, cls) { const b = el('button', text); if (cls) b.className = cls; b.addEventListener('click', onClick); return b; }

function render(next) {
  state = next;
  $('gate').hidden = true; $('app').hidden = false;
  const ready = state.agents.some(a => a.ready);
  $('status').textContent = state.status; $('status').classList.toggle('ready', ready && !state.busy);
  paintError();
  $('restart').hidden = state.companion !== 'stopped';

  // Pairing
  $('pairing').hidden = !state.pairing;
  if (state.pairing) $('pair-code').textContent = state.pairing.code;

  // Agent picker
  const select = $('agent'), options = state.agents.length ? state.agents : [{ name: 'codex', installed: false, ready: false }, { name: 'claude', installed: false, ready: false }];
  const label = a => `${a.name === 'codex' ? 'Codex' : 'Claude Code'} · ${a.ready ? 'ready' : a.installed ? 'sign in' : 'not installed'}`;
  if (select.dataset.key !== JSON.stringify(options) || document.activeElement !== select) {
    select.replaceChildren(...options.map(a => el('option', label(a), { value: a.name })));
    select.dataset.key = JSON.stringify(options);
  }
  select.value = state.selectedAgent;
  $('agent-hint').hidden = ready;

  renderApp();

  // Browser
  $('browser-state').textContent = state.browserConnected ? '● Chrome connected' : 'Not connected';
  $('extension-dir').textContent = state.extensionDir;

  // Connections
  $('export').hidden = !state.connectionExport;
  if (state.connectionExport && pendingCopy) { pendingCopy = false; copy(state.connectionExport.setup || state.connectionExport.config, 'Setup copied. Paste it into your agent.'); }
  $('activity').hidden = !state.externalActivity; $('activity').textContent = state.externalActivity ? 'Last agent call: ' + state.externalActivity : '';
  $('connections').hidden = !state.connections.length;
  $('connections-title').textContent = `Connected agents (${state.connections.length})`;
  $('connections-list').replaceChildren(...state.connections.map(c => {
    const li = el('li'); li.append(el('span', c.name), button('Copy setup', () => { pendingCopy = true; act('export-connection', { id: c.id }); }), button('Revoke', () => act('revoke-connection', { id: c.id })));
    return li;
  }));

  $('autostart').checked = state.autostart;
  $('about').textContent = `BeeDazzle for ${state.os}`;
}

function renderApp() {
  const name = APPS[app], info = state.installedApps.find(a => a.app === app) || { status: 'checking', message: 'Looking for your app…', installed: false, enabled: false, changes: 0 };
  const target = app + ':installed', ready = info.status === 'ready', agentReady = state.agents.some(a => a.ready);
  for (const id of Object.keys(APPS)) $('tab-' + id).setAttribute('aria-selected', String(id === app));
  $('app-dot').className = 'dot' + (ready ? ' ready' : info.installed ? '' : ' off');
  $('app-title').textContent = ready ? `Connected to ${name}` : `${name} on this computer`;
  $('app-changes').textContent = info.enabled ? `${info.changes} saved` : '';
  const noLinux = app === 'notion' && !state.downloads?.notion;
  // The companion's text for an app it can't find is written for the Mac app; here the app is usually just not installed.
  $('app-message').textContent = !info.installed && noLinux ? 'Notion has no official Linux app, so BeeDazzle can’t change it here. Use Notion in Chrome with the extension instead.'
    : info.status === 'missing' ? `BeeDazzle can’t find ${name} on this computer. Install it, then click Refresh apps.` : info.message;
  $('app-enable-note').hidden = !(info.installed && !info.enabled);
  $('app-enable-note').textContent = `BeeDazzle will reopen ${name} once to connect. After that, open it as usual; saved changes come back while BeeDazzle is running.`;
  const actions = [];
  if (info.installed && !info.enabled) actions.push(button(`Enable & reopen ${name}`, () => act('enable-app', { app }), 'primary'));
  else if (info.installed) {
    actions.push(button(`Open ${name}`, () => act('open-app', { app })));
    if (info.status !== 'connecting') actions.push(button('Reconnect', () => act('enable-app', { app })));
    actions.push(button(`Disable changes in ${name}`, () => act('disable-app', { app }), 'link'));
  } else {
    if (state.downloads?.[app]) actions.push(button(`Get ${name} ↗`, () => act('open-link', { link: app })));
    actions.push(button('Refresh apps', () => act('refresh-apps')));
  }
  for (const b of actions) if (state.busy && b.textContent !== 'Refresh apps') b.disabled = true;
  $('app-actions').replaceChildren(...actions);

  const prompt = $('prompt');
  prompt.placeholder = app === 'discord' ? 'Try: Hide the member list and make messages easier to read.' : 'Try: Turn the sidebar into a compact top navigation bar.';
  renderFiles();
  const mine = state.busy && state.progress?.target === target;
  $('progress').hidden = !mine || !state.progress?.detail; $('progress').textContent = mine ? state.progress.detail || '' : '';
  $('ask').textContent = state.busy ? 'Working…' : state.submitting === target ? 'Sending…' : `Change ${name}`;
  $('ask').disabled = state.busy || !!state.submitting || !ready || !agentReady || !prompt.value.trim();
  $('stop').hidden = !state.busy;
  $('undo').disabled = $('reset').disabled = state.busy || !ready;
  const reply = state.replies[target];
  $('reply').hidden = !reply?.text; $('reply').textContent = reply?.text || ''; $('reply').classList.toggle('error', !!reply?.error);
}

// Removing a chip frees the file in the shell too; one still uploading is freed when it lands.
function removeFile(list, f) {
  const i = list.files.indexOf(f); if (i >= 0) list.files.splice(i, 1);
  f.removed = true;
  if (f.id) command('drop-upload', { id: f.id }).catch(() => {});
}
function renderFiles() {
  $('files').replaceChildren(...drafts[app].files.map(f => {
    const chip = el('span', f.uploading ? `${f.name} …` : f.name);
    chip.append(button('×', () => { removeFile(drafts[app], f); renderFiles(); }));
    chip.lastChild.setAttribute('aria-label', `Remove ${f.name}`);
    return chip;
  }));
}

async function attach(fileList) {
  const list = drafts[app];
  for (const file of fileList) {
    if (list.files.length >= 6) { showError('Attach up to 6 files.'); break; }
    if (file.size > 10 * 1024 * 1024) { showError(`${file.name} is larger than 10 MB.`); continue; }
    const entry = { name: file.name, uploading: true }; list.files.push(entry); renderFiles();
    try {
      const data = await call(`/api/upload?page=${pageId}&name=${encodeURIComponent(file.name)}`, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: file });
      Object.assign(entry, { id: data.id, name: data.name, uploading: false });
      if (entry.removed) command('drop-upload', { id: data.id }).catch(() => {});
    } catch (e) { if (!entry.removed) { removeFile(list, entry); showError(e.message); } }
    renderFiles();
  }
}

async function copy(text, done) {
  try { await navigator.clipboard.writeText(text); $('copy-status').textContent = done; }
  catch { $('copy-status').textContent = 'Copying was blocked. Click Copy again.'; }
}

// Wiring
for (const id of Object.keys(APPS)) $('tab-' + id).addEventListener('click', () => {
  drafts[app].text = $('prompt').value; app = id; sessionStorage.setItem('bd-app', app); $('prompt').value = drafts[app].text; if (state) renderApp();
});
$('prompt').addEventListener('input', () => { drafts[app].text = $('prompt').value; if (state) renderApp(); });
$('prompt').addEventListener('keydown', e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !$('ask').disabled) $('ask').click(); });
$('file-input').addEventListener('change', e => { attach([...e.target.files]); e.target.value = ''; });
const composer = $('composer');
composer.addEventListener('dragover', e => { e.preventDefault(); composer.classList.add('drop'); });
composer.addEventListener('dragleave', () => composer.classList.remove('drop'));
composer.addEventListener('drop', e => { e.preventDefault(); composer.classList.remove('drop'); attach([...e.dataTransfer.files]); });
$('ask').addEventListener('click', async () => {
  const target = app + ':installed', draft = drafts[app];
  if (draft.files.some(f => f.uploading)) return showError('Wait for your files to finish attaching.');
  const sent = { text: $('prompt').value, files: draft.files.slice() };
  try {
    await command('ask', { target, text: sent.text, uploads: sent.files.map(f => f.id) });
    if (drafts[app] === draft && $('prompt').value === sent.text) { $('prompt').value = ''; draft.text = ''; }
    draft.files = draft.files.filter(f => !sent.files.includes(f)); renderFiles(); if (state) renderApp();
  } catch (e) {
    // The shell drops attached files once a request is sent or refused; attach them again.
    draft.files = draft.files.filter(f => !sent.files.includes(f)); renderFiles();
    showError(e.message);
  }
});
$('stop').addEventListener('click', () => act('cancel'));
$('undo').addEventListener('click', () => act('undo', { target: app + ':installed' }));
$('reset').addEventListener('click', () => act('reset', { target: app + ':installed' }));
$('agent').addEventListener('change', e => act('select-agent', { name: e.target.value }));
$('agents-refresh').addEventListener('click', () => act('agents'));
$('pair-allow').addEventListener('click', () => act('approve-pair', { id: state.pairing.id }));
$('pair-deny').addEventListener('click', () => act('deny-pair'));
$('error-dismiss').addEventListener('click', () => { localError = ''; if (state) state.error = ''; paintError(); act('dismiss-error'); });
$('restart').addEventListener('click', () => act('restart-companion'));
$('open-extensions').addEventListener('click', () => act('open-extensions-page'));
$('open-extension-folder').addEventListener('click', () => act('open-extension-folder'));
$('setup-guide').addEventListener('click', () => act('open-link', { link: 'setup' }));
$('connect-form').addEventListener('submit', e => { e.preventDefault(); pendingCopy = true; $('copy-status').textContent = ''; act('create-connection', { name: $('connect-name').value }); });
$('copy-config').addEventListener('click', () => copy(state.connectionExport.config, 'MCP JSON copied. Paste it into your agent’s MCP settings.'));
$('copy-http').addEventListener('click', () => copy(`URL: ${state.connectionExport.url}\nAuthorization: Bearer ${state.connectionExport.token}`, 'HTTP credentials copied.'));
$('autostart').addEventListener('change', e => act('autostart', { on: e.target.checked }));
$('quit').addEventListener('click', () => act('quit').then(() => gate('BeeDazzle has quit. Open it again from your apps menu.')));

connect();
