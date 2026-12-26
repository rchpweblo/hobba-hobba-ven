// Bizarre Bazaar fork: streams, cameras and music stay in view while a forum
// post is open. They sit at the top of the chat area, and a post opened over
// the whole chat column used to cover them, so opening a stream seemed to do
// nothing. The post now starts below them. While they are minimised it starts
// below the channel's header, which holds the buttons that bring them back.

const MEDIA = ['webcam-container', 'screen-share-container', 'music-panel'];
const RESTORE = ['screen-share-indicator', 'hidden-streams-bar', 'webcam-indicator', 'music-indicator'];
// What a post keeps of the window's height, however large a stream is.
const MIN_POST_HEIGHT = 224;

const shown = (id) => {
  const el = document.getElementById(id);
  const r = el && el.getBoundingClientRect();
  return r && r.width > 0 && r.height > 0 ? r : null;
};

export default {

// Where an open post begins, in pixels from the top of the window.
_bzTopicTop() {
  const area = shown('message-area');
  const media = area ? MEDIA.map(shown).filter(Boolean) : [];
  // Leaves room under the media for the post (style-emoji-reactions-threads.css).
  document.body.classList.toggle('bz-topic-media', media.length > 0);
  let top = 0;
  // Measured again after the class: it can make a large stream smaller.
  if (media.length) top = Math.max(...MEDIA.map(shown).filter(Boolean).map(r => r.bottom));
  else if (area && RESTORE.some(shown)) top = area.top;
  return Math.max(0, Math.round(Math.min(top, window.innerHeight - MIN_POST_HEIGHT)));
},

// Opened, closed, resized or minimised media moves the post's top edge.
_bzWatchTopicMedia(sync) {
  if (typeof ResizeObserver === 'function') {
    // A frame later: the answer can resize what is being watched.
    const ro = new ResizeObserver(() => requestAnimationFrame(sync));
    for (const id of ['message-area', ...MEDIA]) {
      const el = document.getElementById(id);
      if (el) ro.observe(el);
    }
  }
  if (typeof MutationObserver === 'function') {
    const mo = new MutationObserver(sync);
    for (const el of document.querySelectorAll('.channel-header, .channel-header .voice-controls')) mo.observe(el, { childList: true });
  }
},

// Asking to watch someone brings a minimised stream window back. The LIVE
// badge found the stream already open and did nothing.
_bzUnminimizeStreams() {
  if (!this._screenShareMinimized) return;
  this._screenShareMinimized = false;
  this._removeScreenShareIndicator();
  this._updateScreenShareVisibility();
},

};
