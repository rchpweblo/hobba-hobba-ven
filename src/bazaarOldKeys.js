'use strict';

/**
 * Bizarre Bazaar fork: encryption keys an account no longer uses.
 *
 * A DM is locked with one person's private key and the other's public key. A
 * new key pair therefore closed every older message for both of them. The old
 * public key is kept here so the partner can go on reading, and the old
 * private key as it was backed up (locked on the owner's device; the server
 * cannot open it) so that the owner can, once the old password turns up.
 *
 * `sealed` is the same private key locked with a newer key pair of the
 * account, put there by a device that had it open. Socket events are in
 * socketHandlers/bazaarOldKeys.js.
 */

const KEEP = 10;

function migrateBazaarOldKeys(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS bazaar_old_keys (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      fp            TEXT    NOT NULL,
      public_key    TEXT    NOT NULL,
      encrypted_key TEXT,
      salt          TEXT,
      sealed        TEXT,
      created_at    TEXT DEFAULT CURRENT_TIMESTAMP,
      UNIQUE (user_id, fp)
    );
  `);
}

function parseKey(text) {
  try {
    const jwk = JSON.parse(text);
    return jwk && typeof jwk.x === 'string' && typeof jwk.y === 'string'
      ? { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y } : null;
  } catch { return null; }
}

const fingerprint = (jwk) => (jwk ? `${jwk.x}.${jwk.y}` : null);

/** What store-encrypted-key is about to overwrite, for keepPresentKey(). */
function presentBackup(db, userId) {
  const row = db.prepare('SELECT public_key, encrypted_private_key, e2e_key_salt FROM users WHERE id = ?').get(userId);
  return { fp: fingerprint(parseKey(row?.public_key)), encryptedKey: row?.encrypted_private_key, salt: row?.e2e_key_salt };
}

/**
 * Keep the account's present key before it is replaced. A client that stores
 * the new backup first and publishes the new key after it (every one but this
 * fork's) has overwritten the backup by then: for those, `before` is what
 * presentBackup() saw last on that connection, or null. Without the right one
 * only the public key is kept.
 */
function keepPresentKey(db, userId, { before } = {}) {
  const row = db.prepare('SELECT public_key, encrypted_private_key, e2e_key_salt FROM users WHERE id = ?').get(userId);
  const jwk = parseKey(row?.public_key);
  if (!jwk) return false;
  let kept = { encryptedKey: row.encrypted_private_key, salt: row.e2e_key_salt };
  if (before !== undefined) kept = before?.fp === fingerprint(jwk) ? before : {};
  const backup = kept.encryptedKey && kept.salt;
  db.prepare(`
    INSERT INTO bazaar_old_keys (user_id, fp, public_key, encrypted_key, salt) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT (user_id, fp) DO UPDATE SET
      salt = CASE WHEN excluded.encrypted_key IS NULL THEN salt ELSE excluded.salt END,
      encrypted_key = COALESCE(excluded.encrypted_key, encrypted_key)
  `).run(userId, fingerprint(jwk), JSON.stringify(jwk), backup ? kept.encryptedKey : null, backup ? kept.salt : null);
  db.prepare(`DELETE FROM bazaar_old_keys WHERE user_id = ? AND id NOT IN (
    SELECT id FROM bazaar_old_keys WHERE user_id = ? ORDER BY id DESC LIMIT ${KEEP})`).run(userId, userId);
  return true;
}

/**
 * Replace the account's key and its backup in one step, keeping the old ones.
 * `expected` is the fingerprint of the key the device meant to replace: when
 * another device was faster, nothing is changed.
 */
function replaceKey(db, userId, { jwk, encryptedKey, salt, expected }) {
  return db.transaction(() => {
    const row = db.prepare('SELECT public_key FROM users WHERE id = ?').get(userId);
    if (!row) return { ok: false, reason: 'gone' };
    const present = fingerprint(parseKey(row.public_key));
    if (expected !== undefined && expected !== present) return { ok: false, reason: 'changed' };
    keepPresentKey(db, userId);
    db.prepare('UPDATE users SET public_key = ?, encrypted_private_key = ?, e2e_key_salt = ? WHERE id = ?')
      .run(JSON.stringify(jwk), encryptedKey, salt, userId);
    // Back to a key used before: it is not an old one any more.
    db.prepare('DELETE FROM bazaar_old_keys WHERE user_id = ? AND fp = ?').run(userId, fingerprint(jwk));
    return { ok: true, changed: present !== null && present !== fingerprint(jwk) };
  })();
}

/** Newest first. The locked private keys only ever go to their owner. */
function oldKeys(db, userId, own) {
  return db.prepare('SELECT fp, public_key, encrypted_key, salt, sealed FROM bazaar_old_keys WHERE user_id = ? ORDER BY id DESC').all(userId)
    .map((r) => (own
      ? { fp: r.fp, publicKey: parseKey(r.public_key), encryptedKey: r.encrypted_key, salt: r.salt, sealed: r.sealed }
      : { fp: r.fp, publicKey: parseKey(r.public_key) }));
}

function sealOldKey(db, userId, fp, sealed) {
  return db.prepare('UPDATE bazaar_old_keys SET sealed = ? WHERE user_id = ? AND fp = ?').run(sealed, userId, fp).changes > 0;
}

module.exports = { migrateBazaarOldKeys, presentBackup, keepPresentKey, replaceKey, oldKeys, sealOldKey, KEEP };
