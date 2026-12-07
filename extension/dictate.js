// Dictation in the panel. The microphone's WebM/Opus goes to BeeDazzle's server, which transcribes it
// with Deepgram and sends the words back (docs/API.md, Dictation). A page's WebSocket can't carry the
// token in a header, so the panel's dictation-only token first buys a one-time ticket.
const RESULT_KINDS = new Set(['Results', 'Error', 'Closed']);

export class DictationError extends Error {
  constructor(message, code = '') { super(message); this.code = code; }
}

async function ticketFor(api, token) {
  let res;
  // A dropped connection (Chrome reusing a stale one, often) gets one more try before it's an error.
  for (let attempt = 0; !res; attempt++) {
    try {
      res = await fetch(`${api}/v1/dictation/ticket`, {
        method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify({ language: 'multi' }), signal: AbortSignal.timeout(10000), cache: 'no-store',
      });
    } catch {
      if (attempt) throw new DictationError('BeeDazzle can’t be reached. Check your connection and try again.', 'offline');
      await new Promise((r) => setTimeout(r, 400));
    }
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok || typeof data.ticket !== 'string') throw new DictationError(data.error || `BeeDazzle refused dictation (${res.status}).`, data.code || '');
  return data.ticket;
}

// handlers: onState('starting' | 'listening' | 'stopping' | 'idle'), onText(all words so far),
// onLevel(0..1), onError(message)
export class Dictation {
  constructor(handlers) {
    this.h = handlers;
    this.state = 'idle';
    this.finals = '';
    this.interim = '';
  }
  set(state) {
    this.state = state;
    this.h.onState?.(state);
  }

  async start(api, token) {
    this.set('starting');
    const [mic, ticket] = await Promise.allSettled([
      navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }),
      ticketFor(api, token),
    ]);
    if (mic.status === 'fulfilled') this.stream = mic.value;
    try {
      if (mic.status === 'rejected') throw new DictationError(mic.reason?.name === 'NotFoundError' ? 'No microphone found.' : 'Chrome didn’t give BeeDazzle the microphone.', 'mic');
      if (ticket.status === 'rejected') throw ticket.reason;
      const ws = (this.ws = new WebSocket(`${api.replace(/^http/, 'ws')}/v1/dictation?ticket=${encodeURIComponent(ticket.value)}`));
      await new Promise((resolve, reject) => {
        ws.onopen = resolve;
        ws.onerror = () => reject(new DictationError('Dictation couldn’t connect. Try again.', 'connect'));
      });
      ws.onmessage = (ev) => {
        let m;
        try { m = JSON.parse(ev.data); } catch { return; }
        if (RESULT_KINDS.has(m?.type)) this.message(m);
      };
      ws.onclose = () => this.finish();
      const rec = (this.rec = new MediaRecorder(this.stream, { mimeType: 'audio/webm;codecs=opus', audioBitsPerSecond: 32000 }));
      rec.ondataavailable = (e) => { if (e.data.size && ws.readyState === WebSocket.OPEN) ws.send(e.data); };
      rec.onstop = () => { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'CloseStream' })); };
      rec.start(250);
      this.meter();
      this.set('listening');
      if (this.cancelled) this.stop();
    } catch (e) {
      this.finish();
      throw e;
    }
  }

  // The sound bars: loudness from the microphone, about 60 times a second.
  meter() {
    this.ctx = new AudioContext();
    const analyser = this.ctx.createAnalyser();
    analyser.fftSize = 512;
    this.ctx.createMediaStreamSource(this.stream).connect(analyser);
    const samples = new Uint8Array(analyser.fftSize);
    const tick = () => {
      analyser.getByteTimeDomainData(samples);
      let sum = 0;
      for (const v of samples) sum += ((v - 128) / 128) ** 2;
      this.h.onLevel?.(Math.min(1, Math.sqrt(sum / samples.length) * 5));
      this.raf = requestAnimationFrame(tick);
    };
    tick();
  }

  message(m) {
    if (m.type === 'Results') {
      const words = String(m.transcript || '').trim();
      if (m.is_final) {
        if (words) this.finals = this.finals ? `${this.finals} ${words}` : words;
        this.interim = '';
      } else this.interim = words;
      this.h.onText?.([this.finals, this.interim].filter(Boolean).join(' '));
    } else if (m.type === 'Error') this.h.onError?.(m.message || 'Dictation stopped.');
    else if (m.type === 'Closed') this.finish();
  }

  // Done talking: the last words arrive, then the server closes. A server that doesn't is cut off.
  stop() {
    if (this.state === 'starting') { this.cancelled = true; return; }
    if (this.state !== 'listening') return;
    this.set('stopping');
    try { if (this.rec?.state === 'recording') this.rec.stop(); } catch {}
    this.release();
    this.timer = setTimeout(() => this.finish(), 6000);
  }

  release() {
    cancelAnimationFrame(this.raf);
    this.stream?.getTracks().forEach((t) => t.stop());
    this.ctx?.close().catch(() => {});
    this.ctx = null;
    this.h.onLevel?.(0);
  }

  finish() {
    if (this.state === 'idle') return;
    clearTimeout(this.timer);
    try { if (this.rec?.state === 'recording') this.rec.stop(); } catch {}
    this.release();
    if (this.ws && this.ws.readyState <= WebSocket.OPEN) this.ws.close(1000);
    this.set('idle');
  }
}
