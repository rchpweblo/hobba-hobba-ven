'use strict';

// Bizarre Bazaar fork: the selection bar for everyone in forums, with Mute
// and Unmute (public/js/modules/app-bazaar-select-bar.js,
// src/socketHandlers/forumUnread.js), and Mark everything as read on the
// server's icon.
//
//   node --test test/bazaarSelectBar.test.js

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function el(id, parent = null) {
  const node = {
    id, style: {}, children: [], parentElement: parent,
    take(n) { if (n.parentElement) n.parentElement.children = n.parentElement.children.filter(x => x !== n); n.parentElement = node; return n; },
    append(...ns) { ns.forEach(n => node.children.push(node.take(n))); },
    prepend(...ns) { ns.forEach(node.take); node.children.unshift(...ns); },
  };
  return node;
}

function client(muted, { selected = Object.keys(muted).map(Number), ...over } = {}) {
  const source = fs.readFileSync(path.join(__dirname, '..', 'public/js/modules/app-bazaar-select-bar.js'), 'utf8');
  const els = {};
  const make = (id) => (els[id] = el(id));
  make('bz-select-everyone').append(make('bz-select-mute-btn'), make('bz-select-follow-btn'));
  make('move-msg-toolbar').append(...['count', 'all-btn', 'move-btn', 'delete-btn', 'cancel-btn'].map(x => make(`move-msg-${x}`)));
  const context = vm.createContext({ module: { exports: {} }, t: (k, v) => k + (v ? ` ${v.n}` : ''), document: { getElementById: (id) => els[id] } });
  vm.runInContext(source.replace(/^export default/m, 'module.exports ='), context);
  const app = {
    ...context.module.exports, btn: els['bz-select-mute-btn'], follow: els['bz-select-follow-btn'], sent: [], toasts: [], exits: 0,
    user: { id: 1, isAdmin: true },
    currentChannel: 'f1', _moveSourceChannel: 'f1', _forumActive: true, _moveSelectionActive: true,
    _isForumChannel: (code) => code.startsWith('f'),
    _moveSelectedIds: new Set(selected),
    _forumTopics: new Map(Object.entries(muted).map(([id, m]) => [Number(id), m === null ? {} : { thread: { muted: m } }])),
    _showToast(text, kind) { this.toasts.push(`${kind}: ${text}`); },
    _exitMoveSelectionMode() { this.exits++; },
    // Both bars as they look: the shown ones from top to bottom.
    bars() {
      this._bzSyncSelectBars();
      return ['bz-select-everyone', 'move-msg-toolbar'].filter(id => els[id].style.display === 'flex')
        .map(id => els[id].children.map(c => c.id.replace(/^(move-msg|bz-select)-|-btn$/g, '')).join(' ')).join(' / ');
    },
    ...over,
  };
  app.socket = { emit: (name, data, ack) => { app.sent.push([name, JSON.stringify(data)]); app.ack = ack; } };
  app._bzSyncSelectBars();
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

test('everyone gets the bar for everyone, staff their own below it', () => {
  const both = 'count all mute follow cancel / move delete';
  const staffOnly = 'count all move delete cancel';
  assert.equal(client({ 1: false }).bars(), both);
  assert.equal(client({ 1: false }, { user: {}, _hasPerm: (p) => p === 'move_messages' }).bars(), both);
  assert.equal(client({ 1: false }, { user: {}, _canModerate: () => true }).bars(), both);
  assert.equal(client({ 1: false }, { user: {}, _hasPerm: () => false, _canModerate: () => false }).bars(), 'count all mute follow cancel');
  // Chat messages, replies in a topic, or picking a place elsewhere: the staff bar as Haven has it.
  const app = client({ 1: false });
  assert.equal(Object.assign(app, { _forumActive: false }).bars(), staffOnly);
  assert.equal(Object.assign(app, { _forumActive: true }).bars(), both);
  assert.equal(Object.assign(app, { _moveSourceThread: 5 }).bars(), staffOnly);
  assert.equal(Object.assign(app, { _moveSourceThread: null, currentChannel: 'f2' }).bars(), staffOnly);
  assert.equal(Object.assign(app, { _moveSelectionActive: false }).bars(), '');
});

test('Shift+click on a post in the list starts selecting with that post', () => {
  const run = ({ shiftKey = true, on = 'card', active = false, button = 0 } = {}) => {
    const on_ = {}; const log = [];
    const card = { id: 'card' };
    const target = { closest: (sel) => (sel === 'a, button' ? (on === 'link' ? {} : null) : (on === 'elsewhere' ? null : card)) };
    const app = client({}, {
      _moveSelectionActive: active, _forumCanSelect: () => true,
      _enterMoveSelectionMode() { log.push('enter'); this._moveSelectionActive = true; },
      _toggleMoveSelect: (c) => log.push(`pick ${c.id}`),
    });
    app._bzSetupShiftPick({ addEventListener: (name, fn) => { on_[name] = fn; } });
    const event = { shiftKey, button, target, preventDefault: () => log.push('prevent'), stopImmediatePropagation: () => log.push('stop') };
    on_.mousedown(event);
    on_.click(event);
    return [log.join(', '), app._lastMoveSelectedEl === card];
  };
  assert.deepEqual(run(), ['prevent, prevent, stop, enter, pick card', true]);
  for (const other of [{ shiftKey: false }, { on: 'link' }, { on: 'elsewhere' }, { active: true }, { button: 1 }]) {
    assert.deepEqual(run(other), ['', false], JSON.stringify(other));
  }
});

test('replies inside a topic are picked by staff only', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'public/js/modules/app-unthread.js'), 'utf8');
  assert.match(source, /if \(!this\._moveSelectionActive \|\| !this\._bzSelectStaff\(\)\) return;/);
});

