'use strict';

// Bizarre Bazaar fork: a new encryption key keeps the one before
// (src/bazaarOldKeys.js, src/socketHandlers/bazaarOldKeys.js).
//
//   node --test test/bazaarOldKeys.test.js

const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const Database = require('better-sqlite3');
const { webcrypto } = require('node:crypto');
const { migrateBazaarOldKeys, presentBackup, keepPresentKey, replaceKey, oldKeys, sealOldKey, KEEP } = require('../src/bazaarOldKeys');
const { createHarness } = require('./socketServerHarness');

async function key() {
  const pair = await webcrypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const { kty, crv, x, y } = await webcrypto.subtle.exportKey('jwk', pair.publicKey);
  return { kty, crv, x, y };
}
const fp = (k) => `${k.x}.${k.y}`;

function memoryDb() {
  const db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  db.exec('CREATE TABLE users (id INTEGER PRIMARY KEY, public_key TEXT, encrypted_private_key TEXT, e2e_key_salt TEXT); INSERT INTO users (id) VALUES (1), (2)');
  migrateBazaarOldKeys(db);
  migrateBazaarOldKeys(db);
  return db;
}

test('the old key is kept with its backup, and only when the right one is replaced', async () => {
  const db = memoryDb();
  const [a, b, c] = [await key(), await key(), await key()];
  assert.deepEqual(replaceKey(db, 1, { jwk: a, encryptedKey: 'A', salt: 'sa', expected: null }), { ok: true, changed: false });
  assert.deepEqual(oldKeys(db, 1, true), []);
  assert.equal(replaceKey(db, 1, { jwk: b, encryptedKey: 'B', salt: 'sb', expected: fp(c) }).reason, 'changed');
  assert.equal(db.prepare('SELECT encrypted_private_key k FROM users WHERE id = 1').get().k, 'A');
  assert.deepEqual(replaceKey(db, 1, { jwk: b, encryptedKey: 'B', salt: 'sb', expected: fp(a) }), { ok: true, changed: true });
  assert.deepEqual(oldKeys(db, 1, true), [{ fp: fp(a), publicKey: a, encryptedKey: 'A', salt: 'sa', sealed: null }]);
  assert.deepEqual(oldKeys(db, 1, false), [{ fp: fp(a), publicKey: a }], 'others get the public key only');
  // Back to the first one: it is the present key again, not an old one.
  replaceKey(db, 1, { jwk: a, encryptedKey: 'A2', salt: 'sa', expected: fp(b) });
  assert.deepEqual(oldKeys(db, 1, true).map((k) => k.fp), [fp(b)]);
});

test('a key kept without its backup does not lose one that is there', async () => {
  const db = memoryDb();
  const a = await key();
  replaceKey(db, 1, { jwk: a, encryptedKey: 'A', salt: 'sa' });
  keepPresentKey(db, 1);
  keepPresentKey(db, 1, { before: null });
  keepPresentKey(db, 1, { before: { fp: 'another', encryptedKey: 'X', salt: 'x' } });
  assert.equal(oldKeys(db, 1, true)[0].encryptedKey, 'A');
  assert.equal(oldKeys(db, 1, true)[0].salt, 'sa');
});

test('a backup that was overwritten first is kept with the key it belongs to', async () => {
  const db = memoryDb();
  const a = await key();
  replaceKey(db, 1, { jwk: a, encryptedKey: 'A', salt: 'sa' });
  const before = presentBackup(db, 1);
  db.prepare("UPDATE users SET encrypted_private_key = 'B', e2e_key_salt = 'sb' WHERE id = 1").run();
  keepPresentKey(db, 1, { before });
  assert.deepEqual(oldKeys(db, 1, true), [{ fp: fp(a), publicKey: a, encryptedKey: 'A', salt: 'sa', sealed: null }]);
});

