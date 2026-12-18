import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { NativeMods, rpc, equalSecret, validateTool } from '../desktop/core.mjs';
import { CHROME_APP } from '../desktop/browser.mjs';
import { MacBrowser, DIRECT_TOOLS, isDirect, isExtension } from '../desktop/mac-browser.mjs';

const safari = 'mac:com.apple.Safari', chrome = CHROME_APP;
const css = 'article { font-size: 22px !important }', change = { name: 'Read comfortably', css };
function fixture() {
  const calls = [], state = { mods: {}, history: {} };
  const mods = new NativeMods(state, async () => {}, () => assert.fail('native fallback'));
  class Sheet {
    replaceSync(css) { this.css = css; this.cssRules = css.includes('{') ? [{}] : []; }
  }
  const pages = {};
  const visit = (app, origin = 'https://daily.example') => {
    const document = { hidden: false, adoptedStyleSheets: [{ css: 'site' }] };
    const window = {}; window.top = window;
    pages[app] = vm.createContext({ document, window, location: new URL(origin + '/article?private=1'), CSSStyleSheet: Sheet });
    return document;
  };
  const host = async input => {
    calls.push(input);
    const context = pages['mac:' + input.bundle];
    return input.script ? JSON.parse(vm.runInContext(input.script, context)) : { origin: context.location.origin };
  };
  return { visit, calls, state, mods, pages, browser: new MacBrowser(host, mods) };
}

test('Mac tabs select their own document without pairing, and share neither styles nor Undo', async () => {
  const { visit, browser, state, calls } = fixture();
  const s = visit(safari), c = visit(chrome);
  const a = await browser.resolve(safari, 31);
  const b = await browser.resolve(chrome, 40);
  assert.equal(a.origin, b.origin);
  assert.notEqual(a.key, b.key);
  assert(isDirect(a) && !isExtension(a));
  assert(isExtension({ kind: 'browser', tabId: 30 }));
  assert(!JSON.stringify(a).includes('private'));
  await Promise.all([browser.invoke(a, 'save_mod', change), browser.invoke(b, 'save_mod', { name: 'Colour', css: 'body {color: blue}' })]);
  assert.equal(s.adoptedStyleSheets.at(-1).css, css);
  assert.equal(c.adoptedStyleSheets.at(-1).css, 'body {color: blue}');
  const [record] = JSON.parse((await browser.invoke(a, 'list_mods', {})).content);
  await browser.invoke(a, 'toggle_mod', { id: record.id, enabled: false });
  assert.equal(s.adoptedStyleSheets.length, 1);
  await browser.invoke(a, 'undo', {});
  assert.equal(s.adoptedStyleSheets.at(-1).css, css);
  await browser.invoke(a, 'delete_mod', { id: record.id });
  assert.equal(s.adoptedStyleSheets.length, 1);
  assert.equal(c.adoptedStyleSheets.length, 2);
  assert.deepEqual(state.mods[a.key], []);
  assert(calls.every(input => input.pid === (input.bundle === 'com.apple.Safari' ? 31 : 40)));
});

test('A page change or same-site tab switch cannot retarget a pending change', async () => {
  const { visit, browser, state } = fixture();
  visit(safari);
  const target = await browser.resolve(safari, 31);
  for (const origin of ['https://daily.example', 'https://daily.example:444', 'http://daily.example', 'https://other.example']) {
    const next = visit(safari, origin);
    await assert.rejects(browser.invoke(target, 'save_mod', change), /original|changed/);
    assert.equal(next.adoptedStyleSheets.length, 1);
  }
  assert.deepEqual(state.mods, {});
});

test('Only an opted-in foreground restore for a saved site reapplies, with no stacking on repeated visits', async () => {
  const { visit, browser, calls } = fixture();
  await browser.restore(chrome, 81);
  assert.equal(calls.length, 0);
  visit(chrome);
  const target = await browser.resolve(chrome, 81);
  await browser.invoke(target, 'save_mod', change);
  const other = visit(chrome, 'https://other.example');
  await browser.restore(chrome, 81);
  assert(!calls.at(-1).script);
  assert.equal(other.adoptedStyleSheets.length, 1);
  const fresh = visit(chrome);
  await browser.restore(chrome, 81);
  await browser.restore(chrome, 81);
  assert.deepEqual(Array.from(fresh.adoptedStyleSheets, sheet => sheet.css), ['site', css]);
  assert(calls.at(-1).automatic);
  const reopened = await browser.resolve(chrome, 81);
  assert.notEqual(reopened.doc, target.doc);
  await browser.invoke(reopened, 'undo', {});
  assert.equal(fresh.adoptedStyleSheets.length, 1);
});

