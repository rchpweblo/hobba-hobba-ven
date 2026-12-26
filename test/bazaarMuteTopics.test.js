'use strict';

// Bizarre Bazaar fork: Mute and Unmute for several selected forum topics
// (public/js/modules/app-bazaar-mute-topics.js, src/socketHandlers/forumUnread.js).
//
//   node --test test/bazaarMuteTopics.test.js

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function client(muted, { selected = Object.keys(muted).map(Number) } = {}) {
  const source = fs.readFileSync(path.join(__dirname, '..', 'public/js/modules/app-bazaar-mute-topics.js'), 'utf8');
  const btn = { style: {} };
  const context = vm.createContext({ module: { exports: {} }, t: (k, v) => k + (v ? ` ${v.n}` : ''), document: { getElementById: () => btn } });
  vm.runInContext(source.replace(/^export default/m, 'module.exports ='), context);
  const app = {
    ...context.module.exports, btn, sent: [], toasts: [], exits: 0,
    currentChannel: 'f1', _moveSourceChannel: 'f1', _forumActive: true, _moveSelectionActive: true,
    _isForumChannel: (code) => code.startsWith('f'),
    _moveSelectedIds: new Set(selected),
    _forumTopics: new Map(Object.entries(muted).map(([id, m]) => [Number(id), m === null ? {} : { thread: { muted: m } }])),
    _showToast(text, kind) { this.toasts.push(`${kind}: ${text}`); },
    _exitMoveSelectionMode() { this.exits++; },
  };
  app.socket = { emit: (name, data, ack) => { app.sent.push([name, JSON.stringify(data)]); app.ack = ack; } };
  app._bzSyncMuteTopicsBtn();
  return app;
}

test('Mute while any selected topic is not muted, Unmute once all are', () => {
  assert.equal(client({ 1: false, 2: null }).btn.textContent, 'bazaar_mute_topics.mute');
  assert.equal(client({ 1: true, 2: false }).btn.textContent, 'bazaar_mute_topics.mute');
  assert.equal(client({ 1: true, 2: true }).btn.textContent, 'bazaar_mute_topics.unmute');
  // Only the selection counts.
  assert.equal(client({ 1: true, 2: false }, { selected: [1] }).btn.textContent, 'bazaar_mute_topics.unmute');
  const none = client({ 1: true }, { selected: [] });
  assert.equal(none.btn.textContent, 'bazaar_mute_topics.mute');
  assert.equal(none.btn.disabled, true);
});

test('the button is only there for topics of the forum on screen', () => {
  const app = client({ 1: false });
  const shown = (over) => { const a = { ...app, ...over }; a._bzSyncMuteTopicsBtn(); return a.btn.style.display === ''; };
  assert.equal(shown({}), true);
  assert.equal(shown({ _forumActive: false }), false);
  assert.equal(shown({ _moveSourceThread: 5 }), false, 'replies picked inside a topic');
  assert.equal(shown({ currentChannel: 'f2' }), false, 'picking a place in another channel');
  assert.equal(shown({ currentChannel: 'c1', _moveSourceChannel: 'c1' }), false, 'an ordinary channel');
});

test('one request for the whole selection, and the selection ends when it worked', () => {
  const app = client({ 1: true, 2: false });
  app._bzMuteSelectedTopics();
  assert.deepEqual(app.sent, [['bz-mute-topics', '{"code":"f1","topicIds":[1,2],"muted":true}']]);
  app.ack({ error: 'nope' });
  assert.equal(app.exits, 0);
  app.ack({ ok: false, error: 'rate_limited' });
  assert.deepEqual(app.toasts, ['error: nope']);
  app.ack({ success: true, count: 2 });
  assert.equal(app.toasts[1], 'success: bazaar_mute_topics.muted_many 2');
  assert.equal(app.exits, 1);
  const back = client({ 1: true });
  back._bzMuteSelectedTopics();
  assert.match(back.sent[0][1], /"muted":false/);
});

test('the server mutes only topics of that forum, for that person', () => {
  const db = new (require('better-sqlite3'))(':memory:');
  db.exec(`
    CREATE TABLE users (id INTEGER PRIMARY KEY);
    CREATE TABLE channels (id INTEGER PRIMARY KEY, code TEXT, is_forum INTEGER, role_gate TEXT);
    CREATE TABLE channel_members (channel_id INTEGER, user_id INTEGER);
    CREATE TABLE messages (id INTEGER PRIMARY KEY, channel_id INTEGER, thread_id INTEGER);
    INSERT INTO users VALUES (1), (2);
    INSERT INTO channels VALUES (1, 'f1', 1, NULL), (2, 'f2', 1, NULL), (3, 'c1', 0, NULL);
    INSERT INTO channel_members VALUES (1, 1), (3, 1);
    INSERT INTO messages VALUES (10, 1, NULL), (11, 1, NULL), (12, 1, 10), (20, 2, NULL), (30, 3, NULL);
  `);
  const forumUnread = require('../src/forumUnread');
  forumUnread.ensureTable(db);
  const count = forumUnread.countCached;
  forumUnread.countCached = () => 7;
  test.after(() => { forumUnread.countCached = count; });

  const on = {}; const heard = [];
  const tab = (id) => ({ user: { id }, emit: (name, d) => heard.push(`${id} ${name} ${d.topicId ?? d.count}`) });
  const socket = { user: { id: 1, isAdmin: false }, on: (name, fn) => { on[name] = fn; } };
  const io = { of: () => ({ sockets: new Map([['a', tab(1)], ['b', tab(2)]]) }) };
  require('../src/socketHandlers/forumUnread')(socket, { io, db, roleGateAllows: () => true });
  const ask = (data) => { let r; on['bz-mute-topics'](data, (x) => { r = x; }); return r; };
  const mutes = () => db.prepare('SELECT user_id || \':\' || topic_id AS x FROM forum_topic_mutes ORDER BY x').all().map(r => r.x).join(' ');

  // 12 is a reply, 20 and 30 are elsewhere, 99 does not exist.
  assert.deepEqual(ask({ code: 'f1', topicIds: [10, 11, 11, 12, 20, 30, 99, 'x', null, -1], muted: true }), { success: true, count: 2 });
  assert.equal(mutes(), '1:10 1:11');
  assert.deepEqual(heard, ['1 topic-muted 10', '1 topic-muted 11', '1 forum-unread 7']);
  assert.equal(ask({ code: 'f1', topicIds: [10], muted: true }).count, 1, 'muting twice is harmless');
  assert.equal(ask({ code: 'f1', topicIds: [10], muted: false }).count, 1);
  assert.equal(mutes(), '1:11');

  assert.ok(ask({ code: 'f2', topicIds: [20], muted: true }).error, 'not a member');
  assert.ok(ask({ code: 'c1', topicIds: [30], muted: true }).error, 'not a forum');
  for (const bad of [null, {}, { code: 'f1' }, { code: 'f1', topicIds: 'x' }, { code: {}, topicIds: [] }]) assert.ok(ask(bad).error);
  on['bz-mute-topics']({ code: 'f1', topicIds: [10], muted: true }); // no callback
  assert.equal(mutes(), '1:10 1:11');
});
