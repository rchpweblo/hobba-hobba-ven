'use strict';

// Bizarre Bazaar fork: the create-channel form as a popout
// (public/js/modules/app-bazaar-create-channel.js), opened by the + beside the
// Channels heading and by the Chrome Layout plugin's menu.
//
//   node --test test/bazaarCreateChannel.test.js

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

// A small stand-in page holding what the module touches.
function page() {
  const byId = new Map();
  const listeners = [];
  const el = (tag, id) => {
    const e = {
      tagName: tag.toUpperCase(), id: id || '', className: '', style: {}, dataset: {}, children: [], attrs: {},
      textContent: '', title: '', checked: false, value: '', parent: null, events: {},
      classList: { set: new Set(), add(c) { this.set.add(c); }, remove(c) { this.set.delete(c); }, contains(c) { return this.set.has(c); } },
      capture: {},
      addEventListener(type, fn, opts) { const to = opts === true || opts?.capture ? this.capture : this.events; (to[type] ||= []).push(fn); },
      dispatchEvent(ev) { for (const fn of this.events[ev.type] || []) fn(ev); },
      appendChild(c) { c.parent = this; this.children.push(c); if (c.id) byId.set(c.id, c); return c; },
      insertBefore(c, ref) { c.parent = this; const i = ref ? this.children.indexOf(ref) : -1; i < 0 ? this.children.push(c) : this.children.splice(i, 0, c); if (c.id) byId.set(c.id, c); return c; },
      setAttribute(k, v) { this.attrs[k] = v; },
      focus() { focused = this; },
      click() {
        const ev = { type: 'click', target: this, stopPropagation() {} };
        const up = []; for (let n = this.parent; n; n = n.parent) up.unshift(n);
        for (const n of up) for (const fn of n.capture.click || []) fn(ev);
        this.dispatchEvent(ev);
      },
      querySelector(sel) {
        const want = sel.startsWith('#') ? (n) => n.id === sel.slice(1) : (n) => n.className.split(' ').includes(sel.slice(1));
        const walk = (n) => { for (const c of n.children) { if (want(c)) return c; const f = walk(c); if (f) return f; } return null; };
        return walk(this);
      },
    };
    if (id) byId.set(id, e);
    return e;
  };
  let focused = null;
  const form = el('div', 'create-section-body');
  form.classList.add('collapsed');
  form.style.display = 'none';
  const name = el('input', 'new-channel-name');
  const tmp = el('input', 'new-channel-temporary');
  const create = el('button', 'create-channel-btn');
  form.appendChild(name); form.appendChild(tmp); form.appendChild(create);
  const voiceBox = el('input', 'new-channel-voice');
  const template = el('select', 'new-channel-template');
  form.appendChild(voiceBox); form.appendChild(template);
  const heading = el('h5', 'channels-toggle');
  const sub = el('button', 'sub-channel-panel-btn');
  heading.appendChild(sub);
  const head = el('head');
  const body = el('body');
  const document = {
    head, body,
    getElementById: (id) => byId.get(id) || null,
    createElement: (tag) => {
      const e = el(tag);
      // innerHTML of the popout: build the parts the module looks up.
      Object.defineProperty(e, 'innerHTML', { set() {
        const modal = el('div'); modal.className = 'modal';
        const h3 = el('h3', 'bz-cc-title');
        const close = el('button', 'bz-cc-close');
        modal.appendChild(h3); modal.appendChild(close);
        e.appendChild(modal);
      } });
      return e;
    },
    addEventListener: (type, fn) => listeners.push([type, fn]),
  };
  const timers = [];
  const ctx = vm.createContext({
    window: { innerWidth: 1000, addEventListener() {} },
    module: { exports: {} }, document, Event: class { constructor(type) { this.type = type; } },
    t: (k) => k, setTimeout: (fn) => { timers.push(fn); return 0; },
  });
  vm.runInContext(read('public/js/modules/app-bazaar-create-channel.js').replace(/^export default/m, 'module.exports ='), ctx);
  const app = Object.assign(Object.create(null), ctx.module.exports);
  const flush = () => { while (timers.length) timers.shift()(); };
  return { app, document, form, name, tmp, create, heading, sub, head, body, listeners, flush, focused: () => focused };
}

