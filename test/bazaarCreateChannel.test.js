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
  const esc = p.listeners.find(([type]) => type === 'keydown')[1];
  esc({ key: 'Escape' });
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
