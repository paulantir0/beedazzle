import { TOOLS, validateTool } from './core.mjs';

export const CHROME_APP = 'mac:com.google.Chrome';
export const BROWSER_INSTRUCTIONS = 'This request targets the existing Chrome web page through the paired extension. Render changes inside that page using save_mod CSS/JavaScript and preserve its existing controls. Do not open a separate window, popup, companion panel or replacement app unless the user explicitly requests one. Use get_page/query_page to inspect and verify. The tab and origin are pinned; do not redirect the task to another tab. Chrome settings and Web Store pages cannot be modified. JavaScript may require Allow User Scripts in the extension settings.';
export class BrowserBridge {
  constructor(relay, connected) { this.relay = relay; this.connected = connected; }
  async resolve() {
    if (!this.connected()) throw new Error('Connect the BeeDazzle Chrome extension first. Open the extension and choose Connect to my agent.');
    const result = await this.relay.call('__current_tab', {}, null, 10000);
    if (result.isError) throw new Error(`Chrome could not select a page: ${result.content}. Reload the updated BeeDazzle extension in chrome://extensions and keep a website open.`);
    let page; try { page = JSON.parse(result.content); } catch { throw new Error('Reload the updated BeeDazzle Chrome extension, then try again.'); }
    const url = new URL(page.url);
    if (page.protocol !== 'beedazzle-browser-1' || !Number.isInteger(page.tab_id) || page.tab_id < 0 || !['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw new Error('Open a regular website in Chrome and reload the updated BeeDazzle extension.');
    return { kind: 'browser', key: `browser:${page.tab_id}:${url.origin}`, displayKey: CHROME_APP, tabId: page.tab_id, origin: url.origin, title: String(page.title || url.hostname).slice(0, 200) };
  }
  async invoke(target, name, input) {
    if (!this.connected()) throw new Error('The Chrome extension disconnected. Reconnect it to continue on the same page.');
    if (name === 'discover_app') return { content: JSON.stringify({ app: CHROME_APP, name: 'Chrome', runtime: 'browser', title: target.title, origin: target.origin, engines: { dom: { connected: true, via: 'paired extension' }, panel: { available: false } }, tools: [...TOOLS.map(t => t.name), 'undo'], instructions: BROWSER_INSTRUCTIONS }) };
    if (name === 'undo') return this.relay.call('undo', {}, target);
    validateTool(name, input);
    return this.relay.call(name, input, target);
  }
}
