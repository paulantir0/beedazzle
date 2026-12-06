// What the sign-in page says when Google sent someone back without signing in (src/lib/google.ts).
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { googleProblem } = require('../src/lib/google.ts')

test('no reason, no message', () => {
  assert.equal(googleProblem(null), '')
  assert.equal(googleProblem(''), '')
})

test('each reason the server sends has its own sentence, anything else is a plain failure', () => {
  for (const reason of ['cancelled', 'unverified', 'closed', 'rate_limited']) {
    assert.ok(googleProblem(reason).length > 10, reason)
    assert.notEqual(googleProblem(reason), googleProblem('failed'), reason)
  }
  assert.equal(googleProblem('failed'), "Google sign-in didn't finish. Try again.")
  assert.equal(googleProblem('<script>'), "Google sign-in didn't finish. Try again.")
})
