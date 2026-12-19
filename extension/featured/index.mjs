// Shared by the normal extension, desktop companion and Hub packer. Each entry
// is opt-in. All source, CSS and photographs ship inside both product bundles.
export const featured = Object.freeze([
  ['needle', 'Record room', 'open.spotify.com', 'Walk the aisles, flip through your albums and play a record on the stereo.', 'spotify'],
  ['liftoff', 'Liftoff', 'discord.com', 'A SpaceX launch behind your own Discord workspace.', 'discord'],
  ['shuffle', 'Next up', 'linear.app', 'Spin a wheel of real issues in the current Linear list.', 'linear'],
  ['orbit', 'Garden', 'x.com', 'Brush through swaying pixel vines, birds and butterflies. See account regions and quick follow controls on X.'],
  ['pollinate', 'Pollinate', 'x.com', 'A burst of bees and pollen drifts away from every Like.'],
  ['alpine', 'Last light', 'calendar.google.com', 'Mountain light, glass event cards and a swaying quarter-hour drag guide.'],
].map(([key, name, host, description, app = null]) => Object.freeze({ key, name, host, description, app })));

// Exact unmodified releases, shared by the desktop installer and both
// extension panels. Hash JSON.stringify([js, css]) after normalizing LF.
export const previousGarden = Object.freeze([
  '8c6332f45150836149741f4be73f34dec482a1395d3a3931bd83e0983a9e985d',
  'a49fc6b9fdf6f6f55cf1ad0933a8ca9cba865abedae827b5f02ef596ee37587c',
  '173fc46ff91154b64abb3b4ec7efb311fc10893edd730645a2b483f73acfab9e',
  '5c1f935ce2463a62a45298a60af550b3cd0ecd24086b5597bc3f8a48cd47d78e',
  '0477899f43799f013207942ad35727c58dd6137c2a166b7725bd3bdd0b788c9c',
]);

export function feature(key) {
  const item = featured.find(entry => entry.key === key);
  if (!item) throw new Error('Unknown BeeDazzle change.');
  return item;
}

export function partsFor(key) {
  feature(key);
  return [
    ...(key === 'pollinate' ? [] : ['style.css']),
    ...(key === 'liftoff' ? [] : [key === 'needle' ? 'room.min.js' : 'script.js']),
    ...(['liftoff', 'alpine'].includes(key) ? ['photo.avif'] : []),
  ];
}

// Only literal package paths selected from the list above are ever resolved.
export function contentFor(key, parts) {
  const { name, description, host } = feature(key);
  for (const path of partsFor(key)) {
    if (typeof parts[path] !== 'string' || !parts[path]) throw new Error('Missing packaged file for ' + name + '.');
  }
  const js = (parts[key === 'needle' ? 'room.min.js' : 'script.js'] || '').replaceAll('\r\n', '\n');
  let css = (parts['style.css'] || '').replaceAll('\r\n', '\n');
  if (parts['photo.avif']) css = css.replace('__PHOTO__', 'data:image/avif;base64,' + parts['photo.avif']);
  return { name, description, matches: ['https://' + host + '/*'], js, css };
}

async function readAsset(url) {
  if (url.protocol !== 'chrome-extension:') throw new Error('This change must be read from BeeDazzle.');
  const response = await fetch(url, { redirect: 'error', credentials: 'omit' });
  if (!response.ok) throw new Error('Could not read the packaged change. Reload BeeDazzle and try again.');
  if (!url.pathname.endsWith('.avif')) return response.text();
  const bytes = new Uint8Array(await response.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(binary);
}

export async function loadFeatured(key, read = readAsset) {
  const parts = await Promise.all(partsFor(key).map(async file => {
    const url = new URL('./' + key + '/' + file, import.meta.url);
    return [file, await read(url)];
  }));
  return contentFor(key, Object.fromEntries(parts));
}
