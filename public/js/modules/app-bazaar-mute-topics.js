// ═══════════════════════════════════════════════════════════
// Bizarre Bazaar fork: mute several forum topics at once.
//
// The bar for selected topics (Move to..., Delete) has one more button.
// While any selected topic is not muted it says Mute and mutes them all;
// once every selected topic is muted it says Unmute.
// ═══════════════════════════════════════════════════════════

export default {

// Runs after every change to the selection (_syncMoveThreadUi).
_bzSyncMuteTopicsBtn() {
  const btn = document.getElementById('move-msg-mute-btn');
  if (!btn) return;
  const home = this._moveSourceChannel || this.currentChannel;
  const here = this._moveSelectionActive && this._forumActive && !this._moveSourceThread
    && home === this.currentChannel && this._isForumChannel(home);
  btn.style.display = here ? '' : 'none';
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

_bazaarSetupMuteTopics() {
  document.getElementById('move-msg-mute-btn')?.addEventListener('click', () => this._bzMuteSelectedTopics());
},

};
