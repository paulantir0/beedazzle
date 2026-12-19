import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { feature } from '../../extension/featured/index.mjs';
import { siteFiles } from './files.mjs';
import { catalog } from '../catalog.mjs';

const game = (name) => readFileSync(join(import.meta.dirname, '../minecraft/', name), 'utf8').replaceAll('\r\n', '\n');
const asApp = (name, app, app_name, license, files) => ({
  ...files,
  'mod.json': JSON.stringify({ kind: 'app', name, app, app_name, license }, null, 2) + '\n',
});
export function offerings() {
  const offers = [];
  for (const [key, [, , description]] of Object.entries(catalog))
    offers.push({ key, description, files: siteFiles(key) });
  // Desktop variants carry exactly the same executable files as their site equivalents.
  const appNames = { discord: 'Discord', spotify: 'Spotify', linear: 'Linear' };
  for (const { key, description, files } of offers.slice()) {
    const { app, name } = feature(key);
    if (!app) continue;
    const appName = appNames[app];
    if (!appName) throw new Error('Missing desktop name for ' + key);
    const { 'mod.json': manifest, ...payload } = files;
    const { license } = JSON.parse(manifest);
    offers.push({
      key: key + '-desktop',
      description: appName + ' desktop · ' + description,
      files: asApp(name, app, appName, license, payload),
    });
  }
  offers.push({
    key: 'gold-and-honey',
    description: 'Turn blocks to gold on contact and send twelve bees out of every arrow impact.',
    files: asApp('Gold & honey', 'minecraft-java', 'Minecraft: Java Edition', 'All rights reserved', {
      'minecraft.json': game('minecraft.json'),
      'README.md': game('README.md'),
    }),
  });
  return offers.map(({ key, files, description }) => {
    const manifest = JSON.parse(files['mod.json']);
    return { key, draft: { ...manifest, description, files } };
  });
}
