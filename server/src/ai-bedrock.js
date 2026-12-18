// Amazon Bedrock without the AWS SDK: AWS Signature Version 4 for the requests, and the binary
// event-stream framing (application/vnd.amazon.eventstream) its streaming answers use. Used by ai.js
// for InvokeModel(WithResponseStream) (Claude, in Anthropic's own Messages format) and
// Converse(Stream) (OpenAI's models). Credentials come from config.ai; nothing here logs a body.
import crypto from 'node:crypto';
import zlib from 'node:zlib';

const hmac = (key, s) => crypto.createHmac('sha256', key).update(s).digest();
const hex = (b) => crypto.createHash('sha256').update(b).digest('hex');
// RFC 3986 encoding, which is what SigV4 wants (encodeURIComponent leaves !'()* alone).
const rfc3986 = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

/**
 * Signs a request with SigV4 and returns the headers to send: the given ones plus x-amz-date,
 * x-amz-security-token (temporary credentials) and authorization. Every given header is signed,
 * and host is added from the URL. Paths are encoded a second time, as every service but S3 expects.
 */
export function signV4({ method, url, headers = {}, body = '', credentials, region, service, date = new Date() }) {
  const u = new URL(url);
  const amzDate = date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const day = amzDate.slice(0, 8);
  const all = { ...Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), String(v)])), host: u.host, 'x-amz-date': amzDate };
  if (credentials.sessionToken) all['x-amz-security-token'] = credentials.sessionToken;
  const names = Object.keys(all).sort();
  const canonicalHeaders = names.map((n) => `${n}:${all[n].trim().replace(/\s+/g, ' ')}\n`).join('');
  const signedHeaders = names.join(';');
  const path = u.pathname.split('/').map((seg) => rfc3986(seg)).join('/') || '/';
  const query = [...u.searchParams].map(([k, v]) => [rfc3986(k), rfc3986(v)]).sort(([a, x], [b, y]) => (a < b ? -1 : a > b ? 1 : x < y ? -1 : x > y ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`).join('&');
  const canonical = [method, path, query, canonicalHeaders, signedHeaders, hex(body)].join('\n');
  const scope = `${day}/${region}/${service}/aws4_request`;
  const toSign = ['AWS4-HMAC-SHA256', amzDate, scope, hex(canonical)].join('\n');
  const key = [day, region, service, 'aws4_request'].reduce((k, part) => hmac(k, part), `AWS4${credentials.secretAccessKey}`);
  const signature = crypto.createHmac('sha256', key).update(toSign).digest('hex');
  return { ...all, authorization: `AWS4-HMAC-SHA256 Credential=${credentials.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}` };
}

// ---- event stream: [total length][headers length][prelude CRC][headers][payload][message CRC] ----

function readHeaders(buf) {
  const out = {};
  let i = 0;
  while (i < buf.length) {
    const nameLen = buf[i];
    const name = buf.toString('utf8', i + 1, i + 1 + nameLen);
    i += 1 + nameLen;
    const type = buf[i++];
    let value;
    if (type === 0 || type === 1) value = type === 0;
    else if (type === 2) (value = buf.readInt8(i), (i += 1));
    else if (type === 3) (value = buf.readInt16BE(i), (i += 2));
    else if (type === 4) (value = buf.readInt32BE(i), (i += 4));
    else if (type === 5 || type === 8) (value = Number(buf.readBigInt64BE(i)), (i += 8));
    else if (type === 6 || type === 7) {
      const len = buf.readUInt16BE(i);
      value = type === 7 ? buf.toString('utf8', i + 2, i + 2 + len) : buf.subarray(i + 2, i + 2 + len);
      i += 2 + len;
    } else if (type === 9) (value = buf.subarray(i, i + 16).toString('hex'), (i += 16));
    else throw new Error(`event stream: unknown header type ${type}`);
    out[name] = value;
  }
  return out;
}

/** Reads framed messages from a stream of chunks (a fetch body). Yields { headers, payload: Buffer }. */
export async function* readEventStream(body) {
  let buf = Buffer.alloc(0);
  for await (const chunk of body) {
    buf = buf.length ? Buffer.concat([buf, Buffer.from(chunk)]) : Buffer.from(chunk);
    while (buf.length >= 12) {
      const total = buf.readUInt32BE(0);
      if (total < 16 || total > 32 * 1024 * 1024) throw new Error('event stream: bad message length');
      if (buf.length < total) break;
      if (zlib.crc32(buf.subarray(0, 8)) !== buf.readUInt32BE(8)) throw new Error('event stream: bad prelude checksum');
      if (zlib.crc32(buf.subarray(0, total - 4)) !== buf.readUInt32BE(total - 4)) throw new Error('event stream: bad message checksum');
      const headersLen = buf.readUInt32BE(4);
      yield { headers: readHeaders(buf.subarray(12, 12 + headersLen)), payload: buf.subarray(12 + headersLen, total - 4) };
      buf = buf.subarray(total);
    }
  }
  if (buf.length) throw new Error('event stream: cut off');
}

/** One framed message with string headers (the fake Bedrock in the tests speaks with this). */
export function encodeEventMessage(headers, payload) {
  const parts = Object.entries(headers).map(([k, v]) => {
    const name = Buffer.from(k);
    const value = Buffer.from(String(v));
    const head = Buffer.alloc(1 + name.length + 3);
    head[0] = name.length;
    name.copy(head, 1);
    head[1 + name.length] = 7;
    head.writeUInt16BE(value.length, 2 + name.length);
    return Buffer.concat([head, value]);
  });
  const h = Buffer.concat(parts);
  const p = Buffer.from(payload);
  const total = 12 + h.length + p.length + 4;
  const prelude = Buffer.alloc(12);
  prelude.writeUInt32BE(total, 0);
  prelude.writeUInt32BE(h.length, 4);
  prelude.writeUInt32BE(zlib.crc32(prelude.subarray(0, 8)), 8);
  const msg = Buffer.concat([prelude, h, p, Buffer.alloc(4)]);
  msg.writeUInt32BE(zlib.crc32(msg.subarray(0, total - 4)), total - 4);
  return msg;
}

/**
 * A Bedrock runtime client. `call(modelId, action, body, signal)` POSTs JSON to
 * /model/{modelId}/{action} (invoke, invoke-with-response-stream, converse, converse-stream) and
 * returns the fetch Response. `events(res)` yields the decoded stream: { type, json } for events,
 * { error: { type, message } } for exceptions.
 */
export function bedrockClient({ accessKeyId, secretAccessKey, sessionToken, region, endpoint }) {
  const base = (endpoint || `https://bedrock-runtime.${region}.amazonaws.com`).replace(/\/$/, '');
  const credentials = { accessKeyId, secretAccessKey, sessionToken };
  async function call(modelId, action, body, signal) {
    const url = `${base}/model/${encodeURIComponent(modelId)}/${action}`;
    const json = JSON.stringify(body);
    const stream = action.endsWith('stream');
    const headers = signV4({
      method: 'POST', url, body: json, credentials, region, service: 'bedrock',
      headers: { 'content-type': 'application/json', accept: stream ? 'application/vnd.amazon.eventstream' : 'application/json' },
    });
    delete headers.host; // fetch sets it
    return fetch(url, { method: 'POST', headers, body: json, signal });
  }
  async function* events(res) {
    for await (const { headers, payload } of readEventStream(res.body)) {
      const text = payload.toString('utf8');
      if (headers[':message-type'] === 'exception' || headers[':message-type'] === 'error') {
        let message = '';
        try {
          message = JSON.parse(text).message ?? '';
        } catch {
          // No JSON: the exception type says enough.
        }
        yield { error: { type: headers[':exception-type'] ?? headers[':error-code'] ?? 'error', message } };
        return;
      }
      yield { type: headers[':event-type'], json: text ? JSON.parse(text) : {} };
    }
  }
  return { call, events };
}

/** What a failed Bedrock HTTP response was: its error type (x-amzn-errortype, cut at ':') and message. */
export async function bedrockError(res) {
  let message = '';
  try {
    const body = await res.json();
    message = body.message ?? body.Message ?? '';
  } catch {
    // Not JSON.
  }
  return { status: res.status, type: String(res.headers.get('x-amzn-errortype') ?? '').split(':')[0], message: String(message) };
}
