'use strict';

// Bizarre Bazaar fork: middle-click scrolling in the message lists is done
// by Haven, because Chromium's own stops when an embedded player slides
// under the pointer (app-bazaar-middle-scroll.js).
//
//   node --test test/bazaarMiddleScroll.test.js

const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const { pathToFileURL } = require('node:url');

const file = path.join(__dirname, '..', 'public', 'js', 'modules', 'app-bazaar-middle-scroll.js');
let Mod;
test.before(async () => { Mod = (await import(pathToFileURL(file).href)).default; });

function target() {
  const on = new Map();
  return {
    on,
    addEventListener: (t, f) => on.set(t, [...(on.get(t) || []), f]),
    removeEventListener: (t, f) => on.set(t, (on.get(t) || []).filter((g) => g !== f)),
    fire(t, e = {}) {
      const ev = { prevented: false, stopped: false, buttons: 0, preventDefault() { this.prevented = true; }, stopPropagation() { this.stopped = true; }, stopImmediatePropagation() { this.stopped = true; }, ...e };
      for (const f of [...(on.get(t) || [])]) f(ev);
      return ev;
    },
  };
}
const element = () => Object.assign(target(), { style: {}, className: '', gone: false, children: [], appendChild(c) { this.children.push(c); }, remove() { this.gone = true; } });

let frames, now, layers;
function setup({ id = 'messages', userAgent = 'Windows NT 10.0 Chrome/150.0', over = {} } = {}) {
  frames = []; now = 1000; layers = [];
  let top = 5000;
  const box = {
    id, isConnected: true, clientHeight: 800, scrollHeight: 9000, floor: 0,
    get scrollTop() { return top; },
    set scrollTop(v) { top = Math.max(this.floor, Math.min(this.scrollHeight - this.clientHeight, v)); },
  };
  global.window = target();
  global.document = Object.assign(target(), { createElement: element, head: element(), body: { appendChild: (e) => layers.push(e) } });
  global.getComputedStyle = (el) => ({ overflowX: 'visible', overflowY: 'visible', ...el.css });
  global.requestAnimationFrame = (f) => frames.push(f);
  Object.defineProperty(global, 'navigator', { configurable: true, value: { userAgent } });
  const app = Object.assign(Object.create(Mod), { currentChannel: 'aa', _activeThreadParent: 7, ...over });
  app._bazaarSetupMiddleScroll();
  // `on` is what the press lands on: '' for plain text.
  const press = (on = '', extra = {}) => {
    const el = { scrollHeight: 20, clientHeight: 20, scrollWidth: 90, clientWidth: 90, parentElement: box, ...extra };
    el.closest = (sel) => (sel.startsWith('#messages') ? box : on && sel.split(', ').includes(on) ? el : null);
    return document.fire('mousedown', { button: 1, buttons: 4, clientX: 300, clientY: 500, target: el });
  };
  const run = (n, ms = 10) => { for (let i = 0; i < n; i++) { now += ms; frames.splice(0).forEach((f) => f(now)); } };
  const move = (dy, buttons = 0) => window.fire('mousemove', { clientX: 300, clientY: 500 + dy, buttons });
  const click = () => { press(); window.fire('mouseup', { button: 1 }); };
  return { app, box, press, run, move, click, layer: () => layers[layers.length - 1] };
}
test.afterEach(() => { for (const k of ['window', 'document', 'getComputedStyle', 'requestAnimationFrame']) delete global[k]; });

test('a middle click, then the mouse moved up: scrolls up at the browser\'s speed', () => {
  const { app, box, click, move, run } = setup();
  click();
  run(1);
  move(-100);
  run(100); // one second
  const px = 5000 - box.scrollTop;
  assert.ok(px > 960 && px < 1030, `1005 px a second at 100 px away, got ${px}`);
  assert.ok(app._bzMiddleScroll);
});

test('close to where it was pressed nothing moves; slowly just outside it does', () => {
  const { box, click, move, run } = setup();
  click();
  move(-15);
  run(100);
  assert.equal(box.scrollTop, 5000);
  move(20);
  run(100);
  assert.ok(box.scrollTop > 5020 && box.scrollTop < 5035, `${box.scrollTop}`);
});

