// A kept BeeDazzle AI chat read back on the Usage page (src/lib/chat.ts): tool calls in plain words,
// never JSON, and the turns people read. Node 24 loads the .ts directly.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { stepOf, transcript, hostOf } = require('../src/lib/chat.ts')

const call = (name, input = {}, id = 't1') => ({ id, name, input })
const answer = (value, error = false, id = 't1', name = null) => ({
  type: 'tool_result',
  id,
  name,
  text: typeof value === 'string' ? value : JSON.stringify(value),
  error,
})

test('query_page says what it looked at and how many matched', () => {
  const s = stepOf(call('query_page', { selector: '.cookie-banner' }), answer({ count: 2, elements: ['<div>…</div>'] }))
  assert.deepEqual([s.state, s.text, s.code, s.note], ['done', 'Looked at', '.cookie-banner', '2 matches'])
  assert.equal(stepOf(call('query_page', { selector: 'p' }), answer({ count: 1, elements: [] })).note, '1 match')
  assert.equal(stepOf(call('query_page', { selector: 'p' }), answer({ count: 0, elements: [] })).note, 'nothing matched')
  const bad = stepOf(call('query_page', { selector: '[[' }), answer({ error: "Invalid selector: '[[' is not valid" }, true))
  assert.equal(bad.state, 'failed')
  assert.equal(bad.error, "Invalid selector: '[[' is not valid")
  // Its input left out of a long chat
  assert.equal(stepOf(call('query_page', {}), answer({ count: 3 })).text, 'Looked at the page')
})

test('save_mod names the change, says when it failed and why, and keeps its code to show', () => {
  const css = '.x { display: none }'
  const s = stepOf(call('save_mod', { name: 'Hide the banner', matches: ['https://news.example.com/*'], css }), answer({ id: 'mod_1', saved: true, ranOnCurrentTab: true, errors: [] }))
  assert.deepEqual([s.state, s.text, s.note, s.css, s.js], ['done', 'Saved “Hide the banner”', undefined, css, undefined])
  assert.equal(stepOf(call('save_mod', { id: 'mod_1', name: 'Hide the banner' }), answer({ saved: true })).text, 'Updated “Hide the banner”')
  assert.equal(stepOf(call('save_mod', { name: 'Dark' }), answer({ saved: true, ranOnCurrentTab: false })).note, "doesn't apply to this page")

  const plain = stepOf(call('save_mod', { name: 'Subtitles' }), answer('Invalid match pattern: Missing scheme separator', true))
  assert.deepEqual([plain.state, plain.text, plain.error], ['failed', "Couldn't save “Subtitles”", 'Invalid match pattern: Missing scheme separator'])
  // Rolled back after its script threw: the first error, not the JSON
  const rolled = stepOf(call('save_mod', { name: 'Grid' }), answer({ saved: false, rolledBack: true, errors: ['TypeError: x is null\n    at line 3'] }, true))
  assert.equal(rolled.error, 'TypeError: x is null')
  // A Chat Completions tool answer
  assert.equal(stepOf(call('save_mod', { name: 'Grid' }), answer('Error: Give css, js, or both.', true)).error, 'Give css, js, or both.')
})

test('delete_mod says which change went, by name when the answer has it', () => {
  assert.equal(stepOf(call('delete_mod', { id: 'mod_1' }), answer({ deleted: 'mod_1', name: 'Hide comments' })).text, 'Deleted “Hide comments”')
  assert.equal(stepOf(call('delete_mod', { id: 'mod_1' }), answer('ok')).text, 'Deleted a change')
  assert.equal(stepOf(call('delete_mod', { id: 'mod_9' }), answer('No saved mod has id "mod_9".', true)).text, "Couldn't delete a change")
})

test('other tools get the activity log’s words or their name, and nothing shows JSON', () => {
  assert.equal(stepOf(call('get_page'), answer('<page>…</page>')).text, 'Read the page')
  const unknown = stepOf(call('make_coffee', { strength: 9 }), answer({ ok: true }))
  assert.deepEqual([unknown.text, unknown.code], ['Used', 'make_coffee'])
  // A failure whose answer is cut-off JSON has no sentence to show
  const cut = stepOf(call('make_coffee'), answer('{"error": "too hot", "detail": ', true))
  assert.equal(cut.state, 'failed')
  assert.equal(cut.error, undefined)
  // No answer kept, or one left out to save space
  assert.equal(stepOf(call('query_page', { selector: 'a' })).state, 'unknown')
  const trimmed = stepOf(call('query_page', { selector: 'a' }), { ...answer(''), trimmed: true })
  assert.deepEqual([trimmed.state, trimmed.trimmed, trimmed.note], ['done', true, undefined])
})

test('a chat reads as questions, replies and runs of steps, tool answers joined to their calls', () => {
  const turns = transcript([
    {
      role: 'user',
      parts: [
        { type: 'page', url: 'https://news.example.com/a', title: 'A story' },
        { type: 'context', text: '<page url="https://news.example.com/a">…</page>' },
        { type: 'picture' },
        { type: 'text', text: 'Hide the cookie banner' },
      ],
    },
    { role: 'assistant', parts: [{ type: 'text', text: 'Let me look.' }, { type: 'tool', id: 'a', name: 'query_page', input: { selector: '.cookie' } }] },
    { role: 'user', parts: [answer({ count: 1 }, false, 'a', 'query_page')] },
    { role: 'assistant', parts: [{ type: 'tool', id: 'b', name: 'save_mod', input: { name: 'No cookies', css: '.cookie{display:none}' } }] },
    { role: 'user', parts: [answer({ saved: true }, false, 'b', 'save_mod')] },
    { role: 'assistant', parts: [{ type: 'text', text: 'Done.' }] },
  ])
  assert.deepEqual(
    turns.map((t) => t.kind),
    ['user', 'reply', 'steps', 'reply'],
  )
  const [ask, , steps, done] = turns
  assert.equal(ask.text, 'Hide the cookie banner')
  assert.deepEqual(ask.page, { url: 'https://news.example.com/a', title: 'A story' })
  assert.equal(ask.pictures, 1)
  assert.match(ask.context, /^<page/)
  // Both calls, across two requests, are one run of steps
  assert.deepEqual(
    steps.steps.map((s) => [s.text, s.state]),
    [
      ['Looked at', 'done'],
      ['Saved “No cookies”', 'done'],
    ],
  )
  assert.equal(done.text, 'Done.')
})

test('a trimmed chat still shows the answers whose calls were left out', () => {
  const turns = transcript([
    { role: 'user', parts: [{ type: 'context', text: '', trimmed: true }, { type: 'text', text: 'Tidy up' }] },
    { role: 'user', parts: [answer({ deleted: 'm', name: 'Old' }, false, 'gone', 'delete_mod')] },
    { role: 'assistant', parts: [{ type: 'text', text: 'Tidied.' }] },
  ])
  assert.deepEqual(
    turns.map((t) => t.kind),
    ['user', 'steps', 'reply'],
  )
  assert.equal(turns[0].contextTrimmed, true)
  assert.equal(turns[1].steps[0].text, 'Deleted “Old”')
})

test('hostOf shows where a question was asked', () => {
  assert.equal(hostOf('https://news.example.com/world/today/?utm=x#top'), 'news.example.com')
  assert.equal(hostOf('not a url'), 'not a url')
})
