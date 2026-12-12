'use strict';

// Bizarre Bazaar fork: Discord-style marks in the channel sidebar
// (public/js/modules/app-bazaar-unread-marks.js).
//
//   node --test test/bazaarUnreadMarksClient.test.js

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

class El {
  constructor(className = '', dataset = {}) { this.className = className; this.dataset = dataset; this.children = []; this.innerHTML = ''; this.onclick = null; }
  querySelector(sel) { return sel === ':scope > .bz-marks' ? (this.children.find(c => c.className === 'bz-marks') || null) : null; }
  appendChild(c) { c.parent = this; this.children.push(c); return c; }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter(c => c !== this); }
  marks() { return this.querySelector(':scope > .bz-marks')?.innerHTML || ''; }
}

function setup({ channels, muted = [], store = {}, extra = {} } = {}) {
  const rows = new Map(channels.map(c => [c.code, new El('channel-item', { code: c.code })]));
  const cats = [];
  const handlers = {};
  const emitted = [];
  const storage = { haven_muted_channels: JSON.stringify(muted), ...store };
  const document = {
    title: 'Haven', hidden: false,
    getElementById: () => null,
    createElement: () => new El(),
    head: { appendChild() {} },
    addEventListener() {},
    querySelector: (sel) => { const m = /data-code="([^"]+)"/.exec(sel); return m ? rows.get(m[1]) || null : null; },
    querySelectorAll: (sel) => (sel.includes('category-label') ? cats : []),
  };
  const context = vm.createContext({
    module: { exports: {} }, document, setTimeout: (fn) => fn(), console,
    localStorage: { getItem: (k) => (k in storage ? storage[k] : null), setItem: (k, v) => { storage[k] = String(v); } },
    t: (k, o) => (o && 'count' in o ? `${k}:${o.count}` : k),
  });
  vm.runInContext(read('public/js/modules/app-bazaar-unread-marks.js').replace(/^export default/m, 'module.exports ='), context);
  const app = Object.assign(Object.create(null), context.module.exports);
  Object.assign(app, {
    user: { id: 1, username: 'bob' },
    channels,
    currentChannel: 'here',
    unreadCounts: {},
    forumUnread: {},
    _threadUnread: new Map(),
    _threadMentions: {},
    _escapeHtml: (s) => String(s),
    _isForumCode: (code) => !!channels.find(c => c.code === code && c.is_forum),
    _threadIsOpen: () => false,
    _mentionsIsForMe: (m) => /@bob\b|@everyone/i.test(m.content || ''),
    _renderChannels() {}, _updateBadge() {}, _updateNestedIndicators() {}, _updateThreadDot() {}, _updateForumDot() {},
    _updateTabTitle() {}, switchChannel() {},
    socket: { on: (ev, fn) => { handlers[ev] = fn; }, emit: (ev, data) => emitted.push([ev, data]) },
  }, extra);
  app._bazaarSetupUnreadMarks();
  return { app, rows, cats, handlers, document, storage, emitted };
}

const CHANNELS = [
  { id: 1, code: 'here' },
  { id: 2, code: 'general' },
  { id: 3, code: 'forum', is_forum: 1 },
  { id: 4, code: 'quiet' },
  { id: 5, code: 'dm', is_dm: 1 },
];

test('the marks sent on connect: the red number, then a dot, 🧵 and 💬', () => {
  const { app, rows, handlers } = setup({ channels: CHANNELS });
  app.unreadCounts = { general: 40 };
  handlers['bazaar-unread-marks']({ channels: {
    general: { mentions: [7, 9], news: [{ parentId: 50, count: 3 }] },
    forum: { mentions: [], news: [{ parentId: 60, count: 1 }], forum: true },
  } });
  const general = rows.get('general').marks();
  assert.match(general, /^<span class="channel-badge bz-mention-count"[^>]*>2<\/span><span class="bz-mark-dot"[^>]*><\/span><span class="bz-mark-emoji bz-mark-thread"[^>]*>🧵<\/span>$/);
  assert.doesNotMatch(general, /40/, 'no unread-message count');
  const forum = rows.get('forum').marks();
  assert.match(forum, /bz-mark-dot/);
  assert.match(forum, /💬/);
  assert.doesNotMatch(forum, /🧵|bz-mention-count/);
  assert.equal(rows.get('dm').marks(), '', 'DMs keep their own counts');
  assert.equal(app._threadUnread.get(50).followed, true);
});

