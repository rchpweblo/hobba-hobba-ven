'use strict';

// Bizarre Bazaar fork: the check for messages that still show an uploaded
// file reads only messages that link one (src/bazaarUploadRefs.js), and finds
// the same links as reading them all.
//
//   node --test test/bazaarUploadRefs.test.js

const assert = require('node:assert/strict');
const test = require('node:test');
const Database = require('better-sqlite3');
const { migrateBazaarUploadRefs, uploadTexts, LINKS_UPLOAD } = require('../src/bazaarUploadRefs');
const freeze = require('../src/bazaarFreezeLog');

function fixture() {
  const db = new Database(':memory:');
  db.exec(`CREATE TABLE messages (id INTEGER PRIMARY KEY, content TEXT, persona_avatar TEXT, webhook_avatar TEXT,
    e2e_files TEXT, is_archived INTEGER DEFAULT 0)`);
  migrateBazaarUploadRefs(db);
  migrateBazaarUploadRefs(db); // every start runs it
  const add = db.prepare('INSERT INTO messages (content, persona_avatar, webhook_avatar) VALUES (?, ?, ?)');
  for (let i = 0; i < 200; i++) add.run(`hello ${i}`, null, 'https://cdn.discordapp.com/avatars/1/a.png');
  add.run('look /uploads/kept.png', null, null);
  add.run('no link, only kept.png and 100%', null, null);
  add.run('encoded /uploads/enc%6Fded.png', null, null);
  add.run('/Uploads/sub//deep.png', null, null);
  add.run('hi', '/uploads/persona.png', null);
  add.run('hi', null, 'https://haven.example/uploads/hook.png');
  add.run('/uploads/other.png', null, null);
  return db;
}

test('every message that may show the file comes back, and few others', () => {
  const db = fixture();
  const texts = (...files) => [...uploadTexts(db, new Set(files))].filter(t => !t.includes('%6F'));
  assert.deepEqual(texts('kept.png'), ['look /uploads/kept.png']);
  assert.deepEqual(texts('sub/deep.png'), ['/Uploads/sub//deep.png'], 'found by its name, however the path is written');
  assert.deepEqual(texts('persona.png'), ['/uploads/persona.png']);
  assert.deepEqual(texts('hook.png'), ['https://haven.example/uploads/hook.png']);
  assert.deepEqual(texts('kept.png', 'other.png'), ['look /uploads/kept.png', '/uploads/other.png']);
  assert.deepEqual(texts('gone.png'), []);
  assert.ok([...uploadTexts(db, ['encoded.png'])].includes('encoded /uploads/enc%6Fded.png'), 'an encoded link comes along');
});

test('neither check reads the whole messages table', () => {
  const db = fixture();
  const plans = [];
  const spy = { prepare: (sql) => { plans.push(db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all('[]').map(r => r.detail).join(' | ')); return db.prepare(sql); } };
  Array.from(uploadTexts(spy, ['kept.png']));
  assert.equal(plans.length, 3);
  for (const plan of plans) assert.match(plan, /SCAN messages USING INDEX idx_bazaar_messages_file_/);
  const plan = (sql) => db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all('x', 1).map(r => r.detail).join(' | ');
  assert.match(plan(`SELECT 1 FROM messages WHERE content ${LINKS_UPLOAD} AND instr(content, ?) > 0 AND (id < ? OR is_archived = 1) LIMIT 1`), /idx_bazaar_messages_file_content/);
  assert.match(plan('SELECT 1 FROM messages WHERE e2e_files IS NOT NULL AND instr(e2e_files, ?) > 0 AND (id < ? OR is_archived = 1) LIMIT 1'), /idx_bazaar_messages_e2e_files/);
});

test('the freeze log counts the whole loop over a query, also one left early', () => {
  const db = fixture();
  db.kind = 'sqlite';
  freeze.watchDatabase(db);
  freeze.takeCause();
  const slow = () => { const end = performance.now() + 60; while (performance.now() < end) { /* work on each row */ } };
  const got = [];
  for (const row of db.prepare('SELECT id FROM messages ORDER BY id LIMIT 3').iterate()) { slow(); got.push(row.id); }
  assert.deepEqual(got, [1, 2, 3], 'the same rows as before');
  assert.match(freeze.takeCause(), /^a query took \d+ms: SELECT id FROM messages ORDER BY id LIMIT 3$/);
  for (const row of db.prepare('SELECT id FROM messages').iterate()) { slow(); slow(); if (row.id === 1) break; }
  assert.match(freeze.takeCause(), /^a query took \d+ms: SELECT id FROM messages$/);
  db.exec('DELETE FROM messages WHERE id = 1'); // a loop left early is closed, so writing works again
  assert.throws(() => db.prepare('SELECT id FROM messages').iterate(1), RangeError, 'mistakes still show at once');
});
