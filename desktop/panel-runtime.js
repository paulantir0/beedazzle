// Executed as an async function body by WKWebView. HTML and CSS are arguments;
// generated JS is a separate native evaluation, so inline HTML scripts stay off.
globalThis.__beeErrors = [];
addEventListener('error', e => __beeErrors.push(String(e.message)));
addEventListener('unhandledrejection', e => __beeErrors.push(String(e.reason)));
const bridge = (operation, input = {}) => window.webkit.messageHandlers.beedazzlePanel.postMessage({ operation, ...input });
globalThis.BeeDazzle = Object.freeze({
  inspect: (options = {}) => bridge('inspect_app', options),
  act: (element_id, action) => bridge('perform_action', { element_id, action }),
  setValue: (element_id, value) => bridge('set_value', { element_id, value }),
  read: key => bridge('read_mapping', { key }),
  run: (key, value) => bridge('run_mapping', { key, ...(value === undefined ? {} : { value }) }),
  storage: Object.freeze({
    get: async (key, fallback = null) => { const result = await bridge('storage_get', { key }); return result.found ? result.value : fallback; },
    set: (key, value) => bridge('storage_set', { key, value }),
  }),
});
const style = document.createElement('style'); style.textContent = css; document.head.append(style);
document.body.innerHTML = html;
