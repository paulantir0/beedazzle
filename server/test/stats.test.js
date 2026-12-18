// GET /api/stats: "What you've done" on the dashboard's Home, counted from changes and the activity log.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { helpers, openDb } from '../src/db.js';
import { router } from '../src/http.js';
import { createSecurity } from '../src/security.js';
import { registerStats } from '../src/stats.js';

const DAY = 86_400_000;
const T = Date.UTC(2026, 11, 17, 12);

function setup() {
  const h = helpers(openDb(':memory:'));
  const sec = createSecurity(h);
  const site = router();
  registerStats(site, { h });
  const stats = site.match('GET', '/api/stats').handler;
  const addUser = (id, created) => {
    h.run('INSERT INTO users (id, email, created_at) VALUES (?, ?, ?)', id, `${id}@example.com`, created);
    return h.get('SELECT * FROM users WHERE id = ?', id);
  };
  const addMod = (userId, id, domain, created, updated = created, enabled = 1) =>
    h.run(
      `INSERT INTO mods (user_id, id, browser_id, domain, name, matches, css, enabled, created_at, updated_at) VALUES (?, ?, 'brw_1', ?, ?, '[]', 'a{}', ?, ?, ?)`,
      userId, id, domain, `Change ${id}`, enabled, created, updated,
    );
  // Events at a chosen time: record() stamps now, so move it afterwards.
  const event = (userId, at, e) => {
    sec.record(userId, e);
    h.run('UPDATE events SET at = ? WHERE id = (SELECT id FROM events ORDER BY rowid DESC LIMIT 1)', at);
  };
  return { h, stats, addUser, addMod, event };
}

test('a new account has done nothing yet', () => {
  const { stats, addUser } = setup();
  const user = addUser('usr_new', T - DAY);
  const s = stats({ me: { user } });
  assert.deepEqual(s.changes, { made: 0, saved: 0, on: 0, week: 0 });
  assert.equal(s.sites, 0);
  assert.equal(s.apps, null);
  assert.deepEqual(s.requests, { total: 0, week: 0, agents: 0 });
  assert.equal(s.first_change, null);
  assert.equal(s.top_site, null);
  assert.ok(s.since >= user.created_at);
});

test('counts changes kept and deleted, sites, the week, the first change and the most-changed site', () => {
  const { stats, addUser, addMod, event } = setup();
  const now = Date.now();
  const user = addUser('usr_a', now - 60 * DAY);
  const other = addUser('usr_b', now - 60 * DAY);
  const browser = { type: 'browser', id: 'brw_1', name: 'Chrome on Linux' };
  const agent = (id) => ({ type: 'agent', id, name: id });

  addMod(user.id, 'm1', 'news.example.com', now - 40 * DAY, now - 40 * DAY);
  addMod(user.id, 'm2', 'news.example.com', now - 20 * DAY, now - 2 * DAY, 0); // edited this week, switched off
  addMod(user.id, 'm3', 'mail.example.com', now - 3 * DAY);
  addMod(user.id, 'm4', 'all sites', now - 10 * DAY);
  // Saved and later deleted: still a change made, on a third site, and the account's first.
  event(user.id, now - 50 * DAY, { action: 'mod_saved', actor: browser, target: 'shop.example.com', detail: { id: 'gone', name: 'Hide banners' } });
  event(user.id, now - 49 * DAY, { action: 'mod_deleted', actor: browser, target: 'shop.example.com', detail: { id: 'gone', name: 'Hide banners' } });
  // Saves of changes that are still kept don't count twice.
  event(user.id, now - 40 * DAY, { action: 'mod_saved', actor: browser, target: 'news.example.com', detail: { id: 'm1', name: 'Change m1' } });
  event(user.id, now - 2 * DAY, { action: 'mod_saved', actor: browser, target: 'news.example.com', detail: { id: 'm2', name: 'Change m2' } });
  // Agent requests: two agents, one of them this week; a failed call still ran.
  event(user.id, now - 30 * DAY, { action: 'tool_call', actor: agent('tok_1'), target: 'read_page' });
  event(user.id, now - 1 * DAY, { action: 'tool_call', actor: agent('tok_1'), target: 'save_mod' });
  event(user.id, now - 1 * DAY, { action: 'tool_call', actor: agent('tok_2'), target: 'click', ok: false });
  event(user.id, now - 1 * DAY, { action: 'signin', actor: { type: 'web' } });
  // Someone else's account is never counted.
  addMod(other.id, 'x1', 'news.example.com', now - DAY);
  event(other.id, now - DAY, { action: 'tool_call', actor: agent('tok_9'), target: 'read_page' });

  const s = stats({ me: { user } });
  assert.deepEqual(s.changes, { made: 5, saved: 4, on: 3, week: 2 });
  assert.equal(s.sites, 3, 'news, mail and shop; "all sites" is not one site');
  assert.deepEqual(s.requests, { total: 3, week: 2, agents: 2 });
  assert.deepEqual(s.first_change, { at: now - 50 * DAY, name: 'Hide banners', domain: 'shop.example.com' });
  assert.deepEqual(s.top_site, { domain: 'news.example.com', changes: 2 });
  assert.equal(s.since, user.created_at);
});

test('a tie for the most-changed site goes to the one changed last', () => {
  const { stats, addUser, addMod } = setup();
  const user = addUser('usr_t', T - 10 * DAY);
  addMod(user.id, 'a', 'one.example.com', T - 5 * DAY);
  addMod(user.id, 'b', 'two.example.com', T - 4 * DAY);
  assert.equal(stats({ me: { user } }).top_site.domain, 'two.example.com');
});

test('signed out gets 401', () => {
  const { stats } = setup();
  assert.throws(() => stats({ me: null }), { status: 401 });
});
