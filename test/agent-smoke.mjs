// One real chat turn against the Claude API with a fake page, to check the tool loop end to end.
// Uses your ANTHROPIC_API_KEY or `ant auth login` profile. Costs a few cents.
import Anthropic from '@anthropic-ai/sdk';
import { runTurn, DEFAULT_MODEL } from '../extension/agent.js';

const outline = `<header id="top">
 <a href="/">
  DailyNews
<div class="layout">
 <main id="content" role="main">
  <article class="story">
   <h1>
    City opens new park
   <p>
    The park has a lake and trails.
 <aside id="sidebar" class="sidebar right-rail" aria-label="Trending">
  <h2>
   Trending
  <ul>
   <li>
    Celebrity news`;

const user = `<page url="https://dailynews.example/story/1" title="City opens new park - DailyNews">\n${outline}\n</page>\n\n<saved_mods_for_this_page>\nnone\n</saved_mods_for_this_page>\n\n<request>\nhide the trending sidebar\n</request>`;
const messages = [{ role: 'user', content: user }];
const calls = [];

await runTurn({
  Anthropic,
  client: new Anthropic(),
  model: process.env.MODEL || DEFAULT_MODEL,
  messages,
  execTool: async (name, input) => {
    calls.push({ name, input });
    if (name === 'query_page') return { content: JSON.stringify({ count: 1, elements: ['<aside id="sidebar" class="sidebar right-rail" aria-label="Trending"><h2>Trending</h2><ul><li>Celebrity news</li></ul></aside>'] }) };
    if (name === 'save_mod') return { content: JSON.stringify({ id: 'mod-test', saved: true, ranOnCurrentTab: true, errors: [] }) };
    return { content: 'ok' };
  },
  onEvent: (ev) => {
    if (ev.type === 'text') process.stdout.write(ev.delta);
    else if (ev.type === 'tool') console.log(`\n[tool] ${ev.name} ${JSON.stringify(ev.input)}`);
    else if (ev.type === 'notice') console.log(`\n[notice] ${ev.text}`);
  },
});

const save = calls.find((c) => c.name === 'save_mod');
console.log('\n---');
console.log('tools called:', calls.map((c) => c.name).join(', ') || 'none');
console.log('save_mod matches:', save?.input.matches, '| css:', JSON.stringify(save?.input.css), '| js:', save?.input.js ? 'yes' : 'no');
console.log('history:', messages.map((m) => m.role + ':' + (Array.isArray(m.content) ? m.content.map((b) => b.type).join('+') : 'text')).join('  '));
if (!save || !/sidebar|right-rail|aria-label/.test(save.input.css ?? save.input.js ?? '')) { console.log('SMOKE TEST FAILED'); process.exit(1); }
console.log('SMOKE TEST PASSED');
