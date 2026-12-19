import { readFileSync } from 'node:fs';
import { localFeatured } from '../../desktop/featured-files.mjs';

export function siteFiles(key) {
  const { name, matches, css, js } = localFeatured(key);
  const manifest = { kind: 'site', name, matches, license: 'All rights reserved' };
  const readme = new URL('../../extension/featured/' + key + '/README.md', import.meta.url);
  return {
    'mod.json': JSON.stringify(manifest, null, 2) + '\n',
    'README.md': readFileSync(readme, 'utf8').replaceAll('\r\n', '\n'),
    ...(css ? { 'style.css': css } : {}),
    ...(js ? { 'script.js': js } : {}),
  };
}
