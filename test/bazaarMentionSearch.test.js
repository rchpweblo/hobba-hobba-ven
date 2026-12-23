'use strict';

// Bizarre Bazaar fork: the mentions:<person> search filter
// (src/bazaarMentionSearch.js).
//
//   node --test test/bazaarMentionSearch.test.js

const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const test = require('node:test');
const Database = require('better-sqlite3');
const { createHarness } = require('./socketServerHarness');
const search = require('../src/bazaarMentionSearch');

const D1 = '111111111111111111'; // linked to kar
const D2 = '222222222222222222'; // Mr. Wheat, no Haven account
const D3 = '333333333333333333'; // only known from messages
const pic = (id) => `https://cdn.discordapp.com/avatars/${id}/abc.png`;

test('the filter is taken out of the search text', () => {
  assert.deepEqual(search.parse('mentions:kar hello'), { query: ' hello', person: 'kar' });
  assert.deepEqual(search.parse('a mentions:"Mr. Wheat" b'), { query: 'a  b', person: 'Mr. Wheat' });
  assert.deepEqual(search.parse('mentions:@kar'), { query: '', person: 'kar' });
  assert.deepEqual(search.parse('no filter'), { query: 'no filter', person: null });
});

const h = createHarness(3897, 'bazaar-mention-search');
let db, admin, kar, outsider;
const id = {};

