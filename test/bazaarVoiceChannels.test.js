'use strict';

// Bizarre Bazaar fork: the Voice Channels list in the right sidebar
// (public/js/modules/app-bazaar-voice-channels.js), the channel list drawn
// once per list (app-channels.js), dragging in both lists
// (app-channel-unread.js, app-channel-personal-order.js), and profile
// pictures by the people in voice.
//
//   node --test test/bazaarVoiceChannels.test.js

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

function load(file, globals) {
  const ctx = vm.createContext({ module: { exports: {} }, ...globals });
  vm.runInContext(read(file).replace(/^export default/m, 'module.exports ='), ctx);
  return Object.assign(Object.create(null), ctx.module.exports);
}

// A small stand-in page: elements with children, ids, classes and attributes.
function dom() {
  const byId = new Map();
  const matches = (n, sel) => {
    if (sel.startsWith('#')) return n.id === sel.slice(1);
    if (sel.startsWith('.')) return n.classList.contains(sel.slice(1));
    const m = /^\[([\w-]+)="([^"]*)"\]$/.exec(sel);
    return !!m && n.attrs[m[1]] === m[2];
  };
  const walk = (n, sel, out) => { for (const c of n.children) { if (c.nodeType !== 1) continue; if (matches(c, sel)) out.push(c); walk(c, sel, out); } return out; };
  const el = (tag, id) => {
    const e = {
      nodeType: 1, tagName: tag.toUpperCase(), id: id || '', style: {}, dataset: {}, children: [], attrs: {}, events: {},
      textContent: '', title: '', parent: null,
      classList: {
        set: new Set(),
        add(...c) { c.forEach(x => this.set.add(x)); }, remove(c) { this.set.delete(c); }, contains(c) { return this.set.has(c); },
        toggle(c, on = !this.set.has(c)) { if (on) this.set.add(c); else this.set.delete(c); return on; },
      },
      set className(v) { this.classList.set = new Set(String(v).split(/\s+/).filter(Boolean)); },
      get className() { return [...this.classList.set].join(' '); },
      get firstChild() { return this.children[0] || null; },
      get childNodes() { return this.children; },
      remove() { if (this.parent) this.parent.children.splice(this.parent.children.indexOf(this), 1); this.parent = null; },
      replaceWith(n) { const p = this.parent; p.children[p.children.indexOf(this)] = n; n.parent = p; },
      addEventListener(type, fn) { (this.events[type] ||= []).push(fn); },
      dispatchEvent(ev) { for (const fn of this.events[ev.type] || []) fn(ev); },
      appendChild(c) { return this.insertBefore(c, null); },
      insertBefore(c, ref) {
        c.parent = this;
        const i = ref ? this.children.indexOf(ref) : -1;
        if (i < 0) this.children.push(c); else this.children.splice(i, 0, c);
        if (c.id) byId.set(c.id, c);
        return c;
      },
      setAttribute(k, v) { this.attrs[k] = String(v); },
      removeAttribute(k) { delete this.attrs[k]; },
      querySelector(sel) { return walk(this, sel, [])[0] || null; },
      querySelectorAll(sel) { return walk(this, sel, []); },
    };
    if (id) byId.set(id, e);
    return e;
  };
  const body = el('body');
  const head = el('head');
  const document = {
    head, body,
    getElementById: (id) => byId.get(id) || null,
    createElement: (tag) => el(tag),
    querySelectorAll: (sel) => walk(body, sel, []),
  };
  // A bare text node, as Haven writes a voice user's name.
  const text = (s) => ({
    nodeType: 3, textContent: s, parent: null,
    replaceWith(n) { const p = this.parent; p.children[p.children.indexOf(this)] = n; n.parent = p; },
  });
  return { el, text, document, body, head };
}

