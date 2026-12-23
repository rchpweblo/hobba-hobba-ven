'use strict';

// Bizarre Bazaar fork: a reader who scrolls fast and comes to rest at the
// edge of a channel or a thread still gets the next page, without having to
// scroll away and back (app-bazaar-history-pages.js,
// app-bazaar-thread-pages.js).
//
//   node --test test/bazaarScrollPages.test.js

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { pathToFileURL } = require('node:url');

const file = (f) => path.join(__dirname, '..', 'public', 'js', 'modules', f);
const read = (f) => fs.readFileSync(file(f), 'utf8');
const mod = (f) => pathToFileURL(file(f)).href;
let History, Thread;
test.before(async () => {
  History = (await import(mod('app-bazaar-history-pages.js'))).default;
  Thread = (await import(mod('app-bazaar-thread-pages.js'))).default;
});
test.beforeEach((t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1e6 });
  global.requestAnimationFrame = (f) => setTimeout(f, 16);
  global.t = (k) => k;
});
test.afterEach(() => { delete global.document; delete global.requestAnimationFrame; delete global.t; });

function channel(over = {}) {
  const box = { scrollTop: 0, clientHeight: 800, scrollHeight: 8000, ...over.box };
  global.document = { getElementById: (id) => (id === 'messages' ? box : null) };
  const sent = [];
  const app = Object.assign(Object.create(null), History, {
    currentChannel: 'aa', _oldestMsgId: 100, _newestMsgId: 200, _noMoreHistory: false, _noMoreFuture: true,
    socket: { emit: (e, d) => sent.push(d) },
  }, over.app);
  return { app, box, sent };
}

test('scrolled into the top while a page was on its way: the next one follows by itself', (t) => {
  const { app, box, sent } = channel();
  app._bazaarPageHistory(-900);
  assert.deepEqual(sent, [{ code: 'aa', before: 100, limit: 50 }]);
  app._bazaarPageHistory(-900);
  assert.equal(sent.length, 1, 'one at a time');
  // The page is in, 100 ms after it was asked for, and the reader is at the top.
  t.mock.timers.tick(100);
  app._loadingHistory = false; app._oldestMsgId = 50; box.scrollTop = 0;
  app._bazaarPageAgain('older');
  t.mock.timers.tick(100);
  assert.equal(sent.length, 1, 'not sooner than 300 ms after the last');
  t.mock.timers.tick(150);
  assert.equal(sent.length, 2);
  assert.equal(sent[1].before, 50);
});

test('a page that moved the reader off the edge is not followed by another', (t) => {
  const { app, box, sent } = channel();
  app._bazaarPageHistory(-900);
  app._loadingHistory = false; box.scrollTop = 1200; // within the 2.5 screens a scroll asks ahead by
  app._bazaarPageAgain('older');
  t.mock.timers.tick(5000);
  assert.equal(sent.length, 1);
});

test('only the end that got a page is looked at again, so a short list does not load for ever', (t) => {
  const { app, box, sent } = channel({ box: { scrollHeight: 900, scrollTop: 50 }, app: { _noMoreHistory: true, _noMoreFuture: false } });
  app._bazaarPageAgain('older');
  t.mock.timers.tick(5000);
  assert.equal(sent.length, 0, 'the newer end is not loaded for a page at the older end');
  app._bazaarPageHistory(40);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].after, 200);
  void box;
});

test('no request for a channel that was left meanwhile, a calendar, or a list being changed', (t) => {
  const { app, sent } = channel();
  app._bazaarPageAgain('older');
  app.currentChannel = 'bb';
  t.mock.timers.tick(1000);
  app._suppressCoupleCheck = true; app._bazaarPageHistory(-10);
  app._suppressCoupleCheck = false; app._channelView = true; app._bazaarPageHistory(-10);
  app._channelView = false; app._noMoreHistory = true; app._bazaarPageHistory(-10);
  assert.equal(sent.length, 0);
});

test('the socket handlers look again after a page at either end', () => {
  const src = read('app-socket-channels.js');
  assert.match(src, /this\._loadingHistory = false;\n\s*this\._bazaarPageAgain\('older'\);/);
  assert.match(src, /this\._loadingFuture = false;\n\s*this\._bazaarPageAgain\('newer'\);/);
  assert.match(src, /this\._bazaarPageHistory\(went\);/);
  const app = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'app.js'), 'utf8');
  assert.match(app, /\n {2}BazaarHistoryPageMethods,/);
});

// A panel 600 high at y=100, holding a topic post and then replies 100 high.
function thread({ post = 0, replies = 20, scrollTop = 0 } = {}) {
  const sent = [];
  const box = {
    scrollTop, clientHeight: 600, kids: [], get scrollHeight() { return post + this.kids.length * 100; },
    getBoundingClientRect: () => ({ top: 100 }),
    querySelector: (q) => (q.includes('thread-message') ? box.kids[0] || null : null),
    querySelectorAll: () => [...box.kids],
    insertBefore: (el, at) => { if (el.kids) box.kids.splice(box.kids.indexOf(at), 0, ...el.kids); },
  };
  const reply = (id) => {
    const el = { dataset: { msgId: String(id) } };
    el.getBoundingClientRect = () => { const top = 100 + post + box.kids.indexOf(el) * 100 - box.scrollTop; return { top, bottom: top + 100 }; };
    return el;
  };
  box.kids = Array.from({ length: replies }, (_, i) => reply(1000 + i));
  global.document = {
    getElementById: (id) => (id === 'thread-messages' ? box : null),
    createDocumentFragment: () => ({ kids: [] }),
    createElement: () => ({ style: {}, addEventListener() {} }),
  };
  const finished = [];
  const app = Object.assign(Object.create(null), Thread, {
    _activeThreadParent: 7, _bazaarThreadMore: true, _bazaarThreadNewer: false, _bazaarThreadScrollBound: true,
    socket: { emit: (e, d) => sent.push(d) },
    _appendThreadMessage: (msg, o) => { const el = reply(msg.id); o.into.kids.push(el); o.added.push(el); },
    _finishThreadReply: (el) => { assert.ok(box.kids.includes(el), 'link cards and videos once it is in the panel'); finished.push(el); },
  });
  return { app, box, sent, finished };
}
const page = (from, n) => Array.from({ length: n }, (_, i) => ({ id: from + i }));

