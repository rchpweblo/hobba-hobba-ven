// ═══════════════════════════════════════════════════════════
// Bizarre Bazaar fork: the server banner in the top bar, and the open
// sub-channel staying in sight.
//
// The banner used to lie behind the top of the messages. The whole picture is
// now fitted into the right side of the top bar and fades out at its left end,
// gone by the last thing there: the update notice when it shows, otherwise the
// header buttons. Those come and go, so where they end is measured
// (--bz-banner-left). The pop-out DM window has it in its own top bar the same
// way, after the name, instead of behind its messages.
//
// Sub-channels start folded under their channel. The one you are in still
// shows, or the list would have nothing marked as open.
// ═══════════════════════════════════════════════════════════

const GAP = 8;
const MIN_WIDTH = 96; // less room than this and the picture would be a smudge

export default {

_bazaarSetupTopBar() {
  if (typeof ResizeObserver !== 'function') return;
  // An element that appears, disappears or grows reports a resize.
  const watch = (header, fit) => {
    if (!header) return;
    const sizes = new ResizeObserver(fit);
    sizes.observe(header);
    for (const el of this._bazaarTopBarLeft(header)) sizes.observe(el);
    fit();
  };
  watch(document.querySelector('.channel-header'), () => this._bazaarFitTopBanner());
  watch(document.querySelector('.dm-pip-header'), () => this._bazaarFitDmBanner());
},

// Everything in the bar before the spacer that pushes the buttons right.
_bazaarTopBarLeft(header) {
  if (header.classList?.contains('dm-pip-header')) return [...header.querySelectorAll('.dm-pip-avatar-wrap, .dm-pip-title')];
  return [...header.children].filter(el =>
    el.id !== 'server-banner-display' && !el.classList.contains('voice-controls')
    && !(el.style.flex && !el.id && !el.className));
},

_bazaarFitTopBanner() {
  this._bazaarFitBanner(document.querySelector('.channel-header'), document.getElementById('server-banner-display'));
},

_bazaarFitDmBanner() {
  this._bazaarFitBanner(document.querySelector('.dm-pip-header'), document.getElementById('dm-pip-banner'));
},

_bazaarFitBanner(header, banner) {
  if (!header || !banner || banner.style.display === 'none') return;
  const box = header.getBoundingClientRect();
  if (!box.width) return;
  let end = 0;
  for (const el of this._bazaarTopBarLeft(header)) {
    const r = el.getBoundingClientRect();
    if (r.width) end = Math.max(end, r.right - box.left);
  }
  const left = Math.round(Math.min(end + GAP, box.width));
  banner.style.setProperty('--bz-banner-left', `${left}px`);
  banner.style.visibility = box.width - left < MIN_WIDTH ? 'hidden' : '';
},

_bazaarShowActiveSub() {
  for (const el of document.querySelectorAll('.sub-channel-item[data-bz-shown]')) {
    delete el.dataset.bzShown;
    const parent = this.channels?.find(c => c.id === Number(el.dataset.parentId));
    if (parent && localStorage.getItem(`haven_subs_collapsed_${parent.code}`) !== 'false') el.style.display = 'none';
  }
  const ch = this.channels?.find(c => c.code === this.currentChannel);
  if (!ch?.parent_channel_id) return;
  const el = document.querySelector(`.sub-channel-item[data-code="${ch.code}"]`);
  const parent = this.channels.find(c => c.id === ch.parent_channel_id);
  const parentEl = parent && document.querySelector(`.channel-item[data-code="${parent.code}"]`);
  // Not when the whole category is folded: its channel is out of sight too.
  if (!el || el.style.display !== 'none' || !parentEl || parentEl.style.display === 'none') return;
  if (localStorage.getItem(`haven_subs_collapsed_${parent.code}`) === 'false') return; // only its tag group is folded
  el.style.display = '';
  el.dataset.bzShown = '1';
},

};
