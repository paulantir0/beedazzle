// A stand-in for desktop/host/shell.mjs that drives the window with demo data. It speaks the same
// window protocol (state lines on the event stream, commands, uploads), so the page cannot tell.
import { randomUUID } from 'node:crypto';

const LEVEL = (id, label) => ({ id, label });
const CLAUDE_LEVELS = [LEVEL('low', 'Low'), LEVEL('medium', 'Medium'), LEVEL('high', 'High'), LEVEL('xhigh', 'Extra high'), LEVEL('max', 'Max')];
const CODEX_LEVELS = CLAUDE_LEVELS.slice(0, 4);
const MODELS = {
  claude: [{ id: 'opus', label: 'Opus 5.5', efforts: CLAUDE_LEVELS }, { id: 'sonnet', label: 'Sonnet 5.5', efforts: CLAUDE_LEVELS }, { id: 'haiku', label: 'Haiku 5.5', efforts: [] }],
  codex: [{ id: 'gpt-example-astra', label: 'Example Astra', efforts: CODEX_LEVELS }, { id: 'gpt-example-sol', label: 'Example Sol', efforts: CODEX_LEVELS.slice(0, 3) }],
};
// What the demo "hears" when you dictate: the microphone really records, but nothing is sent anywhere.
const SPOKEN = 'make the message text a little bigger and hide the gift button next to the emoji picker';
const SUGGESTIONS = {
  discord: ['Hide the member list', 'Make messages easier to read', 'A calmer, darker sidebar'],
  slack: ['Collapse the sidebar to icons', 'Hide the Huddles button', 'Bigger message text'],
  code: ['A quieter status bar', 'Hide the minimap everywhere', 'Rounder tabs'],
  obsidian: ['A wider reading column', 'Serif headings', 'Hide the ribbon'],
  spotify: ['Hide podcasts on Home', 'Bigger album art', 'A compact now-playing bar'],
  web: ['Hide this site’s sidebar', 'Turn this page dark', 'Remove the cookie banner'],
};

