// The site's CSP has no blob: in img-src, so a picture loaded through a blob: URL never decodes.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { readdirSync, readFileSync } = require('node:fs')
const path = require('node:path')

const root = path.join(__dirname, '../..')
const src = path.join(root, 'web/src')

test('picked pictures are decoded without a blob: URL, which the CSP blocks', () => {
  const csp = readFileSync(path.join(root, 'ops/deploy/Caddyfile'), 'utf8').match(/img-src ([^;]+);/)
  assert.ok(csp && !csp[1].includes('blob:'))
  for (const file of readdirSync(src, { recursive: true })) {
    if (!/\.tsx?$/.test(file)) continue
    const code = readFileSync(path.join(src, file), 'utf8')
    assert.ok(!/createObjectURL\(file\)/.test(code), `${file} loads a picked file through a blob: URL`)
  }
  assert.match(readFileSync(path.join(src, 'hub/shot.ts'), 'utf8'), /createImageBitmap\(file/)
})
