// Linking a browser, or signing in the app or the panel, with an OAuth-style device flow. The client asks
// for a code, the user approves it on beedazzle.app/link, and the client's poll then receives its
// token, once: a browser token when the extension links its browser to the relay, or a desktop token
// for the BeeDazzle app and for the extension's side panel ("Sign in": syncing changes, dictation, BeeDazzle AI).
import { capture } from './analytics.js';
import { config, LIMITS } from './config.js';
import { fail } from './http.js';
import { clip, ipKey, newId, newSecret, now, randomString, sha256 } from './util.js';

const USER_CODE_ALPHABET = 'BCDFGHJKLMNPQRSTVWXZ';

// What each kind of client gets, and the words used for it in the log, the alert email and analytics.
const CLIENTS = {
  browser: { kind: 'browser', name: 'Chrome', idField: 'browser_id', linked: 'browser_linked', denied: 'browser_link_denied', what: 'A browser', event: 'browser_linked' },
  desktop: { kind: 'desktop', name: 'BeeDazzle app', idField: 'desktop_id', linked: 'desktop_linked', denied: 'desktop_link_denied', what: 'A computer', event: 'app_linked' },
};

const sameAddress = (a, b) => !!a && !!b && ipKey(a) === ipKey(b);

export function createDevice({ h, sec, tokens, limit }) {
  // The extension's browser link sends { browser_name }; the desktop app and the extension's panel sign
  // in with { client: 'desktop', name }.
  function start({ client = 'browser', name, browser_name }, ip, ua) {
    const c = typeof client === 'string' && Object.hasOwn(CLIENTS, client) ? CLIENTS[client] : fail(400, 'bad_client', 'client must be "browser" or "desktop".');
    if (!limit(`device:start:${ip}`, 10, 3600_000)) fail(429, 'rate_limited', 'Too many new codes from this IP address. Try again later.');
    const deviceCode = newSecret('bd_device');
    const raw = randomString(8, USER_CODE_ALPHABET);
    const userCode = `${raw.slice(0, 4)}-${raw.slice(4)}`;
    const t = now();
    h.run('DELETE FROM device_codes WHERE expires_at < ?', t - 86_400_000);
    h.run('INSERT INTO device_codes (id, device_hash, user_code, browser_name, client, ip, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      newId('dev'), sha256(deviceCode), userCode, clip(String(name ?? browser_name ?? '').trim(), 60) || c.name, c.kind, ip, t, t + LIMITS.deviceMinutes * 60_000);
    return {
      device_code: deviceCode,
      user_code: userCode,
      verification_uri: `${config.webUrl}/link?code=${userCode}`,
      interval: 3,
      expires_in: LIMITS.deviceMinutes * 60,
    };
  }

  function poll({ device_code }, ip, ua) {
    if (!limit(`device:poll:${ip}`, 600, 600_000)) fail(429, 'slow_down', 'Polling too fast.');
    const row = h.get('SELECT * FROM device_codes WHERE device_hash = ?', sha256(String(device_code ?? '')));
    if (!row) fail(404, 'not_found', 'Unknown device code.');
    if (row.status === 'denied') return { status: 'denied' };
    if (row.status === 'issued') return { status: 'expired' };
    if (row.expires_at < now()) return { status: 'expired' };
    if (row.status !== 'approved') return { status: 'pending' };
    const claimed = h.run("UPDATE device_codes SET status = 'issued' WHERE id = ? AND status = 'approved'", row.id);
    if (!claimed.changes) return { status: 'expired' };
    const c = Object.hasOwn(CLIENTS, row.client) ? CLIENTS[row.client] : CLIENTS.browser;
    const tok = tokens.create(row.user_id, { kind: c.kind, name: row.browser_name, ip, ua });
    h.run('UPDATE device_codes SET token_id = ? WHERE id = ?', tok.id, row.id);
    sec.seen(row.user_id, ip, { type: c.kind, id: tok.id, name: tok.name }, c.linked, ua);
    return { status: 'approved', token: tok.secret, [c.idField]: tok.id };
  }

  const pending = (userCode) => {
    const row = h.get('SELECT * FROM device_codes WHERE user_code = ?', String(userCode ?? '').toUpperCase().trim());
    if (!row || row.status !== 'pending' || row.expires_at < now()) fail(404, 'expired', 'This code has expired or was already used. Start again from the extension or the BeeDazzle app.');
    return row;
  };

  // `client` says what is asking: 'browser' (the extension linking its browser) or 'desktop' (the
  // BeeDazzle app or the extension's panel). `browser_name` is kept for older pages.
  function describe(userCode) {
    const r = pending(userCode);
    return { user_code: r.user_code, client: r.client, name: r.browser_name, browser_name: r.browser_name, created_at: r.created_at, expires_at: r.expires_at, ip: r.ip };
  }

  function decide(user, userCode, approve, ip, ua) {
    const r = pending(userCode);
    const c = Object.hasOwn(CLIENTS, r.client) ? CLIENTS[r.client] : CLIENTS.browser;
    h.run('UPDATE device_codes SET status = ?, user_id = ? WHERE id = ?', approve ? 'approved' : 'denied', user.id, r.id);
    const actor = { type: 'web', name: 'dashboard' };
    sec.record(user.id, { action: approve ? c.linked : c.denied, ip, actor, target: r.browser_name, detail: { from_ip: r.ip }, ua });
    if (approve) capture(user.id, c.event);
    // The email is for device-code phishing: someone starts a link on their own machine and gets the owner to
    // approve its code. A code asked for from the address that approves it is the owner's own device, so it
    // only goes in the activity log.
    if (approve && user.alert_new_browser && !sameAddress(r.ip, ip)) {
      const lines = c.kind === 'desktop'
        ? [
            { text: `"${r.browser_name}" (the BeeDazzle app or the extension's panel) signed in to your account, approved from ${ip}. It asked from ${r.ip}.` },
            { text: 'It can read, add, edit and delete your changes, which run in every browser signed in to your account, use dictation and BeeDazzle AI, and install mods you pick on beedazzle.app/mods. If this wasn\'t you, sign it out in Security now.' },
            { link: `${config.webUrl}/dashboard/security`, label: 'Review where you’re signed in' },
          ]
        : [
            { text: `"${r.browser_name}" was linked to your account, approved from ${ip}. The browser asked from ${r.ip}.` },
            { text: 'If this wasn\'t you, unlink it now; agents with your tokens can control a linked browser.' },
            { link: `${config.webUrl}/dashboard/security`, label: 'Review linked browsers' },
          ];
      const subject = c.kind === 'desktop' ? 'A computer signed in to your BeeDazzle account' : `${c.what} was linked to your BeeDazzle account`;
      sec.alert(user, subject, lines, c.event).catch(() => {});
    }
    return { ok: true };
  }

  return { start, poll, describe, decide };
}
