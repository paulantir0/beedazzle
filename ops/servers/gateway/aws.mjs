// AWS for the agent-server gateway, without the AWS SDK: the instance role's credentials from IMDSv2,
// ECS and SSM over their JSON 1.1 protocol signed with signV4 (server/src/ai-bedrock.js), and S3
// through presigned URLs, which the gateway hands to servers (restore, snapshots) and uses itself
// (is there a snapshot, delete it). Endpoints can be pointed at stand-ins, for the tests only.
import crypto from 'node:crypto';
import { signV4 } from '../../../server/src/ai-bedrock.js';

const hmac = (key, s) => crypto.createHmac('sha256', key).update(s).digest();
const sha256hex = (s) => crypto.createHash('sha256').update(s).digest('hex');
const rfc3986 = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const amzDateOf = (date) => date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

/** Fixed credentials (tests, or a person's own keys): an async function, like imdsCredentials. */
export const staticCredentials = (c) => async () => c;

/**
 * The instance role's credentials from IMDSv2, cached. Fetched again once less than 15 minutes are
 * left, so a presigned URL made with them stays good for at least that long (S3 refuses a URL whose
 * credentials expired, whatever its X-Amz-Expires says).
 */
export function imdsCredentials({ endpoint = 'http://169.254.169.254', fetchImpl = fetch } = {}) {
  let cached = null;
  let pending = null;
  let nextTry = 0;
  const get = async (path, init = {}) => {
    const res = await fetchImpl(`${endpoint}${path}`, { ...init, signal: AbortSignal.timeout(3000) });
    if (!res.ok) throw new Error(`instance metadata ${path}: ${res.status}`);
    return res.text();
  };
  async function load() {
    const token = await get('/latest/api/token', { method: 'PUT', headers: { 'x-aws-ec2-metadata-token-ttl-seconds': '300' } });
    const headers = { 'x-aws-ec2-metadata-token': token };
    const role = (await get('/latest/meta-data/iam/security-credentials/', { headers })).split('\n')[0].trim();
    if (!role) throw new Error('The instance has no IAM role.');
    const c = JSON.parse(await get(`/latest/meta-data/iam/security-credentials/${encodeURIComponent(role)}`, { headers }));
    if (c.Code && c.Code !== 'Success') throw new Error(`instance credentials: ${c.Code}`);
    return { accessKeyId: c.AccessKeyId, secretAccessKey: c.SecretAccessKey, sessionToken: c.Token, expiration: Date.parse(c.Expiration) };
  }
  return async function credentials() {
    const t = Date.now();
    if (cached && (cached.expiration - t > 15 * 60_000 || (t < nextTry && cached.expiration - t > 60_000))) return cached;
    pending ??= load()
      .then((c) => {
        cached = c;
        nextTry = Date.now() + 60_000; // IMDS rotates a while before expiry; don't ask it on every call meanwhile
        return c;
      }, (e) => {
        if (cached && cached.expiration - Date.now() > 60_000) return cached;
        throw e;
      })
      .finally(() => (pending = null));
    return pending;
  };
}

/**
 * A JSON 1.1 client (ECS, SSM): call(action, body) POSTs to the service's endpoint with X-Amz-Target
 * and returns the parsed answer. Throttling and 5xx answers are tried again; anything else throws an
 * Error with .awsCode (the exception's name) and .status 502.
 */
export function jsonClient({ service, target, region, credentials, endpoint = '', fetchImpl = fetch, retries = 3 }) {
  const url = `${(endpoint || `https://${service}.${region}.amazonaws.com`).replace(/\/$/, '')}/`;
  return async function call(action, body = {}) {
    const json = JSON.stringify(body);
    for (let attempt = 0; ; attempt++) {
      const headers = signV4({
        method: 'POST', url, body: json, credentials: await credentials(), region, service,
        headers: { 'content-type': 'application/x-amz-json-1.1', 'x-amz-target': `${target}.${action}` },
      });
      delete headers.host; // fetch sets it
      let res;
      let text;
      try {
        res = await fetchImpl(url, { method: 'POST', headers, body: json, signal: AbortSignal.timeout(20_000) });
        text = await res.text();
      } catch (e) {
        if (attempt < retries) {
          await sleep(300 * 2 ** attempt);
          continue;
        }
        throw Object.assign(new Error(`${service} ${action}: ${e.message}`), { status: 502, code: 'aws_unreachable' });
      }
      let out = {};
      try {
        out = text ? JSON.parse(text) : {};
      } catch {
        out = { message: text.slice(0, 200) };
      }
      if (res.ok) return out;
      const awsCode = String(out.__type ?? res.headers.get('x-amzn-errortype') ?? '').split('#').pop().split(':')[0];
      if ((res.status >= 500 || /Throttl|TooManyRequests|RequestLimitExceeded/.test(awsCode)) && attempt < retries) {
        await sleep(300 * 2 ** attempt + Math.random() * 200);
        continue;
      }
      const message = out.message ?? out.Message ?? '';
      throw Object.assign(new Error(`${service} ${action}: ${awsCode || res.status}${message ? ` (${message})` : ''}`), { status: 502, code: 'aws_error', awsCode });
    }
  };
}

