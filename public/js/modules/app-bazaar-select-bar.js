// ═══════════════════════════════════════════════════════════
// Bizarre Bazaar fork: a selection bar for everyone in forums.
//
// Selecting topics used to be for staff only, because the bar for it only
// moves and deletes. Now everyone can select topics, and what everyone may do
// with them sits in a bar of its own: the count, Select all, Mute, Follow and
// Cancel.
// Staff see their own bar (Move to..., Delete) right below it; without that
// one, this bar takes its place.
//
// While any selected topic is not muted the button says Mute and mutes them
// all; once every selected topic is muted it says Unmute. Follow and
// Unfollow work the same way: a followed topic tells you about its replies as
// if you had written in it, an unfollowed one stops until you reply again
// (src/bazaarTopicFollows.js).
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
  const follow = document.getElementById('bz-select-follow-btn');
  const bar = here ? everyone : staff;
  if (count.parentElement !== bar) {
    bar.prepend(count, all);
    bar.append(cancel);
  }
  btn.disabled = follow.disabled = this._moveSelectedIds.size === 0;
  btn.textContent = t(this._bzSelectedTopicsMuted() ? 'bazaar_mute_topics.unmute' : 'bazaar_mute_topics.mute');
  follow.textContent = t(this._bzSelectedTopicsFollowed() ? 'bazaar_follow_topics.unfollow' : 'bazaar_follow_topics.follow');
},

_bzSelectedTopicsMuted() {
  const ids = [...this._moveSelectedIds];
  return ids.length > 0 && ids.every(id => !!this._forumTopics?.get(id)?.thread?.muted);
},

_bzMuteSelectedTopics() {
  const ids = [...this._moveSelectedIds];
  if (!ids.length) return;
  const muted = !this._bzSelectedTopicsMuted();
  this._bzChangeTopics('bz-mute-topics', ids, { muted }, `bazaar_mute_topics.${muted ? 'muted' : 'unmuted'}`, () => this._exitMoveSelectionMode());
},

// Started, replied in or chosen with Follow, and not unfollowed. A topic that just came in has
// no answer from the server yet: only its author follows it.
_bzTopicFollowed(topic) {
  return topic?.thread?.followed ?? (!!topic && topic.user_id === this.user?.id);
},

_bzSelectedTopicsFollowed() {
  const ids = [...this._moveSelectedIds];
  return ids.length > 0 && ids.every(id => this._bzTopicFollowed(this._forumTopics?.get(id)));
},

_bzFollowSelectedTopics() {
  const ids = [...this._moveSelectedIds];
  if (ids.length) this._bzFollowTopics(ids, !this._bzSelectedTopicsFollowed(), () => this._exitMoveSelectionMode());
},

_bzFollowTopics(ids, followed, done) {
  this._bzChangeTopics('bz-follow-topics', ids, { followed }, `bazaar_follow_topics.${followed ? 'followed' : 'unfollowed'}`, done);
},

// One request for the whole selection: one per topic would run into the
// server's limit of 60 requests in 10 seconds.
_bzChangeTopics(event, ids, change, text, done) {
  this.socket.emit(event, { code: this._moveSourceChannel || this.currentChannel, topicIds: ids, ...change }, (resp) => {
    if (!resp || resp.error) {
      // The server has already said "Slow down" by itself.
      if (resp?.error !== 'rate_limited') this._showToast(resp?.error || t('bazaar_mute_topics.failed'), 'error');
      return;
    }
    this._showToast(t(`${text}_${resp.count === 1 ? 'one' : 'many'}`, { n: resp.count }), 'success');
    done?.();
  });
},

// Shift+click on a post in a forum's list starts selecting, with that post
// picked. From there Haven's own Shift+click picks everything in between.
// Links and buttons on the card keep their own Shift+click.
_bzShiftPickCard(e) {
  if (!e.shiftKey || e.button !== 0 || this._moveSelectionActive || !this._forumCanSelect?.()) return null;
  if (e.target.closest('a, button')) return null;
  return e.target.closest('#forum-topics .forum-topic');
},

_bzSetupShiftPick(list) {
  // Without this the browser marks the text up to the click.
  list.addEventListener('mousedown', (e) => { if (this._bzShiftPickCard(e)) e.preventDefault(); });
  list.addEventListener('click', (e) => {
    const card = this._bzShiftPickCard(e);
    if (!card) return;
    // Haven's own listener on this list would pick it a second time.
    e.preventDefault();
    e.stopImmediatePropagation();
    this._enterMoveSelectionMode();
    this._toggleMoveSelect(card);
    this._lastMoveSelectedEl = card;
  }, true);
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
  const button = (id, run) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.id = id;
    btn.className = 'btn-sm btn-accent';
    btn.addEventListener('click', run);
    everyone.append(btn);
  };
  button('bz-select-mute-btn', () => this._bzMuteSelectedTopics());
  button('bz-select-follow-btn', () => this._bzFollowSelectedTopics());
  holder.append(everyone, staff);
  const list = document.getElementById('messages');
  if (list) this._bzSetupShiftPick(list);

  this.socket?.on('bz-topic-followed', (data) => {
    const topic = this._forumTopics?.get(Number(data?.topicId));
    if (!topic) return;
    topic.thread = { ...(topic.thread || {}), followed: !!data.followed };
    this._bzSyncSelectBars();
  });
},

};
