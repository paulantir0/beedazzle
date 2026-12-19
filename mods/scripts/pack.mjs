// Make reviewable files and local draft request bodies. This module never submits a draft.
import { writeFile, readFile, mkdir, copyFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { cleanFiles, readManifest, filesSha } from '../../server/src/hub.js';
import { readPreset } from '../../desktop/host/minecraft.mjs';
import { offerings } from './offerings.mjs';
import { jsCode, cssCode, undoCode } from '../../extension/shared.js';

const save = (path, data) => writeFile(path, JSON.stringify(data, null, 2) + '\n');
export function validate(draft) {
  const files = cleanFiles(draft.files, draft.kind);
  const m = readManifest(files, draft.kind);
  const topical =
    draft.kind === 'site' ? JSON.stringify(m.matches) === JSON.stringify(draft.matches) : m.app === draft.app;
  if (!topical) throw Error('Inconsistent mod target');
  if (m.app === 'minecraft-java') readPreset(files);
  if (draft.kind === 'app' && Object.values(files).some((text) => Buffer.byteLength(text) > 100000))
    throw Error('Over the desktop file limit');
  if (files['style.css']?.includes('__PHOTO__')) throw Error('Missing photo');
  return filesSha(files);
}

export function runtime(key, draft) {
  const { name, files } = draft;
  const id = 'studio-' + key;
  const mod = { id, name, css: files['style.css'], js: files['script.js'] };
  // The main extension periodically reconciles its own style tags. Let testers use
  // Studio alongside it without the main extension removing Studio's styles.
  const ownStyles = (source) =>
    source
      .replaceAll('data-beedazzle', 'data-local-bdstudio')
      .replaceAll('.dataset.beedazzle', '.dataset.localBdstudio');
  const start = (mod.css ? ownStyles(cssCode(mod)) + ';\n' : '') + (mod.js ? jsCode(mod) + ';\n' : '');
  return { id, start, stop: ownStyles(undoCode(id)) + ';\n' };
}

export async function pack(dest) {
  const browser = join(dest, 'Browser');
  await mkdir(dest, { recursive: true });
  for (const name of ['Hub', 'Drafts', 'Browser', 'Browser/changes']) {
    await mkdir(join(dest, name), { recursive: true });
  }
  const cards = [],
    index = [];
  for (const { key, draft } of offerings()) {
    const sha = validate(draft);
    const folder = join(dest, 'Hub', key);
    await mkdir(folder, { recursive: true });
    for (const [file, code] of Object.entries(draft.files)) await writeFile(join(folder, file), code);
    await save(join(dest, 'Drafts', key + '.json'), draft);
    index.push({
      key,
      name: draft.name,
      kind: draft.kind,
      app: draft.app,
      app_name: draft.app_name,
      sites: draft.matches,
      license: draft.license,
      sha,
      description: draft.description,
      files: Object.fromEntries(
        Object.entries(draft.files).map(([name, code]) => [name, createHash('sha256').update(code).digest('hex')]),
      ),
    });
    if (draft.kind !== 'site') continue;
    const { id, start, stop } = runtime(key, draft);
    await writeFile(join(browser, 'changes', key + '.js'), start);
    await writeFile(join(browser, 'changes', key + '-off.js'), stop);
    const host = new URL(draft.matches[0]).host;
    cards.push({ key, id, host, name: draft.name, match: draft.matches[0], description: draft.description });
  }
  await save(join(dest, 'catalog.json'), index);
  const icons = {};
  for (const size of [16, 32, 48, 128]) {
    const file = 'icon-' + size + '.png';
    icons[size] = file;
    await copyFile(join(import.meta.dirname, '../../extension/icons', file), join(browser, file));
  }
  await save(join(browser, 'manifest.json'), {
    manifest_version: 3,
    icons,
    name: 'BeeDazzle • Studio',
    version: '1.0.0',
    description: 'Try six BeeDazzle changes locally. Each site is off until you choose it.',
    background: { service_worker: 'room.js', type: 'module' },
    permissions: ['scripting'],
    optional_host_permissions: [...new Set(cards.map((c) => c.match))],
    action: { default_icon: icons, default_title: 'BeeDazzle changes', default_popup: 'index.html' },
  });
  await save(join(browser, 'cards.json'), cards);
  await mkdir(join(browser, 'featured/needle'), { recursive: true });
  for (const file of ['asset.js', 'record-room.bin']) {
    await copyFile(join(import.meta.dirname, '../../extension/featured/needle', file), join(browser, 'featured/needle', file));
  }
  for (const p of ['index.html', 'style.css', 'switches.js', 'room.js']) {
    await copyFile(join(import.meta.dirname, '../browser', p), join(browser, p));
  }
  return index;
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  if (!process.argv[2]) throw Error('Give a new local output directory.');
  const data = await pack(resolve(process.argv[2]));
  for (const m of data) console.log(m.key, m.sha.slice(0, 12));
}
