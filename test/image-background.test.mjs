import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Attachments } from '../desktop/attachments.mjs';
import { NativeMods, rpc } from '../desktop/core.mjs';
import { IMAGE_MARKER, retainedImages } from '../desktop/image-background.mjs';
import { RunProgress } from '../desktop/progress.mjs';
import { saveMedia, readMedia, pruneMedia, MEDIA_NAME } from '../desktop/media.mjs';

const data = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4f8viPwAH/gMRC61SqwAAAABJRU5ErkJggg==';
const image = { name: 'background.png', mime: 'image/png', data };
const design = { name: 'Uploaded background', css: `body{background-image:url("${IMAGE_MARKER}")}` };
function fixture() {
  const state = { mods: {}, history: {} }, calls = [], saved = []; let fail = false;
  const mods = new NativeMods(state, async () => { if (fail) throw Error('disk full'); saved.push(structuredClone(state)); }, async (target, name, args) => { calls.push({ target, name, ...args }); return { content: 'ok' }; });
  return { mods, state, calls, saved, fail: () => { fail = true; } };
}
test('attached image bytes go directly to the renderer and stay out of agent tool results', async () => {
  const { mods, state, calls, saved } = fixture();
  const result = await mods.saveImage('discord:installed', design, image);
  assert(!result.content.includes(data)); assert(!JSON.stringify(mods.list('discord:installed')).includes(data));
  assert(calls[0].mods[0].css.includes('data:image/png;base64,' + data));
  const id = mods.list('discord:installed')[0].id;
  await mods.change('discord:installed', 'save_mod', { ...design, id, css: design.css + 'body{background-size:cover}' });
  assert.equal(Object.keys(state.images).length, 1); assert.equal(state.history['discord:installed'].length, 2);
  assert(calls.at(-1).mods[0].css.includes(data), 'editing CSS retains the attached asset');
  const restored = new NativeMods(structuredClone(saved.at(-1)), async () => {}, async (_t, _n, input) => { assert(input.mods[0].css.includes(data)); return { content: 'ok' }; });
  await restored.reapply('discord:installed');
  await mods.undo('discord:installed'); assert.equal(mods.list('discord:installed')[0].css, design.css);
  await mods.undo('discord:installed'); assert.deepEqual(mods.list('discord:installed'), []); assert.deepEqual(state.images, {});
});
test('image changes roll back failed persistence and cannot borrow an arbitrary asset ID', async () => {
  const { mods, state, fail } = fixture(); fail();
  await assert.rejects(mods.saveImage('discord:installed', design, image), /so it was undone/);
  assert.equal(state.images, undefined); assert.deepEqual(mods.list('discord:installed'), []);
  await assert.rejects(mods.change('notion:installed', 'save_mod', design), /save_image_background/);
  await assert.rejects(mods.saveImage('discord:installed', { name: 'No marker', css: 'body{}' }, image), /Include/);
  assert.deepEqual(retainedImages({ x: [{ image: { id: 'a' } }] }, { x: [[{ image: { id: 'b' } }]] }, { a: 1, b: 2, c: 3 }), { a: 1, b: 2 });
});
test('image preparation checks ownership, decodes once and stops after request cancellation', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'beedazzle-image-'));
  try {
    const file = path.join(dir, 'background.png'); await fs.writeFile(file, Buffer.from(data, 'base64'));
    let previews = 0, resolve; const attachments = new Attachments(async () => { previews++; return { image: data }; });
    const batch = await attachments.capture([file]), id = attachments.list(batch)[0].id;
    assert.deepEqual(await attachments.prepareImage(batch, id), image);
    await attachments.prepareImage(batch, id); assert.equal(previews, 1);
    const other = await attachments.capture([]); await assert.rejects(attachments.prepareImage(other, id), /attached to this request/);
    const pending = new Attachments(() => new Promise(done => { resolve = done; }));
    const pendingBatch = await pending.capture([file]); const prepared = pending.prepareImage(pendingBatch, pending.list(pendingBatch)[0].id);
    pending.release(pendingBatch); resolve({ image: data }); await assert.rejects(prepared, /request ended/);
    attachments.release(batch); await assert.rejects(attachments.prepareImage(batch, id), /request has ended/);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});
