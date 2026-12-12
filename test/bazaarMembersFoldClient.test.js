'use strict';

// Bizarre Bazaar fork: the right sidebar no longer hides, and the member list
// folds into its "Online" bar instead (public/js/modules/app-bazaar-members-fold.js).
//
//   node --test test/bazaarMembersFoldClient.test.js

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

function el(extra = {}) {
  const classes = new Set();
  const attrs = {};
  const listeners = {};
  const children = [];
  const props = new Map();
  return Object.assign({
    children,
    style: { setProperty: (k, v) => props.set(k, v), getPropertyValue: (k) => props.get(k) },
    classList: {
      add: (c) => classes.add(c),
      remove: (c) => classes.delete(c),
      contains: (c) => classes.has(c),
      toggle: (c, on) => { if (on === undefined) on = !classes.has(c); if (on) classes.add(c); else classes.delete(c); return on; },
    },
    setAttribute: (k, v) => { attrs[k] = String(v); },
    getAttribute: (k) => attrs[k],
    addEventListener: (type, fn) => { listeners[type] = fn; },
    click() { listeners.click?.({ stopPropagation() {} }); },
    appendChild(c) { children.push(c); return c; },
    querySelector: () => null,
    offsetHeight: 14,
  }, extra);
}

function makeApp(stored = {}) {
  const storage = new Map(Object.entries(stored));
  const sidebar = el();
  sidebar.classList.add('collapsed');
  const name = el({ textContent: 'Online' });
  name.setAttribute('data-i18n', 'right_sidebar.online_title');
  const title = el({ querySelector: (sel) => (sel === '[data-i18n="right_sidebar.online_title"]' && name.getAttribute('data-i18n') === 'right_sidebar.online_title' ? name : null) });
  const panel = el({ querySelector: (sel) => (sel === '.panel-title' ? title : null) });
  const users = el();
  users.querySelector = (sel) => {
    if (sel === '.panel') return panel;
    if (sel === '.panel-title') return title;
    if (sel === ':scope > .bz-members-tab') return users.children[0] || null;
    return null;
  };
  const head = el();
  // The old arrow, as app-ui wires it: its own click hides the sidebar.
  const arrow = el();
  const arrowListeners = [];
  arrow.addEventListener = (type, fn, capture) => arrowListeners.push({ fn, capture: !!capture });
  arrow.addEventListener('click', () => sidebar.classList.add('collapsed'));
  arrow.click = () => {
    let stopped = false;
    const e = { stopImmediatePropagation: () => { stopped = true; }, stopPropagation() {} };
    for (const l of [...arrowListeners.filter((x) => x.capture), ...arrowListeners.filter((x) => !x.capture)]) {
      if (stopped) break;
      l.fn(e);
    }
  };
  const people = el();
  const byId = { 'right-sidebar': sidebar, 'right-sidebar-users': users, 'sidebar-toggle-btn': arrow, 'people-dock-btn': people };
  const body = el();
  const document = {
    head, body,
    getElementById: (id) => byId[id] || null,
    createElement: () => el(),
    querySelector: (sel) => {
      if (sel === '#right-sidebar-users > .bz-members-tab') return users.children[0] || null;
      return null;
    },
  };
  const localStorage = {
    getItem: (k) => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => storage.set(k, String(v)),
    removeItem: (k) => storage.delete(k),
  };
  const context = vm.createContext({
    module: { exports: {} }, document, localStorage, window: {}, t: (k) => k, setTimeout: (fn) => fn(),
    getComputedStyle: () => ({ paddingTop: '16px', paddingBottom: '16px', borderTopWidth: '0px', borderBottomWidth: '1px' }),
  });
  vm.runInContext(read('public/js/modules/app-bazaar-members-fold.js').replace(/^export default/m, 'module.exports ='), context);
  const app = Object.assign(Object.create(null), context.module.exports);
  document.addEventListener = () => {};
  return { app, sidebar, title, name, users, head, storage, arrow, people, body };
}

