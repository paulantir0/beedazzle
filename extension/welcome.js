// The page Chrome opens when BeeDazzle is installed: a checklist that ticks itself. It finds the app,
// pairs with it on its own (the app approves the store extension without a code), and watches for an
// agent and for the Allow User Scripts switch, so most people only install the app and watch.
import { appRunning, startApp, pairWithApp } from './companion.js';
import { userScriptsOn } from './shared.js';
import { track } from './analytics.js';

const $ = (id) => document.getElementById(id);
const st = { running: false, paired: false, connected: false, agentReady: false, notice: '', pairing: false, code: null, tried: false, opening: false };

async function check() {
  const [{ companionToken }, { bridgeStatus = {} }] = await Promise.all([chrome.storage.local.get('companionToken'), chrome.storage.session.get('bridgeStatus')]);
  st.running = await appRunning();
  st.paired = !!companionToken;
  st.connected = st.paired && (bridgeStatus.mode ?? 'companion') === 'companion' && !!bridgeStatus.connected;
  st.agentReady = st.connected && !!bridgeStatus.agentListening;
  st.notice = bridgeStatus.notice || '';
  // Pair by itself the first time the app shows up; after a failure, the Connect button tries again.
  if (st.running && !st.paired && !st.pairing && !st.tried) connect();
  render();
}

async function connect() {
  st.pairing = true; st.tried = true; $('error').textContent = '';
  render();
  try { await pairWithApp((code) => { st.code = code; render(); }); }
  catch (e) { $('error').textContent = e instanceof TypeError ? 'Open the BeeDazzle app, then click Connect.' : e.message; }
  finally { st.pairing = false; st.code = null; check(); }
}

function step(id, done, text) {
  $(id).classList.toggle('done', done);
  if (text != null) $(id.replace('step-', '') + '-text').textContent = text;
}

function render() {
  const scripts = userScriptsOn();
  step('step-app', st.running || st.connected, st.running || st.connected ? 'Running on this computer.' : st.opening ? 'Opening it…' : 'Install it and open it. It runs your agent and talks to Chrome.');
  $('get-app').hidden = st.running || st.connected;
  $('open-app').hidden = st.running || st.connected;
  step('step-connect', st.paired, st.paired ? 'Connected.' : st.code ? `Allow code ${st.code} in the BeeDazzle app.` : st.pairing ? 'Connecting…' : st.running ? 'Click Connect.' : 'Happens by itself once the app is open.');
  $('connect').hidden = st.paired || !st.running || st.pairing;
  if (st.agentReady) step('step-agent', true, 'Signed in. BeeDazzle uses it for your requests.');
  else if (st.connected) step('step-agent', false, st.notice || 'Sign in to Claude Code or Codex on this computer, then click Check again in the BeeDazzle app.');
  else step('step-agent', false);
  step('step-scripts', scripts, scripts ? 'Allowed.' : null);
  $('scripts').hidden = scripts;
  $('done').hidden = !(st.paired && st.agentReady && scripts);
}

$('connect').addEventListener('click', () => connect());
$('open-app').addEventListener('click', async () => {
  st.opening = true; $('error').textContent = ''; render();
  try { await startApp(); } catch (e) { $('error').textContent = e.message; } finally { st.opening = false; check(); }
});
// BeeDazzle's Details page in chrome://extensions, where the switch is (it has no event: check() sees it).
$('scripts').addEventListener('click', () => chrome.tabs.create({ url: `chrome://extensions/?id=${chrome.runtime.id}` }));
if (/Mac/.test(navigator.userAgentData?.platform ?? navigator.platform)) $('keys').textContent = '⌘+Shift+K';
chrome.storage.onChanged.addListener(() => check().catch(() => {}));
setInterval(() => check().catch(() => {}), 2000);
check().catch(() => {});
track('panel_opened', { view: 'setup' });
