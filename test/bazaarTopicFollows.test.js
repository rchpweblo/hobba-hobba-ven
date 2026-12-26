'use strict';

// Bizarre Bazaar fork: following and unfollowing forum posts
// (src/bazaarTopicFollows.js).
//
//   node --test test/bazaarTopicFollows.test.js

const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const follows = require('../src/bazaarTopicFollows');
const threadNotify = require('../src/threadNotify');
const marks = require('../src/bazaarUnreadMarks');

// Forum 1. Post 10 by user 1 with replies by 2 and 3; post 20 by user 2 with
// two replies by 3; post 30 by user 2 without replies.
function setup() {
  const db = new Database(':memory:');
  db.exec(`
    CREATE TABLE users (id INTEGER PRIMARY KEY);
    CREATE TABLE channels (id INTEGER PRIMARY KEY, code TEXT, is_forum INTEGER, is_dm INTEGER, role_gate TEXT);
    CREATE TABLE channel_members (channel_id INTEGER, user_id INTEGER);
    CREATE TABLE messages (id INTEGER PRIMARY KEY, channel_id INTEGER, user_id INTEGER, thread_id INTEGER);
    CREATE TABLE thread_reads (user_id INTEGER, thread_id INTEGER, last_read_reply_id INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (user_id, thread_id));
    CREATE TABLE forum_topic_mutes (user_id INTEGER, topic_id INTEGER, PRIMARY KEY (user_id, topic_id));
    INSERT INTO users VALUES (1), (2), (3), (4);
    INSERT INTO channels VALUES (1, 'aaaaaaaa', 1, 0, NULL), (2, 'bbbbbbbb', 1, 0, NULL);
    INSERT INTO channel_members VALUES (1, 4);
    INSERT INTO messages VALUES (10, 1, 1, NULL), (11, 1, 2, 10), (12, 1, 3, 10),
      (20, 1, 2, NULL), (21, 1, 3, 20), (22, 1, 3, 20), (30, 1, 2, NULL), (40, 2, 1, NULL);
  `);
  follows.migrateBazaarTopicFollows(db);
  follows.migrateBazaarTopicFollows(db); // every start runs it
  const h = {
    db,
    reply: (id, user, topic) => db.prepare('INSERT INTO messages VALUES (?, 1, ?, ?)').run(id, user, topic),
    set: (user, topic, on) => follows.setFollow(db, user, topic, on),
    who: (topic) => threadNotify.followerIds(db, topic).join(' '),
    mine: (user) => [...follows.followedIn(db, user, [10, 20, 30])].sort((a, b) => a - b).join(' '),
    news: (user) => (marks.newsByChannel(db, user).get(1) || []).map(n => `${n.parentId}:${n.count}`).sort().join(' '),
  };
  return h;
}

test('nothing changes for anyone until they choose', () => {
  const h = setup();
  assert.equal(h.who(10), '1 2 3');
  assert.deepEqual([1, 2, 3, 4].map(h.mine), ['10', '10 20 30', '10 20', '']);
});

test('following a post you never wrote in: you hear new replies, not the old ones', () => {
  const h = setup();
  h.set(4, 20, true);
  assert.equal(h.who(20), '2 3 4');
  assert.equal(h.mine(4), '20');
  assert.equal(h.news(4), '', 'the two old replies are no news');
  h.reply(50, 3, 20);
  assert.equal(h.news(4), '20:1');
  h.set(4, 20, true);
  assert.equal(h.news(4), '20:1', 'following it again hides nothing');
  marks.markThreadsRead(h.db, 4, { code: 'aaaaaaaa' });
  assert.equal(h.news(4), '', 'Mark as Read covers it');
  assert.equal(h.who(20), '2 3 4');
});

test('unfollowing lasts until you reply there again, or follow it', () => {
  const h = setup();
  h.db.exec('INSERT INTO thread_reads VALUES (1, 10, 0)');
  assert.equal(h.news(1), '10:2');
  h.set(1, 10, false);
  assert.equal(h.who(10), '2 3', 'not even the one who started it');
  assert.equal(h.mine(1), '');
  assert.equal(h.news(1), '');
  assert.equal(threadNotify.startedFor(h.db, 30, 3, threadNotify.followerIds(h.db, 30)), null);
  h.reply(50, 2, 10);
  assert.equal(h.who(10), '2 3', 'someone else\'s reply changes nothing');
  h.reply(51, 1, 10);
  assert.equal(h.who(10), '1 2 3');
  assert.equal(h.mine(1), '10');
  h.set(1, 10, false);
  assert.equal(h.who(10), '2 3', 'and off again');
  h.reply(52, 2, 10);
  h.set(1, 10, true);
  assert.equal(h.who(10), '1 2 3');
  assert.equal(h.news(1), '', 'what came while you did not follow is no news');
  h.reply(53, 2, 10);
  assert.equal(h.news(1), '10:1');
});

