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
// - Moving pictures (GIFs, animated avatars and borders, emoji) hold still on
//   their first frame and move again when the window is used. Drawing them was
//   most of what an unused Haven cost: each one redraws the window many times
//   a second.
// Voice, screen share, video and the connection are untouched: they do not
// run on frames or animations.
//
// Clicking into an embedded player (YouTube) keeps the window active: focus
// is still inside Haven.
//
// A window that is active but left alone (no mouse, wheel, key or touch for a
// minute) is idle: only the decoration stops, i.e. moving pictures, scrolling
// song titles and what _setBackgroundMotion pauses. Frame loops and other animations go on, as
// somebody may be watching a stream or a call. The first touch wakes it.
//
// The small dots that pulsed for as long as they were shown (unseen mentions,
// unread posts, update, disk space) pulse a few times and then stay lit. Anything that never
// stops moving, however small, redraws the window on every screen refresh: two
// of them took about half a processor core on a 144 Hz screen.
// ═══════════════════════════════════════════════════════════

const ASLEEP_STYLE = `
html.bz-asleep *, html.bz-asleep *::before, html.bz-asleep *::after {
  animation-duration: 0s !important;
  animation-iteration-count: 1 !important;
}
html.bz-asleep, html.bz-idle { image-animation: paused; }
html.bz-idle .pa-marquee-track { animation-play-state: paused; }
.mentions-btn-unseen .mentions-btn-count, .forum-unread-dot, .update-pulse, .disk-low-dot { animation-iteration-count: 4; }
`;

// How long without mouse, wheel, key or touch before the window counts as idle.
const IDLE_AFTER_MS = 60000;

// How often frame loops run while asleep, in ms.
const SLEEP_FRAME_MS = 100;

// How many still frames are kept, so going back and forth between windows
// does not draw the same pictures again each time.
const STILLS_KEPT = 60;

