// TamperAgent side panel: the chat UI, the per-site list of mods, and settings.
// In Claude API mode the panel runs the conversation itself. In local-agent mode it sends the
// user's messages to the bridge, and the background worker carries out the agent's requests;
// the panel shows what happened from the shared log in session storage.
import Anthropic from './lib/anthropic.mjs';
import { MODELS, DEFAULT_MODEL, runTurn } from './agent.js';
import { getMods, userScriptsOn, registerAll, editLog } from './shared.js';
import { activeTab, editable, modsFor, modSummary, execTool, deleteMod, setEnabled, readPage, describeTool, describeResult } from './actions.js';

const $ = (id) => document.getElementById(id);
const J = JSON.stringify;

const state = {
  brain: 'cloud',        // 'cloud' or 'local': the user's agents answer (through TamperAgent Cloud or the local bridge); 'api': Claude with the user's key
  bridge: null,          // { connected, agentListening } as reported by the background worker
  waiting: null,         // the "waiting for the agent" line in local mode
  rendered: new Map(),   // local-agent log entry id -> its element in the chat
  apiKey: '',
  model: DEFAULT_MODEL,
  messages: [],          // the Claude conversation for this chat (API mode)
  outlined: new Set(),   // URLs whose outline Claude has already been sent in this chat
  running: false,
  abort: null,
  pageErrors: [],        // errors mods threw on page loads since the last message
};

// ---------- chat lines ----------

function scrollDown() {
  const log = $('log');
  log.scrollTop = log.scrollHeight;
}

function addLine(cls, text) {
  $('empty')?.remove();
  const div = document.createElement('div');
  div.className = `msg ${cls}`;
  div.textContent = text;
  $('log').append(div);
  if (state.waiting && div !== state.waiting) $('log').append(state.waiting); // keep the waiting line last
  scrollDown();
  return div;
}