test('the create form moves into a popout that the + opens', () => {
  const p = page();
  p.app._bazaarSetupCreateChannel();
  p.app._bazaarSetupCreateChannel();
  assert.equal(p.head.children.length, 1, 'set up once');
  const overlay = p.document.getElementById('bz-create-channel-modal');
  assert.ok(overlay);
  assert.equal(overlay.style.display, 'none', 'closed at first');
  assert.equal(p.form.parent.className, 'modal', "Haven's own form, inside the popout");
  assert.equal(p.form.classList.contains('collapsed'), false);
  assert.equal(p.document.getElementById('bz-cc-title').textContent, 'Create Channel', 'English stands in for missing words');
  const plus = p.document.getElementById('bz-create-channel-btn');
  assert.equal(p.heading.children[0], plus, 'the + sits in the Channels heading, before the other buttons');
  let stopped = false;
  plus.dispatchEvent({ type: 'click', target: plus, stopPropagation() { stopped = true; } });
  assert.ok(stopped, 'the heading does not fold the list');
  assert.equal(overlay.style.display, 'flex');
  p.flush();
  assert.equal(p.focused(), p.name, 'the name box has the cursor');
  // Create with no name: stays open. With one: Haven clears the name, the popout closes.
  p.create.click(); p.flush();
  assert.equal(overlay.style.display, 'flex');
  p.name.value = 'new-room';
  p.create.addEventListener('click', () => { p.name.value = ''; });   // what Haven's handler does
  p.create.click(); p.flush();
  assert.equal(overlay.style.display, 'none');
});

test('Temporary channel opens the popout with Temporary ticked; Escape closes it', () => {
  const p = page();
  p.app._bazaarSetupCreateChannel();
  let changes = 0;
  p.tmp.addEventListener('change', () => { changes += 1; });
  assert.equal(p.app._bzOpenCreateChannel({ temporary: true }), true);
  assert.equal(p.tmp.checked, true);
  assert.equal(changes, 1, 'the duration row follows the box');
  // Every Escape listener runs, as on the page (the + menu has one too).
  p.listeners.filter(([type]) => type === 'keydown').forEach(([, fn]) => fn({ key: 'Escape' }));
  assert.equal(p.document.getElementById('bz-create-channel-modal').style.display, 'none');
  p.app._bzOpenCreateChannel();
  assert.equal(p.tmp.checked, false, 'a plain Create unticks it again');
});

