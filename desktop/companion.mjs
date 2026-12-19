import { RuntimeInjection } from './injection.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import readline from 'node:readline';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { TOOLS, PORT, STORE_EXTENSION, secret, equalSecret, allowedOrigin, validHost, Pairing, Relay, NativeMods, rpc, targetOrigin, validateTool } from './core.mjs';
import { detectAgents, runAgent, validModel, validEffort } from './agents.mjs';
import { AGENTS, EFFORT_LABELS, modelCatalog, modelChoices, resolveChoice } from './models.mjs';
import { reconstructionPreset } from './presets.mjs';
import { InstalledApps } from './installed.mjs';
import { AgentConnections, connectedRequest, pinnedGenericTools, pinnedMacTools, CONNECTED_INSTRUCTIONS } from './connected.mjs';
import { MacApps, AgentRequests, isMacApp, SAMPLE_PANEL } from './mac-apps.mjs';
import { SharedEngines } from './engines.mjs';
import { MAPPING_TOOLS } from './mappings.mjs';
import { validateArguments } from './core.mjs';
import { Attachments, ATTACHMENT_TOOLS, ATTACHMENT_INSTRUCTIONS } from './attachments.mjs';
import { BrowserBridge, BROWSER_TOOLS, CHROME_APP, BROWSER_INSTRUCTIONS, requireBrowserExtension } from './browser.mjs';
import { MacBrowser, DIRECT_TOOLS, DIRECT_INSTRUCTIONS, isBrowserApp, isDirect, isExtension } from './mac-browser.mjs';
import { IMAGE_BACKGROUND_TOOL } from './image-background.mjs';
import { RunProgress } from './progress.mjs';
import { saveMedia } from './media.mjs';
import { defaultDataDir } from './paths.mjs';
import { nativeRequestContext, assertOriginalWindowTool } from './native-policy.mjs';
import { isGenericApp, GENERIC_CONTEXT } from './generic-apps.mjs';
import { leaveElectronNode } from './runtime.mjs';
import { registerNativeHost, launchCommand } from './native-host.mjs';
import { Analytics } from './analytics.mjs';
import { HubMods } from './hub.mjs';
import { FeaturedChanges } from './featured.mjs';

leaveElectronNode();

const root = path.dirname(fileURLToPath(import.meta.url));
const dataDir = defaultDataDir();
await fs.mkdir(path.join(dataDir, 'jobs'), { recursive: true, mode: 0o700 });
// The /health answer; scripts/companion-version.mjs and the Linux/Windows shell read the version from it.
const HEALTH = { name: 'BeeDazzle', version: '0.20.2' };
const analytics = new Analytics({ dataDir, version: HEALTH.version });
analytics.track('app_opened', { shell: { darwin: 'mac', win32: 'windows' }[process.platform] || 'linux' });
let state = { mods: {}, history: {}, agent: 'codex', models: {}, efforts: {} };
try { state = { ...state, ...JSON.parse(await fs.readFile(path.join(dataDir, 'state.json'), 'utf8')) }; } catch (e) { if (e.code !== 'ENOENT') throw e; }
let persistTail = Promise.resolve();
const persist = () => {
  const snapshot = JSON.stringify(state);
  const write = persistTail.then(async () => {
    const file = path.join(dataDir, 'state.json');
    await fs.writeFile(file + '.tmp', snapshot, { mode: 0o600 }); await fs.rename(file + '.tmp', file);
  });
  persistTail = write.catch(() => {}); return write;
};
const emit = (type, value = {}) => process.stdout.write(JSON.stringify({ type, ...value }) + '\n');
const connections = await new AgentConnections(dataDir, { notify: emit }).load();
let agents = [], browserSeen = 0;
// Requests running now. Each chat (a panel chat, an app's thread) runs on its own, side by side; a
// second request to the same one waits until the first finishes or is stopped.
const jobs = new Set();
const runKey = target => target.memory || target.key;
const runningOn = app => [...jobs].some(j => j.target.key === app || j.target.key === `${app}:installed`);
const runInfo = j => ({ id: j.id, kind: j.target.kind, target: j.target.displayKey || j.target.key, started: j.started, progress: j.progress.snapshot(),
  ...(isExtension(j.target) ? { chat: (j.target.memory || '').replace(/^chat:/, ''), origin: j.target.origin, tabId: j.target.tabId, title: j.target.title } : {}) });
