// Assemble a local handoff. Keep app builds, account data and QA captures out of marketplace files.
import { readFile, writeFile, mkdir, copyFile, stat, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { pack } from './pack.mjs';
import { VERSION } from '../minecraft/addon/build.mjs';
import { pathToFileURL } from 'node:url';

export async function assemble(dest, jar, review) {
  const file = 'BeeDazzle-' + VERSION + '.jar';
  if ((await stat(jar)).size > 1500000) throw Error('Supply the BeeDazzle add-on alone.');
  const data = await readFile(jar);
  if (
    data.toString('hex', 0, 4) !== '504b0304' ||
    !data.includes(Buffer.from('app/beedazzle/minecraft/Launcher.class')) ||
    data.includes(Buffer.from('net/minecraft/'))
  )
    throw Error('Expected the launcher add-on without game files.');
  await mkdir(dest, { recursive: true });
  if ((await readdir(dest)).length) throw Error('Use a new empty directory to keep the kit isolated.');
  const index = await pack(dest);
  for (const d of ['Guide', 'Minecraft']) await mkdir(join(dest, d));
  const root = resolve(import.meta.dirname, '../..');
  for (const [from, to] of [
    ['mods/guide/start.html', 'Start here.html'],
    ['mods/guide/start.js', 'Guide/start.js'],
    ['mods/guide/studio.css', 'Guide/studio.css'],
    ['docs/SHOWCASE.md', 'Guide/SHOWCASE.md'],
    ['mods/minecraft/README.md', 'Minecraft/README.md'],
  ])
    await copyFile(join(root, from), join(dest, to));
  if (review) {
    const lists = 'Listing images';
    const samples = [];
    await mkdir(join(dest, lists));
    for (const { key, name, kind, sites, app, app_name } of index) {
      const image = key + '.jpg';
      const jpeg = await readFile(join(review, lists, image));
      if (jpeg.length > 512 * 1024 || jpeg.readUIntBE(0, 3) !== 0xffd8ff)
        throw Error('Expected a Hub-sized JPEG for ' + key);
      await writeFile(join(dest, lists, image), jpeg);
      samples.push({
        key,
        name,
        label:
          kind === 'site'
            ? new URL(sites[0]).host
            : app === 'minecraft-java'
              ? 'Minecraft Java'
              : app_name + ' desktop',
      });
    }
    const hasChecks = (await readdir(review)).includes('Checks');
    if (hasChecks) {
      await mkdir(join(dest, 'Checks'));
      for (const f of ['Results.md', 'Desktop.png', 'F8.png', 'Linux.png', 'Windows.png'])
        await copyFile(join(review, 'Checks', f), join(dest, 'Checks', f));
    }
    const guide = join(dest, 'Guide', 'start.js');
    await writeFile(
      guide,
      (await readFile(guide, 'utf8')) + '\nshowListings(' + JSON.stringify(samples) + ', ' + hasChecks + ');\n',
    );
  }
  await writeFile(join(dest, 'Minecraft', file), data);
  const sha = createHash('sha256').update(data).digest('hex');
  await writeFile(join(dest, 'Minecraft', 'SHA256.txt'), sha + '  ' + file + '\n');
  return { changes: index.length, jar: file, sha };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (![4, 5].includes(process.argv.length))
    throw Error('Use node mods/scripts/kit.mjs EMPTY_FOLDER ADDON_JAR [REVIEW_FOLDER]');
  console.log(
    await assemble(resolve(process.argv[2]), resolve(process.argv[3]), process.argv[4] && resolve(process.argv[4])),
  );
}
