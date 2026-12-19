import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { compareVersions, decide, publish } from '../scripts/publish-extension.mjs';

const { version } = JSON.parse(fs.readFileSync(new URL('../extension/manifest.json', import.meta.url), 'utf8'));
const live = (v) => ({ publishedItemRevisionStatus: { state: 'PUBLISHED', distributionChannels: [{ deployPercentage: 100, crxVersion: v }] } });
const pending = (v, state = 'PENDING_REVIEW') => ({ submittedItemRevisionStatus: { state, distributionChannels: [{ crxVersion: v }] } });

test('versions compare as numbers', () => {
  assert.equal(compareVersions('0.10.0', '0.9.1'), 1);
  assert.equal(compareVersions('1.2', '1.2.0'), 0);
  assert.equal(compareVersions('1.2.3', '1.2.4'), -1);
});

test('only a version the store has not seen gets sent', () => {
  assert.equal(decide('0.9.1', live('0.9.1')).action, 'skip');
  assert.equal(decide('0.9.2', live('0.9.1')).action, 'publish');
  assert.equal(decide('0.9.0', live('0.9.1')).action, 'fail');
  assert.equal(decide('0.9.2', { ...live('0.9.1'), ...pending('0.9.2') }).action, 'skip');
  assert.match(decide('0.9.3', { ...live('0.9.1'), ...pending('0.9.2') }).reason, /cancel that submission/);
  assert.equal(decide('0.9.3', { ...live('0.9.1'), ...pending('0.9.2', 'REJECTED') }).action, 'publish');
  assert.equal(decide('0.9.2', { ...live('0.9.1'), takenDown: true }).action, 'fail');
  assert.equal(decide('0.9.1', {}).action, 'publish');
});

function fakeStore(status) {
  const calls = [];
  let polls = 0;
  const reply = (body, status = 200) => new Response(JSON.stringify(body), { status });
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    const u = new URL(url);
    if (u.host === 'oidc.example') return reply({ value: 'github-jwt' });
    if (u.host === 'sts.googleapis.com') return reply({ access_token: 'federated' });
    if (u.host === 'iamcredentials.googleapis.com') return reply({ accessToken: 'store-token' });
    if (u.pathname.endsWith(':fetchStatus')) return reply({ ...status, ...(polls++ ? { lastAsyncUploadState: 'SUCCEEDED' } : {}) });
    if (u.pathname.endsWith(':cancelSubmission')) {
      status = { publishedItemRevisionStatus: status.publishedItemRevisionStatus };
      return reply({});
    }
    if (u.pathname.endsWith(':upload')) return reply({ uploadState: 'IN_PROGRESS' });
    if (u.pathname.endsWith(':publish')) return reply({ state: 'PENDING_REVIEW', warningInfo: { warnings: [{ reason: 'X', description: 'example warning' }] } });
    return reply({ error: { message: 'unexpected' } }, 404);
  };
  return { calls, fetchImpl };
}

const env = {
  CWS_PUBLISHER_ID: 'pub-1', CWS_ITEM_ID: 'item-1', CWS_POLL_MS: '1',
  GCP_WIF_PROVIDER: 'projects/1/locations/global/workloadIdentityPools/pool/providers/prov', CWS_SERVICE_ACCOUNT: 'sa@example.iam.gserviceaccount.com',
  ACTIONS_ID_TOKEN_REQUEST_URL: 'https://oidc.example/token?x=1', ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'runner',
};

