'use strict';

// Bizarre Bazaar fork: dragging a sidebar section by its name, within a
// sidebar or across to the other one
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

// A tiny element tree: enough for closest/children/insertBefore/contains.
class El {
  constructor(tag, { cls = [], data = {}, id = '' } = {}) {
    this.tagName = tag.toUpperCase(); this.classes = new Set(cls); this.dataset = { ...data }; this.id = id;
    this.children = []; this.parentElement = null; this.style = {}; this.top = 0; this.height = 0; this.hidden = false;
    this.left = 0; this.width = 240;
    this.classList = { add: (c) => this.classes.add(c), remove: (c) => this.classes.delete(c), contains: (c) => this.classes.has(c) };
  }
  get offsetParent() { return this.hidden ? null : {}; }
  add(child) { child.parentElement?.children.splice(child.parentElement.children.indexOf(child), 1); child.parentElement = this; this.children.push(child); return child; }
  appendChild(c) { return this.add(c); }
  insertBefore(c, ref) { this.add(c); this.children.pop(); this.children.splice(this.children.indexOf(ref), 0, c); return c; }
  matches(sel) {
    return sel.split(',').map(s => s.trim()).some(s => (s.startsWith('.') ? this.classes.has(s.slice(1)) : this.tagName === s.toUpperCase()));
  }
  closest(sel) {
    if (sel === '[data-bz-sec]') { for (let n = this; n; n = n.parentElement) if (n.dataset && n.dataset.bzSec) return n; return null; }
    for (let n = this; n; n = n.parentElement) if (n.matches(sel)) return n;
    return null;
  }
  contains(el) { for (let n = el; n; n = n.parentElement) if (n === this) return true; return false; }
  getBoundingClientRect() { return { top: this.top, bottom: this.top + this.height, height: this.height, left: this.left, width: this.width }; }
  addEventListener(ev, fn) { (this.listeners ||= {})[ev] = fn; }
}

function page() {
  const ids = {};
  const reg = (el) => { if (el.id) ids[el.id] = el; return el; };
  const box = reg(new El('div', { id: 'sidebar-mod-container' }));
  box.top = 0; box.height = 600;
  const mobile = box.add(new El('div', { cls: ['sidebar-section', 'mobile-servers-section'] }));
  mobile.hidden = true; // no data-mod-id: never moves
  const section = (id, top, height) => {
    const s = box.add(new El('div', { cls: ['sidebar-section'], data: { modId: id } }));
    s.label = s.add(new El('h5', { cls: ['section-label'] }));
    s.name = s.label.add(new El('span', { cls: ['section-label-text'] }));
    s.button = s.label.add(new El('button'));
    s.top = top; s.height = height;
    return s;
  };
  const events = section('events', 0, 40);
  const games = section('game-servers', 40, 60);
  const join = section('join', 100, 50);
  const create = section('create', 150, 0);
  create.hidden = true; // Haven's own form, hidden in the fork
  const split = box.add(new El('div', { cls: ['sidebar-split'], data: { modId: 'channels' } }));
  split.top = 150; split.height = 400;
  const pane = split.add(new El('div', { cls: ['sidebar-section', 'channel-section'] }));
  split.label = pane.add(new El('h5', { cls: ['section-label'] }));
  const dm = split.add(new El('div', { cls: ['sidebar-section', 'dm-section-pane'] }));
  const dmLabel = dm.add(new El('h5', { cls: ['section-label'] }));

  const right = reg(new El('aside', { id: 'right-sidebar' }));
  right.left = 1000; right.width = 260; right.top = 0; right.height = 700;
  right.add(new El('div', { cls: ['right-sidebar-resize-handle'] }));
  const search = reg(right.add(new El('div', { id: 'search-panel' })));
  search.hidden = true;
  const voice = reg(right.add(new El('div', { id: 'right-sidebar-voice' })));
  voice.top = 0; voice.height = 200;
  const vPanel = voice.add(new El('div', { cls: ['panel'] }));
  voice.header = vPanel.add(new El('div', { cls: ['voice-panel-header'] }));
  voice.title = voice.header.add(new El('h5', { cls: ['panel-title'] }));
  voice.mute = voice.header.add(new El('button'));
  const members = reg(right.add(new El('div', { id: 'right-sidebar-users' })));
  members.top = 200; members.height = 400;
  const mPanel = members.add(new El('div', { cls: ['panel'] }));
  members.title = mPanel.add(new El('h5', { cls: ['panel-title'] }));
  members.list = mPanel.add(new El('div', { id: 'online-users' }));
  members.tab = members.add(new El('button', { cls: ['bz-members-tab'] }));
  const invite = reg(right.add(new El('div', { id: 'sidebar-invite-panel', cls: ['panel'] })));
  invite.hidden = true;
  const vControls = reg(right.add(new El('div', { id: 'voice-panel' })));
  vControls.hidden = true;
  const settings = right.add(new El('div', { cls: ['panel', 'sidebar-settings-panel'] }));
  settings.top = 650; settings.height = 50;
  return { ids, box, events, games, join, create, split, dmLabel, right, voice, members, invite, settings };
}