test('progress reports active work, tool failures and long silence without ending the run', async () => {
  let now = 0, notifications = 0; const progress = new RunProgress({ target: 'discord:installed', now: () => now, notify: () => notifications++ });
  let release; const work = progress.tool('save_image_background', () => new Promise(done => { release = done; }));
  assert(progress.snapshot().text.includes('Applying your image'));
  now = 500; release({ content: 'saved' }); await work;
  assert(progress.snapshot().text.includes('Change saved'));
  now = 1_800_500; assert(progress.snapshot().detail.includes('No new app activity for 1800s')); assert.equal(progress.snapshot().elapsed_seconds, 1800);
  await progress.tool('query_page', async () => ({ isError: true })); assert(progress.snapshot().detail.includes('reported a problem'));
  assert.equal(progress.snapshot().calls, 2); assert(notifications >= 4);
});
test('progress keeps a plain-words trace of each tool call, with what it was given and what went wrong', async () => {
  let now = 0; const progress = new RunProgress({ target: 'discord:installed', app: 'Discord', now: () => now });
  await progress.tool('query_page', async () => { now += 300; return { content: 'ok' }; }, { selector: '.member-list' });
  await progress.tool('run_js', async () => ({ isError: true, content: [{ type: 'text', text: 'The window went away.' }] }), { code: 'return 1' });
  await assert.rejects(progress.tool('save_mod', async () => { throw new Error('Saving failed.'); }, { name: 'Hide it', css: '.x{display:none}', js: 'x()' }));
  await progress.tool('some_new_tool', async () => ({}));
  assert.deepEqual(progress.snapshot().steps.map(({ what, detail, ok, ms, error }) => [what, detail, ok, ms, error]), [
    ['Looked for things on Discord’s screen', '.member-list', true, 300, undefined],
    ['Looked inside Discord', 'return 1', false, 0, 'The window went away.'],
    ['Saved the change “Hide it”', '.x{display:none}\n\nx()', false, 0, 'Saving failed.'],
    ['Used one of BeeDazzle’s tools in Discord', undefined, true, 0, undefined],
  ]);
  // A running call shows as not finished yet, and long details are cut short.
  let release; const work = progress.tool('run_js', () => new Promise(done => { release = done; }), { code: 'x'.repeat(5000) });
  const running = progress.steps().at(-1);
  assert.deepEqual([running.ok, running.detail.length < 2100], [null, true]);
  release({ content: 'done' }); await work;
  assert.equal(progress.steps().at(-1).ok, true);
});
test('a step says what the agent meant it for, guesses from its code without that, and folds repeats', async () => {
  const ok = async () => ({ content: 'ok' }), progress = new RunProgress({ target: 'app:obsidian', app: 'Obsidian' });
  await progress.tool('list_windows', ok, {});
  for (const c of ['return document.title', 'return document.querySelectorAll("nav").length', 'return 1']) await progress.tool('run_js', ok, { code: c });
  await progress.tool('run_js', ok, { code: 'document.body.style.fontSize = "18px"' });
  await progress.tool('run_js', ok, { code: 'document.querySelector("button").click()' });
  await progress.tool('run_js', ok, { code: 'x', summary: '  find the  message box. ' });
  await progress.tool('act', ok, { operation: 'press', key: 'Escape' });
  await progress.tool('run_js', async () => ({ isError: true }), { code: 'return 2' });
  await progress.tool('run_js', ok, { code: 'return 3' });
  const steps = progress.steps();
  assert.deepEqual(steps.map(s => [s.what, s.ok]), [
    ['Found Obsidian’s windows', true], ['Looked inside Obsidian 3 times', true], ['Tried a change in Obsidian', true],
    ['Tried something out in Obsidian', true], ['Find the message box', true], ['Pressed Escape in Obsidian', true],
    ['Looked inside Obsidian', false], ['Looked inside Obsidian', true],
  ]);
  // A folded step keeps every call's code, and nothing beyond the shape the windows read.
  assert.equal(steps[1].detail, 'return document.title\n\nreturn document.querySelectorAll("nav").length\n\nreturn 1');
  assert.deepEqual(Object.keys(steps[1]).sort(), ['at', 'detail', 'id', 'ms', 'ok', 'result', 'tool', 'what']);
  const page = new RunProgress({ target: 'browser:1:https://example.com', page: true }), nameless = new RunProgress({ target: 'app:x' });
  await page.tool('act', ok, { steps: [{ action: 'click', selector: 'a' }, { action: 'type', text: 'hi' }, { action: 'click' }] });
  await page.tool('run_js', ok, { code: 'return 1' });
  await nameless.tool('run_js', ok, { code: 'return 1' });
  assert.deepEqual([...page.steps(), ...nameless.steps()].map(s => s.what), ['Clicked and typed on the page', 'Looked through the page', 'Looked inside the app']);
});
test('code-running tools take an optional summary that the tool never sees', async () => {
  const tools = [{ name: 'run_js', description: '', inputSchema: { type: 'object', properties: { code: { type: 'string' } }, required: ['code'], additionalProperties: false } },
    { name: 'list_mods', description: '', inputSchema: { type: 'object', properties: {}, required: [], additionalProperties: false } }];
  const listed = (await rpc({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, null, { tools })).result.tools;
  assert.deepEqual(listed.map(t => Object.keys(t.inputSchema.properties)), [['code', 'summary'], []]);
  assert.deepEqual(Object.keys(tools[0].inputSchema.properties), ['code']);
  const calls = [];
  const call = async (name, args, about) => { calls.push([name, args, about]); return { content: 'ok' }; };
  await rpc({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'run_js', arguments: { code: 'return 1', summary: 'Measure the sidebar' } } }, call, { tools });
  const refused = await rpc({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'list_mods', arguments: { summary: 'x' } } }, call, { tools });
  assert.deepEqual(calls, [['run_js', { code: 'return 1' }, { summary: 'Measure the sidebar' }]]);
  assert.deepEqual([refused.result.isError, refused.result.content[0].text], [true, 'Unexpected argument: summary.']);
});
test('a running step says what it is doing now; notes sit between steps; the reply is not a note too', async () => {
  let now = 1000; const progress = new RunProgress({ target: 'discord', app: 'Discord', now: () => now });
  let release; const work = progress.tool('run_js', () => new Promise(done => { release = done; }), { code: 'return 1' });
  assert.deepEqual(['what', 'ok', 'at'].map(k => progress.steps()[0][k]), ['Looking inside Discord', null, 1000]);
  now = 1400; release({ content: [{ type: 'text', text: '42' }] }); await work;
  assert.deepEqual(['what', 'ok', 'ms', 'result'].map(k => progress.steps()[0][k]), ['Looked inside Discord', true, 400, '42']);
  let press; const pressing = progress.tool('act', () => new Promise(done => { press = done; }), { steps: [{ action: 'click' }, { action: 'type' }] });
  assert.equal(progress.steps()[1].what, 'Clicking and typing in Discord'); press({ content: 'ok' }); await pressing;
  progress.note('think', '**Planning**\n\n\n\nThe sidebar is a nav.'); progress.note('think', '**Planning**\n\n\n\nThe sidebar is a nav.');
  progress.note('say', 'I made the text bigger.'); progress.note('shout', 'x');
  assert.deepEqual(progress.steps().slice(2).map(s => [s.note, s.what]), [['think', 'Planning\n\nThe sidebar is a nav.'], ['say', 'I made the text bigger.']]);
  progress.finish('I made the text bigger. It stays when Discord reopens.');
  assert.deepEqual(progress.steps().map(s => s.note || s.what), ['Looked inside Discord', 'Clicked and typed in Discord', 'think']);
});

