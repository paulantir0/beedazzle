#!/usr/bin/env node
// Sends the extension to the Chrome Web Store through its API (v2): packs the `--store` zip, uploads it
// and submits it for review. It does nothing when the store already has this manifest version (published
// or in review), so .github/workflows/publish-extension.yml runs it on every push to main that touches
// extension/; a release is a version bump (plus its zip name in store/LISTING.md, which the pack checks).
//   node scripts/publish-extension.mjs              upload and submit for review if the version is new
//   node scripts/publish-extension.mjs --upload-only upload as a draft; submit it in the dashboard
//   node scripts/publish-extension.mjs --status      only print what the store has and what would happen
// Sign-in: the store trusts one service account (Developer Dashboard → Account → Service account). In
// GitHub Actions the job's OIDC token is exchanged for a 10-minute token of that account (Workload Identity
// Federation, no stored key); see the workflow for the Google Cloud side. Anywhere else, pass a token:
//   CWS_ACCESS_TOKEN=$(gcloud auth print-access-token --impersonate-service-account=$CWS_SERVICE_ACCOUNT \
//     --scopes=https://www.googleapis.com/auth/chromewebstore) node scripts/publish-extension.mjs --status
// Env: CWS_PUBLISHER_ID, CWS_ITEM_ID, and for Actions GCP_WIF_PROVIDER and CWS_SERVICE_ACCOUNT.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(import.meta.dirname, '..');
const API = 'https://chromewebstore.googleapis.com';
const SCOPE = 'https://www.googleapis.com/auth/chromewebstore';

// -1, 0 or 1, comparing dotted version numbers ("0.10.0" is newer than "0.9.1").
export function compareVersions(a, b) {
  const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d) return Math.sign(d);
  }
  return 0;
}

const versionOf = (revision) => revision?.distributionChannels?.find((c) => c.crxVersion)?.crxVersion;

// What to do with `version` given the store's fetchStatus answer: { action: 'skip' | 'publish' | 'fail', reason }.
export function decide(version, status, replacement = '') {
  if (status.takenDown) return { action: 'fail', reason: 'the item is taken down for a policy violation; see the Developer Dashboard' };
  const live = versionOf(status.publishedItemRevisionStatus);
  const submitted = status.submittedItemRevisionStatus;
  const pending = versionOf(submitted);
  if (pending && ['PENDING_REVIEW', 'STAGED'].includes(submitted.state)) {
    if (compareVersions(pending, version) === 0) return { action: 'skip', reason: `${version} is already submitted (${submitted.state})` };
    // A push alone can never withdraw a review. Dispatch must pin BOTH versions.
    if (replacement && submitted.state === 'PENDING_REVIEW' && replacement === pending + '->' + version &&
        submitted.distributionChannels.every(c => c.crxVersion === pending) &&
        compareVersions(version, pending) > 0 && (!live || compareVersions(version, live) > 0)) {
      return { action: 'publish', replace: pending, reason: `replace pending review ${pending} with ${version}` };
    }
    return { action: 'fail', reason: `${pending} is still ${submitted.state}; cancel that submission in the Developer Dashboard before sending ${version}` };
  }
  if (live && compareVersions(version, live) === 0) return { action: 'skip', reason: `${version} is already published` };
  if (live && compareVersions(version, live) < 0) return { action: 'fail', reason: `manifest version ${version} is older than the published ${live}` };
  return { action: 'publish', reason: live ? `${version} is newer than the published ${live}` : `nothing is published yet; sending ${version}` };
}

async function call(fetchImpl, url, init, what) {
  const res = await fetchImpl(url, init);
  const text = await res.text();
  let body;
  try { body = text ? JSON.parse(text) : {}; } catch { body = { raw: text }; }
  if (!res.ok) throw new Error(`${what} failed (HTTP ${res.status}): ${body.error?.message ?? text.slice(0, 500)}`);
  return body;
}

