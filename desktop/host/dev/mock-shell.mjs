// A stand-in for desktop/host/shell.mjs that drives the window with demo data. It speaks the same
// window protocol (state lines on the event stream, commands, uploads), so the page cannot tell.
import { randomUUID } from 'node:crypto';

const LEVEL = (id, label, note) => ({ id, label, note });
const CLAUDE_LEVELS = [LEVEL('low', 'Low', 'Quick, light thinking'), LEVEL('medium', 'Medium', 'Balanced'), LEVEL('high', 'High', 'Thinks it through'), LEVEL('xhigh', 'Extra high', 'For harder changes'), LEVEL('max', 'Max', 'Deepest and slowest')];
const CODEX_LEVELS = [LEVEL('low', 'Low', 'Fast responses with lighter reasoning'), LEVEL('medium', 'Medium', 'Balances speed and reasoning depth'), LEVEL('high', 'High', 'Greater reasoning depth for complex problems'), LEVEL('xhigh', 'Extra high', 'Extra reasoning for the hardest changes')];
const MODELS = {
  claude: [{ id: '', label: 'Default', note: 'Your setting', efforts: CLAUDE_LEVELS }, { id: 'opus', label: 'Opus 5.5', note: 'Most capable', efforts: CLAUDE_LEVELS }, { id: 'sonnet', label: 'Sonnet 5.5', note: 'Balanced', efforts: CLAUDE_LEVELS }, { id: 'haiku', label: 'Haiku 5.5', note: 'Fastest', efforts: [] }],
  codex: [{ id: '', label: 'Default', note: 'Your setting', efforts: CODEX_LEVELS }, { id: 'gpt-example-large', label: 'Example Large', note: 'Most capable for complex changes', efforts: CODEX_LEVELS, defaultEffort: 'medium' }, { id: 'gpt-example-fast', label: 'Example Fast', note: 'Fast, go-to model for everyday work', efforts: CODEX_LEVELS.slice(0, 3), defaultEffort: 'low' }],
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
      selectedAgent: 'claude', selectedModel: { claude: 'sonnet', codex: '' }, selectedEffort: { claude: 'high', codex: 'high' },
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
      chats: empty ? {} : {
        discord: [
          { id: 'c1', role: 'you', text: 'Hide the member list and make messages easier to read', at: now - 3600e3 },
          { id: 'c2', role: 'bee', text: 'Done. The member list on the right is hidden, and messages are 16px with a little more space between lines.', at: now - 3590e3 },
          { id: 'c3', role: 'change', title: 'Hide the member list', detail: 'Larger message text and line spacing', at: now - 3590e3 },
          { id: 'c4', role: 'you', text: 'Make the server list narrower too', at: now - 1800e3 },
          { id: 'c5', role: 'bee', text: 'The server list is now 56px wide, with smaller server icons. Hover still shows each server’s name.', at: now - 1790e3 },
          { id: 'c6', role: 'change', title: 'Narrower server list', detail: 'Icons at 36px, 56px column', at: now - 1790e3 },
        ],
        code: [
          { id: 'v1', role: 'you', text: 'Hide the minimap', at: now - 86400e3 },
          { id: 'v2', role: 'bee', text: 'The minimap is hidden in every editor.', at: now - 86390e3 },
          { id: 'v3', role: 'change', title: 'Hide the minimap', detail: '', at: now - 86390e3 },
        ],
      },
      busy: null,
      pairing: pairing ? { id: 'p1', code: '4F2K-9Q' } : null,
      browserConnected: !empty, extensionDir: '/home/you/.local/opt/BeeDazzle/extension',
      connections: empty ? [] : [{ id: 'k1', name: 'Claude Code in my terminal' }], connectionExport: null, externalActivity: '',
      autostart: true, version: '0.16.0',
      account: { signedIn: !empty, linking: null, message: '' }, focus: null,
    };
    this.dictations = new Map();
  }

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

  view() { return this.state; }
  publish() { const line = JSON.stringify(this.view()) + '\n'; for (const w of this.subscribers) { try { w(line); } catch {} } }
  change(patch) { Object.assign(this.state, patch); this.publish(); }
  subscribe(write) { this.subscribers.add(write); write(JSON.stringify(this.view()) + '\n'); return () => this.subscribers.delete(write); }
  app(id) { const a = this.state.apps.find(x => x.id === id); if (!a) throw Object.assign(new Error('Unknown app.'), { expected: true }); return a; }
  push(app, ...items) { const chats = { ...this.state.chats }; chats[app] = [...(chats[app] || []), ...items.map(i => ({ id: randomUUID(), at: Date.now(), ...i }))]; this.change({ chats }); }
  setApp(id, patch) { this.change({ apps: this.state.apps.map(a => a.id === id ? { ...a, ...patch } : a) }); }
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
          if (!hit || hit.group === 'other') { this.push('__another', { role: 'you', text }, { role: 'bee', text: hit ? `${hit.name} isn’t built on web technology, so BeeDazzle can’t change it yet.` : 'BeeDazzle couldn’t find that app on this computer. Name it as it appears in your apps menu, or pick it from the list.' }); return; }
          this.change({ focus: { app: hit.id, nonce: randomUUID() } });
          if (hit.state !== 'ready') { this.push(hit.id, { role: 'you', text }, { role: 'bee', text: `To change ${hit.name}, BeeDazzle has to restart it. Click Restart ${hit.name}, then send this again.` }); return; }
          body = { ...body, app: hit.id };
        }
        const app = this.app(body.app);
        if (s.busy) throw Object.assign(new Error('Finish or stop the current request first.'), { expected: true });
        const text = String(body.text || '').trim();
        if (!text) throw Object.assign(new Error('Write what should change.'), { expected: true });
        const files = (body.uploads || []).map(id => this.uploads.get(id)?.name).filter(Boolean);
        this.push(app.id, { role: 'you', text, files });
        const agent = s.agents.find(a => a.name === s.selectedAgent);
        // A believable trace: the window shows these as the agent's steps, then keeps them above the reply.
        const model = agent.models.find(m => m.id === (s.selectedModel[agent.name] || '')), level = model?.efforts.find(l => l.id === s.selectedEffort[agent.name]);
        const handoff = { agent: agent.label, ...(model?.id ? { model: model.label } : {}), ...(level ? { effort: level.label } : {}), ...(files.length ? { files: files.length } : {}) };
        const script = [
          { what: 'Checked BeeDazzle’s connection to the app', ms: 420 },
          { what: 'Checked your saved changes', ms: 180 },
          { what: 'Looked for parts of the screen', detail: '[class*="sidebar"], nav[aria-label="Servers"]', ms: 610 },
          { what: 'Ran code in the app to check or try something', detail: 'const list = document.querySelector(\'nav[aria-label="Servers"]\');\nreturn list ? list.getBoundingClientRect().width : null;', ms: 350 },
          { what: 'Ran code in the app to check or try something', detail: 'document.body.style.background', ok: false, error: 'The app window was reloading. Try again in a moment.', ms: 90 },
          { what: `Saved the change “${text.length > 40 ? text.slice(0, 38) + '…' : text}”`, detail: 'nav[aria-label="Servers"] {\n  width: 56px !important;\n}\nnav[aria-label="Servers"] [class*="listItem"] {\n  transform: scale(.85);\n}', ms: 820 },
          { what: 'Took a screenshot to check how it looks', ms: 1300 },
        ];
        const started = Date.now(), done = [];
        this.change({ busy: { app: app.id, text: `Starting ${agent.label}`, since: started, steps: [], handoff } });
        script.forEach((step, i) => {
          this.later(900 + i * 1100, () => this.change({ busy: { app: app.id, text: 'Working', since: started, steps: [...done, { ...step, ok: null, ms: 0 }], handoff } }));
          this.later(900 + i * 1100 + 700, () => { done.push({ ok: true, ...step }); this.change({ busy: { app: app.id, text: 'Waiting for the agent’s next step', since: started, steps: [...done], handoff } }); });
        });
        this.later(900 + script.length * 1100 + 600, () => {
          this.change({ busy: null });
          this.push(app.id,
            { role: 'work', seconds: Math.round((Date.now() - started) / 1000), handoff, steps: done },
            { role: 'bee', text: `Done. ${text.replace(/[.!]+$/, '')}: it’s live in ${app.name} now, and it stays when ${app.name} reopens.` },
            { role: 'change', title: text.length > 48 ? text.slice(0, 46) + '…' : text, detail: '' });
          this.setApp(app.id, { changes: app.changes + 1, state: 'ready', note: 'Connected' });
        });
        return;
      }
      case 'cancel': {
        for (const t of this.timers) clearTimeout(t); this.timers = [];
        const app = s.busy?.app; this.change({ busy: null });
        if (app) this.push(app, { role: 'note', text: 'Stopped. Nothing was changed.' });
        return;
      }
      case 'undo': {
        const app = this.app(body.app); if (!app.changes) return;
        const chat = s.chats[app.id] || [], last = [...chat].reverse().find(m => m.role === 'change' && !m.undone);
        const chats = { ...s.chats, [app.id]: chat.map(m => m === last ? { ...m, undone: true } : m) };
        this.change({ chats }); this.push(app.id, { role: 'note', text: `Undid “${last?.title || 'the last change'}”.` });
        this.setApp(app.id, { changes: app.changes - 1 }); return;
      }
      case 'reset': {
        const app = this.app(body.app);
        const chats = { ...s.chats, [app.id]: (s.chats[app.id] || []).map(m => m.role === 'change' ? { ...m, undone: true } : m) };
        this.change({ chats }); this.push(app.id, { role: 'note', text: `${app.name} is back to its original look. Undo brings your changes back.` });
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
      case 'agents': case 'refresh-apps': case 'open-extension-folder': case 'open-extensions-page': case 'open-link': case 'quit': return;
      default: throw Object.assign(new Error('Unknown command.'), { expected: true });
    }
  }
}
