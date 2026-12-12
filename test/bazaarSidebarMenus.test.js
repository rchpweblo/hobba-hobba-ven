'use strict';

// Bizarre Bazaar fork: the sidebars' menus open on top of everything
// (public/js/modules/app-bazaar-sidebar-menus.js).
//
//   node --test test/bazaarSidebarMenus.test.js

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

function load() {
  const body = { id: 'body', children: [], appendChild(el) { el.parentElement?.children.splice(el.parentElement.children.indexOf(el), 1); el.parentElement = this; this.children.push(el); return el; } };
  const userBar = { id: 'user-bar', children: [], appendChild: body.appendChild };
  const picker = { id: 'status-picker', parentElement: null };
  userBar.appendChild(picker);
  const styles = [];
  const document = {
    body,
    head: { appendChild: (el) => styles.push(el) },
    createElement: () => ({}),
    getElementById: (id) => (id === 'status-picker' ? picker : styles.find(s => s.id === id) || null),
  };
  const context = vm.createContext({ module: { exports: {} }, document });
  vm.runInContext(read('public/js/modules/app-bazaar-sidebar-menus.js').replace(/^export default/m, 'module.exports ='), context);
  const app = Object.assign(Object.create(null), context.module.exports);
  const calls = [];
  app._toggleStatusPicker = function (opts) { calls.push([opts, picker.parentElement.id]); return 'toggled'; };
  return { app, picker, body, userBar, styles, calls };
}

test('the status menu is moved out of the sidebar to the page', () => {
  const { app, picker, body, userBar, calls } = load();
  assert.equal(picker.parentElement, userBar);
  app._bzSetupSidebarMenus();
  assert.equal(picker.parentElement, body, 'moved when set up');
  // Haven builds it again (a new user bar): it is moved before it opens.
  userBar.appendChild(picker);
  assert.equal(app._toggleStatusPicker({ focusCustom: true }), 'toggled', 'Haven still opens it');
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0].focusCustom, true);
  assert.equal(calls[0][1], 'body', 'already on the page when it opens');
});

test('the menus sit above an open topic panel and the message box', () => {
  const { app, styles } = load();
  app._bzSetupSidebarMenus();
  app._bzSetupSidebarMenus();
  assert.equal(styles.length, 1, 'set up once');
  const css = styles[0].textContent;
  const z = Number(/z-index:\s*(\d+)/.exec(css)[1]);
  for (const sel of ['.voice-user-menu', '.status-picker', '#bz-channel-actions']) assert.ok(css.includes(sel), sel);
  // The highest layers they have to clear: the PiP thread panel and the docked one.
  const threads = read('public/css/style-emoji-reactions-threads.css');
  const panel = Math.max(...[...threads.matchAll(/z-index:\s*(\d+)/g)].map(m => Number(m[1])).filter(n => n >= 99990 && n < 100000));
  assert.ok(z > panel, `${z} above ${panel}`);
  assert.ok(z < 100010, 'still under the profile card');
});

test('the module is wired in', () => {
  const js = read('public/js/app.js');
  assert.match(js, /import BazaarSidebarMenuMethods from '\.\/modules\/app-bazaar-sidebar-menus\.js\?v=bazaar-\d+'/);
  assert.match(js, /\n  BazaarSidebarMenuMethods,\n/);
  assert.match(js, /this\._bzSetupSidebarMenus\(\);/);
  assert.ok(js.indexOf('this._setupStatusPicker();') < js.indexOf('this._bzSetupSidebarMenus();'), 'after the status menu is built');
});

test('the left sidebar sections are spaced like the right sidebar', () => {
  const { app, styles } = load();
  app._bzSetupSidebarMenus();
  const css = styles[0].textContent;
  assert.match(css, /\.sidebar \.sidebar-section, #right-sidebar > \.sidebar-section \{ padding: 0\.4rem 0\.75rem; \}/, 'was 0.75rem 1rem');
  assert.match(css, /collapsible-section-body\.collapsed\) > \.section-label \{ margin-bottom: 0; \}/, 'no gap under a folded heading');
  assert.match(css, /\.sidebar \.sidebar-split \.channel-section, #right-sidebar > \.sidebar-split \.channel-section \{ padding: 0\.4rem 0\.5rem 0; \}/, 'channels as close to the edge as on the right');
  // Haven's own rule it overrides, with the same reach (one class more wins).
  assert.match(read('public/css/style-sidebar.css'), /^\.sidebar-section \{ padding: 0\.75rem 1rem;/m);
});
