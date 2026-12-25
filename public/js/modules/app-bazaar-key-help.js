// ═══════════════════════════════════════════════════════════
// Bizarre Bazaar fork: a way out when the key to your encrypted messages
// will not open.
//
// The private key is backed up on the server, locked with the password it was
// saved under. After a forgotten password is reset, the backup stays locked
// with the old one, and Haven had no way out of that: "Unlock" accepted the
// new password and then failed, "Recover" said not to reset, DMs showed as raw
// encrypted data ({"v":2,"iv":...}), and replies went out unencrypted.
//
// Now:
// - encrypted messages that cannot be read say so instead of showing raw data;
// - signing in with a password that the backup does not know (it was reset)
//   makes a new key by itself. The old key is kept, locked as it was, on the
//   server (bazaar-old-keys.js), so nothing is lost by that. A device that
//   still has the key just locks the backup with the new password;
// - a device that lost its copy of the key opens the backup by itself with the
//   password key it already keeps for the server list. That one can be older
//   than the last password change, so when it does not open the backup nothing
//   is replaced: a window asks for today's password, which is checked;
// - messages from before open with the old password, there or at any later
//   time ("Read older messages" in the lock menu), or by themselves when a
//   device that still has the old key signs in.
// ═══════════════════════════════════════════════════════════

const TEXT = {
  locked: '🔒 Encrypted message. To read it, unlock your encryption: click the open lock at the top of this DM.',
  lockedHere: '🔒 Encrypted message. It cannot be read over this connection.',
  title: 'Your encrypted messages are locked',
  why: 'Your password was changed, and the key to your encrypted messages is still locked with the old one. Enter the password you sign in with now, and Haven makes you a new key.',
  now: 'Your password now',
  old: 'Your old password, if you know it',
  oldHint: 'With your old password as well, you keep your key and older messages open right away. Without it they stay locked, and you can still open them later.',
  emptyNow: 'Please enter the password you sign in with now.',
  open: 'Unlock',
  opening: 'Unlocking…',
  later: 'Later',
  wrongNow: 'That is not the password you sign in with now.',
  wrong: 'That old password does not open it. Try an even older one, or leave it empty: older messages then stay locked until you find it.',
  made: 'Your password was changed, so Haven made you a new encryption key. Older encrypted messages stay locked until you enter your old password: lock menu in a DM, "Read older messages".',
  madeAll: 'Haven made you a new encryption key.',
  older: '🔒 Older encrypted message, locked with your old password. To read it, click the lock at the top of this DM, then "Read older messages".',
  menu: 'Read older messages',
  olderTitle: 'Read older messages',
  olderWhy: 'Some of your encrypted messages are from before your password was changed. Enter the password you had then. If there were several, try them one after another.',
  olderField: 'Your old password',
  olderEmpty: 'Please enter an old password.',
  olderWrong: 'That password does not open any of them.',
  olderDone: 'Your older messages are open again.',
  network: 'Could not reach the server. Please try again.',
  failed: 'That did not work. Please try again.',
};

