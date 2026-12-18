// Live dictation for the BeeDazzle desktop app and the extension's side panel. The client opens a
// WebSocket to GET /v1/dictation with its desktop token (the panel: with a ticket bought with it) and
// streams MediaRecorder audio (webm/opus); the server opens Deepgram with its
// own key, relays the audio and sends back the transcripts, reduced to what the app needs. The key
// never leaves the server. Nothing here logs or stores audio or transcripts: only how long each
// stream ran, for the daily limit and the activity log.
import http from 'node:http';
import WebSocket, { WebSocketServer } from 'ws';
import { capture } from './analytics.js';
import { config, LIMITS } from './config.js';
import { clip, newId, newSecret, now } from './util.js';

// Nova-3 languages the app may ask for. 'multi' is Nova-3's code-switching model (English, Spanish,
// French, German, Hindi, Russian, Portuguese, Japanese, Italian, Dutch).
export const DICTATION_LANGUAGES = ['multi', 'en', 'es', 'fr', 'de', 'it', 'pt', 'nl', 'ja', 'hi', 'ru'];

const CONNECT_TIMEOUT_MS = 10_000; // to open Deepgram
const FLUSH_TIMEOUT_MS = 5_000; // after CloseStream, how long Deepgram gets to send its last results
const BURST_SECONDS = 10; // audio allowed ahead of real time before the rate check bites
const TICKET_MS = 60_000; // how long a browser's ticket can wait before it opens its stream
const CLOSE_STREAM = JSON.stringify({ type: 'CloseStream' });
const KEEP_ALIVE = JSON.stringify({ type: 'KeepAlive' });

const utcDay = (t) => new Date(t).toISOString().slice(0, 10);
const round1 = (n) => Math.round(n * 10) / 10;
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

export function deepgramUrl(language) {
  const u = new URL(config.deepgramUrl);
  const params = {
    model: 'nova-3', language, smart_format: 'true', punctuate: 'true', interim_results: 'true',
    endpointing: '300', utterance_end_ms: '1000', vad_events: 'true',
  };
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  return u.toString();
}

// Answer an upgrade request with a plain HTTP error instead of a WebSocket.
function refuse(socket, status, code, message, headers = {}) {
  const body = JSON.stringify({ error: message, code });
  const extra = Object.entries(headers).map(([k, v]) => `${k}: ${v}\r\n`).join('');
  socket.end(`HTTP/1.1 ${status} ${http.STATUS_CODES[status]}\r\nContent-Type: application/json; charset=utf-8\r\nContent-Length: ${Buffer.byteLength(body)}\r\nCache-Control: no-store\r\nConnection: close\r\n${extra}\r\n${body}`);
  setTimeout(() => socket.destroy(), 1000).unref();
}

// What went wrong upstream, in words for the person dictating. Deepgram's own text stays in the
// server log as a status code only.
function upstreamProblem(err, code, reason) {
  if (err) {
    const status = Number(/Unexpected server response: (\d+)/.exec(err.message)?.[1]);
    if (status) console.warn(`[dictation] the speech service refused the connection: HTTP ${status}`);
    else console.warn(`[dictation] could not reach the speech service: ${err.code ?? err.message}`);
    if (status === 429) return { code: 'upstream_busy', message: 'The speech service is busy right now. Try again in a minute.' };
    if (status === 401 || status === 402 || status === 403) return { code: 'upstream_refused', message: 'Dictation isn\'t working on the server right now. Try again later.' };
    return { code: 'upstream_unreachable', message: 'Couldn\'t reach the speech service. Check your connection and try again.' };
  }
  if (code === 1008) return { code: 'bad_audio', message: 'The speech service couldn\'t read the audio. Send WebM/Opus from MediaRecorder.' };
  if (code === 1011 && /NET-0001/.test(reason)) return { code: 'upstream_timeout', message: 'No audio reached the speech service for 10 seconds, so it stopped listening.' };
  console.warn(`[dictation] the speech service closed the stream: ${code}`);
  return { code: 'upstream_closed', message: 'The speech service stopped unexpectedly. Start dictating again.' };
}

