// People's own Anthropic and OpenAI keys, for BeeDazzle AI to use instead of the free credits.
// Sealed with AES-256-GCM under AI_KEYS_SECRET (32 random bytes, base64, only in /etc/beedazzle/env),
// bound to the account and provider (the GCM additional data), never sent back: the dashboard sees the
// provider, the last four characters and the date. A new key is checked with a free call (the
// provider's model list) before it is kept.
import crypto from 'node:crypto';
import { fail } from './http.js';

export const KEY_PROVIDERS = {
  anthropic: { name: 'Anthropic', pattern: /^sk-ant-[A-Za-z0-9_-]{20,250}$/ },
  openai: { name: 'OpenAI', pattern: /^sk-[A-Za-z0-9_-]{20,250}$/ },
};

/** The 32-byte key from AI_KEYS_SECRET, or null when it is missing or the wrong size. */
export function keysSecret(secret) {
  if (!secret) return null;
  const key = Buffer.from(secret, 'base64');
  return key.length === 32 ? key : null;
}

const aad = (userId, provider) => Buffer.from(`beedazzle-ai-key:${userId}:${provider}`);

/** "v1." + base64(iv | tag | ciphertext). */
export function seal(key, userId, provider, plaintext) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(aad(userId, provider));
  const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return `v1.${Buffer.concat([iv, cipher.getAuthTag(), ct]).toString('base64')}`;
}

/** The plaintext, or throws if the secret, the account or the provider doesn't match. */
export function open(key, userId, provider, sealed) {
  if (!sealed.startsWith('v1.')) throw new Error('unknown key format');
  const raw = Buffer.from(sealed.slice(3), 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12));
  decipher.setAAD(aad(userId, provider));
  decipher.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
}

/**
 * Asks the provider whether the key works, with a call that costs nothing. Throws an HttpError
 * the dashboard can show: bad_key when the provider refuses it, key_check_failed when it can't say.
 */
export async function checkKey(provider, key, urls) {
  const name = KEY_PROVIDERS[provider].name;
  let res;
  try {
    res = provider === 'anthropic'
      ? await fetch(`${urls.anthropic}/v1/models?limit=1`, { headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01' }, signal: AbortSignal.timeout(15_000) })
      : await fetch(`${urls.openai}/v1/models`, { headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(15_000) });
  } catch {
    fail(502, 'key_check_failed', `Couldn't reach ${name} to check the key. Try again in a minute.`);
  }
  await res.body?.cancel();
  if (res.status === 401 || res.status === 403) fail(400, 'bad_key', `${name} didn't accept that key.`);
  if (!res.ok) fail(502, 'key_check_failed', `${name} couldn't check the key right now (error ${res.status}). Try again in a minute.`);
}