const nativePending = new Map(), relay = new Relay();
const browserConnected = () => !!state.browser && Date.now() - browserSeen < 8000;
const browser = new BrowserBridge(relay, browserConnected);
const emitStatus = () => emit('status', { agents: agents.map(({ binary, launcher, ...a }) => a), selectedAgent: state.agent, browserConnected: Date.now() - browserSeen < 8000, busy: jobs.size > 0, progress: [...jobs].at(-1)?.progress.snapshot() || null, runs: [...jobs].map(runInfo) });
const pairing = new Pairing(request => emit('pair', request));
// The paired extension can start this app when it isn't running (native-host.mjs). Before any pairing the
// store extension may, so its Connect button can open the app the first time too. A failure only means the
// extension can't open the app, so it never stops the companion.
const launch = launchCommand();
const offerLaunch = () => {
  if (!launch) return;
  registerNativeHost({ origin: state.browser?.origin || STORE_EXTENSION, launch, dataDir }).catch(e => process.stderr.write(`BeeDazzle: the extension can't open this app: ${e.message}\n`));
};
offerLaunch();
async function acceptPairing(id) { state.browser = pairing.approve(id); await persist(); emit('paired'); offerLaunch(); }
// The model and thinking level picked for each agent in the extension (state.models, state.efforts).
// Codex's own list is read again at most once a minute, and whenever the agents are refreshed.
let catalog = Object.fromEntries(Object.entries(AGENTS).map(([n, a]) => [n, a.models])), catalogAt = 0;
async function loadCatalog(force) {
  if (!force && Date.now() - catalogAt < 60000) return;
  catalogAt = Date.now(); catalog = await modelCatalog({ plans: Object.fromEntries(agents.map(a => [a.name, a.plan || ''])) });
}
const choiceOf = name => resolveChoice(catalog[name], state.models[name], state.efforts[name]);
const extAgents = () => agents.map(a => ({ name: a.name, label: AGENTS[a.name]?.label || a.name, installed: !!a.installed, ready: !!a.ready, models: modelChoices(catalog[a.name] || []), ...choiceOf(a.name) }));
function nativeCall(target, name, input) {
  if (target.endsWith(':installed')) return installed.invoke(target, name, input);
  return requestHost('native', { target, name, input });
}
function requestHost(type, message) {
  const id = secret();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { nativePending.delete(id); reject(new Error('BeeDazzle did not answer. Reopen it and try again.')); }, 25000);
    nativePending.set(id, { resolve, reject, timer }); emit(type, { id, ...message });
  });
}
const mods = new NativeMods(state, persist, nativeCall);
const direct = new MacBrowser(input => requestHost('host', { name: 'browser-tab', input }), mods);
// Older hosts do not send a selected Mac PID. Their optional Chrome extension
// remains independent of requests from the Mac side toggle.
const resolveBrowser = (app, pid) => pid === undefined ? browser.resolve(app) : direct.resolve(app, pid);
const pageCall = (target, name, input) => (isDirect(target) ? direct : browser).invoke(target, name, input);
// Runtime injection also watches Windows apps with no web frontend (installed.mjs's `native`):
// it attaches when they start and says in their chat when it had to turn a change off. The shell
// reads a reply as the answer to a running request, so a note waits until that request ends.
const heldNotes = new Map();
const note = (app, text) => runningOn(app) ? heldNotes.set(app, [...(heldNotes.get(app) || []), text]) : emit('reply', { target: app, text, error: true });
const injection = new RuntimeInjection({ state, persist, dataDir, host: (name, input) => requestHost('host', { name, input }), notify: note });
const installed = new InstalledApps({ state, persist, runtime: await fs.readFile(path.join(root, 'runtime.js'), 'utf8'), patches: target => mods.list(target), emit,
  reapply: (target, endpoint) => mods.reapply(target, (_target, _name, args) => endpoint.sync(args.mods)),
  host: (name, input) => requestHost('host', { name, input }), native: injection });
// The mod hub (hub.mjs): a saved change as the hub's files, and a hub version the person confirmed saved as a
// change, applied now when the app is connected and kept for its next start otherwise.
const hub = new HubMods({ state, persist, mods, injection, emit, modsKey: target => modsTarget(target), isNative: target => installed.isNative(target),
  save: (key, input) => mods.change(key, 'save_mod', input, installed.info[key.replace(/:installed$/, '')]?.status === 'ready' ? undefined : async () => ({ content: 'Saved for the next start.' })) });
const featuredChanges = new FeaturedChanges({
  browser, installed, mods, modsTarget, assertTarget, runningOn, noteChange,
  hubLinked: (slot, id) => !!state.hub?.[slot]?.[id],
});
const conversations = new Map();
const macApps = new MacApps({ state, persist, emit, host: (name, input) => requestHost('host', { name, input }) });
const engines = new SharedEngines({ state, persist, installed, mods, macApps, injection, host: (name, input) => requestHost('host', { name, input }) });
const attachments = new Attachments(input => requestHost('host', { name: 'attachment-preview', input }));
const requests = new AgentRequests(connections, (target, text, error) => emit('reply', { target, text, error }), Date.now, id => attachments.release(id));
async function connectedCall(name, args, connection) {
  assertOriginalWindowTool(name);
  if (ATTACHMENT_TOOLS.some(t => t.name === name)) return attachments.invoke(requests.claimed(connection.id).attachmentBatch, name, args);
  if (name === IMAGE_BACKGROUND_TOOL.name) {
    const request = requests.claimed(connection.id);
    if (request.app !== args.app) throw new Error('Use the app from this attachment’s claimed request.');
    const { app, ...input } = args;
    return saveAttachedBackground(isBrowserApp(app) ? request.browserTarget : { kind: 'native', key: isMacApp(app) || isGenericApp(app) ? app : app + ':installed' }, input, request.attachmentBatch);
  }
  if (isBrowserApp(args.app)) {
    const request = requests.claimed(connection.id);
    if (request.app !== args.app || !request.browserTarget) throw new Error('Claim a request from this browser’s bee toggle first.');
    const { app, ...input } = args;
    return pageCall(request.browserTarget, name, input);
  }
  if (['next_request', 'complete_request'].includes(name)) return requests.invoke(name, args, connection);
  if (name === 'list_apps') {
    const pending = requests.items.find(r => r.connectionID === connection.id && r.claimed)?.browserTarget;
    const pages = [];
    if (isDirect(pending)) pages.push({ app: pending.displayKey, name: pending.displayKey === CHROME_APP ? 'Chrome' : 'Safari',
      status: 'ready', capabilities: ['website_css'], message: DIRECT_INSTRUCTIONS });
    if (browserConnected() && pending?.displayKey !== CHROME_APP) pages.push({ app: CHROME_APP, name: 'Chrome', status: 'ready',
      capabilities: ['browser_extension'], message: 'Send a request from Chrome, then claim it with next_request.' });
    return { content: JSON.stringify([
      ...Object.values(installed.info).filter(a => !isMacApp(a.app) && (!isGenericApp(a.app) || a.enabled)),
      ...macApps.list().filter(a => !isBrowserApp(a.app)).map(a => ({ ...a, renderer: installed.info[a.app] || null })), ...pages]) };
  }
  return engines.invoke(name, args);
}