export function createDictation({ h, sec, tokens, limit }) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: LIMITS.dictationMaxFrameBytes, perMessageDeflate: false });
  const streams = new Map(); // stream id -> stream

  const userStreams = (userId) => [...streams.values()].filter((s) => s.userId === userId);
  const usedSeconds = (s) => Math.max((now() - s.startedAt) / 1000, s.audioSeconds);

  // Seconds of dictation left today (UTC) for this account, counting streams still open.
  function secondsLeft(userId) {
    const done = h.get('SELECT seconds FROM dictation_usage WHERE user_id = ? AND day = ?', userId, utcDay(now()))?.seconds ?? 0;
    const open = userStreams(userId).reduce((n, s) => n + usedSeconds(s), 0);
    return LIMITS.dictationDailyMinutes * 60 - done - open;
  }

  // Only desktop tokens are even looked up: agent, OAuth and browser tokens never count here.
  function authenticate(secret, ip, ua) {
    const auth = secret?.startsWith('bd_desktop_') ? tokens.resolve(secret, ip, ua, 'dictation') : null;
    return auth && auth.kind === 'desktop' && auth.scopes.includes('dictation') ? auth : null;
  }
  const bearer = (req) => {
    const header = String(req.headers.authorization ?? '');
    return /^bearer\s+/i.test(header) ? header.replace(/^bearer\s+/i, '').trim() : null;
  };
  const UNAUTHORIZED = [401, 'unauthorized', 'Sign in to BeeDazzle first.', { 'WWW-Authenticate': 'Bearer realm="beedazzle"' }];

  // Everything that can refuse a stream once the token is known: [status, code, message] or null.
  // This token's own open stream doesn't count against the one-stream limit: it gets replaced.
  function refusal(auth, language) {
    if (!config.deepgramKey) return [503, 'not_configured', 'Dictation isn\'t set up on this server.'];
    if (!DICTATION_LANGUAGES.includes(language)) {
      return [400, 'bad_language', `Dictation doesn't support the language "${clip(language, 20)}". Use one of: ${DICTATION_LANGUAGES.join(', ')}.`];
    }
    const live = userStreams(auth.userId).filter((s) => !s.ending);
    if (!live.some((s) => s.tokenId === auth.tokenId) && live.length >= LIMITS.dictationStreamsPerUser) {
      return [409, 'busy', 'Dictation is already running on another computer linked to your account. Stop it there first.'];
    }
    if (secondsLeft(auth.userId) < 1) {
      return [429, 'daily_limit', `You've used today's ${LIMITS.dictationDailyMinutes} minutes of dictation. It resets at midnight UTC.`];
    }
    return null;
  }
  // The start limits, per address and per token. A ticket counts once, when it is issued.
  function startLimit(ip, auth) {
    if (!limit(`dictation:ip:${ip}`, LIMITS.dictationStartsPerTenMinutes, 600_000)) return [429, 'rate_limited', 'Too many dictation streams from this address. Try again in a few minutes.'];
    if (auth && !limit(`dictation:token:${auth.tokenId}`, LIMITS.dictationStartsPerTenMinutes, 600_000)) return [429, 'rate_limited', 'Dictation was started too often. Try again in a few minutes.'];
    return null;
  }
  const badToken = (secret, ip) => (secret && !limit(`dictation:bad:${ip}`, 30, 600_000) ? [429, 'rate_limited', 'Too many attempts with a wrong token. Try again later.'] : UNAUTHORIZED);

  // Tickets, for browsers: a page's WebSocket can't send an Authorization header, and can't read why an
  // upgrade was refused. So the extension first POSTs /v1/dictation/ticket with its desktop token; that
  // runs every check above and answers in JSON it can read, or with a ticket that opens one stream
  // within a minute (wss://…/v1/dictation?ticket=…). One ticket per token at a time; kept only in memory.
  const tickets = new Map(); // ticket -> { secret, tokenId, userId, language, expires }
  function ticket(req, body, ip, ua) {
    const no = (r) => ({ status: r[0], body: { error: r[2], code: r[1] }, headers: r[3] ?? {} });
    const early = startLimit(ip, null);
    if (early) return no(early);
    const secret = bearer(req);
    const auth = authenticate(secret, ip, ua);
    if (!auth) return no(badToken(secret, ip));
    const language = typeof body?.language === 'string' && body.language ? body.language : 'multi';
    const refused = refusal(auth, language) ?? startLimit(ip, auth);
    if (refused) return no(refused);
    const t = now();
    for (const [id, x] of tickets) if (x.tokenId === auth.tokenId || x.expires < t) tickets.delete(id);
    const id = newSecret('dtk');
    tickets.set(id, { secret, tokenId: auth.tokenId, userId: auth.userId, language, expires: t + TICKET_MS });
    return { status: 200, body: { ticket: id, language, expires_in: TICKET_MS / 1000 }, headers: { 'cache-control': 'no-store' } };
  }

  function handleUpgrade(req, socket, head, ip, ua) {
    socket.on('error', () => {});
    const params = new URL(req.url, 'http://local').searchParams;
    const ticketId = params.get('ticket');
    let secret = bearer(req);
    let language = params.get('language') || 'multi';
    if (ticketId) {
      const t = tickets.get(ticketId);
      tickets.delete(ticketId);
      if (!t || t.expires < now()) return refuse(socket, 401, 'unauthorized', 'This dictation ticket expired. Start dictating again.');
      ({ secret, language } = t);
    } else {
      const limited = startLimit(ip, null);
      if (limited) return refuse(socket, ...limited);
    }
    const auth = authenticate(secret, ip, ua);
    if (!auth) return refuse(socket, ...badToken(secret, ip));
    const refused = refusal(auth, language) ?? (ticketId ? null : startLimit(ip, auth));
    if (refused) return refuse(socket, ...refused);
    // One stream per account. The same app connecting again replaces its old stream (it lost it);
    // another computer has to wait until the first one stops.
    const same = userStreams(auth.userId).find((s) => !s.ending && s.tokenId === auth.tokenId);
    if (same) same.finish('replaced', 'Dictation started again on this computer, so this stream was closed.', false);
    const left = secondsLeft(auth.userId);
    wss.handleUpgrade(req, socket, head, (ws) => open(ws, auth, { ip, ua, language, left }));
  }

  function open(ws, auth, { ip, ua, language, left }) {
    const streamMax = LIMITS.dictationStreamMinutes * 60;
    const allowance = Math.min(streamMax, left);
    const limitCode = allowance < streamMax ? 'daily_limit' : 'stream_limit';
    const limitMessage = limitCode === 'daily_limit'
      ? `That's today's ${LIMITS.dictationDailyMinutes} minutes of dictation. It resets at midnight UTC.`
      : `A dictation stream can run for ${LIMITS.dictationStreamMinutes} minutes. Start a new one to keep going.`;
    const s = {
      id: newId('dct'), userId: auth.userId, tokenId: auth.tokenId, startedAt: now(), audioSeconds: 0, bytes: 0,
      ending: false, done: false, closeSent: false, reason: null, queue: [], timers: {}, lastUpstream: now(),
    };
    streams.set(s.id, s);
    sec.record(auth.userId, { action: 'dictation.start', ip, actor: auth.actor, detail: { language }, ua });

    const toClient = (msg) => {
      if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
    };
    const clear = (name) => {
      clearTimeout(s.timers[name]); // also clears the keep-alive interval
      delete s.timers[name];
    };
    const touch = () => {
      clear('idle');
      s.timers.idle = setTimeout(() => s.finish('idle', `No audio for ${LIMITS.dictationIdleSeconds} seconds, so dictation stopped.`), LIMITS.dictationIdleSeconds * 1000);
    };

    const dg = new WebSocket(deepgramUrl(language), {
      headers: { authorization: `Token ${config.deepgramKey}` },
      handshakeTimeout: CONNECT_TIMEOUT_MS,
      perMessageDeflate: false,
    });
    let dgError = null;

    const sendUpstream = (data, isBinary) => {
      if (dg.readyState === WebSocket.OPEN) {
        dg.send(data, { binary: isBinary });
        s.lastUpstream = now();
      } else if (dg.readyState === WebSocket.CONNECTING) s.queue.push([data, isBinary]);
    };
    // Ask Deepgram for its last results; it answers them and closes, which ends the stream.
    const closeUpstream = () => {
      if (s.closeSent) return;
      s.closeSent = true;
      sendUpstream(CLOSE_STREAM, false);
      s.timers.flush = setTimeout(() => dg.terminate(), FLUSH_TIMEOUT_MS + (dg.readyState === WebSocket.CONNECTING ? CONNECT_TIMEOUT_MS : 0));
    };

    // Ends the stream from this side: tell the app why, then let Deepgram flush (or cut it off).
    s.finish = (code, message, flush = true) => {
      if (s.ending) return;
      s.ending = true;
      s.reason = code;
      clear('idle');
      clear('limit');
      if (message) toClient({ type: 'Error', code, message });
      if (flush && (dg.readyState === WebSocket.OPEN || (dg.readyState === WebSocket.CONNECTING && s.queue.length))) closeUpstream();
      else complete();
    };

    // Records the time used and says goodbye. Runs once, whichever side ended first.
    function complete() {
      if (s.done) return;
      s.done = true;
      for (const name of Object.keys(s.timers)) clear(name);
      streams.delete(s.id);
      if (dg.readyState !== WebSocket.CLOSED) dg.terminate();
      const seconds = round1(usedSeconds(s));
      try {
        h.run(`INSERT INTO dictation_usage (user_id, day, seconds, streams) VALUES (?, ?, ?, 1)
               ON CONFLICT (user_id, day) DO UPDATE SET seconds = seconds + excluded.seconds, streams = streams + 1`, s.userId, utcDay(s.startedAt), seconds);
        sec.record(s.userId, { action: 'dictation.end', ip, actor: auth.actor, detail: { seconds, language, reason: s.reason ?? 'done' }, ua });
        capture(s.userId, 'dictation_used', { seconds, language, reason: s.reason ?? 'done' });
      } catch (e) {
        console.warn('[dictation] could not record usage:', e?.message); // the account was deleted mid-stream
      }
      toClient({ type: 'Closed', seconds });
      if (ws.readyState === ws.OPEN) ws.close(1000);
    }

    dg.on('open', () => {
      for (const [data, isBinary] of s.queue.splice(0)) dg.send(data, { binary: isBinary });
      s.lastUpstream = now();
    });
    // Deepgram hangs up after 10 s without audio or a KeepAlive. Keep it open while the app is
    // quiet, so the app's own idle limit is the one that applies.
    const keepAliveMs = Math.min(5, LIMITS.dictationIdleSeconds / 3) * 1000;
    s.timers.keepAlive = setInterval(() => {
      if (dg.readyState === WebSocket.OPEN && !s.closeSent && now() - s.lastUpstream >= keepAliveMs) sendUpstream(KEEP_ALIVE, false);
    }, keepAliveMs);
    dg.on('message', (data, isBinary) => {
      if (isBinary) return;
      let msg;
      try {
        msg = JSON.parse(String(data));
      } catch {
        return;
      }
      switch (msg?.type) {
        case 'Results': {
          const start = num(msg.start);
          const duration = num(msg.duration);
          if (start !== null && duration !== null) s.audioSeconds = Math.max(s.audioSeconds, start + duration);
          const transcript = msg.channel?.alternatives?.[0]?.transcript;
          toClient({ type: 'Results', transcript: typeof transcript === 'string' ? transcript : '', is_final: msg.is_final === true, speech_final: msg.speech_final === true });
          if (s.audioSeconds >= allowance) s.finish(limitCode, limitMessage);
          return;
        }
        case 'UtteranceEnd':
          return toClient({ type: 'UtteranceEnd', last_word_end: num(msg.last_word_end) });
        case 'SpeechStarted':
          return toClient({ type: 'SpeechStarted', timestamp: num(msg.timestamp) });
        case 'Metadata':
          if (num(msg.duration) !== null) s.audioSeconds = Math.max(s.audioSeconds, msg.duration);
          return;
      }
    });
    dg.on('error', (e) => {
      dgError = e;
    });
    dg.on('close', (code, reason) => {
      if (s.done) return;
      if (!s.ending) {
        // Deepgram ended it without being asked: a normal close is just the end, anything else is
        // worth a sentence.
        s.ending = true;
        if (code === 1000 && !dgError) {
          s.reason = 'done';
        } else {
          const p = upstreamProblem(dgError, code, String(reason ?? ''));
          s.reason = p.code;
          toClient({ type: 'Error', code: p.code, message: p.message });
        }
      }
      complete();
    });

    ws.on('message', (data, isBinary) => {
      if (s.ending) return;
      if (isBinary) {
        s.bytes += data.length;
        const elapsed = (now() - s.startedAt) / 1000;
        if (s.bytes > (elapsed + BURST_SECONDS) * LIMITS.dictationBytesPerSecond) {
          return s.finish('too_fast', 'Audio is arriving faster than it can be spoken. Send it as it is recorded.', false);
        }
        touch();
        return sendUpstream(data, true);
      }
      if (data.length > 1024) return;
      let msg;
      try {
        msg = JSON.parse(String(data));
      } catch {
        return;
      }
      if (msg?.type === 'KeepAlive') {
        touch();
        if (dg.readyState === WebSocket.OPEN) sendUpstream(KEEP_ALIVE, false);
      } else if (msg?.type === 'CloseStream') {
        s.ending = true;
        s.reason = 'done';
        clear('idle');
        clear('limit');
        if (dg.readyState === WebSocket.OPEN || (dg.readyState === WebSocket.CONNECTING && s.queue.length)) closeUpstream();
        else complete();
      }
      // Anything else (Finalize, Configure, made-up types) is dropped.
    });
    ws.on('close', () => {
      if (s.done) return;
      s.reason ??= 'disconnected';
      complete();
    });
    ws.on('error', () => {});

    touch();
    s.timers.limit = setTimeout(() => s.finish(limitCode, limitMessage), allowance * 1000);
  }

  // The dashboard's list of computers running the app (desktop tokens).
  function desktops(userId) {
    const live = new Set(userStreams(userId).map((s) => s.tokenId));
    return h.all("SELECT id, name, user_agent, created_at, last_used_at, last_ip FROM tokens WHERE user_id = ? AND kind = 'desktop' AND revoked_at IS NULL ORDER BY created_at DESC", userId)
      .map((d) => ({ ...d, dictating: live.has(d.id) }));
  }

  // A computer was unlinked (or everything was): stop its stream now.
  const UNLINKED = 'This computer was unlinked from your BeeDazzle account.';
  const stopToken = (tokenId) => {
    for (const [id, x] of tickets) if (x.tokenId === tokenId) tickets.delete(id);
    [...streams.values()].filter((s) => s.tokenId === tokenId).forEach((s) => s.finish('unlinked', UNLINKED, false));
  };
  const stopUser = (userId) => {
    for (const [id, x] of tickets) if (x.userId === userId) tickets.delete(id);
    userStreams(userId).forEach((s) => s.finish('unlinked', UNLINKED, false));
  };

  function usage(userId) {
    const row = h.get('SELECT seconds, streams FROM dictation_usage WHERE user_id = ? AND day = ?', userId, utcDay(now()));
    return { day: utcDay(now()), seconds: round1(row?.seconds ?? 0), streams: row?.streams ?? 0, limit_seconds: LIMITS.dictationDailyMinutes * 60 };
  }

  return { handleUpgrade, ticket, desktops, stopToken, stopUser, usage, openStreams: () => streams.size };
}
