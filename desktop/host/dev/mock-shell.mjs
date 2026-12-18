// A stand-in for desktop/host/shell.mjs that drives the window with demo data. It speaks the same
// window protocol (state lines on the event stream, commands, uploads), so the page cannot tell.
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { readMedia } from '../../media.mjs';

// Demo screenshots: a made-up dark chat app drawn as a PNG (rail, channel list, messages, message box),
// so the trace has pictures to show. rail: the server column's width, which the demo change narrows.
function png(w, h, paint) {
  const row = w * 3 + 1, raw = Buffer.alloc(row * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const c = paint(x, y), i = y * row + 1 + x * 3; raw[i] = c[0]; raw[i + 1] = c[1]; raw[i + 2] = c[2]; }
  const chunk = (type, data) => { const td = Buffer.concat([Buffer.from(type), data]), len = Buffer.alloc(4), crc = Buffer.alloc(4); len.writeUInt32BE(data.length); crc.writeUInt32BE(zlib.crc32(td) >>> 0); return Buffer.concat([len, td, crc]); };
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
function fakeShot(rail) {
  const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  const C = { rail: hex('#1e1f22'), icon: hex('#3a3c43'), honey: hex('#ffd739'), side: hex('#2b2d31'), bar: hex('#3f4147'), main: hex('#313338'), text: hex('#4e5058'), soft: hex('#404249'), line: hex('#26272b'), box: hex('#383a40') };
  const side = rail + 200, round = (x, y, cx, cy, r) => (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
  return png(800, 500, (x, y) => {
    if (x < rail) { const s = Math.round(rail * .64), cx = rail / 2, i = Math.floor((y - 12) / (s + 10)), cy = 12 + i * (s + 10) + s / 2; return i >= 0 && i < 8 && round(x, y, cx, cy, s / 2) ? (i === 0 ? C.honey : C.icon) : C.rail; }
    if (x < side) { if (y < 48) return y === 47 ? C.line : C.side; const i = Math.floor((y - 60) / 30), o = (y - 60) % 30; return i >= 0 && i < 13 && o > 9 && o < 19 && x > rail + 16 && x < rail + 60 + (i * 37) % 110 ? (i === 2 ? hex('#dbdee1') : C.bar) : C.side; }
    if (y < 48) return y === 47 ? C.line : x > side + 16 && x < side + 150 && y > 18 && y < 30 ? C.text : C.main;
    if (y > 436 && y < 484 && x > side + 16 && x < 784) return C.box;
    const i = Math.floor((y - 64) / 62), o = (y - 64) % 62;
    if (i < 0 || i > 5) return C.main;
    if (round(x, y, side + 36, 64 + i * 62 + 18, 16)) return C.soft;
    if (o > 6 && o < 16 && x > side + 64 && x < side + 140) return hex('#dbdee1');
    if (o > 24 && o < 34 && x > side + 64 && x < side + 220 + (i * 71) % 300) return C.text;
    return C.main;
  });
}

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

// The mod hub (host/hub.mjs): a mod from beedazzle.app waiting for a yes, and an author's update.
const HUB_CSS = '/* Calm Discord: quieter colours, no gift or sticker buttons */\n[class*="sidebar"] {\n  background: #1f2023 !important;\n}\n[aria-label="Send a gift"],\n[aria-label="Open sticker picker"] {\n  display: none !important;\n}\n[class*="messageContent"] {\n  font-size: 16px !important;\n  line-height: 1.55 !important;\n}\n';
const HUB_JS = '// Collapse the member list until you hover its edge.\nconst list = document.querySelector(\'[class*="membersWrap"]\');\nif (list) {\n  list.style.width = \'12px\';\n  list.addEventListener(\'mouseenter\', () => { list.style.width = \'\'; });\n  list.addEventListener(\'mouseleave\', () => { list.style.width = \'12px\'; });\n  onCleanup(() => { list.style.width = \'\'; });\n}\n';
function hubOffer(kind, apps) {
  const discord = apps.find(a => a.id === 'discord');
  const mod = { id: 'rep_demo1', handle: 'maya', slug: 'calm-discord', name: 'Calm Discord', summary: 'Quieter colours, bigger message text, and no gift or sticker buttons next to the message box.', app: 'discord', appName: 'Discord', license: 'MIT', runsCode: true, installs: 1284, url: 'https://beedazzle.app/mods/maya/calm-discord' };
  const base = { key: randomUUID(), kind: 'install', source: 'account', busy: false, problem: '', mod, version: { n: 3, sha: 'a'.repeat(64), message: '', author: 'maya', at: Date.now() - 86400e3 }, files: { 'style.css': HUB_CSS, 'script.js': HUB_JS }, app: { id: discord.id, name: discord.name, native: false } };
  if (kind === 'update') return { ...base, kind: 'update', source: 'update', mod: { ...mod, id: 'rep_demo2', handle: 'sam', slug: 'no-gift-button', name: 'Hide the gift button', summary: 'Hides the gift button next to the message box.', runsCode: false, installs: 311, url: 'https://beedazzle.app/mods/sam/no-gift-button' }, version: { ...base.version, n: 3, author: 'sam', message: 'Also hides the sticker button, and works with Discord’s new message box.' },
    files: { 'style.css': '[aria-label="Send a gift"],\n[aria-label="Open sticker picker"],\n[class*="buttons"] > [class*="gift"] {\n  display: none !important;\n}\n' }, previous: { id: 'x', version: 2, edited: false, files: { 'style.css': '[aria-label="Send a gift"] {\n  display: none !important;\n}\n' } } };
  if (kind === 'problem') return { ...base, app: null, mod: { ...mod, app: 'spotify-tools', appName: 'Spotify Tools' }, problem: 'Spotify Tools isn’t on this computer, or BeeDazzle can’t change it here.' };
  return base;
}

export class MockShell {
  // bee: the floating bee's box at /box is for this app ('list' or 'docked': it asks which app, as on Wayland).
  // update: the version badge's state ('current', 'available', 'waiting', 'downloading', 'installing', 'failed', 'updated').
  // hub: a mod waiting in the window ('install', 'update' or 'problem'; '' for none).
  constructor({ pairing = false, empty = false, bee = 'discord', update = 'current', hub = '' } = {}) {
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
      autostart: true, version: '0.19.3',
      account: { signedIn: !empty, linking: null, message: '' }, focus: null,
      sideBee: true, show: null, analytics: { on: true, sends: true },
      update: { version: '0.19.3', status: update === 'updated' ? 'current' : update, latest: update === 'current' || update === 'updated' ? null : '0.17.1', progress: 42, auto: true, installable: true, checkedAt: now,
        error: update === 'failed' ? 'Couldn’t update: the download’s checksum is wrong. Nothing was changed.' : '', updated: update === 'updated' ? '0.19.3' : null },
      bee: { on: true, available: true, mode: bee === 'docked' ? 'ask' : 'float', app: ['docked', 'list'].includes(bee) ? null : bee, open: true, opened: 1, ...(['docked', 'list'].includes(bee) ? { running: ['discord', 'slack', 'code'] } : {}) },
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
    // Pictures: two demo screenshots (before and after narrowing the server list), kept like real ones.
    this.mediaDir = fs.mkdtempSync(path.join(os.tmpdir(), 'beedazzle-preview-media-'));
    const keep = data => { const name = `${randomUUID()}.png`; fs.writeFileSync(path.join(this.mediaDir, name), data); return name; };
    this.keep = keep;
    this.shots = { before: keep(fakeShot(72)), after: keep(fakeShot(56)) };
    // Saved changes per app, as the companion lists them; every change card names its change.
    this.mods = {};
    for (const [app, list] of Object.entries(this.chats)) {
      if (app === 'web') continue;
      for (const m of list.flatMap(c => c.messages).filter(m => m.role === 'change')) {
        m.mod = `mod-${m.id}`;
        (this.mods[app] ||= []).push({ id: m.mod, name: m.title, description: m.detail || '', enabled: m.title !== 'Serif messages', updatedAt: m.at });
      }
    }
    for (const a of this.state.apps) if (this.mods[a.id]) a.changes = this.mods[a.id].length;
    // Two of Discord's changes are on the hub: one installed from someone's mod (with an update), one shared.
    const byName = (app, name) => this.mods[app]?.find(m => m.name === name)?.id;
    const gift = byName('discord', 'Hide the gift button'), narrow = byName('discord', 'Narrower server list');
    this.state.hub = { signedIn: !empty, offers: hub ? [hubOffer(hub, this.state.apps)] : [], shares: {}, links: empty ? {} : { discord: {
      ...(gift ? { [gift]: { id: 'rep_demo2', own: false, version: 2, edited: false, url: 'https://beedazzle.app/mods/sam/no-gift-button', update: 3 } } : {}),
      ...(narrow ? { [narrow]: { id: 'rep_demo3', own: true, version: 1, edited: false, url: 'https://beedazzle.app/mods/you/narrow-servers' } } : {}),
    } } };
    // An earlier request with its trace, screenshots and what it would have cost on the API.
    const first = this.chats.discord?.[0];
    if (first) first.messages.splice(1, 0, { id: 'd-reading-work', role: 'work', at: first.updated - 30e3, seconds: 48, usage: { tokens: 38400, usd: 0.42 },
      handoff: { agent: 'Claude Code', model: 'Opus 5.5', effort: 'High' }, steps: [
        { what: 'Took a screenshot of Discord', tool: 'screenshot_app', ok: true, ms: 1300, at: first.updated - 60e3, shots: [this.shots.before] },
        { what: 'Looked for things on Discord’s screen', tool: 'query_page', detail: '[class*="members"], aside[aria-label="Members"]', input: '{\n  "limit": 5\n}', ok: true, ms: 610, at: first.updated - 58e3, result: '1 match\naside[aria-label="Members"]  240 × 812' },
        { what: 'Saved the change “Hide the member list”', tool: 'save_mod', detail: 'aside[aria-label="Members"] {\n  display: none !important;\n}\n[class*="messageContent"] {\n  font-size: 16px;\n  line-height: 1.5;\n}', input: '{\n  "name": "Hide the member list",\n  "description": "Larger message text and line spacing"\n}', ok: true, ms: 820, at: first.updated - 50e3, result: 'Saved. It applies now and whenever Discord opens.', shots: [this.shots.after] },
        { what: 'Took a screenshot of Discord', tool: 'screenshot_app', ok: true, ms: 1100, at: first.updated - 46e3, shots: [this.shots.after] },
        { note: 'say', what: 'Checked the whole window: the channel list, the header, the message box and the user bar all look right, and the profile panel opens normally.', ok: true, ms: 0, at: first.updated - 40e3 },
      ] });
    this.spend = { today: { usd: 0.84, tokens: 76800 }, total: { usd: 23.61, tokens: 2140000 } };
  }
  media(name) { return readMedia(this.mediaDir, name); }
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
    return { ...this.state, chats, messages, lastChange, mods: Object.fromEntries(Object.entries(this.mods).filter(([, l]) => l.length)), spend: this.spend };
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

  async upload(name, body) { const id = randomUUID(); this.uploads.set(id, { name: String(name || 'Attachment'), bytes: body.length, body }); return { id, name: String(name || 'Attachment'), bytes: body.length }; }
  async releaseUploads() {}
  async openWindow() {}
  quit() {}

  async command(body) {
    const s = this.state;
    const hub = s.hub, offer = () => { const o = hub.offers.find(x => x.key === body.key); if (!o) throw Object.assign(new Error('This mod is no longer waiting.'), { expected: true }); return o; };
    const setHub = patch => this.change({ hub: { ...hub, ...patch } });
    switch (body.type) {
      // The mod hub: nothing reaches beedazzle.app; a share "publishes" itself after a few seconds.
      case 'hub-accept': {
        const o = offer(), app = o.app.id, id = o.kind === 'update' ? Object.entries(hub.links[app] || {}).find(([, l]) => l.id === o.mod.id)?.[0] : `mod-${randomUUID()}`;
        setHub({ offers: hub.offers.map(x => x === o ? { ...x, busy: true } : x) });
        await new Promise(r => this.later(900, r));
        if (o.kind !== 'update') this.mods[app] = [...(this.mods[app] || []), { id, name: o.mod.name, description: o.mod.summary, enabled: true, updatedAt: Date.now() }];
        else this.mods[app] = this.mods[app].map(m => m.id === id ? { ...m, updatedAt: Date.now() } : m);
        this.push(app, null, { role: 'change', title: o.mod.name, detail: `From the mod hub, version ${o.version.n}`, mod: id });
        this.setApp(app, { changes: this.mods[app].length });
        setHub({ offers: this.state.hub.offers.filter(x => x.key !== o.key), links: { ...hub.links, [app]: { ...hub.links[app], [id]: { id: o.mod.id, own: false, version: o.version.n, edited: false, url: o.mod.url } } } });
        return { app, id };
      }
      case 'hub-decline': setHub({ offers: hub.offers.filter(x => x.key !== offer().key) }); return;
      case 'hub-update': {
        const link = hub.links[body.app]?.[body.id];
        if (!link?.update) throw Object.assign(new Error('There’s no newer version of this mod.'), { expected: true });
        const o = hubOffer('update', s.apps); o.previous.id = body.id;
        setHub({ offers: [...hub.offers, o] }); return;
      }
      case 'hub-share': {
        if (!hub.signedIn && !s.account.signedIn) throw Object.assign(new Error('Sign in to share.'), { expected: true });
        const key = `${body.app}|${body.id}`;
        setHub({ shares: { ...hub.shares, [key]: { status: 'open', url: 'https://beedazzle.app/mods/new?draft=dft_demo' } } });
        this.later(5000, () => {
          const h = this.state.hub, { [key]: _, ...rest } = h.shares;
          this.change({ hub: { ...h, shares: rest, links: { ...h.links, [body.app]: { ...h.links[body.app], [body.id]: { id: 'rep_demo4', own: true, version: 1, edited: false, url: 'https://beedazzle.app/mods/you/my-change' } } } } });
        });
        return;
      }
      case 'hub-browse': case 'hub-open': case 'hub-open-url': return;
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
        // Pictures you send show in the chat; other files by name.
        const isPicture = b => b?.length > 8 && ((b[0] === 0x89 && b[1] === 0x50) || (b[0] === 0xff && b[1] === 0xd8));
        const files = (body.uploads || []).map(id => this.uploads.get(id)).filter(Boolean).map(u => isPicture(u.body) ? { name: u.name, media: this.keep(u.body) } : u.name);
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
          { what: `Checked BeeDazzle’s connection to ${app.name}`, now: `Checking BeeDazzle’s connection to ${app.name}`, tool: 'runtime_status', input: `{\n  "app": "${app.id}"\n}`, ms: 420, result: '{ "runtime": "electron", "windows": 1 }' },
          { what: `Took a screenshot of ${app.name}`, now: `Taking a screenshot of ${app.name}`, tool: 'screenshot_app', ms: 1100, shots: [this.shots.before] },
          { note: 'think', what: 'Finding the server list\n\nThe left column is a nav labelled Servers. Measure it before changing anything.', gap: 1600 },
          { what: 'Checked your saved changes', now: 'Checking your saved changes', tool: 'list_mods', ms: 180, result: '[]' },
          { what: `Looked for things on ${app.name}’s screen`, now: `Looking for things on ${app.name}’s screen`, tool: 'query_page', detail: '[class*="sidebar"], nav[aria-label="Servers"]', input: '{\n  "limit": 5\n}', ms: 610, result: '2 matches\nnav[aria-label="Servers"]  72 × 812\n[class*="sidebar_a4d4d9"]  240 × 812' },
          { what: 'Measured the server list', now: 'Measuring the server list', tool: 'run_js', detail: 'const list = document.querySelector(\'nav[aria-label="Servers"]\');\nreturn list ? list.getBoundingClientRect().width : null;', ms: 2600, result: '72' },
          { note: 'say', what: 'The list is 72px wide. I’ll make it 56px and shrink the server icons to match.', gap: 1400 },
          { what: `Tried a change in ${app.name}`, now: `Trying a change in ${app.name}`, tool: 'run_js', detail: 'document.querySelector(\'nav[aria-label="Servers"]\').style.width = "56px";', ok: false, error: 'The app window was reloading. Try again in a moment.', ms: 90 },
          { what: `Saved the change ${saved}`, now: `Saving the change ${saved}`, tool: 'save_mod', input: `{\n  "name": ${JSON.stringify(text.slice(0, 48))}\n}`, shots: [this.shots.after], detail: 'nav[aria-label="Servers"] {\n  width: 56px !important;\n}\nnav[aria-label="Servers"] [class*="listItem"] {\n  transform: scale(.85);\n}', ms: 820, result: `Saved. It applies now and whenever ${app.name} opens.` },
          { what: `Took a screenshot of ${app.name}`, now: `Taking a screenshot of ${app.name}`, tool: 'screenshot_app', ms: 1300, shots: [this.shots.after] },
          { note: 'say', what: `Checked the whole window: the server list, the channel list, the header, the message box and the user bar. Nothing is left in the old look.`, gap: 800 },
        ];
        // Tokens so far, and their API price for a model with one (Claude Code reports its own).
        let tokens = 0; const used = () => ({ tokens, ...(agent.name === 'claude' ? { usd: tokens * 11e-6 } : {}) });
        const started = Date.now(), done = [], run = patch => ({ runs: [{ id: `run-${started}`, app: app.id, chat: chat.id, since: started, handoff, ...(tokens ? { usage: used() } : {}), ...patch }] });
        this.change(run({ text: `Starting ${agent.label}`, steps: [] }));
        let t = 900;
        for (const { now, gap, ...step } of script) {
          if (step.note) { this.later(t, () => { done.push({ ...step, ok: true, ms: 0, at: Date.now() }); this.change(run({ text: 'Waiting for the agent’s next step', steps: [...done] })); }); t += gap; continue; }
          let at;
          this.later(t, () => { at = Date.now(); this.change(run({ text: 'Working', steps: [...done, { what: now, tool: step.tool, detail: step.detail, input: step.input, ok: null, ms: 0, at }] })); });
          this.later(t, () => { tokens += 4200 + done.length * 1900; });
          this.later(t + step.ms, () => { done.push({ ok: true, ...step, at }); this.change(run({ text: 'Waiting for the agent’s next step', steps: [...done] })); });
          t += step.ms + 1200;
        }
        this.later(t + 600, () => {
          this.change({ runs: [] });
          const u = used(), mod = { id: `mod-${randomUUID()}`, name: text.length > 48 ? text.slice(0, 46) + '…' : text, description: 'Server list at 56px with smaller icons', enabled: true, updatedAt: Date.now() };
          this.mods[app.id] = [...(this.mods[app.id] || []), mod];
          this.spend = { today: { usd: this.spend.today.usd + (u.usd || 0), tokens: this.spend.today.tokens + u.tokens }, total: { usd: this.spend.total.usd + (u.usd || 0), tokens: this.spend.total.tokens + u.tokens } };
          this.push(app.id, chat.id,
            { role: 'work', seconds: Math.round((Date.now() - started) / 1000), handoff, steps: done, usage: u },
            { role: 'bee', text: `Done. ${text.replace(/[.!]+$/, '')}: it’s live in ${app.name} now, and it stays when ${app.name} reopens. I checked the whole window afterwards.` },
            { role: 'change', title: mod.name, detail: mod.description, mod: mod.id });
          this.setApp(app.id, { changes: this.mods[app.id].length, state: 'ready', note: 'Connected' });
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
      case 'analytics': this.change({ analytics: { ...s.analytics, on: body.on === true } }); return;
      case 'create-connection': this.change({ connections: [...s.connections, { id: randomUUID(), name: String(body.name || 'My agent') }], connectionExport: { config: '{ "mcpServers": { "beedazzle": { "command": "…" } } }', url: 'http://127.0.0.1:8798/agent/mcp', token: 'demo-token', setup: 'demo setup' } }); return;
      case 'export-connection': this.change({ connectionExport: { config: '{}', url: 'http://127.0.0.1:8798/agent/mcp', token: 'demo-token', setup: 'demo setup' } }); return;
      case 'revoke-connection': this.change({ connections: s.connections.filter(c => c.id !== body.id) }); return;
      case 'drop-upload': this.uploads.delete(body.id); return;
      case 'dismiss-error': this.change({ error: '' }); return;
      case 'account-link':
        this.change({ account: { ...s.account, linking: { code: 'HXQM-4827' } } });
        this.later(3500, () => { if (this.state.account.linking) this.change({ account: { signedIn: true, linking: null, message: '' }, hub: { ...this.state.hub, signedIn: true } }); });
        return;
      case 'account-cancel': this.change({ account: { ...s.account, linking: null } }); return;
      case 'account-open': return;
      case 'account-signout': this.change({ account: { signedIn: false, linking: null, message: '' }, hub: { ...s.hub, signedIn: false } }); return;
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
      case 'toggle-mod': case 'delete-mod': {
        const list = this.mods[body.app] || [], mod = list.find(m => m.id === body.id);
        if (!mod) throw Object.assign(new Error('This change was already deleted.'), { expected: true });
        await new Promise(r => setTimeout(r, 250));
        if (body.type === 'toggle-mod') this.mods[body.app] = list.map(m => m === mod ? { ...m, enabled: body.on === true } : m);
        else { this.mods[body.app] = list.filter(m => m !== mod); this.edit(body.app, m => m.role === 'change' && m.mod === mod.id ? { ...m, undone: true } : null); }
        this.setApp(body.app, { changes: this.mods[body.app].length });
        return;
      }
      // The side bee: what sidebee.mjs would do, without windows.
      case 'side-bee': this.change({ sideBee: body.on === true, bee: { ...s.bee, on: body.on === true } }); return;
      case 'bee': {
        const bee = s.bee;
        if (body.op === 'toggle' || body.op === 'close') this.change({ bee: { ...bee, open: body.op === 'toggle' ? !bee.open : false, opened: bee.opened + (body.op === 'toggle' && !bee.open ? 1 : 0) } });
        else if (body.op === 'pick') { this.app(body.app); this.change({ bee: { ...bee, app: body.app, open: true } }); }
        else if (body.op === 'choose') this.change({ bee: { ...bee, app: null, running: ['discord', 'slack', 'code'] } });
        return;
      }
      // Updates, as updater.mjs would answer, without downloading anything.
      case 'update-check': this.change({ update: { ...s.update, status: s.update.latest ? 'available' : 'current' } }); return;
      case 'update-install': {
        this.change({ update: { ...s.update, status: 'downloading', progress: 0, error: '' } });
        for (let p = 10; p <= 100; p += 10) this.later(p * 30, () => this.change({ update: { ...this.state.update, ...(p < 100 ? { progress: p } : { status: 'installing' }) } }));
        return;
      }
      case 'update-cancel': this.change({ update: { ...s.update, status: 'available' } }); return;
      case 'update-seen': this.change({ update: { ...s.update, updated: null } }); return;
      case 'update-auto': this.change({ update: { ...s.update, auto: body.on === true } }); return;
      case 'show-chat': this.change({ show: { app: body.app, ...(body.chat ? { chat: body.chat } : {}), nonce: randomUUID(), at: Date.now() } }); return;
      case 'agents': case 'refresh-apps': case 'open-extension-store': case 'open-link': case 'quit': case 'window': return;
      default: throw Object.assign(new Error('Unknown command.'), { expected: true });
    }
  }
}
