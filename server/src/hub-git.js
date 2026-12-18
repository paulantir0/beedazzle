// Git objects for hub repos, so `git clone https://beedazzle.app/mods/<handle>/<slug>.git` works.
// Each version is a commit (its parent is the version before), built from the stored files with the
// same SHA-1 object format git uses. The repo is served read-only over git's "dumb" HTTP protocol:
// info/refs, HEAD and loose objects, which git fetches one by one. No git binary, nothing on disk,
// and nothing a client sends is ever written anywhere.
import crypto from 'node:crypto';
import zlib from 'node:zlib';

const sha1 = (buf) => crypto.createHash('sha1').update(buf).digest('hex');

function object(type, body) {
  const raw = Buffer.concat([Buffer.from(`${type} ${body.length}\0`), body]);
  return { id: sha1(raw), raw };
}

// The tree for a flat { 'dir/file.css': text } map, with subtrees for folders. `put` collects objects.
function tree(files, put) {
  const root = {};
  for (const [p, content] of Object.entries(files)) {
    const parts = p.split('/');
    let node = root;
    for (const seg of parts.slice(0, -1)) node = node[seg] ??= {};
    node[parts.at(-1)] = content;
  }
  const write = (node) => {
    const entries = Object.entries(node).map(([name, v]) => (typeof v === 'string'
      ? { name, key: name, mode: '100644', id: put('blob', Buffer.from(v, 'utf8')) }
      : { name, key: `${name}/`, mode: '40000', id: write(v) }));
    // Git sorts entries by name bytes, folders as if their name ended in "/". Paths are ASCII.
    entries.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    return put('tree', Buffer.concat(entries.map((e) => Buffer.concat([Buffer.from(`${e.mode} ${e.name}\0`), Buffer.from(e.id, 'hex')]))));
  };
  return write(root);
}

// Handles are [a-z0-9-], so the identity needs no escaping. No real email address is ever used.
const who = (handle) => `${handle} <${handle}@users.beedazzle.app>`;

// One version as a commit: { id, objects: Map(id -> raw object) }.
export function commitFor({ files, parent = null, author, committer, at, message }) {
  const objects = new Map();
  const put = (type, body) => {
    const o = object(type, body);
    objects.set(o.id, o.raw);
    return o.id;
  };
  const secs = Math.floor(at / 1000);
  const text = String(message).replace(/\0/g, '').trimEnd();
  const lines = [`tree ${tree(files, put)}`];
  if (parent) lines.push(`parent ${parent}`);
  lines.push(`author ${who(author)} ${secs} +0000`, `committer ${who(committer)} ${secs} +0000`, '', `${text}\n`);
  const id = put('commit', Buffer.from(lines.join('\n')));
  return { id, objects };
}

// The commit message for a version (the suggestion it came from is named, like a merge would be).
export function commitMessage({ message, suggestion, author, committer }) {
  return suggestion ? `${message}\n\nSuggestion #${suggestion} by @${author}, accepted by @${committer}.` : message;
}

// Every object of a repo, from its versions in order (oldest first), deflated as loose objects are.
// Cached per repo and head, since versions never change once written.
const cache = new Map();
export function repoObjects(repoId, versions) {
  const head = versions.at(-1);
  const key = `${repoId}:${head.n}:${head.commit_sha}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const all = new Map();
  let parent = null;
  for (const v of versions) {
    const c = commitFor({
      files: JSON.parse(v.files), parent, author: v.author_handle, committer: v.committer_handle, at: v.created_at,
      message: commitMessage({ message: v.message, suggestion: v.suggestion, author: v.author_handle, committer: v.committer_handle }),
    });
    for (const [id, raw] of c.objects) all.set(id, raw);
    parent = c.id;
  }
  const out = { head: parent, objects: all, deflated: new Map() };
  for (const k of cache.keys()) if (k.startsWith(`${repoId}:`)) cache.delete(k);
  cache.set(key, out);
  if (cache.size > 64) cache.delete(cache.keys().next().value);
  return out;
}

// Answers one dumb-protocol request for a repo; `rest` is what follows `<slug>.git/`.
// Returns { status, type, body } (body a Buffer or string).
export function serveGit(repo, rest) {
  if (rest === 'info/refs') return { status: 200, type: 'text/plain; charset=utf-8', body: `${repo.head}\trefs/heads/main\n` };
  if (rest === 'HEAD') return { status: 200, type: 'text/plain; charset=utf-8', body: 'ref: refs/heads/main\n' };
  if (rest === 'objects/info/packs') return { status: 200, type: 'text/plain; charset=utf-8', body: '' };
  const m = /^objects\/([0-9a-f]{2})\/([0-9a-f]{38})$/.exec(rest);
  const id = m && m[1] + m[2];
  if (!id || !repo.objects.has(id)) return { status: 404, type: 'text/plain; charset=utf-8', body: 'Not found.\n' };
  let body = repo.deflated.get(id);
  if (!body) repo.deflated.set(id, (body = zlib.deflateSync(repo.objects.get(id))));
  return { status: 200, type: 'application/x-git-loose-object', body };
}
