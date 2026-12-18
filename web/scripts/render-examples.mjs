// `npm --prefix web run render:examples`: photographs every example mock (src/components/examples/mocks)
// before and after, so the landing's cards are two pictures each instead of live pages. Run it after
// changing a mock; scripts/check-examples.mjs (in `npm test` and the build) fails until you do.
//
// Builds scripts/render-examples/index.html with the site's own Vite config (the landing's styles and
// fonts), opens it in headless Chrome (a throwaway profile, no port), and for each mock writes
// src/components/examples/images/<id>-<before|after>-<width>.webp at every width in WIDTHS, then
// manifest.json with a hash of each mock's files. The mocks are shown in light mode with reduced motion,
// so a mock's animation is caught in its own still state. `-- --only <id>` renders one mock.
// The meta of each mock (site, ask, what) goes into the manifest too: the landing reads it from there.

import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { build } from 'vite'
import { launch } from './chrome.mjs'
import { IMAGES, WIDTHS, currentHashes, mockIds } from './check-examples.mjs'

const web = resolve(import.meta.dirname, '..')
const argv = process.argv.slice(2)
const only = argv.includes('--only') ? argv[argv.indexOf('--only') + 1] : null
/** WebP quality: text stays clean at 80 (blocky edges show from about 70) and the set is a fifth smaller than at 86. */
const QUALITY = 80
const ORIGIN = 'https://render.test'

const out = mkdtempSync(join(tmpdir(), 'bd-render-examples-'))
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

try {
  await build({
    root: web,
    configFile: join(web, 'vite.config.ts'),
    mode: 'production',
    logLevel: 'warn',
    build: { outDir: out, emptyOutDir: true, copyPublicDir: false, rollupOptions: { input: join(web, 'scripts/render-examples/index.html') } },
  })

  const b = await launch({ width: 720, height: 450 })
  await b.serve([out, join(web, 'public')], ORIGIN)
  await b.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }, { name: 'prefers-color-scheme', value: 'light' }] })
  await b.goto(`${ORIGIN}/scripts/render-examples/index.html`)
  const metas = await b.eval('window.metas')
  const ids = Object.keys(metas).filter((id) => !only || id === only)
  if (!ids.length) throw new Error(only ? `No mock called ${only}` : 'No mocks found')
  mkdirSync(IMAGES, { recursive: true })

  const shoot = async (id, after, scale, format = 'webp') => {
    await b.send('Emulation.setDeviceMetricsOverride', { width: 720, height: 450, deviceScaleFactor: scale, mobile: false })
    await b.eval(`show(${JSON.stringify(id)}, ${after})`)
    await sleep(150)
    const shot = await b.send('Page.captureScreenshot', { format, ...(format === 'webp' ? { quality: QUALITY } : {}), clip: { x: 0, y: 0, width: 720, height: 450, scale: 1 } })
    return Buffer.from(shot.data, 'base64')
  }

  let bytes = 0
  for (const id of ids) {
    for (const after of [false, true]) {
      for (const width of WIDTHS) {
        const file = join(IMAGES, `${id}-${after ? 'after' : 'before'}-${width}.webp`)
        const data = await shoot(id, after, width / 720)
        writeFileSync(file, data)
        bytes += data.length
      }
    }
    process.stdout.write(`${id} `)
  }
  process.stdout.write('\n')

  // The mocks keep their own sites' colors in both themes, so one set of pictures serves both. Say so
  // if a mock picks up the page's theme (it would look different on a dark landing before this change).
  const themed = []
  for (const id of ids) {
    for (const after of [false, true]) {
      await b.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }, { name: 'prefers-color-scheme', value: 'light' }] })
      const light = await shoot(id, after, 1, 'png')
      await b.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }, { name: 'prefers-color-scheme', value: 'dark' }] })
      const dark = await shoot(id, after, 1, 'png')
      if (!light.equals(dark)) themed.push(`${id} (${after ? 'after' : 'before'})`)
    }
  }
  await b.close()

  // Pictures of mocks that no longer exist go.
  const all = mockIds()
  for (const f of readdirSync(IMAGES)) {
    const m = /^(.+)-(before|after)-(\d+)\.webp$/.exec(f)
    if (m && (!all.includes(m[1]) || !WIDTHS.includes(+m[3]))) rmSync(join(IMAGES, f))
  }
  const manifestFile = join(IMAGES, 'manifest.json')
  const hashes = currentHashes()
  const previous = existsSync(manifestFile) ? JSON.parse(readFileSync(manifestFile, 'utf8')).mocks : {}
  const mocks = {}
  for (const id of all) {
    const entry = ids.includes(id) ? { hash: hashes[id], meta: metas[id] } : previous[id]
    if (entry) mocks[id] = entry
  }
  // Rows.tsx reads each card's words from here, so the landing never loads the mocks themselves.
  const note = 'Written by npm run render:examples: each mock\'s meta and the hash of the files its pictures show.'
  writeFileSync(manifestFile, JSON.stringify({ note, widths: WIDTHS, mocks }, null, 2) + '\n')
  console.log(`Rendered ${ids.length} mock(s), ${ids.length * 2 * WIDTHS.length} pictures, ${Math.round(bytes / 1024)} KB, into src/components/examples/images.`)
  if (themed.length) console.warn(`These change with the page's light/dark theme, but the pictures are light: ${themed.join(', ')}`)
} finally {
  rmSync(out, { recursive: true, force: true })
}