test('the sidebar is always open, and a saved collapse is dropped', () => {
  const { app, sidebar, head, storage } = makeApp({ 'haven-sidebar-collapsed': '1' });
  app._bazaarSetupMembersFold();
  assert.equal(sidebar.classList.contains('collapsed'), false);
  assert.equal(storage.has('haven-sidebar-collapsed'), false);
  // Search re-opens the sidebar and later "restores" the saved state; that
  // must never hide it now.
  sidebar.classList.add('collapsed');
  app._applySidebarCollapsed(true);
  assert.equal(sidebar.classList.contains('collapsed'), false);
  assert.match(head.children[0].textContent, /#sidebar-toggle-btn \{ display: none !important; \}/);
});

test('the tab folds and unfolds the member list, and the choice is kept', () => {
  const { app, sidebar, users, name, storage, body } = makeApp();
  app._bazaarSetupMembersFold();
  assert.equal(name.getAttribute('data-i18n'), 'bazaar_members.title', 'the heading reads Members');
  assert.equal(name.textContent, 'bazaar_members.title');
  const tab = users.children[0];
  assert.ok(tab, 'tab hangs from the members section itself');
  assert.equal(sidebar.classList.contains('bz-members-folded'), false);
  assert.equal(tab.title, 'bazaar_members.hide');
  assert.match(tab.innerHTML, /bz-members-arrow">\u276F</, 'upstream arrow, turned down');
  assert.equal(tab.getAttribute('aria-expanded'), 'true');
  assert.equal(users.style.getPropertyValue('--bz-members-bar'), '47px'); // 16 + 16 + 1 + 14

  tab.click();
  assert.equal(sidebar.classList.contains('bz-members-folded'), true);
  assert.equal(body.classList.contains('bz-members-folded'), true, 'on the page too, for Members on the left');
  assert.equal(tab.title, 'bazaar_members.show');
  assert.match(tab.innerHTML, /bz-members-arrow">\u276E</, 'turned up');
  assert.equal(tab.getAttribute('aria-expanded'), 'false');
  assert.equal(storage.get('haven_bz_members_folded'), '1');

  tab.click();
  assert.equal(sidebar.classList.contains('bz-members-folded'), false);
  assert.equal(storage.get('haven_bz_members_folded'), '0');
});

test('a folded list stays folded on the next load, and setup runs once', () => {
  const { app, sidebar, users, storage } = makeApp({ haven_bz_members_folded: '1' });
  app._bazaarSetupMembersFold();
  app._bazaarSetupMembersFold();
  assert.equal(users.children.length, 1, 'one tab');
  assert.equal(sidebar.classList.contains('bz-members-folded'), true);
  assert.equal(storage.get('haven_bz_members_folded'), '1');
});

test('pressing the old arrow (as the Chrome Layout People button does) folds the list, never hides the sidebar', () => {
  const { app, sidebar, arrow, people, storage } = makeApp();
  app._bazaarSetupMembersFold();
  assert.equal(people.getAttribute('aria-pressed'), 'true');
  arrow.click();
  assert.equal(sidebar.classList.contains('collapsed'), false, 'sidebar stays open');
  assert.equal(sidebar.classList.contains('bz-members-folded'), true);
  assert.equal(people.getAttribute('aria-pressed'), 'false');
  assert.equal(storage.get('haven_bz_members_folded'), '1');
  arrow.click();
  assert.equal(sidebar.classList.contains('bz-members-folded'), false);
  assert.equal(people.getAttribute('aria-pressed'), 'true');
});

test('the module is wired into the app and has its strings', () => {
  const app = read('public/js/app.js');
  assert.match(app, /import BazaarMembersFoldMethods from '\.\/modules\/app-bazaar-members-fold\.js\?v=bazaar-\d+'/);
  assert.match(app, /this\._bazaarSetupMembersFold\(\);/);
  const en = JSON.parse(read('public/locales/en.json'));
  assert.ok(en.bazaar_members.hide && en.bazaar_members.show);
  assert.equal(en.bazaar_members.title, 'Members');
});