async function saveAttachedBackground(target, input, batch) {
  if (!target || target.kind === 'browser') throw new Error('Direct image backgrounds currently require an installed app frontend or local demo.');
  assertTarget(target.key);
  let key = target.key;
  if (isMacApp(key)) {
    const info = await engines.discover(key);
    if (!info.engines.dom.connected) throw new Error('Connect this app’s Electron frontend before applying an image background. Native Cocoa surfaces do not support this image tool yet.');
    key += ':installed';
  }
  if (isGenericApp(key)) key += ':installed';
  const { attachment_id, ...style } = input;
  const image = await attachments.prepareImage(batch, attachment_id);
  return mods.saveImage(key, style, image);
}

async function scopedCall(target, name, input) {
  if (target.kind === 'browser') return pageCall(target, name, input);
  if (isMacApp(target.key) || isGenericApp(target.key)) { assertOriginalWindowTool(name); return engines.invoke(name, { ...input, app: target.key }); }
  if (target.key.endsWith(':installed')) return engines.invoke(name, { ...input, app: target.key.replace(/:installed$/, '') });
  validateTool(name, input);
  if (name === 'list_mods') return { content: JSON.stringify(mods.list(target.key)) };
  if (['save_mod', 'toggle_mod', 'delete_mod'].includes(name)) return mods.change(target.key, name, input);
  return nativeCall(target.key, name, input);
}
function publish(target, text, error = false, steps, usage, stats) {
  // The extension files each reply under the chat it came from; a request from its panel also gets what it
  // took (stats), which the extension counts as its own (docs/ANALYTICS.md).
  if (isExtension(target)) relay.commands.push({ kind: 'reply', text, error, ...(target.memory ? { chat: target.memory.replace(/^chat:/, '') } : {}), ...(stats ? { stats } : {}) });
  emit('reply', { target: target.displayKey || target.key, text, error, ...(steps ? { steps } : {}), ...(usage ? { usage } : {}) });
}
// Screenshots an agent takes while it works, kept for the window's trace (media.mjs).
const keepShot = (data, mime) => saveMedia(path.join(dataDir, 'media'), data, mime);
// The Linux/Windows window keeps several chats per app. It sends the chat's id and its last few
// requests and answers, so each chat remembers only its own, also after a restart. A browser target
// keeps its own key (its memory names an extension panel chat), so only the history goes with it.
function windowChat(m, native) {
  if (typeof m.chat !== 'string' || !/^[\w-]{1,80}$/.test(m.chat)) return {};
  const history = (Array.isArray(m.history) ? m.history : []).slice(-4).filter(h => h && typeof h.request === 'string' && typeof h.reply === 'string').map(h => ({ request: h.request.slice(0, 2000), reply: h.reply.slice(0, 2000) }));
  return { history, ...(native ? { memory: `${m.target}#${m.chat}` } : {}) };
}
// The app's name for the steps people read ("Ran code in Discord"), when BeeDazzle knows it.
const appName = target => target.kind === 'browser' ? '' : installed.info[target.key]?.name || macApps.list().find(a => a.app === target.key)?.name || '';
// from: who asked, for usage analytics: 'window' or 'side bee' (the Linux/Windows window), 'mac', or 'panel' (the
// extension, which counts its own requests).
async function ask(target, text, agentName, files = [], model, effort, from = 'mac') {
  if ([...jobs].some(j => runKey(j.target) === runKey(target))) throw new Error('This chat is still working. Stop it or wait for it to finish.');
  if (typeof text !== 'string' || !text.trim() || text.length > 8000) throw new Error('Write a request up to 8,000 characters.');
  const agent = agentName ? agents.find(a => a.name === agentName && a.ready) : agents.find(a => a.name === state.agent && a.ready) || agents.find(a => a.ready);
  if (!agent) { if (from !== 'panel') analytics.track('error', { type: 'request', message: 'no agent signed in' }); throw new Error(`Sign in to Claude Code or Codex, then click ${process.platform === 'darwin' ? 'Refresh agents' : 'Check again'} in the BeeDazzle app.`); }
  const token = secret(), controller = new AbortController();
  const current = { id: randomUUID(), token, target, controller, started: Date.now(), progress: new RunProgress({ target: target.displayKey || target.key, app: appName(target), page: target.kind === 'browser', notify: emitStatus, saveImage: keepShot }) }; jobs.add(current); emitStatus();
  current.about = from === 'panel' ? null : requestAbout(target, agent, files, model, effort, from);
  if (current.about) analytics.track('request_sent', current.about);
  try {
    current.progress.stage('Checking app access');
    current.nativeContext = await nativeRequestContext(target, app => engines.discover(app), async (app, runtime) => {
      current.progress.stage(runtime === 'jvm' ? 'Connecting to the Java runtime' : 'Connecting inside the app');
      return injection.attach(app);
    });
    if (!current.nativeContext && target.kind !== 'browser' && isGenericApp(target.key)) current.nativeContext = GENERIC_CONTEXT;
    if (controller.signal.aborted) throw new Error('Request cancelled.');
    current.attachmentBatch = await attachments.capture(files);
  }
  catch (e) { jobs.delete(current); emitStatus(); finished(current, false, 'the app couldn’t be prepared for the request'); throw e; }
  if (controller.signal.aborted) { attachments.release(current.attachmentBatch); jobs.delete(current); emitStatus(); finished(current, false); throw new Error('Request cancelled.'); }
  const memory = target.memory || target.key, history = target.history || conversations.get(memory) || [];
  const prompt = `Target: ${JSON.stringify({ ...target, memory: undefined, history: undefined })}\nRecent requests and replies: ${JSON.stringify(history)}\n${isDirect(target) ? DIRECT_INSTRUCTIONS : isExtension(target) ? BROWSER_INSTRUCTIONS : ''}\n${current.nativeContext ? JSON.stringify(current.nativeContext) : ''}\nUser request: ${text}\nAttached files: ${JSON.stringify(attachments.list(current.attachmentBatch))}`;
  runAgent(agent, { url: `http://127.0.0.1:${PORT}/mcp`, token, prompt, jobsDir: path.join(dataDir, 'jobs'), signal: controller.signal, ...(validModel(model) ? { model } : {}), ...(validEffort(effort) ? { effort } : {}), images: attachments.images(current.attachmentBatch),
    onProgress: phase => { if (jobs.has(current)) current.progress.stage(phase); }, onNote: (kind, note) => { if (jobs.has(current)) current.progress.note(kind, note); }, onUsage: u => { if (jobs.has(current)) current.progress.usage(u); } }).then(reply => {
    conversations.set(memory, [...history, { request: text, reply }].slice(-4)); current.progress.finish(reply); publish(target, reply, false, current.progress.steps(), current.progress.spend, finished(current, true));
  }, e => {
    // A request the user stopped (to send another, say) stays in the chat's memory as stopped.
    if (controller.signal.aborted) conversations.set(memory, [...history, { request: text, reply: '(Stopped by the user before it finished. Changes made until then stay.)' }].slice(-4));
    // The agent's error can quote its own output: analytics get only a fixed message.
    publish(target, e.message, true, current.progress.steps(), current.progress.spend, finished(current, false, 'the agent stopped with an error'));
  }).finally(() => {
    attachments.release(current.attachmentBatch); jobs.delete(current); emitStatus();
    const held = heldNotes.get(target.key); heldNotes.delete(target.key);
    for (const text of held || []) note(target.key, text);
  });
}