test('sealing is for the owner, the list is limited, and goes with the account', async () => {
  const db = memoryDb();
  const keys = [];
  for (let i = 0; i < KEEP + 3; i++) { keys.push(await key()); replaceKey(db, 1, { jwk: keys[i], encryptedKey: `K${i}`, salt: 's' }); }
  const list = oldKeys(db, 1, true);
  assert.equal(list.length, KEEP);
  assert.equal(list[0].fp, fp(keys[KEEP + 1]), 'newest first');
  assert.equal(sealOldKey(db, 2, list[0].fp, 'x'), false);
  assert.equal(sealOldKey(db, 1, list[0].fp, 'x'), true);
  db.prepare('DELETE FROM users WHERE id = 1').run();
  assert.equal(db.prepare('SELECT COUNT(*) n FROM bazaar_old_keys').get().n, 0);
});

const h = createHarness(3898, 'old-keys');
test.after(() => h.stop());

test('on a running server', async (t) => {
  await h.start();
  const admin = await h.register('admin');
  const friend = await h.register('friend');
  const stranger = await h.register('stranger');
  const [a, f, f2, s] = [await h.connect(admin.token), await h.connect(friend.token), await h.connect(friend.token), await h.connect(stranger.token)];
  const ask = async (sock, ev, reply, data) => { const p = h.next(sock, reply, (d) => d.rid === data.rid); sock.emit(ev, data); return p; };
  const backup = async (sock) => { const p = h.next(sock, 'encrypted-key-result'); sock.emit('get-encrypted-key'); return p; };
  const dm = h.next(a, 'dm-opened');
  a.emit('start-dm', { targetUserId: friend.id });
  assert.ok(await dm, 'a DM between the two');
  const [one, two, three, four] = [await key(), await key(), await key(), await key()];

  await t.test('a replaced key reaches the DM partner and the other device, and nobody else', async () => {
    assert.equal((await ask(f, 'bz-replace-key', 'bz-key-replaced', { rid: '1', jwk: one, encryptedKey: 'E1', salt: 'S1', expected: null })).ok, true);
    const told = h.next(a, 'public-key-result', (d) => d.userId === friend.id);
    const sync = h.next(f2, 'e2e-key-sync');
    const quiet = h.next(s, 'public-key-result', () => true, 1200);
    assert.equal((await ask(f, 'bz-replace-key', 'bz-key-replaced', { rid: '2', jwk: two, encryptedKey: 'E2', salt: 'S2', expected: fp(one) })).ok, true);
    assert.equal((await told).jwk.x, two.x);
    assert.notEqual(await sync, null);
    assert.equal(await quiet, null);
    assert.equal((await backup(f)).encryptedKey, 'E2');
  });

  await t.test('a device that was too late changes nothing', async () => {
    const r = await ask(f2, 'bz-replace-key', 'bz-key-replaced', { rid: '3', jwk: three, encryptedKey: 'E3', salt: 'S3', expected: fp(one) });
    assert.deepEqual([r.ok, r.reason], [false, 'changed']);
    assert.equal((await backup(f)).encryptedKey, 'E2');
  });

  await t.test('the locked private key goes to its owner only', async () => {
    const own = await ask(f, 'bz-old-keys', 'bz-old-keys-result', { rid: '4', userId: friend.id });
    assert.deepEqual(own.keys, [{ fp: fp(one), publicKey: one, encryptedKey: 'E1', salt: 'S1', sealed: null }]);
    for (const sock of [a, s]) {
      const r = await ask(sock, 'bz-old-keys', 'bz-old-keys-result', { rid: '5', userId: friend.id });
      assert.deepEqual(r.keys, [{ fp: fp(one), publicKey: one }]);
    }
    assert.equal((await ask(a, 'bz-seal-old-key', 'bz-old-key-sealed', { rid: '6', fp: fp(one), sealed: 'mine now' })).ok, false);
    assert.equal((await ask(f, 'bz-seal-old-key', 'bz-old-key-sealed', { rid: '7', fp: fp(one), sealed: 'sealed' })).ok, true);
    assert.equal((await ask(f, 'bz-old-keys', 'bz-old-keys-result', { rid: '8', userId: friend.id })).keys[0].sealed, 'sealed');
  });

  await t.test('bad requests are refused', async () => {
    for (const bad of [{ jwk: { x: 'a', y: 'b' } }, { encryptedKey: 5 }, { salt: '' }, { expected: 7 }]) {
      const r = await ask(f, 'bz-replace-key', 'bz-key-replaced', { rid: 'b', jwk: three, encryptedKey: 'E', salt: 'S', ...bad });
      assert.deepEqual([r.ok, r.reason], [false, 'invalid']);
    }
    f.emit('bz-replace-key', null);
    f.emit('bz-old-keys');
    assert.equal((await ask(f, 'bz-old-keys', 'bz-old-keys-result', { rid: 'c', userId: '1' })).ok, false);
    assert.equal((await backup(f)).encryptedKey, 'E2');
  });

  await t.test('nothing is replaced while a temporary password is pending', async () => {
    const db = new Database(path.join(h.dataDir, 'haven.db'));
    const pending = (on) => db.prepare('UPDATE users SET must_change_password = ? WHERE id = ?').run(on, friend.id);
    pending(1);
    const r = await ask(f, 'bz-replace-key', 'bz-key-replaced', { rid: 't', jwk: three, encryptedKey: 'E3', salt: 'S3', expected: fp(two) });
    pending(0);
    db.close();
    assert.deepEqual([r.ok, r.reason], [false, 'temporary-password']);
    assert.equal((await backup(f)).encryptedKey, 'E2');
  });

  await t.test('a tab from before this release, storing first and publishing after, loses nothing either', async () => {
    const old = await h.connect(friend.token);
    const stored = h.next(old, 'encrypted-key-stored');
    old.emit('store-encrypted-key', { encryptedKey: 'E4', salt: 'S4' });
    await stored;
    const done = h.next(old, 'public-key-published');
    old.emit('publish-public-key', { jwk: four, force: true });
    await done;
    const own = await ask(f, 'bz-old-keys', 'bz-old-keys-result', { rid: 'o', userId: friend.id });
    assert.deepEqual([own.keys[0].fp, own.keys[0].encryptedKey, own.keys[0].salt], [fp(two), 'E2', 'S2']);
    // Back as it was, for the rest.
    await ask(f, 'bz-replace-key', 'bz-key-replaced', { rid: 'p', jwk: two, encryptedKey: 'E2', salt: 'S2', expected: fp(four) });
  });

  await t.test('a key published without a new backup keeps the public one', async () => {
    const done = h.next(f, 'public-key-published');
    f.emit('publish-public-key', { jwk: three, force: true });
    await done;
    const { keys } = await ask(a, 'bz-old-keys', 'bz-old-keys-result', { rid: '9', userId: friend.id });
    assert.deepEqual(keys.map((k) => k.fp), [fp(two), fp(four), fp(one)]);
    const own = await ask(f, 'bz-old-keys', 'bz-old-keys-result', { rid: '10', userId: friend.id });
    assert.equal(own.keys[0].encryptedKey, null);
  });

  await t.test('a recovery code keeps the old key, locked', async () => {
    const http = require('node:http');
    const codes = await new Promise((res, rej) => {
      const r = http.request({ host: 'localhost', port: 3898, path: '/api/auth/recovery-codes/generate', method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${friend.token}` } },
        (x) => { let b = ''; x.on('data', (c) => (b += c)); x.on('end', () => res(JSON.parse(b))); });
      r.on('error', rej); r.end(JSON.stringify({ password: 'access12345' }));
    });
    assert.ok(codes.codes?.length, JSON.stringify(codes));
    assert.equal((await h.post('/api/auth/recover-account', { username: 'friend', code: codes.codes[0], newPassword: 'another12345' })).success, true);
    const db = new Database(path.join(h.dataDir, 'haven.db'), { readonly: true });
    const rows = oldKeys(db, friend.id, true);
    const user = db.prepare('SELECT public_key, encrypted_private_key FROM users WHERE id = ?').get(friend.id);
    db.close();
    assert.deepEqual(user, { public_key: null, encrypted_private_key: null });
    assert.deepEqual(rows[0], { fp: fp(three), publicKey: three, encryptedKey: 'E2', salt: 'S2', sealed: null });
  });
});
