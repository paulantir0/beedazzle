// Are the landing's example pictures up to date with the mocks they show? `node scripts/check-examples.mjs`
// exits 1, naming the mocks, when a mock changed (or is new) since `npm run render:examples` last
// photographed it, or a picture is missing. Run by `npm test` and before every build.

import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const web = resolve(import.meta.dirname, '..')
export const MOCKS = join(web, 'src/components/examples/mocks')
export const IMAGES = join(web, 'src/components/examples/images')
/** The pictures' widths in pixels: a 520px card at 1x and 2x (340px phone cards use them at 1.5x and 3x). */
export const WIDTHS = [520, 1040]

export function mockIds() {
  return readdirSync(MOCKS)
    .filter((f) => f.endsWith('.tsx'))
    .map((f) => f.slice(0, -4))
    .sort()
}

/** A hash of everything that draws each mock: its files in mocks/ (`<id>.tsx`, `<id>.css`, `<id>-*`). */
export function currentHashes() {
  const files = readdirSync(MOCKS).sort()
  const out = {}
  for (const id of mockIds()) {
    const h = createHash('sha256')
    for (const f of files.filter((f) => f.startsWith(`${id}.`) || f.startsWith(`${id}-`))) {
      h.update(f)
      h.update('\0')
      // Line endings don't change the picture (a Windows checkout may have CRLF).
      h.update(readFileSync(join(MOCKS, f), 'utf8').replace(/\r\n/g, '\n'))
      h.update('\0')
    }
    out[id] = h.digest('hex').slice(0, 16)
  }
  return out
}

export function staleExamples() {
  const manifestFile = join(IMAGES, 'manifest.json')
  const rendered = existsSync(manifestFile) ? JSON.parse(readFileSync(manifestFile, 'utf8')).mocks || {} : {}
  const problems = []
  for (const [id, hash] of Object.entries(currentHashes())) {
    if (rendered[id]?.hash !== hash) problems.push(`${id}: ${rendered[id] ? 'changed since its pictures were rendered' : 'has no pictures yet'}`)
    else
      for (const state of ['before', 'after'])
        for (const w of WIDTHS) if (!existsSync(join(IMAGES, `${id}-${state}-${w}.webp`))) problems.push(`${id}: ${id}-${state}-${w}.webp is missing`)
  }
  return problems
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const problems = staleExamples()
  if (problems.length) {
    console.error(`The landing's example pictures are out of date:\n  ${problems.join('\n  ')}\nRun: npm --prefix web run render:examples (then commit src/components/examples/images).`)
    process.exit(1)
  }
}