const order = (dom) => [dom.box, dom.right].map(d => d.children.filter(c => c.dataset.bzSec).map(c => c.dataset.bzSec).join(',')).join(' | ');
const KEY = 'haven_bz_sidebar_sections';

function load(dom, { stored = {}, narrow = false, state = { braid: false } } = {}) {
  const listeners = {};
  const body = new El('body');
  const document = {
    body, head: { appendChild() {} },
    documentElement: { getAttribute: (a) => (a === 'data-braid-layout' && state.braid ? '1' : null) },
    getElementById: (id) => dom.ids[id] || body.children.find(c => c.id === id) || null,
    createElement: (tag) => new El(tag),
    addEventListener: (ev, fn) => { (listeners[ev] ||= []).push(fn); },
    removeEventListener: (ev, fn) => { listeners[ev] = (listeners[ev] || []).filter(f => f !== fn); },
  };
  const localStorage = {
    getItem: (k) => (k in stored ? stored[k] : null),
    setItem: (k, v) => { stored[k] = String(v); },
    removeItem: (k) => { delete stored[k]; },
  };
  const window = { matchMedia: () => ({ matches: narrow, addEventListener() {} }) };
  const context = vm.createContext({ module: { exports: {} }, document, window, setTimeout: (fn) => fn(), JSON, Math, localStorage });
  vm.runInContext(read('public/js/modules/app-bazaar-section-drag.js').replace(/^export default/m, 'module.exports ='), context);
  const app = Object.assign(Object.create(null), context.module.exports);
  const saved = [];
  const resets = [];
  app.modMode = {
    _cacheSections() {},
    _saveLayout() { saved.push(dom.box.children.filter(c => c.dataset.modId).map(c => c.dataset.modId).join(',')); },
    resetLayout() { resets.push(order(dom)); },
  };
  app._bzSetupSectionDrag();
  const fire = (ev, data) => (listeners[ev] || []).slice().forEach(fn => fn({ preventDefault() {}, stopPropagation() {}, type: ev, ...data }));
  return { app, listeners, fire, saved, body, stored, resets };
}

test('a section heading is a handle on either side, not its buttons or the DM heading', () => {
  const dom = page();
  const { app } = load(dom);
  assert.equal(app._bzSectionFor(dom.events.name), dom.events, 'the name');
  assert.equal(app._bzSectionFor(dom.events.label), dom.events);
  assert.equal(app._bzSectionFor(dom.events.button), null, 'the + button');
  assert.equal(app._bzSectionFor(dom.split.label), dom.split, 'Channels');
  assert.equal(app._bzSectionFor(dom.dmLabel), null, 'Direct Messages is not a section of its own');
  assert.equal(app._bzSectionFor(dom.voice.title), dom.voice, 'Voice Channels');
  assert.equal(app._bzSectionFor(dom.voice.mute), null, 'mute in the voice heading');
  assert.equal(app._bzSectionFor(dom.members.title), dom.members, 'Members');
  assert.equal(app._bzSectionFor(dom.members.tab), null, 'the fold tab');
  assert.equal(app._bzSectionFor(dom.members.list), null, 'the member list itself');
});

test('the drop line sits on the border the section will land on, in the side under the pointer', () => {
  const dom = page();
  const { app } = load(dom);
  // Events dragged down past the middle of Join: lands before Channels.
  let d = app._bzSectionDropAt(dom.events, 100, 130);
  assert.equal(d.side, 'left'); assert.equal(d.before, dom.split); assert.equal(d.y, 150);
  // Over its own place: nothing moves.
  assert.equal(app._bzSectionDropAt(dom.events, 100, 45), null);
  // Events over the right sidebar: between Voice and Members, or under Members.
  d = app._bzSectionDropAt(dom.events, 1100, 150);
  assert.equal(d.side, 'right'); assert.equal(d.before, dom.members); assert.equal(d.y, 200);
  d = app._bzSectionDropAt(dom.events, 1100, 650);
  assert.equal(d.before, null); assert.equal(d.y, 600, 'under Members');
  // The chat column between them: the nearer sidebar.
  assert.equal(app._bzSectionDropAt(dom.voice, 300, 5).side, 'left');
  assert.equal(app._bzSectionDropAt(dom.events, 900, 5).side, 'right');
});

