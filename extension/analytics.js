// Usage analytics (docs/ANALYTICS.md): anonymous counts of what people use, sent to PostHog through
// beedazzle.app/ph. A small batcher of our own, no PostHog script. Pages and the background both call
// track(); a page hands the event to the background, which alone keeps the queue (chrome.storage.local
// `analyticsQueue`) and sends it. Never prompts, replies, page addresses, titles or content, keys or
// emails: only the properties in ALLOWED survive, a site is its domain, and error messages are scrubbed.
// "Share usage analytics" (storage `analytics: false`) turns it all off; a development copy (Load
// unpacked) sends nothing unless `analyticsEndpoint` points it somewhere.
const TOKEN = 'phc_AVpS3qKN2wW4hbGZG6dvrNxhbPszsH6sme4VkZBpZec3';
const ENDPOINT = 'https://beedazzle.app/ph';
const DEFAULT_API = 'https://api.beedazzle.app';
const MAX_QUEUE = 200;
const BATCH = 50;
const inWorker = typeof document === 'undefined';
const ALLOWED = new Set(['reason', 'previous_version', 'view', 'via', 'from', 'agent', 'model', 'effort', 'attachments', 'app', 'interrupted',
  'ok', 'stopped', 'seconds', 'steps', 'tokens', 'cost_usd', 'domain', 'kind', 'new', 'on', 'language', 'setting', 'type', 'message', 'provider', 'update']);
const USER_ID = /^usr_[A-Za-z0-9_-]{4,80}$/;

// Our own words only, and even then nothing that looks like an address, an email or a key.
export function scrub(text) {
  return String(text ?? '')
    .replace(/\b[a-z][\w+.-]*:\/\/\S+/gi, '<url>')
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '<email>')
    .replace(/\b(bd|sk|pk|phc|AIza|ghp|gho|xox[a-z])[-_][\w-]{8,}/g, '<key>')
    .replace(/\b[A-Za-z0-9_-]{32,}\b/g, '<key>')
    .slice(0, 200);
}

// A match pattern or address, as the domain it is for: "*://*.example.com/*" → "example.com".
export function domainOf(pattern) {
  if (pattern === '<all_urls>') return 'all sites';
  const host = /^[a-z*]+:\/\/(\*\.)?([^/:?#]+)/i.exec(String(pattern ?? ''))?.[2] ?? String(pattern ?? '');
  const domain = host.toLowerCase().replace(/^www\./, '');
  return /^[a-z0-9.-]{1,253}$/.test(domain) && domain.includes('.') ? domain : domain === 'localhost' ? domain : '';
}

export function clean(props = {}) {
  const out = {};
  for (const [k, v] of Object.entries(props)) {
    if (!ALLOWED.has(k) || v == null) continue;
    if (k === 'domain') { const d = domainOf(v); if (d) out.domain = d; continue; }
    if (k === 'message') { out.message = scrub(v); continue; }
    if (typeof v === 'boolean') out[k] = v;
    else if (typeof v === 'number' && Number.isFinite(v)) out[k] = Math.round(v * 1000) / 1000;
    else if (typeof v === 'string') out[k] = v.slice(0, 120);
  }
  return out;
}

function os() {
  const ua = navigator.userAgent;
  return /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'macOS' : /CrOS/.test(ua) ? 'ChromeOS' : /Linux/.test(ua) ? 'Linux' : 'other';
}
const browser = () => navigator.userAgentData?.brands?.find((b) => !/Not.?A.?Brand|Chromium/i.test(b.brand))?.brand?.replace(/^Google /, '') ?? 'Chrome';

// From a page: hand the event to the background. In the background: queue it.
export function track(event, props = {}) {
  if (!inWorker) return chrome.runtime.sendMessage({ type: 'beedazzle-track', event, props }).catch(() => {});
  return enqueue(event, props);
}

export async function analyticsOn() {
  const { analytics } = await chrome.storage.local.get('analytics');
  return analytics !== false;
}
// The switch itself sends nothing; off empties the queue (the background sees the change too).
export async function setAnalytics(on) {
  await chrome.storage.local.set({ analytics: !!on });
  if (!on) await chrome.storage.local.remove('analyticsQueue');
}

// ---------- the background's side ----------

// One at a time, and never an error for the caller: analytics must not break anything else.
let tail = Promise.resolve();
const serial = (fn) => (tail = tail.then(() => fn().catch((e) => console.debug('BeeDazzle analytics:', e?.message || e))));
let devCopy;
// Only a Chrome Web Store install counts: chrome.management.getSelf needs no permission.
async function isDevCopy() {
  if (devCopy === undefined) {
    const self = await chrome.management?.getSelf?.().catch(() => null);
    devCopy = self ? self.installType === 'development' : !chrome.runtime.getManifest().update_url;
  }
  return devCopy;
}
async function sending() {
  const s = await chrome.storage.local.get(['analytics', 'analyticsEndpoint']);
  if (s.analytics === false) return null;
  if (typeof s.analyticsEndpoint === 'string' && /^https?:\/\//.test(s.analyticsEndpoint)) return s.analyticsEndpoint.replace(/\/$/, '');
  return (await isDevCopy()) ? null : ENDPOINT;
}
async function installId() {
  const { analyticsId } = await chrome.storage.local.get('analyticsId');
  if (typeof analyticsId === 'string' && analyticsId) return analyticsId;
  const id = crypto.randomUUID();
  await chrome.storage.local.set({ analyticsId: id });
  return id;
}

let timer = null;
function enqueue(event, props, distinct) {
  return serial(async () => {
    if (!(await sending())) return;
    const id = await installId();
    const { analyticsUser, analyticsQueue = [] } = await chrome.storage.local.get(['analyticsUser', 'analyticsQueue']);
    const version = chrome.runtime.getManifest().version;
    const properties = event === '$identify' ? props
      : { ...clean(props), surface: 'extension', version, os: os(), browser: browser(), $lib: 'beedazzle-extension', $lib_version: version };
    const item = { event, distinct_id: distinct ?? (USER_ID.test(analyticsUser ?? '') ? analyticsUser : id), properties, timestamp: new Date().toISOString(), uuid: crypto.randomUUID() };
    await chrome.storage.local.set({ analyticsQueue: [...analyticsQueue, item].slice(-MAX_QUEUE) });
    timer ??= setTimeout(() => { timer = null; flushAnalytics(); }, 5000);
  });
}

// Sends what's queued, a batch at a time; a failed send keeps it for the next try (the keepalive alarm
// calls this every 30 seconds).
export function flushAnalytics() {
  return serial(async () => {
    const endpoint = await sending();
    if (!endpoint) return (await chrome.storage.local.get('analyticsQueue')).analyticsQueue && chrome.storage.local.remove('analyticsQueue');
    for (let rounds = 0; rounds < 4; rounds++) {
      const { analyticsQueue = [] } = await chrome.storage.local.get('analyticsQueue');
      if (!analyticsQueue.length) return;
      const batch = analyticsQueue.slice(0, BATCH);
      try {
        const res = await fetch(`${endpoint}/batch/`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ api_key: TOKEN, batch }), signal: AbortSignal.timeout(10000), cache: 'no-store', credentials: 'omit' });
        // PostHog refusing the batch itself (400) would refuse it again: drop it rather than retry forever.
        if (!res.ok && res.status !== 400) return;
      } catch {
        return;
      }
      const sent = new Set(batch.map((e) => e.uuid));
      const now = (await chrome.storage.local.get('analyticsQueue')).analyticsQueue ?? [];
      await chrome.storage.local.set({ analyticsQueue: now.filter((e) => !sent.has(e.uuid)) });
    }
  });
}

