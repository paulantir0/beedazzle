// Where sign-in sends you afterwards (src/lib/next.ts). Node 24 loads the .ts directly.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { safeNext, nextQuery } = require('../src/lib/next.ts')

test('a same-site path is kept, anything else falls back', () => {
  assert.equal(safeNext('/dashboard/ips'), '/dashboard/ips')
  assert.equal(safeNext(null), '/dashboard')
  assert.equal(safeNext('//evil.example'), '/dashboard')
  assert.equal(safeNext('https://evil.example/'), '/dashboard')
  assert.equal(safeNext('/\\evil.example'), '/dashboard')
})

test('a nested sign-in page is unwrapped to where it was going', () => {
  // The address from the bug: /signin?next=%2Fsignin%3Fnext%3D%252Fdashboard%252Fips
  const nested = new URLSearchParams('next=%2Fsignin%3Fnext%3D%252Fdashboard%252Fips').get('next')
  assert.equal(safeNext(nested), '/dashboard/ips')
  assert.equal(safeNext('/signin?next=' + encodeURIComponent('/signin?next=' + encodeURIComponent('/dashboard/sites'))), '/dashboard/sites')
  assert.equal(safeNext('/signin'), '/dashboard')
  assert.equal(safeNext('/signin?next=' + encodeURIComponent('//evil.example')), '/dashboard')
})

test('nextQuery leaves out the default', () => {
  assert.equal(nextQuery('/dashboard'), '')
  assert.equal(nextQuery('/dashboard/ips'), '?next=%2Fdashboard%2Fips')
})
