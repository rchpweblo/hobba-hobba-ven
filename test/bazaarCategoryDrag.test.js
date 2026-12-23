'use strict';

// Bizarre Bazaar fork: dragging a whole category (app-bazaar-category-drag.js).
//
//   node --test test/bazaarCategoryDrag.test.js

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { pathToFileURL } = require('node:url');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const load = () => import(pathToFileURL(path.join(ROOT, 'public/js/modules/app-bazaar-category-drag.js')).href);

test('a category moves above or below another, and nothing else moves', async () => {
  const { moveInOrder } = await load();
  assert.deepEqual(moveInOrder(['a', 'b', 'c'], 'a', 'b', true), ['b', 'a', 'c']);
  assert.deepEqual(moveInOrder(['a', 'b', 'c'], 'c', 'a', false), ['c', 'a', 'b']);
  assert.deepEqual(moveInOrder(['a', 'b'], 'a', 'gone', true), ['a', 'b']);
  assert.deepEqual(moveInOrder(['a', 'b'], 'a', 'a', true), ['a', 'b']);
});

test('the two channel lists make one order that keeps each of theirs', async () => {
  const { mergeOrders } = await load();
  assert.deepEqual(mergeOrders(['b'], ['a', 'b', 'c']), ['a', 'b', 'c']);
  assert.deepEqual(mergeOrders(['a', 'c', 'd'], ['a', 'b', 'd', 'e']), ['a', 'b', 'c', 'd', 'e']);
  assert.deepEqual(mergeOrders([], ['x', 'y']), ['x', 'y']);
});

// Just enough of the page: a flat list of rows, 20 px each.
function row(kind, data) {
  return {
    dataset: data,
    classes: new Set(kind.split(' ')),
    classList: { contains(c) { return this.owner.classes.has(c); } },
    getBoundingClientRect() { return { top: this.index * 20, height: 20 }; },
  };
}
function page(rows) {
  const list = { rows, contains: (el) => rows.includes(el) };
  rows.forEach((r, i) => {
    r.classList.owner = r; r.index = i; r.parentNode = list;
    r.nextElementSibling = r.nextSibling = rows[i + 1] || null;
    r.closest = () => r;
  });
  const parents = () => rows.filter((r) => r.classes.has('channel-item') && !r.classes.has('sub-channel-item') && r.dataset.code);
  list.querySelectorAll = parents;
  list.querySelector = (sel) => (sel === '.category-tabs' ? null : parents()[0] || null);
  return list;
}
const label = (c) => row('category-label', { category: c });
const ch = (code, cat) => row('channel-item', cat ? { code, catGroup: cat } : { code });

test('dropping on a heading or on any channel under it, with the marker below the whole category', async () => {
  const mod = (await load()).default;
  const [plain, A, a1, a1sub, B, b1, C, c1] = [ch('p'), label('A'), ch('a1', 'A'), row('channel-item sub-channel-item', { code: 's', catSubGroup: 'A' }), label('B'), ch('b1', 'B'), label('C'), ch('c1', 'C')];
  const list = page([plain, A, a1, a1sub, B, b1, C, c1]);
  const at = (el, half) => mod._bzCategoryDropAt({ target: el, clientY: el.index * 20 + (half === 'top' ? 2 : 18) }, C, list);

  assert.deepEqual([at(A, 'top').target, at(A, 'top').after, at(A, 'top').ref === A], ['A', false, true]);
  for (const el of [A, a1, a1sub]) {
    const d = at(el, 'bottom');
    assert.deepEqual([d.target, d.after, d.ref === B], ['A', true, true], 'below all of A');
  }
  assert.equal(at(a1, 'top').after, true, 'a channel is never split from its category');
  assert.deepEqual([at(plain, 'top').target, at(plain, 'top').after], ['__untagged__', false]);
  assert.deepEqual([at(plain, 'bottom').after, at(plain, 'bottom').ref === A], [true, true]);
  assert.equal(at(c1, 'top'), null, 'not on itself');
  assert.equal(at(C, 'top'), null);
});

test('a drop saves the new order for everyone and draws the list again; your own order follows', async () => {
  const mod = (await load()).default;
  const C = label('Cats');
  const list = page([ch('p'), label('A'), ch('a1', 'A'), C, ch('c1', 'Cats')]);
  const store = {};
  global.localStorage = { setItem: (k, v) => { store[k] = v; } };
  try {
    const app = {
      ...mod, sent: [], drawn: 0, serverSettings: {}, user: { isAdmin: true }, own: null,
      socket: { emit: (...a) => app.sent.push(a) },
      _bzChannelLists: () => [list],
      _renderChannels: () => { app.drawn += 1; },
      _personalChannelOrder: () => app.own,
      _saveChannelOrder: (o) => { app.saved = o; },
    };
    app._bzDropCategory(C, { target: 'A', after: false });
    const want = JSON.stringify(['__untagged__', 'Cats', 'A']);
    assert.equal(store.haven_cat_order___server__, want, 'the channels without a category keep their place');
    assert.deepEqual(app.sent[0], ['update-server-setting', { key: 'channel_cat_order', value: want }]);
    assert.equal(app.drawn, 1);

    app.own = { cats: ['a', 'cats'], ch: { a: ['a1'] } };
    app._bzDropCategory(C, { target: 'A', after: false });
    assert.deepEqual(app.saved, { cats: ['__untagged__', 'cats', 'a'], ch: { a: ['a1'] } });
  } finally { delete global.localStorage; }
});

test('wired into both kinds of dragging', () => {
  const app = read('public/js/app.js');
  assert.match(app, /import BazaarCategoryDragMethods from '\.\/modules\/app-bazaar-category-drag\.js\?v=bazaar-\d+';/);
  assert.match(app, /^\s+BazaarCategoryDragMethods,$/m);
  const drag = read('public/js/modules/app-channel-unread.js');
  assert.match(drag, /catDrop = this\._bzCategoryDropAt\(e, dragSrc, list\);/);
  assert.match(drag, /this\._bzDropCategory\(src, at\);/);
  assert.match(read('public/js/modules/app-channel-personal-order.js'), /this\._bzCategoryOrder\(\)\.map\(\(k\) => k\.toLowerCase\(\)\)/);
});
