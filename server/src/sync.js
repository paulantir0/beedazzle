// Changes follow the account: every browser signed in to it keeps the same ones. The extension posts
// what changed in it to /v1/mods/sync and gets back what changed elsewhere (docs/API.md, "Syncing
// changes"). The server's copy decides: a browser that edited the version the server has (`base`) wins
// whatever its clock says; two browsers that edited the same version apart are settled by the later
// time. Deleted changes leave a marker, so a browser that was off doesn't bring them back.
// Extensions before 0.12.0 send their whole list over the relay instead (fromRelay).
import { capture } from './analytics.js';
import { LIMITS } from './config.js';
import { fail, readJson, sendJson } from './http.js';
import { clip, now } from './util.js';

const ID = /^[A-Za-z0-9_-]{1,80}$/;
const stamp = (v) => (Number.isFinite(v) && v > 0 && v < 1e14 ? Math.round(v) : null);

// The site a change is about, from its first match pattern.
export function modDomain(matches) {
  const p = Array.isArray(matches) && matches[0] ? String(matches[0]) : '';
  if (p === '<all_urls>') return 'all sites';
  const m = /^[^:]+:\/\/(\*\.)?([^/]+)/.exec(p);
  return m ? m[2].replace(/^\*$/, 'all sites') : 'unknown';
}

// A change installed from the mod hub says where it came from; only these fields, in these shapes, are kept.
export function hubSource(src) {
  if (!src || typeof src !== 'object' || !/^rep_[A-Za-z0-9]{16}$/.test(String(src.repo_id ?? ''))) return null;
  const word = (v) => (/^[a-z0-9][a-z0-9-]{0,79}$/.test(String(v ?? '')) ? String(v) : null);
  const version = Number(src.version);
  const out = { repo_id: src.repo_id, handle: word(src.handle), slug: word(src.slug), version: Number.isInteger(version) && version > 0 ? version : null };
  if (/^[0-9a-f]{64}$/.test(String(src.sha ?? ''))) out.sha = src.sha;
  if (typeof src.url === 'string' && /^https?:\/\/[^\s]{1,400}$/.test(src.url)) out.url = src.url;
  if (src.edited) out.edited = true;
  if (src.removed) out.removed = typeof src.removed === 'string' ? clip(src.removed, 300) : true;
  return JSON.stringify(out);
}

// The part of it the website shows.
export const shownSource = (json) => {
  if (!json) return null;
  const { repo_id, handle, slug, version } = JSON.parse(json);
  return { repo_id, handle, slug, version };
};

// What a browser sent, in the shape that is kept, or why it can't be.
function clean(m, t) {
  if (!m || typeof m !== 'object' || typeof m.id !== 'string' || !ID.test(m.id)) return null;
  const matches = Array.isArray(m.matches) ? m.matches.filter((x) => typeof x === 'string' && x.length <= 2000).slice(0, 50) : [];
  if (!matches.length) return null;
  const css = String(m.css ?? ''), js = String(m.js ?? '');
  const updated = stamp(m.updatedAt) ?? stamp(m.createdAt) ?? t;
  return {
    id: m.id, matches, css, js, updated, created: stamp(m.createdAt) ?? updated, enabled: m.enabled !== false,
    name: clip(String(m.name || 'Untitled'), 120), description: clip(String(m.description ?? ''), 500),
    source: hubSource(m.source), featured: /^[a-z0-9-]{1,40}$/.test(String(m.featuredKey ?? '')) ? m.featuredKey : null,
    size: css.length + js.length,
  };
}

const toBrowser = (r) => ({
  id: r.id, name: r.name, description: r.description, matches: JSON.parse(r.matches), css: r.css, js: r.js, enabled: !!r.enabled,
  createdAt: r.created_at, updatedAt: r.updated_at, ...(r.source ? { source: JSON.parse(r.source) } : {}), ...(r.featured ? { featuredKey: r.featured } : {}),
});