async function readJSON(req, limit = 2_000_000) {
  let data = '';
  for await (const chunk of req) { data += chunk; if (data.length > limit) throw new Error('Request too large.'); }
  return JSON.parse(data || '{}');
}
const json = (res, code, body) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(body == null ? '' : JSON.stringify(body)); };
const server = http.createServer(async (req, res) => {
  const origin = req.headers.origin;
  if (!validHost(req.headers.host) || !allowedOrigin(origin)) return json(res, 403, { error: 'Only the BeeDazzle extension and agents on this computer can use the BeeDazzle app.' });
  try {
    const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
    if (url.pathname === '/health' && req.method === 'GET') return json(res, 200, HEALTH);
    if (url.pathname === '/agent/mcp') {
      const response = await connectedRequest({ method: req.method, host: req.headers.host, origin, authorization: req.headers.authorization, protocol: req.headers['mcp-protocol-version'], message: req.method === 'POST' ? await readJSON(req) : undefined }, connections, async (name, args, connection) => {
        const result = await connectedCall(name, args, connection);
        emit('external-activity', { name: connection.name, tool: name, app: args.app || 'apps' });
        return noteChange(args.app, name, args, result);
      });
      return json(res, response.code, response.body);
    }
    const extensionOrigin = origin || (/^[a-p]{32}$/.test(req.headers['x-beedazzle-extension'] || '') ? 'chrome-extension://' + req.headers['x-beedazzle-extension'] : null);
    if (url.pathname.startsWith('/pair/')) {
      if (!extensionOrigin || req.method !== 'POST' || req.headers['x-beedazzle'] !== '1') return json(res, 403, { error: 'Use the BeeDazzle extension to connect.' });
      const body = await readJSON(req);
      if (url.pathname === '/pair/start') {
        // Only the real Origin header counts here: x-beedazzle-extension is the extension's own claim.
        const trusted = origin === STORE_EXTENSION, started = pairing.start(extensionOrigin, { trusted });
        if (trusted) await acceptPairing(started.id);
        return json(res, 200, { ...started, approved: trusted });
      }
      if (url.pathname === '/pair/poll') return json(res, 200, pairing.poll(body.id, extensionOrigin));
    }
    if (url.pathname === '/mcp') {
      const active = [...jobs].find(j => equalSecret(req.headers.authorization, `Bearer ${j.token}`));
      if (!active || origin) return json(res, 401, { error: 'Active job token required.' });
      if (req.method === 'GET' || req.method === 'DELETE') return json(res, 405, { error: 'Stateless JSON transport.' });
      if (req.method !== 'POST') return json(res, 405, { error: 'POST required.' });
      const message = await readJSON(req);
      if (message?.method === 'initialize') active.progress.stage('Agent connected; preparing the change');
      const result = await rpc(message, (name, args, about) => active.progress.tool(name, () => {
        if (!jobs.has(active) || active.controller.signal.aborted) throw new Error('This job has ended.');
        if (ATTACHMENT_TOOLS.some(t => t.name === name)) return attachments.invoke(active.attachmentBatch, name, args);
        if (name === IMAGE_BACKGROUND_TOOL.name) return saveAttachedBackground(active.target, args, active.attachmentBatch).then(r => noteChange(active.target, name, args, r));
        return scopedCall(active.target, name, args).then(r => noteChange(active.target, name, args, r));
      }, { ...args, ...about }), isDirect(active.target)
        ? { tools: [...DIRECT_TOOLS, ...ATTACHMENT_TOOLS], instructions: DIRECT_INSTRUCTIONS + ' ' + ATTACHMENT_INSTRUCTIONS }
        : isMacApp(active.target.key) ? { tools: pinnedMacTools(active.nativeContext?.runtime), instructions: active.nativeContext?.runtime === 'jvm' ? active.nativeContext.instructions + ' ' + ATTACHMENT_INSTRUCTIONS : CONNECTED_INSTRUCTIONS } : isGenericApp(active.target.key) || active.target.key.endsWith(':installed') ? { tools: pinnedGenericTools(active.nativeContext?.runtime), instructions: active.nativeContext?.runtime === 'native' ? active.nativeContext.instructions + ' ' + ATTACHMENT_INSTRUCTIONS : CONNECTED_INSTRUCTIONS } : { tools: [...TOOLS, ...(active.target.kind === 'browser' ? BROWSER_TOOLS : []), ...ATTACHMENT_TOOLS, ...(active.target.kind === 'browser' ? [] : [IMAGE_BACKGROUND_TOOL])], instructions: ATTACHMENT_INSTRUCTIONS });
      return json(res, result ? 200 : 202, result);
    }
    if (!extensionOrigin || extensionOrigin !== state.browser?.origin || !equalSecret(req.headers.authorization, `Bearer ${state.browser?.token}`)) return json(res, 401, { error: 'Connect the BeeDazzle extension to the BeeDazzle app.' });
    browserSeen = Date.now();
    if (url.pathname === '/ext/poll' && req.method === 'GET') { await loadCatalog(); return json(res, 200, { commands: relay.poll(), busy: jobs.size > 0, browserBusy: [...jobs].some(j => isExtension(j.target)), runs: [...jobs].filter(j => isExtension(j.target)).map(runInfo), agentReady: agents.some(a => a.ready), agent: state.agent, agents: extAgents() }); }
    if (req.method !== 'POST') return json(res, 405, { error: 'POST required.' });
    const body = await readJSON(req, url.pathname === '/ext/result' ? 24_000_000 : undefined); // a full-page screenshot
    if (url.pathname === '/ext/result') { relay.result(body.id, body.result); return json(res, 200, { ok: true }); }
    // One dictation sign-in for both: the paired extension sends its token if it has one and gets the app's
    // back. The host keeps the first one (a Mac host without accounts says so and the extension signs in itself).
    if (url.pathname === '/ext/account') return json(res, 200, await requestHost('host', { name: 'account-share', input: { token: typeof body.token === 'string' ? body.token : null } }));
    if (url.pathname === '/ext/chat') {
      if (!Number.isInteger(body.tab_id)) throw new Error('Choose a Chrome tab first.');
      const origin = targetOrigin(body.url);
      if (origin === 'null') throw new Error('The BeeDazzle app only changes HTTP and HTTPS websites.');
      // The agent picked in the extension, with the model and thinking level picked for it there.
      const agent = agents.find(a => a.name === state.agent && a.ready) || agents.find(a => a.ready), choice = agent ? choiceOf(agent.name) : {};
      // Each of the panel's chats has its own memory of earlier requests; an older extension sends no chat.
      const chat = typeof body.chat === 'string' && /^[\w-]{1,64}$/.test(body.chat) ? body.chat : '';
      // What the panel sends along counts when the chat is new here, or went on with a cloud model since.
      if (chat && Array.isArray(body.earlier)) {
        const earlier = body.earlier.filter(p => typeof p?.request === 'string' && typeof p?.reply === 'string').slice(-4).map(p => ({ request: p.request.slice(0, 2000), reply: p.reply.slice(0, 4000) }));
        const mine = conversations.get(`chat:${chat}`);
        if (earlier.length && !mine?.some(p => p.reply.slice(0, 4000) === earlier.at(-1).reply)) conversations.set(`chat:${chat}`, earlier);
      }
      await ask({ kind: 'browser', key: `browser:${body.tab_id}:${origin}`, displayKey: CHROME_APP, tabId: body.tab_id, origin, title: String(body.title || '').slice(0, 200), ...(chat ? { memory: `chat:${chat}` } : {}) }, body.text, agent?.name, [], choice.model, choice.effort, 'panel');
      return json(res, 200, { ok: true });
    }
    // The extension's agent picker: the agent is the same choice as the app's own; the model and thinking
    // level (both optional) are kept per agent for requests from the extension.
    if (url.pathname === '/ext/agent') {
      if (!agents.some(a => a.name === body.name && a.ready)) throw new Error('That agent isn’t signed in on this computer.');
      const label = AGENTS[body.name]?.label || 'This agent', models = catalog[body.name] || [];
      if (body.model !== undefined && (typeof body.model !== 'string' || !models.some(m => m.id === body.model))) throw new Error(`${label} can’t use that model. Choose one from the list.`);
      const model = body.model ?? choiceOf(body.name).model, chosen = models.find(m => m.id === model);
      if (body.effort !== undefined) {
        if (typeof body.effort !== 'string' || !Object.hasOwn(EFFORT_LABELS, body.effort)) throw new Error('That isn’t a thinking level. Choose one from the list.');
        if (!chosen?.efforts.includes(body.effort)) throw new Error(chosen?.efforts.length ? `${chosen.label} can’t think at the ${EFFORT_LABELS[body.effort]} level. Choose one from the list.` : `${chosen?.label || 'This model'} has no thinking levels to choose from.`);
      }
      state.agent = body.name;
      // A level is kept even when the next model lacks it, so switching back restores it.
      if (body.model !== undefined) state.models = { ...state.models, [body.name]: body.model };
      if (body.effort !== undefined) state.efforts = { ...state.efforts, [body.name]: body.effort };
      await persist(); emitStatus();
      return json(res, 200, { ok: true, agent: state.agent, ...choiceOf(state.agent) });
    }
    // Stops one chat's request, or (an older extension, no chat) every request from the browser.
    if (url.pathname === '/ext/cancel') {
      const chat = typeof body.chat === 'string' ? `chat:${body.chat}` : null;
      for (const j of jobs) if (isExtension(j.target) && (!chat || j.target.memory === chat)) j.controller.abort();
      return json(res, 200, { ok: true });
    }
    return json(res, 404, { error: 'Not found.' });
  } catch (e) { json(res, 400, { error: e.message }); }
});
server.on('error', e => { analytics.track('error', { type: 'companion', message: 'the agent connection could not start' }); emit('error', { text: `Agent connection could not start: ${e.message}. Close any other copy of BeeDazzle, then reopen this one.` }); });
server.listen(PORT, '127.0.0.1', () => emit('listening', { port: PORT }));