export class MockShell {
  constructor({ pairing = false, empty = false } = {}) {
    this.subscribers = new Set();
    this.uploads = new Map();
    this.timers = [];
    const now = Date.now();
    this.state = {
      os: 'Linux', companion: 'running', error: '',
      agents: [
        { name: 'claude', label: 'Claude Code', installed: true, ready: !empty, models: MODELS.claude },
        { name: 'codex', label: 'Codex', installed: true, ready: !empty, models: MODELS.codex },
      ],
      selectedAgent: 'claude', selectedModel: { claude: 'opus', codex: 'gpt-example-astra' }, selectedEffort: { claude: 'high', codex: 'high' },
      apps: [
        { id: 'discord', name: 'Discord', group: 'ready', state: 'ready', changes: empty ? 0 : 2, note: 'Connected' },
        { id: 'slack', name: 'Slack', group: 'ready', state: 'enable', changes: 0, note: 'Needs a restart' },
        { id: 'code', name: 'Visual Studio Code', group: 'ready', state: 'closed', changes: empty ? 0 : 1, note: 'Not open' },
        { id: 'obsidian', name: 'Obsidian', group: 'ready', state: 'enable', changes: 0, note: 'Needs a restart' },
        { id: 'spotify', name: 'Spotify', group: 'ready', state: 'enable', changes: 0, note: 'Needs a restart' },
        { id: 'web', name: 'Websites in Chrome', group: 'web', state: 'ready', changes: 0, note: 'The tab you have open' },
        ...['Files', 'Firefox', 'GIMP', 'LibreOffice Writer', 'Settings', 'Terminal', 'Text Editor', 'Thunderbird', 'VLC media player']
          .map(name => ({ id: name.toLowerCase().replace(/\W+/g, '-'), name, group: 'other', state: 'unsupported', changes: 0, note: '' })),
      ],
      suggestions: SUGGESTIONS,
      runs: [],
      pairing: pairing ? { id: 'p1', code: '4F2K-9Q' } : null,
      browserConnected: !empty,
      connections: empty ? [] : [{ id: 'k1', name: 'Claude Code in my terminal' }], connectionExport: null, externalActivity: '',
      autostart: true, version: '0.16.3',
      account: { signedIn: !empty, linking: null, message: '' }, focus: null,
    };
    this.dictations = new Map();
    // Chats per app, like the real shell: { id, at, updated, messages }; the window gets the list and
    // the messages of each app's newest chat and of the ones it has open.
    const chat = (id, ago, messages) => ({ id, at: now - ago - 60e3, updated: now - ago, messages: messages.map(([role, text, extra], i) => ({ id: `${id}-${i}`, role, ...(role === 'change' ? { title: text } : { text }), at: now - ago, ...extra })) });
    const asked = (id, ago, request, answer, change) => chat(id, ago, [['you', request], ['bee', answer], ...(change ? [['change', change, { detail: '' }]] : [])]);
    this.chats = empty ? {} : {
      discord: [
        chat('d-reading', 1790e3, [
          ['you', 'Hide the member list and make messages easier to read'],
          ['bee', 'Done. The member list on the right is hidden, and messages are 16px with a little more space between lines.'],
          ['change', 'Hide the member list', { detail: 'Larger message text and line spacing' }],
          ['you', 'Make the server list narrower too'],
          ['bee', 'The server list is now 56px wide, with smaller server icons. Hover still shows each server’s name.'],
          ['change', 'Narrower server list', { detail: 'Icons at 36px, 56px column' }],
        ]),
        asked('d-gift', 26 * 3600e3, 'Hide the gift button next to the emoji picker', 'The gift button is gone from the message box.', 'Hide the gift button'),
        asked('d-dark', 3 * 86400e3, 'A calmer, darker sidebar', 'The channel list is a shade darker with softer unread dots.', 'Calmer sidebar'),
        asked('d-font', 4 * 86400e3, 'Use a serif font for messages', 'Messages are in Georgia now; names and the UI keep their font.', 'Serif messages'),
        asked('d-badges', 5 * 86400e3, 'Hide Nitro badges next to names', 'Badges next to names are hidden.', 'Hide Nitro badges'),
        asked('d-compact', 6 * 86400e3, 'Compact mode, but keep avatars', 'Messages sit closer together and avatars stay.', 'Compact with avatars'),
        asked('d-typing', 12 * 86400e3, 'Hide “someone is typing”', 'The typing line under the message box is hidden.', 'Hide typing'),
      ],
      code: [asked('v-minimap', 86400e3, 'Hide the minimap', 'The minimap is hidden in every editor.', 'Hide the minimap')],
      web: [asked('w-cookies', 2 * 86400e3, 'Remove the cookie banner on this site', 'The banner is hidden on example.com.', 'No cookie banner')],
    };
    this.viewing = new Set(); this.focusChat = new Map();
  }
  chatsOf(app) { return this.chats[app] || []; }
  chatIn(app, id) { return this.chatsOf(app).find(c => c.id === id) || null; }
  newest(app) { return [...this.chatsOf(app)].sort((a, b) => b.updated - a.updated)[0] || null; }
  newChat(app) {
    const empty = this.chatsOf(app).find(c => !c.messages.length);
    if (empty) return empty;
    const chat = { id: randomUUID(), at: Date.now(), updated: Date.now(), messages: [] };
    this.chats[app] = [...this.chatsOf(app), chat];
    return chat;
  }
  chatFor(app) { return this.chatIn(app, this.focusChat.get(app)) || this.newest(app) || this.newChat(app); }

