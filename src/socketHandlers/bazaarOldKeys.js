'use strict';

/**
 * Bizarre Bazaar fork: replacing an encryption key without losing the old one
 * (src/bazaarOldKeys.js). Every request carries a `rid`, which comes back.
 */

const { replaceKey, oldKeys, sealOldKey } = require('../bazaarOldKeys');
const { isP256Key } = require('./helpers');

const text = (v, max) => typeof v === 'string' && v.length > 0 && v.length <= max;

module.exports = function registerBazaarOldKeys(socket, { db, io }) {
  const on = (event, reply, run) => socket.on(event, (data) => {
    if (!data || typeof data !== 'object') return;
    const rid = text(data.rid, 64) ? data.rid : undefined;
    let answer;
    try {
      answer = run(data);
    } catch (err) {
      console.error(`${event} error:`, err);
      answer = { ok: false, reason: 'error' };
    }
    socket.emit(reply, { ...answer, rid });
  });

  on('bz-replace-key', 'bz-key-replaced', ({ jwk, encryptedKey, salt, expected }) => {
    if (!isP256Key(jwk) || !text(encryptedKey, 4096) || !text(salt, 128)
        || !(expected === undefined || expected === null || text(expected, 256))) return { ok: false, reason: 'invalid' };
    const me = socket.user.id;
    // Signed in with a temporary password from an admin: that is not their own
    // yet, and nothing may be locked with it.
    if (db.prepare('SELECT must_change_password m FROM users WHERE id = ?').get(me)?.m) return { ok: false, reason: 'temporary-password' };
    const publicKey = { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y };
    const result = replaceKey(db, me, { jwk: publicKey, encryptedKey, salt, expected });
    if (result.ok && result.changed) tellOthers(me, publicKey);
    return { ok: result.ok, reason: result.reason };
  });

  on('bz-old-keys', 'bz-old-keys-result', ({ userId }) => {
    if (!Number.isInteger(userId)) return { ok: false, reason: 'invalid' };
    return { ok: true, userId, keys: oldKeys(db, userId, userId === socket.user.id) };
  });

  on('bz-seal-old-key', 'bz-old-key-sealed', ({ fp, sealed }) => {
    if (!text(fp, 256) || !text(sealed, 4096)) return { ok: false, reason: 'invalid' };
    return { ok: sealOldKey(db, socket.user.id, fp, sealed) };
  });

  /** The same word that a published new key gives (publish-public-key). */
  function tellOthers(me, jwk) {
    const partners = new Set(db.prepare(`
      SELECT DISTINCT cm2.user_id FROM channel_members cm1
      JOIN channels c ON c.id = cm1.channel_id AND c.is_dm = 1
      JOIN channel_members cm2 ON cm2.channel_id = c.id AND cm2.user_id != ?
      WHERE cm1.user_id = ?
    `).all(me, me).map((r) => r.user_id));
    for (const [, s] of io.sockets.sockets) {
      if (!s.user || s === socket) continue;
      if (s.user.id === me) s.emit('e2e-key-sync');
      else if (partners.has(s.user.id)) s.emit('public-key-result', { userId: me, jwk });
    }
  }
};
