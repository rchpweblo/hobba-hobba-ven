'use strict';

// Bizarre Bazaar fork: the orange new thread / forum post badge
// (src/bazaarNewItems.js, src/socketHandlers/bazaarMarkRead.js).
//
//   node --test test/bazaarNewItems.test.js

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const Database = require('better-sqlite3');
const news = require('../src/bazaarNewItems');
const marks = require('../src/bazaarUnreadMarks');

// Channel 1 is a text channel, 2 a forum, 3 a channel user 1 is not in, 4 a DM.
function db(before = '') {
  const d = new Database(':memory:');
  d.exec(`
    CREATE TABLE users (id INTEGER PRIMARY KEY, username TEXT);
    CREATE TABLE server_settings (key TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE channels (id INTEGER PRIMARY KEY, code TEXT, is_dm INTEGER DEFAULT 0, is_forum INTEGER DEFAULT 0);
    CREATE TABLE channel_members (channel_id INTEGER, user_id INTEGER);
    CREATE TABLE messages (id INTEGER PRIMARY KEY, channel_id INTEGER, user_id INTEGER, content TEXT,
      reply_to INTEGER, thread_id INTEGER, type TEXT);
    CREATE TABLE thread_reads (user_id INTEGER, thread_id INTEGER, last_read_reply_id INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (user_id, thread_id));
    CREATE TABLE forum_topic_mutes (user_id INTEGER, topic_id INTEGER, PRIMARY KEY (user_id, topic_id));
    INSERT INTO users VALUES (1, 'bob'), (2, 'amy'), (3, 'cy');
    INSERT INTO channels (id, code, is_dm, is_forum) VALUES (1, 'aaaaaaaa', 0, 0), (2, 'bbbbbbbb', 0, 1), (3, 'cccccccc', 0, 0), (4, 'dddddddd', 1, 0);
    INSERT INTO channel_members VALUES (1, 1), (2, 1), (4, 1), (1, 2), (2, 2), (3, 2), (4, 2);
    ${before}
  `);
  news.migrateBazaarNewItems(d);
  require('../src/bazaarTopicFollows').migrateBazaarTopicFollows(d);
  return d;
}
const add = (d, id, channel, user, thread = null) => d.prepare(
  'INSERT INTO messages (id, channel_id, user_id, thread_id) VALUES (?, ?, ?, ?)'
).run(id, channel, user, thread);
const counts = (d, u = 1) => Object.fromEntries([...news.newItemsByChannel(d, u)].map(([k, v]) => [k, `${v.threads}/${v.posts}`]));

test('nothing from before the install counts', () => {
  const d = db(`INSERT INTO messages (id, channel_id, user_id, thread_id) VALUES
    (10, 1, 2, NULL), (11, 1, 3, 10), (12, 2, 2, NULL);`);
  assert.equal(news.baseline(d), 12);
  assert.deepEqual(counts(d), {});
  // A reply now in a thread started before is not a new thread.
  add(d, 13, 1, 3, 10);
  assert.deepEqual(counts(d), {});
  // Running the migration again keeps the first baseline.
  add(d, 14, 2, 2);
  news.migrateBazaarNewItems(d);
  assert.equal(news.baseline(d), 12);
  assert.deepEqual(counts(d), { 2: '0/1' });
});

test('new threads: started by others on others\' messages, not ones you follow', () => {
  const d = db();
  add(d, 1, 1, 2);            // amy's message
  add(d, 2, 1, 3, 1);         // cy starts a thread on it: new
  add(d, 3, 1, 2, 1);         // more replies do not add to it
  add(d, 4, 1, 1);            // bob's own message
  add(d, 5, 1, 2, 4);         // a thread on bob's message: his own, the 🧵 mark covers it
  add(d, 6, 1, 3);
  add(d, 7, 1, 1, 6);         // bob started this thread himself
  add(d, 8, 1, 3);
  add(d, 9, 1, 2, 8);         // bob already follows this one
  d.prepare('INSERT INTO thread_reads VALUES (1, 8, 0)').run();
  add(d, 10, 3, 2);
  add(d, 11, 3, 3, 10);       // another channel
  add(d, 12, 4, 2);
  add(d, 13, 4, 2, 12);       // a DM is never counted
  assert.deepEqual(counts(d), { 1: '1/0', 3: '1/0' });
  // amy started some of them: her count leaves those out.
  assert.deepEqual(counts(d, 2), { 1: '1/0' }, 'for amy only thread 6: 1 and 10 are on her messages, she started 4 and 8');
});

test('new forum posts: top-level posts by others; replies in a forum are not threads', () => {
  const d = db();
  add(d, 1, 2, 2);
  add(d, 2, 2, 1);           // bob's own post
  add(d, 3, 2, 3, 1);        // a reply in a forum post
  add(d, 4, 2, null);        // a relayed post with no Haven author
  assert.deepEqual(counts(d), { 2: '0/2' });
});

