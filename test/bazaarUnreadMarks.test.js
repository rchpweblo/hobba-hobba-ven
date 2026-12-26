'use strict';

// Bizarre Bazaar fork: what the sidebar's Discord-style marks are built from
// (src/bazaarUnreadMarks.js), and the @ list using the same rule
// (src/mentionFilter.js mentionsMeCondition with extra names).
//
//   node --test test/bazaarUnreadMarks.test.js

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const Database = require('better-sqlite3');
const marks = require('../src/bazaarUnreadMarks');
const { mentionsMeCondition } = require('../src/mentionFilter');

function db() {
  const d = new Database(':memory:');
  d.exec(`
    CREATE TABLE users (id INTEGER PRIMARY KEY, username TEXT);
    CREATE TABLE roles (id INTEGER PRIMARY KEY, name TEXT, mentionable INTEGER NOT NULL DEFAULT 1);
    CREATE TABLE channels (id INTEGER PRIMARY KEY, is_forum INTEGER);
    CREATE TABLE user_roles (id INTEGER PRIMARY KEY, user_id INTEGER, role_id INTEGER, channel_id INTEGER);
    CREATE TABLE messages (id INTEGER PRIMARY KEY, channel_id INTEGER, user_id INTEGER, content TEXT,
      reply_to INTEGER, thread_id INTEGER, type TEXT, created_at DATETIME DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE thread_reads (user_id INTEGER, thread_id INTEGER, last_read_reply_id INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (user_id, thread_id));
    CREATE TABLE forum_topic_mutes (user_id INTEGER, topic_id INTEGER, PRIMARY KEY (user_id, topic_id));
    INSERT INTO users VALUES (1, 'bob'), (2, 'amy');
    INSERT INTO roles VALUES (1, 'Night Crew', 1), (2, 'Quiet', 0), (3, 'Other', 1), (4, 'a*b', 1);
    INSERT INTO user_roles (user_id, role_id) VALUES (1, 1), (1, 2), (1, 4);
  `);
  require('../src/bazaarTopicFollows').migrateBazaarTopicFollows(d);
  return d;
}
const add = (d, id, user, content, extra = {}) => d.prepare(
  'INSERT INTO messages (id, channel_id, user_id, content, reply_to, thread_id, type) VALUES (?, ?, ?, ?, ?, ?, ?)'
).run(id, extra.channel || 1, user, content, extra.reply || null, extra.thread || null, extra.type || null);

test('the red number counts @you, replies to you, @everyone, @here and roles you hold', () => {
  const d = db();
  add(d, 1, 1, 'my own message');
  add(d, 2, 2, 'hey @bob');
  add(d, 3, 2, 'a reply', { reply: 1 });
  add(d, 4, 2, '@everyone meeting');
  add(d, 5, null, 'relayed @here');
  add(d, 6, 2, 'calling @night crew tonight');
  add(d, 7, 2, '@quiet is not pingable');
  add(d, 8, 2, '@other is not my role');
  add(d, 9, 2, '@\u200Beveryone was not allowed');
  add(d, 10, 2, '@bobby is someone else');
  add(d, 11, 1, '@everyone I said it myself');
  add(d, 12, 2, 'thread @bob', { thread: 2 });
  add(d, 13, 2, 'the @a*b role');
  const q = marks.mentionsQuery(d, 1, 'Bob');
  const ids = q.pick(d.prepare(q.sql).all(...q.params(1, 0)));
  assert.deepEqual(ids, [2, 3, 4, 5, 6, 13]);
  assert.deepEqual(q.pick(d.prepare(q.sql).all(...q.params(1, 4))), [5, 6, 13], 'only after the read position');
  assert.equal(marks.mentionsQuery(d, 1, 'bad name!'), null);
  // Without the SQL function (another database driver) a LIKE per name does it.
  const bare = { prepare: (sql) => d.prepare(sql) };
  const q2 = marks.mentionsQuery(bare, 1, 'Bob');
  assert.doesNotMatch(q2.sql, /bazaar_mentions_any/);
  assert.deepEqual(q2.pick(d.prepare(q2.sql).all(...q2.params(1, 0))), [2, 3, 4, 5, 6, 13]);
});

