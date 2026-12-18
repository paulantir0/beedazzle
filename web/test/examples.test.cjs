// The landing shows each example mock as two pictures (src/components/examples/images), taken by
// `npm run render:examples`. This fails when a mock changed since then, so the pictures can't go stale.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const path = require('node:path')

test('every example mock has up-to-date pictures', () => {
  const run = spawnSync(process.execPath, [path.join(__dirname, '../scripts/check-examples.mjs')], { encoding: 'utf8' })
  assert.equal(run.status, 0, run.stderr)
})