export default {

/** Before the keys are set up: what bazaar-old-keys.js has to know from here. */
_bzKeysSetup() {
  if (typeof HavenE2E === 'undefined') return;
  HavenE2E.bzUserId = this.user?.id ?? null;
  HavenE2E.bzAcceptOld = (userId, keys) => this._bzAcceptOld(userId, keys);
  HavenE2E.bzArrived = (userId) => this._bzOldKeysArrived(userId);
  this._bzAddOlderItem();
},

/**
 * Right after the password was entered, and the server took it. When the key
 * backup does not open with it, the password was changed without the key at
 * hand. `ok`: whether the key on this device works. Returns that again.
 */
async _bzRefreshKey(ok, wrappingKey) {
  if (this._e2eUsesPassphrase() || !this.e2e?.bzBackupRefuses) return ok;
  try {
    const refused = await this.e2e.bzBackupRefuses(this.socket, wrappingKey);
    if (!refused) return ok;
    if (await this._bzReplaceKey(this.e2e, wrappingKey, refused)) return true;
    // Another device was faster: its key opens with this password.
    return (await this.e2e.syncFromServer(this.socket, wrappingKey)).ok || ok;
  } catch (err) {
    console.warn('[E2E] could not renew the key', err);
    return ok;
  }
},

/** The backup is locked with a password that is gone: lock it again if this
 *  device has the key, else make a new one. The old one is kept, locked. */
async _bzReplaceKey(e2e, wrappingKey, refused) {
  if (refused.mine) {
    await e2e._uploadBackup(this.socket, wrappingKey);
    return true;
  }
  if (!await e2e.resetKeys(this.socket, wrappingKey, { expected: refused.expected })) return false;
  this._bzNewKeyMade = true;
  await e2e.bzOwnOld?.(true);
  this._showToast(e2e.bzOldLocked ? TEXT.made : TEXT.madeAll, 'info', null, 15000);
  return true;
},

/** After the key was set up at start or reconnect, whether that worked or not. */
async _bzKeySettled() {
  this._bzKeyStranded = false;
  if (this.e2e?.ready) {
    if (this._bzSawLocked) await this._bzKeyReady();
    return;
  }
  // Without a password key on this device the ordinary prompt asks for it.
  const key = this._e2eWrappingKey;
  if (!key || !this._e2eSupported()) return;
  if (!this._bzBackupRefused()) {
    const e2e = this.e2e || new HavenE2E();
    const opened = await e2e.syncFromServer(this.socket, key);
    if (opened.ok) {
      this.e2e = e2e;
      await this._bzKeyReady();
      return;
    }
    if (opened.reason !== 'bad-password') return;
  }
  // A passphrase of one's own has nothing to do with the password.
  if (this._e2eUsesPassphrase()) return;
  this._bzKeyStranded = true;
  this._bzOfferKeyHelp();
},

/** True when the server has a key backup that did not open at the last try. */
_bzBackupRefused() {
  return !!(this.e2e && !this.e2e.ready && this.e2e.ghostState && this.e2e.serverBackupState === 'present');
},

/** The key works (again): say so to the server and read the open DMs anew. */
async _bzKeyReady() {
  this._bzKeyStranded = false;
  this._bzSawLocked = false;
  this._plainDmOk.clear();
  await this._e2eSetupListeners();
  await this._bzReloadDms();
},

/** Read the open DMs and the group chats anew, with the keys there are now. */
async _bzReloadDms() {
  this._dmPublicKeys = {};
  this._updateE2EIndicator();
  this._groups?.forEach((st) => { st.keys.clear(); st.ready = false; st.fresh = false; });
  const codes = new Set([this.currentChannel, this._activeDMPip].filter(Boolean));
  for (const code of codes) {
    const ch = this.channels?.find((c) => c.code === code);
    if (!ch?.is_dm) continue;
    if (ch.is_group) { this._groupRerender?.(code); continue; }
    if (ch.dm_target) await this._fetchDMPartnerKey(ch);
    // The partner's key arriving already reloads the DM in the main view.
    if (ch.dm_target && code === this.currentChannel && this._dmPublicKeys[ch.dm_target.id]) continue;
    this.socket.emit('get-messages', { code });
  }
},

/** Older keys came too late for messages already on screen: load those anew.
 *  Not while someone reads further up, since it would take them to the end. */
_bzOldKeysArrived(userId) {
  const pip = this._activeDMPip && this.channels?.find((c) => c.code === this._activeDMPip);
  if (pip?.dm_target?.id === userId && pip.code !== this.currentChannel) this.socket.emit('get-messages', { code: pip.code });
  if (this._coupledToBottom !== false) this._retryDecryptForUser(userId);
},

/** Encrypted messages in a DM while there is no key to read them with. */
_bzMarkLocked(messages, ch) {
  // A channel not in the list yet counts: only DMs hold such messages.
  if ((ch && !ch.is_dm) || typeof HavenE2E === 'undefined') return;
  const text = this._e2eSupported() ? TEXT.locked : TEXT.lockedHere;
  let found = false;
  for (const msg of messages) {
    if (HavenE2E.isEncrypted(msg.content)) {
      msg.content = text;
      msg._e2e = true;
      found = true;
    }
    if (msg.replyContext && HavenE2E.isEncrypted(msg.replyContext.content)) msg.replyContext.content = text;
  }
  if (!found) return;
  this._bzSawLocked = true;
  this._bzOfferKeyHelp();
},

/** Once per page load, when it is known that the backup needs an old password
 *  and there is something that cannot be read because of it. */
_bzOfferKeyHelp() {
  if (!this._bzKeyStranded || !this._bzSawLocked || this._bzKeyHelpOffered) return;
  this._bzShowKeyHelp();
},

_bzShowKeyHelp(then = null) {
  this._bzKeyHelpOffered = true;
  document.getElementById('bz-key-help')?.remove();
  const overlay = document.createElement('div');
  overlay.id = 'bz-key-help';
  overlay.className = 'modal-overlay';
  overlay.style.display = 'flex';
  overlay.innerHTML = `
    <form class="modal e2e-password-modal">
      <h3>🔐 <span>${TEXT.title}</span></h3>
      <p class="e2e-pw-desc">${TEXT.why}</p>
      <div class="e2e-pw-field">
        <input type="password" id="bz-key-now" placeholder="${TEXT.now}" aria-label="${TEXT.now}" autocomplete="current-password" spellcheck="false" maxlength="256">
      </div>
      <div class="e2e-pw-field" style="margin-top:8px">
        <input type="password" id="bz-key-old" placeholder="${TEXT.old}" aria-label="${TEXT.old}" autocomplete="off" spellcheck="false" maxlength="256">
      </div>
      <p class="e2e-pw-desc" style="margin-top:8px">${TEXT.oldHint}</p>
      <div class="e2e-pw-error" id="bz-key-error" role="alert" style="display:none"></div>
      <div class="e2e-pw-actions">
        <button type="submit" class="btn-sm btn-accent" id="bz-key-open">${TEXT.open}</button>
        <button type="button" class="btn-sm" id="bz-key-later">${TEXT.later}</button>
      </div>
    </form>`;
  document.body.appendChild(overlay);
  const now = overlay.querySelector('#bz-key-now');
  const old = overlay.querySelector('#bz-key-old');
  const error = overlay.querySelector('#bz-key-error');
  const open = overlay.querySelector('#bz-key-open');
  const say = (text) => { error.textContent = text; error.style.display = text ? 'block' : 'none'; };
  overlay.querySelector('#bz-key-later').addEventListener('click', () => overlay.remove());
  overlay.querySelector('form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!now.value) { say(TEXT.emptyNow); now.focus(); return; }
    say('');
    open.disabled = true;
    open.textContent = TEXT.opening;
    const result = await this._bzOpenBackup(now.value, old.value);
    if (result === 'ok') {
      overlay.remove();
      this._showToast(t('platform.e2e.unlocked'), 'success');
      then?.();
      return;
    }
    open.disabled = false;
    open.textContent = TEXT.open;
    const texts = { 'wrong-now': TEXT.wrongNow, 'bad-password': TEXT.wrong, network: TEXT.network };
    // The server says why itself when there were too many attempts.
    say(result.message || texts[result] || TEXT.failed);
    (result === 'wrong-now' ? now : old).select();
  });
  setTimeout(() => now.focus(), 50);
},