const lines = readline.createInterface({ input: process.stdin });
lines.on('line', async line => {
  let m;
  try {
    m = JSON.parse(line);
    if (['native-result', 'host-result'].includes(m.type)) { const p = nativePending.get(m.id); if (p) { clearTimeout(p.timer); nativePending.delete(m.id); if (m.error) p.reject(new Error(m.error)); else p.resolve(m.result); } return; }
    if (m.type === 'panel-tool') {
      try {
        if (!['read_mapping', 'run_mapping'].includes(m.name)) throw new Error('Unknown panel tool.');
        const args = { ...m.input, app: m.app }; macApps.assert(m.app);
        validateArguments(MAPPING_TOOLS.find(t => t.name === m.name).inputSchema, args);
        const result = await engines.invoke(m.name, args);
        if (result.isError) throw new Error(result.content);
        let value; try { value = JSON.parse(result.content); } catch { value = { message: result.content }; }
        emit('panel-result', { id: m.id, value });
      } catch (e) { emit('panel-result', { id: m.id, error: e.message }); }
      return;
    }
    if (m.type === 'approve-pair') await acceptPairing(m.id);
    else if (m.type === 'create-connection') emit('agent-export', await connections.create(m.name, [...(m.macos ? ['discord', 'notion', 'macos'] : ['discord', 'notion']), ...(m.apps === true ? ['apps'] : [])]));
    else if (m.type === 'export-connection') emit('agent-export', await connections.export(m.id));
    else if (m.type === 'revoke-connection') { await connections.revoke(m.id); requests.revoke(m.id); }
    else if (m.type === 'connections') connections.status();
    else if (m.type === 'agents') { agents = await detectAgents(); await loadCatalog(true); if (!agents.some(a => a.name === state.agent && a.ready)) state.agent = agents.find(a => a.ready)?.name || 'codex'; emitStatus(); }
    else if (m.type === 'select-agent') { if (!['codex', 'claude'].includes(m.name)) throw new Error('Unknown agent.'); state.agent = m.name; await persist(); emitStatus(); }
    else if (m.type === 'restore-browser') {
      // Background attempts must never open setup, launch a browser or interrupt another request.
      await direct.restore(m.browser, m.browserPID).catch(() => {});
    }
    else if (m.type === 'ask-browser') { await ask({ ...await resolveBrowser(m.browser, m.browserPID), ...windowChat(m, false) }, m.text, m.agent, m.files, m.model, m.effort, fromOf(m)); if (m.requestID) emit('request-result', { id: m.requestID }); }
    else if (m.type === 'undo-browser') { const target = await resolveBrowser(m.browser, m.browserPID), result = await pageCall(target, 'undo', {}); if (result.isError) throw new Error(result.content); emit('reply', { target: target.displayKey, text: result.content }); }
    else if (m.type === 'ask') { requireBrowserExtension(m.target); assertTarget(m.target); await ask({ kind: 'native', key: m.target, ...windowChat(m, true) }, m.text, m.agent, m.files, m.model, m.effort, fromOf(m)); if (m.requestID) emit('request-result', { id: m.requestID }); }
    else if (m.type === 'queue-request') {
      connections.active(m.connection, isMacApp(m.target) || isGenericApp(m.target) ? m.target : m.target.split(':')[0]);
      const browserTarget = isBrowserApp(m.target) ? await resolveBrowser(m.target, m.browserPID) : null;
      if (!browserTarget) assertTarget(m.target);
      await nativeRequestContext(browserTarget || { kind: 'native', key: m.target }, app => engines.discover(app), app => injection.attach(app));
      const batch = await attachments.capture(m.files);
      try { if (!browserTarget) assertTarget(m.target); requests.enqueue(m.connection, isMacApp(m.target) || isGenericApp(m.target) ? m.target : m.target.split(':')[0], m.text, m.target, attachments.list(batch), batch, browserTarget); }
      catch (e) { attachments.release(batch); throw e; }
      if (m.requestID) emit('request-result', { id: m.requestID });
    }
    else if (m.type === 'cancel-request') requests.cancelTarget(m.target);
    else if (m.type === 'enable-mac-app') await macApps.enable(m.app, m.name);
    else if (m.type === 'disable-mac-app') { try { if (state.installed[m.app]?.enabled) await installed.disable(m.app); } finally { await macApps.disable(m.app); requests.cancelTarget(m.app); for (const j of jobs) if (j.target.key === m.app) j.controller.abort(); } }
    else if (m.type === 'enable-engine') { if (runningOn(m.app)) throw new Error('Stop the request working on this app first.'); await macApps.enable(m.app, m.name); await installed.enable(m.app); }
    else if (m.type === 'mac-apps') { macApps.status(); await macApps.sync(); }
    else if (m.type === 'undo-runtime') { await engines.invoke('undo_runtime_mod', { app: m.app }); noteChange(m.app, 'undo_runtime_mod'); emit('reply', { target: m.app, text: 'Undid the last change.' }); }
    else if (m.type === 'undo-panel') { await macApps.invoke('undo_panel', { app: m.app }); noteChange(m.app, 'undo_panel'); emit('reply', { target: m.app, text: 'Brought back the previous panel.' }); }
    else if (m.type === 'undo-engine') { await engines.invoke('undo', { app: m.app }); noteChange(m.app, 'undo'); emit('reply', { target: m.app, text: 'Undid the last change.' }); }
    else if (m.type === 'remove-panel') { await macApps.invoke('remove_panel', { app: m.app }); noteChange(m.app, 'remove_panel'); emit('reply', { target: m.app, text: 'Removed the panel. Undo brings it back.' }); }
    else if (m.type === 'sample-panel') {
      await macApps.enable(m.app, m.name);
      const current = macApps.get(m.app);
      if (current.panel) throw new Error('This app already has a panel. Use Undo before trying the sample.');
      assertOriginalWindowTool('save_panel');
      emit('reply', { target: m.app, text: 'Your sample notes panel is ready. Save a note, switch apps, then come back. Undo removes the panel.' });
    }
    else if (m.type === 'enable-app') { if (runningOn(m.app)) throw new Error('Stop the request working on this app first.'); await installed.enable(m.app, { name: m.name }); }
    else if (m.type === 'disable-app') { if (runningOn(m.app)) throw new Error('Stop the request working on this app first.'); await installed.disable(m.app); }
    else if (m.type === 'refresh-apps') { await installed.refresh(); }
    else if (m.type === 'loaded') { assertDemoTarget(m.target); const r = await mods.reapply(m.target); if (r.isError) emit('error', { text: r.content }); }
    // The window's switches for saved changes: on, off, or removed. An app that isn't open keeps the
    // change as set and applies it when it opens.
    else if (m.type === 'mod') {
      assertTarget(m.target);
      if (!['toggle_mod', 'delete_mod'].includes(m.name) || typeof m.id !== 'string') throw new Error('Unknown change.');
      const key = modsTarget(m.target), app = key.replace(/:installed$/, '');
      if (!mods.list(key).some(x => x.id === m.id)) throw new Error('This change was already deleted.');
      const live = installed.info[app]?.status === 'ready';
      const result = await mods.change(key, m.name, m.name === 'toggle_mod' ? { id: m.id, enabled: !!m.enabled } : { id: m.id }, live ? undefined : async () => ({ content: 'Saved for the next start.' }));
      if (result?.isError) throw new Error(result.content);
      noteChange(m.target, m.name, { enabled: !!m.enabled });
      if (installed.info[app]) installed.status(app, installed.info[app].status, installed.info[app].message);
      if (m.requestID) emit('request-result', { id: m.requestID });
    }
    else if (m.type === 'featured-install') {
      const value = await featuredChanges.install(m);
      if (m.requestID) emit('request-result', { id: m.requestID, value });
    }
    else if (['hub-files', 'hub-install', 'hub-shared'].includes(m.type)) { const value = await hub.handle(m, assertTarget); if (m.requestID) emit('request-result', { id: m.requestID, value }); }
    else if (m.type === 'undo') { assertTarget(m.target); if (installed.isNative(m.target)) await injection.serial(() => injection.undoMods(m.target)); else await mods.undo(modsTarget(m.target)); noteChange(m.target, 'undo'); emit('reply', { target: m.target, text: 'Undid the last change.' }); }
    else if (m.type === 'preset') { assertDemoTarget(m.target); await mods.change(m.target, 'save_mod', preset(m.target, m.name)); emit('reply', { target: m.target, text: 'Applied. Undo brings back the previous look.' }); }
    else if (m.type === 'reset') { assertTarget(m.target); if (installed.isNative(m.target)) await injection.clearMods(m.target); else await mods.reset(modsTarget(m.target)); noteChange(m.target, 'reset'); emit('reply', { target: m.target, text: 'Restored the original look. Undo brings your changes back.' }); }
    else if (m.type === 'cancel') { for (const j of jobs) if (m.runID ? j.id === m.runID : !m.target || (j.target.displayKey || j.target.key) === m.target) j.controller.abort(); } // one app's request, or (no target) all
  } catch (e) {
    // Only the message's type: the error can name apps or paths. A request counts its own failures (ask).
    if (/^[a-z-]{1,40}$/.test(m?.type || '') && !m.type.startsWith('ask')) analytics.track('error', { type: 'command', message: `${m.type} failed` });
    if (e.code === 'browser_setup_required') emit('browser-setup', { bundle: e.app.slice(4) }); if (m?.requestID) emit('request-result', { id: m.requestID, error: e.message }); else emit('error', { text: e.message }); }
});
// app:<slug> targets (Linux/Windows, enabled) keep their mods under app:<slug>:installed.
function assertTarget(target) { if (isMacApp(target)) return macApps.assert(target); if (isGenericApp(target)) return engines.assert(target); if (!/^(notion|discord):(demo|installed)$/.test(target)) throw new Error('Unknown app target.'); }
function assertDemoTarget(target) { if (isGenericApp(target)) throw new Error('Presets and the local demo are for Discord and Notion.'); assertTarget(target); }
// A Mac app connected through its web frontend (enable-engine) keeps its mods under mac:<bundle id>:installed too.
function modsTarget(target) { return isGenericApp(target) || (isMacApp(target) && state.installed?.[target]) ? target + ':installed' : target; }
function preset(target, name) {
  if (name === 'reconstruct') return reconstructionPreset(target);
  const notion = target.startsWith('notion:');
  const css = name === 'focus' ? notion
    ? '.notion { grid-template-columns:1fr !important } [data-bd-sidebar], .notion-sidebar-container { display: none !important; } [data-bd-document], .notion-page-content { max-width: 760px !important; margin-inline:auto !important; }'
    : '[data-bd-members], [class*="membersWrap"] { display:none !important; } [data-bd-messages], [class*="chatContent"] { font-size:16px !important; }'
    : ':root { --bd-accent: #cb9714; --bd-surface: #fffdf4; } [data-bd-document], .notion-page-content { font-family: Georgia,serif !important; line-height:1.85 !important; } [data-bd-app="discord"] { --bd-bg:#222620; --bd-panel:#191d18; --bd-accent:#d4bb77; }';
  return { name: name === 'focus' ? 'Focus mode' : 'Warm reading', css, js: '' };
}
// ---- usage analytics (analytics.mjs, docs/ANALYTICS.md) ----
// Kept above the awaits at the end: a message or a request can arrive while they wait.
// Who asked in the Linux/Windows window ('window', or its side bee); the Mac app sends no `from`.
function fromOf(m) { return ['window', 'side bee'].includes(m.from) ? m.from : 'mac'; }
// The app a request or change is for, by its slug only ('discord', 'spotify', 'chrome'), never a title or page.
function appSlug(key) {
  const k = String(key || '').replace(/:(installed|demo)$/, '');
  if (k.startsWith('browser:')) return 'chrome';
  const slug = k.startsWith('mac:') ? k.slice(4).split('.').at(-1) : k.replace(/^app:/, '');
  return /^[\w.-]{1,80}$/.test(slug) ? slug.toLowerCase() : 'other';
}
function requestAbout(target, agent, files, model, effort, from) {
  return { via: 'app', from, agent: agent.name, ...(validModel(model) ? { model } : {}), ...(validEffort(effort) ? { effort } : {}), attachments: Array.isArray(files) ? files.length : 0, app: appSlug(target.displayKey || target.key) };
}
// A request ended. The app's own are counted here; the extension's get these numbers in their reply.
function finished(current, ok, problem) {
  const spend = current.progress.spend, stopped = current.controller.signal.aborted;
  const stats = { seconds: Math.round((Date.now() - current.started) / 1000), steps: current.progress.calls, ...(spend ? { tokens: spend.tokens } : {}),
    ...(Number.isFinite(spend?.usd) ? { cost_usd: Math.round(spend.usd * 1e6) / 1e6 } : {}), stopped };
  if (!current.about) return stats;
  analytics.track('request_finished', { ...current.about, ok, ...stats });
  if (problem && !stopped) analytics.track('error', { type: 'request', message: problem });
}
// A change saved, switched, removed or undone in an app. Websites' changes are the extension's to count.
const CHANGES = { save_mod: 'mod_saved', save_image_background: 'mod_saved', save_runtime_mod: 'mod_saved', save_panel: 'mod_saved', toggle_mod: 'mod_toggled',
  delete_mod: 'mod_deleted', remove_runtime_mod: 'mod_deleted', remove_panel: 'mod_deleted', reset: 'mod_deleted', undo: 'mod_undone', undo_runtime_mod: 'mod_undone', undo_panel: 'mod_undone' };
