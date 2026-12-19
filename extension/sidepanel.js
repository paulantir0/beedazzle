// BeeDazzle side panel: the chat UI, the per-site list of mods, and settings.
// In API mode (BeeDazzle's own AI with the BeeDazzle sign-in, or the user's own key for Anthropic,
// OpenAI, Google or OpenRouter) the panel runs the conversation itself. In local-agent mode it sends the
// user's messages to the bridge, and the background worker carries out the agent's requests;
// the panel shows what happened from the shared log in session storage.
import Anthropic from './lib/anthropic.mjs';
import { MODELS as CLAUDE_MODELS } from './agent.js';
import { PROVIDERS, API_SETTING_KEYS, apiSettings, listModels, pickModel, runChat, providerErrorText, errorAction, beedazzleModels, chatFormat, usageUrl, addKeyUrl } from './providers.js';
import { loadBalance, creditsSentence, outOfCredits } from './credits.js';
import { getMods, userScriptsOn, registerAll, editLog, openChat, siteOf } from './shared.js';
import { activeTab, editable, modsFor, modSummary, execTool, deleteMod, readPage, describeTool, describeResult } from './actions.js';
import { track, analyticsOn, setAnalytics } from './analytics.js';
import { availableChanges } from './featured-mods.js';
import { bindSwitch, renderFeatured } from './featured-panel.js';

const $ = (id) => document.getElementById(id);
const J = JSON.stringify;

const state = {
  brain: 'companion',        // 'cloud' or 'local': the user's agents answer (through BeeDazzle Cloud or the local bridge); 'api': a model with the user's key
  bridge: null,          // { connected, agentListening } as reported by the background worker
  waiting: null,         // the "waiting for the agent" line in local mode
  rendered: new Map(),   // local-agent log entry id -> its element in the chat
  provider: 'anthropic', // API mode: whose model answers (providers.js)
  keys: {},              // provider -> the user's API key for it
  token: '',             // the BeeDazzle sign-in, BeeDazzle's AI's key
  api: '',               // the BeeDazzle server
  balance: null,         // BeeDazzle's AI credits (credits.js)
  models: {},            // provider -> the model chosen for it
  messages: [],          // the conversation for this chat (API mode), in the provider's own format
  outlined: new Set(),   // URLs whose outline the model has already been sent in this chat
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

// ---------- API mode ----------

const currentKey = () => (state.provider === 'beedazzle' ? state.token : state.keys[state.provider] || '');
const currentModel = () => state.models[state.provider] || PROVIDERS[state.provider].fallbackModel;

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
  const fromProvider = providerErrorText(e);
  if (fromProvider) return fromProvider;
  if (e instanceof Anthropic.AuthenticationError) return 'Your API key was rejected. Check it in settings.';
  if (e instanceof Anthropic.PermissionDeniedError) return 'This API key is not allowed to use that model.';
  if (e instanceof Anthropic.RateLimitError) return 'Rate limited by the Claude API. Wait a moment and try again.';
  if (e instanceof Anthropic.APIConnectionError) return 'Could not reach the Claude API. Check your connection.';
  if (e instanceof Anthropic.APIError) return `Claude API error${e.status ? ` ${e.status}` : ''}: ${e.message}`;
  return e?.message || String(e);
}

async function sendToModel(text, tab) {
  addLine('user', text);
  state.running = true;
  state.abort = new AbortController();
  renderComposer();

  const mark = state.messages.length;
  const { content, outlinedUrl } = await buildUserMessage(tab, text);
  state.messages.push({ role: 'user', content });

  let reply = null;
  let replyText = '';
  let working = addLine('notice working', 'Thinking');
  const tools = [];
  // Usage analytics: the provider, model, steps and tokens, never the conversation.
  const run = { via: 'api', from: 'advanced settings', agent: state.provider, model: currentModel(), attachments: 0 };
  const started = Date.now();
  let tokens = 0;
  track('request_sent', run);

  const onEvent = (ev) => {
    if (ev.type === 'usage') return void (tokens += ev.tokens);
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
    await runChat({
      provider: state.provider,
      Anthropic,
      apiKey: currentKey(),
      model: currentModel(),
      api: state.api,
      messages: state.messages,
      signal: state.abort.signal,
      execTool: (name, input) => execTool(name, input, tab),
      onEvent,
    });
    track('request_finished', { ...run, ok: true, stopped: false, seconds: (Date.now() - started) / 1000, steps: tools.length, ...(tokens ? { tokens } : {}) });
  } catch (e) {
    const stopped = !!state.abort?.signal.aborted;
    track('request_finished', { ...run, ok: false, stopped, seconds: (Date.now() - started) / 1000, steps: tools.length, ...(tokens ? { tokens } : {}) });
    if (!stopped) track('error', { type: 'provider', message: providerErrorText(e) ?? e?.constructor?.name ?? 'API error' });
    const nothingHappened = state.messages.length === mark + 1;
    const line = addLine(state.abort.signal.aborted ? 'notice' : 'notice error', state.abort.signal.aborted ? 'Stopped.' : apiErrorText(e));
    if (!state.abort.signal.aborted && errorAction(e)) line.append(' ', offer(errorAction(e)));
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
    if (state.provider === 'beedazzle') refreshCredits(true);
  }
}

