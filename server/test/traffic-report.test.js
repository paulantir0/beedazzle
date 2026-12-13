import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { publish, summarize } from '../src/traffic-report.js';

const now = Date.parse('2026-12-13T16:00:00Z');
const mac = '/download/BeeDazzle-macOS-0.16.1-arm64.zip';
const windows = '/download/BeeDazzle-windows-0.16.1-x64.zip';
const linux = '/download/BeeDazzle-linux-0.16.1-x64.tar.gz';
const ext = '/download/beedazzle-extension.zip';
const ua = 'Mozilla/5.0 (Test) Safari/1';
const ip = '192.0.2.1';
const other = '192.0.2.2';
const page = { 'Content-Type': ['text/html; charset=utf-8'] };
const file = { 'Content-Type': ['application/zip'], 'Content-Length': ['100'] };
function get(minutes, uri, opts = {}) {
  return {
    ts: now / 1000 - minutes * 60,
    request: {
      method: 'GET', host: 'beedazzle.app', uri, remote_ip: ip, ...opts.request,
      headers: { 'User-Agent': [ua], ...opts.headers },
    },
    status: 200, size: 100, resp_headers: uri.startsWith('/download/') ? file : page, ...opts.response,
  };
}
const windowOf = async rows => (await summarize(rows, now)).windows[7];

test('repeat loads, gaps, multiple platforms and direct downloads have distinct denominators', async () => {
  const rows = [
    get(1500, '/?private=query', { headers: { Referer: ['https://old.reddit.com/r/test?q=sensitive'] } }),
    get(1499, '/docs'), get(1498, mac), get(1497, mac), get(1496, ext),
    get(40, '/more'), get(10, '/privacy'), get(9, windows, { request: { remote_ip: other } }),
    get(7, '/', { request: { remote_ip: other } }),
  ];
  const result = await summarize(rows.reverse(), now);
  const week = result.windows[7];
  assert.equal(week.visits, 4);
  assert.equal(week.visitors, 2);
  assert.equal(week.downloads, 4);
  assert.equal(week.downloaders, 2);
  assert.equal(week.converted, 1);
  assert.deepEqual(week.platforms[0], { name: 'macos', downloads: 2, downloaders: 1 });
  assert.deepEqual(week.sources[0], { name: 'Reddit', visitors: 1, converted: 1 });
  assert.equal(week.series.length, 2);
  assert.equal(week.series[0].downloaders, 1);
  assert.equal(result.windows[1].converted, 0);
  assert.equal(result.windows[1].downloads, 1);
  assert.equal(result.windows[1].series.length, 17);
  assert.equal(result.windows[30].from, now - 1500 * 60_000);
  for (const privateValue of [ua, ip, other, 'private', 'sensitive', 'reddit.com', 'arm64']) {
    assert(!JSON.stringify(result).includes(privateValue));
  }
});

test('excludes bots, automation, assets, API, unknown SPAs, bad responses, prefetch and manifests', async () => {
  const rows = [
    get(1, '/api/me'), get(1, '/signin'), get(1, '/dashboard/traffic'), get(1, '/does-not-exist'),
    get(1, '/download/macos-release.json'), get(1, '/assets/site.js'), get(1, '/favicon.ico'),
    get(1, '/', { request: { host: 'api.beedazzle.app' } }),
    get(1, '/', { headers: { 'Sec-Fetch-Dest': ['iframe'] } }),
    get(1, mac, { request: { method: 'HEAD' } }), get(1, mac, { response: { resp_headers: page } }),
    get(1, mac, { response: { status: 404 } }), get(1, mac, { response: { size: 88 } }),
    get(1, mac, { response: { status: 304 } }), get(1, mac, { headers: { 'Sec-Purpose': ['prefetch'] } }),
    ...['Mozilla/5.0 Googlebot', 'Mozilla/5.0 HeadlessChrome', 'curl/8.1', 'python-requests', ''].flatMap(agent =>
      ['/', mac, windows, linux, ext].map(uri => get(1, uri, { headers: { 'User-Agent': [agent] } }))),
  ];
  const week = await windowOf(rows);
  assert.equal(week.visitors + week.visits + week.downloads + week.downloaders, 0);
});

test('counts complete byte coverage once, even out of order, with overlapping chunks', async () => {
  const part = (minutes, first, last, path = mac) => get(minutes, path, {
    response: { status: 206, size: last - first + 1,
      resp_headers: { ...file, 'Content-Range': ['bytes ' + first + '-' + last + '/100'] } },
  });
  const week = await windowOf([
    part(8, 50, 99), part(9, 50, 99), part(7, 0, 29), part(6, 20, 60),
    part(5, 0, 30), part(4, 32, 99), part(2, 31, 31, windows),
    part(85, 0, 49, linux), part(3, 50, 99, linux),
  ]);
  assert.equal(week.downloads, 1);
  assert.equal(week.downloaders, 1);
  const resumed = await windowOf([get(3, mac, { response: { size: 60 } }), part(1, 60, 99)]);
  assert.equal(resumed.downloads, 1);
});

test('terminal installs count once after their installer, deployment probes do not', async () => {
  const cli = { headers: { 'User-Agent': ['curl/8.5'] } };
  const script = { ...cli, response: { resp_headers: { 'Content-Type': ['text/plain'] } } };
  const week = await windowOf([get(20, mac, cli), get(15, '/install-linux.sh', script),
    get(14, linux, cli), get(13, ext, cli), get(12, windows, cli)]);
  assert.equal(week.downloads, 1);
  assert.equal(week.platforms[2].downloaders, 1);
  assert.equal(week.visitors, 0);
});

test('buckets are UTC, zero-filled, limited to coverage, with period-wide uniqueness', async () => {
  const report = await summarize([get(50 * 1440, '/'), get(15 * 1440, '/'), get(3 * 1440, '/docs'),
    get(30, '/', { response: { status: 304, size: 0 } }), get(5, mac), get(-1, ext)], now);
  const month = report.windows[30];
  assert.equal(month.visitors, 1);
  assert.equal(month.visits, 3);
  assert.equal(month.series.length, 30);
  assert.equal(month.series.at(-2).visitors, 0);
  assert.equal(report.windows[7].visits, 2);
  assert.equal(report.windows[1].downloads, 1);
  assert.equal(report.windows[1].visits, 1);
});

test('reads rotated gzip + active Caddy logs, tolerates partial lines and preserves the last good report', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'bd-traffic-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const output = join(directory, 'report.json');
  const log = join(directory, 'access.log');
  const old = join(directory, 'access-2026-12-01T10-03-05.200.log.gz');
  const entry = (uri, seconds) => JSON.stringify({ ...get(0, uri), ts: Date.now() / 1000 - seconds }) + '\n';
  await writeFile(old, gzipSync(entry('/', 45)));
  await writeFile(log, entry(mac, 30) + '{"unfinished":');
  await publish(directory, output);
  const result = JSON.parse(await readFile(output, 'utf8'));
  assert.equal(result.windows[7].converted, 1);
  await rm(log);
  await assert.rejects(publish(directory, output));
  assert.deepEqual(JSON.parse(await readFile(output, 'utf8')), result);
});
