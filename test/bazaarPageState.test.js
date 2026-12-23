'use strict';

// Bizarre Bazaar fork: facts about the page as classes on <body>, instead of
// body:has(…) rules, which made every message added or removed slow.
//
//   node --test test/bazaarPageState.test.js

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

test('no rule hangs :has() on the whole page', () => {
  const found = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
      const f = `${dir}/${e.name}`;
      if (e.isDirectory()) { if (e.name !== 'node_modules' && e.name !== 'games') walk(f); continue; }
      if (!/\.(css|js|html)$/.test(e.name) || f.endsWith('app-bazaar-page-state.js')) continue;
      const m = /(?:^|[\s,}`'"])(?:body|html|:root)[^\s,{};()]*:has\([^\n]*/m.exec(read(f));
      if (m) found.push(`${f}: ${m[0].trim().slice(0, 100)}`);
    }
  };
  for (const dir of ['public', 'plugins', 'themes']) if (fs.existsSync(path.join(ROOT, dir))) walk(dir);
  assert.deepEqual(found, [], 'use a class set by app-bazaar-page-state.js');
});

function page() {
  const observers = [];
  const el = (cls = '') => {
    const set = new Set(cls.split(' ').filter(Boolean));
    return { style: { display: 'none' }, set, classList: {
      contains: c => set.has(c),
      toggle: (c, on) => { if (on) set.add(c); else set.delete(c); return on; },
    } };
  };
  const els = { 'admin-controls': el(), 'thread-panel': el() };
  const body = el();
  const ctx = vm.createContext({ module: { exports: {} },
    document: { body, getElementById: id => els[id] || null },
    MutationObserver: class { constructor(cb) { this.cb = cb; } observe(node, o) { observers.push({ node, o, cb: this.cb }); } } });
  vm.runInContext(read('public/js/modules/app-bazaar-page-state.js').replace(/^export default/m, 'module.exports ='), ctx);
  ctx.module.exports._bazaarWatchPageState();
  const changed = (id, attr) => observers.filter(x => x.node === els[id] && x.o.attributeFilter.includes(attr)).forEach(x => x.cb());
  return { els, body, changed };
}

test('who may create channels', () => {
  const p = page();
  assert.equal(p.body.set.has('bz-can-create'), false);
  p.els['admin-controls'].style.display = 'block';
  p.changed('admin-controls', 'style');
  assert.equal(p.body.set.has('bz-can-create'), true);
  p.els['admin-controls'].style.display = 'none';
  p.changed('admin-controls', 'style');
  assert.equal(p.body.set.has('bz-can-create'), false, 'the right was taken away');
});

test('a forum topic over the whole chat column, not one in the small window', () => {
  const p = page(), panel = p.els['thread-panel'];
  panel.set.add('thread-panel-forum');
  p.changed('thread-panel', 'class');
  assert.equal(p.body.set.has('bz-forum-topic-full'), true);
  panel.set.add('pip');
  p.changed('thread-panel', 'class');
  assert.equal(p.body.set.has('bz-forum-topic-full'), false);
});

test('the page starts it', () => {
  const js = read('public/js/app.js');
  assert.match(js, /^  BazaarPageStateMethods,$/m);
  assert.match(js, /this\._bazaarWatchPageState\(\);/);
  assert.match(read('public/css/style-emoji-reactions-threads.css'), /^body\.bz-forum-topic-full :is\(#sidebar-toggle-btn, #sb-sidebar-toggle-btn\)/m);
});