// Minimal formatting for replies: `code` and **bold**; everything else is plain text.
function renderReply(el, text) {
  el.replaceChildren();
  for (const part of text.split(/(`[^`\n]+`|\*\*[^*\n]+\*\*)/g)) {
    if (!part) continue;
    if (part.length > 2 && part.startsWith('`') && part.endsWith('`')) {
      const code = document.createElement('code');
      code.textContent = part.slice(1, -1);
      el.append(code);
    } else if (part.length > 4 && part.startsWith('**') && part.endsWith('**')) {
      const strong = document.createElement('strong');
      strong.textContent = part.slice(2, -2);
      el.append(strong);
    } else {
      el.append(part);
    }
  }
}

// ---------- Claude API mode ----------

// The context sent with each user message: the page, its saved mods, and recent errors.
async function buildUserMessage(tab, text) {
  const parts = [];
  let outlinedUrl = null;
  if (!state.outlined.has(tab.url)) {
    try {
      parts.push(await readPage(tab));
      state.outlined.add(tab.url);
      outlinedUrl = tab.url;
    } catch (e) {
      parts.push(`<page url=${J(tab.url)} title=${J(tab.title ?? '')}>(could not read this page: ${e?.message || e})</page>`);
    }
  } else {
    parts.push(`<page url=${J(tab.url)} title=${J(tab.title ?? '')}>(outlined earlier in this chat; it may have changed since, so check with query_page)</page>`);
  }
  const mods = await modsFor(tab);
  parts.push(`<saved_mods_for_this_page>\n${mods.map((m) => J(modSummary(m))).join('\n') || 'none'}\n</saved_mods_for_this_page>`);
  if (state.pageErrors.length) {
    const errs = state.pageErrors.splice(0).map((e) => `${e.modName} on ${e.url}: ${e.message}`).join('\n');
    parts.push(`<errors_since_last_message>\n${errs}\n</errors_since_last_message>`);
  }
  parts.push(`<request>\n${text}\n</request>`);
  return { content: parts.join('\n\n'), outlinedUrl };
}

function apiErrorText(e) {
  if (e instanceof Anthropic.AuthenticationError) return 'Your API key was rejected. Check it in settings.';
  if (e instanceof Anthropic.PermissionDeniedError) return 'This API key is not allowed to use that model.';
  if (e instanceof Anthropic.RateLimitError) return 'Rate limited by the Claude API. Wait a moment and try again.';
  if (e instanceof Anthropic.APIConnectionError) return 'Could not reach the Claude API. Check your connection.';
  if (e instanceof Anthropic.APIError) return `Claude API error${e.status ? ` ${e.status}` : ''}: ${e.message}`;
  return e?.message || String(e);
}

async function sendToClaude(text, tab) {
  addLine('user', text);
  state.running = true;
  state.abort = new AbortController();
  renderComposer();

  const mark = state.messages.length;
  const { content, outlinedUrl } = await buildUserMessage(tab, text);
  state.messages.push({ role: 'user', content });

  const client = new Anthropic({ apiKey: state.apiKey, dangerouslyAllowBrowser: true });
  let reply = null;
  let replyText = '';
  let working = addLine('notice working', 'Thinking');
  const tools = [];

  const onEvent = (ev) => {
    working?.remove();
    working = null;
    if (ev.type === 'text') {
      if (!reply) {
        reply = addLine('assistant', '');
        replyText = '';
      }
      replyText += ev.delta;
      renderReply(reply, replyText);
      scrollDown();
    } else if (ev.type === 'tool') {
      reply = null;
      tools.push({ ...ev, line: addLine('tool working', describeTool(ev.name, ev.input)) });
    } else if (ev.type === 'tool_result') {
      const t = tools.find((x) => x.name === ev.name && !x.done);
      if (t) {
        t.done = true;
        t.line.className = `msg tool ${ev.isError ? 'error' : 'done'}`;
        t.line.textContent = describeResult(ev.name, t.input, ev.content, ev.isError);
      }
      reply = null;
      working = addLine('notice working', 'Thinking');
    } else if (ev.type === 'notice') {
      addLine('notice', ev.text);
    }
  };

  try {
    await runTurn({
      Anthropic,
      client,
      model: state.model,
      messages: state.messages,
      signal: state.abort.signal,
      execTool: (name, input) => execTool(name, input, tab),
      onEvent,
    });
  } catch (e) {
    const nothingHappened = state.messages.length === mark + 1;
    addLine(state.abort.signal.aborted ? 'notice' : 'notice error', state.abort.signal.aborted ? 'Stopped.' : apiErrorText(e));
    if (nothingHappened) {
      // Forget the failed message so a retry starts clean.
      state.messages.length = mark;
      if (outlinedUrl) state.outlined.delete(outlinedUrl);
      if (!$('input').value) $('input').value = text;
    }
  } finally {
    working?.remove();
    for (const t of tools) if (!t.done) t.line.classList.remove('working');
    state.running = false;
    state.abort = null;
    renderComposer();
    renderSite();
  }
}

// ---------- agents (cloud or local bridge) ----------

// The background worker sends it on, so the panel and the keybind menu share one conversation.
async function sendToAgent(text, tab) {
  const answer = await chrome.runtime.sendMessage({ type: 'tamperagent-chat', text, tabId: tab.id }).catch((e) => ({ ok: false, error: String(e?.message || e) }));
  if (answer?.ok === false) {
    addLine('notice error', answer.error);
    if (!$('input').value) $('input').value = text;
    return;
  }
  state.waiting?.remove();
  state.waiting = null;
  state.waiting = addLine('notice working', answer?.agentListening ? 'Your agent is on it' : 'Sent. Your agent picks it up when it next listens');
}

// Shows the agent conversation (written by the background worker).
function renderAgentLog(entries) {
  if (state.brain === 'api') return;
  for (const e of entries) {
    const cls = e.type === 'user' ? 'user' : e.type === 'reply' ? 'assistant' : e.type === 'tool' ? `tool ${e.state ?? 'done'}` : 'notice';
    let el = state.rendered.get(e.id);
    if (!el) {
      if (e.type === 'reply') {
        state.waiting?.remove();
        state.waiting = null;
      }
      el = addLine(cls, '');
      state.rendered.set(e.id, el);
    }
    el.className = `msg ${cls}`;
    if (e.type === 'reply') renderReply(el, e.text);
    else el.textContent = e.text;
  }
  scrollDown();
}

function renderAgentStatus() {
  const el = $('agent-status');
  el.hidden = state.brain === 'api';
  if (el.hidden) return;
  const s = state.bridge;
  const cloud = state.brain === 'cloud';
  let tone;
  let text;
  if (!s) [tone, text] = ['', 'Connecting…'];
  else if (cloud && !s.linked) [tone, text] = ['bad', 'This browser isn\'t linked yet: open settings to link it'];
  else if (!s.connected) [tone, text] = ['bad', cloud ? 'Reconnecting to TamperAgent…' : 'Bridge not running: npm run bridge'];
  else if (s.agentListening) [tone, text] = ['ok', cloud ? `Connected${s.email ? ` as ${s.email}` : ''}. Your agent is listening` : 'Local agent connected'];
  else [tone, text] = ['warn', cloud ? `Connected${s.email ? ` as ${s.email}` : ''}. No agent listening right now` : 'Bridge running, no agent listening yet'];
  el.className = `agent-status ${tone}`;
  el.textContent = text;
}

function renderCloud() {
  const s = state.bridge ?? {};
  const linked = !!s.linked;
  $('link').hidden = linked || !!s.linking;
  $('unlink').hidden = !linked;
  const p = $('cloud-state');
  p.replaceChildren();
  if (s.linking) {
    p.append('Approve this code in the tab that just opened: ');
    const code = document.createElement('span');
    code.className = 'code';
    code.textContent = s.linking.user_code;
    p.append(code);
  } else if (linked) {
    p.textContent = `Linked${s.email ? ` to ${s.email}` : ''}. Your agents connect to https://api.tamperagent.com/mcp; set them up from the dashboard.`;
  } else {
    p.textContent = s.notice ?? 'Link this browser to your TamperAgent account so your agents (Claude Code, Codex, ChatGPT, Claude…) can work in it from anywhere.';
  }
}

// ---------- sending ----------

async function send(text) {
  text = text.trim();
  if (!text || state.running) return;
  const tab = await activeTab();
  if (!editable(tab)) {
    addLine('notice error', "TamperAgent can't change this page. Open a regular website and try again.");
    return;
  }
  $('input').value = '';
  if (state.brain !== 'api') return sendToAgent(text, tab);
  return sendToClaude(text, tab);
}

async function newChat() {
  state.abort?.abort();
  state.waiting = null;
  state.messages = [];
  state.outlined.clear();
  state.pageErrors = [];
  state.rendered.clear();
  await chrome.storage.session.set({ agentLog: [] });
  $('log').replaceChildren(emptyState);
}

// ---------- rendering ----------

let emptyState;

function renderComposer() {
  const s = state.bridge;
  const blocker = !userScriptsOn()
    ? 'Allow user scripts first (see above)'
    : state.brain === 'cloud' && s && !s.linked
      ? 'Link this browser first (settings)'
      : state.brain === 'cloud' && s && !s.connected
        ? 'Reconnecting to TamperAgent…'
        : state.brain === 'local' && s && !s.connected
          ? 'Start the bridge first: npm run bridge'
          : state.brain === 'api' && !state.apiKey
            ? 'Add your Claude API key in settings first'
            : null;
  const send = $('send');
  send.textContent = state.running ? 'Stop' : 'Send';
  send.classList.toggle('primary', !state.running);
  send.disabled = !state.running && !!blocker;
  $('input').disabled = !!blocker;
  $('input').placeholder = blocker ?? 'e.g. hide the sidebar';
}

function renderSettingsFields() {
  const brain = $('brain').value;
  $('api-fields').hidden = brain !== 'api';
  $('remove-key').hidden = brain !== 'api';
  $('local-hint').hidden = brain !== 'local';
  $('cloud-fields').hidden = brain !== 'cloud';
  renderCloud();
}

function renderStatus() {
  $('banner').hidden = userScriptsOn();
  if (state.brain === 'api' && !state.apiKey) $('settings').hidden = false;
  if (state.brain === 'cloud' && state.bridge && !state.bridge.linked) $('settings').hidden = false;
  renderCloud();
  renderAgentStatus();
  renderComposer();
}

let siteRender = 0;
async function renderSite() {
  const ticket = ++siteRender;
  const tab = await activeTab();
  const list = $('mod-list');
  if (!editable(tab)) {
    if (ticket !== siteRender) return;
    $('site-host').textContent = "This page can't be changed";
    $('site-count').textContent = '';
    list.replaceChildren();
    return;
  }
  const url = new URL(tab.url);
  const mods = await modsFor(tab);
  if (ticket !== siteRender) return;
  $('site-host').textContent = url.protocol === 'file:' ? 'Local file' : url.host;
  $('site-count').textContent = mods.length ? `${mods.length} change${mods.length === 1 ? '' : 's'}` : 'No changes yet';
  list.replaceChildren(
    ...mods.map((mod) => {
      const li = document.createElement('li');
      li.classList.toggle('off', mod.enabled === false);
      const toggle = document.createElement('input');
      toggle.type = 'checkbox';
      toggle.checked = mod.enabled !== false;
      toggle.title = toggle.checked ? 'Turn off' : 'Turn on';
      toggle.addEventListener('change', async () => setEnabled(mod.id, toggle.checked, await activeTab()));
      toggle.setAttribute('aria-label', `${mod.enabled !== false ? 'Turn off' : 'Turn on'} ${mod.name}`);
      const name = document.createElement('span');
      name.className = 'mod-text';
      name.title = `${mod.name}${mod.description ? `\n${mod.description}` : ''}\nApplies to: ${mod.matches.join(', ')}`;
      const title = document.createElement('span');
      title.className = 'mod-name';
      title.textContent = mod.name;
      name.append(title);
      if (mod.description) {
        const desc = document.createElement('span');
        desc.className = 'mod-desc';
        desc.textContent = mod.description;
        name.append(desc);
      }
      const tags = [mod.css.trim() && 'CSS', mod.js.trim() && 'JS'].filter(Boolean).map((t) => {
        const tag = document.createElement('span');
        tag.className = 'tag';
        tag.textContent = t;
        return tag;
      });
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'ghost';
      remove.textContent = 'Remove';
      remove.addEventListener('click', () => {
        if (remove.dataset.armed) return deleteMod(mod.id);
        remove.dataset.armed = '1';
        remove.textContent = 'Sure?';
        setTimeout(() => {
          delete remove.dataset.armed;
          remove.textContent = 'Remove';
        }, 3000);
      });
      li.append(toggle, name, ...tags, remove);
      return li;
    }),
  );
}

// ---------- settings ----------

async function loadSettings() {
  const s = await chrome.storage.local.get(['apiKey', 'model', 'brain']);
  state.apiKey = s.apiKey ?? '';
  state.model = MODELS.some((m) => m.id === s.model) ? s.model : DEFAULT_MODEL;
  state.brain = ['api', 'local'].includes(s.brain) ? s.brain : 'cloud';
  $('api-key').value = state.apiKey;
  $('model').value = state.model;
  $('brain').value = state.brain;
  renderSettingsFields();
}

async function saveSettings() {
  state.apiKey = $('api-key').value.trim();
  state.model = $('model').value;
  state.brain = ['api', 'local'].includes($('brain').value) ? $('brain').value : 'cloud';
  await chrome.storage.local.set({ apiKey: state.apiKey, model: state.model, brain: state.brain });
  if (state.brain !== 'api' || state.apiKey) $('settings').hidden = true;
  renderStatus();
}

// ---------- wiring ----------

async function init() {
  emptyState = $('empty');
  $('model').replaceChildren(
    ...MODELS.map((m) => {
      const opt = document.createElement('option');
      opt.value = m.id;
      opt.textContent = m.label;
      return opt;
    }),
  );
  await loadSettings();

  $('toggle-settings').addEventListener('click', () => ($('settings').hidden = !$('settings').hidden));
  $('brain').addEventListener('change', renderSettingsFields);
  $('save-settings').addEventListener('click', saveSettings);
  $('link').addEventListener('click', async () => {
    $('link').disabled = true;
    await chrome.storage.local.set({ brain: 'cloud' });
    const r = await chrome.runtime.sendMessage({ type: 'tamperagent-link' }).catch((e) => ({ ok: false, error: String(e?.message || e) }));
    $('link').disabled = false;
    if (r?.ok === false) $('cloud-state').textContent = `Couldn't start linking: ${r.error}`;
  });
  $('unlink').addEventListener('click', () => chrome.runtime.sendMessage({ type: 'tamperagent-unlink' }));
  $('remove-key').addEventListener('click', async () => {
    $('api-key').value = '';
    await saveSettings();
  });
  $('new-chat').addEventListener('click', newChat);
  $('open-details').addEventListener('click', () => chrome.tabs.create({ url: `chrome://extensions/?id=${chrome.runtime.id}` }));
  $('send').addEventListener('click', () => (state.running ? state.abort?.abort() : send($('input').value)));
  $('input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      if (!state.running) send($('input').value);
    }
  });
  for (const chip of document.querySelectorAll('.chip')) {
    chip.addEventListener('click', () => {
      $('input').value = chip.textContent;
      $('input').focus();
    });
  }

  chrome.tabs.onActivated.addListener(() => renderSite());
  chrome.tabs.onUpdated.addListener((_id, info) => {
    if (info.url || info.status === 'complete') renderSite();
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.mods) renderSite();
    if (area === 'session' && changes.bridgeStatus) {
      state.bridge = changes.bridgeStatus.newValue ?? null;
      renderStatus();
    }
    if (area === 'session' && changes.agentLog) renderAgentLog(changes.agentLog.newValue ?? []);
  });
  chrome.runtime.onUserScriptMessage?.addListener(async (msg, sender) => {
    if (msg?.tamperagent !== 'error' || state.running) return;
    const mod = (await getMods())[msg.mod];
    const entry = { modName: mod?.name ?? msg.mod, url: msg.url ?? sender.url, message: msg.message };
    state.pageErrors.push(entry);
    let where = 'a page';
    try {
      where = new URL(entry.url).host || where;
    } catch {}
    addLine('notice error', `“${entry.modName}” hit an error on ${where}. Mention it in your next message and TamperAgent will try to fix it.`);
  });

  // Chrome doesn't tell the panel when user scripts get allowed, so check while the banner shows.
  setInterval(() => {
    if (!$('banner').hidden && userScriptsOn()) {
      registerAll();
      renderStatus();
    }
  }, 1500);

  const session = await chrome.storage.session.get(['bridgeStatus', 'agentLog']);
  state.bridge = session.bridgeStatus ?? null;
  renderAgentLog(session.agentLog ?? []);
  chrome.runtime.sendMessage({ type: 'tamperagent-kick' }).catch(() => {}); // reconnect to the bridge now
  renderStatus();
  renderSite();
}

init();