/** 'ok', or why not. The server checks today's password; the old one never
 *  leaves the device, since opening the backup is its check. Without the old
 *  one there is a new key, and the old one is kept, locked. */
async _bzOpenBackup(password, oldPassword) {
  try {
    if (this._bzCheckedPassword !== password) {
      const res = await fetch('/api/auth/verify-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${this.token}` },
        body: JSON.stringify({ password }),
      });
      const data = await res.json();
      if (res.status === 429) return { message: data.error };
      if (!data.valid) return 'wrong-now';
      // Trying several old passwords asks the server only once.
      this._bzCheckedPassword = password;
    }
    const current = await HavenE2E.deriveWrappingKey(password);
    const e2e = this.e2e || new HavenE2E();
    let opened = await e2e.syncFromServer(this.socket, current);
    if (opened.reason === 'bad-password' && !oldPassword) {
      const refused = await e2e.bzBackupRefuses(this.socket, current);
      if (!refused || !await this._bzReplaceKey(e2e, current, refused)) return 'error';
      opened = { ok: true };
    } else if (opened.reason === 'bad-password') {
      opened = await e2e.syncFromServer(this.socket, await HavenE2E.deriveWrappingKey(oldPassword));
      // Lock the backup with today's password, or the next sign-in ends here again.
      if (opened.ok) {
        try { await e2e.reWrapKey(this.socket, current); } catch (err) { console.warn('[E2E] could not save the key under the current password', err.message); }
      }
    }
    if (!opened.ok) return opened.reason;
    this.e2e = e2e;
    this._bzCheckedPassword = null;
    this._e2eWrappingKey = current;
    try { localStorage.setItem('haven_sync_key', current); } catch { /* private mode */ }
    await this._bzKeyReady();
    return 'ok';
  } catch (err) {
    console.warn('[E2E] unlocking with an old password failed', err);
    return err instanceof TypeError ? 'network' : 'error';
  }
},

/* ── Messages from before the present key ─────────────── */

/** For a message that no key here opens, while some of one's own older keys
 *  are still locked. Null otherwise. */
_bzOldLockedText() {
  return this.e2e?.bzOldLocked ? TEXT.older : null;
},