// The BeeDazzle account this extension is signed in to (a dictation sign-in or a linked browser), so its
// events meet the website's in one person: GET /v1/me with either token answers { user_id, share_analytics }.
// An account that turned "Share usage analytics" off on the website turns it off here too.
export async function identify(userId) {
  if (!USER_ID.test(userId ?? '')) return;
  const { analyticsUser } = await chrome.storage.local.get('analyticsUser');
  if (analyticsUser === userId) return;
  const id = await installId();
  await enqueue('$identify', { $anon_distinct_id: id, $set: { has_extension: true }, $lib: 'beedazzle-extension' }, userId);
  await chrome.storage.local.set({ analyticsUser: userId });
}
export const forgetUser = () => chrome.storage.local.remove(['analyticsUser', 'analyticsFor', 'analyticsAt']);

// Asked once a day per sign-in (`analyticsFor` keeps the token's last characters), so a choice changed on
// the website reaches the extension; a server that couldn't answer (offline, or from before /v1/me) is
// asked again an hour later.
let tried = { tag: '', at: 0 };
export async function refreshAccount() {
  const s = await chrome.storage.local.get(['accountToken', 'cloudToken', 'cloudApi', 'analyticsUser', 'analyticsFor', 'analyticsAt']);
  const token = [s.accountToken, s.cloudToken].find((t) => /^bd_(desktop|browser)_[A-Za-z0-9]+$/.test(t ?? ''));
  if (!token) return s.analyticsUser ? forgetUser() : undefined;
  const tag = token.slice(-8);
  if ((s.analyticsUser && s.analyticsFor === tag && Date.now() - (s.analyticsAt ?? 0) < 86400000) || (tried.tag === tag && Date.now() - tried.at < 3600000) || !(await sending())) return;
  tried = { tag, at: Date.now() };
  try {
    const res = await fetch(`${(s.cloudApi || DEFAULT_API).replace(/\/$/, '')}/v1/me`, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(10000), cache: 'no-store' });
    if (res.status === 401) return forgetUser();
    if (!res.ok) return;
    const { user_id, share_analytics } = await res.json();
    if (!USER_ID.test(user_id ?? '')) return;
    if (share_analytics === false) await setAnalytics(false);
    else await identify(user_id);
    await chrome.storage.local.set({ analyticsFor: tag, analyticsAt: Date.now() });
  } catch {}
}