// What a BeeDazzle AI error offers (providers.js errorAction): the dashboard page where people add their
// own key once the free credits are gone, or signing in again.
function offer(action) {
  const a = document.createElement('a');
  if (action === 'sign-in') {
    a.href = '#';
    a.textContent = 'Sign in again';
    a.addEventListener('click', (e) => { e.preventDefault(); signIn(); });
  } else {
    a.href = addKeyUrl(state.api);
    a.target = '_blank';
    a.rel = 'noreferrer';
    a.textContent = 'Add your own key';
    a.addEventListener('click', () => track('add_own_key_clicked', { from: 'advanced settings' }));
  }
  return a;
}

// ---------- agents (cloud or local bridge) ----------

// The background worker sends it on, so the panel and the keybind menu share one conversation.
async function sendToAgent(text, tab) {
  const answer = await chrome.runtime.sendMessage({ type: 'beedazzle-chat', text, tabId: tab.id, from: 'advanced settings' }).catch((e) => ({ ok: false, error: String(e?.message || e) }));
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
  else if (!s.connected) [tone, text] = ['bad', state.brain === 'companion' ? 'Open the BeeDazzle app and connect from the panel' : cloud ? 'Reconnecting to BeeDazzle…' : 'Bridge not running: npm run bridge'];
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
    const code = document.createElement('span');
    code.className = 'code';
    code.textContent = s.linking.user_code;
    p.append('Approve ', code, ' in the tab that opened.');
  } else if (linked) {
    p.textContent = `Linked${s.email ? ` to ${s.email}` : ''}. Your agents connect to https://api.beedazzle.app/mcp; set them up from the dashboard.`;
  } else {
    p.textContent = s.notice ?? 'Link this browser to your BeeDazzle account so your agents (Claude Code, Codex, ChatGPT, Claude…) can work in it from anywhere.';
  }
}

// ---------- sending ----------

async function send(text) {
  text = text.trim();
  if (!text || state.running) return;
  const tab = await activeTab();
  if (!editable(tab)) {
    addLine('notice error', "BeeDazzle can't change this page. Open a regular website and try again.");
    return;
  }
  $('input').value = '';
  if (state.brain !== 'api') return sendToAgent(text, tab);
  return sendToModel(text, tab);
}

async function newChat() {
  state.abort?.abort();
  state.waiting = null;
  state.messages = [];
  state.outlined.clear();
  state.pageErrors = [];
  state.rendered.clear();
  await openChat(siteOf((await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0]?.url));
  await chrome.storage.session.set({ agentLog: [] });
  $('log').replaceChildren(emptyState);
}

// ---------- rendering ----------

let emptyState;

function renderComposer() {
  const s = state.bridge;
  const blocker = !userScriptsOn()
    ? 'Turn on Allow User Scripts first (see above)'
    : state.brain === 'cloud' && s && !s.linked
      ? 'Link this browser first (settings)'
      : state.brain === 'cloud' && s && !s.connected
        ? 'Reconnecting to BeeDazzle…'
        : state.brain === 'local' && s && !s.connected
          ? 'Start the bridge first: npm run bridge'
          : state.brain === 'api' && !currentKey()
            ? state.provider === 'beedazzle' ? 'Sign in to BeeDazzle first (settings)' : `Add your ${PROVIDERS[state.provider].name} API key in settings first`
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
  $('remove-key').hidden = brain !== 'api' || draft.provider === 'beedazzle';
  $('local-hint').hidden = brain !== 'local';
  $('cloud-fields').hidden = brain !== 'cloud';
  renderCloud();
}

