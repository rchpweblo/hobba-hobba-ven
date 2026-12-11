// ═══════════════════════════════════════════════════════════
// Bizarre Bazaar fork: Haven rests while its window is not in use.
//
// Haven Desktop turns Chromium's background throttling off (so voice and the
// socket keep going when the window is behind others). That also turns off
// everything a browser does to save power in the background: frame loops,
// CSS animations and the Page Visibility API all carry on at full speed, and
// document.hidden never becomes true. So the client used a lot of CPU while
// sitting unused.
//
// While the window is not the active one (it does not have focus, or it is
// hidden), the page is marked asleep (html.bz-asleep):
// - CSS animations end at once instead of playing or looping: no message
//   entrance animations, no theme effects, no spinners turning. Whatever an
//   animation would end on is what shows, so nothing is left half-drawn.
// - Frame loops (requestAnimationFrame) run at most ten times a second
//   instead of on every screen refresh. Things still update (new messages,
//   pictures loading, the voice bubble), only less often.
// - The RGB theme stops cycling (public/js/theme.js reads the class), and the
//   frame-rate sampler stops measuring (it would report the slower loops as
//   a slow app).
// Voice, screen share, video and the connection are untouched: they do not
// run on frames or animations.
//
// Clicking into an embedded player (YouTube) keeps the window active: focus
// is still inside Haven.
// ═══════════════════════════════════════════════════════════

const CSS = `
html.bz-asleep *, html.bz-asleep *::before, html.bz-asleep *::after {
  animation-duration: 0s !important;
  animation-iteration-count: 1 !important;
}
`;

// How often frame loops run while asleep, in ms.
const SLEEP_FRAME_MS = 100;

export default {

_bazaarSetupBackgroundMode() {
  if (this._bzBackgroundReady) return;
  this._bzBackgroundReady = true;
  const style = document.createElement('style');
  style.id = 'bz-background-style';
  style.textContent = CSS;
  document.head.appendChild(style);

  this._bzWrapFrames();
  const check = () => this._bzCheckAsleep();
  // A blur is followed by focus moving into an embedded frame, if it does;
  // look a moment later.
  window.addEventListener('blur', () => setTimeout(check, 50));
  window.addEventListener('focus', check);
  document.addEventListener('visibilitychange', check);
  // Focus can also leave for an embedded frame and come back without the
  // window itself changing; a slow look now and then catches that.
  setInterval(check, 5000);
  check();
},

// True while the window is not in use.
_bzIsAsleep() {
  if (document.hidden) return true;
  return typeof document.hasFocus === 'function' ? !document.hasFocus() : false;
},

_bzCheckAsleep() {
  const asleep = this._bzIsAsleep();
  if (asleep === !!this._bzAsleep) return;
  this._bzAsleep = asleep;
  document.documentElement.classList.toggle('bz-asleep', asleep);
  document.dispatchEvent(new CustomEvent('haven:bz-asleep', { detail: { asleep } }));
},

// requestAnimationFrame at most every SLEEP_FRAME_MS while asleep. The ids
// handed out then are negative, so cancelAnimationFrame can tell them from
// the browser's own.
_bzWrapFrames() {
  if (window.requestAnimationFrame?.bzWrapped) return;
  const nativeRaf = window.requestAnimationFrame.bind(window);
  const nativeCaf = window.cancelAnimationFrame.bind(window);
  const slow = new Map();
  let nextId = 0;
  const raf = (cb) => {
    if (!document.documentElement.classList.contains('bz-asleep')) return nativeRaf(cb);
    const id = -(++nextId);
    const entry = {};
    entry.timer = setTimeout(() => {
      entry.timer = null;
      entry.raf = nativeRaf((now) => { slow.delete(id); cb(now); });
    }, SLEEP_FRAME_MS);
    slow.set(id, entry);
    return id;
  };
  const caf = (id) => {
    if (typeof id === 'number' && id < 0) {
      const entry = slow.get(id);
      if (!entry) return;
      if (entry.timer) clearTimeout(entry.timer);
      if (entry.raf) nativeCaf(entry.raf);
      slow.delete(id);
      return;
    }
    nativeCaf(id);
  };
  raf.bzWrapped = true;
  window.requestAnimationFrame = raf;
  window.cancelAnimationFrame = caf;
},

};
