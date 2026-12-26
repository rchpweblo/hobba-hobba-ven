// ═══════════════════════════════════════════════════════════
// Bizarre Bazaar fork: a selection bar for everyone in forums.
//
// Selecting topics used to be for staff only, because the bar for it only
// moves and deletes. Now everyone can select topics, and what everyone may do
// with them sits in a bar of its own: the count, Select all, Mute and Cancel.
// Staff see their own bar (Move to..., Delete) right below it; without that
// one, this bar takes its place.
//
// While any selected topic is not muted the button says Mute and mutes them
// all; once every selected topic is muted it says Unmute.
// ═══════════════════════════════════════════════════════════

const STYLE = `
#bz-select-bars { position: fixed; bottom: 80px; left: 50%; transform: translateX(-50%); z-index: 100000; display: flex; flex-direction: column; align-items: center; gap: 0.375rem; width: max-content; max-width: calc(100vw - 1rem); pointer-events: none; }
#bz-select-bars .move-msg-toolbar { position: static; transform: none; max-width: 100%; pointer-events: auto; }
body:not(.move-selection-mode) #bz-select-bars { display: none; }
/* Haven's gold small button is made for icons (1rem); here it holds a word like the others. */
#bz-select-bars .btn-sm { align-self: stretch; }
#bz-select-bars .btn-sm.btn-accent { font-size: 0.75rem; line-height: normal; padding-left: 0.75rem; padding-right: 0.75rem; }
/* Select all and Cancel are nearly the colour of the bar in dark themes, so they get an edge. :where() lets a theme's own border win. */
:where(#bz-select-bars) .btn-sm { border: 1px solid transparent; }
:where(#bz-select-bars) .btn-sm:where(:not(.btn-accent, .btn-danger-fill)) { border-color: color-mix(in srgb, currentColor 30%, transparent); }
`;

export default {

// Who gets the staff bar: Haven's own rule for selecting.
_bzSelectStaff() {
  return !!(this.user?.isAdmin || this._canModerate?.() || this._hasPerm?.('move_messages'));
},

// Runs after every change to the selection (_syncMoveThreadUi).
_bzSyncSelectBars() {
  const everyone = document.getElementById('bz-select-everyone');
  const staff = document.getElementById('move-msg-toolbar');
  if (!everyone || !staff) return;
  const home = this._moveSourceChannel || this.currentChannel;
  const here = !!(this._moveSelectionActive && this._forumActive && !this._moveSourceThread
    && home === this.currentChannel && this._isForumChannel(home));
  everyone.style.display = here ? 'flex' : 'none';
  staff.style.display = this._moveSelectionActive && this._bzSelectStaff() ? 'flex' : 'none';

  // The count, Select all and Cancel go with the bar for everyone while it
  // is there, and back to their places in the staff bar otherwise.
  const count = document.getElementById('move-msg-count');
  const all = document.getElementById('move-msg-all-btn');
  const cancel = document.getElementById('move-msg-cancel-btn');
  const btn = document.getElementById('bz-select-mute-btn');
  const bar = here ? everyone : staff;
  if (count.parentElement !== bar) {
    bar.prepend(count, all);
    bar.append(cancel);
  }
  btn.disabled = this._moveSelectedIds.size === 0;
  btn.textContent = t(this._bzSelectedTopicsMuted() ? 'bazaar_mute_topics.unmute' : 'bazaar_mute_topics.mute');
},

_bzSelectedTopicsMuted() {
  const ids = [...this._moveSelectedIds];
  return ids.length > 0 && ids.every(id => !!this._forumTopics?.get(id)?.thread?.muted);
},

_bzMuteSelectedTopics() {
  const ids = [...this._moveSelectedIds];
  if (!ids.length) return;
  const muted = !this._bzSelectedTopicsMuted();
  // One request for the whole selection: one per topic would run into the
  // server's limit of 60 requests in 10 seconds.
  this.socket.emit('bz-mute-topics', { code: this._moveSourceChannel || this.currentChannel, topicIds: ids, muted }, (resp) => {
    if (!resp || resp.error) {
      // The server has already said "Slow down" by itself.
      if (resp?.error !== 'rate_limited') this._showToast(resp?.error || t('bazaar_mute_topics.failed'), 'error');
      return;
    }
    const key = (muted ? 'muted_' : 'unmuted_') + (resp.count === 1 ? 'one' : 'many');
    this._showToast(t(`bazaar_mute_topics.${key}`, { n: resp.count }), 'success');
    this._exitMoveSelectionMode();
  });
},

_bazaarSetupSelectBars() {
  const staff = document.getElementById('move-msg-toolbar');
  if (!staff) return;
  const style = document.createElement('style');
  style.textContent = STYLE;
  document.head.appendChild(style);

  // One holder for both, so the upper bar stays above the lower one also when
  // that wraps to two lines on a phone.
  const holder = document.createElement('div');
  holder.id = 'bz-select-bars';
  staff.before(holder);
  const everyone = document.createElement('div');
  everyone.id = 'bz-select-everyone';
  everyone.className = 'move-msg-toolbar';
  everyone.style.display = 'none';
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.id = 'bz-select-mute-btn';
  btn.className = 'btn-sm btn-accent';
  btn.addEventListener('click', () => this._bzMuteSelectedTopics());
  everyone.append(btn);
  holder.append(everyone, staff);
},

};