test('the trace carries each tool, its arguments, the screenshots it took and the tokens so far', async () => {
  const kept = [];
  const progress = new RunProgress({ target: 'discord:installed', app: 'Discord', saveImage: async (data, mime) => { kept.push([data, mime]); return `00000000-0000-4000-8000-00000000000${kept.length}.png`; } });
  const shot = async () => ({ content: [{ type: 'image', mimeType: 'image/png', data: 'iVBORw0KGgo=' }] });
  await progress.tool('screenshot_app', shot, { app: 'discord' });
  await progress.tool('save_mod', async () => ({ content: 'Saved.' }), { name: 'Narrow list', description: 'Icons at 36px', css: 'nav { width: 56px }', summary: 'Save it' });
  await progress.tool('screenshot_app', shot, { app: 'discord' });
  progress.usage({ tokens: 38400, usd: 0.42 });
  const steps = progress.steps();
  assert.deepEqual(steps.map(s => s.tool), ['screenshot_app', 'save_mod', 'screenshot_app']);
  // Code, CSS and the summary are shown elsewhere: the arguments leave them out.
  assert.deepEqual(JSON.parse(steps[1].input), { name: 'Narrow list', description: 'Icons at 36px' });
  assert.deepEqual(kept.map(k => k[1]), ['image/png', 'image/png']);
  assert.deepEqual(steps[0].shots, ['00000000-0000-4000-8000-000000000001.png']);
  // The first look after a save is what the agent saw of it, so the save step shows it too.
  assert.deepEqual(steps[1].shots, ['00000000-0000-4000-8000-000000000002.png']);
  assert.deepEqual(progress.snapshot().usage, { tokens: 38400, usd: 0.42 });
  progress.usage({ tokens: 51000 });
  assert.deepEqual(progress.snapshot().usage, { tokens: 51000 });
});

test('screenshots are kept as files under random names, read back only by name, and pruned oldest first', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'beedazzle-media-'));
  try {
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==', 'base64');
    const name = await saveMedia(dir, png.toString('base64'), 'image/png');
    assert.match(name, MEDIA_NAME);
    assert.deepEqual(await readMedia(dir, name), { data: png, type: 'image/png' });
    for (const bad of ['../chats.json', 'x.png', `${name}/..`, name.replace('.png', '.svg')]) await assert.rejects(readMedia(dir, bad), /Unknown picture/);
    await assert.rejects(saveMedia(dir, png, 'image/svg+xml'), /Only PNG/);
    const names = [name];
    for (let i = 0; i < 4; i++) { await new Promise(r => setTimeout(r, 15)); names.push(await saveMedia(dir, png, 'image/png', { files: 100, bytes: 1e9 })); }
    await pruneMedia(dir, { files: 3, bytes: 1e9 });
    const left = (await fs.readdir(dir)).sort();
    assert.deepEqual(left, names.slice(-3).sort());
    await assert.rejects(readMedia(dir, names[0]), /no longer kept/);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});
