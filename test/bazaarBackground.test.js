'use strict';

// Bizarre Bazaar fork: Haven rests while its window is not in use
// (public/js/modules/app-bazaar-background.js).
//
//   node --test test/bazaarBackground.test.js

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

function world() {
  const classes = new Set();
  const winEvents = {};
  const docEvents = {};
  const dispatched = [];
  const timers = new Map();
  let timerId = 0;
  const frames = new Map();
  let frameId = 0;
  const state = { focus: true, hidden: false };
  const document = {
    get hidden() { return state.hidden; },
    hasFocus: () => state.focus,
    documentElement: { classList: { contains: (c) => classes.has(c), toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)) } },
    head: { appendChild() {} },
    createElement: () => ({}),
    images: [],
    querySelectorAll: () => [],
    addEventListener: (t, fn) => { (docEvents[t] ||= []).push(fn); },
    dispatchEvent: (e) => dispatched.push(e),
  };
  const window = {
    requestAnimationFrame: (cb) => { frames.set(++frameId, cb); return frameId; },
    cancelAnimationFrame: (id) => { frames.delete(id); },
    addEventListener: (t, fn) => { (winEvents[t] ||= []).push(fn); },
  };
  const ctx = vm.createContext({
    module: { exports: {} }, document, window,
    CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init && init.detail; } },
    setTimeout: (fn, ms) => { timers.set(++timerId, { fn, ms }); return timerId; },
    clearTimeout: (id) => timers.delete(id),
    setInterval: () => 0,
  });
  vm.runInContext(read('public/js/modules/app-bazaar-background.js').replace(/^export default/m, 'module.exports ='), ctx);
  const app = Object.assign(Object.create(null), ctx.module.exports);
  const runTimers = () => { for (const [id, t] of [...timers]) { timers.delete(id); t.fn(); } };
  const runFrames = () => { for (const [id, cb] of [...frames]) { frames.delete(id); cb(123); } };
  return { ctx, app, window, document, classes, winEvents, docEvents, dispatched, timers, frames, state, runTimers, runFrames };
}

test('the page is asleep while the window has no focus or is hidden', () => {
  const w = world();
  w.app._bazaarSetupBackgroundMode();
  w.app._bazaarSetupBackgroundMode();
  assert.equal(w.classes.has('bz-asleep'), false, 'awake while in use');
  w.state.focus = false;
  w.winEvents.blur[0]();
  assert.equal(w.classes.has('bz-asleep'), false, 'looked at a moment after the blur');
  w.runTimers();
  assert.equal(w.classes.has('bz-asleep'), true);
  assert.equal(w.dispatched.at(-1).detail.asleep, true);
  w.state.focus = true;
  w.winEvents.focus[0]();
  assert.equal(w.classes.has('bz-asleep'), false);
  w.state.hidden = true;
  w.docEvents.visibilitychange[0]();
  assert.equal(w.classes.has('bz-asleep'), true, 'hidden counts too');
  // Focus inside an embedded player: the window blurs, but the document keeps focus.
  w.state.hidden = false; w.state.focus = true;
  w.docEvents.visibilitychange[0]();
  w.winEvents.blur[0](); w.runTimers();
  assert.equal(w.classes.has('bz-asleep'), false);
});

test('frame loops slow to ten a second while asleep, and can still be cancelled', () => {
  const w = world();
  w.app._bazaarSetupBackgroundMode();
  let ran = 0;
  const awakeId = w.window.requestAnimationFrame(() => { ran += 1; });
  assert.ok(awakeId > 0, "awake: the browser's own frames");
  w.runFrames();
  assert.equal(ran, 1);
  w.state.focus = false; w.winEvents.blur[0](); w.runTimers();
  const id = w.window.requestAnimationFrame(() => { ran += 1; });
  assert.ok(id < 0, 'asleep: a slowed frame');
  assert.equal(w.frames.size, 0, 'nothing asked of the browser yet');
  assert.equal([...w.timers.values()][0].ms, 100);
  w.runTimers();
  assert.equal(w.frames.size, 1, 'then one frame');
  w.runFrames();
  assert.equal(ran, 2);
  const gone = w.window.requestAnimationFrame(() => { ran += 1; });
  w.window.cancelAnimationFrame(gone);
  w.runTimers(); w.runFrames();
  assert.equal(ran, 2, 'cancelled before its turn');
  const late = w.window.requestAnimationFrame(() => { ran += 1; });
  w.runTimers();
  w.window.cancelAnimationFrame(late);
  w.runFrames();
  assert.equal(ran, 2, 'cancelled while waiting for its frame');
});