export function createSync({ h, sec, tokens, limit }) {
  // `by`: { userId, tokenId, actor, ip }, the browser (or sign-in) a change came from.
  const rowOf = (by, id) => h.get('SELECT * FROM mods WHERE user_id = ? AND id = ?', by.userId, id);
  const markerOf = (by, id) => h.get('SELECT * FROM mods_deleted WHERE user_id = ? AND id = ?', by.userId, id);
  // Every save and delete moves the account's number on, so a browser can ask "anything since 41?".
  const next = (by) => h.get('UPDATE users SET mods_rev = mods_rev + 1 WHERE id = ? RETURNING mods_rev AS rev', by.userId).rev;

  function put(by, m) {
    const domain = modDomain(m.matches);
    h.run(`INSERT INTO mods (user_id, id, browser_id, domain, name, description, matches, css, js, enabled, created_at, updated_at, source, featured, rev)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT (user_id, id) DO UPDATE SET browser_id = excluded.browser_id, domain = excluded.domain, name = excluded.name,
             description = excluded.description, matches = excluded.matches, css = excluded.css, js = excluded.js, enabled = excluded.enabled,
             updated_at = excluded.updated_at, source = excluded.source, featured = excluded.featured, rev = excluded.rev`,
      by.userId, m.id, by.tokenId, domain, m.name, m.description, JSON.stringify(m.matches), m.css, m.js, m.enabled ? 1 : 0, m.created, m.updated, m.source, m.featured, next(by));
    h.run('DELETE FROM mods_deleted WHERE user_id = ? AND id = ?', by.userId, m.id);
    sec.record(by.userId, { action: 'mod_saved', ip: by.ip, actor: by.actor, target: domain, detail: { id: m.id, name: m.name, enabled: m.enabled } });
    capture(by.userId, 'mod_saved', { domain });
  }

  function remove(by, row, at) {
    h.run('DELETE FROM mods WHERE user_id = ? AND id = ?', by.userId, row.id);
    h.run(`INSERT INTO mods_deleted (user_id, id, browser_id, deleted_at, rev) VALUES (?, ?, ?, ?, ?)
           ON CONFLICT (user_id, id) DO UPDATE SET browser_id = excluded.browser_id, deleted_at = excluded.deleted_at, rev = excluded.rev`,
      by.userId, row.id, by.tokenId, at, next(by));
    sec.record(by.userId, { action: 'mod_deleted', ip: by.ip, actor: by.actor, target: row.domain, detail: { id: row.id, name: row.name } });
  }

  function exchange(by, body) {
    const t = now();
    const rev = () => h.get('SELECT mods_rev AS rev FROM users WHERE id = ?', by.userId).rev;
    // Another account was signed in here before: what it knew about that one doesn't count for this one.
    if (body.account && body.account !== by.userId) return { account: by.userId, reset: true };
    const known = Number.isInteger(body.rev) ? body.rev : null;
    const puts = Array.isArray(body.put) ? body.put.slice(0, LIMITS.syncMods) : [];
    const gone = body.deleted && typeof body.deleted === 'object' ? Object.entries(body.deleted).slice(0, LIMITS.syncMods) : [];
    if (!puts.length && !gone.length && !body.have) {
      const current = rev();
      return current === known ? { account: by.userId, rev: current, unchanged: true } : { account: by.userId, rev: known, changed: true };
    }
    const skipped = [];
    const room = puts.length ? h.get('SELECT COUNT(*) AS n, COALESCE(SUM(length(css) + length(js)), 0) AS size FROM mods WHERE user_id = ?', by.userId) : null;
    for (const raw of puts) {
      const m = clean(raw, t);
      if (!m) {
        skipped.push({ id: clip(String(raw?.id ?? ''), 80), reason: 'invalid' });
        continue;
      }
      const row = rowOf(by, m.id), marker = row ? null : markerOf(by, m.id);
      if (row) {
        if (row.updated_at === m.updated) continue;
        if (stamp(raw.base) !== row.updated_at && m.updated < row.updated_at) continue; // edited elsewhere later
      } else if (marker && !(known != null && marker.rev <= known) && m.updated <= marker.deleted_at) continue; // deleted elsewhere later
      const size = row ? row.css.length + row.js.length : 0;
      if (m.size > LIMITS.syncModBytes) skipped.push({ id: m.id, reason: 'too_large' });
      else if ((!row && room.n >= LIMITS.syncMods) || room.size - size + m.size > LIMITS.syncAccountBytes) skipped.push({ id: m.id, reason: 'full' });
      else {
        put(by, m);
        room.size += m.size - size;
        if (!row) room.n++;
      }
    }
    for (const [id, d] of gone) {
      const row = ID.test(id) ? rowOf(by, id) : null;
      const at = Math.max(stamp(d?.at) ?? t, 1);
      if (row && (stamp(d?.base) === row.updated_at || at > row.updated_at)) remove(by, row, at);
    }
    // Everything that differs from what the browser says it has, the oldest change first.
    const have = body.have && typeof body.have === 'object' ? body.have : {};
    const mods = [], seen = new Set();
    let size = 0, more = false;
    for (const r of h.all('SELECT id, updated_at, length(css) + length(js) AS size FROM mods WHERE user_id = ? ORDER BY rev', by.userId)) {
      seen.add(r.id);
      if (stamp(have[r.id]) === r.updated_at) continue;
      if (mods.length && size + r.size > LIMITS.syncReplyBytes) {
        more = true;
        continue;
      }
      size += r.size;
      mods.push(toBrowser(rowOf(by, r.id)));
    }
    const deleted = [], want = [];
    const refused = new Set(skipped.map((s) => s.id));
    for (const id of Object.keys(have).slice(0, 5000)) {
      if (seen.has(id) || refused.has(id) || !ID.test(id)) continue;
      (markerOf(by, id) ? deleted : want).push(id);
    }
    return { account: by.userId, rev: more ? null : rev(), mods, deleted, want, skipped, more };
  }

  async function handle(req, res, ip, ua) {
    if (!limit(`sync:${ip}`, 600, 60_000)) fail(429, 'rate_limited', 'Slow down.');
    const secret = /^bearer\s+(\S+)$/i.exec(String(req.headers.authorization ?? ''))?.[1] ?? '';
    // The extension's own sign-ins only: an agent's token changes pages through the tools its owner allowed.
    const who = /^bd_(browser|desktop)_/.test(secret) ? tokens.resolve(secret, ip, ua, 'mods_sync') : null;
    if (!who) return sendJson(res, 401, { error: 'Sign in again.', code: 'unauthorized' });
    if (!limit(`sync:${who.tokenId}`, 120, 60_000)) fail(429, 'rate_limited', 'Slow down.');
    const body = await readJson(req, LIMITS.syncMaxBodyBytes);
    return sendJson(res, 200, h.tx(() => exchange({ userId: who.userId, tokenId: who.tokenId, actor: who.actor, ip }, body)));
  }

  // An extension before 0.12.0, linked to the relay, sends every change it has whenever one changes, and
  // can't receive any. It speaks for the changes it saved itself, or has a later version of.
  function fromRelay(by, mods) {
    const t = now();
    const listed = new Set();
    h.tx(() => {
      for (const raw of mods.slice(0, LIMITS.syncMods)) {
        const m = clean(raw, t);
        if (!m) continue;
        listed.add(m.id);
        const row = rowOf(by, m.id), marker = row ? null : markerOf(by, m.id);
        const own = (row ?? marker)?.browser_id === by.tokenId;
        if (row ? row.updated_at === m.updated || (!own && m.updated < row.updated_at) : marker && !own && m.updated <= marker.deleted_at) continue;
        if (m.size > LIMITS.syncModBytes) continue;
        put(by, m);
      }
      for (const row of h.all('SELECT id, domain, name FROM mods WHERE user_id = ? AND browser_id = ?', by.userId, by.tokenId)) {
        if (!listed.has(row.id)) remove(by, row, t);
      }
    });
  }

  // Markers of deleted changes are kept long enough for a computer that was off to hear of them.
  const maintain = () => h.run('DELETE FROM mods_deleted WHERE deleted_at < ?', now() - LIMITS.syncDeletedDays * 86_400_000);

  return { handle, fromRelay, maintain };
}
