// Email through Resend. Without a key (dev, tests) the message is written to the log instead.
import crypto from 'node:crypto';
import { config } from './config.js';

export const sentForTests = [];

export async function sendEmail({ to, subject, text, html, from = config.emailFrom }) {
  if (!config.resendKey) {
    sentForTests.push({ to, subject, text });
    if (config.dev) console.log(`[email] to=${to} subject=${subject}\n${text}\n`);
    else console.warn(`[email] RESEND_API_KEY is not set, so "${subject.replace(/\d{6}/, '******')}" was not sent`);
    return { ok: true, logged: true };
  }
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${config.resendKey}`,
        'content-type': 'application/json',
        'idempotency-key': crypto.randomUUID(),
      },
      body: JSON.stringify({ from, to: [to], subject, text, html, headers: { 'X-Entity-Ref-ID': crypto.randomUUID() } }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      console.warn(`[email] Resend answered ${res.status} for "${subject}"`);
      return { ok: false };
    }
    return { ok: true };
  } catch (e) {
    console.warn(`[email] could not reach Resend: ${e?.name}`);
    return { ok: false };
  }
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// Plain, readable HTML: one column, system font, no images or tracking.
export function layout(lines) {
  const body = lines
    .map((l) => (l.code ? `<p style="font:600 28px/1.2 ui-monospace,Menlo,monospace;letter-spacing:4px;margin:16px 0">${esc(l.code)}</p>`
      : l.link ? `<p style="margin:16px 0"><a href="${esc(l.link)}" style="color:#2c4a7c">${esc(l.label)}</a></p>`
      : l.muted ? `<p style="color:#666;font-size:13px;margin:16px 0 0">${esc(l.muted)}</p>`
      : `<p style="margin:12px 0">${esc(l.text)}</p>`))
    .join('');
  return `<div style="font:14px/1.5 -apple-system,Segoe UI,Inter,sans-serif;color:#111;max-width:480px">${body}</div>`;
}
