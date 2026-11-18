// Linking a browser to an account (an OAuth-style device flow). The extension asks for a code,
// the user approves it on tamperagent.com/link, and the extension's poll then receives a
// browser token, once.
import { config, LIMITS } from './config.js';
import { fail } from './http.js';
import { clip, newId, newSecret, now, randomString, sha256 } from './util.js';

const USER_CODE_ALPHABET = 'BCDFGHJKLMNPQRSTVWXZ';

export function createDevice({ h, sec, tokens, limit }) {
  function start({ browser_name }, ip, ua) {
    if (!limit(`device:start:${ip}`, 10, 3600_000)) fail(429, 'rate_limited', 'Too many link attempts from this address. Try again later.');
    const deviceCode = newSecret('ta_device');
    const raw = randomString(8, USER_CODE_ALPHABET);
    const userCode = `${raw.slice(0, 4)}-${raw.slice(4)}`;
    const t = now();
    h.run('DELETE FROM device_codes WHERE expires_at < ?', t - 86_400_000);
    h.run('INSERT INTO device_codes (id, device_hash, user_code, browser_name, ip, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      newId('dev'), sha256(deviceCode), userCode, clip(String(browser_name ?? '').trim(), 60) || 'Chrome', ip, t, t + LIMITS.deviceMinutes * 60_000);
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
    const tok = tokens.create(row.user_id, { kind: 'browser', name: row.browser_name, ip, ua });
    h.run('UPDATE device_codes SET token_id = ? WHERE id = ?', tok.id, row.id);
    sec.seen(row.user_id, ip, { type: 'browser', id: tok.id, name: tok.name }, 'browser_linked', ua);
    return { status: 'approved', token: tok.secret, browser_id: tok.id };
  }

  const pending = (userCode) => {
    const row = h.get('SELECT * FROM device_codes WHERE user_code = ?', String(userCode ?? '').toUpperCase().trim());
    if (!row || row.status !== 'pending' || row.expires_at < now()) fail(404, 'expired', 'This code has expired or was already used. Start again from the extension.');
    return row;
  };

  function describe(userCode) {
    const r = pending(userCode);
    return { user_code: r.user_code, browser_name: r.browser_name, created_at: r.created_at, expires_at: r.expires_at, ip: r.ip };
  }

  function decide(user, userCode, approve, ip, ua) {
    const r = pending(userCode);
    h.run('UPDATE device_codes SET status = ?, user_id = ? WHERE id = ?', approve ? 'approved' : 'denied', user.id, r.id);
    const actor = { type: 'web', name: 'dashboard' };
    sec.record(user.id, { action: approve ? 'browser_linked' : 'browser_link_denied', ip, actor, target: r.browser_name, detail: { from_ip: r.ip }, ua });
    if (approve && user.alert_new_browser) {
      sec.alert(user, `A browser was linked to your TamperAgent account`, [
        { text: `"${r.browser_name}" was linked to your account, approved from ${ip}. The browser asked from ${r.ip}.` },
        { text: 'If this wasn\'t you, unlink it now; agents with your tokens can control a linked browser.' },
        { link: `${config.webUrl}/dashboard/security`, label: 'Review linked browsers' },
      ]).catch(() => {});
    }
    return { ok: true };
  }

  return { start, poll, describe, decide };
}