// The right sidebar's Voice section as app.html has it.
function voicePage() {
  const d = dom();
  const { el, body } = d;
  const left = body.appendChild(el('div', 'channel-list'));
  const section = body.appendChild(el('div', 'right-sidebar-voice'));
  const panel = section.appendChild(el('div'));
  panel.className = 'panel';
  const header = panel.appendChild(el('div'));
  const h5 = header.appendChild(el('h5'));
  const title = h5.appendChild(el('span'));
  title.setAttribute('data-i18n', 'right_sidebar.voice_title');
  title.textContent = 'Voice';
  const actions = header.appendChild(el('div'));
  actions.className = 'voice-header-actions';
  const mute = actions.appendChild(el('button', 'voice-mute-btn-header'));
  panel.appendChild(el('button', 'voice-join-mobile'));
  const users = panel.appendChild(el('div', 'voice-users'));
  const hide = body.appendChild(el('input', 'hide-voice-panel'));
  const timers = [];
  const app = load('public/js/modules/app-bazaar-voice-channels.js', {
    document: d.document, t: (k) => k, setTimeout: (fn) => { timers.push(fn); return 0; },
  });
  const flush = () => { while (timers.length) timers.shift()(); };
  return { ...d, app, left, section, panel, title, actions, mute, users, hide, flush };
}