  // Dictation, faked: words arrive while audio does, a few at a time, settling every few words.
  dictationAudio(id, seq, body) {
    const d = this.dictations.get(id);
    if (!d) throw Object.assign(new Error('This dictation has ended.'), { expected: true });
    d.bytes += body.length;
    if (!d.timer) d.timer = setInterval(() => this.hear(d), 320);
  }
  hear(d) {
    if (d.heard >= d.words.length) return;
    d.heard++;
    const pending = d.words.slice(d.settled, d.heard).join(' ');
    if (d.heard - d.settled >= 4 || d.heard === d.words.length) { this.emit(d, { type: 'Results', transcript: pending, is_final: true, speech_final: d.heard === d.words.length }); d.settled = d.heard; }
    else this.emit(d, { type: 'Results', transcript: pending, is_final: false, speech_final: false });
  }
  emit(d, message) { const line = JSON.stringify(message) + '\n'; d.backlog.push(line); for (const w of d.listeners) w(line); }
  dictationEvents(id, write) {
    const d = this.dictations.get(id);
    if (!d) { write(JSON.stringify({ type: 'Error', message: 'This dictation has ended.' }) + '\n'); write(null); return () => {}; }
    for (const line of d.backlog) write(line);
    d.listeners.add(write);
    return () => d.listeners.delete(write);
  }

  view() {
    const chats = {}, messages = {}, working = new Set(this.state.runs.map(r => r.chat));
    for (const [app, list] of Object.entries(this.chats)) {
      const shown = list.filter(c => c.messages.length || this.viewing.has(c.id)).sort((a, b) => b.updated - a.updated);
      if (shown.length) chats[app] = shown.map(c => ({ id: c.id, title: (c.messages.find(m => m.role === 'you')?.text || '').slice(0, 120), at: c.at, updated: c.updated }));
      for (const c of list) if (c === this.newest(app) || this.viewing.has(c.id) || working.has(c.id)) messages[c.id] = c.messages;
    }
    const lastChange = {};
    for (const app of Object.keys(this.chats)) { const m = this.chatsOf(app).flatMap(c => c.messages).filter(x => x.role === 'change' && !x.undone).sort((a, b) => a.at - b.at).at(-1); if (m) lastChange[app] = m.id; }
    return { ...this.state, chats, messages, lastChange };
  }
  publish() { const line = JSON.stringify(this.view()) + '\n'; for (const w of this.subscribers) { try { w(line); } catch {} } }
  change(patch) { Object.assign(this.state, patch); this.publish(); }
  subscribe(write) { this.subscribers.add(write); write(JSON.stringify(this.view()) + '\n'); return () => this.subscribers.delete(write); }
  app(id) { const a = this.state.apps.find(x => x.id === id); if (!a) throw Object.assign(new Error('Unknown app.'), { expected: true }); return a; }
  push(app, chatId, ...items) {
    const chat = this.chatIn(app, chatId) || this.chatFor(app);
    chat.messages = [...chat.messages, ...items.map(i => ({ id: randomUUID(), at: Date.now(), ...i }))]; chat.updated = Date.now();
    this.publish(); return chat;
  }
  edit(app, fn) { for (const c of this.chatsOf(app)) c.messages = c.messages.map(m => fn(m) || m); }
  setApp(id, patch) { this.change({ apps: this.state.apps.map(a => a.id === id ? { ...a, ...patch } : a) }); }
  look(app, chat) { this.focusChat.set(app, chat); this.viewing.add(chat); }
  later(ms, fn) { const t = setTimeout(fn, ms); this.timers.push(t); return t; }

  async upload(name, body) { const id = randomUUID(); this.uploads.set(id, { name: String(name || 'Attachment'), bytes: body.length }); return { id, name: String(name || 'Attachment'), bytes: body.length }; }
  async releaseUploads() {}
  async openWindow() {}
  quit() {}

