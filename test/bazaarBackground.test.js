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
  return { app, window, document, classes, winEvents, docEvents, dispatched, timers, frames, state, runTimers, runFrames };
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
  assert.match(read('public/app.html'), /\/js\/theme\.js\?v=4\.29\.55-bazaar-\d+"/);
});
