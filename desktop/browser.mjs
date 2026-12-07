import { TOOLS, validateTool } from './core.mjs';

// The pinned tab's tools besides reading it and saving changes: the same ones the cloud agent has,
// except that the tab is always the one the user asked about.
const obj = (properties = {}, required = []) => ({ type: 'object', properties, required, additionalProperties: false });
const STEP = obj({
  action: { type: 'string', enum: ['click', 'dblclick', 'hover', 'type', 'fill', 'press', 'select', 'check', 'uncheck', 'scroll', 'focus', 'wait_for', 'wait'] },
  selector: { type: 'string', description: 'CSS selector. Use text=Some label to match visible text.' },
  text: { type: 'string', description: 'For type/fill: the text. For wait_for with no selector: text to wait for.' },
  key: { type: 'string', description: 'For press: a key such as Enter, Escape, Tab, ArrowDown, or a combination like Control+a.' },
  value: { type: 'string', description: 'For select: the option value or label.' },
  x: { type: 'number' },
  y: { type: 'number', description: 'For scroll: pixels (or use selector to scroll it into view).' },
  timeout_ms: { type: 'integer', minimum: 0, maximum: 20000, description: 'For wait_for/wait. Default 5000.' },
}, ['action']);
export const BROWSER_TOOLS = [
  { name: 'screenshot', description: 'A JPEG of the page as the user sees it. Take one after a change to check how it looks. full_page captures the whole scrollable page; selector crops to one element; scale shrinks it.', inputSchema: obj({ full_page: { type: 'boolean' }, selector: { type: 'string' }, scale: { type: 'number', minimum: 0.2, maximum: 1 }, quality: { type: 'integer', minimum: 30, maximum: 95 } }) },
  { name: 'find', description: 'Find visible elements containing some text; returns a unique CSS selector, tag, text and position for each.', inputSchema: obj({ text: { type: 'string' }, limit: { type: 'integer', minimum: 1, maximum: 50 } }, ['text']) },
  { name: 'act', description: 'Interact with the page through real input events: a list of steps (click, type, fill, press, select, check, scroll, hover, wait_for…) run in order; stops at the first failure. Use it to open menus or states a change should cover, not to submit forms, send messages or buy anything.', inputSchema: obj({ steps: { type: 'array', minItems: 1, maxItems: 50, items: STEP } }, ['steps']) },
  { name: 'run_js', description: 'Run JavaScript in the page and get back what it returns, as JSON. The code is the body of an async function: use return; await works. world "main" sees the page\'s own variables; the default isolated world sees only the DOM. Use it to inspect or try something; save lasting changes with save_mod.', inputSchema: obj({ code: { type: 'string' }, world: { type: 'string', enum: ['isolated', 'main'] } }, ['code']) },
  { name: 'reload_tab', description: 'Reload the page and wait for it to load, to check that saved changes apply on a fresh load.', inputSchema: obj({ bypass_cache: { type: 'boolean' } }) },
  { name: 'navigate', description: 'Load another page of the same site in this tab and wait for it, to check a change there.', inputSchema: obj({ url: { type: 'string', description: 'A URL on the same site.' } }, ['url']) },
  { name: 'console_log', description: 'Console messages and uncaught exceptions of the page, with source locations. Capture starts on the first call (Chrome shows a "debugging" bar); reload or interact, then call again.', inputSchema: obj({ level: { type: 'string', enum: ['all', 'error', 'warning', 'info', 'log', 'debug'] }, limit: { type: 'integer', minimum: 1, maximum: 500 }, clear: { type: 'boolean' } }) },
  { name: 'network_log', description: 'Network requests of the page (URL, method, status, type, size, timing). Capture starts on the first call, like console_log.', inputSchema: obj({ filter: { type: 'string' }, status_min: { type: 'integer', minimum: 0, maximum: 999 }, limit: { type: 'integer', minimum: 1, maximum: 500 }, include_headers: { type: 'boolean' }, clear: { type: 'boolean' }, stop: { type: 'boolean' } }) },
];
const PAGE_TOOLS = [...TOOLS, ...BROWSER_TOOLS];
// Tools that wait on the page (input steps, loads) get longer than the relay's usual answer time.
const SLOW = new Set(['act', 'reload_tab', 'navigate', 'screenshot']);