test('drag Events to the right sidebar: it lands above the pinned panels and the layout is kept', () => {
  const dom = page();
  const { fire, stored, saved, body } = load(dom);
  dom.box.listeners.pointerdown({ button: 0, clientX: 100, clientY: 20, target: dom.events.name });
  fire('pointermove', { clientX: 1100, clientY: 650 });
  assert.ok(dom.events.classes.has('bz-sec-dragging'));
  const line = body.children.find(c => c.id === 'bz-sec-drop-line');
  assert.equal(line.style.display, 'block');
  assert.equal(line.style.left, '1006px', 'across the right sidebar');
  assert.equal(line.style.top, '599px');
  fire('pointerup', { clientX: 1100, clientY: 650 });
  assert.equal(order(dom), 'game-servers,join,create,channels | voice,members,events');
  assert.ok(dom.right.children.indexOf(dom.events) < dom.right.children.indexOf(dom.invite), 'above Invite / Settings');
  assert.deepEqual(JSON.parse(stored[KEY]), { left: ['game-servers', 'join', 'create', 'channels'], right: ['voice', 'members', 'events'] });
  assert.deepEqual(saved, ['game-servers,join,create,channels'], "Haven's left order kept too");
  assert.ok(!dom.events.classes.has('bz-sec-dragging'));
  assert.equal(line.style.display, 'none');
});

test('drag Members to the top of the left sidebar, then empty the right one', () => {
  const dom = page();
  const { app, fire } = load(dom);
  dom.right.listeners.pointerdown({ button: 0, clientX: 1100, clientY: 210, target: dom.members.title });
  fire('pointermove', { clientX: 100, clientY: 5 });
  fire('pointerup', { clientX: 100, clientY: 5 });
  assert.equal(order(dom), 'members,events,game-servers,join,create,channels | voice');
  // Voice too: an empty right side still takes a drop, above Settings.
  dom.members.top = -100; // now on the left, above the rest
  const d = app._bzSectionDropAt(dom.voice, 100, -150);
  assert.equal(d.before, dom.members);
  app._bzSectionMove(dom.voice, d.side, d.before);
  assert.equal(order(dom), 'voice,members,events,game-servers,join,create,channels | ');
  const back = app._bzSectionDropAt(dom.voice, 1100, 300);
  assert.equal(back.side, 'right'); assert.equal(back.before, null); assert.equal(back.y, 650, 'above Settings');
});

test('a plain click on a heading moves nothing', () => {
  const dom = page();
  const { fire, saved, stored } = load(dom);
  dom.box.listeners.pointerdown({ button: 0, clientX: 100, clientY: 20, target: dom.games.label });
  fire('pointermove', { clientX: 102, clientY: 22 });
  fire('pointerup', { clientX: 102, clientY: 22 });
  assert.equal(order(dom), 'events,game-servers,join,create,channels | voice,members');
  assert.equal(saved.length, 0);
  assert.equal(stored[KEY], undefined);
});

test('the saved layout comes back on load; narrow screens keep each section on its own side', () => {
  const layout = JSON.stringify({ left: ['members', 'channels', 'events'], right: ['join', 'voice', 'game-servers', 'gone'] });
  let dom = page();
  load(dom, { stored: { [KEY]: layout } });
  assert.equal(order(dom), 'create,members,channels,events | join,voice,game-servers');
  dom = page();
  load(dom, { stored: { [KEY]: layout }, narrow: true });
  assert.equal(order(dom), 'create,channels,events,join,game-servers | members,voice');
  // And no dragging there.
  dom = page();
  const { listeners } = load(dom, { narrow: true });
  dom.box.listeners.pointerdown({ button: 0, clientX: 100, clientY: 20, target: dom.events.name });
  assert.equal((listeners.pointermove || []).length, 0);
});

test("Haven's layout reset puts every section back on its own side", () => {
  const dom = page();
  const { app, stored, resets } = load(dom, { stored: { [KEY]: JSON.stringify({ left: ['voice', 'channels'], right: ['events', 'members'] }) } });
  assert.equal(order(dom), 'game-servers,join,create,voice,channels | events,members');
  app.modMode.resetLayout();
  assert.equal(stored[KEY], undefined);
  assert.deepEqual(resets, ['game-servers,join,create,channels,events | voice,members'], 'Haven then orders the left side');
});

