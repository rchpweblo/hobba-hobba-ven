'use strict';

// Bizarre Bazaar fork: the @ mentions list (mentions:me) reads two partial
// indexes instead of every message (src/bazaarMentionIndexes.js,
// src/mentionFilter.js).
//
//   node --test test/bazaarMentionIndexes.test.js

const assert = require('node:assert/strict');
const test = require('node:test');
const Database = require('better-sqlite3');
const { migrateBazaarMentionIndexes } = require('../src/bazaarMentionIndexes');
const { mentionsMeCondition } = require('../src/mentionFilter');

function db() {
  const d = new Database(':memory:');
  d.exec(`CREATE TABLE messages (id INTEGER PRIMARY KEY, channel_id INTEGER, user_id INTEGER, content TEXT,
    reply_to INTEGER, thread_id INTEGER, created_at DATETIME DEFAULT CURRENT_TIMESTAMP);
    CREATE INDEX idx_messages_channel_id ON messages(channel_id, id DESC);
    CREATE INDEX idx_messages_reply_to ON messages(reply_to) WHERE reply_to IS NOT NULL;`);
  return d;
}

test('the indexes are made once and a second run changes nothing', () => {
  const d = db();
  migrateBazaarMentionIndexes(d);
  migrateBazaarMentionIndexes(d);
  const names = d.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name LIKE 'idx_bazaar_messages_%' ORDER BY name").all().map(r => r.name);
  assert.deepEqual(names, ['idx_bazaar_messages_at', 'idx_bazaar_messages_user']);
});

test('the mentions search uses them, even inside the channel access filter', () => {
  const d = db();
  migrateBazaarMentionIndexes(d);
  const cond = mentionsMeCondition(1, 'bob');
  const plan = d.prepare(`EXPLAIN QUERY PLAN SELECT m.id FROM messages m
    WHERE m.channel_id IN (?, ?, ?) AND ${cond.sql} ORDER BY m.created_at DESC LIMIT 25`)
    .all(1, 2, 3, ...cond.params).map(r => r.detail).join(' | ');
  assert.match(plan, /idx_bazaar_messages_at/);
  assert.match(plan, /idx_bazaar_messages_user/);
  assert.doesNotMatch(plan, /SCAN m\b(?! USING)/, 'never reads the whole messages table');
});

test('same matches as before: @you, replies to you, not your own', () => {
  const d = db();
  migrateBazaarMentionIndexes(d);
  const ins = d.prepare('INSERT INTO messages (id, channel_id, user_id, content, reply_to) VALUES (?, 1, ?, ?, ?)');
  ins.run(1, 1, 'my message', null);
  ins.run(2, 2, 'hey @bob', null);
  ins.run(3, 2, 'hey @bobby', null);
  ins.run(4, 2, 'no at sign, a reply', 1);
  ins.run(5, 1, '@bob talking to myself', null);
  ins.run(6, null, 'bridged <@123> @bob', null);
  ins.run(7, 2, 'mail bob@bob.com', null);
  const cond = mentionsMeCondition(1, 'bob');
  const ids = d.prepare(`SELECT m.id FROM messages m WHERE ${cond.sql} ORDER BY m.id`).all(...cond.params).map(r => r.id);
  assert.deepEqual(ids, [2, 4, 6]);
});

test('the database runs the migration', () => {
  const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'src', 'database.js'), 'utf8');
  assert.match(src, /require\('\.\/bazaarMentionIndexes'\)/);
  assert.match(src, /migrateBazaarMentionIndexes\(db\);/);
});