test('signs in through GitHub OIDC, uploads the zip, waits for it and submits it', async () => {
  const { calls, fetchImpl } = fakeStore(live('0.0.1'));
  const zip = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cws-')), 'store.zip');
  fs.writeFileSync(zip, 'zip-bytes');
  const lines = [];
  const result = await publish({ env, fetchImpl, log: (l) => lines.push(l), pack: (v) => { assert.equal(v, version); return zip; } });
  assert.equal(result.submitted.state, 'PENDING_REVIEW');
  assert.match(new URL(calls[0].url).searchParams.get('audience'), /^https:\/\/iam\.googleapis\.com\/projects\/1\/.*\/providers\/prov$/);
  assert.equal(JSON.parse(calls[1].init.body).audience, `//iam.googleapis.com/${env.GCP_WIF_PROVIDER}`);
  assert.deepEqual(JSON.parse(calls[2].init.body).scope, ['https://www.googleapis.com/auth/chromewebstore']);
  const store = calls.slice(3);
  assert.deepEqual(store.map((c) => new URL(c.url).pathname.split('/').pop()), ['item-1:fetchStatus', 'item-1:upload', 'item-1:fetchStatus', 'item-1:publish']);
  assert(store[1].url.startsWith('https://chromewebstore.googleapis.com/upload/v2/publishers/pub-1/items/item-1'));
  assert.equal(String(store[1].init.body), 'zip-bytes');
  assert(store.every((c) => c.init.headers.Authorization === 'Bearer store-token'));
  assert(lines.some((l) => l.includes('example warning')));
});

test('--status and an already-published version never upload', async () => {
  for (const [args, status] of [[['--status'], live('0.0.1')], [[], live(version)]]) {
    const { calls, fetchImpl } = fakeStore(status);
    await publish({ env: { ...env, CWS_ACCESS_TOKEN: 'given' }, args, fetchImpl, log: () => {}, pack: () => assert.fail('packed') });
    assert.deepEqual(calls.map((c) => new URL(c.url).pathname.split(':').pop()), ['fetchStatus']);
    assert.equal(calls[0].init.headers.Authorization, 'Bearer given');
  }
});

test('an API error stops with the store message', async () => {
  const fetchImpl = async () => new Response(JSON.stringify({ error: { message: 'The caller does not have permission' } }), { status: 403 });
  await assert.rejects(publish({ env: { ...env, CWS_ACCESS_TOKEN: 'given' }, fetchImpl, log: () => {} }), /fetchStatus failed \(HTTP 403\): The caller does not have permission/);
});

test('review replacement pins both versions, is opt-in and never cancels a staged or newer release', async () => {
  const replace = '0.0.2->' + version;
  const eligible = { ...live('0.0.1'), ...pending('0.0.2') };
  assert.equal(decide(version, eligible, replace).replace, '0.0.2');
  for (const [status, consent] of [
    [eligible, ''], [eligible, '0.0.2->0.0.3'], [pending('0.0.3'), replace],
    [pending('0.0.2', 'STAGED'), replace], [pending('99.1'), '99.1->' + version],
    [{ ...eligible, takenDown: true }, replace], [{ ...eligible, ...live('99.1') }, replace],
  ]) assert.equal(decide(version, status, consent).action, 'fail');
  const opts = { env: { ...env, CWS_ACCESS_TOKEN: 'given', CWS_REPLACE_PENDING: replace }, log() {} };
  const actions = calls => calls.map(c => c.url.split(':').pop());
  for (const args of [['--status'], ['--upload-only'], []]) {
    const { calls, fetchImpl } = fakeStore(eligible);
    const run = publish({ ...opts, args, fetchImpl, pack: () => { throw Error('pack failed'); } });
    if (args[0] === '--status') await run;
    else await assert.rejects(run, args.length ? /still PENDING_REVIEW/ : /pack failed/);
    assert.deepEqual(actions(calls), ['fetchStatus']);
  }
  const { calls, fetchImpl } = fakeStore(eligible);
  await publish({ ...opts, fetchImpl, pack: () => import.meta.filename });
  assert.deepEqual(actions(calls), ['fetchStatus', 'fetchStatus', 'cancelSubmission', 'fetchStatus', 'upload', 'fetchStatus', 'publish']);
  assert.equal(calls[2].init.method, 'POST');
  assert.equal(calls[2].init.body, undefined);
  const changed = fakeStore(eligible);
  await assert.rejects(publish({ ...opts, fetchImpl: changed.fetchImpl, pack: () => {
    eligible.submittedItemRevisionStatus.state = 'STAGED';
    return import.meta.filename;
  } }), /status changed/);
  assert.deepEqual(actions(changed.calls), ['fetchStatus', 'fetchStatus']);
});