export const CHROME_APP = 'mac:com.google.Chrome';
export const SAFARI_APPS = new Set(['mac:com.apple.Safari', 'mac:com.apple.SafariTechnologyPreview']);
export function browserSetupURL(app = CHROME_APP) {
  return `https://beedazzle.app/?browser=${SAFARI_APPS.has(app) ? 'safari' : 'chrome'}#extension`;
}
export class BrowserSetupError extends Error {
  constructor(app = CHROME_APP, message = 'Connect the BeeDazzle Chrome extension first.') {
    super(`${message} Open ${browserSetupURL(app)} for setup.`);
    this.code = 'browser_setup_required'; this.app = app; this.setupURL = browserSetupURL(app);
  }
}
export function requireBrowserExtension(app, { allowChrome = false } = {}) {
  if (SAFARI_APPS.has(app)) throw new BrowserSetupError(app, 'Safari needs a Safari extension. This release includes the Chrome extension; see the browser setup guide for availability.');
  if (app === CHROME_APP && !allowChrome) throw new BrowserSetupError(app, 'Use the paired Chrome extension to change the page, not native app controls.');
}
export const BROWSER_INSTRUCTIONS = 'This request targets the existing Chrome web page through the paired extension. Render changes inside that page using save_mod CSS/JavaScript and preserve its existing controls. Do not open a separate window, popup, companion panel or replacement app unless the user explicitly requests one. Use get_page/query_page/find to inspect, and take a screenshot after a change to see how it looks before you answer. The tab and origin are pinned; do not redirect the task to another tab. Chrome settings and Web Store pages cannot be modified. JavaScript may require Allow User Scripts in the extension settings.';
export class BrowserBridge {
  constructor(relay, connected) { this.relay = relay; this.connected = connected; }
  async resolve(app = CHROME_APP) {
    requireBrowserExtension(app, { allowChrome: true });
    if (app !== CHROME_APP) throw new Error('Unsupported browser target.');
    if (!this.connected()) throw new BrowserSetupError(app);
    const result = await this.relay.call('__current_tab', {}, null, 10000);
    if (result.isError) throw new Error(`Chrome could not select a page: ${result.content}. Reload the updated BeeDazzle extension in chrome://extensions and keep a website open.`);
    let page; try { page = JSON.parse(result.content); } catch { throw new Error('Reload the updated BeeDazzle Chrome extension, then try again.'); }
    const url = new URL(page.url);
    if (page.protocol !== 'beedazzle-browser-1' || !Number.isInteger(page.tab_id) || page.tab_id < 0 || !['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw new Error('Open a regular website in Chrome and reload the updated BeeDazzle extension.');
    return { kind: 'browser', key: `browser:${page.tab_id}:${url.origin}`, displayKey: CHROME_APP, tabId: page.tab_id, origin: url.origin, title: String(page.title || url.hostname).slice(0, 200) };
  }
  async invoke(target, name, input) {
    if (!this.connected()) throw new Error('The Chrome extension disconnected. Reconnect it to continue on the same page.');
    if (name === 'discover_app') return { content: JSON.stringify({ app: CHROME_APP, name: 'Chrome', runtime: 'browser', title: target.title, origin: target.origin, engines: { dom: { connected: true, via: 'paired extension' }, panel: { available: false } }, tools: [...PAGE_TOOLS.map(t => t.name), 'undo'], instructions: BROWSER_INSTRUCTIONS }) };
    if (name === 'undo') return this.relay.call('undo', {}, target);
    validateTool(name, input, PAGE_TOOLS);
    return this.relay.call(name, input, target, SLOW.has(name) ? 120000 : undefined);
  }
}