  async command(body) {
    const s = this.state;
    switch (body.type) {
      case 'ask': {
        if (body.app === '__another') {
          const text = String(body.text || '').trim(), lower = ` ${text.toLowerCase()} `;
          const hit = [...s.apps].sort((a, b) => b.name.length - a.name.length).find(a => a.id !== 'web' && lower.includes(` ${a.name.toLowerCase()} `));
          if (!hit || hit.group === 'other') { const here = this.push('__another', body.chat, { role: 'you', text }, { role: 'bee', text: hit ? `${hit.name} isn’t built on web technology, so BeeDazzle can’t change it yet.` : 'BeeDazzle couldn’t find that app on this computer. Name it as it appears in your apps menu, or pick it from the list.' }); return { app: '__another', chat: here.id }; }
          const fresh = this.newChat(hit.id); this.focusChat.set(hit.id, fresh.id);
          this.change({ focus: { app: hit.id, chat: fresh.id, nonce: randomUUID() } });
          if (hit.state !== 'ready') { this.push(hit.id, fresh.id, { role: 'you', text }, { role: 'bee', text: `To change ${hit.name}, BeeDazzle has to restart it. Click Restart ${hit.name}, then send this again.` }); return { app: hit.id, chat: fresh.id }; }
          body = { ...body, app: hit.id, chat: fresh.id };
        }
        const app = this.app(body.app);
        if (s.runs.some(r => r.app === app.id)) throw Object.assign(new Error('This one is still working. Stop it or wait for it to finish.'), { expected: true });
        const text = String(body.text || '').trim();
        if (!text) throw Object.assign(new Error('Write what should change.'), { expected: true });
        const files = (body.uploads || []).map(id => this.uploads.get(id)?.name).filter(Boolean);
        const chat = body.chat ? this.chatIn(app.id, body.chat) : this.chatFor(app.id);
        if (!chat) throw Object.assign(new Error('This chat was deleted. Start a new one.'), { expected: true });
        this.focusChat.set(app.id, chat.id);
        this.push(app.id, chat.id, { role: 'you', text, files });
        const agent = s.agents.find(a => a.name === s.selectedAgent);
        // A believable trace: the window shows these as the agent's steps, then keeps them above the reply.
        const model = agent.models.find(m => m.id === (s.selectedModel[agent.name] || '')), level = model?.efforts.find(l => l.id === s.selectedEffort[agent.name]);
        const handoff = { agent: agent.label, ...(model?.id ? { model: model.label } : {}), ...(level ? { effort: level.label } : {}), ...(files.length ? { files: files.length } : {}) };
        // A believable run: steps (running, then done with a result), the agent's notes, and pauses to think.
        const saved = `“${text.length > 40 ? text.slice(0, 38) + '…' : text}”`;
        const script = [
          { what: `Checked BeeDazzle’s connection to ${app.name}`, now: `Checking BeeDazzle’s connection to ${app.name}`, ms: 420, result: '{ "runtime": "electron", "windows": 1 }' },
          { note: 'think', what: 'Finding the server list\n\nThe left column is a nav labelled Servers. Measure it before changing anything.', gap: 1600 },
          { what: 'Checked your saved changes', now: 'Checking your saved changes', ms: 180, result: '[]' },
          { what: `Looked for things on ${app.name}’s screen`, now: `Looking for things on ${app.name}’s screen`, detail: '[class*="sidebar"], nav[aria-label="Servers"]', ms: 610, result: '2 matches\nnav[aria-label="Servers"]  72 × 812\n[class*="sidebar_a4d4d9"]  240 × 812' },
          { what: 'Measured the server list', now: 'Measuring the server list', detail: 'const list = document.querySelector(\'nav[aria-label="Servers"]\');\nreturn list ? list.getBoundingClientRect().width : null;', ms: 2600, result: '72' },
          { note: 'say', what: 'The list is 72px wide. I’ll make it 56px and shrink the server icons to match.', gap: 1400 },
          { what: `Tried a change in ${app.name}`, now: `Trying a change in ${app.name}`, detail: 'document.querySelector(\'nav[aria-label="Servers"]\').style.width = "56px";', ok: false, error: 'The app window was reloading. Try again in a moment.', ms: 90 },
          { what: `Saved the change ${saved}`, now: `Saving the change ${saved}`, detail: 'nav[aria-label="Servers"] {\n  width: 56px !important;\n}\nnav[aria-label="Servers"] [class*="listItem"] {\n  transform: scale(.85);\n}', ms: 820, result: `Saved. It applies now and whenever ${app.name} opens.` },
          { what: `Took a screenshot of ${app.name}`, now: `Taking a screenshot of ${app.name}`, ms: 1300 },
        ];
        const started = Date.now(), done = [], run = patch => ({ runs: [{ id: `run-${started}`, app: app.id, chat: chat.id, since: started, handoff, ...patch }] });
        this.change(run({ text: `Starting ${agent.label}`, steps: [] }));
        let t = 900;
        for (const { now, gap, ...step } of script) {
          if (step.note) { this.later(t, () => { done.push({ ...step, ok: true, ms: 0, at: Date.now() }); this.change(run({ text: 'Waiting for the agent’s next step', steps: [...done] })); }); t += gap; continue; }
          let at;
          this.later(t, () => { at = Date.now(); this.change(run({ text: 'Working', steps: [...done, { what: now, detail: step.detail, ok: null, ms: 0, at }] })); });
          this.later(t + step.ms, () => { done.push({ ok: true, ...step, at }); this.change(run({ text: 'Waiting for the agent’s next step', steps: [...done] })); });
          t += step.ms + 1200;
        }
        this.later(t + 600, () => {
          this.change({ runs: [] });
          this.push(app.id, chat.id,
            { role: 'work', seconds: Math.round((Date.now() - started) / 1000), handoff, steps: done },
            { role: 'bee', text: `Done. ${text.replace(/[.!]+$/, '')}: it’s live in ${app.name} now, and it stays when ${app.name} reopens.` },
            { role: 'change', title: text.length > 48 ? text.slice(0, 46) + '…' : text, detail: '' });
          this.setApp(app.id, { changes: app.changes + 1, state: 'ready', note: 'Connected' });
        });
        return { app: app.id, chat: chat.id };
      }
      case 'new-chat': { const chat = this.newChat(body.app); this.look(body.app, chat.id); this.publish(); return { chat: chat.id }; }
      case 'view-chat': { if (!this.chatIn(body.app, body.chat)) throw Object.assign(new Error('This chat was deleted.'), { expected: true }); this.look(body.app, body.chat); this.publish(); return; }
      case 'delete-chat': {
        if (s.runs.some(r => r.chat === body.chat)) throw Object.assign(new Error('This chat is still working. Stop it or wait for it to finish.'), { expected: true });
        this.chats[body.app] = this.chatsOf(body.app).filter(c => c.id !== body.chat); this.viewing.delete(body.chat); this.publish(); return;
      }
      case 'cancel': {
        for (const t of this.timers) clearTimeout(t); this.timers = [];
        const run = s.runs[0]; this.change({ runs: [] });
        if (run) this.push(run.app, run.chat, { role: 'note', text: 'Stopped. Nothing was changed.' });
        return;
      }
      case 'undo': {
        const app = this.app(body.app); if (!app.changes) return;
        const last = this.chatsOf(app.id).flatMap(c => c.messages).filter(m => m.role === 'change' && !m.undone).sort((a, b) => a.at - b.at).at(-1);
        this.edit(app.id, m => m === last ? { ...m, undone: true } : null);
        this.push(app.id, null, { role: 'note', text: `Undid “${last?.title || 'the last change'}”.` });
        this.setApp(app.id, { changes: app.changes - 1 }); return;
      }
      case 'reset': {
        const app = this.app(body.app);
        this.edit(app.id, m => m.role === 'change' ? { ...m, undone: true } : null);
        this.push(app.id, null, { role: 'note', text: `${app.name} is back to its original look. Undo brings your changes back.` });
        this.setApp(app.id, { changes: 0 }); return;
      }
      case 'enable-app': {
        const app = this.app(body.app);
        this.setApp(app.id, { state: 'connecting', note: `Reopening ${app.name}…` });
        this.later(2200, () => this.setApp(app.id, { state: 'ready', note: 'Connected' }));
        return;
      }
      case 'disable-app': { const app = this.app(body.app); this.setApp(app.id, { state: 'enable', note: 'Changes are off', changes: app.changes }); return; }
      case 'open-app': { const app = this.app(body.app); this.setApp(app.id, { state: 'ready', note: 'Connected' }); return; }
      case 'select-agent': {
        const agent = s.agents.find(a => a.name === body.name);
        if (!agent) throw Object.assign(new Error('Unknown agent.'), { expected: true });
        const model = typeof body.model === 'string' ? body.model : s.selectedModel[agent.name] || '';
        const chosen = agent.models.find(m => m.id === model);
        if (!chosen) throw Object.assign(new Error('Unknown model.'), { expected: true });
        const effort = typeof body.effort === 'string' ? body.effort : s.selectedEffort[agent.name] || '';
        this.change({ selectedAgent: agent.name, selectedModel: { ...s.selectedModel, [agent.name]: model }, selectedEffort: { ...s.selectedEffort, [agent.name]: chosen.efforts.some(l => l.id === effort) ? effort : chosen.efforts.some(l => l.id === 'high') ? 'high' : chosen.efforts[0]?.id || '' } }); return;
      }
      case 'approve-pair': case 'deny-pair': this.change({ pairing: null, browserConnected: body.type === 'approve-pair' || s.browserConnected }); return;
      case 'autostart': this.change({ autostart: !!body.on }); return;
      case 'create-connection': this.change({ connections: [...s.connections, { id: randomUUID(), name: String(body.name || 'My agent') }], connectionExport: { config: '{ "mcpServers": { "beedazzle": { "command": "…" } } }', url: 'http://127.0.0.1:8798/agent/mcp', token: 'demo-token', setup: 'demo setup' } }); return;
      case 'export-connection': this.change({ connectionExport: { config: '{}', url: 'http://127.0.0.1:8798/agent/mcp', token: 'demo-token', setup: 'demo setup' } }); return;
      case 'revoke-connection': this.change({ connections: s.connections.filter(c => c.id !== body.id) }); return;
      case 'drop-upload': this.uploads.delete(body.id); return;
      case 'dismiss-error': this.change({ error: '' }); return;
      case 'account-link':
        this.change({ account: { ...s.account, linking: { code: 'HXQM-4827' } } });
        this.later(3500, () => { if (this.state.account.linking) this.change({ account: { signedIn: true, linking: null, message: '' } }); });
        return;
      case 'account-cancel': this.change({ account: { ...s.account, linking: null } }); return;
      case 'account-open': return;
      case 'account-signout': this.change({ account: { signedIn: false, linking: null, message: '' } }); return;
      case 'dictation-start': {
        if (!s.account.signedIn) throw Object.assign(new Error('Sign in to BeeDazzle to dictate.'), { expected: true });
        for (const [old, d] of this.dictations) { clearInterval(d.timer); for (const w of d.listeners) w(null); this.dictations.delete(old); }
        const id = randomUUID();
        this.dictations.set(id, { id, bytes: 0, words: SPOKEN.split(' '), heard: 0, settled: 0, backlog: [], listeners: new Set(), started: Date.now(), timer: null });
        return { id };
      }
      case 'dictation-stop': {
        const d = this.dictations.get(body.id); if (!d) return;
        clearInterval(d.timer); this.dictations.delete(body.id);
        if (d.heard > d.settled) this.emit(d, { type: 'Results', transcript: d.words.slice(d.settled, d.heard).join(' '), is_final: true, speech_final: true });
        setTimeout(() => { this.emit(d, { type: 'Closed', seconds: Math.round((Date.now() - d.started) / 1000) }); for (const w of d.listeners) w(null); }, 300);
        return;
      }
      case 'agents': case 'refresh-apps': case 'open-extension-store': case 'open-link': case 'quit': return;
      default: throw Object.assign(new Error('Unknown command.'), { expected: true });
    }
  }
}
