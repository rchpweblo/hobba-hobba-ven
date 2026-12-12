'use strict';

// Bizarre Bazaar fork: dragging a left sidebar section by its name
// (public/js/modules/app-bazaar-section-drag.js).
//
//   node --test test/bazaarSectionDrag.test.js

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

// A tiny element tree: enough for closest/matches/children/insertBefore.
class El {
  constructor(tag, { cls = [], data = {}, id = '' } = {}) {
    this.tagName = tag.toUpperCase(); this.classes = new Set(cls); this.dataset = { ...data }; this.id = id;
    this.children = []; this.parentElement = null; this.style = {}; this.top = 0; this.height = 0; this.hidden = false;
    this.classList = { add: (c) => this.classes.add(c), remove: (c) => this.classes.delete(c), contains: (c) => this.classes.has(c) };
  }
  get offsetParent() { return this.hidden ? null : {}; }
  add(child) { child.parentElement?.children.splice(child.parentElement.children.indexOf(child), 1); child.parentElement = this; this.children.push(child); return child; }
  appendChild(c) { return this.add(c); }
  insertBefore(c, ref) { this.add(c); this.children.pop(); this.children.splice(this.children.indexOf(ref), 0, c); return c; }
  matches(sel) {
    return sel.split(',').map(s => s.trim()).some(s => {
      if (s.startsWith('.')) return this.classes.has(s.slice(1));
      return this.tagName === s.toUpperCase();
    });
  }
  closest(sel) {
    if (sel === '[data-mod-id]') { for (let n = this; n; n = n.parentElement) if (n.dataset && n.dataset.modId) return n; return null; }
    for (let n = this; n; n = n.parentElement) if (n.matches(sel)) return n;
    return null;
  }
  contains(el) { for (let n = el; n; n = n.parentElement) if (n === this) return true; return false; }
  querySelector(sel) { return sel === ':scope > .channel-section' ? (this.children.find(c => c.classes.has('channel-section')) || null) : null; }
  getBoundingClientRect() { return { top: this.top, bottom: this.top + this.height, height: this.height, left: 0, width: 240 }; }
  addEventListener(ev, fn) { (this.listeners ||= {})[ev] = fn; }
}

function page() {
  const box = new El('div', { id: 'sidebar-mod-container' });
  const section = (id, name, top, height) => {
    const s = box.add(new El('div', { cls: ['sidebar-section'], data: { modId: id } }));
    s.label = s.add(new El('h5', { cls: ['section-label'] }));
    s.label.add(new El('span', { cls: ['section-label-text'] })).text = name;
    s.button = s.label.add(new El('button'));
    s.top = top; s.height = height;
    return s;
  };
  const events = section('events', 'Events', 0, 40);
  const games = section('game-servers', 'Game Servers', 40, 60);
  const join = section('join', 'Join a Channel', 100, 50);
  const create = section('create', 'Create Channel', 150, 0);
  create.hidden = true; // Haven's own form, hidden in the fork
  const split = box.add(new El('div', { cls: ['sidebar-split'], data: { modId: 'channels' } }));
  split.top = 150; split.height = 400;
  const pane = split.add(new El('div', { cls: ['sidebar-section', 'channel-section'] }));
  split.label = pane.add(new El('h5', { cls: ['section-label'] }));
  const dm = split.add(new El('div', { cls: ['sidebar-section', 'dm-section-pane'] }));
  const dmLabel = dm.add(new El('h5', { cls: ['section-label'] }));
  return { box, events, games, join, create, split, dmLabel };
}

function load(dom) {
  const listeners = {};
  const stored = {};
  const body = new El('body');
  const document = {
    body, head: { appendChild() {} },
    getElementById: (id) => (id === 'sidebar-mod-container' ? dom.box : body.children.find(c => c.id === id) || null),
    createElement: (tag) => new El(tag),
    addEventListener: (ev, fn) => { (listeners[ev] ||= []).push(fn); },
    removeEventListener: (ev, fn) => { listeners[ev] = (listeners[ev] || []).filter(f => f !== fn); },
  };
  const context = vm.createContext({ module: { exports: {} }, document, setTimeout: (fn) => fn(), JSON, Math,
    localStorage: { setItem: (k, v) => { stored[k] = v; } } });
  vm.runInContext(read('public/js/modules/app-bazaar-section-drag.js').replace(/^export default/m, 'module.exports ='), context);
  const app = Object.assign(Object.create(null), context.module.exports);
  const saved = [];
  app.modMode = { _cacheSections() {}, _saveLayout() { saved.push(dom.box.children.map(c => c.dataset.modId).join(',')); } };
  app._bzSetupSectionDrag();
  const fire = (ev, data) => (listeners[ev] || []).slice().forEach(fn => fn({ preventDefault() {}, stopPropagation() {}, type: ev, ...data }));
  return { app, listeners, fire, saved, body, stored };
}

