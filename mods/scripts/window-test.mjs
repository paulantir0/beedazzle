// Run the shared desktop UI and real Minecraft command handler against a temporary world link.
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';
import { Minecraft } from '../../desktop/host/minecraft.mjs';
import { MockShell } from '../../desktop/host/dev/mock-shell.mjs';
import { Shell } from '../../desktop/host/shell.mjs';
import { createUiServer } from '../../desktop/host/ui-server.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_PATH || 'playwright');
const dir = await mkdtemp(join(tmpdir(), 'window-game-'));
const shell = new MockShell({ empty: true }),
  id = '0123456789abcdef'.repeat(2);
const root = join(dir, 'beedazzle'),
  target = join(root, 'worlds', id);
const game = new Minecraft({ home: dir, now: () => 1000 });
const beat = async (state) => {
  await writeFile(
    join(root, 'active.json'),
    JSON.stringify({ v: 1, world: id, at: 1000, blocks: 0, gold: false, bees: false, restoring: false, ...state }),
  );
  await game.poll();
  shell.state.minecraft = game.status;
  shell.publish();
};
await mkdir(target, { recursive: true });
await beat();
shell.minecraft = game;
const types = [];
const base = shell.command.bind(shell);
shell.command = async (body) => {
  if (!body.type.startsWith('minecraft-')) return base(body);
  types.push(body.type);
  await Shell.prototype.command.call(shell, body);
  const saved = await readFile(join(target, 'switches.txt'), 'utf8');
  const gold = saved.includes('gold=1'),
    bees = saved.includes('bees=1'),
    restoring = saved.includes('restore=1');
  await beat({ gold, bees, restoring, blocks: gold || restoring ? 18 : 0 });
};
const repo = resolve(import.meta.dirname, '../..');
const ui = createUiServer({
  shell,
  uiDir: join(repo, 'desktop/host/ui'),
  assets: { icon: join(repo, 'desktop/assets/BeeDazzle.png'), beeCat: join(repo, 'extension/icons/cat-bee.png') },
  entry: '/start',
});
await ui.listen(Number(process.env.TEST_PORT || 0));
let browser;
try {
  browser = await chromium.launch({
    channel: 'chromium',
    headless: true,
    args: ['--disable-gpu', '--disable-background-networking'],
  });
  const page = await browser.newPage({ viewport: { width: 1170, height: 790 } });
  await page.route('**/*', (r) => (new URL(r.request().url()).hostname === '127.0.0.1' ? r.continue() : r.abort()));
  page.setDefaultTimeout(7000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('http://127.0.0.1:' + ui.port + '/start');
  const box = page.getByRole('region', { name: 'Minecraft changes' });
  const both = box.getByRole('button', { name: 'Apply Gold & honey' }),
    bees = box.getByRole('switch', { name: 'Bee arrows' }),
    gold = box.getByRole('switch', { name: 'Gold touch' });
  await box.waitFor();
  assert.equal(await gold.isChecked(), false);
  await both.click();
  await box.getByText('2 of 2 on').waitFor();
  assert.ok((await bees.isChecked()) && (await gold.isChecked()));
  if (process.env.QA_DIR) await box.screenshot({ path: join(process.env.QA_DIR, 'minecraft-panel.png') });
  await bees.press('Space');
  await box.getByText('1 of 2 on').waitFor();
  assert.equal(await bees.isChecked(), false);
  await box.getByRole('button', { name: 'Restore blocks' }).click();
  await box.getByText('Restoring…').waitFor();
  assert.ok(!(await gold.isChecked()));
  assert.equal(await readFile(join(target, 'switches.txt'), 'utf8'), 'beedazzle/1\ngold=0\nbees=0\nrestore=1\n');
  await beat({ at: -5000 });
  await box.waitFor({ state: 'detached' });
  assert.deepEqual(types, ['minecraft-preset', 'minecraft-rule', 'minecraft-rule']);
  assert.deepEqual(errors, []);
  console.log('PASS • desktop Apply, keyboard toggle, undo, status update and disconnect.');
} finally {
  await browser?.close();
  await ui.close();
  for (const t of shell.timers) clearTimeout(t);
  await rm(dir, { recursive: true, force: true });
  if (shell.mediaDir.startsWith(join(tmpdir(), 'beedazzle-preview-media-')))
    await rm(shell.mediaDir, { recursive: true, force: true });
}