test('the @ list finds the same messages', () => {
  const d = db();
  add(d, 1, 1, 'my own message');
  add(d, 2, 2, 'hey @bob');
  add(d, 3, 2, 'a reply', { reply: 1 });
  add(d, 4, 2, '@everyone meeting');
  add(d, 5, null, 'relayed @here');
  add(d, 6, 2, 'calling @night crew tonight');
  add(d, 7, 2, '@quiet is not pingable');
  add(d, 8, 2, '@other is not my role');
  add(d, 9, 2, '@\u200Beveryone was not allowed');
  add(d, 13, 2, 'the @a*b role');
  add(d, 14, 2, 'the @aXXb role is not a*b');
  const cond = mentionsMeCondition(1, 'bob', marks.extraMentionNames(d, 1));
  const ids = d.prepare(`SELECT m.id FROM messages m WHERE ${cond.sql} ORDER BY m.id`).all(...cond.params).map(r => r.id);
  assert.deepEqual(ids, [2, 3, 4, 5, 6, 13]);
  assert.match(cond.sql, /bazaar_mentions_any\(content, \?\)/, 'one pass for all the extra names');
  const plain = mentionsMeCondition(1, 'bob');
  assert.deepEqual(d.prepare(`SELECT m.id FROM messages m WHERE ${plain.sql} ORDER BY m.id`).all(...plain.params).map(r => r.id), [2, 3],
    'without extra names it is upstream\'s rule');
});

test('thread news: threads you opened, replied in or started, with replies from others you have not seen', () => {
  const d = db();
  add(d, 100, 2, 'amy starts a thread', { channel: 5 });
  add(d, 101, 2, 'reply', { channel: 5, thread: 100 });
  add(d, 102, 2, 'reply', { channel: 5, thread: 100 });
  d.prepare('INSERT INTO thread_reads VALUES (1, 100, 101)').run(); // bob opened it at 101
  add(d, 200, 1, 'bob starts one', { channel: 5 });
  add(d, 201, 2, 'reply to bob', { channel: 5, thread: 200 }); // never opened, still his
  add(d, 300, 2, 'not followed', { channel: 5 });
  add(d, 301, 2, 'reply', { channel: 5, thread: 300 });
  add(d, 400, 2, 'read up', { channel: 6 });
  add(d, 401, 1, 'bob replies', { channel: 6, thread: 400 });
  d.prepare('INSERT INTO thread_reads VALUES (1, 400, 401)').run();
  add(d, 402, 1, 'bob again', { channel: 6, thread: 400 }); // his own reply is not news
  add(d, 500, 2, 'muted topic', { channel: 7 });
  d.prepare('INSERT INTO thread_reads VALUES (1, 500, 0)').run();
  add(d, 501, 2, 'reply', { channel: 7, thread: 500 });
  d.prepare('INSERT INTO forum_topic_mutes VALUES (1, 500)').run();
  const news = marks.newsByChannel(d, 1);
  assert.deepEqual([...news.keys()], [5]);
  assert.deepEqual(news.get(5).sort((a, b) => a.parentId - b.parentId), [{ parentId: 100, count: 1 }, { parentId: 200, count: 1 }]);

  const sent = marks.marksFor(d, 1, [
    { id: 5, code: 'abc', unreadMentionIds: [3] },
    { id: 7, code: 'frm', is_forum: 1 },
    { id: 9, code: 'dm', is_dm: 1, unreadMentionIds: [4] },
  ]);
  assert.deepEqual(Object.keys(sent.channels), ['abc', 'frm'], 'DMs keep their counts');
  assert.deepEqual(sent.channels.abc.mentions, [3]);
  assert.equal(sent.channels.abc.news.length, 2);
  assert.deepEqual(sent.channels.frm, { mentions: [], news: [], forum: true, newThreads: 0, newPosts: 0 });
});

test('the list made on connect carries the marks', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'socketHandlers', 'channelList.js'), 'utf8');
  assert.match(src, /bazaarUnreadMarks\.mentionsQuery\(db, userId, login, cap\) \|\| upstreamUnreadMentionsQuery/);
  const chans = fs.readFileSync(path.join(__dirname, '..', 'src', 'socketHandlers', 'channels.js'), 'utf8');
  assert.match(chans, /socket\.emit\('channels-list', channels\);[\s\S]{0,200}socket\.emit\('bazaar-unread-marks', require\('\.\.\/bazaarUnreadMarks'\)\.marksFor\(db, socket\.user\.id, channels\)\)/);
  const msgs = fs.readFileSync(path.join(__dirname, '..', 'src', 'socketHandlers', 'messages.js'), 'utf8');
  assert.match(msgs, /mentionsMeCondition\(socket\.user\.id, me\.username, require\('\.\.\/bazaarUnreadMarks'\)\.extraMentionNames\(db, socket\.user\.id\)\)/);
});

