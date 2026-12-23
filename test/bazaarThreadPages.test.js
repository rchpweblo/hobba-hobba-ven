'use strict';

// Bizarre Bazaar fork: get-thread-messages sends a thread a page at a time,
// newest first, and `before` asks for the page older than a reply. Topics
// copied from Discord run to tens of thousands of replies.
//
//   node --test test/bazaarThreadPages.test.js

const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const Database = require('better-sqlite3');
const { createHarness, wait } = require('./socketServerHarness');

const h = createHarness(3533, 'bazaar-thread-pages');

test.before(() => h.start());
test.after(() => h.stop());

test('a long thread opens on its newest 80 and goes back 50 at a time', async () => {
  const admin = await h.register('admin');
  const S = await h.connect(admin.token);
  const made = h.next(S, 'channels-list', (chs) => Array.isArray(chs) && chs.some((c) => c.name === 'long'));
  S.emit('create-channel', { name: 'long' });
  const long = (await made).find((c) => c.name === 'long');
  S.emit('enter-channel', { code: long.code });
  await wait(200);
  const parent = h.next(S, 'new-message', (d) => d && d.message && d.message.content === 'the topic');
  S.emit('send-message', { code: long.code, content: 'the topic' });
  const parentId = (await parent).message.id;

  // 320 replies, written straight to the database: sending them would trip the flood limit.
  const db = new Database(path.join(h.dataDir, 'haven.db'));
  const channelId = db.prepare('SELECT id FROM channels WHERE code = ?').get(long.code).id;
  const add = db.prepare("INSERT INTO messages (channel_id, user_id, content, thread_id, created_at) VALUES (?, ?, ?, ?, datetime('now', ?))");
  db.transaction(() => { for (let i = 1; i <= 320; i++) add.run(channelId, admin.id, `reply ${i}`, parentId, `-${1000 - i} seconds`); })();
  db.close();

  const page = async (before) => {
    const got = h.next(S, 'thread-messages', (d) => d && d.parentId === parentId && (d.before || null) === (before || null));
    S.emit('get-thread-messages', before ? { parentId, before } : { parentId, paged: true });
    return got;
  };
  const ids = (d) => d.messages.map((m) => m.content);

  const first = await page();
  assert.equal(first.messages.length, 80);
  assert.equal(first.hasMore, true);
  assert.equal(first.messages[0].content, 'reply 241', 'the newest 80, oldest of them first');
  assert.equal(first.messages[79].content, 'reply 320');

  let upto = 240;
  let from = first.messages[0].id;
  for (;;) {
    const d = await page(from);
    const size = Math.min(50, upto);
    assert.equal(d.messages.length, size);
    assert.equal(d.messages[size - 1].content, `reply ${upto}`, 'carries straight on from the page before');
    upto -= size;
    assert.equal(d.hasMore, upto > 0);
    if (!d.hasMore) break;
    from = d.messages[0].id;
  }
  assert.equal(upto, 0, 'down to the first reply');

  // An id that is not a reply in this thread pages nothing.
  const stray = await page(parentId);
  assert.equal(stray.messages.length, 0);
  assert.equal(stray.hasMore, false);

  // A client that does not ask for pages (the Android app) gets the whole thread, up to
  // its newest 1,000 replies (test/bazaarBigData.test.js).
  const whole = h.next(S, 'thread-messages', (d) => d && d.parentId === parentId && !d.before && d.messages.length === 320);
  S.emit('get-thread-messages', { parentId });
  const all = await whole;
  assert.equal(all.hasMore, false);
  assert.equal(all.messages[0].content, 'reply 1');

  // A jump to an old reply gets the replies around it, and reads on down from there.
  const target = all.messages.find((m) => m.content === 'reply 100');
  const near = h.next(S, 'thread-messages', (d) => d && d.parentId === parentId && d.around === target.id);
  S.emit('get-thread-messages', { parentId, around: target.id });
  const win = await near;
  assert.equal(win.messages.length, 81, '40 either side of it, and it');
  assert.equal(win.messages[0].content, 'reply 60');
  assert.equal(win.messages[40].content, 'reply 100');
  assert.equal(win.messages[80].content, 'reply 140');
  assert.equal(win.hasMore, true, 'older remain');
  assert.equal(win.hasNewer, true, 'newer remain');

  const down = h.next(S, 'thread-messages', (d) => d && d.parentId === parentId && d.after === win.messages[80].id);
  S.emit('get-thread-messages', { parentId, after: win.messages[80].id });
  const next = await down;
  assert.equal(next.messages.length, 50);
  assert.equal(next.messages[0].content, 'reply 141');
  assert.equal(next.messages[49].content, 'reply 190');
  assert.equal(next.hasNewer, true);

  const near2 = all.messages.find((m) => m.content === 'reply 300');
  const last = h.next(S, 'thread-messages', (d) => d && d.parentId === parentId && d.after === near2.id);
  S.emit('get-thread-messages', { parentId, after: near2.id });
  const end = await last;
  assert.equal(end.messages.length, 20);
  assert.equal(end.hasNewer, false, 'that is the newest');

  // Near the start, the window is short on the older side.
  const early = all.messages.find((m) => m.content === 'reply 3');
  const start = h.next(S, 'thread-messages', (d) => d && d.parentId === parentId && d.around === early.id);
  S.emit('get-thread-messages', { parentId, around: early.id });
  const head = await start;
  assert.equal(head.messages[0].content, 'reply 1');
  assert.equal(head.hasMore, false);
});
