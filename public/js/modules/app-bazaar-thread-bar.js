// ═══════════════════════════════════════════════════════════
// Bizarre Bazaar fork: the button bar in threads and forum posts.
//
// An open forum post covers the channel's message box, and the reply box in
// its place only had Emoji and GIF. It gets the same bar as the channel:
// Upload, Emoji, GIF, Insert timestamp, Formatting and Voice message, in the
// order chosen in Settings > Layout & Density. Polls and self-destructing
// messages are missing on purpose: the server has neither for replies.
//
// In a wide panel the bar sits beside the text box, in a narrow one above it.
// ═══════════════════════════════════════════════════════════

/** Copied from the channel's bar, icon and all. Emoji and GIF are already there. */
const COPIED = ['upload', 'time', 'format', 'voice'];
/** Panel width in rem below which the bar gets a row of its own. */
const NARROW_REM = 36;

const CSS = `
.bz-thread-bar {
  display: flex;
  align-items: center;
  gap: 0.125rem;
  padding: 0.1875rem 0.375rem;
  border: 1px solid var(--border, rgba(255,255,255,0.1));
  border-radius: 0.5rem;
  background: var(--bg-tertiary, rgba(255,255,255,0.03));
  flex-shrink: 0;
}
.bz-thread-bar button svg { width: 1.25rem; height: 1.25rem; }
.bz-thread-bar .pip-input-emoji-btn { min-width: 2.125rem; height: 2.125rem; }
.thread-input-area.bz-narrow { flex-wrap: wrap; }
.thread-input-area.bz-narrow::before { content: ''; order: 1; flex: 0 0 100%; height: 0; margin-top: -0.5rem; }
.thread-input-area.bz-narrow > .bz-thread-bar { order: 0; }
.thread-input-area.bz-narrow > #thread-input { order: 2; min-width: 0; }
.thread-input-area.bz-narrow > #thread-send-btn { order: 3; }
[data-bz-right-buttons] .thread-input-area:not(.bz-narrow) > .bz-thread-bar { order: 1; }
[data-bz-right-buttons] .thread-input-area:not(.bz-narrow) > #thread-send-btn { order: 2; }
[data-bz-right-buttons] .thread-input-area.bz-narrow > .bz-thread-bar { margin-left: auto; }
#bz-thread-format { max-width: calc(100vw - 1rem); }
`;