function renderStatus() {
  $('banner').hidden = userScriptsOn();
  if (state.brain === 'api' && !currentKey()) $('settings').hidden = false;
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
    renderFeatured(tab, [], renderSite);
    return;
  }
  const url = new URL(tab.url);
  const mods = await modsFor(tab);
  const { available, installed } = await availableChanges(tab, mods);
  if (ticket !== siteRender) return;
  $('site-host').textContent = url.protocol === 'file:' ? 'Local file' : url.host;
  $('site-count').textContent = mods.length ? `${mods.length} change${mods.length === 1 ? '' : 's'}` : 'No changes yet';
  list.replaceChildren(
    ...mods.map((mod) => {
      const li = document.createElement('li');
      if (installed.has(mod.id)) li.dataset.featured = installed.get(mod.id);
      li.classList.toggle('off', mod.enabled === false);
      const toggle = document.createElement('input');
      toggle.type = 'checkbox';
      bindSwitch(toggle, mod, tab, renderSite);
      toggle.title = toggle.checked ? 'Turn off' : 'Turn on';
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
      remove.className = 'ghost remove';
      remove.textContent = 'Delete';
      remove.addEventListener('click', () => {
        if (remove.dataset.armed) return deleteMod(mod.id);
        remove.dataset.armed = '1';
        remove.textContent = 'Delete?';
        setTimeout(() => {
          delete remove.dataset.armed;
          remove.textContent = 'Delete';
        }, 3000);
      });
      li.append(toggle, name, ...tags, remove);
      return li;
    }),
  );
  renderFeatured(tab, available, renderSite);
}

// ---------- settings ----------

// What the settings form holds until Save: a key and a model for each provider, so switching the
// provider back and forth keeps what was typed.
const draft = { provider: 'anthropic', keys: {}, models: {} };
const modelLists = {}; // provider -> the models its key can use, once the key has been checked
let checking = 0;

function fillModels(provider, ids, chosen) {
  const named = provider === 'anthropic' ? CLAUDE_MODELS : provider === 'beedazzle' ? beedazzleModels(state.balance) : [];
  const labels = Object.fromEntries(named.map((m) => [m.id, m.label]));
  const list = ids.includes(chosen) ? ids : [chosen, ...ids];
  $('model').replaceChildren(
    ...list.map((id) => {
      const opt = document.createElement('option');
      opt.value = id;
      opt.textContent = labels[id] ?? id;
      return opt;
    }),
  );
  $('model').value = chosen;
}

function setModelHint(text, bad = false) {
  const hint = $('model-hint');
  hint.textContent = text;
  hint.hidden = !text;
  hint.classList.toggle('bad', bad);
}

function showProvider(provider) {
  const p = PROVIDERS[provider];
  draft.provider = provider;
  $('provider').value = provider;
  // BeeDazzle's AI has no key here: the BeeDazzle sign-in pays, with credits or the dashboard's keys.
  const bee = provider === 'beedazzle';
  $('key-fields').hidden = bee;
  $('bee-fields').hidden = !bee;
  $('remove-key').hidden = bee || $('brain').value !== 'api';
  $('api-key').value = draft.keys[provider] ?? '';
  $('api-key').placeholder = p.keyHint ?? '';
  $('api-key-label').textContent = `${p.name} API key`;
  $('key-link').href = p.keyUrl ?? '';
  $('key-link').textContent = p.keyUrl ? new URL(p.keyUrl).host : '';
  $('key-owner').textContent = p.name;
  const ids = modelLists[provider] ?? (provider === 'anthropic' ? CLAUDE_MODELS.map((m) => m.id) : bee ? beedazzleModels(state.balance).map((m) => m.id) : []);
  fillModels(provider, ids, draft.models[provider] || p.fallbackModel);
  setModelHint('');
  if (bee) renderCredits();
  if (provider !== 'anthropic' && draft.keys[provider] && !modelLists[provider]) checkKey();
}

