// One pass over Caddy's bounded access logs. Only aggregate numbers leave this process.
import { createHmac, randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readdir, rename, writeFile } from 'node:fs/promises';
import { isIP } from 'node:net';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';
import { createGunzip } from 'node:zlib';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const startOf = (at, width) => Math.floor(at / width) * width;
const platforms = ['macos', 'windows', 'linux', 'extension'];
const archives = [
  /^\/download\/BeeDazzle-macOS-\d+\.\d+\.\d+-arm64\.zip$/,
  /^\/download\/BeeDazzle-windows-\d+\.\d+\.\d+-x64\.zip$/,
  /^\/download\/BeeDazzle-linux-\d+\.\d+\.\d+-x64\.tar\.gz$/,
  /^\/download\/beedazzle-extension\.zip$/,
];
const automation = /bot|crawl|spider|slurp|preview|headless|lighthouse|monitor|scanner|facebookexternalhit|python-requests|go-http-client|uptime|unfurl|whatsapp|linkexpander|pagespeed|playwright/i;
const commandLine = /^(?:curl|wget)\/|powershell\//i;
function header(headers, key) {
  const value = headers?.[key] ?? headers?.[key.toLowerCase()];
  return String((Array.isArray(value) ? value[0] : value) ?? '');
}

// Deliberately finite categories. Never include user-supplied strings in the report.
function sourceOf(headers) {
  const ref = header(headers, 'Referer');
  if (!ref) return 'Direct / unknown';
  let host;
  try { host = new URL(ref).hostname; } catch { return 'Direct / unknown'; }
  if (/(^|\.)(reddit\.com|redd\.it)$/.test(host)) return 'Reddit';
  if (/(^|\.)github\.com$/.test(host)) return 'GitHub';
  if (/(^|\.)(x\.com|t\.co|twitter\.com)$/.test(host)) return 'X';
  if (/(^|\.)(google\.[a-z.]+|bing\.com|duckduckgo\.com)$/.test(host)) return 'Search';
  return /(^|\.)beedazzle\.app$/.test(host) ? 'Direct / unknown' : 'Other referrals';
}

function event(row, at, secret) {
  const r = row.request;
  if (r?.method !== 'GET' || !/^beedazzle\.app(?::443)?$/i.test(r.host)) return;
  const path = String(r.uri).split('?', 1)[0];
  const page = /^\/(?:(?:more|docs|privacy)\/?|index\.html)?$/.test(path);
  const installer = /^\/install-(macos|linux|windows)\.(?:sh|ps1)$/.exec(path);
  const platform = platforms[archives.findIndex(re => re.test(path))];
  if (!page && !installer && !platform) return;
  const h = r.headers;
  const ua = header(h, 'User-Agent').slice(0, 512);
  const ip = r.remote_ip;
  if (!isIP(ip) || !ua || automation.test(ua) ||
      /prefetch|prerender/i.test(header(h, 'Sec-Purpose') + header(h, 'Purpose'))) return;
  const cli = commandLine.test(ua);
  if (!cli && !/^Mozilla\/5\.0\b/i.test(ua)) return;
  const key = createHmac('sha256', secret).update(ip + '\0' + ua).digest('base64url').slice(0, 22);
  const type = header(row.resp_headers, 'Content-Type').toLowerCase();
  if (page) {
    const dest = header(h, 'Sec-Fetch-Dest');
    if (cli || (dest && dest !== 'document') || (row.status !== 304 &&
        (row.status !== 200 || row.size <= 0 || !type.startsWith('text/html')))) return;
    return { at, key, page: true, source: sourceOf(h) };
  }
  if (installer) {
    if (cli && row.status === 200 && row.size > 0 && !type.startsWith('text/html')) {
      return { at, key, installer: installer[1] };
    }
    return;
  }
  // Unknown archive paths serve index.html via the SPA fallback. A click, manifest,
  // 304, interrupted response or individual partial transfer isn't a download.
  if (!type.startsWith('application/') || !Number.isSafeInteger(row.size) || row.size <= 0) return;
  const length = Number(header(row.resp_headers, 'Content-Length'));
  if (row.status === 200 && Number.isSafeInteger(length) && length >= row.size) {
    if (length === row.size) return { at, key, cli, path, platform };
    return { at, key, cli, path, platform, first: 0, last: row.size - 1, total: length };
  }
  const range = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(header(row.resp_headers, 'Content-Range'));
  if (row.status !== 206 || !range) return;
  const [, first, last, total] = range.map(Number);
  if (!Number.isSafeInteger(total) || last >= total || last - first + 1 !== row.size) return;
  return { at, key, cli, path, platform, first, last, total };
}