test('Direct mode accepts only the dedicated CSS and inspection tools, without script or URL inputs', async () => {
  const { browser, visit, calls } = fixture();
  visit(safari);
  const target = await browser.resolve(safari, 2);
  const before = calls.length;
  for (const [name, args] of [
    ['run_js', { code: 'alert(1)' }], ['save_panel', {}], ['network_log', {}], ['get_page', { tab_id: 7 }],
    ['save_mod', { ...change, js: 'alert(1)' }], ['save_mod', { ...change, world: 'main' }],
    ...['@import "https://site.example";', 'p{background:u/**/rl(ref)}', 'p{background:image-set("remote" 1x)}', 'p{background:u\\72l(remote)}'].map(css => ['save_mod', { ...change, css }]),
  ]) await assert.rejects(browser.invoke(target, name, args));
  assert.equal(calls.length, before);
  const desc = JSON.parse((await browser.invoke(target, 'discover_app', {})).content);
  assert.deepEqual(desc.tools, DIRECT_TOOLS.map(t => t.name));
  const msg = { jsonrpc: '2.0', method: 'tools/call', id: 1, params: { name: 'save_mod', arguments: change } };
  const response = await rpc(msg, (name, args) => browser.invoke(target, name, args), { tools: DIRECT_TOOLS });
  assert(!response.result.isError);
  assert(!Object.hasOwn(DIRECT_TOOLS.find(t => t.name === 'save_mod').inputSchema.properties, 'js'));
});

test('Failure to apply or save leaves the previous page and revision intact', async () => {
  const { visit, browser, mods, state } = fixture();
  const doc = visit(safari);
  const target = await browser.resolve(safari, 7);
  await browser.invoke(target, 'save_mod', change);
  const before = structuredClone(state);
  await assert.rejects(browser.invoke(target, 'save_mod', { ...change, css: 'broken' }), /parse/);
  assert.deepEqual(state, before);
  mods.persist = async () => { throw new Error('disk full'); };
  await assert.rejects(browser.invoke(target, 'save_mod', { ...change, css: 'h1 { color: red }' }), /so it was undone/);
  assert.deepEqual(state, before);
  assert.equal(doc.adoptedStyleSheets.at(-1).css, css);
});

test('Unsupported browser, invalid PID, private URLs and denied permission fail closed', async () => {
  let count = 0;
  const browser = new MacBrowser(async () => { count++; throw new Error('Automation denied'); });
  await assert.rejects(browser.resolve('mac:com.apple.Notes', 30), /Choose/);
  await assert.rejects(browser.resolve(safari, 0), /Choose/);
  assert.equal(count, 0);
  await assert.rejects(browser.resolve(chrome, 30), /Automation denied/);
  assert.equal(count, 1);
  for (const origin of ['file:///private', 'chrome://settings', 'https://name:pass@site.example', 'https://chromewebstore.google.com', 'https://news.example/private']) {
    await assert.rejects(new MacBrowser(async () => ({ origin })).resolve(safari, 10), /regular/);
  }
});

test('Malformed Unicode credentials and inherited argument keys do not crash or pass validation', () => {
  assert.equal(equalSecret('a', 'é'), false);
  assert.throws(() => validateTool('query_page', Object.create({ selector: 'article' })), /Missing/);
  assert.throws(() => validateTool('get_page', { constructor: 'x' }), /Unexpected/);
});

test('A covered Safari window can receive explicit requests but hidden pages cannot auto-restore', async () => {
  const { visit, browser } = fixture();
  const doc = visit(safari);
  doc.hidden = true;
  const target = await browser.resolve(safari, 31);
  await browser.invoke(target, 'save_mod', change);
  assert.equal(doc.adoptedStyleSheets.at(-1).css, css);
  const hidden = visit(safari); hidden.hidden = true;
  await assert.rejects(browser.restore(safari, 31), /original/);
  assert.equal(hidden.adoptedStyleSheets.length, 1);
  hidden.hidden = false;
  await browser.restore(safari, 31);
  assert.equal(hidden.adoptedStyleSheets.at(-1).css, css);
});