export default {

_bazaarSetupThreadBar() {
  const area = document.querySelector('.thread-input-area');
  const input = document.getElementById('thread-input');
  if (!area || !input || document.getElementById('bz-thread-bar')) return;
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.appendChild(style);

  const bar = document.createElement('div');
  bar.id = 'bz-thread-bar';
  bar.className = 'bz-thread-bar';
  for (const key of COPIED) {
    const from = document.getElementById(`${key}-btn`);
    if (!from) continue;
    const btn = from.cloneNode(true);
    btn.id = `thread-${key}-btn`;
    btn.type = 'button';
    btn.style.cssText = '';
    btn.classList.remove('recording', 'active');
    bar.appendChild(btn);
  }
  for (const key of ['emoji', 'gif']) {
    const btn = document.getElementById(`thread-${key}-btn`);
    if (btn) bar.appendChild(btn);
  }
  area.insertBefore(bar, input);
  this._bazaarThreadBarOrder();

  const on = (key, run) => document.getElementById(`thread-${key}-btn`)?.addEventListener('click', (e) => { e.stopPropagation(); run(e.currentTarget); });
  const files = document.createElement('input');
  files.type = 'file';
  files.multiple = true;
  files.id = 'thread-file-input';
  files.style.display = 'none';
  area.after(files);
  files.addEventListener('change', () => {
    if (this._activeThreadParent) this._queueThreadFiles(files.files);
    files.value = '';
  });
  on('upload', () => files.click());
  on('time', () => this._openTimeModal('thread-input'));
  on('format', (btn) => this._bazaarThreadFormat(btn));
  on('voice', () => {
    // A recording started elsewhere is shown first, never sent unseen.
    if (this._voiceRec && !area.contains(document.getElementById('voice-record-bar'))) return this._bazaarPlaceVoiceBar(true);
    if (this._activeThreadParent || this._voiceRec) this._toggleVoiceMessage(Number(this._activeThreadParent));
  });

  new ResizeObserver(() => {
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    if (area.clientWidth) area.classList.toggle('bz-narrow', area.clientWidth < NARROW_REM * rem);
  }).observe(area);
},

/** The channel bar's order, as far as the buttons are here too. */
_bazaarThreadBarOrder() {
  const bar = document.getElementById('bz-thread-bar');
  if (!bar) return;
  for (const key of this._composerButtonsCfg().order) {
    const btn = document.getElementById(`thread-${key}-btn`);
    if (btn?.parentElement === bar) bar.appendChild(btn);
  }
},

/** A thread was opened: no Upload or Voice where the channel takes no media. */
_bazaarThreadBarShow() {
  const ch = this.channels?.find((c) => c.code === this.currentChannel);
  for (const key of ['upload', 'voice']) {
    const btn = document.getElementById(`thread-${key}-btn`);
    if (btn) btn.style.display = ch?.media_enabled === 0 ? 'none' : '';
  }
  this._bazaarPlaceVoiceBar();
},

/* ── Formatting ─────────────────────────────────────── */

/** The channel's formatting list, for the reply box. Its Commands tab is left
 *  out: commands run in the channel, not in a reply. */
_bazaarThreadFormat(anchor) {
  const open = document.getElementById('bz-thread-format');
  if (open) return open._close();
  this._closeGifPicker?.();
  if (document.getElementById('emoji-picker')?.style.display === 'flex') this._toggleEmojiPicker();
  const box = document.createElement('div');
  box.id = 'bz-thread-format';
  box.className = 'gif-picker format-picker gif-picker-floating';
  box.innerHTML = `<div class="format-picker-list">${this._formatGuideHtml()}</div>`;
  document.body.appendChild(box);
  const r = anchor.getBoundingClientRect();
  box.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - box.offsetWidth - 8))}px`;
  box.style.top = `${Math.max(8, r.top - box.offsetHeight - 8)}px`;

  const outside = (e) => { if (!box.contains(e.target) && !anchor.contains(e.target)) box._close(); };
  const escape = (e) => { if (e.key === 'Escape') { e.stopPropagation(); box._close(); } };
  box._close = () => {
    box.remove();
    document.removeEventListener('click', outside, true);
    document.removeEventListener('keydown', escape, true);
  };
  document.addEventListener('click', outside, true);
  document.addEventListener('keydown', escape, true);
  box.addEventListener('click', (e) => {
    const row = e.target.closest('.format-row');
    if (!row) return;
    box._close();
    // Aimed at the reply box for this one insertion only.
    const before = this._activeEditTextarea;
    this._activeEditTextarea = document.getElementById('thread-input');
    this._wrapComposerSelection(row.dataset.before || '', row.dataset.after || '', row.dataset.sample || '', row.dataset.block === '1');
    this._activeEditTextarea = before;
  });
},

/* ── Voice messages ─────────────────────────────────── */

/** The recording bar (time, Cancel, Send) must stay in sight. A recording for
 *  a thread shows it in whichever thread is open, or in the channel's box when
 *  none is; one for the channel moves only when the thread covers that box. */
_bazaarPlaceVoiceBar(force = false) {
  const bar = document.getElementById('voice-record-bar');
  if (!bar) return;
  this._bzVoiceBarHome ||= bar.parentElement;
  const rec = this._voiceRec;
  const here = !!(rec && this._activeThreadParent && (force || rec.thread || this._forumActive || window.innerWidth <= 768));
  const to = here ? document.querySelector('.thread-input-area') : this._bzVoiceBarHome;
  if (to && bar.parentElement !== to) to.prepend(bar);
  document.getElementById('thread-voice-btn')?.classList.toggle('recording', here);
},

/** What a reply sent now would answer, as fields for the server. */
_bazaarThreadReplyFields(parentId) {
  const replyTo = this._threadReplyingTo?.id || this._forumBlogDefaultReply?.() || null;
  return replyTo ? { replyTo, ...this._forumBlogSendExtras?.(parentId, replyTo) } : {};
},

/** Post a finished recording as a reply; a draft and files that wait to be
 *  sent stay. Its thread may be closed by now: then it answers what was picked
 *  when the recording began. */
async _bazaarSendThreadVoice(file, { thread: parentId, reply }) {
  const open = Number(this._activeThreadParent) === parentId;
  const fields = open ? this._bazaarThreadReplyFields(parentId) : reply;
  if (open) this._clearThreadReply();
  const up = await this._mediaUploadLine(file);
  if (!up) return;
  this.socket.emit('send-thread-message', { parentId, content: up.line, ...fields }, (resp) => {
    if (resp?.error) this._showToast(resp.error, 'error');
  });
  this.notifications?.play?.('sent');
},

};