test('animations end at once while asleep; the RGB theme and the frame sampler rest', () => {
  const src = read('public/js/modules/app-bazaar-background.js');
  assert.match(src, /html\.bz-asleep \*, html\.bz-asleep \*::before, html\.bz-asleep \*::after \{\s*animation-duration: 0s !important;\s*animation-iteration-count: 1 !important;/);
  assert.match(read('public/js/theme.js'), /if \(document\.hidden \|\| _motionReduced\(\) \|\| document\.documentElement\.classList\.contains\('bz-asleep'\)\) \{/);
  const ctx = read('public/js/modules/app-context.js');
  assert.match(ctx, /const resting = \(\) => document\.hidden \|\| document\.documentElement\.classList\.contains\('bz-asleep'\);/);
  assert.match(ctx, /if \(resting\(\)\) \{\s*frameCount = 0;\s*lastSampleTime = now;\s*rafId = null;\s*return;/, 'a hidden window ends the burst');
  assert.match(ctx, /if \(rafId \|\| resting\(\)\) return;/);
  const js = read('public/js/app.js');
  assert.match(js, /import BazaarBackgroundMethods from '\.\/modules\/app-bazaar-background\.js\?v=bazaar-\d+';/);
  assert.match(js, /this\._bazaarSetupBackgroundMode\(\);/);
  assert.match(js, /^  BazaarBackgroundMethods,$/m);
  assert.match(read('public/app.html'), /\/js\/theme\.js\?v=[\d.]+-bazaar-\d+"/);
});

// Moving pictures hold still on their first frame while asleep.
function gallery(w, over = {}) {
  const made = [];
  const revoked = [];
  const picture = (src, { top = 10, complete = true } = {}) => ({
    tagName: 'IMG', currentSrc: src, complete, naturalWidth: 40, naturalHeight: 40, dataset: {}, style: { content: '' },
    getAttribute: () => null, removeAttribute() {},
    getBoundingClientRect: () => ({ width: 40, height: 40, top, bottom: top + 40, left: 0, right: 40 }),
  });
  w.document.images = [];
  w.document.querySelectorAll = () => w.document.images.filter((i) => i.dataset.bzHeld);
  w.document.querySelector = (sel) => w.document.images.find((i) => i.dataset.bzHeld && sel.includes(i.dataset.bzHeld)) || null;
  w.document.createElement = () => ({ getContext: () => ({ drawImage() {} }), toBlob(done) { made.push(1); done({}); } });
  Object.assign(w.window, { innerWidth: 1000, innerHeight: 800 });
  w.ctx.CSS = { escape: (s) => s };
  w.ctx.URL = { createObjectURL: () => `blob:${made.length}`, revokeObjectURL: (u) => revoked.push(u) };
  w.ctx.Image = class { async decode() {} };
  Object.assign(w.app, { _animCanAnimate: (u) => /\.(gif|png|webp)$/.test(u), _chatImgRealUrl: (i) => i.currentSrc, _pictureIsStill: async (u) => u.includes('still') }, over);
  return { picture, made, revoked };
}
const settle = () => new Promise((resolve) => setImmediate(resolve));
const sleepNow = async (w) => { w.state.focus = false; w.winEvents.blur[0](); w.runTimers(); await settle(); };
const wakeNow = (w) => { w.state.focus = true; w.winEvents.focus[0](); };

test('moving pictures in view hold still while asleep and move again on waking', async () => {
  const w = world();
  const g = gallery(w);
  const [seen, below, still, photo] = [g.picture('https://h/a.gif'), g.picture('https://h/b.gif', { top: 900 }), g.picture('https://h/still.png'), g.picture('https://h/c.jpg')];
  w.document.images = [seen, below, still, photo];
  w.app._bazaarSetupBackgroundMode();
  await sleepNow(w);
  assert.equal(seen.style.content, 'url("blob:1")');
  assert.equal(seen.currentSrc, 'https://h/a.gif', "the picture's own address is left alone");
  assert.deepEqual([below, still, photo].map((i) => i.style.content), ['', '', ''], 'out of view, not moving, cannot move');
  wakeNow(w);
  assert.equal(seen.style.content, '');
  assert.equal(seen.dataset.bzHeld, undefined);
  await sleepNow(w);
  assert.equal(seen.style.content, 'url("blob:1")');
  assert.equal(g.made.length, 1, 'the same frame is used again');
});

test('a picture that arrives or changes while asleep is held too; waking midway leaves none held', async () => {
  const w = world();
  const g = gallery(w);
  w.app._bazaarSetupBackgroundMode();
  await sleepNow(w);
  const late = g.picture('https://h/a.gif');
  w.document.images = [late];
  w.docEvents.load[0]({ target: late });
  w.runTimers(); await settle();
  assert.equal(late.style.content, 'url("blob:1")');
  late.currentSrc = 'https://h/new.gif';
  w.docEvents.load[0]({ target: late });
  assert.equal(late.style.content, '', 'the old frame does not cover the new picture');
  w.runTimers(); await settle();
  assert.equal(late.style.content, 'url("blob:2")');
  wakeNow(w);
  w.document.images = [g.picture('https://h/z.gif')];
  w.state.focus = false; w.winEvents.blur[0](); w.runTimers();
  wakeNow(w);
  await settle();
  assert.equal(w.document.images[0].style.content, '');
});

test('a picture its site does not let us read keeps moving; old frames are dropped', async () => {
  const w = world();
  const g = gallery(w);
  w.app._bazaarSetupBackgroundMode();
  const make = w.document.createElement;
  w.document.createElement = () => ({ ...make(), toBlob() { throw new Error('tainted'); } });
  const other = g.picture('https://elsewhere/a.gif');
  w.document.images = [other];
  await sleepNow(w);
  assert.equal(other.style.content, '');
  wakeNow(w);
  w.document.createElement = make;
  for (let i = 0; i < 70; i++) { w.document.images = [g.picture(`https://h/${i}.gif`)]; await sleepNow(w); wakeNow(w); }
  await settle();
  assert.equal(w.app._bzStills.size, 60);
  assert.equal(w.document.images[0].dataset.bzHeld, undefined);
  assert.equal(g.revoked.length, 10, 'the unreadable one had no frame to give back');
});

test('pictures that never move take no room, and one taken off the page is let go too', async () => {
  const w = world();
  const g = gallery(w);
  w.app._bazaarSetupBackgroundMode();
  const moving = g.picture('https://h/a.gif');
  w.document.images = [moving, ...Array.from({ length: 90 }, (_, i) => g.picture(`https://h/still-${i}.png`))];
  await sleepNow(w);
  for (let i = 0; i < 5; i++) await settle();
  assert.equal(moving.style.content, 'url("blob:1")');
  assert.equal(w.app._bzStills.size, 1);
  assert.equal(w.app._bzNoStill.size, 90);
  w.document.images = [];
  wakeNow(w);
  assert.equal(moving.style.content, '');
  assert.equal(w.app._bzHeldPictures.size, 0);
});

test('a browser that can pause pictures itself is left to do it', async () => {
  const w = world();
  const g = gallery(w);
  w.window.CSS = { supports: (p, v) => p === 'image-animation' && v === 'paused' };
  const img = g.picture('https://h/a.gif');
  w.document.images = [img];
  w.app._bazaarSetupBackgroundMode();
  await sleepNow(w);
  assert.equal(img.style.content, '');
  assert.match(read('public/js/modules/app-bazaar-background.js'), /html\.bz-asleep \{ image-animation: paused; \}/);
});