export const ecsClient = (o) => jsonClient({ ...o, service: 'ecs', target: 'AmazonEC2ContainerServiceV20141113' });
export const ssmClient = (o) => jsonClient({ ...o, service: 'ssm', target: 'AmazonSSM' });

/**
 * A presigned S3 URL: SigV4 in the query string, host the only signed header, UNSIGNED-PAYLOAD.
 * `base` is the bucket's URL (https://<bucket>.s3.<region>.amazonaws.com, or a path-style stand-in).
 * S3 wants each path segment encoded once: signV4's paths, encoded twice as other services want,
 * would not match.
 */
export function presignS3({ method = 'GET', base, key, credentials, region, expires = 900, date = new Date() }) {
  const u = new URL(base);
  const path = `${u.pathname.replace(/\/$/, '')}/${String(key).split('/').map(rfc3986).join('/')}`;
  const amzDate = amzDateOf(date);
  const scope = `${amzDate.slice(0, 8)}/${region}/s3/aws4_request`;
  const params = {
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
    'X-Amz-Credential': `${credentials.accessKeyId}/${scope}`,
    'X-Amz-Date': amzDate,
    'X-Amz-Expires': String(expires),
    'X-Amz-SignedHeaders': 'host',
    ...(credentials.sessionToken ? { 'X-Amz-Security-Token': credentials.sessionToken } : {}),
  };
  const query = Object.keys(params).sort().map((k) => `${rfc3986(k)}=${rfc3986(params[k])}`).join('&');
  const canonical = [method, path, query, `host:${u.host}\n`, 'host', 'UNSIGNED-PAYLOAD'].join('\n');
  const toSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256hex(canonical)].join('\n');
  const signingKey = [amzDate.slice(0, 8), region, 's3', 'aws4_request'].reduce((k, part) => hmac(k, part), `AWS4${credentials.secretAccessKey}`);
  return `${u.protocol}//${u.host}${path}?${query}&X-Amz-Signature=${hmac(signingKey, toSign).toString('hex')}`;
}

/**
 * One bucket: url(method, key, seconds) presigns; exists(key) is true/false (a 403 throws, so a missing
 * permission never reads as "no snapshot"); remove(key) deletes, a missing key included.
 */
export function s3Bucket({ bucket, region, credentials, endpoint = '', fetchImpl = fetch }) {
  const base = endpoint ? `${endpoint.replace(/\/$/, '')}/${bucket}` : `https://${bucket}.s3.${region}.amazonaws.com`;
  const url = async (method, key, expires) => presignS3({ method, base, key, credentials: await credentials(), region, expires });
  const send = async (method, key) => {
    const res = await fetchImpl(await url(method, key, 60), { method, signal: AbortSignal.timeout(20_000) });
    await res.arrayBuffer().catch(() => {});
    return res.status;
  };
  return {
    url,
    async exists(key) {
      const status = await send('HEAD', key);
      if (status === 200) return true;
      if (status === 404) return false;
      throw Object.assign(new Error(`S3 HEAD ${key}: ${status}`), { status: 502, code: 'files_unreadable' });
    },
    async remove(key) {
      const status = await send('DELETE', key);
      if (status !== 204 && status !== 200 && status !== 404) throw Object.assign(new Error(`S3 DELETE ${key}: ${status}`), { status: 502, code: 'aws_error' });
    },
  };
}
