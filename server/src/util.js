import crypto from 'node:crypto';
import { config } from './config.js';

const BASE62 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

// Uniform random string over `alphabet` (rejection sampling, so no modulo bias).
export function randomString(length, alphabet = BASE62) {
  const limit = 256 - (256 % alphabet.length);
  let out = '';
  while (out.length < length) {
    for (const b of crypto.randomBytes(length * 2)) {
      if (b >= limit) continue;
      out += alphabet[b % alphabet.length];
      if (out.length === length) break;
    }
  }
  return out;
}

export const newId = (prefix) => `${prefix}_${randomString(16)}`;
export const newSecret = (prefix) => `${prefix}_${randomString(40)}`;
export const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
export const now = () => Date.now();

export function safeEqual(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

export function pkceMatches(verifier, challenge) {
  if (typeof verifier !== 'string' || !/^[A-Za-z0-9\-._~]{43,128}$/.test(verifier)) return false;
  const digest = crypto.createHash('sha256').update(verifier).digest('base64url');
  return safeEqual(digest, challenge);
}

// The client's address. Behind Caddy only the header Caddy sets is trusted; a direct local
// connection (dev, tests) uses the socket address.
export function clientIp(req) {
  const fromProxy = req.headers[config.ipHeader];
  const peer = req.socket?.remoteAddress ?? '';
  const local = peer === '127.0.0.1' || peer === '::1' || peer === '::ffff:127.0.0.1';
  const ip = local && typeof fromProxy === 'string' && fromProxy ? fromProxy.trim() : peer;
  return ip.replace(/^::ffff:/, '');
}

// IPs are tracked per address for IPv4 and per /64 for IPv6, which is what one home or phone gets.
export function ipKey(ip) {
  if (!ip.includes(':')) return ip;
  const parts = ip.split('::')[0].split(':').concat(['0', '0', '0', '0']).slice(0, 4);
  return `${parts.join(':')}::/64`;
}

export const userAgent = (req) => String(req.headers['user-agent'] ?? '').slice(0, 300);

export function domainOf(url) {
  try {
    return new URL(url).hostname || null;
  } catch {
    return null;
  }
}

export const clip = (s, n) => (typeof s === 'string' && s.length > n ? s.slice(0, n) : s);