test('the sidebar section goes, and the + shows only to people who may create channels', () => {
  const src = read('public/js/modules/app-bazaar-create-channel.js');
  assert.match(src, /#admin-controls \{ display: none !important; \}/);
  assert.match(src, /body:has\(#admin-controls\[style\*="block"\]\) #bz-create-channel-btn \{ display: inline-flex;/);
  assert.match(src, /html\[data-chrome-layout="1"\] #bz-create-channel-btn \{ display: none !important; \}/, 'Chrome Layout has its own +');
  const js = read('public/js/app.js');
  assert.match(js, /import BazaarCreateChannelMethods from '\.\/modules\/app-bazaar-create-channel\.js\?v=bazaar-\d+';/);
  assert.match(js, /this\._bazaarSetupCreateChannel\(\);/);
  assert.match(js, /^  BazaarCreateChannelMethods,$/m);
  assert.match(read('public/js/modules/app-channels.js'), /if \(this\._bzOpenCreateChannel\?\.\(\{ temporary: true \}\)\) return;/);
  // Haven still says who may create on #admin-controls (inline display: block).
  assert.match(read('public/js/modules/app-socket.js'), /getElementById\('admin-controls'\)\.style\.display = canCreateChannel \? 'block' : 'none'/);
});

test("Chrome Layout's + menu opens the popout, and reads permissions when used", () => {
  const src = read('plugins/ChromeLayout.plugin.js');
  assert.match(src, /if \(app\?\._bzOpenCreateChannel\?\.\(\{ temporary: action === 'temp' \}\)\) return;/);
  assert.match(src, /const \{ canCreate \} = this\._refreshChannelActionPerms\(menu\);/);
  assert.match(src, /if \(menu && open\) this\._refreshChannelActionPerms\(menu\);/);
  assert.doesNotMatch(src, /const canCreate = !!\(app\?\.user\?\.isAdmin \|\| app\?\._hasGlobalPerm\?\.\('create_channel'\)\);\n\s*const canCreateTemp[^\n]*\n\n\s*const createItem/, 'no longer read once at start');
});

// Chrome Layout's + opens a menu drawn by the fork, fixed on top of the page.
function actionsPage({ isAdmin = false, adminControls = 'none', tempPerm = false } = {}) {
  const byId = new Map();
  const docListeners = {};
  const winListeners = {};
  const made = [];
  const mk = (tag, id) => {
    const e = {
      tagName: tag.toUpperCase(), id: id || '', style: {}, attrs: {}, children: [], textContent: '', listeners: {}, parent: null,
      classList: { set: new Set(), contains(c) { return this.set.has(c); }, add(c) { this.set.add(c); } },
      offsetWidth: 180,
      addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); },
      setAttribute(k, v) { this.attrs[k] = v; },
      appendChild(c) { c.parent = this; this.children.push(c); if (c.id) byId.set(c.id, c); return c; },
      remove() { byId.delete(this.id); if (this.parent) this.parent.children = this.parent.children.filter((x) => x !== this); },
      contains(n) { for (let x = n; x; x = x.parent) if (x === this) return true; return false; },
      closest(sel) { for (let x = this; x; x = x.parent) if (sel === `#${x.id}`) return x; return null; },
      querySelector(sel) { return sel === 'button' ? this.children.find((c) => c.tagName === 'BUTTON') || null : null; },
      getBoundingClientRect: () => ({ right: 300, bottom: 120 }),
      focus() {}, scrollIntoView() {},
      click() { (this.listeners.click || []).forEach((f) => f({ target: this })); },
    };
    if (id) byId.set(id, e);
    made.push(e);
    return e;
  };
  const body = mk('body');
  const heading = mk('h5', 'channels-toggle');
  const plus = mk('button', 'channel-actions-btn');
  heading.appendChild(plus);
  const ctl = mk('div', 'admin-controls'); ctl.style.display = adminControls;
  const joinBody = mk('div', 'join-section-body'); joinBody.classList.add('collapsed');
  const joinToggle = mk('h5', 'join-section-toggle');
  const joinInput = mk('input', 'channel-code-input');
  const document = {
    body, head: mk('head'),
    getElementById: (id) => byId.get(id) || null,
    createElement: (tag) => mk(tag),
    addEventListener: (type, fn) => { (docListeners[type] ||= []).push(fn); },
  };
  const ctx = vm.createContext({ module: { exports: {} }, document, window: { innerWidth: 1000, addEventListener: (t, f) => { (winListeners[t] ||= []).push(f); } },
    t: (k) => k, Event: class { constructor(type) { this.type = type; } }, setTimeout: (f) => f() });
  vm.runInContext(read('public/js/modules/app-bazaar-create-channel.js').replace(/^export default/m, 'module.exports ='), ctx);
  const emitted = [];
  const opened = [];
  const app = Object.assign(Object.create(null), ctx.module.exports, {
    user: { isAdmin }, _hasPerm: (p) => tempPerm && p === 'create_temp_channel',
    socket: { emit: (...a) => emitted.push(a) },
    _showPromptModal: async () => 'game night',
  });
  app._bzOpenCreateChannel = (opts) => { opened.push(opts || {}); return true; };
  app._bzWireChannelActions();
  // A click as the browser sends it: the document's capture listener first;
  // the plugin's own handler on the button runs only if that lets it through.
  let pluginRan = false;
  plus.addEventListener('click', () => { pluginRan = true; });
  const clickPlus = () => {
    let stopped = false;
    const ev = { target: plus, preventDefault() {}, stopPropagation() { stopped = true; } };
    (docListeners.click || []).forEach((f) => f(ev));
    if (!stopped) plus.click();
  };
  const menu = () => byId.get('bz-channel-actions') || null;
  const labels = () => menu().children.map((b) => b.textContent);
  const choose = (label) => menu().children.find((b) => b.textContent === label).click();
  return { clickPlus, menu, labels, choose, opened, emitted, docListeners, joinToggle, joinBody, body, wasPluginRun: () => pluginRan };
}

test("Chrome Layout's + opens the fork's menu on top of the page, and its choices work", async () => {
  const p = actionsPage({ adminControls: 'block' });
  p.clickPlus();
  assert.equal(p.wasPluginRun(), false, "the plugin's hidden menu is not asked for");
  assert.ok(p.menu(), 'menu shown');
  assert.equal(p.menu().parent, p.body, 'drawn on the page itself, not inside the sidebar');
  assert.equal(p.menu().style.top, '124px');
  assert.equal(p.menu().style.left, '120px', 'right edge under the +');
  assert.deepEqual(p.labels(), ['Join a Channel', 'Create Channel', 'Temporary Channel']);
  p.choose('Create Channel');
  assert.equal(p.menu(), null, 'closes on a choice');
  assert.deepEqual(p.opened, [{}]);
  p.clickPlus(); p.choose('Temporary Channel');
  assert.deepEqual(JSON.parse(JSON.stringify(p.opened.at(-1))), { temporary: true });
  let joinOpened = false;
  p.joinToggle.addEventListener('click', () => { joinOpened = true; });
  p.clickPlus(); p.choose('Join a Channel');
  assert.equal(joinOpened, true, 'Join a Channel opened in the sidebar');
  p.clickPlus(); p.clickPlus();
  assert.equal(p.menu(), null, 'the + again closes it');
  p.clickPlus();
  p.docListeners.pointerdown[0]({ target: p.body });
  assert.equal(p.menu(), null, 'a click elsewhere closes it');
  p.clickPlus();
  p.docListeners.keydown[0]({ key: 'Escape' });
  assert.equal(p.menu(), null);
});

test('without create_channel the menu offers only what the person may do', async () => {
  const plain = actionsPage();
  plain.clickPlus();
  assert.deepEqual(plain.labels(), ['Join a Channel']);
  const temp = actionsPage({ tempPerm: true });
  temp.clickPlus();
  assert.deepEqual(temp.labels(), ['Join a Channel', 'Temporary Channel']);
  temp.choose('Temporary Channel');
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(temp.opened, [], 'not the full create form');
  assert.deepEqual(JSON.parse(JSON.stringify(temp.emitted)), [['create-temp-channel', { name: 'game night' }]]);
  const admin = actionsPage({ isAdmin: true });
  admin.clickPlus();
  assert.equal(admin.labels().length, 3, 'the admin may always create');
  assert.match(read('public/js/app.js'), /app-bazaar-create-channel\.js\?v=bazaar-\d+'/);
});


// The Voice Channels + on the right (app-bazaar-voice-channels.js).
test('the voice channel form keeps its Voice box ticked until opened the usual way', () => {
  const p = page();
  p.app._bazaarSetupCreateChannel();
  const vbox = p.document.getElementById('new-channel-voice');
  const title = p.document.getElementById('bz-cc-title');
  assert.equal(p.app._bzOpenCreateChannel({ voice: true }), true);
  assert.equal(title.textContent, 'Create Voice Channel');
  assert.deepEqual([vbox.checked, vbox.disabled], [true, true]);
  vbox.checked = false;   // what a template without voice does
  p.document.getElementById('new-channel-template').dispatchEvent({ type: 'change' });
  p.flush();
  assert.equal(vbox.checked, true, 'a template cannot untick it');
  vbox.checked = false;
  p.name.value = 'jam room';
  let sent = null;
  p.create.addEventListener('click', () => { sent = vbox.checked; p.name.value = ''; });   // Haven reads the box here
  p.create.click();
  assert.equal(sent, true, 'Create sends it ticked');
  p.flush();
  p.app._bzOpenCreateChannel();
  assert.equal(title.textContent, 'Create Channel');
  assert.deepEqual([vbox.checked, vbox.disabled], [false, false], 'the usual form is as before');
});
