import { activeTab, editable, modsFor, saveMod, setEnabled, deleteMod, undoLatest } from './actions.js';
import { companionFetch, COMPANION } from './companion.js';
const $ = id => document.getElementById(id);
let current, connecting = false;
const error = e => { $('error').textContent = e?.message || String(e || ''); };
async function refresh() {
  current = await activeTab();
  $('site').textContent = editable(current) ? new URL(current.url).hostname : 'Open a website first';
  const { bridgeStatus: s = {}, agentLog = [] } = await chrome.storage.session.get(['bridgeStatus', 'agentLog']);
  const { brain } = await chrome.storage.local.get('brain');
  $('setup').hidden = s.connected || (brain && brain !== 'companion');
  $('status').textContent = s.busy ? 'Your agent is making the change…' : s.connected && s.agentListening ? `${s.agent || 'Your agent'} is ready` : s.notice || 'Open the BeeDazzle app on this computer to connect.';
  $('dot').classList.toggle('ready', !!s.connected && !!s.agentListening);
  $('send').disabled = !editable(current) || !!s.busy || !(s.connected && s.agentListening);
  $('cancel').hidden = !s.busy;
  const nodes = agentLog.slice(-16).map(e => { const el = document.createElement('article'); el.className = e.type; el.textContent = e.text; return el; });
  $('log').replaceChildren(...nodes);
  const rows = [];
  for (const mod of editable(current) ? await modsFor(current) : []) {
    const row = document.createElement('div'); row.className = 'mod';
    const label = document.createElement('label'), toggle = document.createElement('input'); toggle.type = 'checkbox'; toggle.checked = mod.enabled !== false;
    toggle.addEventListener('change', () => setEnabled(mod.id, toggle.checked, current).then(refresh).catch(error));
    label.append(toggle, ` ${mod.name}`);
    const remove = document.createElement('button'); remove.className = 'quiet'; remove.textContent = 'Remove'; remove.addEventListener('click', () => deleteMod(mod.id).then(refresh).catch(error));
    row.append(label, remove); rows.push(row);
  }
  if (!rows.length) { const p = document.createElement('p'); p.textContent = 'Your saved changes will appear here.'; rows.push(p); }
  $('mods').replaceChildren(...rows);
}
$('connect').onclick = async () => {
  if (connecting) return; connecting = true; $('connect').disabled = true; error('');
  try {
    const pair = await companionFetch('/pair/start', {});
    $('pair-help').textContent = `In the BeeDazzle app, approve code ${pair.code}.`;
    const deadline = Date.now() + 120000;
    while (Date.now() < deadline) {
      await new Promise(r => setTimeout(r, 1000));
      const result = await companionFetch('/pair/poll', { id: pair.id });
      if (!result.token) continue;
      await chrome.storage.local.set({ companionToken: result.token, brain: 'companion' });
      await chrome.runtime.sendMessage({ type: 'tamperagent-kick' }); return;
    }
    throw new Error('Pairing expired. Click Connect to try again.');
  } catch (e) { error(e instanceof TypeError ? 'Open the BeeDazzle app first, then click Connect.' : e); }
  finally { connecting = false; $('connect').disabled = false; }
};
$('ask').onsubmit = async e => {
  e.preventDefault(); const text = $('prompt').value.trim(); if (!text) return; error('');
  try { const r = await chrome.runtime.sendMessage({ type: 'tamperagent-chat', text, tabId: current.id }); if (!r?.ok) throw new Error(r?.error || 'The request did not start.'); $('prompt').value = ''; } catch (e) { error(e); }
};
$('undo').onclick = () => undoLatest(current).then(r => { if (r.isError) throw new Error(r.content); return refresh(); }).catch(error);
$('cancel').onclick = () => companionFetch('/ext/cancel', {}).catch(error);
$('demo').onclick = () => chrome.tabs.create({ url: COMPANION + '/demo' });
for (const button of document.querySelectorAll('[data-preset]')) button.onclick = async () => {
  error('');
  try {
    current = await activeTab();
    if (!editable(current) || !current.url.startsWith(COMPANION + '/demo')) throw new Error('Open the test page first. Presets are made for that page.');
    const css = button.dataset.preset === 'focus' ? '.advert,.trending { display:none !important } main { grid-template-columns:1fr !important; max-width:780px !important }' : 'body { background:#faf7ed !important; color:#292e25 !important } .hero { background:#e5ecdc !important } button { background:#425d38 !important;color:white!important }';
    const result = await saveMod({ name: button.textContent, matches: ['http://127.0.0.1/*'], css }, current);
    if (result.isError) throw new Error(result.content); await refresh();
  } catch (e) { error(e); }
};
chrome.storage.onChanged.addListener(() => refresh().catch(error));
chrome.tabs.onActivated.addListener(() => refresh().catch(error));
chrome.tabs.onUpdated.addListener((id, info) => { if (id === current?.id && (info.url || info.status === 'complete')) refresh().catch(error); });
chrome.runtime.sendMessage({ type: 'tamperagent-kick' }).catch(error);
refresh().catch(error);