// Under BeeDazzle's models: what the chosen one runs on and the free credits left, or the way to sign in.
function renderCredits() {
  if (draft.provider !== 'beedazzle') return;
  $('bee-sign-in').hidden = !!state.token;
  if (!state.token) return setModelHint('');
  const model = $('model').value;
  setModelHint(creditsSentence(state.balance, model));
  if (outOfCredits(state.balance, model)) $('model-hint').append(' ', offer('add-key'));
}

// Fetches the credits again when they are a minute old (or now, after a request) and shows them.
async function refreshCredits(force = false) {
  const balance = state.token ? await loadBalance({ force }).catch(() => state.balance) : null;
  if (J(balance) === J(state.balance)) return;
  state.balance = balance;
  // The server's model list replaces the one built in.
  if (draft.provider === 'beedazzle') showProvider('beedazzle');
}

// Signs in to BeeDazzle as the simple panel does: the approval page opens in a tab.
async function signIn() {
  const r = await chrome.runtime.sendMessage({ type: 'beedazzle-account-link' }).catch((e) => ({ ok: false, error: String(e?.message || e) }));
  if (r?.ok === false) $('sign-in-state').textContent = `Couldn't start signing in: ${r.error}`;
}

// Asks the provider which models the key can use, which also tells whether the key works.
async function checkKey() {
  const provider = draft.provider;
  const key = $('api-key').value.trim();
  draft.keys[provider] = key;
  if (provider === 'anthropic' || provider === 'beedazzle' || !key) return setModelHint('');
  const ticket = ++checking;
  setModelHint('Checking the key…');
  try {
    const ids = await listModels(provider, key);
    if (ticket !== checking || draft.provider !== provider) return;
    modelLists[provider] = ids;
    // The fallback shown before the check isn't a choice; a model the user saved or picked is.
    const chosen = pickModel(provider, ids, draft.models[provider]);
    draft.models[provider] = chosen;
    fillModels(provider, ids, chosen);
    setModelHint(ids.length ? `Key works. ${ids.length} model${ids.length === 1 ? '' : 's'} to choose from.` : 'Key works.');
  } catch (e) {
    if (ticket !== checking || draft.provider !== provider) return;
    setModelHint(providerErrorText(e) ?? `Couldn't check the key: ${e?.message || e}`, true);
  }
}

async function loadSettings() {
  const s = await chrome.storage.local.get([...API_SETTING_KEYS, 'brain']);
  const api = apiSettings(s);
  state.provider = api.provider;
  state.keys = api.keys;
  state.models = api.models;
  state.token = api.token;
  state.api = api.api;
  $('usage-link').href = usageUrl(api.api);
  state.brain = ['api', 'local', 'cloud', 'companion'].includes(s.brain) ? s.brain : 'companion';
  draft.keys = { ...api.keys };
  draft.models = { ...api.models };
  $('brain').value = state.brain;
  showProvider(api.provider);
  renderSettingsFields();
}

async function saveSettings() {
  draft.keys[draft.provider] = $('api-key').value.trim();
  draft.models[draft.provider] = $('model').value;
  const chose = state.provider !== draft.provider;
  const switched = chose || chatFormat(state.provider, currentModel()) !== chatFormat(draft.provider, $('model').value);
  const was = { brain: state.brain, keys: J(state.keys), models: J(state.models) }; // compared here, never sent
  state.provider = draft.provider;
  state.keys = Object.fromEntries(Object.entries(draft.keys).filter(([, k]) => k));
  state.models = { ...draft.models };
  state.brain = ['api', 'local', 'cloud', 'companion'].includes($('brain').value) ? $('brain').value : 'companion';
  await chrome.storage.local.set({ provider: state.provider, apiKeys: state.keys, models: state.models, brain: state.brain });
  if (was.brain !== state.brain) track('setting_changed', { setting: 'who answers' });
  if (chose) track('setting_changed', { setting: 'provider' });
  if (chose) track('ai_provider_chosen', { provider: state.provider });
  if (was.keys !== J(state.keys)) track('setting_changed', { setting: 'api key' });
  if (was.models !== J(state.models)) track('setting_changed', { setting: 'model' });
  // Before 0.6 the Claude key and model were kept here; they now live in apiKeys and models.
  await chrome.storage.local.remove(['apiKey', 'model']);
  // Each provider keeps the conversation in its own format, so a new provider starts a new chat (and so
  // does going from one of BeeDazzle's Claude models to its GPT, or back).
  if (switched && state.messages.length) await newChat();
  if (state.brain !== 'api' || currentKey()) $('settings').hidden = true;
  renderStatus();
}

