'use strict';

// Bizarre Bazaar fork: slow reads in a thread of their own
// (src/bazaarReadThread.js), and what held Haven up (src/bazaarFreezeLog.js).
//
//   node --test test/bazaarReadThread.test.js

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { SqliteDatabase } = require('../src/db/sqlite');
const { createReadThread } = require('../src/bazaarReadThread');
const { registerMentionFunction } = require('../src/bazaarUnreadMarks');
const freeze = require('../src/bazaarFreezeLog');

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'haven-readthread-'));
const db = new SqliteDatabase(path.join(DIR, 'haven.db'));
db.exec('CREATE TABLE notes (id INTEGER PRIMARY KEY, body TEXT)');
for (const b of ['one', 'hey @kar', 'three']) db.prepare('INSERT INTO notes (body) VALUES (?)').run(b);
const logged = [];
const threads = [];
const make = (d = db) => { const t = createReadThread(d, { log: (...a) => logged.push(a.join(' ')) }); threads.push(t); return t; };
test.after(async () => {
  for (const t of threads) await t.stop();
  db.close();
  fs.rmSync(DIR, { recursive: true, force: true });
});

// Counts to n: about a second of work for ten million.
const COUNT = 'WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM c WHERE x < ?) SELECT count(*) AS n FROM c';

test('it gives the rows of every read, with what was just written', async () => {
  const t = make();
  const id = db.prepare('INSERT INTO notes (body) VALUES (?)').run('four').lastInsertRowid;
  const [count, rows] = await t.all([['SELECT count(*) AS n FROM notes', []], ['SELECT * FROM notes WHERE id >= ? ORDER BY id', [id]]]);
  assert.equal(count[0].n, 4);
  assert.deepEqual(rows, [{ id: Number(id), body: 'four' }]);
  assert.ok(t.threadId > 0, 'not on the main thread');
  assert.deepEqual(logged, []);
});

test('it knows the function that mention searches use', async () => {
  const [rows] = await make().all([['SELECT id FROM notes WHERE bazaar_mentions_any(body, ?)', ['kar']]]);
  assert.deepEqual(rows, [{ id: 2 }]);
});

test('Haven goes on while a slow read runs', async () => {
  const t = make();
  await t.all([['SELECT 1', []]]); // the thread is up
  let last = performance.now(), worst = 0;
  const tick = setInterval(() => { const now = performance.now(); worst = Math.max(worst, now - last); last = now; }, 5);
  const from = performance.now();
  const [[{ n }]] = await t.all([[COUNT, [6000000]]]);
  const took = performance.now() - from;
  clearInterval(tick);
  assert.equal(n, 6000000);
  assert.ok(worst < took / 2, `the longest pause was ${Math.round(worst)} ms of ${Math.round(took)}`);
});

test('a newer search replaces one still waiting, and nobody else\'s', async () => {
  const t = make();
  const read = (n, key) => t.all([[COUNT, [n]]], { key });
  const [first, dropped, other, last, unkeyed] = await Promise.all([read(300000, 'a'), read(2, 'a'), read(3, 'b'), read(4, 'a'), read(5)]);
  assert.equal(first[0][0].n, 300000, 'the one already running finishes');
  assert.equal(dropped, null);
  assert.deepEqual([other, last, unkeyed].map(r => r[0][0].n), [3, 4, 5]);
});

test('a bad query is that search\'s error, and it cannot write', async () => {
  const t = make();
  await assert.rejects(t.all([['SELECT * FROM nothing_here', []]]), /no such table/);
  await assert.rejects(t.all([["INSERT INTO notes (body) VALUES ('x') RETURNING id", []]]), /readonly/);
  assert.equal((await t.all([['SELECT 1 AS one', []]]))[0][0].one, 1);
  assert.deepEqual(logged, []);
});

test('without a file it can open again, it reads on the main thread', async () => {
  const mem = new SqliteDatabase(':memory:');
  const t = make(mem);
  assert.equal((await t.all([['SELECT 5 AS n', []]]))[0][0].n, 5);
  assert.equal(t.threadId, null);
  await assert.rejects(t.all([['SELECT nope', []]]), /no such column/);
  mem.close();
});

test('when the thread dies, the search is still answered and a new one starts', async () => {
  // The same database under a name the thread cannot open.
  const lost = Object.create(db, { name: { value: path.join(DIR, 'gone.db') } });
  registerMentionFunction(db);
  const t = make(lost);
  const got = await Promise.all([1, 2, 3, 4, 5].map(n => t.all([['SELECT ? AS n', [n]]])));
  assert.deepEqual(got.map(r => r[0][0].n), [1, 2, 3, 4, 5]);
  assert.equal(logged.filter(l => /read-thread/.test(l)).length, 3, 'three tries, then it stays on the main thread');
  assert.equal(t.threadId, null);
});

test('the freeze log names the event and the query, never its values', () => {
  assert.equal(freeze.watchDatabase(db), true);
  assert.equal(freeze.watchDatabase(db), true, 'once is enough');
  freeze.takeCause();
  const handlers = {};
  const socket = { on(event, fn) { handlers[event] = fn; return this; } };
  freeze.watchSocket(socket);
  assert.equal(socket.on('slow-thing', function (n) { return [this === socket, db.prepare(COUNT).get(n).n]; }), socket);
  assert.deepEqual(handlers['slow-thing'].call(socket, 3000000), [true, 3000000], 'it works as before');
  const cause = freeze.takeCause();
  assert.match(cause, /^event slow-thing took \d+ms; a query took \d+ms: WITH RECURSIVE c\(x\)/);
  assert.doesNotMatch(cause, /3000000/);
  assert.equal(freeze.takeCause(), '', 'told once');
  assert.equal(db.prepare('SELECT 7 AS n').get().n, 7);
  assert.equal(freeze.takeCause(), '', 'quick work is not kept');
});

test('a pause is reported with its length', async () => {
  const got = await new Promise((resolve) => {
    const timer = freeze.watchLoop((ms, cause) => { clearInterval(timer); resolve({ ms, cause }); }, { every: 300, over: 200 });
    timer.ref();
    setTimeout(() => { const end = performance.now() + 400; while (performance.now() < end) { /* busy */ } }, 100);
  });
  assert.ok(got.ms >= 300 && got.ms < 5000, `${got.ms} ms`);
});

test('the freeze log names slow file work and its folder, never the file', () => {
  freeze.takeCause();
  const busy = (ms) => { const end = performance.now() + ms; while (performance.now() < end) { /* a slow disk */ } };
  const disk = { ...fs, renameSync(from, to) { busy(130); return [this === disk, from, to]; } };
  freeze.watchFiles(disk);
  const wrapped = disk.renameSync;
  freeze.watchFiles(disk);
  assert.equal(disk.renameSync, wrapped, 'once is enough');
  const file = path.join(DIR, 'uploads', 'secret-name.png');
  assert.deepEqual(disk.renameSync(file, 'b'), [true, file, 'b'], 'it works as before');
  const cause = freeze.takeCause();
  assert.match(cause, /^file work \(renameSync in uploads\) took \d+ms$/);
  assert.doesNotMatch(cause, /secret/);
  assert.throws(() => disk.readFileSync(path.join(DIR, 'not-there')), { code: 'ENOENT' }, 'errors come through');
  assert.equal(freeze.takeCause(), '', 'quick work is not kept');
});
