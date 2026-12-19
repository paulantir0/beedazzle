const { test } = require('node:test')
const assert = require('node:assert/strict')
const { browseKind, canPair, isPublic, listings } = require('../src/hub/platforms.ts')

const common = { handle: 'studio', name: 'Record room', visibility: 'public', head: 1, removed: null }
const web = { ...common, id: 'web', kind: 'site', matches: ['https://open.spotify.com/*'] }
const desktop = { ...common, id: 'desktop', kind: 'app', app: 'spotify' }

test('the public catalog defaults to both platforms and honors old site and app filters', () => {
  const filter = (input) => browseKind(new URLSearchParams(input))
  assert.equal(filter(''), 'all')
  assert.equal(filter('q=record+room&sort=stars'), 'all')
  assert.equal(filter('kind=site'), 'site')
  assert.equal(filter('kind=app'), 'app')
  assert.equal(filter('site=discord.com'), 'site')
  assert.equal(filter('app=spotify&kind=site'), 'app')
  assert.equal(filter('kind=all&site=open.spotify.com'), 'site')
})

test('the first result fixes the card position, both independent targets remain reviewable', () => {
  const other = { ...desktop, id: 'other', name: 'Gold and honey', app: 'minecraft-java' }
  const results = Object.freeze([desktop, other, web])
  const cards = listings(results)
  assert.deepEqual(cards, [{ repo: web, pair: { site: web, app: desktop } }, { repo: other }])
  assert.deepEqual(listings([desktop]), [{ repo: desktop }])
  assert.deepEqual(listings([web]), [{ repo: web }])
  assert.equal(canPair(other), false)
})

test('pair exactly one supported host with the correct app for the same creator and title', () => {
  for (const [app, host] of [['spotify', 'open.spotify.com'], ['discord', 'discord.com'], ['linear', 'linear.app']]) {
    const site = { ...web, matches: [`https://${host}/*`] }
    const native = { ...desktop, app }
    assert.equal(listings([site, native])[0].pair.app, native)
  }
  for (const changed of [
    { matches: ['https://*.spotify.com/*'] },
    { matches: ['https://open.spotify.com.evil.example/*'] },
    { matches: [...web.matches, 'https://example.org/*'] },
    { matches: ['https://discord.com/*'] },
    { handle: 'another' },
    { name: 'Record room remix' },
  ]) {
    assert.equal(listings([desktop, { ...web, ...changed }]).length, 2)
  }
  const ambiguous = listings([web, desktop, { ...desktop, id: 'different' }])
  assert.equal(ambiguous.length, 3)
  assert.ok(ambiguous.every((c) => !c.pair))
})

test('private copies, takedowns and unpublished drafts are never shareable variants, even on the owner profile', () => {
  for (const props of [{ visibility: 'private' }, { removed: { at: 1 } }, { head: 0 }]) {
    const hidden = { ...desktop, ...props }
    assert.equal(isPublic(hidden), false)
    assert.equal(canPair(hidden), false)
    assert.deepEqual(listings([web, hidden]), [{ repo: web }, { repo: hidden }])
  }
})