export default {

_bazaarSetupBackgroundMode() {
  if (this._bzBackgroundReady) return;
  this._bzBackgroundReady = true;
  const style = document.createElement('style');
  style.id = 'bz-background-style';
  style.textContent = ASLEEP_STYLE;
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
  setInterval(() => { check(); this._bzCheckIdle(); this._bzHoldPictures(); }, 5000);
  check();

  this._bzLastInput = Date.now();
  const used = () => {
    this._bzLastInput = Date.now();
    if (this._bzIdle) this._bzCheckIdle();
  };
  for (const type of ['pointerdown', 'wheel', 'keydown', 'touchstart']) {
    document.addEventListener(type, used, { capture: true, passive: true });
  }
  // The browser also reports a move when the page shifts under a pointer that
  // lies still; only a pointer that is somewhere else on the screen counts.
  let at = '';
  document.addEventListener('pointermove', (e) => {
    const now = `${e.screenX},${e.screenY}`;
    if (now === at) return;
    at = now;
    used();
  }, { capture: true, passive: true });

  // Pictures that arrive, or are scrolled to, while asleep. A held picture
  // that is given another file is let go first.
  document.addEventListener('load', (e) => {
    const img = e.target;
    if (img?.tagName !== 'IMG') return;
    if (img.dataset.bzHeld && (!this._bzResting() || img.dataset.bzHeld !== img.currentSrc)) this._bzLetGo(img);
    this._bzHoldSoon();
  }, true);
  document.addEventListener('scroll', () => this._bzHoldSoon(), { capture: true, passive: true });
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
  // Coming back to the window is using it.
  if (!asleep) { this._bzLastInput = Date.now(); this._bzCheckIdle(); }
  this._bzMovePictures();
},

// Active, but not touched for a while.
_bzCheckIdle() {
  const idle = !this._bzAsleep && Date.now() - this._bzLastInput >= IDLE_AFTER_MS;
  if (idle === !!this._bzIdle) return;
  this._bzIdle = idle;
  document.documentElement.classList.toggle('bz-idle', idle);
  // Shimmering names and theme effects (app-accessibility.js).
  this._setBackgroundMotion?.(idle || this._bzIsAsleep());
  this._bzMovePictures();
},

// True while moving pictures should hold still.
_bzResting() {
  return !!(this._bzAsleep || this._bzIdle);
},

_bzMovePictures() {
  if (this._bzResting()) { this._bzHoldPictures(); return; }
  // Those off the page for the moment, and any copies made of held ones, too.
  const held = new Set([...(this._bzHeldPictures || []), ...document.querySelectorAll('img[data-bz-held]')]);
  held.forEach((img) => this._bzLetGo(img));
},

_bzHoldSoon() {
  if (!this._bzResting() || this._bzHoldTimer) return;
  this._bzHoldTimer = setTimeout(() => { this._bzHoldTimer = null; this._bzHoldPictures(); }, 300);
},

// Shows the first frame in place of every moving picture in view. The browser
// only animates what is in view, so the rest cost nothing. The frame goes in
// through CSS `content`: the picture's own address, size and loading are left
// alone, so nothing else in Haven notices. Browsers that know the CSS property
// image-animation do all of this from the style rule above.
async _bzHoldPictures() {
  if (!this._bzResting() || this._bzHolding || window.CSS?.supports?.('image-animation', 'paused')) return;
  this._bzHolding = true;
  try {
    const seen = [...document.images].filter((img) => {
      if (img.dataset.bzHeld || !img.complete || !img.naturalWidth) return false;
      if (!/^https?:/.test(img.currentSrc) || !this._animCanAnimate(this._chatImgRealUrl(img))) return false;
      const r = img.getBoundingClientRect();
      return r.width > 0 && r.bottom > 0 && r.right > 0 && r.top < window.innerHeight && r.left < window.innerWidth;
    });
    // One at a time, so leaving the window never causes a hitch.
    for (const img of seen) {
      const src = img.currentSrc;
      const still = await this._bzStillFrame(img, src);
      if (!this._bzResting()) return;
      if (!still || img.currentSrc !== src) continue;
      img.dataset.bzHeld = src;
      (this._bzHeldPictures ||= new Set()).add(img);
      img.style.content = `url("${still}")`;
    }
  } finally {
    this._bzHolding = false;
  }
},

_bzLetGo(img) {
  this._bzHeldPictures?.delete(img);
  delete img.dataset.bzHeld;
  img.style.content = '';
  if (!img.getAttribute('style')) img.removeAttribute('style');
},

// The first frame of a picture as a blob address, or null when the picture
// does not move or its site does not allow reading it.
_bzStillFrame(img, src) {
  if (!this._bzStills) { this._bzStills = new Map(); this._bzNoStill = new Set(); }
  const stills = this._bzStills;
  if (this._bzNoStill.has(src)) return null;
  let still = stills.get(src);
  // Used last goes to the end; the start of the list is dropped first.
  if (still) stills.delete(src);
  else {
    still = this._bzDrawStill(img, src).catch(() => null).then((url) => {
      // Remembered apart, so the many pictures that never move do not push out
      // the frames of those that do.
      if (!url) { this._bzNoStill.add(src); stills.delete(src); }
      return url;
    });
  }
  stills.set(src, still);
  if (stills.size > STILLS_KEPT) {
    for (const [key, old] of stills) {
      if (stills.size <= STILLS_KEPT) break;
      if (document.querySelector(`img[data-bz-held="${CSS.escape(key)}"]`)) continue;
      stills.delete(key);
      old.then((url) => url && URL.revokeObjectURL(url));
    }
  }
  return still;
},

async _bzDrawStill(img, src) {
  if (await this._pictureIsStill(src)) return null;
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  canvas.getContext('2d').drawImage(img, 0, 0);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve));
  if (!blob) return null;
  const url = URL.createObjectURL(blob);
  // Ready before it is shown, so the picture does not blink.
  const ready = new Image();
  ready.src = url;
  await ready.decode();
  return url;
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
