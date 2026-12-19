// Runs only in this local test extension's popup. No background task, account or remote library.
const cards = await fetch('./cards.json').then((r) => r.json());
const rows = new Map();
const note = document.querySelector('#note');
const permission = (card) => ({ origins: [card.match] });
const registered = async () => new Set((await chrome.scripting.getRegisteredContentScripts()).map((entry) => entry.id));
async function refresh() {
  const on = await registered();
  // A user can revoke access from Chrome itself. Forget inactive registrations
  // before a sibling change requests the same origin again.
  const stale = [];
  for (const card of cards) {
    const input = rows.get(card.id);
    input.checked = on.has(card.id) && (await chrome.permissions.contains(permission(card)));
    if (on.has(card.id) && !input.checked) stale.push(card.id);
  }
  if (stale.length) await chrome.scripting.unregisterContentScripts({ ids: stale });
  for (const input of rows.values()) input.disabled = false;
  document.querySelector('#count').textContent = Array.from(rows.values()).filter((box) => box.checked).length + ' on';
}
async function switchSite(card, enabled) {
  // Call request in the click gesture itself. Never request all sites as a group.
  if (enabled && !(await chrome.permissions.request(permission(card)))) {
    note.textContent = 'Permission declined. This change stayed off.';
    return;
  }
  const active = await registered();
  if (enabled && !active.has(card.id)) {
    await chrome.scripting.registerContentScripts([
      {
        id: card.id,
        matches: [card.match],
        js: ['changes/' + card.key + '.js'],
        runAt: 'document_idle',
        persistAcrossSessions: true,
      },
    ]);
  }
  if (!enabled && active.has(card.id)) {
    await chrome.scripting.unregisterContentScripts({ ids: [card.id] });
  }
  const tabs = await chrome.tabs.query({ url: [card.match] });
  const did = await Promise.allSettled(
    tabs
      .filter((t) => Number.isInteger(t.id) && !t.discarded)
      .map((t) =>
        chrome.scripting.executeScript({
          target: { tabId: t.id },
          files: ['changes/' + card.key + (enabled ? '' : '-off') + '.js'],
        }),
      ),
  );
  if (!enabled && !cards.some((c) => c.id !== card.id && c.match === card.match && active.has(c.id))) {
    await chrome.permissions.remove(permission(card));
  }
  const reload = did.some((r) => r.status === 'rejected' || r.value.some((frame) => frame.result?.ok === false));
  note.textContent = card.name + ' is ' + (enabled ? 'on.' : 'off.') + (reload ? ' Refresh the site to finish.' : '');
}
for (const card of cards) {
  const row = document.createElement('section');
  const copy = document.createElement('div');
  const title = document.createElement('h2');
  const link = document.createElement('a');
  link.href = 'https://' + card.host + ({ needle: '/collection/tracks', liftoff: '/channels/@me' }[card.key] || '/');
  link.rel = 'noreferrer';
  link.target = '_blank';
  link.textContent = card.host;
  title.append(card.name, link);
  const hint = document.createElement('p');
  hint.textContent = card.description;
  copy.append(title, hint);
  const toggle = document.createElement('input');
  toggle.type = 'checkbox';
  toggle.disabled = true;
  toggle.setAttribute('role', 'switch');
  toggle.setAttribute('aria-label', card.name + ' on ' + card.host);
  toggle.addEventListener('change', async () => {
    for (const peer of rows.values()) peer.disabled = true;
    try {
      await switchSite(card, toggle.checked);
    } catch {
      note.textContent = 'The browser could not finish this change. Check site access and try again.';
    } finally {
      await refresh();
    }
  });
  rows.set(card.id, toggle);
  row.append(copy, toggle);
  document.querySelector('#list').append(row);
}
await refresh();
