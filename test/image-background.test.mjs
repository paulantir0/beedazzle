import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Attachments } from '../desktop/attachments.mjs';
import { NativeMods } from '../desktop/core.mjs';
import { IMAGE_MARKER, retainedImages } from '../desktop/image-background.mjs';
import { RunProgress } from '../desktop/progress.mjs';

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
  await assert.rejects(mods.saveImage('discord:installed', design, image), /rolled back/);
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
  let now = 0; const progress = new RunProgress({ target: 'discord:installed', now: () => now });
  await progress.tool('query_page', async () => { now += 300; return { content: 'ok' }; }, { selector: '.member-list' });
  await progress.tool('run_js', async () => ({ isError: true, content: [{ type: 'text', text: 'The window went away.' }] }), { code: 'return 1' });
  await assert.rejects(progress.tool('save_mod', async () => { throw new Error('Saving failed.'); }, { name: 'Hide it', css: '.x{display:none}', js: 'x()' }));
  await progress.tool('some_new_tool', async () => ({}));
  assert.deepEqual(progress.snapshot().steps.map(({ what, detail, ok, ms, error }) => [what, detail, ok, ms, error]), [
    ['Looked for parts of the screen', '.member-list', true, 300, undefined],
    ['Ran code in the app to check or try something', 'return 1', false, 0, 'The window went away.'],
    ['Saved the change “Hide it”', '.x{display:none}\n\nx()', false, 0, 'Saving failed.'],
    ['Used “some new tool”', undefined, true, 0, undefined],
  ]);
  // A running call shows as not finished yet, and long details are cut short.
  let release; const work = progress.tool('run_js', () => new Promise(done => { release = done; }), { code: 'x'.repeat(5000) });
  const running = progress.steps().at(-1);
  assert.deepEqual([running.ok, running.detail.length < 2100], [null, true]);
  release({ content: 'done' }); await work;
  assert.equal(progress.steps().at(-1).ok, true);
});
