// Product analytics: a few server-side events, sent to PostHog in batches. To add one:
//   import { capture } from './analytics.js';
//   capture(user.id, 'event_name', { small: 'props' });
// Names are snake_case and past tense (signed_up, mod_saved). Props are small facts: never secrets,
// tokens, IP addresses, page content, prompts, or tool arguments and results. Nothing is sent for
// accounts that turned off "Share usage analytics" (users.share_analytics = 0), when POSTHOG_KEY is
// unset, or under `node --test`. capture() never throws and never waits on the network.
import crypto from 'node:crypto';
import { config } from './config.js';

const TESTING = !!process.env.NODE_TEST_CONTEXT; // tests that check events pass their own key and fetch

// Only strings (clipped), finite numbers, booleans, null and lists of strings; anything else is dropped.
function clean(props) {
  const out = {};
  for (const [k, v] of Object.entries(props ?? {})) {
    if (typeof v === 'string') out[k] = v.slice(0, 200);
    else if (v === null || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v))) out[k] = v;
    else if (Array.isArray(v) && v.every((x) => typeof x === 'string')) out[k] = v.map((x) => x.slice(0, 200));
  }
  return out;
}

export function createAnalytics({
  h, key = TESTING ? '' : config.posthog.key, host = config.posthog.host, fetch = globalThis.fetch,
  flushMs = 10_000, batchSize = 50, maxQueue = 1000, timeoutMs = 3000,
} = {}) {
  const enabled = !!key;
  const queue = [];
  let sending = null;
  let warnedAt = 0;
  const warn = (msg) => {
    if (Date.now() - warnedAt < 60_000) return;
    warnedAt = Date.now();
    console.warn(`[analytics] ${msg}`);
  };

  function capture(userId, event, props = {}, { set, setOnce } = {}) {
    if (!enabled || !userId) return;
    try {
      if (!h?.get('SELECT share_analytics FROM users WHERE id = ?', userId)?.share_analytics) return;
      queue.push({
        uuid: crypto.randomUUID(), event: String(event), distinct_id: userId, timestamp: new Date().toISOString(),
        properties: {
          ...clean(props), $lib: 'beedazzle-server', $geoip_disable: true,
          ...(set ? { $set: clean(set) } : {}), ...(setOnce ? { $set_once: clean(setOnce) } : {}),
        },
      });
      if (queue.length > maxQueue) queue.splice(0, queue.length - maxQueue);
      if (queue.length >= batchSize && !sending) flush();
    } catch (e) {
      warn(`could not capture ${String(event).slice(0, 60)}: ${e?.message}`);
    }
  }

  // Sends everything queued in one request. Failures are dropped, not retried.
  async function send(batch) {
    try {
      const res = await fetch(`${host}/batch/`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ api_key: key, batch }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) warn(`PostHog answered ${res.status}; ${batch.length} events dropped`);
      await res.body?.cancel().catch(() => {});
    } catch (e) {
      warn(`could not reach PostHog (${e?.name}); ${batch.length} events dropped`);
    }
  }

  // One request at a time; a call during one waits for it and then sends what is left.
  function flush() {
    if (sending) return sending.then(flush);
    if (!enabled || !queue.length) return Promise.resolve();
    sending = send(queue.splice(0)).finally(() => {
      sending = null;
      if (queue.length >= batchSize) flush();
    });
    return sending;
  }

  const timer = enabled ? setInterval(flush, flushMs).unref() : null;

  function stop() {
    clearInterval(timer);
    return flush();
  }

  return { enabled, capture, flush, stop };
}

// The app's instance (createApp registers it), so any file can capture with one import.
let current = null;
export function useAnalytics(instance) {
  current = instance ?? null;
  return current;
}
export function capture(userId, event, props, opts) {
  current?.capture(userId, event, props, opts);
}
export function flush() {
  return current?.flush() ?? Promise.resolve();
}
