// Both panels use the regular saved-changes controls once a change is added.
import { addFeatured, setEnabled } from './actions.js';

const element = (tag, text) => {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
};

let scope = '';
const pending = new Set();
function featuredError(error) {
  const note = document.getElementById('featured-error');
  note.replaceChildren();
  note.hidden = !error;
  if (!error) return;
  const message = String(error.message || error);
  note.append(message);
  if (message.includes('Allow User Scripts')) {
    const open = element('button', 'Open extension details');
    open.type = 'button';
    open.addEventListener('click', () => chrome.tabs.create({ url: 'chrome://extensions/?id=' + chrome.runtime.id }));
    note.append(open);
  }
}

export function bindSwitch(toggle, mod, tab, refresh) {
  toggle.checked = mod.enabled !== false;
  toggle.disabled = !!mod.source?.removed;
  toggle.addEventListener('change', async () => {
    featuredError(null);
    toggle.disabled = true;
    try {
      await setEnabled(mod.id, toggle.checked, tab);
      await refresh();
    } catch (error) {
      toggle.checked = mod.enabled !== false;
      featuredError(error);
    } finally {
      toggle.disabled = !!mod.source?.removed;
    }
  });
}

export function renderFeatured(tab, entries, refresh) {
  const list = document.getElementById('featured');
  const site = tab?.id + ':' + (URL.canParse(tab?.url) ? new URL(tab.url).origin : '');
  const oldFocus = list.contains(document.activeElement) && document.activeElement.dataset.addFeatured;
  if (scope !== site) {
    scope = site;
    featuredError(null);
  }
  list.hidden = !entries.length;
  list.replaceChildren();
  if (!entries.length) return;
  list.append(element('h3', 'Available from BeeDazzle'));
  for (const entry of entries) {
    const row = document.createElement('div');
    const summary = document.createElement('div');
    const description = element('p', entry.description);
    description.id = 'about-' + entry.key;
    summary.append(element('strong', entry.name), description);
    const action = entry.updateId ? 'Update' : 'Add';
    const button = element('button', action);
    button.type = 'button';
    button.dataset.addFeatured = entry.key;
    button.setAttribute('aria-label', action + ' ' + entry.name);
    button.setAttribute('aria-describedby', description.id);
    const task = site + ':' + entry.key;
    button.disabled = pending.has(task);
    button.addEventListener('click', async () => {
      if (pending.has(task)) return;
      pending.add(task);
      button.disabled = true;
      featuredError(null);
      try {
        await addFeatured(entry.key, tab, entry.updateId);
        await refresh();
        if (site === scope) document.querySelector('[data-featured="' + entry.key + '"] input')?.focus();
      } catch (error) {
        if (site === scope) featuredError(error);
      } finally {
        pending.delete(task);
        if (site === scope) {
          const retry = list.querySelector('[data-add-featured="' + entry.key + '"]');
          if (retry) retry.disabled = false;
        }
      }
    });
    row.append(summary, button);
    list.append(row);
    if (oldFocus === entry.key) button.focus({ preventScroll: true });
  }
}
