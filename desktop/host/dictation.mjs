// Dictation relay: the window posts the microphone's webm/opus pieces here in order, and they go on to
// BeeDazzle's server (wss://api.beedazzle.app/v1/dictation, with this computer's desktop token), which
// transcribes them with Deepgram. Its messages come back to the window as lines on the transcript
// stream. One dictation at a time; a window that goes away stops its own.
import { randomUUID } from 'node:crypto';
import { connectWebSocket } from './ws-client.mjs';
import { API } from './account.mjs';

const fail = text => Object.assign(new Error(text), { expected: true });
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const FRAME = 128 * 1024, PENDING = 64;
const LANGUAGES = new Set(['multi', 'en', 'es', 'fr', 'de', 'it', 'pt', 'nl', 'ja', 'hi', 'ru']);
const KINDS = new Set(['Results', 'SpeechStarted', 'UtteranceEnd', 'Error', 'Closed']);
const line = m => JSON.stringify(m) + '\n';

// What the server's refusals mean for the person dictating (docs/API.md, Dictation).
function refusal(e) {
  const code = e.body?.code;
  if (code === 'unauthorized') return 'This computer isn’t signed in anymore. Sign in again to dictate.';
  if (code === 'busy') return 'Another computer on your account is dictating. Stop there first.';
  if (code === 'daily_limit') return 'You’ve used today’s 120 minutes of dictation. It resets at midnight UTC.';
  if (code === 'not_configured') return 'Dictation isn’t set up on BeeDazzle’s server yet.';
  if (code === 'rate_limited') return 'Too many dictations in a short time. Wait a minute, then try again.';
  if (e.status) return e.body?.error || `BeeDazzle’s server refused dictation (${e.status}).`;
  return 'BeeDazzle’s server can’t be reached. Check your connection and try again.';
}

export class Dictation {
  // onUsed({ seconds, language }): a dictation that sent audio ended (usage analytics).
  constructor({ account, api = API, connect = connectWebSocket, userAgent = 'BeeDazzle', onUsed = () => {}, now = Date.now }) {
    Object.assign(this, { account, connect, userAgent, onUsed, now });
    this.url = api.replace(/^http/, 'ws') + '/v1/dictation';
    this.sessions = new Map();
  }
  get active() { for (const s of this.sessions.values()) if (!s.ended) return s; return null; }

  async start({ language = 'multi', page = null } = {}) {
    const token = this.account.token();
    if (!token) throw fail('Sign in to BeeDazzle to dictate.');
    if (!LANGUAGES.has(language)) throw fail('Unknown dictation language.');
    for (const s of this.sessions.values()) this.stop(s.id, true);
    let ws;
    try { ws = await this.connect(`${this.url}?language=${language}`, { headers: { authorization: `Bearer ${token}`, 'user-agent': this.userAgent } }); }
    catch (e) {
      if (e.status === 401) await this.account.signOut('This computer was signed out. Sign in again to dictate.').catch(() => {});
      throw fail(refusal(e));
    }
    const s = { id: randomUUID(), ws, page, language, started: this.now(), seconds: 0, next: 0, early: new Map(), backlog: [], listeners: new Set(), ended: false, timer: null, orphan: null };
    this.sessions.set(s.id, s);
    ws.on('message', (data, binary) => {
      if (binary) return;
      let m; try { m = JSON.parse(data); } catch { return; }
      if (!m || !KINDS.has(m.type)) return;
      const out = m.type === 'Results' ? { type: 'Results', transcript: String(m.transcript || ''), is_final: !!m.is_final, speech_final: !!m.speech_final }
        : m.type === 'Error' ? { type: 'Error', code: String(m.code || ''), message: String(m.message || 'Dictation stopped.') }
        : m.type === 'Closed' ? { type: 'Closed', seconds: Number(m.seconds) || 0 } : { type: m.type };
      this.emit(s, out);
      if (out.type === 'Closed') { s.seconds = out.seconds; this.end(s); }
    });
    ws.on('close', () => { if (!s.ended) { this.emit(s, { type: 'Closed', seconds: 0 }); this.end(s); } });
    ws.on('error', () => {});
    return { id: s.id };
  }
  session(id) { const s = ID.test(String(id)) ? this.sessions.get(id) : null; if (!s || s.ended) throw fail('This dictation has ended.'); return s; }

  // Pieces can land out of order (each is its own request); they go upstream in the order recorded.
  audio(id, seq, body) {
    const s = this.session(id);
    if (!Number.isInteger(seq) || seq < s.next || seq > s.next + PENDING) throw fail('Audio out of order.');
    s.early.set(seq, body);
    while (s.early.has(s.next)) {
      const piece = s.early.get(s.next); s.early.delete(s.next); s.next++;
      for (let at = 0; at < piece.length; at += FRAME) s.ws.send(piece.subarray(at, at + FRAME));
    }
  }
  // Done talking: the server settles the last words, sends Closed and closes. A server that doesn't is
  // closed after a few seconds; `now` closes at once (a new dictation, or quitting).
  stop(id, now = false) {
    const s = this.sessions.get(id); if (!s || s.ended) return;
    if (now) { s.ws.close(1000); this.emit(s, { type: 'Closed', seconds: 0 }); return this.end(s); }
    if (s.stopping) return;
    s.stopping = true;
    s.ws.send(JSON.stringify({ type: 'CloseStream' }));
    s.timer = setTimeout(() => { if (!s.ended) { s.ws.close(1000); this.emit(s, { type: 'Closed', seconds: 0 }); this.end(s); } }, 6000);
    s.timer.unref?.();
  }
  // The window's transcript stream. Once the last window reading a dictation has gone for a few
  // seconds (closed, reloaded), the dictation stops.
  events(id, write) {
    const s = ID.test(String(id)) ? this.sessions.get(id) : null;
    if (!s) { write(line({ type: 'Error', code: 'ended', message: 'This dictation has ended.' })); write(null); return () => {}; }
    for (const l of s.backlog) write(l);
    if (s.ended) { write(null); return () => {}; }
    clearTimeout(s.orphan);
    s.listeners.add(write);
    return () => {
      s.listeners.delete(write);
      if (!s.listeners.size && !s.ended) { s.orphan = setTimeout(() => this.stop(s.id), 4000); s.orphan.unref?.(); }
    };
  }
  emit(s, message) { const l = line(message); s.backlog.push(l); if (s.backlog.length > 400) s.backlog.splice(0, s.backlog.length - 400); for (const w of s.listeners) { try { w(l); } catch {} } }
  end(s) {
    if (s.ended) return;
    s.ended = true; clearTimeout(s.timer); clearTimeout(s.orphan);
    // The server's count of seconds when it sent one, else how long it ran here.
    if (s.next > 0) { try { this.onUsed({ seconds: Math.round(s.seconds > 0 ? s.seconds : (this.now() - s.started) / 1000), language: s.language }); } catch {} }
    for (const w of s.listeners) { try { w(null); } catch {} }
    s.listeners.clear();
    // Kept a little while, so a window reconnecting its stream still reads the end.
    const t = setTimeout(() => this.sessions.delete(s.id), 30000); t.unref?.();
  }
  closeAll() { for (const s of this.sessions.values()) this.stop(s.id, true); }
}