test('a muted channel shows only the red number', () => {
  const { app, rows, handlers } = setup({ channels: CHANNELS, muted: ['quiet'] });
  app.unreadCounts = { quiet: 5 };
  handlers['bazaar-unread-marks']({ channels: { quiet: { mentions: [3], news: [{ parentId: 70, count: 1 }] } } });
  const html = rows.get('quiet').marks();
  assert.doesNotMatch(html, /bz-mark-dot|🧵/);
  assert.match(html, /bz-mention-count[^>]*>1</);
  // A new mention there counts too, though upstream counts nothing in a muted channel.
  handlers['new-message']({ channelCode: 'quiet', message: { id: 9, user_id: 2, content: 'hi @bob' } });
  assert.match(rows.get('quiet').marks(), /bz-mention-count[^>]*>2</);
});

test('new mentions count where you are not looking, and reading clears them', () => {
  const { app, rows, handlers } = setup({ channels: CHANNELS });
  handlers['new-message']({ channelCode: 'general', message: { id: 10, user_id: 2, content: '@bob look' } });
  handlers['new-message']({ channelCode: 'general', message: { id: 11, user_id: 2, content: 'no ping' } });
  handlers['new-message']({ channelCode: 'general', message: { id: 12, user_id: 1, content: '@everyone from me' } });
  handlers['new-message']({ channelCode: 'here', message: { id: 13, user_id: 2, content: '@bob seen as it came' } });
  handlers['new-message']({ channelCode: 'general', message: { id: 14, user_id: 2, content: '@everyone' } });
  assert.match(rows.get('general').marks(), /bz-mention-count[^>]*>2</);
  assert.equal(rows.get('here').marks(), '');
  handlers['channel-read']({ channelCode: 'general', messageId: 10 });
  assert.match(rows.get('general').marks(), /bz-mention-count[^>]*>1</, 'read on another device up to 10');
  app.switchChannel('general');
  assert.equal(rows.get('general').marks(), '');
});

test('a reply in a forum post you are in shows 💬 until it is opened', () => {
  const { rows, handlers } = setup({ channels: CHANNELS });
  handlers['new-thread-message']({ channelCode: 'forum', parentId: 60, followerIds: [1, 2], message: { id: 61, user_id: 2, content: 'x' } });
  handlers['new-thread-message']({ channelCode: 'forum', parentId: 62, followerIds: [2], message: { id: 63, user_id: 2, content: 'not mine' } });
  assert.match(rows.get('forum').marks(), /💬/);
  handlers['thread-messages']({ parentId: 60 });
  assert.equal(rows.get('forum').marks(), '');
});

test('thread mentions add to the red number, which then opens the thread', () => {
  const { app, rows } = setup({ channels: CHANNELS });
  let opened = null;
  app._openThreadMentionFrom = (code) => { opened = code; };
  app._threadMentions = { general: [{ parentId: 5, messageId: 6 }] };
  app._bzPaintAll();
  const box = rows.get('general').children[0];
  assert.match(box.innerHTML, /bz-mention-count bz-opens-thread[^>]*>1</);
  let stopped = false;
  box.onclick({ target: { closest: () => true }, stopPropagation: () => { stopped = true; } });
  assert.equal(opened, 'general');
  assert.equal(stopped, true);
});

test('folded categories show what is inside; the tab title shows mentions or a dot', () => {
  const { app, cats, document, handlers } = setup({ channels: [
    { id: 1, code: 'here' }, { id: 2, code: 'a', category: 'Games' }, { id: 3, code: 'b', category: 'Games' }, { id: 5, code: 'dm', is_dm: 1 },
  ], store: { haven_cat_collapsed_Games: 'true' } });
  const cat = new El('section-label category-label', { category: 'Games' });
  cats.push(cat);
  app.unreadCounts = { a: 3 };
  app._bzPaintAll();
  assert.match(cat.marks(), /bz-mark-dot/);
  assert.doesNotMatch(cat.marks(), /bz-mention-count/);
  assert.equal(document.title, '• Haven');
  handlers['new-message']({ channelCode: 'b', message: { id: 20, user_id: 2, content: '@bob' } });
  assert.match(cat.marks(), /bz-mention-count[^>]*>1</);
  app.unreadCounts.dm = 2;
  app._bzPaintAll();
  assert.equal(document.title, '(3) Haven', 'unread DMs count like mentions');
  app.unreadCounts = {};
  app._bzMentionIds.clear();
  app._bzPaintAll();
  assert.equal(document.title, 'Haven');
});

