'use strict';

// Bizarre Bazaar fork: a thread or forum post that opened at its end stays at
// its end while pictures and link cards load in (app-bazaar-thread-pages.js,
// _bazaarThreadHoldBottom).
//
//   node --test test/bazaarThreadHoldBottom.test.js

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

function world() {
  const listeners = {};
  const observers = [];
  const box = {
    scrollHeight: 1000, clientHeight: 400, _top: 600,
    get scrollTop() { return this._top; },
    set scrollTop(v) { this._top = Math.max(0, Math.min(v, this.scrollHeight - this.clientHeight)); (listeners.scroll || []).forEach((f) => f({})); },
    addEventListener(type, fn) { (listeners[type] ||= []).push(fn); },
  };
  class Observer { constructor(fn) { this.fn = fn; observers.push(this); } observe() {} }
  const ctx = vm.createContext({
    module: { exports: {} },
    document: { getElementById: (id) => (id === 'thread-messages' ? box : null) },
    MutationObserver: Observer, ResizeObserver: Observer,
    t: (k) => k,
  });
  vm.runInContext(read('public/js/modules/app-bazaar-thread-pages.js').replace(/^export default/m, 'module.exports ='), ctx);
  const app = Object.assign(Object.create(null), ctx.module.exports, { _activeThreadParent: 7, _bazaarThreadNewer: false });
  const fire = (type, e = {}) => (listeners[type] || []).forEach((f) => f(e));
  // Content grows below without the browser scrolling, as a loaded picture does.
  const grow = (px, how = 'load') => { box.scrollHeight += px; if (how === 'load') fire('load', {}); else observers.forEach((o) => o.fn([])); };
  const gap = () => box.scrollHeight - box.scrollTop - box.clientHeight;
  return { app, box, fire, grow, gap };
}

test('opened at its end, a thread stays there while pictures and cards load', () => {
  const w = world();
  w.app._bazaarThreadHoldBottom();
  w.grow(300);
  assert.equal(w.gap(), 0, 'a picture loaded');
  w.grow(120, 'mutation');
  assert.equal(w.gap(), 0, 'a link card was added');
});

test('scrolling up lets go; scrolling back to the end holds again', () => {
  const w = world();
  w.app._bazaarThreadHoldBottom();
  w.fire('wheel', { deltaY: -40 });
  w.grow(200);
  assert.equal(w.gap(), 200, 'the reader is left where they are');
  w.box.scrollTop = 0;
  w.grow(100);
  assert.equal(w.box.scrollTop, 0);
  w.box.scrollTop = w.box.scrollHeight; // back down
  w.grow(250);
  assert.equal(w.gap(), 0, 'held again');
});

test('a thread opened on an older reply, a blog post at its top, or another thread is not pulled down', () => {
  const jumped = world();
  jumped.box._top = 100;                       // a pin or mention was scrolled to
  jumped.app._bazaarThreadHoldBottom();
  jumped.grow(300);
  assert.equal(jumped.box.scrollTop, 100);

  const windowed = world();
  windowed.app._bazaarThreadNewer = true;      // replies newer than these are not drawn
  windowed.app._bazaarThreadHoldBottom();
  windowed.grow(300);
  assert.equal(windowed.gap(), 300);

  const switched = world();
  switched.app._bazaarThreadHoldBottom();
  switched.app._activeThreadParent = 8;        // closed, or another one opened
  switched.grow(300);
  assert.equal(switched.gap(), 300);
});

test('wired after every first page of a thread', () => {
  assert.match(read('public/js/modules/app-socket-events.js'),
    /this\._threadJumpToMention\?\.\(\);\s*this\._bazaarThreadHoldBottom\?\.\(\);/);
  const js = read('public/js/app.js');
  assert.match(js, /app-socket-events\.js\?v=4\.29\.30-bazaar-\d+'/);
  assert.match(js, /app-bazaar-thread-pages\.js\?v=bazaar-4'/);
});

test("Events' and Game Servers' + buttons are the same size", () => {
  const rule = 'margin-left:auto; padding:3px 9px; line-height:18px;';
  assert.ok(read('public/js/modules/app-bazaar-events.js').includes(`#bazaar-events-new { ${rule} }`));
  assert.ok(read('public/js/modules/app-bazaar-game-servers.js').includes(`#bazaar-game-servers-new { ${rule} }`));
  const js = read('public/js/app.js');
  assert.match(js, /app-bazaar-events\.js\?v=bazaar-3'/);
  assert.match(js, /app-bazaar-game-servers\.js\?v=bazaar-\d+'/);
});