test('opening the list sees what is there, per kind, on the channel', () => {
  const d = db();
  add(d, 1, 1, 2); add(d, 2, 1, 3, 1);
  add(d, 3, 2, 2);
  assert.deepEqual(counts(d), { 1: '1/0', 2: '0/1' });
  assert.deepEqual(news.markNewsSeen(d, 1, ['bbbbbbbb'], ['post']), ['bbbbbbbb']);
  assert.deepEqual(counts(d), { 1: '1/0' });
  // Seeing posts does not see threads.
  assert.deepEqual(news.markNewsSeen(d, 1, ['aaaaaaaa'], ['post']), ['aaaaaaaa']);
  assert.deepEqual(counts(d), { 1: '1/0' });
  news.markNewsSeen(d, 1, ['aaaaaaaa'], ['thread']);
  assert.deepEqual(counts(d), {});
  // Only what came later counts again.
  add(d, 4, 1, 2); add(d, 5, 1, 3, 4);
  add(d, 6, 2, 3);
  assert.deepEqual(counts(d), { 1: '1/0', 2: '0/1' });
  // A seen position never moves back.
  d.prepare("UPDATE bazaar_news_seen SET seen_id = 99 WHERE channel_id = 1 AND kind = 'thread'").run();
  news.markNewsSeen(d, 1, ['aaaaaaaa'], ['thread']);
  assert.equal(d.prepare("SELECT seen_id FROM bazaar_news_seen WHERE user_id = 1 AND channel_id = 1 AND kind = 'thread'").get().seen_id, 99);
});

test('seeing checks the channel', () => {
  const d = db();
  add(d, 1, 3, 2); add(d, 2, 3, 3, 1);
  assert.deepEqual(news.markNewsSeen(d, 1, ['not-a-code'], ['thread']), []);
  assert.deepEqual(news.markNewsSeen(d, 1, ['cccccccc'], ['thread']), [], 'not a member');
  assert.deepEqual(news.markNewsSeen(d, 1, ['dddddddd'], ['thread']), [], 'a DM');
  assert.deepEqual(news.markNewsSeen(d, 1, ['aaaaaaaa'], ['nonsense']), []);
  assert.deepEqual(news.markNewsSeen(d, 1, ['cccccccc'], ['thread'], { isAdmin: true }), ['cccccccc'], 'admins may');
  assert.deepEqual(news.markNewsSeen(d, 0, ['aaaaaaaa']), []);
  assert.deepEqual(news.myChannelCodes(d, 1).sort(), ['aaaaaaaa', 'bbbbbbbb']);
});

test('the counts stop at 99', () => {
  const d = db();
  const ins = d.prepare('INSERT INTO messages (id, channel_id, user_id, thread_id) VALUES (?, 2, 2, NULL)');
  d.transaction(() => { for (let i = 1; i <= 120; i++) ins.run(i); })();
  assert.deepEqual(counts(d), { 2: '0/99' });
});

test('the marks sent on connect carry the counts', () => {
  const d = db();
  add(d, 1, 1, 2); add(d, 2, 1, 3, 1);
  add(d, 3, 2, 2);
  const out = marks.marksFor(d, 1, [
    { id: 1, code: 'aaaaaaaa' }, { id: 2, code: 'bbbbbbbb', is_forum: 1 }, { id: 4, code: 'dddddddd', is_dm: 1 },
  ]);
  assert.equal(out.channels.aaaaaaaa.newThreads, 1);
  assert.equal(out.channels.aaaaaaaa.newPosts, 0);
  assert.equal(out.channels.bbbbbbbb.newPosts, 1);
  assert.equal(out.channels.dddddddd, undefined);
});

test('wired in: the table at startup, a seen message, and Mark as Read', () => {
  const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
  assert.match(read('src', 'database.js'), /migrateBazaarNewItems\(db\);/);
  const h = read('src', 'socketHandlers', 'bazaarMarkRead.js');
  assert.match(h, /socket\.on\('bazaar-news-seen'/);
  assert.match(h, /kind !== 'thread' && kind !== 'post'/);
  assert.match(h, /tellUser\(io, user\.id, 'bazaar-news-seen'/);
  assert.match(h, /markNewsSeen\(db, user\.id, all \? require\('\.\.\/bazaarNewItems'\)\.myChannelCodes\(db, user\.id\) : \[code\]/);
});

test('the seen message and Mark as Read, end to end with a fake socket', () => {
  const d = db();
  add(d, 1, 1, 2); add(d, 2, 1, 3, 1);
  add(d, 3, 2, 2);
  const handlers = {};
  const sent = [];
  const mine = { user: { id: 1 }, emit: (e, p) => sent.push([e, p]) };
  const other = { user: { id: 2 }, emit: () => assert.fail('only bob\'s sockets hear it') };
  const io = { sockets: { sockets: new Map([['a', mine], ['b', other]]) } };
  require('../src/socketHandlers/bazaarMarkRead')({ user: { id: 1 }, on: (e, fn) => { handlers[e] = fn; } }, { db: d, io });
  let reply;
  handlers['bazaar-news-seen']({ code: 'aaaaaaaa', kind: 'bogus' }, (r) => { reply = r; });
  assert.equal(reply.error, 'bad request');
  handlers['bazaar-news-seen']({ code: 'aaaaaaaa', kind: 'thread' }, (r) => { reply = r; });
  assert.equal(reply.ok, true);
  assert.deepEqual(sent.pop(), ['bazaar-news-seen', { code: 'aaaaaaaa', kind: 'thread' }]);
  assert.deepEqual(counts(d), { 2: '0/1' });
  handlers['bazaar-mark-threads-read']({ all: true }, (r) => { reply = r; });
  assert.equal(reply.ok, true);
  assert.deepEqual(counts(d), {});
});