// A Chrome Web Store token for the linked service account, from this GitHub Actions job's OIDC token.
export async function tokenFromGitHub(env, fetchImpl = fetch) {
  const provider = env.GCP_WIF_PROVIDER, account = env.CWS_SERVICE_ACCOUNT;
  if (!provider || !account) throw new Error('set CWS_ACCESS_TOKEN, or GCP_WIF_PROVIDER and CWS_SERVICE_ACCOUNT in GitHub Actions');
  if (!env.ACTIONS_ID_TOKEN_REQUEST_URL) throw new Error('no GitHub OIDC token: the job needs `permissions: id-token: write`');
  const audience = `//iam.googleapis.com/${provider}`;
  const { value: jwt } = await call(fetchImpl, `${env.ACTIONS_ID_TOKEN_REQUEST_URL}&audience=${encodeURIComponent(`https:${audience}`)}`,
    { headers: { Authorization: `Bearer ${env.ACTIONS_ID_TOKEN_REQUEST_TOKEN}` } }, 'GitHub OIDC token');
  const sts = await call(fetchImpl, 'https://sts.googleapis.com/v1/token', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      audience, grantType: 'urn:ietf:params:oauth:grant-type:token-exchange', requestedTokenType: 'urn:ietf:params:oauth:token-type:access_token',
      scope: 'https://www.googleapis.com/auth/cloud-platform', subjectTokenType: 'urn:ietf:params:oauth:token-type:jwt', subjectToken: jwt,
    }),
  }, 'Google STS exchange (is this job in the production environment on main?)');
  const sa = await call(fetchImpl, `https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${encodeURIComponent(account)}:generateAccessToken`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${sts.access_token}` },
    body: JSON.stringify({ scope: [SCOPE], lifetime: '600s' }),
  }, `token for ${account}`);
  return sa.accessToken;
}

export async function publish({ env = process.env, args = [], fetchImpl = fetch, log = console.log, pack } = {}) {
  const mode = args.includes('--status') ? 'status' : args.includes('--upload-only') ? 'upload-only' : 'submit';
  const publisher = env.CWS_PUBLISHER_ID, item = env.CWS_ITEM_ID;
  if (!publisher || !item) throw new Error('set CWS_PUBLISHER_ID and CWS_ITEM_ID');
  const { version } = JSON.parse(fs.readFileSync(path.join(root, 'extension/manifest.json'), 'utf8'));
  const token = env.CWS_ACCESS_TOKEN || await tokenFromGitHub(env, fetchImpl);
  const auth = { Authorization: `Bearer ${token}` };
  const name = `publishers/${publisher}/items/${item}`;
  const fetchStatus = () => call(fetchImpl, `${API}/v2/${name}:fetchStatus`, { headers: auth }, 'fetchStatus');

  const status = await fetchStatus();
  const replacement = mode === 'upload-only' ? '' : env.CWS_REPLACE_PENDING;
  const plan = decide(version, status, replacement);
  log(`Store: published ${versionOf(status.publishedItemRevisionStatus) ?? 'none'}${status.submittedItemRevisionStatus ? `, submitted ${versionOf(status.submittedItemRevisionStatus) ?? '?'} (${status.submittedItemRevisionStatus.state})` : ''}; manifest ${version}.`);
  log(`${plan.action === 'publish' && mode === 'status' ? 'Would send' : plan.action === 'publish' ? 'Sending' : plan.action === 'skip' ? 'Nothing to do' : 'Stopped'}: ${plan.reason}.`);
  if (env.GITHUB_OUTPUT) fs.appendFileSync(env.GITHUB_OUTPUT, `action=${plan.action}\n`);
  if (plan.action === 'fail') throw new Error(plan.reason);
  if (plan.action === 'skip' || mode === 'status') return { status, plan };

  const zip = (pack ?? packStore)(version);
  const bytes = fs.readFileSync(zip);
  if (plan.replace) {
    // Finish validation and packaging first. Recheck after the build in case
    // review finished or the dashboard changed. Never cancel a staged release.
    const latest = decide(version, await fetchStatus(), replacement);
    if (latest.replace !== plan.replace) throw new Error('Store status changed while packing. Inspect it before retrying.');
    await call(fetchImpl, `${API}/v2/${name}:cancelSubmission`, { method: 'POST', headers: auth }, 'cancelSubmission');
    log(`Withdrew the pending review of ${plan.replace}.`);
    const next = decide(version, await fetchStatus());
    if (next.action !== 'publish') throw new Error('After withdrawal: ' + next.reason);
  }
  const upload = await call(fetchImpl, `${API}/upload/v2/${name}:upload`, {
    method: 'POST', headers: { ...auth, 'Content-Type': 'application/zip' }, body: bytes,
  }, 'upload');
  let state = upload.uploadState;
  for (let i = 0; state === 'IN_PROGRESS' && i < 60; i++) {
    await new Promise((r) => setTimeout(r, env.CWS_POLL_MS ? +env.CWS_POLL_MS : 5000));
    state = (await fetchStatus()).lastAsyncUploadState;
  }
  if (state !== 'SUCCEEDED') throw new Error(`upload of ${path.basename(zip)} ended ${state ?? 'without a state'}: ${JSON.stringify(upload).slice(0, 500)}`);
  log(`Uploaded ${path.basename(zip)} (${upload.crxVersion ?? version}).`);
  if (mode === 'upload-only') { log('Left as a draft: submit it in the Developer Dashboard.'); return { status, plan, upload }; }

  const submitted = await call(fetchImpl, `${API}/v2/${name}:publish`, {
    method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: '{}',
  }, 'publish');
  for (const w of submitted.warningInfo?.warnings ?? []) log(`Warning (${w.reason}): ${w.description}`);
  log(`Submitted ${version}: ${submitted.state}. It goes live when review passes.`);
  return { status, plan, upload, submitted };
}

// The store zip, built and checked by pack-extension.mjs (which refuses what the store would).
function packStore(version) {
  const out = path.join(root, `dist/beedazzle-${version}.zip`);
  execFileSync(process.execPath, [path.join(root, 'scripts/pack-extension.mjs'), '--store', out], { stdio: 'inherit' });
  return out;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  publish({ args: process.argv.slice(2) }).catch((e) => { console.error(e.message); process.exit(1); });
}
