// What analytics never sends (src/lib/scrub.ts): emails, IP addresses, tokens and keys, codes, secret
// URL parameters, in events and in session replays. Node 24 loads the .ts directly.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { scrubText, scrubAttribute, scrubValue, scrubEvent, browserSaysNo } = require('../src/lib/scrub.ts')

const hidden = (out, secret) => assert.ok(!out.includes(secret), `${secret} left in ${out}`)

test('emails, addresses, tokens, keys and codes become asterisks of the same length', () => {
  const cases = [
    'person@example.com',
    'first.last+tag@mail.example.co.uk',
    '192.0.2.44',
    '198.51.100.7/24',
    '2001:db8::1',
    '2001:db8:0:0:0:0:0:1',
    'bd_agent_Ab3dEf6hIj9kLm2nOp5qRs8tUv1wXy4zAb7cDe0f',
    'bd_browser_Q1w',
    'sk-ant-api03-abcdefghijklmnopqrstuvwxyz012345',
    'sk-or-v1-0123456789abcdef0123456789abcdef',
    'AIzaSyA1234567890abcdefghijklmnopqrstu',
    '482913',
    'ABCD-EF12',
  ]
  for (const secret of cases) {
    const out = scrubText(`before ${secret} after`)
    hidden(out, secret)
    assert.equal(out.length, `before ${secret} after`.length, secret)
    assert.match(out, /^before \*+ after$/, secret)
  }
})

test('ordinary words, times, dates, versions and prices stay', () => {
  for (const text of ['Revoke', 'Last used 12:30:45', '17 Dec 2026', 'version 0.20.2', '$10 free', 'Add to Chrome', 'chrome://extensions', 'Ctrl Shift K']) {
    assert.equal(scrubText(text), text)
  }
})

test('secret URL parameters are dropped, the rest of the URL stays', () => {
  const out = scrubText('https://beedazzle.app/signin?email=person%40example.com&next=%2Fdashboard')
  assert.equal(out, 'https://beedazzle.app/signin?email=redacted&next=%2Fdashboard')
  assert.equal(scrubText('/signin?token=lnk_abcdefghijklmnopqrstuvwxyz0123456789'), '/signin?token=redacted')
  assert.equal(scrubText('/link?code=ABCD-EFGH'), '/link?code=redacted')
  assert.equal(scrubText('/oauth/consent?request=req_123&x=1'), '/oauth/consent?request=redacted&x=1')
  hidden(scrubText('/api/device/ABCD-EFGH'), 'ABCD-EFGH')
})

test('attributes: titles and links are scrubbed, drawing data is not', () => {
  assert.equal(scrubAttribute('title', 'person@example.com'), '******************')
  assert.equal(scrubAttribute('href', '/link?code=ABCD-EFGH'), '/link?code=redacted')
  assert.equal(scrubAttribute('d', 'M12.5.3.4 L1.2.3.4'), 'M12.5.3.4 L1.2.3.4')
  assert.equal(scrubAttribute('class', 'sb-email ph-mask'), 'sb-email ph-mask')
})

test('values are walked deeply', () => {
  const out = scrubValue({ a: ['x 192.0.2.1'], b: { c: 'person@example.com', n: 3, ok: true } })
  assert.deepEqual(out, { a: ['x *********'], b: { c: '******************', n: 3, ok: true } })
})

test('events: properties scrubbed, the account email kept only as a person property', () => {
  const e = scrubEvent({
    event: '$identify',
    properties: { $current_url: 'https://beedazzle.app/signin?email=a%40example.com', $el_text: 'person@example.com', $set: { email: 'person@example.com', note: '192.0.2.9' } },
    $set: { email: 'person@example.com', last_sign_in_method: 'code' },
    $set_once: { signed_up_at: '2026-12-01T00:00:00.000Z', $initial_current_url: 'https://beedazzle.app/link?code=ABCD-EFGH' },
  })
  assert.equal(e.properties.$current_url, 'https://beedazzle.app/signin?email=redacted')
  assert.equal(e.properties.$el_text, '******************')
  assert.deepEqual(e.properties.$set, { email: 'person@example.com', note: '*********' })
  assert.deepEqual(e.$set, { email: 'person@example.com', last_sign_in_method: 'code' })
  assert.equal(e.$set_once.$initial_current_url, 'https://beedazzle.app/link?code=redacted')
  assert.equal(e.$set_once.signed_up_at, '2026-12-01T00:00:00.000Z')
})

test('replays: page addresses in meta and URL-change events are scrubbed, the rest is left as recorded', () => {
  const snapshot = [
    { type: 4, data: { href: 'https://beedazzle.app/signin?token=lnk_abc', width: 1, height: 1 } },
    { type: 5, data: { tag: '$url_changed', payload: { href: 'https://beedazzle.app/link?code=ABCD-EFGH' } } },
    { type: 3, data: { source: 0, texts: [{ id: 1, value: 'already scrubbed while recording' }] } },
    { type: 6, data: { plugin: 'rrweb/console@1', payload: { level: 'error', payload: ['"failed for person@example.com"'], trace: ['at /link?code=ABCD-EFGH'] } } },
    { type: 6, data: { plugin: 'rrweb/network@1', payload: { requests: [{ name: 'https://beedazzle.app/api/device/ABCD-EFGH', duration: 12 }] } } },
  ]
  const e = scrubEvent({ event: '$snapshot', properties: { $snapshot_data: snapshot, $session_id: 's1' } })
  assert.equal(e.properties.$snapshot_data[0].data.href, 'https://beedazzle.app/signin?token=redacted')
  assert.equal(e.properties.$snapshot_data[1].data.payload.href, 'https://beedazzle.app/link?code=redacted')
  assert.equal(e.properties.$snapshot_data[2].data.texts[0].value, 'already scrubbed while recording')
  assert.deepEqual(e.properties.$snapshot_data[3].data.payload.payload, ['"failed for ******************"'])
  assert.deepEqual(e.properties.$snapshot_data[3].data.payload.trace, ['at /link?code=redacted'])
  assert.deepEqual(e.properties.$snapshot_data[4].data.payload.requests, [{ name: 'https://beedazzle.app/api/device/*********', duration: 12 }])
  assert.equal(e.properties.$session_id, 's1')
})

test('Do Not Track and Global Privacy Control', () => {
  assert.equal(browserSaysNo({ doNotTrack: '1' }), true)
  assert.equal(browserSaysNo({ globalPrivacyControl: true }), true)
  assert.equal(browserSaysNo({}, { doNotTrack: '1' }), true)
  assert.equal(browserSaysNo({ doNotTrack: '0', globalPrivacyControl: false }), false)
  assert.equal(browserSaysNo({ doNotTrack: 'unspecified' }), false)
  assert.equal(browserSaysNo(undefined), false)
})
