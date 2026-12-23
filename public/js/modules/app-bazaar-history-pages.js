// Bizarre Bazaar fork: when a channel asks for its next page of messages.
//
// The next page used to be asked for only by a scroll event, and events were
// ignored while a page was on its way, while it was being put in, and for
// 300 ms after each request. A fast scroll ran into the top inside one of
// those, and at the top nothing scrolls any more: the list stayed there until
// the reader went down a little and up again. So the same check also runs
// once a page is in, and when the 300 ms are over.

const PAGE = 50; // HISTORY_PAGE in app-socket-channels.js

export default {

// `went` is how far the reader just scrolled (up is negative), 0 when this
// runs without a scroll. `only` is the end to look at ('older' or 'newer'):
// after a page went in at one end, the other must not be loaded for it, or
// the two would take turns for ever in a list shorter than the window.
_bazaarPageHistory(went = 0, only = null) {
  const box = document.getElementById('messages');
  // A calendar has no message history to page through.
  if (!box || this._suppressCoupleCheck || this._channelView || !this.currentChannel) return;
  // A forum feed runs newest first, so its older topics load from the bottom.
  const forumFeed = !!this._isForumFeed?.();
  const distEnd = box.scrollHeight - box.clientHeight - box.scrollTop;
  // The next page is asked for ahead of time, in the direction the reader is
  // going, so it is usually there before they reach the end. At most a fifth
  // of the list, or a page of short messages would set off the next one.
  const ahead = Math.max(200, Math.min(box.clientHeight * 2.5, box.scrollHeight * 0.2));
  const atOlder = only !== 'newer' && (forumFeed ? distEnd < 200 : box.scrollTop < (went < 0 ? ahead : 200));
  if (atOlder && !this._forumActive && !this._noMoreHistory && !this._loadingHistory && this._oldestMsgId) {
    if (this._bazaarPageLater(went, 'older')) return;
    this._loadingHistory = true;
    this._historyBefore = this._oldestMsgId;
    // Uncouple from bottom so incoming messages don't auto-scroll
    // while the user is browsing history.
    this._coupledToBottom = false;
    this.socket.emit('get-messages', { code: this.currentChannel, before: this._oldestMsgId, limit: PAGE });
    return;
  }
  // Newer messages, when near the bottom of a list that stops short of the latest.
  const atNewer = only !== 'older' && !forumFeed && distEnd < (went > 0 ? ahead : 200);
  if (atNewer && !this._noMoreFuture && !this._loadingFuture && this._newestMsgId) {
    if (this._bazaarPageLater(went, 'newer')) return;
    this._loadingFuture = true;
    this._historyAfter = this._newestMsgId;
    this.socket.emit('get-messages', { code: this.currentChannel, after: this._newestMsgId, limit: PAGE });
  }
},

// At most one request in 300 ms. One that comes sooner is looked at again
// when the time is up. True when it has to wait.
_bazaarPageLater(went, only) {
  const now = Date.now();
  const wait = 300 - (now - (this._historyDebounce || 0));
  if (wait <= 0) { this._historyDebounce = now; return false; }
  const code = this.currentChannel;
  clearTimeout(this._bazaarPageTimer);
  this._bazaarPageTimer = setTimeout(() => { if (this.currentChannel === code) this._bazaarPageHistory(went, only); }, wait);
  return true;
},

// A page went in: look again once the list listens to scrolling (it is
// frozen until the next frame, _prependMessages), without waiting for a
// scroll that may never come.
_bazaarPageAgain(only) {
  const code = this.currentChannel;
  requestAnimationFrame(() => { if (this.currentChannel === code) this._bazaarPageHistory(0, only); });
},

};