const order = (dom) => dom.box.children.map(c => c.dataset.modId).join(',');

test('only a section heading is a handle, not its buttons or the DM heading', () => {
  const dom = page();
  const { app } = load(dom);
  assert.equal(app._bzSectionFor(dom.events.label.children[0], dom.box), dom.events, 'the name');
  assert.equal(app._bzSectionFor(dom.events.label, dom.box), dom.events);
  assert.equal(app._bzSectionFor(dom.events.button, dom.box), null, 'the + button');
  assert.equal(app._bzSectionFor(dom.split.label, dom.box), dom.split, 'Channels');
  assert.equal(app._bzSectionFor(dom.dmLabel, dom.box), null, 'Direct Messages is not a section of its own');
});

test('the drop line sits on the border the section will land on', () => {
  const dom = page();
  const { app } = load(dom);
  // Events dragged down past the middle of Join: lands before Channels.
  let d = app._bzSectionDropAt(dom.box, dom.events, 130);
  assert.equal(d.before, dom.split);
  assert.equal(d.y, 150);
  // Over its own place: no line, nothing moves.
  assert.equal(app._bzSectionDropAt(dom.box, dom.events, 45), null);
  // Channels dragged to the very top.
  d = app._bzSectionDropAt(dom.box, dom.split, 5);
  assert.equal(d.before, dom.events);
  assert.equal(d.y, 0);
  // Join dragged below everything: the end, under Channels.
  d = app._bzSectionDropAt(dom.box, dom.join, 600);
  assert.equal(d.before, null);
  assert.equal(d.y, 550);
});

test('drag a heading: it moves, the order is saved, and the click does not fold it', () => {
  const dom = page();
  const { fire, saved, listeners, body } = load(dom);
  dom.box.listeners.pointerdown({ button: 0, clientY: 20, target: dom.events.label });
  fire('pointermove', { clientY: 22 });
  assert.ok(!dom.events.classes.has('bz-sec-dragging'), 'a small wobble is still a click');
  fire('pointermove', { clientY: 130 });
  assert.ok(dom.events.classes.has('bz-sec-dragging'));
  const line = body.children.find(c => c.id === 'bz-sec-drop-line');
  assert.equal(line.style.display, 'block');
  assert.equal(line.style.top, '149px');
  fire('pointerup', { clientY: 130 });
  assert.equal(order(dom), 'game-servers,join,create,events,channels');
  assert.deepEqual(saved, ['game-servers,join,create,events,channels'], 'kept as Haven keeps its layout');
  assert.equal(line.style.display, 'none');
  assert.ok(!dom.events.classes.has('bz-sec-dragging'));
  assert.equal((listeners.pointermove || []).length, 0, 'listeners removed');
});

test('a plain click on a heading moves nothing', () => {
  const dom = page();
  const { fire, saved } = load(dom);
  dom.box.listeners.pointerdown({ button: 0, clientY: 20, target: dom.games.label });
  fire('pointerup', { clientY: 21 });
  assert.equal(order(dom), 'events,game-servers,join,create,channels');
  assert.equal(saved.length, 0);
});

test('the module is wired in after Haven\'s layout mode', () => {
  const js = read('public/js/app.js');
  assert.match(js, /import BazaarSectionDragMethods from '\.\/modules\/app-bazaar-section-drag\.js\?v=bazaar-\d+'/);
  assert.match(js, /\n  BazaarSectionDragMethods,\n/);
  assert.ok(js.indexOf('this.modMode?.init();') < js.indexOf('this._bzSetupSectionDrag();'));
  const html = read('public/app.html');
  for (const id of ['events', 'game-servers', 'join', 'channels']) assert.match(html, new RegExp(`data-mod-id="${id}"`));
});
