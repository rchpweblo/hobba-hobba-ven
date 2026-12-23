// ═══════════════════════════════════════════════════════════
// Bizarre Bazaar fork: middle-click scrolling in the message lists.
//
// On Windows, Chromium (so Haven Desktop too) scrolls by itself after a
// middle click, but it stops dead when an embedded player (YouTube and the
// like) slides under the pointer, and only goes on once the mouse moves off
// it. The page can't restart it and isn't told when it ends. So in the
// message lists the scrolling is done here, at the browser's own speeds:
//
// - middle click, then move away from that point: scrolls until any click,
//   the wheel or Escape;
// - middle button held while moving: scrolls until it is let go.
//
// A clear layer over the window takes the mouse meanwhile, so players and
// videos never get it. At the end of what is loaded it keeps trying, and
// goes on when the next page is in.
// ═══════════════════════════════════════════════════════════

const LISTS = '#messages, #thread-messages, #dm-pip-messages';
// Things a middle click does something else with: a link or a picture opens
// in a new tab, and a text field has its own scrolling.
const NOT_ON = 'a[href], img.chat-image, input, textarea, select, [contenteditable="true"]';

// Chromium's own numbers (measured: 0.04 * distance^2.2 px a second).
const SLACK = 15;
const speedAt = (d) => (Math.abs(d) <= SLACK ? 0 : Math.sign(d) * 0.04 * Math.pow(Math.abs(d), 2.2));
// After a freeze the list goes on from where it was instead of leaping.
const MAX_STEP_MS = 100;

const CSS = `
#bz-middle-scroll { position: fixed; inset: 0; z-index: 2147483600; cursor: ns-resize; }
#bz-middle-scroll.up { cursor: n-resize; }
#bz-middle-scroll.down { cursor: s-resize; }
#bz-middle-scroll i {
  position: absolute; width: 28px; height: 28px; margin: -14px 0 0 -14px; box-sizing: border-box; pointer-events: none;
  border: 1px solid rgba(255, 255, 255, 0.6); border-radius: 50%; background: rgba(0, 0, 0, 0.6);
}
#bz-middle-scroll i::before, #bz-middle-scroll i::after {
  content: ''; position: absolute; left: 8px; border: 5px solid transparent;
}
#bz-middle-scroll i::before { top: 0; border-bottom-color: #fff; }
#bz-middle-scroll i::after { bottom: 0; border-top-color: #fff; }
`;

export default {

_bazaarSetupMiddleScroll() {
  // Only where the browser itself scrolls on a middle click and has the
  // fault. On Linux a middle click pastes; Firefox has its own.
  if (!/Windows/.test(navigator.userAgent) || !/Chrome\//.test(navigator.userAgent)) return;
  const s = document.createElement('style');
  s.textContent = CSS;
  document.head.appendChild(s);
  document.addEventListener('mousedown', (e) => this._bzMiddleScrollPress(e));
},

_bzMiddleScrollPress(e) {
  if (e.button !== 1 || e.defaultPrevented || this._bzMiddleScroll) return;
  const box = e.target?.closest?.(LISTS);
  if (!box || box.scrollHeight <= box.clientHeight || e.target.closest(NOT_ON)) return;
  // Something inside the list that scrolls by itself (a wide code block)
  // keeps the browser's scrolling.
  for (let el = e.target; el && el !== box; el = el.parentElement) {
    if (el.scrollHeight <= el.clientHeight + 1 && el.scrollWidth <= el.clientWidth + 1) continue;
    const css = getComputedStyle(el);
    if (/auto|scroll/.test(css.overflowY + css.overflowX)) return;
  }
  e.preventDefault(); // the browser's own does not start
  this._bzMiddleScrollStart(box, e.clientX, e.clientY);
},

_bzMiddleScrollStart(box, x, y) {
  const layer = document.createElement('div');
  layer.id = 'bz-middle-scroll';
  const mark = document.createElement('i');
  mark.style.left = `${x}px`;
  mark.style.top = `${y}px`;
  layer.appendChild(mark);
  document.body.appendChild(layer);

  const where = () => `${this.currentChannel}/${box.id === 'thread-messages' ? this._activeThreadParent : ''}`;
  const began = where();
  let away = 0;        // how far the pointer is from where it was pressed
  let held = true;     // the middle button has not been let go yet
  let dragged = false; // it was moved away while held
  let last = null, rest = 0;

  const move = (e) => {
    away = e.clientY - y;
    const v = speedAt(away);
    layer.className = v < 0 ? 'up' : v > 0 ? 'down' : '';
    if (!held) return;
    if (v) dragged = true;
    if (!(e.buttons & 4)) release(); // let go outside the window
  };
  const release = () => {
    held = false;
    if (dragged) stop();
  };
  const up = (e) => { if (e.button === 1 && held) release(); };
  // The click that ends it does nothing else. The layer stays until that
  // click is over, or its second half would land on what is underneath.
  const down = (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (held) return;
    stop(true);
  };
  const quiet = (e) => { e.preventDefault(); e.stopPropagation(); };
  const wheel = (e) => {
    stop();
    box.scrollTop += e.deltaY * (e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? box.clientHeight : 1);
  };
  // Escape only ends the scrolling: it must not close the thread as well.
  const key = (e) => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopImmediatePropagation();
    stop();
  };
  const blur = () => stop();

  const step = (now) => {
    if (this._bzMiddleScroll !== stop) return;
    if (!box.isConnected || !box.clientHeight || where() !== began) return stop();
    const ms = last === null ? 0 : Math.min(MAX_STEP_MS, Math.max(0, now - last));
    last = now;
    const v = speedAt(away);
    rest = v ? rest + v * ms / 1000 : 0;
    const px = Math.trunc(rest);
    if (px) {
      rest -= px;
      // Turned up at the end of a thread: it lets go of the end, as for the
      // wheel (app-bazaar-thread-pages.js).
      if (px < 0 && box.id === 'thread-messages') this._bzThreadHeld = false;
      // Always from where the list is now: a page going in moves it.
      const from = box.scrollTop;
      box.scrollTop = from + px;
      // The lazy pictures hold the first message where the last scroll event
      // saw it, and that event is a frame away: a picture that grew before it
      // would undo this step (app-media.js, _lazyHoldAnchor).
      const held = this._lazyMedia?.anchors.get(box);
      if (held) held.top -= box.scrollTop - from;
    }
    requestAnimationFrame(step);
  };

  const stop = (byClick = false) => {
    if (this._bzMiddleScroll !== stop) return;
    this._bzMiddleScroll = null;
    window.removeEventListener('mousemove', move, true);
    window.removeEventListener('mouseup', up, true);
    window.removeEventListener('keydown', key, true);
    window.removeEventListener('blur', blur);
    if (!byClick) { layer.remove(); return; }
    mark.remove();
    layer.className = 'done';
    layer.style.cursor = 'default';
    const gone = () => layer.remove();
    window.addEventListener('mouseup', () => setTimeout(gone, 50), { once: true, capture: true });
    setTimeout(gone, 2000); // the button was let go outside the window
  };

  this._bzMiddleScroll = stop;
  window.addEventListener('mousemove', move, true);
  window.addEventListener('mouseup', up, true);
  window.addEventListener('keydown', key, true);
  window.addEventListener('blur', blur);
  layer.addEventListener('mousedown', down);
  for (const type of ['click', 'auxclick', 'contextmenu']) layer.addEventListener(type, quiet);
  layer.addEventListener('wheel', wheel, { passive: true });
  requestAnimationFrame(step);
},

};