test('the module is wired in and upstream counts are hidden on server channels only', () => {
  const src = read('public/js/modules/app-bazaar-unread-marks.js');
  assert.match(src, /\.channel-item:not\(\.dm-item\) > \.channel-badge:not\(\.bz-mention-count\)/);
  const app = read('public/js/app.js');
  assert.match(app, /import BazaarUnreadMarkMethods from '\.\/modules\/app-bazaar-unread-marks\.js\?v=bazaar-\d+';/);
  assert.match(app, /this\._bazaarSetupUnreadMarks\(\);/);
  const en = JSON.parse(read('public/locales/en.json'));
  for (const k of ['unread', 'thread', 'forum', 'mentions_one', 'mentions_other']) assert.ok(en.bazaar_unread[k], k);
  assert.match(read('public/js/modules/app-mentions.js'), /@\(everyone\|here\)\(\?!\\w\)\/i\.test\(content\)\) return true;/);
});

const clearers = {
  _clearThreadMentionsForChannel(code) { delete this._threadMentions[code]; },
  _clearThreadUnread(id) { this._threadUnread.delete(Number(id)); },
};
const MARKS = { channels: {
  general: { mentions: [7], news: [{ parentId: 50, count: 3 }] },
  forum: { mentions: [], news: [{ parentId: 60, count: 1 }], forum: true },
} };

test('Mark as Read clears the red number, 🧵 and 💬 at once, and Mark everything clears them all', () => {
  const { app, rows, handlers, emitted } = setup({ channels: CHANNELS, extra: clearers });
  handlers['bazaar-unread-marks'](MARKS);
  app._threadMentions = { general: [{ parentId: 50, messageId: 51 }], forum: [{ parentId: 60, messageId: 61 }] };
  app.forumUnread = { forum: 2 };
  app._bzPaintAll();
  assert.equal(app._bzHasMarks('general'), true, 'the menu offers Mark as Read');
  app._bzMarkThreadsRead('general');
  assert.equal(JSON.stringify(emitted), JSON.stringify([['bazaar-mark-threads-read', { code: 'general' }]]));
  assert.equal(rows.get('general').marks(), '');
  assert.equal(app._bzHasMarks('general'), false);
  assert.equal(app._threadMentions.general, undefined);
  assert.equal(app._threadUnread.has(50), false);
  assert.match(rows.get('forum').marks(), /💬/, 'other channels keep theirs');
  // Mark everything as read, here or on another device.
  handlers['bazaar-threads-read']({ codes: null });
  assert.equal(rows.get('forum').marks(), '');
  assert.equal(JSON.stringify(app._threadMentions), '{}');
  assert.equal(app.forumUnread.forum, 0);
});

test('Mark read on one row of the Threads list clears its 💬 and mentions here', () => {
  const seen = {};
  const { app, rows, handlers } = setup({ channels: CHANNELS, extra: {
    _markThreadListRead(id) { seen.marked = id; this._threadUnread.delete(Number(id)); },
    _clearThreadMentionsForParent(code, id) { seen.cleared = `${code}:${id}`; },
  } });
  handlers['bazaar-unread-marks'](MARKS);
  assert.match(rows.get('forum').marks(), /💬/);
  app._markThreadListRead('60');
  assert.equal(seen.marked, '60', 'upstream still runs');
  assert.equal(seen.cleared, 'forum:60');
  assert.equal(rows.get('forum').marks(), '');
});

test('the mark-read menus and the forum button read threads too', () => {
  assert.match(read('public/js/modules/app-channel-menu.js'), /this\._bzMarkThreadsRead\?\.\(code\)/);
  const ctx = read('public/js/modules/app-channel-context.js');
  assert.match(ctx, /this\._bzMarkThreadsRead\?\.\(null\)/);
  assert.match(ctx, /this\._bzHasMarks\?\.\(code\)/);
  assert.match(ctx, /forums\.forEach\(code => this\.socket\.emit\('mark-forum-read'/);
  assert.match(read('public/js/modules/app-forum.js'), /this\._bzMarkThreadsRead\?\.\(code\)/);
  const index = read('src/socketHandlers/index.js');
  assert.match(index, /require\('\.\/bazaarMarkRead'\)/);
  assert.match(index, /registerBazaarMarkRead\(socket, ctx\)/);
});