test.before(async () => {
  await h.start();
  admin = await h.register('admin');
  kar = await h.register('kardrin');
  outsider = await h.register('outsider');
  db = new Database(path.join(h.dataDir, 'haven.db'));
  db.pragma('busy_timeout = 5000');
  db.prepare("UPDATE users SET display_name = 'Kar Drin' WHERE id = ?").run(kar.id);
  const ch = db.prepare("INSERT INTO channels (name, code, created_by) VALUES ('quotes', 'bbcc0001', ?)").run(admin.id).lastInsertRowid;
  const hidden = db.prepare("INSERT INTO channels (name, code, created_by) VALUES ('hidden', 'bbcc0002', ?)").run(admin.id).lastInsertRowid;
  db.prepare('DELETE FROM channel_members WHERE channel_id IN (?, ?)').run(ch, hidden);
  for (const [c, u] of [[ch, admin.id], [ch, kar.id], [ch, outsider.id], [hidden, admin.id]]) db.prepare('INSERT INTO channel_members (channel_id, user_id) VALUES (?, ?)').run(c, u);
  db.prepare("INSERT INTO bazaar_discord_links (user_id, discord_id, discord_username, source) VALUES (?, ?, 'kar', 'discord')").run(kar.id, D1);
  for (const [d, n] of [[D1, 'Kar on Discord'], [D2, 'Mr. Wheat']]) db.prepare("INSERT INTO bazaar_discord_names (kind, discord_id, name) VALUES ('user', ?, ?)").run(d, n);
  const add = (key, content, { user = null, name = null, avatar = null, reply = null, channel = ch } = {}) => {
    id[key] = Number(db.prepare('INSERT INTO messages (channel_id, user_id, content, reply_to, is_webhook, webhook_username, webhook_avatar) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(channel, user, content, reply, user ? 0 : 1, name, avatar).lastInsertRowid);
  };
  add('at', 'hey @kardrin look', { user: admin.id });
  add('longer', 'hey @kardrin2', { user: admin.id });
  add('everyone', 'hey @everyone', { user: admin.id });
  add('hers', 'I am @kardrin', { user: kar.id });
  add('reply', 'agreed', { user: admin.id, reply: id.hers });
  add('code', `old <@${D1}> text`, { name: 'x' });
  add('old', 'written on Discord', { name: 'An old nick', avatar: pic(D1) });
  add('oldReply', 'yes', { name: 'x', reply: id.old });
  add('hidden', 'psst @kardrin', { user: admin.id, channel: hidden });
  add('wheat', `yo <@!${D2}>`, { user: admin.id });
  add('byWheat', `me <@${D2}>`, { name: 'Mr. Wheat' });
  add('toWheat', 'reply by name', { user: admin.id, reply: id.byWheat });
  add('byThird', 'hi', { name: 'Third Nick', avatar: pic(D3) });
  add('toThird', 'reply to third', { user: admin.id, reply: id.byThird });
  add('third', `ping <@${D3}>`, { user: admin.id });
});

test.after(async () => {
  try { db.close(); } catch { /* closed */ }
  await h.stop();
});

async function find(who, query) {
  const s = await h.connect(who.token);
  const got = h.next(s, 'search-results', (d) => d && d.token === 'q');
  s.emit('search-messages', { query, token: 'q' });
  const res = await got;
  s.close();
  return { ids: res.results.map(r => r.id).sort((a, b) => a - b), filters: res.filters, total: res.total };
}
const of = (...keys) => keys.map(k => id[k]).sort((a, b) => a - b);

test('by login, display name or Discord name it is the same person', async () => {
  const want = of('at', 'reply', 'code', 'oldReply');
  for (const q of ['mentions:kardrin', 'mentions:KARDRIN', 'mentions:"kar drin"', 'mentions:"Kar on Discord"']) {
    assert.deepEqual((await find(outsider, q)).ids, want, q);
  }
  assert.deepEqual((await find(admin, 'mentions:kardrin')).ids, of('at', 'reply', 'code', 'oldReply', 'hidden'), 'a channel you are in shows its own');
});

test('people who are only on Discord, also by an old nickname', async () => {
  const r = await find(outsider, 'mentions:"Mr. Wheat"');
  assert.deepEqual(r.ids, of('wheat', 'toWheat'));
  assert.equal(r.filters.mentionsPerson, 'Mr. Wheat');
  assert.deepEqual((await find(outsider, 'mentions:"third nick"')).ids, of('toThird', 'third'));
});

test('it goes together with other filters and text, and nobody means nothing', async () => {
  assert.deepEqual((await find(outsider, 'mentions:kardrin look')).ids, of('at'));
  assert.deepEqual((await find(outsider, 'mentions:kardrin from:admin')).ids, of('at', 'reply'));
  assert.deepEqual((await find(outsider, 'mentions:nosuchperson')), { ids: [], filters: { ...(await find(outsider, 'mentions:nosuchperson')).filters }, total: 0 });
});

test('mentions:me is as it was', async () => {
  const r = await find(kar, 'mentions:me');
  assert.equal(r.filters.mentions, 'me');
  assert.equal(r.filters.mentionsPerson, null);
  assert.deepEqual(r.ids, of('at', 'everyone', 'reply'));
});

test('the search never reads the whole messages table', () => {
  const cond = search.condition(db, 'kardrin');
  const plan = db.prepare(`EXPLAIN QUERY PLAN SELECT m.id FROM messages m WHERE m.channel_id IN (?, ?) AND ${cond.sql} ORDER BY m.created_at DESC LIMIT 25`)
    .all(1, 2, ...cond.params).map(r => r.detail).join(' | ');
  assert.match(plan, /idx_bazaar_messages_at/);
  assert.match(plan, /idx_messages_reply_to/);
  assert.doesNotMatch(plan, /SCAN (?:m|r|p|messages)\b(?! USING)/, plan);
});

test('the Filters list offers everyone, Discord people too', async () => {
  const { default: s } = await import(pathToFileURL(path.join(__dirname, '..', 'public/js/modules/app-search.js')).href);
  const list = { innerHTML: '', querySelectorAll: () => [] };
  global.document = { getElementById: () => list, querySelectorAll: () => [] };
  const tokens = (type, term) => {
    s._sfpRenderList.call({
      channelMembers: [{ id: 2, username: 'Kar Drin', loginName: 'kardrin' }], _lastOnlineUsers: [],
      _bazaarDiscordRefs: { users: { [D1]: { name: 'Kar Drin', userId: 2 }, [D2]: { name: 'Mr. Wheat' }, [D3]: { name: 'Solo' } } },
      _getNickname: (i, n) => n, _escapeHtml: (x) => String(x).replace(/"/g, '&quot;'), _sfpRenderTagList() {},
    }, type, term);
    return [...list.innerHTML.matchAll(/data-token="([^"]*)"/g)].map(m => m[1].replace(/&quot;/g, '"'));
  };
  try {
    assert.deepEqual(tokens('mentions', ''), ['mentions:kardrin', 'mentions:"Mr. Wheat"', 'mentions:Solo']);
    assert.deepEqual(tokens('mentions', 'whe'), ['mentions:"Mr. Wheat"']);
    assert.deepEqual(tokens('from', ''), ['from:kardrin'], 'from: is as it was');
  } finally { delete global.document; }
  const html = require('node:fs').readFileSync(path.join(__dirname, '..', 'public/app.html'), 'utf8');
  assert.match(html, /data-sfp-filter="mentions"/);
});