// ---------- wiring ----------

async function init() {
  emptyState = $('empty');
  $('provider').replaceChildren(
    ...Object.entries(PROVIDERS).map(([id, p]) => {
      const opt = document.createElement('option');
      opt.value = id;
      opt.textContent = p.label;
      return opt;
    }),
  );
  await loadSettings();
  refreshCredits();

  $('toggle-settings').addEventListener('click', () => ($('settings').hidden = !$('settings').hidden));
  $('brain').addEventListener('change', renderSettingsFields);
  $('provider').addEventListener('change', () => {
    draft.keys[draft.provider] = $('api-key').value.trim();
    draft.models[draft.provider] = $('model').value;
    showProvider($('provider').value);
  });
  $('api-key').addEventListener('change', () => {
    delete modelLists[draft.provider];
    checkKey();
  });
  $('model').addEventListener('change', () => {
    draft.models[draft.provider] = $('model').value;
    renderCredits();
  });
  $('sign-in').addEventListener('click', signIn);
  $('save-settings').addEventListener('click', saveSettings);
  $('link').addEventListener('click', async () => {
    $('link').disabled = true;
    await chrome.storage.local.set({ brain: 'companion' });
    const r = await chrome.runtime.sendMessage({ type: 'beedazzle-link' }).catch((e) => ({ ok: false, error: String(e?.message || e) }));
    $('link').disabled = false;
    if (r?.ok === false) $('cloud-state').textContent = `Couldn't start linking: ${r.error}`;
  });
  $('unlink').addEventListener('click', () => chrome.runtime.sendMessage({ type: 'beedazzle-unlink' }));
  $('remove-key').addEventListener('click', async () => {
    $('api-key').value = '';
    draft.keys[draft.provider] = '';
    delete modelLists[draft.provider];
    setModelHint('');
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
    if (area === 'local' && (changes.accountToken || changes.cloudToken)) {
      chrome.storage.local.get(API_SETTING_KEYS).then((s) => {
        const api = apiSettings(s);
        state.token = api.token;
        // Signing in moves someone who never picked a provider to BeeDazzle's AI (apiSettings).
        if (!s.provider && api.provider !== state.provider) showProvider((state.provider = api.provider));
        renderStatus();
        renderCredits();
        refreshCredits();
      });
    }
    if (area === 'session' && changes.aiBalance) refreshCredits();
    if (area === 'session' && changes.account) {
      const a = changes.account.newValue ?? {};
      $('sign-in-state').textContent = a.linking ? `Approve ${a.linking.code} in the tab that opened.` : a.notice ?? '';
    }
    if (area === 'session' && changes.bridgeStatus) {
      state.bridge = changes.bridgeStatus.newValue ?? null;
      renderStatus();
    }
    if (area === 'session' && changes.agentLog) renderAgentLog(changes.agentLog.newValue ?? []);
  });
  chrome.runtime.onUserScriptMessage?.addListener(async (msg, sender) => {
    if (msg?.beedazzle !== 'error' || state.running) return;
    const mod = (await getMods())[msg.mod];
    const entry = { modName: mod?.name ?? msg.mod, url: msg.url ?? sender.url, message: msg.message };
    state.pageErrors.push(entry);
    let where = 'a page';
    try {
      where = new URL(entry.url).host || where;
    } catch {}
    addLine('notice error', `“${entry.modName}” hit an error on ${where}. Mention it in your next message and BeeDazzle will try to fix it.`);
  });

  // Chrome doesn't tell the panel when user scripts get allowed, so check while the banner shows.
  setInterval(() => {
    if (!$('banner').hidden && userScriptsOn()) {
      registerAll();
      renderStatus();
    }
  }, 1500);

  $('analytics').checked = await analyticsOn();
  $('analytics').addEventListener('change', () => setAnalytics($('analytics').checked));
  track('panel_opened', { view: 'advanced settings' });

  const session = await chrome.storage.session.get(['bridgeStatus', 'agentLog']);
  state.bridge = session.bridgeStatus ?? null;
  renderAgentLog(session.agentLog ?? []);
  chrome.runtime.sendMessage({ type: 'beedazzle-kick' }).catch(() => {}); // reconnect to the bridge now
  renderStatus();
  renderSite();
}

init();