test('older replies are asked for two and a half panels ahead, going up', () => {
  const { app, sent } = thread({ replies: 60, scrollTop: 1400 });
  app._bazaarThreadPageMore(30);
  assert.equal(sent.length, 0, 'not while going down');
  app._bazaarThreadPageMore(-30);
  assert.deepEqual(sent, [{ parentId: 7, before: 1000 }]);
});

test('an older page goes in above and the reader stays on the same reply, then the edge is looked at again', (t) => {
  const { app, box, sent, finished } = thread();
  app._bazaarThreadPageMore(-500);
  assert.equal(sent.length, 1);
  box.scrollTop = 0;
  app._bazaarThreadPrepend({ parentId: 7, before: 1000, hasMore: true, messages: page(500, 3) });
  assert.equal(finished.length, 3);
  assert.deepEqual(box.kids.slice(0, 4).map((k) => Number(k.dataset.msgId)), [500, 501, 502, 1000], 'in order');
  assert.equal(box.scrollTop, 300, 'reply 1000 is where it was');
  t.mock.timers.tick(1000);
  assert.equal(sent.length, 1, 'off the edge: nothing more');
  box.scrollTop = 0;
  app._bazaarThreadPageMore(-300);
  assert.equal(sent[1].before, 500);
  app._bazaarThreadPrepend({ parentId: 7, before: 500, hasMore: true, messages: page(400, 1) });
  t.mock.timers.tick(1000);
  assert.equal(sent.length, 3, 'still at the edge after a small page: the next is asked for with no scroll');
});

test("a reader up in the topic's own post is left to read it", (t) => {
  const { app, box, sent } = thread({ post: 2000, scrollTop: 0 });
  app._bazaarThreadPageMore(-100);
  assert.equal(sent.length, 0);
  // One that was already on its way does not move them.
  app._bazaarThreadPrepend({ parentId: 7, before: 1000, hasMore: true, messages: page(500, 3) });
  t.mock.timers.tick(1000);
  assert.equal(box.scrollTop, 0);
  assert.equal(sent.length, 0);
  box.scrollTop = 1900; // the first reply is in view
  app._bazaarThreadPageMore(20);
  assert.equal(sent.length, 1);
});

test('a page for a thread opened again, or for another one, is dropped', () => {
  const { app, box } = thread({ replies: 20, scrollTop: 900 });
  app._bazaarThreadPrepend({ parentId: 7, before: 555, hasMore: true, messages: page(500, 3) });
  app._bazaarThreadPrepend({ parentId: 8, before: 1000, hasMore: true, messages: page(500, 3) });
  app._bazaarThreadAppendNewer({ parentId: 7, after: 1000, hasNewer: false, messages: page(2000, 3) });
  assert.equal(box.kids.length, 20);
});

test('a page the server refused is asked for again', (t) => {
  const { app, box, sent } = thread();
  box.scrollTop = 0;
  app._bazaarThreadPageMore(-500);
  t.mock.timers.tick(3900);
  assert.equal(sent.length, 1);
  t.mock.timers.tick(200);
  assert.equal(sent.length, 2, 'no answer in 4 s');
  assert.equal(sent[1].before, 1000);
});

test('a further page of a topic does not recount every forum', async (t) => {
  const Unread = (await import(mod('app-forum-unread.js'))).default;
  const heard = {}; const sent = [];
  const app = Object.assign(Object.create(null), Unread, { channels: [], socket: { on: (e, f) => { heard[e] = f; }, emit: (e) => sent.push(e) } });
  app[Object.keys(Unread).find((k) => /setup|listen|init/i.test(k))]();
  app.forumUnread = { aa: 1, bb: 0 };
  heard['thread-messages']({ parentId: 7, before: 10 });
  heard['thread-messages']({ parentId: 7, after: 10 });
  t.mock.timers.tick(5000);
  assert.equal(sent.length, 0);
  heard['thread-messages']({ parentId: 7, before: null, after: null });
  t.mock.timers.tick(5000);
  assert.deepEqual(sent, ['get-forum-unread', 'get-forum-unread']);
});

test('a page of replies is measured and scrolled once, not reply by reply', () => {
  const src = read('app-threads.js');
  assert.match(src, /if \(opts\.added\) \{ opts\.added\.push\(el\); return; \}/);
  assert.match(src, /const gapBefore = opts\.live \? /);
  assert.match(read('app-socket-events.js'), /if \(data\.messages\?\.length\) \{\n\s*this\._bazaarThreadDraw\(data\.messages\);\n\s*container\.scrollTop = container\.scrollHeight;\n\s*\}/, 'a topic with no replies opens at the top of its post');
});