// Mark as Read / Mark everything as read on threads (markThreadsRead).
function readDb() {
  const d = new Database(':memory:');
  d.exec(`
    CREATE TABLE channels (id INTEGER PRIMARY KEY, code TEXT, is_dm INTEGER DEFAULT 0, is_forum INTEGER DEFAULT 0);
    CREATE TABLE channel_members (channel_id INTEGER, user_id INTEGER);
    CREATE TABLE messages (id INTEGER PRIMARY KEY, channel_id INTEGER, user_id INTEGER, content TEXT,
      reply_to INTEGER, thread_id INTEGER, type TEXT);
    CREATE TABLE thread_reads (user_id INTEGER, thread_id INTEGER, last_read_reply_id INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (user_id, thread_id));
    CREATE TABLE forum_topic_mutes (user_id INTEGER, topic_id INTEGER, PRIMARY KEY (user_id, topic_id));
    INSERT INTO channels (id, code, is_dm, is_forum) VALUES (1, 'aaaaaaaa', 0, 0), (2, 'bbbbbbbb', 0, 1), (3, 'cccccccc', 0, 0), (4, 'dddddddd', 1, 0);
    INSERT INTO channel_members VALUES (1, 1), (2, 1), (4, 1), (1, 2), (2, 2), (3, 2);
    INSERT INTO messages (id, channel_id, user_id, thread_id) VALUES
      (20, 1, 1, NULL), (21, 1, 2, 20),
      (30, 1, 2, NULL), (31, 1, 2, 30), (32, 1, 2, 30),
      (40, 1, 2, NULL), (41, 1, 2, 40),
      (50, 2, 2, NULL), (49, 2, 1, 50), (51, 2, 2, 50),
      (60, 3, 2, NULL), (61, 3, 2, 60);
    INSERT INTO thread_reads VALUES (1, 30, 0), (1, 50, 0), (1, 60, 0);
  `);
  require('../src/bazaarTopicFollows').migrateBazaarTopicFollows(d);
  return d;
}
const rowFor = (d, id) => d.prepare('SELECT last_read_reply_id AS n FROM thread_reads WHERE user_id = 1 AND thread_id = ?').get(id);
const newsCodes = (d) => [...marks.newsByChannel(d, 1).keys()].sort().join(',');

test('Mark as Read on a channel reads the threads you follow there, and only those', () => {
  const d = readDb();
  assert.equal(newsCodes(d), '1,2,3');
  assert.equal(marks.markThreadsRead(d, 1, { code: 'aaaaaaaa' }).join(','), 'aaaaaaaa');
  assert.equal(newsCodes(d), '2,3', 'nothing new in channel 1 after a reconnect');
  assert.equal(rowFor(d, 30).n, 32);
  assert.equal(rowFor(d, 20).n, 21, 'a thread you started');
  assert.equal(rowFor(d, 40), undefined, 'a thread you never followed is not followed now');
  assert.equal(rowFor(d, 50).n, 0, 'other channels are left alone');
  // A read position never moves back.
  d.prepare('UPDATE thread_reads SET last_read_reply_id = 99 WHERE thread_id = 30').run();
  marks.markThreadsRead(d, 1, { code: 'aaaaaaaa' });
  assert.equal(rowFor(d, 30).n, 99);
});

test('Mark everything as read covers every channel you are in, and nothing else', () => {
  const d = readDb();
  assert.equal(marks.markThreadsRead(d, 1, { code: null }).sort().join(','), 'aaaaaaaa,bbbbbbbb', 'no DMs, no channels you are not in');
  assert.equal(newsCodes(d), '3');
  assert.equal(rowFor(d, 50).n, 51);
  assert.equal(rowFor(d, 60).n, 0);
  assert.equal(rowFor(d, 40), undefined);
});

test('marking threads read checks the channel', () => {
  const d = readDb();
  assert.equal(marks.markThreadsRead(d, 1, { code: 'not-a-code' }).length, 0);
  assert.equal(marks.markThreadsRead(d, 1, { code: 'cccccccc' }).length, 0, 'not a member');
  assert.equal(rowFor(d, 60).n, 0);
  assert.equal(marks.markThreadsRead(d, 1, { code: 'cccccccc', isAdmin: true }).join(','), 'cccccccc', 'admins may');
  assert.equal(rowFor(d, 60).n, 61);
  assert.equal(marks.markThreadsRead(d, 0, { code: null }).length, 0);
});