test('the server icon\'s menu marks everything as read, on this server only', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'public/js/modules/app-server-mute.js'), 'utf8');
  assert.match(source, /if \(own\) items\.push\(item\('read', `☑️ \$\{t\('context_menu\.channel\.mark_all_read'\)\}`/);
  const html = fs.readFileSync(path.join(__dirname, '..', 'public/app.html'), 'utf8');
  const menu = html.slice(html.indexOf('id="channel-ctx-menu"'));
  assert.ok(menu.indexOf('data-action="mark-all-read"') > 0 && menu.indexOf('data-action="mark-all-read"') < menu.indexOf('id="dm-ctx-menu"'), 'the entry it presses is still there');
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

test('Follow while any selected topic is not followed, Unfollow once all are', () => {
  const topics = (o) => ({ _forumTopics: new Map(Object.entries(o).map(([id, v]) => [Number(id), v])) });
  const label = (o, selected) => { const app = client({}, { selected, ...topics(o) }); return app.follow.textContent.split('.')[1]; };
  const all = { 1: { thread: { followed: true } }, 2: { thread: { followed: false } }, 3: { user_id: 1 }, 4: { user_id: 2 } };
  assert.equal(label(all, [1, 2]), 'follow');
  assert.equal(label(all, [1]), 'unfollow');
  assert.equal(label(all, [1, 3]), 'unfollow', 'your own new post, before the server says so');
  assert.equal(label(all, [4]), 'follow');
  assert.equal(client({}, { selected: [] }).follow.disabled, true);
  const app = client({}, { selected: [1, 2], ...topics(all) });
  app._bzFollowSelectedTopics();
  assert.deepEqual(app.sent, [['bz-follow-topics', '{"code":"f1","topicIds":[1,2],"followed":true}']]);
  app.ack({ success: true, count: 2 });
  assert.deepEqual([app.toasts[0], app.exits], ['success: bazaar_follow_topics.followed_many 2', 1]);
  // From the right-click menu: one post, and the selection is left alone.
  app._bzFollowTopics([1], false);
  assert.match(app.sent[1][1], /"topicIds":\[1\],"followed":false/);
  app.ack({ success: true, count: 1 });
  assert.deepEqual([app.toasts[1], app.exits], ['success: bazaar_follow_topics.unfollowed_one 1', 1]);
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

test('the accent button in the bars has the text size of the other small buttons', () => {
  const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
  const size = read('public/css/style-sidebar.css').match(/^\.btn-sm \{[^}]*?font-size: ([^;]+);/m)[1];
  const bar = read('public/js/modules/app-bazaar-select-bar.js').match(/#bz-select-bars \.btn-sm\.btn-accent \{[^}]*?font-size: ([^;]+);/)[1];
  assert.equal(bar, size);
});