test('the Voice section becomes Voice Channels, with its own list and a +', () => {
  const p = voicePage();
  const opened = [];
  p.app._bzOpenCreateChannel = (opts) => opened.push(opts);
  let renders = 0;
  p.app._renderChannels = () => { renders += 1; };
  p.app._bzSetupVoiceChannels();
  p.app._bzSetupVoiceChannels();
  assert.equal(p.head.children.length, 1, 'set up once');
  assert.ok(p.section.classList.contains('bz-vc'));
  assert.equal(p.title.attrs['data-i18n'], undefined, "Haven's translation pass would put \"Voice\" back");
  p.app._bzSplitVoiceChannels([], p.left);
  assert.equal(p.title.textContent, 'Voice Channels');
  assert.ok(p.section.classList.contains('bz-vc-on'));

  const plus = p.document.getElementById('bz-vc-new');
  assert.equal(p.actions.children[0], plus, 'the + is first in the header buttons, before mute');
  let stopped = false;
  plus.dispatchEvent({ type: 'click', stopPropagation() { stopped = true; } });
  assert.ok(stopped);
  assert.deepEqual(JSON.parse(JSON.stringify(opened)), [{ voice: true }], 'it opens the voice channel form');

  const list = p.document.getElementById('bz-voice-channel-list');
  const empty = p.document.getElementById('bz-vc-empty');
  const kids = p.panel.children;
  assert.equal(kids.indexOf(list) + 1, kids.indexOf(empty));
  assert.equal(kids.indexOf(empty) + 1, kids.indexOf(p.users), 'the list goes where the voice users were');
  assert.ok(list.classList.contains('channel-list'), "styled like Haven's own channel list");
  assert.deepEqual([...p.app._bzChannelLists()], [p.left, list], 'both lists, in page order');

  // Hiding the section draws the channels again (voice ones back on the left).
  p.hide.dispatchEvent({ type: 'change' });
  p.flush();
  assert.equal(renders, 1);

  const css = p.head.children[0].textContent;
  assert.match(css, /#right-sidebar-voice\.bz-vc-on \{[^}]*max-height: 50%/, 'at most half the sidebar');
  assert.match(css, /#bz-voice-channel-list \{[^}]*overflow-y: auto/, 'the list scrolls inside');
  assert.match(css, /#right-sidebar-voice\.bz-vc-on #voice-users \{ display: none; \}/);
  assert.match(css, /#right-sidebar-voice:not\(\.bz-vc-on\) #bz-voice-channel-list/, 'off: the list is not shown');
  assert.match(css, /body:has\(#admin-controls\[style\*="block"\]\) #right-sidebar-voice\.bz-vc-on #bz-vc-new \{ display: inline-block; \}/, 'the + only for those who may create channels');

  // A channel's ... button opens its menu, as on the left.
  const menus = [];
  p.app._openChannelCtxMenu = (code, btn) => menus.push([code, btn]);
  const more = { closest: (sel) => (sel === '.channel-item' ? { dataset: { code: 'vc1' } } : null) };
  let stoppedMore = false;
  list.dispatchEvent({ type: 'click', target: { closest: (sel) => (sel === '.channel-more-btn' ? more : null) }, stopPropagation() { stoppedMore = true; } });
  assert.equal(menus.length, 1);
  assert.equal(menus[0][0], 'vc1');
  assert.equal(menus[0][1], more);
  assert.ok(stoppedMore);
  list.dispatchEvent({ type: 'click', target: { closest: () => null }, stopPropagation() { throw new Error('not for other clicks'); } });

});

test('channels with voice on go to the right; sub-channels follow their parent', () => {
  const p = voicePage();
  p.app._bzSetupVoiceChannels();
  const list = p.document.getElementById('bz-voice-channel-list');
  const empty = p.document.getElementById('bz-vc-empty');
  const chans = [
    { code: 'text', voice_enabled: 0 },
    { code: 'both', voice_enabled: 1 },
    { code: 'old', voice_enabled: false },
    { code: 'unset' },                      // the column's default is on
  ];
  const split = p.app._bzSplitVoiceChannels(chans, p.left);
  assert.equal(split.length, 2);
  assert.equal(split[0][0], p.left);
  assert.deepEqual(split[0][1].map(c => c.code), ['text', 'old']);
  assert.equal(split[1][0], list);
  assert.deepEqual(split[1][1].map(c => c.code), ['both', 'unset']);
  assert.equal(empty.style.display, 'none');

  const onlyText = p.app._bzSplitVoiceChannels([chans[0]], p.left);
  assert.equal(onlyText[1][1].length, 0);
  assert.equal(empty.style.display, '', 'says there are none yet');

  // A narrow window (the right sidebar is a drawer): the left list, and Haven's Voice section.
  p.app._bzNarrow = { matches: true };
  const narrow = p.app._bzSplitVoiceChannels(chans, p.left);
  assert.equal(narrow.length, 1);
  assert.equal(narrow[0][1], chans);
  assert.equal(p.section.classList.contains('bz-vc-on'), false);
  assert.equal(p.title.textContent, 'Voice', "Haven's own heading");
  p.app._bzNarrow = { matches: false };
  p.app._bzSplitVoiceChannels(chans, p.left);
  assert.equal(p.title.textContent, 'Voice Channels');

  // Hide Voice Panel on: everything stays on the left.
  p.section.style.display = 'none';
  const hidden = p.app._bzSplitVoiceChannels(chans, p.left);
  assert.equal(hidden.length, 1);
  assert.equal(hidden[0][0], p.left);
  assert.equal(hidden[0][1], chans);
  assert.equal(empty.style.display, 'none');
});

test('people in voice show their profile picture, once', () => {
  const p = voicePage();
  const row = (id, name) => {
    const r = p.el('div');
    r.className = 'channel-voice-user';
    r.dataset.userId = String(id);
    r.dataset.username = name;
    r.appendChild(p.el('span')).className = 'cvu-mic';
    r.appendChild(p.text(name));
    p.body.appendChild(r);
    return r;
  };
  const ann = row(1, 'Ann');
  const bob = row(2, 'bob');
  const cy = row(3, 'cy');
  // In a voice channel you are not viewing: not in the online list, but the
  // voice list carries the picture (server: voiceAvatars).
  const dee = row(4, 'Dee');
  p.app.voiceChannelUsers = { aaaa0001: [{ id: 4, username: 'Dee', avatar: '/uploads/dee.png' }] };
  p.app._lastOnlineUsers = [{ id: 1, username: 'Ann', avatar: '/uploads/ann.png' }, { id: 3, username: 'cy' }];
  p.app.user = { id: 2, username: 'bob', avatar: '/uploads/bob.png' };   // yourself, from your own account
  p.app._getUserColor = () => 'rgb(1, 2, 3)';
  p.app._streamInfo = [{ sharerId: 1, viewers: [] }];
  p.app.voice = { webcamUsers: new Set([3]), screenSharers: new Set() };
  const watched = [];
  p.app._watchStream = (id) => watched.push(id);
  const sent = [];
  p.app.socket = { emit: (ev, data) => sent.push([ev, data.userId]) };
  p.app._bzVoiceUserFaces();
  p.app._bzVoiceUserFaces();
  for (const r of [ann, bob, cy]) assert.equal(r.querySelectorAll('.bz-cvu-av').length, 1);
  assert.equal(ann.children[0].tagName, 'IMG');
  assert.equal(ann.children[0].src, '/uploads/ann.png');
  assert.equal(bob.children[0].src, '/uploads/bob.png');
  assert.equal(dee.children[0].tagName, 'IMG', 'picture from the voice list');
  assert.equal(dee.children[0].src, '/uploads/dee.png');
  assert.equal(cy.children[0].tagName, 'SPAN', 'no picture: a coloured initial');
  assert.equal(cy.children[0].textContent, 'C');
  assert.equal(cy.children[0].style.backgroundColor, 'rgb(1, 2, 3)');
  assert.match(read('public/js/modules/app-bazaar-voice-channels.js'), /\.channel-voice-user \{ font-size: 13\.5px;/, 'names a little larger than 12px');

  // What the hidden roster showed: LIVE (click to watch), the camera, the profile.
  assert.equal(ann.querySelectorAll('.bz-cvu-badge').length, 1, 'redrawn, not added again');
  const live = ann.querySelector('.live');
  assert.equal(live.textContent, '🔴');
  live.dispatchEvent({ type: 'click', stopPropagation() {} });
  assert.deepEqual(watched, [1]);
  assert.equal(cy.querySelector('.cam').textContent, '📹');
  assert.equal(bob.querySelectorAll('.bz-cvu-badge').length, 0);
  const name = ann.querySelector('.bz-cvu-name');
  assert.equal(name.textContent, 'Ann');
  name.dispatchEvent({ type: 'click', stopPropagation() {} });
  assert.deepEqual(sent, [['get-user-profile', 1]]);
  assert.equal(p.app._profilePopupAnchor, name);
  // The stream ends: its badge goes on the next redraw.
  p.app._streamInfo = [];
  p.app._bzVoiceUserFaces();
  assert.equal(ann.querySelector('.live'), null);
  assert.equal(ann.querySelectorAll('.bz-cvu-name').length, 1);

  // Stream news redraws Haven's (hidden) roster; the rows follow it.
  const q = voicePage();
  let drawn = 0;
  q.app._renderVoiceUsers = function () { drawn += 1; return 'ok'; };
  q.app._bzVoiceUserFaces = function () { drawn += 10; };
  q.app._bzSetupVoiceChannels();
  assert.equal(q.app._renderVoiceUsers([], 'x'), 'ok');
  assert.equal(drawn, 11);
});

// ── Dragging, across both lists ──────────────────────────────────────────

function cls(...names) {
  const set = new Set(names);
  return { contains: (c) => set.has(c) };
}
function fakeList(id, nodes) {
  nodes.forEach((n, i) => { n.previousElementSibling = nodes[i - 1] || null; n.nextElementSibling = nodes[i + 1] || null; n.list = id; });
  return {
    id,
    querySelector: () => null,   // no category tabs
    querySelectorAll(sel) {
      if (sel === '.category-label') return nodes.filter(n => n.classList.contains('category-label'));
      if (sel.startsWith('.channel-item:not(.sub-channel-item)')) return nodes.filter(n => n.classList.contains('channel-item'));
      return [];
    },
  };
}
const label = (cat) => ({ classList: cls('category-label'), dataset: { category: cat } });
const item = (code, cat) => ({ classList: cls('channel-item'), dataset: { code, catGroup: cat } });

function dragApp() {
  const lsMap = new Map();
  const app = load('public/js/modules/app-channel-unread.js', {
    localStorage: { getItem: (k) => (lsMap.has(k) ? lsMap.get(k) : null), setItem: (k, v) => lsMap.set(k, String(v)) },
    CSS: { escape: (s) => s },
  });
  const sent = [];
  app.socket = { emit: (ev, data) => sent.push([ev, JSON.parse(JSON.stringify(data))]) };
  app.user = { isAdmin: true };
  app._hasPerm = () => true;
  app.serverSettings = {};
  const g1 = item('g1', 'General');
  const v1 = item('v1', 'Voice Chats');
  const v2 = item('v2', 'Voice Chats');
  const gv = item('gv', 'General');
  const left = fakeList('channel-list', [label('General'), g1]);
  const right = fakeList('bz-voice-channel-list', [label('Voice Chats'), v1, v2, label('General'), gv]);
  for (const n of [g1, v1, v2, gv]) n.closest = (sel) => (sel.includes(`#${n.list}`) ? (n.list === 'channel-list' ? left : right) : null);
  app._bzChannelLists = () => [left, right];
  app.channels = [{ code: 'g1', category: 'General' }, { code: 'v1', category: 'Voice Chats' }, { code: 'v2', category: 'Voice Chats' }, { code: 'gv', category: 'General' }];
  return { app, sent, g1, v1, v2, gv, right };
}

test('an admin moving a category or channel on the right saves the order of both lists', () => {
  const d = dragApp();
  const cat = d.right.querySelectorAll('.category-label')[0];
  cat.closest = () => d.right;
  d.app._saveDragDropOrder(cat);
  const catOrder = d.sent.find(([ev, x]) => ev === 'update-server-setting' && x.key === 'channel_cat_order');
  assert.deepEqual(JSON.parse(catOrder[1].value), ['General', 'Voice Chats'], 'each category once, left then right');

  d.sent.length = 0;
  d.app._saveDragDropOrder(d.v2);
  const reorder = d.sent.find(([ev]) => ev === 'reorder-channels');
  assert.deepEqual(reorder[1].order.map(o => o.code), ['g1', 'v1', 'v2', 'gv'], 'every channel, both lists');
  assert.equal(d.sent.some(([ev]) => ev === 'set-channel-category'), false, 'still in its own category');

  // Dropped under the right list's "General": it takes that category.
  d.sent.length = 0;
  d.app.channels.find(c => c.code === 'gv').category = 'Voice Chats';
  d.app._saveDragDropOrder(d.gv);
  assert.deepEqual(d.sent.find(([ev]) => ev === 'set-channel-category')[1], { code: 'gv', category: 'General' });
});

test('wiring: one renderer for both lists, both lists draggable, loaded before the first draw', () => {
  const ch = read('public/js/modules/app-channels.js');
  const start = ch.indexOf('for (const [list, parentChannels] of _bzTargets) {');
  const end = ch.indexOf('} // Bizarre Bazaar fork: end of the loop over the lists');
  assert.ok(start > 0 && end > start, 'the category drawing runs once per list');
  assert.ok(ch.indexOf('const categories = new Map();') > start && ch.indexOf('const categories = new Map();') < end);
  assert.ok(end < ch.indexOf('"Create Temp Channel" button'), 'the temporary channel button stays in the left list');
  assert.match(ch, /this\._bzSplitVoiceChannels \? this\._bzSplitVoiceChannels\(parentChannels, list\) : \[\[list, parentChannels\]\]/);
  assert.match(ch, /if \(_bzVoiceList\) _bzVoiceList\.innerHTML = '';/);
  assert.match(ch, /#bz-voice-channel-list \.channel-item:not\(\[style\*="display: none"\]\)/, 'keyboard channel order covers the right list');
  // The loop body must still compile as a function (no stray braces).
  assert.doesNotThrow(() => new Function(ch.replace(/^export default/m, 'return')));

  const unread = read('public/js/modules/app-channel-unread.js');
  assert.match(unread, /for \(const list of lists\) this\._setupChannelDragDropOn\(list\);/);
  assert.match(unread, /this\._bzVoiceUserFaces\?\.\(\);/);

  const order = read('public/js/modules/app-channel-personal-order.js');
  assert.match(order, /#bz-voice-channel-list \.category-label, #bz-voice-channel-list \.channel-item/, 'your own order reads both lists');
  assert.match(order, /for \(const list of lists\) \{/);
  assert.match(order, /lists\.forEach\(l => l\.classList\.toggle\('arranging'/);

  const chrome = read('plugins/ChromeLayout.plugin.js');
  assert.match(chrome, /querySelectorAll\?\.\('#bz-voice-channel-list \.channel-item'\)/, "Chrome Layout's Join Voice buttons on the right list too");
  assert.match(chrome, /this\._obs\.observe\(voiceList, \{ childList: true, subtree: true \}\)/);

  const js = read('public/js/app.js');
  assert.match(js, /import BazaarVoiceChannelMethods from '\.\/modules\/app-bazaar-voice-channels\.js\?v=bazaar-\d+';/);
  assert.match(js, /^\s+BazaarVoiceChannelMethods,$/m);
  assert.ok(js.indexOf('this._bzSetupVoiceChannels();') > 0 && js.indexOf('this._bzSetupVoiceChannels();') < js.indexOf('this._bazaarSetupVoiceBubble();'));
  for (const f of ['app-channels.js\\?v=4\\.29\\.56-bazaar-\\d+', 'app-channel-unread.js\\?v=4\\.29\\.30-bazaar-\\d+', 'app-channel-personal-order.js\\?v=4\\.22\\.23-bazaar-\\d+']) {
    assert.match(js, new RegExp(f), 'browsers fetch the changed file');
  }
  const en = JSON.parse(read('public/locales/en.json'));
  assert.equal(en.bazaar_voice_channels.title, 'Voice Channels');
  assert.equal(en.bazaar_voice_channels.create_title, 'Create Voice Channel');
});

test('the server sends each picture with the voice lists', () => {
  const index = read('src/socketHandlers/index.js');
  assert.match(index, /function voiceAvatars\(ids\)/);
  assert.equal((index.match(/avatar: faces\.get\(u\.id\) \|\| null/g) || []).length, 2, 'the live update and the list sent on reconnect');
  assert.match(index, /avatar: u\.avatar, \/\/ Bizarre Bazaar fork/);
  assert.match(read('public/js/modules/app-socket-channels.js'), /avatar: u\.avatar \|\| null \/\/ Bizarre Bazaar fork/);
});

test('with the member list folded, the voice channels in its sidebar fill it', () => {
  const src = read('public/js/modules/app-bazaar-voice-channels.js');
  assert.match(src, /#right-sidebar-voice\.bz-vc-on \{[^}]*max-height: 50%/, 'half the sidebar at most, normally');
  assert.match(src, /body\.bz-members-folded :has\(> #right-sidebar-users\) > #right-sidebar-voice\.bz-vc-on \{ max-height: none; flex: 1 1 auto; \}/);
  assert.match(src, /body\.bz-members-folded :has\(> #right-sidebar-users\) > #right-sidebar-voice\.bz-vc-on > \.panel \{ flex: 1 1 auto; \}/);
  // Members can sit in the left sidebar (app-bazaar-section-drag.js): its rules follow it there.
  const fold = read('public/js/modules/app-bazaar-members-fold.js');
  assert.doesNotMatch(fold, /#right-sidebar[ .]/);
  assert.match(fold, /document\.body\?\.classList\.toggle\(CLS/);
  // The class the fold module puts on the sidebar.
  assert.match(read('public/js/modules/app-bazaar-members-fold.js'), /const CLS = 'bz-members-folded';/);
});