function* completed(events) {
  const installers = new Map();
  const parts = new Map();
  for (const e of events.sort((a, b) => a.at - b.at)) {
    if (e.installer) {
      installers.set(e.key + e.installer, e.at);
      continue;
    }
    // The deploy workflow curls all archives, then checks the scripts. Terminal
    // installs fetch the matching script before the archive in the same client.
    if (e.cli && e.at - (installers.get(e.key + e.platform) ?? -Infinity) > HOUR) continue;
    if (e.page) { yield e; continue; }
    const id = e.key + e.path;
    if (e.total) {
      let pending = parts.get(id);
      if (!pending || pending.total !== e.total || e.at - pending.at > HOUR) {
        pending = { at: e.at, total: e.total, ranges: [] };
        parts.set(id, pending);
      }
      // Merge retries and adjacent chunks. Bound work even for many tiny disjoint ranges.
      const ranges = pending.ranges;
      if (ranges.length >= 256) continue;
      let { first, last } = e;
      for (let i = ranges.length - 1; i >= 0; i--) {
        const [a, b] = ranges[i];
        if (b + 1 < first || last + 1 < a) continue;
        first = Math.min(a, first);
        last = Math.max(b, last);
        ranges.splice(i, 1);
      }
      ranges.push([first, last]);
      if (first !== 0 || last + 1 !== e.total) continue;
    }
    parts.delete(id);
    yield e;
  }
}

function windowReport(events, days, since, now) {
  const width = days === 1 ? HOUR : DAY;
  const from = Math.max(since, startOf(now, DAY) - (days - 1) * DAY);
  const buckets = new Map();
  for (let at = startOf(from, width); at <= now; at += width) {
    buckets.set(at, { at, visits: 0, visitors: new Set(), downloads: 0, downloaders: new Set() });
  }
  const visitors = new Map();
  const downloaders = new Set();
  const sources = new Map();
  const files = new Map(platforms.map(p => [p, { downloads: 0, downloaders: new Set() }]));
  let visits = 0, downloads = 0, converted = 0;
  for (const e of events) {
    if (e.at < from) continue;
    const bucket = buckets.get(startOf(e.at, width));
    const visitor = visitors.get(e.key);
    if (e.page) {
      if (!visitor || e.at - visitor.last >= HOUR / 2) {
        bucket.visits++;
        visits++;
      }
      if (!visitor) {
        const source = sources.get(e.source) ?? { name: e.source, visitors: 0, converted: 0 };
        sources.set(e.source, source);
        source.visitors++;
        visitors.set(e.key, { last: e.at, source, converted: false });
      } else visitor.last = e.at;
      bucket.visitors.add(e.key);
    } else {
      const file = files.get(e.platform);
      file.downloads++;
      file.downloaders.add(e.key);
      bucket.downloads++;
      bucket.downloaders.add(e.key);
      downloads++;
      downloaders.add(e.key);
      if (visitor && !visitor.converted) {
        visitor.converted = true;
        visitor.source.converted++;
        converted++;
      }
    }
  }
  return {
    from, visits, visitors: visitors.size, downloads, downloaders: downloaders.size, converted,
    series: Array.from(buckets.values(), b => ({ ...b, visitors: b.visitors.size, downloaders: b.downloaders.size })),
    platforms: Array.from(files, ([name, f]) => ({ name, downloads: f.downloads, downloaders: f.downloaders.size })),
    sources: [...sources.values()].sort((a, b) => b.visitors - a.visitors),
  };
}

export async function summarize(rows, now = Date.now()) {
  const secret = randomBytes(32); // A fresh key per scan, discarded with the in-memory sets.
  const cutoff = startOf(now, DAY) - 29 * DAY;
  let since = Infinity;
  const events = [];
  for await (const row of rows) {
    if (!Number.isFinite(row?.ts) || !row.request) continue;
    const at = Math.floor(row.ts * 1000);
    if (at <= 0 || at > now) continue;
    since = Math.min(since, at);
    if (at < cutoff - HOUR) continue;
    const item = event(row, at, secret);
    if (item) events.push(item);
  }
  if (!Number.isFinite(since)) throw Error('No readable Caddy records.');
  const counted = [...completed(events)];
  return {
    generatedAt: now,
    windows: Object.fromEntries([1, 7, 30].map(days => [days, windowReport(counted, days, since, now)])),
  };
}

async function* readLogs(directory) {
  const logs = async () => (await readdir(directory))
    .filter(name => /^access(?:-\d{4}-[\dT.-]+)?\.log(?:\.gz)?$/.test(name)).sort();
  const names = await logs();
  if (!names.includes('access.log')) throw Error('No active access log.');
  for (const name of names) {
    const file = createReadStream(join(directory, name));
    const input = name.endsWith('.gz') ? file.pipe(createGunzip()) : file;
    if (input !== file) file.on('error', err => input.destroy(err));
    const lines = createInterface({ input, crlfDelay: Infinity });
    for await (const line of lines) {
      let row;
      try { row = JSON.parse(line); } catch { continue; } // e.g. an unfinished write
      yield row;
    }
  }
  // Never replace a good report with one that skipped a rotating file.
  if (names.join() !== (await logs()).join()) throw Error('Logs rotated during scan.');
}

export async function publish(directory, output) {
  const report = await summarize(readLogs(directory));
  const tmp = output + '.new';
  await writeFile(tmp, JSON.stringify(report), { mode: 0o640 });
  await rename(tmp, output);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await publish('/var/log/caddy', '/opt/beedazzle/traffic/report.json');
}
