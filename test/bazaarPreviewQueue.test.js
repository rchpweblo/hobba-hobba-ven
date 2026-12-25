'use strict';

// Bizarre Bazaar fork: link previews nobody waits for leave the queue, and
// refused ones share one timer (public/js/modules/app-link-previews.js).
//
//   node --test test/bazaarPreviewQueue.test.js

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const SRC = fs.readFileSync(path.join(__dirname, '..', 'public/js/modules/app-link-previews.js'), 'utf8');
const settle = () => new Promise((resolve) => setImmediate(resolve));

function world() {
  const timers = new Map();
  const asked = [];
  const w = { now: 1e6, limited: false, timers, asked };
  let id = 0;
  const ctx = vm.createContext({
    module: { exports: {} }, exports: {}, console, Promise,
    Date: { now: () => w.now },
    setTimeout: (fn, ms) => { timers.set(++id, { fn, ms }); return id; },
    clearTimeout: (n) => timers.delete(n),
    fetch: async (u) => {
      const url = decodeURIComponent(u.split('url=')[1]);
      asked.push(url);
      return w.limited ? { status: 429, headers: { get: () => '3' } } : { ok: true, status: 200, json: async () => ({ title: url }) };
    },
  });
  vm.runInContext(SRC.replace(/^export default/m, 'module.exports ='), ctx);
  w.app = Object.create(ctx.module.exports);
  w.pass = async () => { for (const [n, t] of [...timers]) { timers.delete(n); w.now += t.ms; t.fn(); } await settle(); await settle(); };
  return w;
}

test('after a refusal the waiting links share one timer and ask a few at a time', async () => {
  const w = world();
  w.limited = true;
  const got = Array.from({ length: 30 }, (_, i) => w.app._linkPreviewData(`https://a.test/${i}`));
  for (let i = 0; i < 40; i++) await settle();
  assert.equal(w.asked.length, 30, 'each link gets a first try');
  assert.equal(w.timers.size, 1, 'one timer, not thirty');
  await w.pass();
  assert.equal(w.asked.length, 33, 'three ask again, the rest wait');
  assert.equal(w.timers.size, 1);
  w.limited = false;
  await w.pass();
  for (let i = 0; i < 40; i++) await settle();
  assert.equal((await Promise.all(got)).filter((d) => d?.title).length, 30, 'every preview still arrives');
  assert.equal(w.timers.size, 0, 'nothing keeps running');
});

test('a link whose message is gone is dropped, and can be asked for again', async () => {
  const w = world();
  w.limited = true;
  let here = true;
  const got = Array.from({ length: 10 }, (_, i) => w.app._linkPreviewData(`https://a.test/${i}`, { wanted: () => here }));
  const kept = w.app._linkPreviewData('https://a.test/kept');
  const shared = w.app._linkPreviewData('https://a.test/3', { wanted: () => true });
  for (let i = 0; i < 20; i++) await settle();
  here = false;
  w.asked.length = 0;
  w.limited = false;
  await w.pass();
  for (let i = 0; i < 20; i++) await settle();
  assert.deepEqual([...w.asked].sort(), ['https://a.test/3', 'https://a.test/kept'], 'only links someone still waits for');
  assert.equal((await shared).title, 'https://a.test/3');
  assert.equal((await kept).title, 'https://a.test/kept');
  assert.equal(await got[0], null);
  assert.equal(w.app._lpQueue.length + w.app._lpWanted.size + w.timers.size, 0, 'nothing left behind');
  assert.equal((await w.app._linkPreviewData('https://a.test/0', { wanted: () => true })).title, 'https://a.test/0');
});

test('a new link counts as wanted before its message is on the page', async () => {
  const w = world();
  const got = Array.from({ length: 5 }, (_, i) => w.app._linkPreviewData(`https://a.test/${i}`, { wanted: () => false }));
  assert.equal((await Promise.all(got)).filter((d) => d?.title).length, 5);
});

test('a link asked for again just as it is dropped still gets its preview', async () => {
  const w = world();
  w.limited = true;
  let here = true;
  const old = Array.from({ length: 6 }, (_, i) => w.app._linkPreviewData(`https://a.test/${i}`, { wanted: () => here }));
  for (let i = 0; i < 20; i++) await settle();
  here = false;
  w.now += 2000;
  w.limited = false;
  // One pass over a new channel: the first link clears out the old ones, the
  // second is one of those just cleared.
  const fresh = w.app._linkPreviewData('https://a.test/new', { wanted: () => true });
  const again = w.app._linkPreviewData('https://a.test/4', { wanted: () => true });
  for (let i = 0; i < 20; i++) await settle();
  await w.pass();
  assert.equal((await fresh).title, 'https://a.test/new');
  assert.equal((await again).title, 'https://a.test/4');
  assert.equal(await old[4], null);
  assert.equal(w.app._linkPreviewInflight.size + w.app._lpWanted.size, 0);
});