test('at the end of what is loaded it waits, and goes on when the next page is in', () => {
  const { app, box, click, move, run } = setup();
  click();
  move(-300);
  run(200);
  assert.equal(box.scrollTop, 0);
  run(300);
  assert.ok(app._bzMiddleScroll);
  box.scrollHeight += 3000;
  box.scrollTop = 3000; // the page went in above
  run(10);
  assert.ok(box.scrollTop < 2200, `${box.scrollTop}`);
});

test('after a freeze it goes on from where it was, without a leap', () => {
  const { box, click, move, run } = setup();
  click();
  run(1);
  move(-100);
  run(1, 5000);
  assert.ok(box.scrollTop >= 4899, `${box.scrollTop}`);
});

test('a layer takes the mouse, and the click that ends it goes no further', () => {
  const { app, click, move, run, box, layer } = setup();
  click();
  move(-100);
  run(10);
  assert.equal(layer().id, 'bz-middle-scroll');
  const e = layer().fire('mousedown', { button: 0 });
  assert.ok(e.prevented && e.stopped);
  assert.equal(app._bzMiddleScroll, null);
  assert.equal(layer().gone, false, 'stays until the click is over');
  const at = box.scrollTop;
  run(10);
  assert.equal(box.scrollTop, at);
  assert.ok(layer().fire('contextmenu').prevented);
});

test('held and dragged: letting go ends it, also outside the window', () => {
  for (const letGo of [(s) => window.fire('mouseup', { button: 1 }), (s) => s.move(-90, 0)]) {
    const s = setup();
    s.press();
    s.move(-80, 4);
    s.run(10);
    assert.ok(s.box.scrollTop < 5000);
    letGo(s);
    assert.equal(s.app._bzMiddleScroll, null);
    assert.equal(s.layer().gone, true);
  }
});

test('Escape and the wheel end it; other keys do not (push to talk)', () => {
  const { app, box, click, layer } = setup();
  click();
  const other = window.fire('keydown', { key: 'v' });
  assert.ok(app._bzMiddleScroll && !other.prevented && !other.stopped);
  const esc = window.fire('keydown', { key: 'Escape' });
  assert.ok(esc.stopped && !app._bzMiddleScroll, 'and Escape does not reach the thread');
  click();
  layer().fire('wheel', { deltaY: -120, deltaMode: 0 });
  assert.equal(app._bzMiddleScroll, null);
  assert.equal(box.scrollTop, 4880);
  assert.deepEqual([...window.on.values()].flat(), [], 'nothing keeps listening');
});

test('it ends with the channel, the thread or the list', () => {
  for (const change of [(s) => { s.app.currentChannel = 'bb'; }, (s) => { s.box.isConnected = false; }, (s) => { s.box.clientHeight = 0; }]) {
    const s = setup();
    s.click();
    change(s);
    s.run(1);
    assert.equal(s.app._bzMiddleScroll, null);
  }
  const s = setup({ id: 'thread-messages' });
  s.click();
  s.app._activeThreadParent = 8;
  s.run(1);
  assert.equal(s.app._bzMiddleScroll, null);
});

test('links, pictures, text fields and things that scroll by themselves keep their middle click', () => {
  const s = setup();
  for (const on of ['a[href]', 'img.chat-image', 'textarea']) assert.equal(s.press(on).prevented, false, on);
  assert.equal(s.press('', { scrollWidth: 400, css: { overflowX: 'auto' } }).prevented, false);
  assert.equal(s.press('', { scrollWidth: 400, css: { overflowX: 'hidden' } }).prevented, true);
});

test('a growing picture does not undo a step, and a thread lets go of its end', () => {
  const { app, box, click, move, run } = setup({ id: 'thread-messages', over: { _bzThreadHeld: true, _lazyMedia: { anchors: new Map() } } });
  app._lazyMedia.anchors.set(box, { top: 40 });
  click();
  run(1);
  move(-200);
  run(5);
  assert.equal(app._lazyMedia.anchors.get(box).top, 40 + (5000 - box.scrollTop));
  assert.ok(box.scrollTop < 5000);
  assert.equal(app._bzThreadHeld, false);
});

test('only where the browser itself scrolls on a middle click', () => {
  for (const userAgent of ['X11; Linux x86_64 Chrome/150.0', 'Windows NT 10.0 Firefox/150.0']) {
    assert.equal(setup({ userAgent }).press().prevented, false, userAgent);
  }
});
