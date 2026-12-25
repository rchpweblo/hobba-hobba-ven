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
// - a device that lost its copy of the key opens the backup by itself with the
//   password key it already keeps for the server list;
// - when the backup is locked with another password, a window asks for the old
//   one. It opens the key and locks the backup with the current password
//   again. That one is asked for and checked too: the key saved on the device
//   can be older than the last password change. Whoever does not remember it can make a new key from there.
// Nothing is ever reset without the person choosing it.
// ═══════════════════════════════════════════════════════════

const TEXT = {
  locked: '🔒 Encrypted message. To read it, unlock your encryption: click the open lock at the top of this DM.',
  lockedHere: '🔒 Encrypted message. It cannot be read over this connection.',
  title: 'Your encrypted messages are locked',
  why: 'Your password was changed, but the key to your encrypted messages is still locked with your old password. Until it is opened, you cannot read encrypted DMs, and what you send in DMs is not encrypted.',
  now: 'Your password now',
  old: 'Your old password',
  emptyNow: 'Please enter the password you sign in with now.',
  empty: 'Please enter your old password too.',
  open: 'Unlock',
  opening: 'Unlocking…',
  forgot: 'Don\'t remember it? You can make a new key. New messages will work again, but encrypted messages from before stay unreadable for good.',
  fresh: 'Make a new key…',
  later: 'Later',
  wrongNow: 'That is not the password you sign in with now.',
  wrong: 'That old password does not open it. If you have changed your password more than once, try an even older one.',
  network: 'Could not reach the server. Please try again.',
  failed: 'That did not work. Please try again.',
};

export default {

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
  this._dmPublicKeys = {};
  this._updateE2EIndicator();
  const codes = new Set([this.currentChannel, this._activeDMPip].filter(Boolean));
  for (const code of codes) {
    const ch = this.channels?.find((c) => c.code === code);
    if (!ch?.is_dm) continue;
    if (ch.dm_target) await this._fetchDMPartnerKey(ch);
    // The partner's key arriving already reloads the DM in the main view.
    if (ch.dm_target && code === this.currentChannel && this._dmPublicKeys[ch.dm_target.id]) continue;
    this.socket.emit('get-messages', { code });
  }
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
      <div class="e2e-pw-error" id="bz-key-error" role="alert" style="display:none"></div>
      <div class="e2e-pw-actions">
        <button type="submit" class="btn-sm btn-accent" id="bz-key-open">${TEXT.open}</button>
        <button type="button" class="btn-sm" id="bz-key-later">${TEXT.later}</button>
      </div>
      <p class="e2e-pw-desc" style="margin-top:16px">${TEXT.forgot}</p>
      <button type="button" class="btn-sm" id="bz-key-fresh">${TEXT.fresh}</button>
    </form>`;
  document.body.appendChild(overlay);
  const now = overlay.querySelector('#bz-key-now');
  const old = overlay.querySelector('#bz-key-old');
  const error = overlay.querySelector('#bz-key-error');
  const open = overlay.querySelector('#bz-key-open');
  const say = (text) => { error.textContent = text; error.style.display = text ? 'block' : 'none'; };
  overlay.querySelector('#bz-key-later').addEventListener('click', () => overlay.remove());
  overlay.querySelector('#bz-key-fresh').addEventListener('click', () => {
    overlay.remove();
    // Its own window says what is lost and wants RESET typed.
    this._showE2EResetConfirmation();
  });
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
    const texts = { 'wrong-now': TEXT.wrongNow, 'need-old': TEXT.empty, 'bad-password': TEXT.wrong, network: TEXT.network };
    // The server says why itself when there were too many attempts.
    say(result.message || texts[result] || TEXT.failed);
    (result === 'wrong-now' ? now : old).select();
  });
  setTimeout(() => now.focus(), 50);
},

/** 'ok', or why not. The server checks today's password; the old one never
 *  leaves the device, since opening the backup is its check. */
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
    if (opened.reason === 'bad-password') {
      if (!oldPassword) return 'need-old';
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

};