test('a post you only opened, or marked read, is not followed and gets no 💬', () => {
  const h = setup();
  h.db.exec('INSERT INTO thread_reads VALUES (4, 20, 22), (4, 10, 11)');
  h.reply(50, 3, 20);
  assert.equal(h.news(4), '');
  assert.equal(h.mine(4), '');
  h.set(4, 20, true);
  assert.equal(h.news(4), '', 'following it brings no backlog');
  h.reply(51, 3, 20);
  assert.equal(h.news(4), '20:1');
});

test('Follow on a post you follow already keeps its unread replies', () => {
  const h = setup();
  h.reply(50, 2, 10);
  h.db.exec('INSERT INTO thread_reads VALUES (3, 10, 12)');
  assert.equal(h.news(3), '10:1');
  h.set(3, 10, true);
  assert.equal(h.news(3), '10:1');
});

test('messages moved into a followed post are no news to who was caught up', () => {
  const h = setup();
  h.set(4, 20, true);
  h.set(1, 20, true);
  h.reply(50, 3, 20);
  h.db.exec('INSERT INTO thread_reads VALUES (4, 20, 50)');
  const before = follows.caughtUpFollowers(h.db, 20);
  assert.deepEqual(before, [4], 'user 1 has one to read');
  h.reply(60, 2, 20);
  follows.keepCaughtUp(h.db, 20, before);
  assert.equal(h.news(4), '');
  assert.equal(h.news(1), '10:2 20:2');
  assert.equal(h.db.prepare('SELECT last_read_reply_id AS n FROM thread_reads WHERE user_id = 4').get().n, 50, 'the read position is left alone');
});

test('muting wins over following, and unfollowing one post leaves the rest', () => {
  const h = setup();
  h.set(4, 20, true);
  h.set(3, 20, false);
  assert.equal(h.who(20), '2 4');
  assert.equal(h.who(10), '1 2 3');
  h.db.exec('INSERT INTO forum_topic_mutes VALUES (4, 20)');
  h.reply(50, 2, 20);
  assert.equal(h.who(20), '2');
  assert.equal(h.news(4), '');
});

test('without the table Haven\'s own followers stay', () => {
  const h = setup();
  h.db.exec('DROP TABLE bazaar_topic_follows');
  assert.equal(h.who(10), '1 2 3');
});

test('the request covers only posts of a forum you are in, and tells your own tabs', () => {
  const h = setup();
  const on = {}; const heard = [];
  const tab = (id) => ({ user: { id }, emit: (name, d) => heard.push(`${id} ${name} ${d.channelCode} ${d.topicId} ${d.followed}`) });
  const io = { of: () => ({ sockets: new Map([['a', tab(4)], ['b', tab(2)]]) }) };
  require('../src/socketHandlers/forumUnread')({ user: { id: 4 }, on: (name, fn) => { on[name] = fn; } }, { io, db: h.db, roleGateAllows: () => true });
  const ask = (data) => { let r; on['bz-follow-topics'](data, (x) => { r = x; }); return r; };
  assert.deepEqual(ask({ code: 'aaaaaaaa', topicIds: [10, 20, 20, 21, 40, 99, 'x'], followed: true }), { success: true, count: 2 });
  assert.equal(h.mine(4), '10 20');
  assert.deepEqual(heard, ['4 bz-topic-followed aaaaaaaa 10 true', '4 bz-topic-followed aaaaaaaa 20 true']);
  assert.ok(ask({ code: 'bbbbbbbb', topicIds: [40], followed: true }).error, 'a forum you are not in');
  assert.ok(ask(null).error);
  assert.ok(ask({ code: 'aaaaaaaa' }).error);
  assert.deepEqual(ask({ code: 'aaaaaaaa', topicIds: [10], followed: false }), { success: true, count: 1 });
  assert.equal(h.mine(4), '20');
  on['bz-follow-topics']({ code: 'aaaaaaaa', topicIds: [10], followed: true }); // no callback
});
