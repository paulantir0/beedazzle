// The mod hub: public mods as GitHub-style repos. A repo is a mod someone shared (for websites, or for
// desktop apps); each version is a full snapshot of its files, like a commit. Anyone can read public
// repos, their history and their code; signed-in people star, remix (a private copy), report and
// suggest changes (like pull requests) that the author accepts as a new version credited to them.
//
// Mounted twice with the same handlers (docs/API.md, "Mod hub"):
//   beedazzle.app/api/hub/*     the website (session cookie; main.js checks Origin on writes)
//   api.beedazzle.app/v1/hub/*  the extension and the app (open CORS, no cookies; an optional
//                               Bearer bd_desktop_ / bd_browser_ token for drafts, installs, the queue)
// plus read-only git at beedazzle.app/mods/<handle>/<slug>.git (hub-git.js).
//
// The server never runs mod code: files are stored and sent as text, and checked only for shape and size.
import { capture } from './analytics.js';
import { config } from './config.js';
import { layout, sendEmail } from './email.js';
import { fail, router, sendJson, readParams } from './http.js';
import { commitFor, commitMessage, repoObjects, serveGit } from './hub-git.js';
import { clip, newId, now, randomString, sha256 } from './util.js';

export const HUB = {
  fileBytes: 200_000, // one file
  versionBytes: 1_000_000, // all files of a version
  files: 30,
  pathDepth: 3,
  versionsPerRepo: 1000,
  reposPerUser: 200,
  openSuggestionsPerUser: 5, // per repo
  screenshotBytes: 512 * 1024,
  nameChars: 80,
  descriptionChars: 5000,
  messageChars: 200,
  bodyChars: 5000,
  draftMinutes: 60,
  queueHours: 24,
  pageSize: 24,
};

const SITE_FILES = new Set(['mod.json', 'style.css', 'script.js', 'README.md']);
const PATH_RE = /^[A-Za-z0-9_-][A-Za-z0-9._-]{0,63}(\/[A-Za-z0-9_-][A-Za-z0-9._-]{0,63}){0,2}$/;
export const HANDLE_RE = /^[a-z0-9](?:[a-z0-9-]{1,30}[a-z0-9])$/;
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,59}$/;
const APP_RE = /^[a-z0-9][a-z0-9-]{0,79}$/;
const LICENSES = ['MIT', 'Apache-2.0', 'GPL-3.0', 'CC0-1.0', 'All rights reserved'];
const REPORT_REASONS = ['malicious', 'steals_data', 'spam', 'copied', 'other'];
const RESERVED = new Set(('about admin administrator api app apps bee beedazzle dashboard docs download git help login logout mail me '
  + 'mod moderator mods new null official privacy root security settings signin signout sites staff support system team u '
  + 'undefined user users www').split(' '));

// sha256 hex of a version's files: the pin an install checks (clients compute the same).
export const filesSha = (files) => sha256(JSON.stringify(Object.keys(files).sort().map((p) => [p, files[p]])));

const json = (s, fallback) => {
  try {
    return JSON.parse(s);
  } catch {
    return fallback;
  }
};

// ---------- validation ----------

const text = (v, max, field, { required = false } = {}) => {
  const s = typeof v === 'string' ? v.replace(/\r\n/g, '\n').replace(/\0/g, '').trim() : '';
  if (required && !s) fail(400, 'missing', `${field} is required.`);
  if (s.length > max) fail(400, 'too_long', `${field} is longer than ${max} characters.`);
  return s;
};

// Chrome match patterns a site mod may use: <all_urls>, or scheme *, http or https; host *, *.domain
// or a domain; a path from /.
const MATCH_RE = /^(\*|https?):\/\/(\*|(?:\*\.)?[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*(?::\d{1,5})?)(\/[^\s]*)$/;
export function cleanMatches(list) {
  if (!Array.isArray(list) || !list.length) fail(400, 'bad_matches', 'Say which sites it runs on (at least one pattern, like https://example.com/*).');
  if (list.length > 20) fail(400, 'bad_matches', 'Up to 20 site patterns.');
  const out = [...new Set(list.map((m) => String(m ?? '').trim()))];
  for (const m of out) {
    if (m.length > 300 || (m !== '<all_urls>' && !MATCH_RE.test(m))) fail(400, 'bad_matches', `"${clip(m, 80)}" isn't a site pattern like https://example.com/*.`);
  }
  return out;
}

// The domains a list of patterns runs on, for cards and the site filter.
export function sitesOf(matches) {
  const out = [];
  for (const m of matches) {
    const host = m === '<all_urls>' ? '*' : (MATCH_RE.exec(m)?.[2] ?? '').replace(/:\d+$/, '');
    const site = host === '*' ? 'all sites' : host.replace(/^\*\./, '').replace(/^www\./, '').toLowerCase();
    if (site && !out.includes(site)) out.push(site);
  }
  return out;
}

const cleanApp = (v) => {
  const app = String(v ?? '').trim().toLowerCase();
  if (!APP_RE.test(app)) fail(400, 'bad_app', 'The app key is lowercase letters, numbers and dashes, like "spotify".');
  return app;
};

export function cleanFiles(files, kind) {
  if (!files || typeof files !== 'object' || Array.isArray(files)) fail(400, 'bad_files', 'Files must be an object of file name to text.');
  const entries = Object.entries(files);
  if (entries.length > HUB.files) fail(400, 'too_many_files', `Up to ${HUB.files} files.`);
  const out = {};
  let total = 0;
  for (const [path, content] of entries) {
    if (!PATH_RE.test(path)) fail(400, 'bad_path', `"${clip(path, 80)}" isn't an allowed file name (letters, numbers, . _ - and up to two folders).`);
    if (kind === 'site' && !SITE_FILES.has(path)) fail(400, 'bad_path', 'Site mods have only mod.json, style.css, script.js and README.md.');
    if (typeof content !== 'string') fail(400, 'bad_files', `${path} must be text.`);
    if (content.includes('\0')) fail(400, 'bad_files', `${path} must be text, not a binary file.`);
    const bytes = Buffer.byteLength(content);
    if (bytes > HUB.fileBytes) fail(413, 'too_large', `${path} is over ${HUB.fileBytes / 1000} KB.`);
    total += bytes;
    if (!content.trim() && path !== 'mod.json') continue; // an emptied file is a removed file
    out[path] = content.replace(/\r\n/g, '\n');
  }
  if (total > HUB.versionBytes) fail(413, 'too_large', `All files together are over ${HUB.versionBytes / 1_000_000} MB.`);
  for (const p of Object.keys(out)) {
    if (Object.keys(out).some((q) => q.startsWith(`${p}/`))) fail(400, 'bad_path', `"${p}" is both a file and a folder.`);
  }
  return Object.fromEntries(Object.keys(out).sort().map((p) => [p, out[p]]));
}

// mod.json: what kind of mod it is and where it runs. Required in every version.
export function readManifest(files, kind) {
  if (!files['mod.json']) fail(400, 'bad_manifest', 'mod.json is missing.');
  const m = json(files['mod.json'], null);
  if (!m || typeof m !== 'object' || Array.isArray(m)) fail(400, 'bad_manifest', 'mod.json isn\'t valid JSON.');
  if (m.kind !== kind) fail(400, 'bad_manifest', `mod.json must say "kind": "${kind}".`);
  if (kind === 'site') return { matches: cleanMatches(m.matches), app: null, app_name: null };
  const app = cleanApp(m.app);
  return { matches: [], app, app_name: clip(String(m.app_name ?? '').trim(), 60) || app };
}

const manifestText = ({ kind, name, matches, app, app_name, license }) => `${JSON.stringify(
  kind === 'site' ? { kind, name, matches, license } : { kind, name, app, app_name, license }, null, 2)}\n`;

const runsCode = (files) => Object.entries(files).some(([p, c]) => /\.m?js$/.test(p) && c.trim());

// Plain text for cards and search, from markdown.
export function summarize(md) {
  const body = String(md).replace(/^#{1,6}\s.*$/gm, ' ');
  const s = (body.trim() ? body : String(md))
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]*>/g, ' ')
    .replace(/^[#>\-*+\s]+|[*_`~#>|]/gm, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return s.length > 160 ? `${s.slice(0, 157).trimEnd()}…` : s;
}

const slugify = (s) => String(s).toLowerCase().normalize('NFKD').replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50).replace(/-+$/, '') || 'mod';

const changedPaths = (a, b) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((p) => a[p] !== b[p]).sort();

// A screenshot: a data: URL of a PNG, JPEG or WebP, checked by its first bytes. Never SVG.
function readImage(dataUrl) {
  const m = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl ?? ''));
  if (!m) fail(400, 'bad_image', 'The screenshot must be a PNG, JPEG or WebP image.');
  const data = Buffer.from(m[2], 'base64');
  if (data.length > HUB.screenshotBytes) fail(413, 'too_large', `The screenshot is over ${HUB.screenshotBytes / 1024} KB.`);
  const magic = {
    'image/png': data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
    'image/jpeg': data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff,
    'image/webp': data.subarray(0, 4).toString('latin1') === 'RIFF' && data.subarray(8, 12).toString('latin1') === 'WEBP',
  };
  if (!magic[m[1]]) fail(400, 'bad_image', 'That file isn\'t the image it says it is.');
  return { mime: m[1], data };
}
const EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };

export function createHub({ h, sec, tokens, limit }) {
  // The admin is one account, picked by the hash of its id like the private traffic view (or its own).
  const adminHash = () => process.env.BD_HUB_ADMIN_SHA256 || config.trafficReader;
  const isAdmin = (user) => Boolean(user?.id && adminHash() && sha256(user.id) === adminHash());
  const throttle = (key, max, ms, what) => {
    if (!limit(key, max, ms)) fail(429, 'rate_limited', `Too many ${what}. Try again later.`);
  };

  // ---------- handles ----------

  // Every account gets a handle the first time it needs one, made from its email's local part and
  // made unique. The email itself is never shown anywhere in the hub.
  function handleOf(user) {
    if (user.handle) return user.handle;
    const row = h.get('SELECT handle FROM users WHERE id = ?', user.id);
    if (row?.handle) return (user.handle = row.handle);
    let base = String(user.email ?? '').split('@')[0].toLowerCase().replace(/\+.*$/, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24).replace(/-+$/, '');
    if (base.length < 3) base = base ? `${base}-bee` : 'bee';
    if (RESERVED.has(base)) base = `${base}-bee`;
    for (let i = 1; i < 60; i++) {
      const handle = i === 1 ? base : i < 50 ? `${base}-${i}` : `${base}-${randomString(4).toLowerCase()}`;
      if (!HANDLE_RE.test(handle) || h.get('SELECT 1 FROM users WHERE handle = ?', handle)) continue;
      try {
        h.run('UPDATE users SET handle = ? WHERE id = ? AND handle IS NULL', handle, user.id);
      } catch {
        continue; // taken a moment ago
      }
      return (user.handle = h.get('SELECT handle FROM users WHERE id = ?', user.id).handle);
    }
    fail(500, 'server_error', 'Could not pick a public name. Try again.');
  }

  function setHandle(user, wanted, ip, ua) {
    const handle = String(wanted ?? '').trim().toLowerCase();
    if (!HANDLE_RE.test(handle)) fail(400, 'bad_handle', 'Use 3 to 32 lowercase letters, numbers and dashes, starting and ending with a letter or number.');
    if (RESERVED.has(handle)) fail(409, 'handle_taken', 'That name is reserved. Pick another.');
    const current = handleOf(user);
    if (handle === current) return { handle };
    throttle(`hub:handle:${user.id}`, 5, 86_400_000, 'name changes today');
    if (h.get('SELECT 1 FROM users WHERE handle = ?', handle)) fail(409, 'handle_taken', 'Someone already has that name. Pick another.');
    try {
      h.run('UPDATE users SET handle = ?, handle_changed_at = ? WHERE id = ?', handle, now(), user.id);
    } catch {
      fail(409, 'handle_taken', 'Someone already has that name. Pick another.');
    }
    user.handle = handle;
    sec.record(user.id, { action: 'hub_handle', ip, actor: { type: 'web', name: 'dashboard' }, detail: { from: current, to: handle }, ua });
    capture(user.id, 'handle_changed');
    return { handle };
  }

  // ---------- reading ----------

  const REPO_SQL = 'SELECT r.*, u.handle AS owner_handle FROM hub_repos r JOIN users u ON u.id = r.user_id';

  function card(r, { full = false, owner = false } = {}) {
    const url = `${config.webUrl}/mods/${r.owner_handle}/${r.slug}`;
    return {
      id: r.id, handle: r.owner_handle, slug: r.slug, url, clone_url: `${url}.git`, kind: r.kind, name: r.name, summary: r.summary,
      ...(full ? { description: r.description } : {}),
      sites: json(r.sites, []), matches: json(r.matches, []), app: r.app, app_name: r.app_name, license: r.license,
      runs_code: !!r.runs_code, head: r.head, sha: r.head_sha, stars: r.stars, installs: r.installs, remixes: r.remixes,
      open_suggestions: r.open_suggestions,
      screenshot: r.screenshot ? `${config.webUrl}/api/hub/media/${r.screenshot}` : null,
      visibility: r.visibility, remixed_from: json(r.remixed_label, null),
      ...(owner || r.removed_at ? { removed: r.removed_at ? { at: r.removed_at, reason: r.removed_reason ?? '' } : null } : {}),
      created_at: r.created_at, updated_at: r.updated_at,
    };
  }

  const versionOut = (v, withFiles = false) => ({
    n: v.n, message: v.message, sha: v.sha, commit: v.commit_sha, author: { handle: v.author_handle },
    accepted_by: v.suggestion ? { handle: v.committer_handle } : null, suggestion: v.suggestion,
    changed: json(v.changed, []), created_at: v.created_at, ...(withFiles ? { files: json(v.files, {}) } : {}),
  });

  // The repo at /mods/:handle/:slug as this viewer may see it: public ones for everyone, private and
  // taken-down ones only for their owner (and the admin). Anything else is "not found".
  function findRepo(handle, slug, user) {
    const r = h.get(`${REPO_SQL} WHERE u.handle = ? AND r.slug = ?`, String(handle).toLowerCase(), String(slug).toLowerCase());
    const mine = !!(r && user && r.user_id === user.id);
    if (!r || (!mine && !isAdmin(user) && (r.visibility !== 'public' || r.removed_at || !r.head))) fail(404, 'not_found', 'No such mod. It may have been made private or deleted.');
    return { r, mine };
  }
  const ownRepo = (handle, slug, user) => {
    const found = findRepo(handle, slug, user);
    if (!found.mine) fail(403, 'not_yours', 'Only its author can do that.');
    return found.r;
  };
  const versionRow = (repoId, n) => h.get('SELECT * FROM hub_versions WHERE repo_id = ? AND n = ?', repoId, n);
  const headFiles = (r) => json(versionRow(r.id, r.head)?.files, {});

  function list(q, user) {
    // Older extension clients omit kind and can only install site mods.
    // Mixed browsing is opt-in, with one ranking and cursor across both kinds.
    const kind = q.get('kind');
    const where = ["r.visibility = 'public'", 'r.removed_at IS NULL', 'r.head > 0'];
    const args = [];
    if (kind !== 'all') {
      where.push('r.kind = ?');
      args.push(kind === 'app' ? 'app' : 'site');
    }
    const app = q.get('app');
    if (app) {
      where.push('r.app = ?');
      args.push(String(app).toLowerCase());
    }
    const site = String(q.get('site') ?? '').trim().toLowerCase().replace(/^www\./, '');
    if (site) {
      where.push("EXISTS (SELECT 1 FROM json_each(r.sites) WHERE json_each.value = ? OR json_each.value LIKE '%.' || ?)");
      args.push(site, site);
    }
    const words = String(q.get('q') ?? '').trim().slice(0, 100).split(/\s+/).filter(Boolean).slice(0, 6);
    for (const w of words) {
      const like = `%${w.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      where.push("(r.name LIKE ? ESCAPE '\\' OR r.summary LIKE ? ESCAPE '\\' OR u.handle LIKE ? ESCAPE '\\' OR r.sites LIKE ? ESCAPE '\\' OR IFNULL(r.app_name, '') LIKE ? ESCAPE '\\')");
      args.push(like, like, like, like, like);
    }
    const order = { new: 'r.created_at DESC', stars: 'r.stars DESC, r.installs DESC' }[q.get('sort')] ?? '(r.installs + 5 * r.stars + 3 * r.remixes) DESC, r.updated_at DESC';
    const offset = Math.min(Math.max(Number.parseInt(q.get('cursor') ?? '0', 10) || 0, 0), 10_000);
    const rows = h.all(`${REPO_SQL} WHERE ${where.join(' AND ')} ORDER BY ${order}, r.id LIMIT ? OFFSET ?`, ...args, HUB.pageSize + 1, offset);
    return { mods: rows.slice(0, HUB.pageSize).map((r) => card(r, { owner: r.user_id === user?.id })), next: rows.length > HUB.pageSize ? String(offset + HUB.pageSize) : null };
  }

  // ---------- writing ----------

  function setScreenshot(repoId, dataUrl) {
    if (dataUrl === undefined) return undefined;
    h.run('DELETE FROM hub_media WHERE repo_id = ?', repoId);
    if (dataUrl === null || dataUrl === '') return null;
    const img = readImage(dataUrl);
    const name = `${sha256(img.data).slice(0, 32)}.${EXT[img.mime]}`;
    h.run('INSERT OR REPLACE INTO hub_media (sha, repo_id, mime, data, created_at) VALUES (?, ?, ?, ?, ?)', name, repoId, img.mime, img.data, now());
    return name;
  }

  // Writes version head+1 of a repo (inside a transaction). Files are already clean.
  function addVersion(r, { files, message, author, committer, suggestion = null }) {
    const manifest = readManifest(files, r.kind);
    const prev = r.head ? versionRow(r.id, r.head) : null;
    const prevFiles = json(prev?.files, {});
    const sha = filesSha(files);
    if (prev && prev.sha === sha) fail(400, 'no_changes', 'Nothing changed since the last version.');
    if (r.head >= HUB.versionsPerRepo) fail(400, 'too_many_versions', `A mod can have up to ${HUB.versionsPerRepo} versions.`);
    const n = r.head + 1;
    const at = Math.max(now(), (prev?.created_at ?? 0) + 1);
    const msg = clip(message || (n === 1 ? 'First version' : `Version ${n}`), HUB.messageChars);
    const commit = commitFor({
      files, parent: prev?.commit_sha ?? null, author: author.handle, committer: committer.handle, at,
      message: commitMessage({ message: msg, suggestion, author: author.handle, committer: committer.handle }),
    }).id;
    h.run(`INSERT INTO hub_versions (repo_id, n, message, files, sha, commit_sha, author_id, author_handle, committer_handle, suggestion, changed, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      r.id, n, msg, JSON.stringify(files), sha, commit, author.id ?? null, author.handle, committer.handle, suggestion,
      JSON.stringify(changedPaths(prevFiles, files)), at);
    h.run('UPDATE hub_repos SET head = ?, head_sha = ?, matches = ?, sites = ?, app = ?, app_name = ?, runs_code = ?, updated_at = ? WHERE id = ?',
      n, sha, JSON.stringify(manifest.matches), JSON.stringify(sitesOf(manifest.matches)), manifest.app, manifest.app_name, runsCode(files) ? 1 : 0, at, r.id);
    return versionRow(r.id, n);
  }

  const reload = (id) => h.get(`${REPO_SQL} WHERE r.id = ?`, id);

  function uniqueSlug(userId, wanted) {
    const base = slugify(wanted);
    for (let i = 1; i < 1000; i++) {
      const slug = i === 1 ? base : `${base}-${i}`;
      if (!h.get('SELECT 1 FROM hub_repos WHERE user_id = ? AND slug = ?', userId, slug)) return slug;
    }
    return `${base}-${randomString(6).toLowerCase()}`;
  }

  function openDraft(id, user, { forPublish = false } = {}) {
    const d = h.get('SELECT * FROM hub_drafts WHERE id = ?', String(id ?? ''));
    if (!d || (d.user_id && d.user_id !== user.id)) fail(404, 'not_found', 'That draft doesn\'t exist or was made for another account.');
    if (d.expires_at < now()) fail(410, 'expired', 'That draft expired. Share it again from BeeDazzle.');
    if (forPublish && d.status !== 'open') fail(409, 'draft_used', 'That draft was already published.');
    return d;
  }
  const useDraft = (id, user, repoId, n) => {
    if (!id) return;
    openDraft(id, user, { forPublish: true });
    h.run("UPDATE hub_drafts SET status = 'published', repo_id = ?, version = ?, user_id = ? WHERE id = ?", repoId, n, user.id, id);
  };

  function publish(user, b, ip, ua) {
    const kind = b.kind === 'app' ? 'app' : b.kind === 'site' ? 'site' : fail(400, 'bad_kind', 'Kind must be "site" or "app".');
    const name = text(b.name, HUB.nameChars, 'A name', { required: true });
    const description = text(b.description, HUB.descriptionChars, 'The description');
    const license = LICENSES.includes(b.license) ? b.license : b.license == null ? 'MIT' : fail(400, 'bad_license', `License must be one of ${LICENSES.join(', ')}.`);
    const where = kind === 'site' ? { matches: cleanMatches(b.matches), app: null, app_name: null } : { matches: [], app: cleanApp(b.app), app_name: clip(text(b.app_name, 60, 'The app name'), 60) || null };
    const files = cleanFiles({ ...(b.files ?? {}), 'mod.json': manifestText({ kind, name, license, ...where, app_name: where.app_name ?? where.app }) }, kind);
    if (Object.keys(files).length < 2) fail(400, 'empty', 'There is no code to share yet.');
    const handle = handleOf(user);
    const count = h.get('SELECT COUNT(*) AS n FROM hub_repos WHERE user_id = ?', user.id).n;
    if (count >= HUB.reposPerUser) fail(400, 'too_many_mods', `You can share up to ${HUB.reposPerUser} mods.`);
    if (b.draft) openDraft(b.draft, user, { forPublish: true });
    throttle(`hub:publish:${user.id}`, 10, 3600_000, 'new mods this hour');
    const id = newId('rep');
    const t = now();
    const r = h.tx(() => {
      h.run(`INSERT INTO hub_repos (id, user_id, slug, kind, name, description, summary, license, visibility, source_id, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        id, user.id, uniqueSlug(user.id, b.slug || name), kind, name, description, summarize(description), license,
        b.visibility === 'private' ? 'private' : 'public', b.source_id ? clip(String(b.source_id), 120) : null, t, t);
      const shot = setScreenshot(id, b.screenshot || undefined);
      if (shot) h.run('UPDATE hub_repos SET screenshot = ? WHERE id = ?', shot, id);
      addVersion(reload(id), { files, message: text(b.message, HUB.messageChars, 'The message') || 'First version', author: { id: user.id, handle }, committer: { handle } });
      useDraft(b.draft, user, id, 1);
      return reload(id);
    });
    sec.record(user.id, { action: 'hub_published', ip, actor: { type: 'web', name: 'dashboard' }, target: `${handle}/${r.slug}`, detail: { kind, name }, ua });
    capture(user.id, 'mod_published', { target: kind, runs_code: !!r.runs_code, from: b.draft ? 'draft' : b.source_id ? 'dashboard' : 'scratch', public: r.visibility === 'public' });
    return { repo: card(r, { full: true, owner: true }) };
  }

  function newVersion(user, r, b, ip, ua) {
    throttle(`hub:version:${user.id}`, 60, 3600_000, 'new versions this hour');
    if (Number(b.base) !== r.head) fail(409, 'stale', `This mod is at version ${r.head} now. Reload to see it, then try again.`);
    const files = cleanFiles(b.files, r.kind);
    const handle = handleOf(user);
    const v = h.tx(() => {
      const out = addVersion(r, { files, message: text(b.message, HUB.messageChars, 'The message', { required: true }), author: { id: user.id, handle }, committer: { handle } });
      if (b.source_id) h.run('UPDATE hub_repos SET source_id = ? WHERE id = ?', clip(String(b.source_id), 120), r.id);
      useDraft(b.draft, user, r.id, out.n);
      return out;
    });
    sec.record(user.id, { action: 'hub_version', ip, actor: { type: 'web', name: 'dashboard' }, target: `${handle}/${r.slug}`, detail: { version: v.n }, ua });
    capture(user.id, 'mod_version_published', { target: r.kind, version: v.n, from: b.draft ? 'draft' : 'website' });
    return { version: versionOut(v, true), repo: card(reload(r.id), { full: true, owner: true }) };
  }

  const suggestionOut = (s, { files = false, baseFiles = null } = {}) => ({
    n: s.n, title: s.title, body: s.body, author: { handle: s.author_handle }, status: s.status, base: s.base,
    accepted_version: s.accepted_version, changed: json(s.changed, []), comments: s.comments, created_at: s.created_at, updated_at: s.updated_at,
    ...(files ? { files: json(s.files, {}), base_files: baseFiles ?? {} } : {}),
  });
  const countOpen = (repoId) => h.run("UPDATE hub_repos SET open_suggestions = (SELECT COUNT(*) FROM hub_suggestions WHERE repo_id = ? AND status = 'open') WHERE id = ?", repoId, repoId);
  const suggestionRow = (r, n) => h.get('SELECT * FROM hub_suggestions WHERE repo_id = ? AND n = ?', r.id, Number(n)) ?? fail(404, 'not_found', 'No such suggestion.');

  // Accepting: the suggestion's files on top of the version it was made from. When the mod moved on
  // since, each file is taken from whichever side changed it; both changing one file is a conflict.
  function merge(base, head, sug) {
    const out = {};
    const conflicts = [];
    for (const p of new Set([...Object.keys(base), ...Object.keys(head), ...Object.keys(sug)])) {
      const [b, hd, s] = [base[p], head[p], sug[p]];
      const pick = s === b ? hd : hd === b || hd === s ? s : (conflicts.push(p), hd);
      if (pick !== undefined) out[p] = pick;
    }
    return { files: Object.fromEntries(Object.keys(out).sort().map((p) => [p, out[p]])), conflicts };
  }

  function addInstall(r, user, version, via) {
    const n = Number(version);
    if (!Number.isInteger(n) || n < 1 || n > r.head) fail(400, 'bad_version', 'No such version.');
    throttle(`hub:install:${user.id}`, 120, 3600_000, 'installs');
    const t = now();
    h.run(`INSERT INTO hub_installs (repo_id, user_id, version, created_at, updated_at) VALUES (?, ?, ?, ?, ?)
           ON CONFLICT (repo_id, user_id) DO UPDATE SET version = excluded.version, updated_at = excluded.updated_at`, r.id, user.id, n, t, t);
    h.run('UPDATE hub_repos SET installs = (SELECT COUNT(*) FROM hub_installs WHERE repo_id = ?) WHERE id = ?', r.id, r.id);
    capture(user.id, 'mod_installed', { target: r.kind, version: n, latest: n === r.head, own: r.user_id === user.id, via });
    return { installs: h.get('SELECT installs FROM hub_repos WHERE id = ?', r.id).installs };
  }

  let adminUser = null; // looked up once per hash: the account whose id hashes to it
  function adminEmail() {
    const hash = adminHash();
    if (!hash) return null;
    if (adminUser?.hash !== hash) adminUser = { hash, email: h.all('SELECT id, email FROM users').find((u) => sha256(u.id) === hash)?.email ?? null };
    return adminUser.email;
  }

  // ---------- routes ----------
  // Handlers get ctx = { ip, ua, params, body, url, user (cookie or token account, or null), via: 'web' | 'app' }.
  const routes = [];
  const route = (method, path, handler, { app = false, web = true } = {}) => routes.push({ method, path, handler, app, web });
  const signedIn = (ctx) => ctx.user ?? fail(401, 'signed_out', 'Sign in first.');
  const actor = (ctx) => ctx.actor ?? { type: 'web', name: 'dashboard' };
  const P = '/mods/:handle/:slug';

  route('GET', '/mods', (ctx) => {
    throttle(`hub:read:${ctx.ip}`, 1200, 300_000, 'requests');
    return list(ctx.url.searchParams, ctx.user);
  }, { app: true });

  route('GET', P, (ctx) => {
    const { r, mine } = findRepo(ctx.params.handle, ctx.params.slug, ctx.user);
    const starred = !!(ctx.user && h.get('SELECT 1 FROM hub_stars WHERE repo_id = ? AND user_id = ?', r.id, ctx.user.id));
    return {
      repo: card(r, { full: true, owner: mine }),
      version: versionOut(versionRow(r.id, r.head), true),
      viewer: { signed_in: !!ctx.user, owner: mine, starred, handle: ctx.user ? handleOf(ctx.user) : null, admin: isAdmin(ctx.user) },
    };
  }, { app: true });

  route('GET', `${P}/versions`, (ctx) => {
    const { r } = findRepo(ctx.params.handle, ctx.params.slug, ctx.user);
    return { versions: h.all('SELECT n, message, sha, commit_sha, author_handle, committer_handle, suggestion, changed, created_at FROM hub_versions WHERE repo_id = ? ORDER BY n DESC', r.id).map((v) => versionOut(v)) };
  }, { app: true });

  route('GET', `${P}/versions/:n`, (ctx) => {
    const { r } = findRepo(ctx.params.handle, ctx.params.slug, ctx.user);
    const v = versionRow(r.id, Number(ctx.params.n)) ?? fail(404, 'not_found', 'No such version.');
    return { version: versionOut(v, true) };
  }, { app: true });

  // One file as plain text (the code viewer's "Raw"). Sandboxed, so a browser never runs it.
  route('GET', `${P}/raw/:n/:path`, (ctx) => {
    const { r } = findRepo(ctx.params.handle, ctx.params.slug, ctx.user);
    const v = versionRow(r.id, Number(ctx.params.n)) ?? fail(404, 'not_found', 'No such version.');
    const body = json(v.files, {})[ctx.params.path];
    if (body === undefined) fail(404, 'not_found', 'No such file in that version.');
    ctx.res.writeHead(200, {
      'content-type': 'text/plain; charset=utf-8', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; sandbox",
      'cache-control': r.visibility === 'public' ? 'public, max-age=3600' : 'private, no-store', 'access-control-allow-origin': '*',
    });
    ctx.res.end(body);
  }, { app: true });

  route('GET', '/media/:name', (ctx) => {
    const m = h.get('SELECT m.mime, m.data, r.user_id, r.visibility, r.removed_at FROM hub_media m JOIN hub_repos r ON r.id = m.repo_id WHERE m.sha = ?', ctx.params.name);
    if (!m || ((m.visibility !== 'public' || m.removed_at) && m.user_id !== ctx.user?.id)) fail(404, 'not_found', 'Not found.');
    ctx.res.writeHead(200, {
      'content-type': m.mime, 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; sandbox",
      'cache-control': m.visibility === 'public' ? 'public, max-age=31536000, immutable' : 'private, no-store',
    });
    ctx.res.end(Buffer.from(m.data));
  }, { app: true });

  route('GET', '/users/:handle', (ctx) => {
    const u = h.get('SELECT id, handle, created_at FROM users WHERE handle = ?', String(ctx.params.handle).toLowerCase());
    const me = !!(u && ctx.user?.id === u.id);
    const rows = u ? h.all(`${REPO_SQL} WHERE r.user_id = ? ${me ? '' : "AND r.visibility = 'public' AND r.removed_at IS NULL AND r.head > 0"} ORDER BY r.updated_at DESC`, u.id) : [];
    // A profile exists for others once it has something public: a handle alone says nothing.
    if (!u || (!me && !rows.length)) fail(404, 'not_found', 'No one here has shared a mod yet.');
    return { user: { handle: u.handle, joined_at: u.created_at }, mods: rows.map((r) => card(r, { owner: me })) };
  }, { app: true });

  // Update checks by repo id (handles and slugs can change): for the extension and the app.
  route('GET', '/check', (ctx) => {
    throttle(`hub:read:${ctx.ip}`, 1200, 300_000, 'requests');
    const ids = String(ctx.url.searchParams.get('ids') ?? '').split(',').map((s) => s.trim()).filter((s) => /^rep_[A-Za-z0-9]{16}$/.test(s)).slice(0, 200);
    const mods = {};
    for (const id of ids) {
      const r = h.get(`${REPO_SQL} WHERE r.id = ?`, id);
      if (r?.removed_at) mods[id] = { handle: r.owner_handle, slug: r.slug, status: 'removed', reason: r.removed_reason ?? '' };
      else if (!r || r.visibility !== 'public' || !r.head) mods[id] = { status: 'unavailable' };
      else mods[id] = { handle: r.owner_handle, slug: r.slug, url: `${config.webUrl}/mods/${r.owner_handle}/${r.slug}`, head: r.head, sha: r.head_sha, status: 'public' };
    }
    return { mods };
  }, { app: true });

  // ---- the signed-in account ----
  route('GET', '/me', (ctx) => {
    const user = signedIn(ctx);
    return { handle: handleOf(user), mods: h.all(`${REPO_SQL} WHERE r.user_id = ? ORDER BY r.updated_at DESC`, user.id).map((r) => card(r, { owner: true })) };
  });
  route('PATCH', '/me', (ctx) => setHandle(signedIn(ctx), ctx.body.handle, ctx.ip, ctx.ua));
  route('GET', '/me/source/:id', (ctx) => {
    const user = signedIn(ctx);
    const r = h.get(`${REPO_SQL} WHERE r.user_id = ? AND r.source_id = ? ORDER BY r.updated_at DESC LIMIT 1`, user.id, ctx.params.id);
    return { repo: r ? card(r, { full: true, owner: true }) : null };
  });

  // ---- publishing ----
  route('POST', '/mods', (ctx) => publish(signedIn(ctx), ctx.body, ctx.ip, ctx.ua));

  route('PATCH', P, (ctx) => {
    const user = signedIn(ctx);
    const r = ownRepo(ctx.params.handle, ctx.params.slug, user);
    const b = ctx.body;
    const sets = [];
    const args = [];
    if (b.name !== undefined) sets.push('name = ?'), args.push(text(b.name, HUB.nameChars, 'A name', { required: true }));
    if (b.description !== undefined) {
      const d = text(b.description, HUB.descriptionChars, 'The description');
      sets.push('description = ?', 'summary = ?');
      args.push(d, summarize(d));
    }
    if (b.license !== undefined) sets.push('license = ?'), args.push(LICENSES.includes(b.license) ? b.license : fail(400, 'bad_license', `License must be one of ${LICENSES.join(', ')}.`));
    if (b.visibility !== undefined) {
      if (!['public', 'private'].includes(b.visibility)) fail(400, 'bad_visibility', 'Visibility is "public" or "private".');
      if (b.visibility === 'public' && r.removed_at) fail(403, 'removed', 'BeeDazzle took this mod down, so it can\'t be made public.');
      sets.push('visibility = ?');
      args.push(b.visibility);
    }
    h.tx(() => {
      const shot = setScreenshot(r.id, b.screenshot);
      if (shot !== undefined) sets.push('screenshot = ?'), args.push(shot);
      if (sets.length) h.run(`UPDATE hub_repos SET ${sets.join(', ')}, updated_at = ? WHERE id = ?`, ...args, now(), r.id);
    });
    if (b.visibility !== undefined && b.visibility !== r.visibility) {
      sec.record(user.id, { action: 'hub_visibility', ip: ctx.ip, actor: actor(ctx), target: `${r.owner_handle}/${r.slug}`, detail: { visibility: b.visibility }, ua: ctx.ua });
    }
    return { repo: card(reload(r.id), { full: true, owner: true }) };
  });

  route('DELETE', P, (ctx) => {
    const user = signedIn(ctx);
    const r = ownRepo(ctx.params.handle, ctx.params.slug, user);
    if (String(ctx.body.confirm ?? '').trim().toLowerCase() !== r.slug) fail(400, 'confirm_slug', `Type ${r.slug} to confirm.`);
    h.tx(() => {
      h.run('DELETE FROM hub_repos WHERE id = ?', r.id);
      if (r.remixed_from) h.run('UPDATE hub_repos SET remixes = MAX(remixes - 1, 0) WHERE id = ?', r.remixed_from);
    });
    sec.record(user.id, { action: 'hub_deleted', ip: ctx.ip, actor: actor(ctx), target: `${r.owner_handle}/${r.slug}`, ua: ctx.ua });
    return { ok: true };
  });

  route('POST', `${P}/versions`, (ctx) => {
    const user = signedIn(ctx);
    return newVersion(user, ownRepo(ctx.params.handle, ctx.params.slug, user), ctx.body, ctx.ip, ctx.ua);
  });

  // ---- suggestions (pull requests) ----
  route('GET', `${P}/suggestions`, (ctx) => {
    const { r } = findRepo(ctx.params.handle, ctx.params.slug, ctx.user);
    const status = ctx.url.searchParams.get('status') ?? 'open';
    const rows = status === 'all'
      ? h.all('SELECT * FROM hub_suggestions WHERE repo_id = ? ORDER BY n DESC', r.id)
      : status === 'closed'
        ? h.all("SELECT * FROM hub_suggestions WHERE repo_id = ? AND status != 'open' ORDER BY updated_at DESC", r.id)
        : h.all('SELECT * FROM hub_suggestions WHERE repo_id = ? AND status = ? ORDER BY n DESC', r.id, ['open', 'accepted'].includes(status) ? status : 'open');
    return { suggestions: rows.map((s) => suggestionOut(s)) };
  }, { app: true });

  route('GET', `${P}/suggestions/:n`, (ctx) => {
    const { r } = findRepo(ctx.params.handle, ctx.params.slug, ctx.user);
    const s = suggestionRow(r, ctx.params.n);
    return {
      suggestion: suggestionOut(s, { files: true, baseFiles: json(versionRow(r.id, s.base)?.files, {}) }),
      comments: h.all('SELECT id, author_handle, body, created_at FROM hub_comments WHERE repo_id = ? AND suggestion = ? ORDER BY created_at', r.id, s.n)
        .map((c) => ({ id: c.id, author: { handle: c.author_handle }, body: c.body, created_at: c.created_at })),
    };
  }, { app: true });

  route('POST', `${P}/suggestions`, (ctx) => {
    const user = signedIn(ctx);
    const { r, mine } = findRepo(ctx.params.handle, ctx.params.slug, user);
    if (mine) fail(400, 'own_mod', 'It\'s your mod: publish a new version instead.');
    if (r.visibility !== 'public' || r.removed_at) fail(403, 'not_public', 'Only public mods take suggestions.');
    throttle(`hub:suggest:${user.id}`, 20, 3600_000, 'suggestions this hour');
    const base = Number(ctx.body.base);
    const baseRow = versionRow(r.id, base) ?? fail(400, 'bad_base', 'Say which version you changed (base).');
    const files = cleanFiles(ctx.body.files, r.kind);
    readManifest(files, r.kind);
    const changed = changedPaths(json(baseRow.files, {}), files);
    if (!changed.length) fail(400, 'no_changes', 'Nothing is changed yet.');
    const open = h.get("SELECT COUNT(*) AS n FROM hub_suggestions WHERE repo_id = ? AND user_id = ? AND status = 'open'", r.id, user.id).n;
    if (open >= HUB.openSuggestionsPerUser) fail(400, 'too_many_open', `You have ${open} open suggestions here. Wait for the author to answer them.`);
    const handle = handleOf(user);
    const t = now();
    const s = h.tx(() => {
      const n = (h.get('SELECT MAX(n) AS n FROM hub_suggestions WHERE repo_id = ?', r.id).n ?? 0) + 1;
      h.run(`INSERT INTO hub_suggestions (repo_id, n, user_id, author_handle, title, body, base, files, changed, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        r.id, n, user.id, handle, text(ctx.body.title, HUB.messageChars, 'A title', { required: true }), text(ctx.body.body, HUB.bodyChars, 'The description'),
        base, JSON.stringify(files), JSON.stringify(changed), t, t);
      countOpen(r.id);
      return suggestionRow(r, n);
    });
    sec.record(user.id, { action: 'hub_suggested', ip: ctx.ip, actor: actor(ctx), target: `${r.owner_handle}/${r.slug}`, detail: { suggestion: s.n }, ua: ctx.ua });
    capture(user.id, 'suggestion_opened', { target: r.kind, files: json(s.changed, []).length });
    return { suggestion: suggestionOut(s, { files: true, baseFiles: json(baseRow.files, {}) }) };
  });

  route('POST', `${P}/suggestions/:n/comments`, (ctx) => {
    const user = signedIn(ctx);
    const { r } = findRepo(ctx.params.handle, ctx.params.slug, user);
    const s = suggestionRow(r, ctx.params.n);
    throttle(`hub:comment:${user.id}`, 60, 3600_000, 'comments this hour');
    const body = text(ctx.body.body, HUB.bodyChars, 'A comment', { required: true });
    const c = { id: newId('cmt'), author: { handle: handleOf(user) }, body, created_at: now() };
    h.tx(() => {
      h.run('INSERT INTO hub_comments (id, repo_id, suggestion, user_id, author_handle, body, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', c.id, r.id, s.n, user.id, c.author.handle, body, c.created_at);
      h.run('UPDATE hub_suggestions SET comments = comments + 1, updated_at = ? WHERE repo_id = ? AND n = ?', c.created_at, r.id, s.n);
    });
    return { comment: c };
  });

  route('POST', `${P}/suggestions/:n/accept`, (ctx) => {
    const user = signedIn(ctx);
    const r = ownRepo(ctx.params.handle, ctx.params.slug, user);
    const s = suggestionRow(r, ctx.params.n);
    if (s.status !== 'open') fail(409, 'not_open', 'This suggestion is already closed.');
    throttle(`hub:version:${user.id}`, 60, 3600_000, 'new versions this hour');
    const { files, conflicts } = merge(json(versionRow(r.id, s.base)?.files, {}), headFiles(r), json(s.files, {}));
    if (conflicts.length) fail(409, 'conflict', `Version ${r.head} changed ${conflicts.join(', ')} after this suggestion was made. Ask @${s.author_handle} to update it, or make the change yourself.`);
    const v = h.tx(() => {
      const out = addVersion(r, { files, message: s.title, author: { id: s.user_id, handle: s.author_handle }, committer: { handle: handleOf(user) }, suggestion: s.n });
      h.run("UPDATE hub_suggestions SET status = 'accepted', accepted_version = ?, updated_at = ? WHERE repo_id = ? AND n = ?", out.n, now(), r.id, s.n);
      countOpen(r.id);
      return out;
    });
    sec.record(user.id, { action: 'hub_accepted', ip: ctx.ip, actor: actor(ctx), target: `${r.owner_handle}/${r.slug}`, detail: { suggestion: s.n, version: v.n }, ua: ctx.ua });
    capture(user.id, 'suggestion_accepted', { target: r.kind, version: v.n, merged: s.base !== r.head });
    return { version: versionOut(v, true), suggestion: suggestionOut(suggestionRow(r, s.n)) };
  });

  route('POST', `${P}/suggestions/:n/close`, (ctx) => {
    const user = signedIn(ctx);
    const { r, mine } = findRepo(ctx.params.handle, ctx.params.slug, user);
    const s = suggestionRow(r, ctx.params.n);
    if (!mine && s.user_id !== user.id) fail(403, 'not_yours', 'Only the author of the mod or of the suggestion can close it.');
    if (s.status === 'open') {
      h.run("UPDATE hub_suggestions SET status = 'closed', updated_at = ? WHERE repo_id = ? AND n = ?", now(), r.id, s.n);
      countOpen(r.id);
    }
    return { suggestion: suggestionOut(suggestionRow(r, s.n)) };
  });

  // ---- stars, remixes, installs, reports ----
  route('POST', `${P}/star`, (ctx) => {
    const user = signedIn(ctx);
    const { r } = findRepo(ctx.params.handle, ctx.params.slug, user);
    throttle(`hub:star:${user.id}`, 120, 3600_000, 'stars this hour');
    if (ctx.body.on === false) h.run('DELETE FROM hub_stars WHERE repo_id = ? AND user_id = ?', r.id, user.id);
    else h.run('INSERT OR IGNORE INTO hub_stars (repo_id, user_id, created_at) VALUES (?, ?, ?)', r.id, user.id, now());
    h.run('UPDATE hub_repos SET stars = (SELECT COUNT(*) FROM hub_stars WHERE repo_id = ?) WHERE id = ?', r.id, r.id);
    if (ctx.body.on !== false) capture(user.id, 'mod_starred', { target: r.kind });
    return { stars: h.get('SELECT stars FROM hub_repos WHERE id = ?', r.id).stars, starred: ctx.body.on !== false };
  });

  route('POST', `${P}/remix`, (ctx) => {
    const user = signedIn(ctx);
    const { r } = findRepo(ctx.params.handle, ctx.params.slug, user);
    if (r.removed_at) fail(403, 'removed', 'BeeDazzle took this mod down, so it can\'t be remixed.');
    throttle(`hub:publish:${user.id}`, 10, 3600_000, 'new mods this hour');
    if (h.get('SELECT COUNT(*) AS n FROM hub_repos WHERE user_id = ?', user.id).n >= HUB.reposPerUser) fail(400, 'too_many_mods', `You can have up to ${HUB.reposPerUser} mods.`);
    const handle = handleOf(user);
    const id = newId('rep');
    const t = now();
    const copy = h.tx(() => {
      h.run(`INSERT INTO hub_repos (id, user_id, slug, kind, name, description, summary, license, visibility, remixed_from, remixed_label, screenshot, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'private', ?, ?, NULL, ?, ?)`,
        id, user.id, uniqueSlug(user.id, r.slug), r.kind, r.name, r.description, r.summary, r.license, r.id,
        JSON.stringify({ handle: r.owner_handle, slug: r.slug, name: r.name }), t, t);
      addVersion(reload(id), { files: headFiles(r), message: `Remixed from @${r.owner_handle}/${r.slug}, version ${r.head}`, author: { id: user.id, handle }, committer: { handle } });
      h.run('UPDATE hub_repos SET remixes = remixes + 1 WHERE id = ?', r.id);
      return reload(id);
    });
    sec.record(user.id, { action: 'hub_published', ip: ctx.ip, actor: actor(ctx), target: `${handle}/${copy.slug}`, detail: { remix_of: `${r.owner_handle}/${r.slug}` }, ua: ctx.ua });
    capture(user.id, 'mod_remixed', { target: r.kind });
    return { repo: card(copy, { full: true, owner: true }) };
  });

  // Counted once per account and mod: the website after the extension confirms, or the app with its token.
  route('POST', `${P}/installs`, (ctx) => {
    const user = signedIn(ctx);
    const { r } = findRepo(ctx.params.handle, ctx.params.slug, user);
    return addInstall(r, user, ctx.body.version, ctx.via === 'app' ? (ctx.token?.kind === 'desktop' ? 'app' : 'extension') : 'website');
  }, { app: true });

  route('POST', `${P}/report`, (ctx) => {
    const user = signedIn(ctx);
    const { r } = findRepo(ctx.params.handle, ctx.params.slug, user);
    throttle(`hub:report:${user.id}`, 10, 3600_000, 'reports this hour');
    const reason = REPORT_REASONS.includes(ctx.body.reason) ? ctx.body.reason : fail(400, 'bad_reason', `Reason must be one of ${REPORT_REASONS.join(', ')}.`);
    const details = text(ctx.body.details, 2000, 'The details');
    h.run('INSERT INTO hub_reports (id, repo_id, user_id, reporter_handle, reason, details, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      newId('rpt'), r.id, user.id, handleOf(user), reason, details, now());
    capture(user.id, 'mod_reported', { target: r.kind, reason });
    const to = adminEmail();
    if (to) {
      sendEmail({
        to, subject: `BeeDazzle: a mod was reported (${r.owner_handle}/${r.slug})`,
        text: `@${handleOf(user)} reported ${r.owner_handle}/${r.slug} (${reason}).\n\n${details}\n\nReview: ${config.webUrl}/dashboard/hub-reports`,
        html: layout([{ text: `@${handleOf(user)} reported ${r.owner_handle}/${r.slug} (${reason}).` }, { muted: details || 'No details.' }, { link: `${config.webUrl}/dashboard/hub-reports`, label: 'Review reports' }]),
      }).catch(() => {});
    }
    return { ok: true };
  });

  // ---- the BeeDazzle app: installs queued from the website ----
  route('POST', `${P}/queue`, (ctx) => {
    const user = signedIn(ctx);
    const { r } = findRepo(ctx.params.handle, ctx.params.slug, user);
    if (r.kind !== 'app') fail(400, 'not_app', 'Site mods install in Chrome, not in the app.');
    const v = versionRow(r.id, Number(ctx.body.version)) ?? fail(400, 'bad_version', 'No such version.');
    throttle(`hub:queue:${user.id}`, 60, 3600_000, 'installs');
    const t = now();
    h.run('DELETE FROM hub_queue WHERE user_id = ? AND (expires_at < ? OR done_at IS NOT NULL)', user.id, t);
    if (h.get('SELECT COUNT(*) AS n FROM hub_queue WHERE user_id = ?', user.id).n >= 20) fail(400, 'queue_full', 'Open the BeeDazzle app to finish the installs waiting for it first.');
    const id = newId('inq');
    h.run('INSERT INTO hub_queue (id, user_id, repo_id, version, sha, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)', id, user.id, r.id, v.n, v.sha, t, t + HUB.queueHours * 3600_000);
    return { ok: true, id };
  });

  route('GET', '/queue', (ctx) => {
    const user = ctx.token?.kind === 'desktop' ? ctx.user : fail(401, 'unauthorized', 'Sign in to the BeeDazzle app first.');
    const rows = h.all('SELECT * FROM hub_queue WHERE user_id = ? AND done_at IS NULL AND expires_at > ? ORDER BY created_at', user.id, now());
    const queue = [];
    for (const q of rows) {
      const r = reload(q.repo_id);
      if (r && !r.removed_at && (r.visibility === 'public' || r.user_id === user.id)) queue.push({ id: q.id, repo: card(r), version: q.version, sha: q.sha, requested_at: q.created_at });
    }
    return { queue };
  }, { app: true, web: false });

  route('POST', '/queue/:id/done', (ctx) => {
    const user = ctx.token?.kind === 'desktop' ? ctx.user : fail(401, 'unauthorized', 'Sign in to the BeeDazzle app first.');
    const q = h.get('SELECT * FROM hub_queue WHERE id = ? AND user_id = ?', ctx.params.id, user.id) ?? fail(404, 'not_found', 'No such install.');
    if (!q.done_at) {
      h.run('UPDATE hub_queue SET done_at = ?, installed = ? WHERE id = ?', now(), ctx.body.installed ? 1 : 0, q.id);
      const r = reload(q.repo_id);
      if (ctx.body.installed && r) addInstall(r, user, q.version, 'app_queue');
    }
    return { ok: true };
  }, { app: true, web: false });

  // ---- drafts: "Share publicly" from the extension or the app, finished on the website ----
  route('POST', '/drafts', (ctx) => {
    throttle(`hub:draft:${ctx.ip}`, 30, 3600_000, 'shares this hour');
    if (ctx.user) throttle(`hub:draft:user:${ctx.user.id}`, 60, 3600_000, 'shares this hour');
    const b = ctx.body;
    const kind = b.kind === 'app' ? 'app' : b.kind === 'site' ? 'site' : fail(400, 'bad_kind', 'Kind must be "site" or "app".');
    const files = cleanFiles(b.files, kind);
    const data = {
      kind, files,
      // Trimmed rather than refused: the person reviews both on the website before publishing.
      name: clip(text(b.name, 10_000, 'A name'), HUB.nameChars), description: clip(text(b.description, 100_000, 'The description'), HUB.descriptionChars),
      matches: kind === 'site' && b.matches != null ? cleanMatches(b.matches) : [],
      app: kind === 'app' && b.app != null ? cleanApp(b.app) : null, app_name: kind === 'app' ? text(b.app_name, 60, 'The app name') || null : null,
      repo_id: typeof b.repo_id === 'string' && /^rep_[A-Za-z0-9]{16}$/.test(b.repo_id) ? b.repo_id : null,
      source_id: b.source_id ? clip(String(b.source_id), 120) : null,
    };
    const id = `dft_${randomString(40)}`;
    const t = now();
    h.run('DELETE FROM hub_drafts WHERE expires_at < ?', t - 86_400_000);
    h.run('INSERT INTO hub_drafts (id, user_id, data, ip, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)', id, ctx.user?.id ?? null, JSON.stringify(data), ctx.ip, t, t + HUB.draftMinutes * 60_000);
    if (ctx.user) capture(ctx.user.id, 'mod_share_started', { target: kind, from: ctx.token?.kind === 'desktop' ? 'app' : 'extension', update: !!data.repo_id });
    return { draft: id, url: `${config.webUrl}/mods/new?draft=${id}`, expires_at: t + HUB.draftMinutes * 60_000 };
  }, { app: true, web: false });

  route('GET', '/drafts/:id', (ctx) => {
    const user = signedIn(ctx);
    const d = h.get('SELECT * FROM hub_drafts WHERE id = ?', ctx.params.id);
    // The app polls its own drafts (with the token that made them) to learn when they became a mod.
    if (ctx.via === 'app') {
      if (!d || d.user_id !== user.id) fail(404, 'not_found', 'No such draft.');
      const r = d.repo_id ? reload(d.repo_id) : null;
      const status = d.status === 'published' ? 'published' : d.expires_at < now() ? 'expired' : 'open';
      return { draft: { id: d.id, status, source_id: json(d.data, {}).source_id ?? null, repo: r && r.user_id === user.id ? card(r, { owner: true }) : null, version: d.version } };
    }
    const open = openDraft(ctx.params.id, user);
    const data = json(open.data, {});
    let r = data.repo_id ? h.get(`${REPO_SQL} WHERE r.id = ? AND r.user_id = ?`, data.repo_id, user.id) : null;
    if (!r && data.source_id) r = h.get(`${REPO_SQL} WHERE r.user_id = ? AND r.source_id = ? ORDER BY r.updated_at DESC LIMIT 1`, user.id, data.source_id);
    return {
      draft: {
        id: open.id, kind: data.kind, name: data.name, description: data.description, matches: data.matches, app: data.app, app_name: data.app_name,
        files: data.files, repo: r ? card(r, { full: true, owner: true }) : null, source_id: data.source_id, expires_at: open.expires_at, status: open.status,
      },
    };
  }, { app: true });

  // ---- admin: reports and takedowns (the same single account as the private traffic view) ----
  const admin = (ctx) => (isAdmin(ctx.user) ? ctx.user : fail(404, 'not_found', 'Not found.'));
  route('GET', '/admin/reports', (ctx) => {
    admin(ctx);
    const reports = h.all(`SELECT p.*, r.id AS rid FROM hub_reports p JOIN hub_repos r ON r.id = p.repo_id WHERE p.resolved_at IS NULL ORDER BY p.created_at DESC LIMIT 200`)
      .map((p) => ({ id: p.id, repo: card(reload(p.rid), { owner: true }), reason: p.reason, details: p.details, reporter: { handle: p.reporter_handle }, created_at: p.created_at, resolved_at: null }));
    return { reports, removed: h.all(`${REPO_SQL} WHERE r.removed_at IS NOT NULL ORDER BY r.removed_at DESC LIMIT 200`).map((r) => card(r, { owner: true })) };
  });
  route('POST', '/admin/takedown', (ctx) => {
    const me = admin(ctx);
    const r = reload(String(ctx.body.repo_id ?? '')) ?? fail(404, 'not_found', 'No such mod.');
    const reason = text(ctx.body.reason, 300, 'A reason', { required: true });
    const t = now();
    h.tx(() => {
      h.run('UPDATE hub_repos SET removed_at = ?, removed_reason = ? WHERE id = ?', t, reason, r.id);
      h.run("UPDATE hub_reports SET resolved_at = ?, resolution = 'removed' WHERE repo_id = ? AND resolved_at IS NULL", t, r.id);
    });
    sec.record(r.user_id, { action: 'hub_removed', ip: null, actor: { type: 'system', name: 'BeeDazzle' }, target: `${r.owner_handle}/${r.slug}`, detail: { reason } });
    sec.record(me.id, { action: 'hub_takedown', ip: ctx.ip, actor: actor(ctx), target: `${r.owner_handle}/${r.slug}`, detail: { reason }, ua: ctx.ua });
    const owner = h.get('SELECT email FROM users WHERE id = ?', r.user_id);
    if (owner) {
      sendEmail({
        to: owner.email, subject: `BeeDazzle took down your mod "${r.name}"`,
        text: `Your mod ${r.owner_handle}/${r.slug} is no longer public: ${reason}\n\nCopies people installed are turned off. You can still see it at ${config.webUrl}/mods/${r.owner_handle}/${r.slug}. Reply to this email if you think this is a mistake.`,
        html: layout([{ text: `Your mod ${r.owner_handle}/${r.slug} is no longer public: ${reason}` }, { muted: 'Copies people installed are turned off. Reply to this email if you think this is a mistake.' }]),
      }).catch(() => {});
    }
    return { ok: true };
  });
  route('POST', '/admin/restore', (ctx) => {
    admin(ctx);
    const r = reload(String(ctx.body.repo_id ?? '')) ?? fail(404, 'not_found', 'No such mod.');
    h.run('UPDATE hub_repos SET removed_at = NULL, removed_reason = NULL WHERE id = ?', r.id);
    sec.record(r.user_id, { action: 'hub_restored', actor: { type: 'system', name: 'BeeDazzle' }, target: `${r.owner_handle}/${r.slug}` });
    return { ok: true };
  });
  route('POST', '/admin/dismiss', (ctx) => {
    admin(ctx);
    h.run("UPDATE hub_reports SET resolved_at = ?, resolution = 'dismissed' WHERE id = ? AND resolved_at IS NULL", now(), String(ctx.body.report_id ?? ''));
    return { ok: true };
  });

  // ---------- mounting ----------

  // The website: /api/hub/* on the site router (main.js has already checked Origin and parsed the body).
  function register(site) {
    for (const r of routes.filter((x) => x.web)) {
      site.route(r.method, `/api/hub${r.path}`, (ctx) => r.handler({ ...ctx, user: ctx.me?.user ?? null, via: 'web' }));
    }
  }

  // The extension and the app: /v1/hub/* on api.beedazzle.app, no cookies. A Bearer token is optional;
  // only browser and desktop tokens are accepted, and only for drafts, installs and the queue.
  const app = router();
  for (const r of routes.filter((x) => x.app)) app.route(r.method, `/v1/hub${r.path}`, r.handler);
  async function handleApi(req, res, url, ip, ua) {
    const m = app.match(req.method, url.pathname);
    if (!m) return sendJson(res, 404, { error: 'Not found.', code: 'not_found' });
    if (m.methodNotAllowed) return sendJson(res, 405, { error: 'Method not allowed.', code: 'method_not_allowed' });
    let token = null;
    const auth = String(req.headers.authorization ?? '');
    if (auth) {
      const t = tokens.resolve(auth.replace(/^Bearer\s+/i, ''), ip, ua, 'hub');
      if (!t || !['desktop', 'browser'].includes(t.kind)) return sendJson(res, 401, { error: 'That sign-in isn\'t valid any more. Sign in again.', code: 'unauthorized' });
      token = t;
    }
    const user = token ? h.get('SELECT * FROM users WHERE id = ?', token.userId) : null;
    if (req.method !== 'GET' && !limit(`hub:write:${ip}`, 300, 300_000)) return sendJson(res, 429, { error: 'Slow down.', code: 'rate_limited' });
    const body = req.method === 'GET' ? {} : await readParams(req);
    const out = await m.handler({ req, res, url, ip, ua, params: m.params, body, user, token, actor: token?.actor, via: 'app' });
    return sendJson(res, 200, out ?? { ok: true });
  }

  // Read-only git: beedazzle.app/mods/<handle>/<slug>.git/{info/refs,HEAD,objects/…} (Caddy sends these here).
  const GIT_RE = /^\/mods\/([a-z0-9-]+)\/([a-z0-9-]+?)(?:\.git)?\/(info\/refs|HEAD|objects\/.+)$/;
  const isGit = (p) => GIT_RE.test(p) || /^\/mods\/[a-z0-9-]+\/[a-z0-9-]+\.git\/?$/.test(p);
  function git(req, res, p, ip) {
    const send = (status, type, body, extra = {}) => {
      res.writeHead(status, { 'content-type': type, 'x-content-type-options': 'nosniff', 'cache-control': 'no-cache', ...extra });
      res.end(body);
    };
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(405, 'text/plain; charset=utf-8', 'This repository is read-only.\n');
    if (!limit(`hub:git:${ip}`, 3000, 300_000)) return send(429, 'text/plain; charset=utf-8', 'Slow down.\n');
    const m = GIT_RE.exec(p);
    if (!m) {
      const [, handle, slug] = /^\/mods\/([a-z0-9-]+)\/([a-z0-9-]+)\.git/.exec(p);
      return send(302, 'text/plain; charset=utf-8', '', { location: `/mods/${handle}/${slug}` });
    }
    const r = h.get(`${REPO_SQL} WHERE u.handle = ? AND r.slug = ?`, m[1], m[2]);
    if (!r || r.visibility !== 'public' || r.removed_at || !r.head) return send(404, 'text/plain; charset=utf-8', 'Repository not found.\n');
    const versions = h.all('SELECT * FROM hub_versions WHERE repo_id = ? ORDER BY n', r.id);
    const out = serveGit(repoObjects(r.id, versions), m[3]);
    return send(out.status, out.type, out.body);
  }

  return { register, handleApi, isGit, git, handleOf, isAdmin };
}
