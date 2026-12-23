// Bizarre Bazaar fork: a thread or forum topic opens on its newest replies
// and loads older ones a page at a time (get-thread-messages with `before`),
// from a button at the top or by scrolling up to it. Topics copied from
// Discord run to tens of thousands of replies, and drawing them all at once
// froze the desktop app.
//
// A jump to an old reply (a pin, app-bazaar-thread-pins.js) opens the replies
// around it instead (`around`), without drawing everything in between; from
// there newer replies load the same way at the foot (`after`), and "jump to
// latest" goes back to the newest. While such a window is open, a reply
// posted meanwhile is counted on that button rather than added below.

export default {

// After a page is drawn: remember whether older (and newer) replies remain
// and put the buttons at the ends.
_bazaarThreadPaged(data) {
  this._bazaarThreadMore = !!(data && data.hasMore);
  if (data && !data.before) this._bazaarThreadNewer = !!data.hasNewer;
  this._bazaarThreadLoading = false;
  this._bazaarThreadWatchScroll();
  this._bazaarThreadNewerBtn();
  const box = document.getElementById('thread-messages');
  if (!box) return;
  let btn = box.querySelector('.bz-thread-older');
  if (!this._bazaarThreadMore) { if (btn) btn.remove(); return; }
  if (!btn) {
    btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn-sm bz-thread-older';
    btn.style.cssText = 'display:block;margin:6px auto;';
    btn.addEventListener('click', () => this._bazaarThreadLoadOlder());
  }
  btn.textContent = t('bazaar_thread_pages.older');
  btn.disabled = false;
  box.insertBefore(btn, box.querySelector(':scope > .thread-message'));
},

_bazaarThreadNewerBtn() {
  const box = document.getElementById('thread-messages');
  if (!box) return;
  let btn = box.querySelector('.bz-thread-newer');
  if (!this._bazaarThreadNewer) { if (btn) btn.remove(); return; }
  if (!btn) {
    btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn-sm bz-thread-newer';
    btn.style.cssText = 'display:block;margin:6px auto;';
    btn.addEventListener('click', () => this._bazaarThreadLoadNewer());
  }
  btn.textContent = t('bazaar_thread_pages.newer');
  btn.disabled = false;
  box.appendChild(btn);
},

// Older replies are asked for ahead of the reader, two and a half panels
// before the first one, as the channel does (app-bazaar-history-pages.js).
_bazaarThreadWatchScroll() {
  if (this._bazaarThreadScrollBound) return;
  const box = document.getElementById('thread-messages');
  if (!box) return;
  this._bazaarThreadScrollBound = true;
  let from = box.scrollTop;
  box.addEventListener('scroll', () => {
    const went = box.scrollTop - from;
    from = box.scrollTop;
    this._bazaarThreadPageMore(went);
  }, { passive: true });
},

// Ask for the next page if the reader is near an end of the replies. `went`
// is how far they just scrolled (up is negative). It runs again after each
// page, with 0: a reader resting at the edge sends no more scroll events.
_bazaarThreadPageMore(went) {
  if (this._bazaarThreadLoading) return;
  const box = document.getElementById('thread-messages');
  if (!box || !(this._bazaarThreadMore || this._bazaarThreadNewer)) return;
  const ahead = Math.max(200, box.clientHeight * 2.5);
  let ask = null;
  if (this._bazaarThreadMore) {
    // Counted from the first reply, not the top: a topic's own post sits above
    // them. A reader who is up in that post, with no reply showing, is left
    // to read it.
    const first = box.querySelector(':scope > .thread-message');
    const above = first ? box.getBoundingClientRect().top - first.getBoundingClientRect().top : Infinity;
    if (above < (went < 0 ? ahead : 200) && above > -box.clientHeight) ask = '_bazaarThreadLoadOlder';
  }
  if (!ask && this._bazaarThreadNewer && box.scrollHeight - box.scrollTop - box.clientHeight < (went > 0 ? ahead : 200)) ask = '_bazaarThreadLoadNewer';
  if (!ask) return;
  // Not faster than the server allows; what is held back is asked for a moment later.
  const wait = 300 - (Date.now() - (this._bazaarThreadAskedAt || 0));
  if (wait <= 0) { this[ask](); return; }
  const parent = this._activeThreadParent;
  clearTimeout(this._bazaarThreadTimer);
  this._bazaarThreadTimer = setTimeout(() => { if (this._activeThreadParent === parent) this._bazaarThreadPageMore(went); }, wait);
},

// A page is on its way. One that does not come (the server refused it, or the
// connection dropped) is asked for again if the reader is still at the edge.
_bazaarThreadAsking() {
  this._bazaarThreadLoading = true;
  this._bazaarThreadAskedAt = Date.now();
  const parent = this._activeThreadParent;
  clearTimeout(this._bazaarThreadLate);
  this._bazaarThreadLate = setTimeout(() => {
    if (!this._bazaarThreadLoading || this._activeThreadParent !== parent) return;
    this._bazaarThreadPaged({ before: true, hasMore: this._bazaarThreadMore });
    this._bazaarThreadPageMore(0);
  }, 4000);
},

_bazaarThreadLoadOlder() {
  if (!this._bazaarThreadMore || this._bazaarThreadLoading || !this._activeThreadParent) return;
  const box = document.getElementById('thread-messages');
  const first = box && box.querySelector(':scope > .thread-message');
  if (!first) return;
  this._bazaarThreadAsking();
  const btn = box.querySelector('.bz-thread-older');
  if (btn) { btn.disabled = true; btn.textContent = t('bazaar_thread_pages.loading'); }
  this.socket.emit('get-thread-messages', { parentId: this._activeThreadParent, before: parseInt(first.dataset.msgId, 10) });
},

_bazaarThreadLoadNewer() {
  if (!this._bazaarThreadNewer || this._bazaarThreadLoading || !this._activeThreadParent) return;
  const box = document.getElementById('thread-messages');
  const shown = box && box.querySelectorAll(':scope > .thread-message');
  const last = shown && shown[shown.length - 1];
  if (!last) return;
  this._bazaarThreadAsking();
  const btn = box.querySelector('.bz-thread-newer');
  if (btn) { btn.disabled = true; btn.textContent = t('bazaar_thread_pages.loading_newer'); }
  this.socket.emit('get-thread-messages', { parentId: this._activeThreadParent, after: parseInt(last.dataset.msgId, 10) });
},

// Back to the newest replies, from a window further up.
_bazaarThreadReloadLatest() {
  if (!this._activeThreadParent) return;
  this._bazaarThreadNewer = false;
  this.socket.emit('get-thread-messages', { parentId: this._activeThreadParent, paged: true });
},

// Draw a page of replies in one go. Each used to measure and scroll the
// panel for itself, 150 times a page. `before` is where they go in; without
// it they go at the end.
_bazaarThreadDraw(messages, before = null) {
  const box = document.getElementById('thread-messages');
  if (!box) return;
  const added = [];
  const into = before ? document.createDocumentFragment() : box;
  for (const msg of messages) this._appendThreadMessage(msg, { added, into });
  if (before) box.insertBefore(into, before);
  for (const el of added) this._finishThreadReply(el);
},

// A page belongs to the thread that is open, and to the end it was asked for:
// the thread may have been closed and opened again since.
_bazaarThreadFits(data, id, at) {
  const box = document.getElementById('thread-messages');
  if (!box || Number(data.parentId) !== Number(this._activeThreadParent)) return null;
  const shown = box.querySelectorAll(':scope > .thread-message');
  const el = shown[at === 'first' ? 0 : shown.length - 1];
  if (el && Number(el.dataset.msgId) === Number(id)) return { box, shown, el };
  // The reply it was asked from is gone (deleted meanwhile): ask again.
  this._bazaarThreadLoading = false;
  this._bazaarThreadPageMore(0);
  return null;
},

// An older page goes above the replies already showing, and the view stays
// on the reply the reader was looking at.
_bazaarThreadPrepend(data) {
  const fits = this._bazaarThreadFits(data, data.before, 'first');
  if (!fits) return;
  const { box, shown, el: first } = fits;
  const top = box.getBoundingClientRect().top;
  const bottom = top + box.clientHeight;
  let hold = null;
  let at = 0;
  for (const el of shown) {
    const r = el.getBoundingClientRect();
    if (r.top >= bottom) break; // still up in the topic's own post: stay there
    if (r.bottom > top) { hold = el; at = r.top; break; }
  }
  const was = box.scrollTop;
  this._bazaarThreadDraw(data.messages || [], first);
  this._bazaarThreadPaged(data);
  if (hold) {
    const drift = hold.getBoundingClientRect().top - at;
    if (Math.abs(drift) > 0.5) box.scrollTop += drift;
  } else box.scrollTop = was;
  this._bazaarThreadPageMore(0);
},

// A newer page goes below, and the view stays where it was.
_bazaarThreadAppendNewer(data) {
  const fits = this._bazaarThreadFits(data, data.after, 'last');
  if (!fits) return;
  const { box } = fits;
  this._bazaarThreadLoading = false;
  const fromTop = box.scrollTop;
  box.querySelector('.bz-thread-newer')?.remove();
  this._bazaarThreadDraw(data.messages || []);
  this._bazaarThreadNewer = !!data.hasNewer;
  this._bazaarThreadNewerBtn();
  box.scrollTop = fromTop;
  this._updateThreadJump?.();
  this._bazaarThreadPageMore(0);
},

// A thread that opened at its end stays at its end while its pictures, GIFs,
// videos and link cards load in and push it down (the main chat does the
// same). Scrolling up lets go; scrolling back to the end holds again. A
// thread opened on an older reply (a pin, a mention) or a blog post opened
// at its top is left where it is.
_bazaarThreadHoldBottom() {
  const box = document.getElementById('thread-messages');
  if (!box) return;
  const gap = () => box.scrollHeight - box.scrollTop - box.clientHeight;
  const parent = this._activeThreadParent;
  this._bzThreadHeld = !this._bazaarThreadNewer && gap() <= 4;
  this._bzThreadHeldParent = parent;
  if (this._bzThreadHoldWired) return;
  this._bzThreadHoldWired = true;

  const pin = () => {
    if (!this._bzThreadHeld) return;
    if (this._activeThreadParent !== this._bzThreadHeldParent || this._bazaarThreadNewer) { this._bzThreadHeld = false; return; }
    if (gap() > 1) box.scrollTop = box.scrollHeight;
  };
  // Pictures and videos finishing (load does not bubble, so catch it on the
  // way down), link cards and embeds being added, the panel changing size.
  box.addEventListener('load', pin, true);
  box.addEventListener('loadedmetadata', pin, true);
  new MutationObserver(pin).observe(box, { childList: true, subtree: true });
  if (typeof ResizeObserver === 'function') new ResizeObserver(pin).observe(box);
  // Leaving the end lets go (growing content does not scroll, so this is the
  // reader, or a jump to a reply); a wheel turned up lets go at once, before
  // anything loads in between. Back at the end, it holds again.
  box.addEventListener('wheel', (e) => { if (e.deltaY < 0) this._bzThreadHeld = false; }, { passive: true });
  box.addEventListener('scroll', () => {
    this._bzThreadHeld = gap() <= 4 && !this._bazaarThreadNewer && this._activeThreadParent === this._bzThreadHeldParent;
  }, { passive: true });
},

};