test('the module is wired in after Haven\'s layout mode, and the moved sections keep their styles', () => {
  const js = read('public/js/app.js');
  assert.match(js, /import BazaarSectionDragMethods from '\.\/modules\/app-bazaar-section-drag\.js\?v=bazaar-\d+'/);
  assert.match(js, /\n  BazaarSectionDragMethods,\n/);
  assert.ok(js.indexOf('this.modMode?.init();') < js.indexOf('this._bzSetupSectionDrag();'));
  const html = read('public/app.html');
  for (const id of ['events', 'game-servers', 'join', 'channels']) assert.match(html, new RegExp(`data-mod-id="${id}"`));
  for (const id of ['right-sidebar-voice', 'right-sidebar-users', 'sidebar-invite-panel']) assert.match(html, new RegExp(`id="${id}"`));
  // The tighter left padding applies on the right too.
  const menus = read('public/js/modules/app-bazaar-sidebar-menus.js');
  assert.match(menus, /\.sidebar \.sidebar-section, #right-sidebar > \.sidebar-section \{ padding: 0\.4rem 0\.75rem; \}/);
  assert.match(menus, /#right-sidebar > \.sidebar-split \.channel-section \{ padding/);
});

test('Braid Layout shares the arrangement: sections moved left stay in view there', () => {
  const layout = { left: ['voice', 'members', 'channels'], right: ['events'] };
  const dom = page();
  const state = { braid: true };
  const { fire, stored, saved } = load(dom, { stored: { [KEY]: JSON.stringify(layout) }, state });
  assert.equal(order(dom), 'game-servers,join,create,voice,members,channels | events');
  // Braid's People panel open: drag Events back into Braid's sidebar.
  dom.events.top = 10; dom.events.height = 30;
  dom.right.listeners.pointerdown({ button: 0, clientX: 1100, clientY: 20, target: dom.events.name });
  fire('pointermove', { clientX: 100, clientY: 5 });
  fire('pointerup', { clientX: 100, clientY: 5 });
  assert.equal(order(dom), 'events,game-servers,join,create,voice,members,channels | ');
  assert.deepEqual(JSON.parse(stored[KEY]), { left: ['events', 'game-servers', 'join', 'create', 'voice', 'members', 'channels'], right: [] });
  assert.equal(saved.length, 1);
});

test('Braid brings Voice Channels over by itself, without saving it there', () => {
  const dom = page();
  const state = { braid: true };
  const { app, stored } = load(dom, { state });
  assert.equal(order(dom), 'events,game-servers,join,create,channels,voice | members', 'bottom of Braid\'s sidebar');
  // Moving something else saves Voice Channels at its place on the right.
  app._bzSectionMove(dom.events, 'left', dom.join);
  assert.equal(order(dom), 'game-servers,events,join,create,channels,voice | members');
  assert.deepEqual(JSON.parse(stored[KEY]), { left: ['game-servers', 'events', 'join', 'create', 'channels'], right: ['voice', 'members'] });
  // Braid off: back on top of the right sidebar.
  state.braid = false;
  app._bzBraidVoice();
  assert.equal(order(dom), 'game-servers,events,join,create,channels | voice,members');
  // On again, then dragged by hand: that place is saved.
  state.braid = true;
  app._bzBraidVoice();
  app._bzSectionMove(dom.voice, 'left', dom.events);
  assert.equal(order(dom), 'game-servers,voice,events,join,create,channels | members');
  assert.deepEqual(JSON.parse(stored[KEY]).left, ['game-servers', 'voice', 'events', 'join', 'create', 'channels']);
  state.braid = false;
  app._bzBraidVoice();
  assert.equal(order(dom), 'game-servers,voice,events,join,create,channels | members', 'stays where it was put');
});

test('Voice Channels already on the left stays put when Braid turns on', () => {
  const dom = page();
  const state = { braid: false };
  const { app } = load(dom, { stored: { [KEY]: JSON.stringify({ left: ['voice', 'events'], right: ['members'] }) }, state });
  assert.equal(order(dom), 'game-servers,join,create,channels,voice,events | members');
  state.braid = true;
  app._bzBraidVoice();
  assert.equal(order(dom), 'game-servers,join,create,channels,voice,events | members');
});

test("the layout reset also clears release 60's separate Braid arrangement", () => {
  const dom = page();
  const { app, stored } = load(dom, { stored: { [KEY]: JSON.stringify({ left: ['voice'], right: [] }), [`${KEY}_braid`]: '{}' } });
  app.modMode.resetLayout();
  assert.equal(stored[KEY], undefined);
  assert.equal(stored[`${KEY}_braid`], undefined);
});

test('every section after the first has a top line, so the one under Channels gets one', () => {
  const src = read('public/js/modules/app-bazaar-section-drag.js');
  assert.match(src, /html:not\(\[data-braid-layout="1"\]\) \[data-bz-sec\] ~ \[data-bz-sec\] \{ border-top: 1px solid var\(--border\); margin-top: -1px; \}/);
});
