/**
 * Bizarre Bazaar fork: encryption keys an account no longer uses.
 *
 * A DM is locked with one person's private key and the other's public key, so
 * a new key pair used to close every older message for both people. The server
 * now keeps replaced keys (src/bazaarOldKeys.js), the private ones locked, and
 * this adds to HavenE2E what is needed to go on reading with them:
 *
 * - bzTryOld() goes through older keys once the present ones did not open
 *   something. New messages are only ever locked with the present keys.
 * - Older keys are fetched when a DM is opened (bzLoadOld). Reading a message
 *   never waits for the server: a list of messages would be drawn late, over
 *   ones that came in meanwhile, or into another channel. When something could
 *   not be read before they were here, bzArrived() has the DM read anew.
 * - A private key that is open is sealed to the present key pair, so a later
 *   password change does not matter to it.
 * - A key locked with a forgotten password stays locked until the password
 *   comes back (bzUnlockOld), or a device that still has it signs in.
 */
(function (root) {
  'use strict';
  const HavenE2E = root.HavenE2E;
  if (!HavenE2E) return;
  const E = HavenE2E.prototype;
  const RETRY_MS = 60_000;

  const fingerprint = (jwk) => `${jwk.x}.${jwk.y}`;
  const pairPrint = async (pair) => fingerprint(await crypto.subtle.exportKey('jwk', pair.publicKey));
  HavenE2E.bzFingerprint = fingerprint;

  /** Which of a partner's older public keys count. The app says (app-bazaar-key-help.js). */
  HavenE2E.bzAcceptOld = (_userId, keys) => keys;
  HavenE2E.bzUserId = null;
  /** Older keys came after they were needed to read this person's DM. */
  HavenE2E.bzArrived = () => {};

  /**
   * Whether the backup on the server refuses this password key. Null when it
   * opens, or when that is not known; otherwise which key the server has
   * (`expected`), and whether this device still holds that very key (`mine`).
   */
  E.bzBackupRefuses = async function (socket, wrappingKey) {
    this._bzSocket = socket;
    const probe = await this._fetchBackupWithState(socket);
    if (probe.status !== 'present') return null;
    try {
      await this._unwrap(wrappingKey, probe.data.encryptedKey, probe.data.salt);
      return null;
    } catch (err) {
      // Only a failed decryption means another password; damaged data does not.
      if (err.name !== 'OperationError') return null;
    }
    const expected = probe.serverPublicKey ? fingerprint(probe.serverPublicKey) : null;
    return { expected, mine: !!this._keyPair && await pairPrint(this._keyPair) === expected };
  };

  /* ─── Sealing one private key to another pair ─────── */

  async function sealingKey(e2e, pair) {
    const jwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
    const d = e2e._fromB64(jwk.d.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((jwk.d.length + 3) % 4));
    const ikm = await crypto.subtle.importKey('raw', d, 'HKDF', false, ['deriveKey']);
    d.fill(0);
    const enc = new TextEncoder();
    return crypto.subtle.deriveKey(
      { name: 'HKDF', hash: 'SHA-256', salt: enc.encode('bizarre-old-key-v1'), info: enc.encode('aes-gcm-key') },
      ikm, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }

  async function seal(e2e, pair, toPair) {
    const jwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await sealingKey(e2e, toPair), new TextEncoder().encode(JSON.stringify(jwk)));
    return JSON.stringify({ v: 1, by: await pairPrint(toPair), iv: e2e._toB64(iv), ct: e2e._toB64(new Uint8Array(ct)) });
  }

  async function unseal(e2e, sealed, pair) {
    const raw = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: e2e._fromB64(sealed.iv) }, await sealingKey(e2e, pair), e2e._fromB64(sealed.ct));
    return e2e._importPair(JSON.parse(new TextDecoder().decode(raw)));
  }

  const sealedBy = (row) => { try { return JSON.parse(row.sealed); } catch { return null; } };

  /* ─── My own older keys ───────────────────────────── */

  /** True once it is known that an old password would open more of my own
   *  older keys. One that came here without its backup opens with none. */
  Object.defineProperty(E, 'bzOldLocked', { get() { return !!this._bzOwn?.rows.some((r) => !r.pair && r.encryptedKey && r.salt); } });

  /** My older pairs that are open, newest first. */
  E.bzOwnOld = async function (fresh = false) {
    // While an answer is being worked through, not all is open that will be.
    const own = fresh || this._bzOwnAsk ? null : this._bzOwn;
    if (own && (own.answered || Date.now() - own.at < RETRY_MS)) return own.rows.filter((r) => r.pair);
    // An answer already on its way may be from before the change.
    if (fresh && this._bzOwnAsk) await this._bzOwnAsk;
    this._bzOwnAsk ||= this._bzLoadOwn().finally(() => { this._bzOwnAsk = null; });
    await this._bzOwnAsk;
    return this._bzOwn.rows.filter((r) => r.pair);
  };

  E._bzLoadOwn = async function () {
    const me = HavenE2E.bzUserId;
    const r = this._bzSocket && me ? await this._request(this._bzSocket, 'bz-old-keys', { userId: me }, 'bz-old-keys-result') : null;
    const had = this._bzOwn?.rows || [];
    const rows = r?.data?.ok ? r.data.keys.filter((k) => k.publicKey) : had;
    for (const row of rows) row.pair ||= had.find((h) => h.fp === row.fp)?.pair;
    this._bzOwn = { rows, answered: !!r?.data?.ok, at: Date.now() };
    await this._bzOpenChain();
  };

  /** Open what is sealed to a key that is open, and so on. */
  E._bzOpenChain = async function () {
    if (!this._keyPair || !this._bzOwn) return;
    const rows = this._bzOwn.rows;
    const present = await pairPrint(this._keyPair);
    const held = await this._bzHeld((list) => list);
    const known = new Map([[present, this._keyPair], ...held.map((h) => [h.fp, h.pair])]);
    for (const row of rows) if (row.pair) known.set(row.fp, row.pair);
    for (let again = true; again;) {
      again = false;
      for (const row of rows) {
        if (row.pair) continue;
        let pair = known.get(row.fp);
        const sealed = pair ? null : sealedBy(row);
        if (sealed && known.has(sealed.by)) {
          try { pair = await unseal(this, sealed, known.get(sealed.by)); }
          catch (err) { console.warn('[E2E] an older key could not be opened:', err.message); }
        }
        if (!pair) continue;
        row.pair = pair;
        known.set(row.fp, pair);
        again = true;
      }
    }
    // Reading does not wait for this: bzHold() keeps what is not sealed yet.
    this._bzSealing = Promise.resolve(this._bzSealing).then(() => this._bzSealOpen())
      .catch((err) => console.warn('[E2E] an older key could not be handed over:', err.message));
  };

  /** Seal everything that is open to the present key, for the other devices. */
  E._bzSealOpen = async function () {
    const { rows, answered } = this._bzOwn;
    const mine = this._keyPair;
    const present = await pairPrint(mine);
    const held = await this._bzHeld((list) => list);
    for (const row of rows) {
      if (!row.pair || sealedBy(row)?.by === present) continue;
      const sealed = await seal(this, row.pair, mine);
      const r = await this._request(this._bzSocket, 'bz-seal-old-key', { fp: row.fp, sealed }, 'bz-old-key-sealed');
      if (!r) return; // no connection: at the next load
      if (r.data?.ok) row.sealed = sealed;
    }
    // The account has it now, or it is none of this account's. The key that was
    // the present one when this began may be on its way out: that one stays.
    if (!held.length || !answered) return;
    const done = held.filter(({ fp }) => {
      const row = rows.find((r) => r.fp === fp);
      return row ? sealedBy(row)?.by === present : fp !== present;
    }).map((h) => h.fp);
    if (done.length) await this._bzHeld((list) => list.filter((h) => !done.includes(h.fp)));
  };

  /**
   * Pairs this device replaced and has not handed over yet. They are kept in
   * its key store, so that a lost connection or a closed tab in between does
   * not lose the last open copy. `change` gets the ones of this account and
   * returns those that stay.
   */
  E._bzHeld = async function (change) {
    const me = HavenE2E.bzUserId;
    if (!me) return [];
    if (!this._db) await this._openDB();
    return new Promise((resolve, reject) => {
      const tx = this._db.transaction('keys', 'readwrite');
      const store = tx.objectStore('keys');
      const read = store.get('bz-held');
      let mine = [];
      read.onsuccess = () => {
        const all = read.result || [];
        const before = all.filter((h) => h.user === me);
        mine = change(before);
        if (mine !== before) store.put([...all.filter((h) => h.user !== me), ...mine], 'bz-held');
      };
      tx.oncomplete = () => resolve(mine);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  };

  /** Before `pair` on this device is overwritten with `next`. */
  E.bzHold = async function (pair, next) {
    const user = HavenE2E.bzUserId;
    if (!pair || !user) return;
    const fp = await pairPrint(pair);
    if (fp === await pairPrint(next)) return;
    await this._bzHeld((list) => [...list.filter((h) => h.fp !== fp), { user, fp, pair }]);
  };

  /**
   * This device moves from `pair` to the present key pair. When `pair` is one
   * of this account's older keys, it is given to the account, and the older
   * messages open on every device. A pair of somebody else who used this
   * browser matches none of them and goes nowhere. bzHold() came before.
   */
  E.bzHandOver = async function (socket, pair) {
    this._bzSocket = socket;
    // What was known about older keys is from before the change.
    if (this._bzOwn) { this._bzOwn.answered = false; this._bzOwn.at = 0; }
    if (!pair || !this._keyPair) return;
    try {
      if (await pairPrint(pair) === await pairPrint(this._keyPair)) return;
      await this.bzOwnOld(true);
    } catch (err) {
      console.warn('[E2E] an older key could not be handed over:', err.message);
    }
  };

  /** Try an old password on the older keys that are still locked. How many opened. */
  E.bzUnlockOld = async function (password) {
    await this.bzOwnOld(true);
    if (!this._bzOwn.answered) return -1;
    const locked = this._bzOwn.rows.filter((r) => !r.pair);
    const secret = await HavenE2E.deriveWrappingKey(password);
    for (const row of locked) {
      if (!row.encryptedKey || !row.salt) continue;
      try {
        const pair = await this._importPair(await this._unwrap(secret, row.encryptedKey, row.salt));
        if (await pairPrint(pair) === row.fp) row.pair = pair;
      } catch { /* locked with another password */ }
    }
    await this._bzOpenChain();
    return locked.filter((r) => r.pair).length;
  };

  /* ─── A partner's older public keys ───────────────── */

  E._bzPartnerOld = async function (userId) {
    this._bzPartners ||= new Map();
    const had = this._bzPartners.get(userId);
    if (had && (!had.failed || Date.now() - had.at < RETRY_MS)) return had.keys;
    const entry = { at: Date.now(), failed: false };
    entry.keys = (async () => {
      const r = this._bzSocket ? await this._request(this._bzSocket, 'bz-old-keys', { userId }, 'bz-old-keys-result') : null;
      entry.failed = !r?.data?.ok;
      entry.now = entry.failed ? [] : HavenE2E.bzAcceptOld(userId, r.data.keys.map((k) => k.publicKey).filter(Boolean));
      return entry.now;
    })();
    this._bzPartners.set(userId, entry);
    return entry.keys;
  };

  /** Ask again for this person: their key changed, or it was just trusted. */
  E.bzForgetPartner = function (userId) {
    if (this._bzPartners?.delete(userId) && this._bzSocket) this._bzPartnerOld(userId);
  };

  /** Fetch my older keys and theirs, unless they are here. True when the
   *  server answered either. */
  E.bzLoadOld = async function (partnerId) {
    await Promise.all([this.bzOwnOld(), this._bzPartnerOld(partnerId)]);
    return !!this._bzOwn?.answered || !this._bzPartners.get(partnerId)?.failed;
  };

  const RECENT = (e) => Date.now() - e.at < RETRY_MS;

  /** What bzTryOld() can use right now; what is missing is fetched meanwhile. */
  E._bzOldNow = function (partnerId) {
    const own = this._bzOwn;
    const partner = this._bzPartners?.get(partnerId);
    const known = own && !this._bzOwnAsk && (own.answered || RECENT(own)) && partner?.now && (!partner.failed || RECENT(partner));
    this._bzLate ||= new Set();
    if (!known && !this._bzLate.has(partnerId)) {
      this._bzLate.add(partnerId);
      this.bzLoadOld(partnerId)
        .then((answered) => { this._bzLate.delete(partnerId); if (answered) HavenE2E.bzArrived(partnerId); })
        .catch((err) => { this._bzLate.delete(partnerId); console.warn('[E2E] could not fetch older keys:', err.message); });
    }
    return { mine: (own?.rows || []).filter((r) => r.pair), theirs: partner?.now || [] };
  };

  /* ─── Reading ─────────────────────────────────────── */

  /**
   * `open(key)` failed with the present keys: try it with older ones of mine,
   * of the partner, and of both. Resolves its result, or throws.
   */
  E.bzTryOld = async function (partnerId, partnerJwk, open) {
    const now = this._bzOldNow(partnerId);
    const mine = [null, ...now.mine];
    const theirs = [partnerJwk, ...now.theirs];
    for (const own of mine) {
      for (const jwk of theirs) {
        if (!own && jwk === partnerJwk) continue;
        try { return await open(await this._deriveShared(partnerId, jwk, own)); } catch { /* not this one */ }
      }
    }
    throw new Error('no key opens it');
  };
})(typeof window !== 'undefined' ? window : globalThis);