function noteChange(target, name, args = {}, result) {
  const key = typeof target === 'string' ? target : target?.kind === 'browser' ? '' : target?.key;
  if (!key || isBrowserApp(key) || !CHANGES[name] || result?.isError) return result;
  const event = CHANGES[name], kind = name === 'save_runtime_mod' ? 'js' : args.css && args.js ? 'css+js' : args.js ? 'js' : 'css';
  analytics.track(event, { app: appSlug(key), ...(event === 'mod_saved' ? { kind, new: !args.id } : {}), ...(name === 'toggle_mod' ? { on: !!args.enabled } : {}) });
  return result;
}
let stopping = false;
lines.on('close', () => { stopping = true; for (const j of jobs) j.controller.abort(); void analytics.close(); void injection.close(); relay.close(); void installed.close(); server.close(); setTimeout(() => process.exit(0), 1000).unref(); });
async function monitorApps() {
  if (stopping) return;
  try { await installed.refresh(); } catch (e) { emit('error', { text: e.message }); }
  try { hub.publish(); } catch {}
  if (!stopping) setTimeout(monitorApps, 2000).unref();
}
void monitorApps();
agents = await detectAgents(); await loadCatalog(true); if (!agents.some(a => a.name === state.agent && a.ready)) state.agent = agents.find(a => a.ready)?.name || 'codex'; emitStatus();
setInterval(emitStatus, 5000).unref();