/** "Read older messages" in the lock menu, there only when it is of use. */
_bzAddOlderItem() {
  const menu = document.getElementById('e2e-dropdown');
  if (!menu || document.getElementById('bz-older-btn')) return;
  const item = document.createElement('button');
  item.id = 'bz-older-btn';
  item.className = 'e2e-dropdown-item';
  item.style.display = 'none';
  item.textContent = `🗝️ ${TEXT.menu}`;
  menu.insertBefore(item, document.getElementById('e2e-recover-btn'));
  item.addEventListener('click', () => { menu.style.display = 'none'; this._bzShowOlder(); });
  document.getElementById('e2e-menu-btn')?.addEventListener('click', async () => {
    const show = () => { item.style.display = this.e2e?.ready && this.e2e.bzOldLocked ? '' : 'none'; };
    show();
    if (this.e2e?.ready) { await this.e2e.bzOwnOld?.(); show(); }
  });
},

_bzShowOlder() {
  document.getElementById('bz-older')?.remove();
  const overlay = document.createElement('div');
  overlay.id = 'bz-older';
  overlay.className = 'modal-overlay';
  overlay.style.display = 'flex';
  overlay.innerHTML = `
    <form class="modal e2e-password-modal">
      <h3>🗝️ <span>${TEXT.olderTitle}</span></h3>
      <p class="e2e-pw-desc">${TEXT.olderWhy}</p>
      <div class="e2e-pw-field">
        <input type="password" id="bz-older-pw" placeholder="${TEXT.olderField}" aria-label="${TEXT.olderField}" autocomplete="off" spellcheck="false" maxlength="256">
      </div>
      <div class="e2e-pw-error" id="bz-older-error" role="alert" style="display:none"></div>
      <div class="e2e-pw-actions">
        <button type="submit" class="btn-sm btn-accent" id="bz-older-open">${TEXT.open}</button>
        <button type="button" class="btn-sm" id="bz-older-later">${TEXT.later}</button>
      </div>
    </form>`;
  document.body.appendChild(overlay);
  const field = overlay.querySelector('#bz-older-pw');
  const error = overlay.querySelector('#bz-older-error');
  const open = overlay.querySelector('#bz-older-open');
  const say = (text) => { error.textContent = text; error.style.display = text ? 'block' : 'none'; };
  overlay.querySelector('#bz-older-later').addEventListener('click', () => overlay.remove());
  overlay.querySelector('form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!field.value) { say(TEXT.olderEmpty); field.focus(); return; }
    say('');
    open.disabled = true;
    open.textContent = TEXT.opening;
    let opened = -1;
    try { opened = await this.e2e.bzUnlockOld(field.value); } catch (err) { console.warn('[E2E] older keys', err); }
    if (opened > 0) {
      overlay.remove();
      this._showToast(TEXT.olderDone, 'success');
      await this._bzReloadDms();
      return;
    }
    open.disabled = false;
    open.textContent = TEXT.open;
    say(opened < 0 ? TEXT.network : TEXT.olderWrong);
    field.select();
  });
  setTimeout(() => field.focus(), 50);
},

/* ── Which older keys of a partner count ──────────────── */

_bzOldPinStore() { return `haven_e2e_oldpins_${this.user?.id}`; },
_bzOldPins() {
  try { return JSON.parse(localStorage.getItem(this._bzOldPinStore()) || '{}') || {}; } catch { return {}; }
},
_bzOldPinSave(userId, record) {
  try {
    localStorage.setItem(this._bzOldPinStore(), JSON.stringify({ ...this._bzOldPins(), [userId]: record }));
  } catch { /* no storage: nothing is remembered */ }
},

/** Another key of theirs was just trusted: the one before stays good for reading. */
_bzPinReplaced(userId, before, now) {
  if (!before || before === now) return;
  const known = this._bzOldPins()[userId]?.known || [];
  this._bzOldPinSave(userId, { known: [...new Set([...known, before])].slice(-20), asked: false });
  this.e2e?.bzForgetPartner?.(userId);
},

/**
 * Like a partner's first key, their older ones are believed the first time
 * this device asks, and again after a new key of theirs was trusted. From
 * then on only those, and the one trusted at present, are read with: the
 * server cannot slip in another later.
 */
_bzAcceptOld(userId, keys) {
  if (userId === this.user?.id) return keys;
  const record = this._bzOldPins()[userId] || { known: [], asked: false };
  const trusted = this._e2ePins()[userId];
  const good = keys.filter((k) => {
    const fp = this._e2ePinFingerprint(k);
    return !record.asked || record.known.includes(fp) || fp === trusted;
  });
  const known = [...new Set([...record.known, ...good.map((k) => this._e2ePinFingerprint(k))])].slice(-20);
  this._bzOldPinSave(userId, { known, asked: true });
  return good;
},

};
