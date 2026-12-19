// Small HTTP toolkit: JSON in/out, cookies, errors, routing and an in-memory rate limiter.
import { LIMITS } from './config.js';

export class HttpError extends Error {
  constructor(status, code, message, headers = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.headers = headers;
  }
}

export const fail = (status, code, message, headers) => {
  throw new HttpError(status, code, message, headers);
};

const SECURITY_HEADERS = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'cache-control': 'no-store',
};

export function sendJson(res, status, body, headers = {}) {
  if (res.headersSent) return;
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', ...SECURITY_HEADERS, ...headers });
  res.end(JSON.stringify(body));
}

export function sendRedirect(res, location, headers = {}) {
  if (res.headersSent) return;
  res.writeHead(302, { location, ...SECURITY_HEADERS, ...headers });
  res.end();
}

export async function readBody(req, limit = LIMITS.maxBodyBytes) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) fail(413, 'too_large', 'Request body too large.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

// JSON, or application/x-www-form-urlencoded (OAuth token requests use forms).
export async function readParams(req) {
  const raw = await readBody(req);
  const type = String(req.headers['content-type'] ?? '');
  if (type.includes('application/x-www-form-urlencoded')) return Object.fromEntries(new URLSearchParams(raw));
  return parseJson(raw);
}

export const readJson = async (req, limit) => parseJson(await readBody(req, limit));

function parseJson(raw) {
  if (!raw) return {};
  try {
    const v = JSON.parse(raw);
    return v && typeof v === 'object' && !Array.isArray(v) ? v : fail(400, 'bad_json', 'Expected a JSON object.');
  } catch (e) {
    if (e instanceof HttpError) throw e;
    fail(400, 'bad_json', 'Request body is not valid JSON.');
  }
}

export function parseCookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

export function cookie(name, value, { maxAge, secure, path = '/' }) {
  const bits = [`${name}=${encodeURIComponent(value)}`, `Path=${path}`, 'HttpOnly', 'SameSite=Lax', `Max-Age=${maxAge}`];
  if (secure) bits.push('Secure');
  return bits.join('; ');
}

// A tiny router: route('GET', '/api/mods/:id', handler). Handlers get (ctx) and return a value
// to send as JSON, or handle the response themselves and return undefined.
export function router() {
  const routes = [];
  return {
    route(method, pattern, handler) {
      const keys = [];
      const re = new RegExp(`^${pattern.replace(/:([a-z_]+)/g, (_, k) => (keys.push(k), '([^/]+)'))}$`);
      routes.push({ method, re, keys, handler });
    },
    match(method, pathname) {
      let allowed = false;
      for (const r of routes) {
        const m = r.re.exec(pathname);
        if (!m) continue;
        if (r.method !== method) {
          allowed = true;
          continue;
        }
        return { handler: r.handler, params: Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])])) };
      }
      return allowed ? { methodNotAllowed: true } : null;
    },
  };
}

// Sliding-window limiter, per key. Returns false when the caller is over the limit.
export function limiter() {
  const hits = new Map();
  setInterval(() => {
    const cutoff = Date.now() - 3600_000;
    for (const [k, list] of hits) if (!list.length || list[list.length - 1] < cutoff) hits.delete(k);
  }, 60_000).unref();
  return (key, max, windowMs) => {
    const t = Date.now();
    const list = (hits.get(key) ?? []).filter((x) => x > t - windowMs);
    if (list.length >= max) {
      hits.set(key, list);
      return false;
    }
    list.push(t);
    hits.set(key, list);
    return true;
  };
}
