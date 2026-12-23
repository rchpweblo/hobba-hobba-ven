'use strict';

// Bizarre Bazaar fork: what makes a channel full of messages quick to draw.
//
//   node --test test/bazaarFastMessages.test.js

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const load = (file, globals = {}) => {
  const ctx = vm.createContext({ module: { exports: {} }, console, URL, Uint8Array, ...globals });
  vm.runInContext(read(`public/js/modules/${file}`).replace(/^export default/m, 'module.exports ='), ctx);
  return ctx.module.exports;
};

test('dates read exactly as the browser writes them', () => {
  const src = read('public/js/modules/app-utilities.js');
  const from = src.indexOf('const DATE_PARTS'), to = src.indexOf('export default');
  const formatDate = vm.runInNewContext(`${src.slice(from, to)}; formatDate`, { Intl, Date, JSON });
  const kinds = { time: 'toLocaleTimeString', date: 'toLocaleDateString', both: 'toLocaleString' };
  const options = [{}, { hour: '2-digit', minute: '2-digit' }, { hour: 'numeric', minute: '2-digit', second: '2-digit' }, { month: 'short', day: 'numeric' },
    { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' }, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' },
    { dateStyle: 'medium' }, { timeStyle: 'short' }, { dateStyle: 'full', timeStyle: 'short' }, { timeZoneName: 'short' }];
  const more = [{}, { hour12: true }, { hour12: false }, { hourCycle: 'h23' }, { timeZone: 'UTC' }, { timeZone: 'Asia/Tokyo', hour12: true }];
  const dates = [new Date('2026-01-05T00:03:09Z'), '2026-07-31T23:59:59Z', 1780853820000, new Date('2026-12-23T12:00:00Z')];
  const said = (f) => { try { return f(); } catch (e) { return e.name; } }; // dateStyle for a time is an error, in both
  let n = 0;
  for (const locale of [undefined, 'en-US', 'en-GB', 'de', 'ja', 'ar-EG']) for (const o of options) for (const m of more) for (const d of dates) for (const kind in kinds) {
    const opts = { ...o, ...m };
    const want = said(() => new Date(d)[kinds[kind]](locale, opts));
    for (let twice = 0; twice < 2; twice++) assert.equal(said(() => formatDate(kind, d, opts, locale)), want, `${kind} ${locale} ${JSON.stringify(opts)}`);
    n++;
  }
  assert.ok(n > 4000);
  assert.equal(formatDate('date', 'nonsense', {}, 'en-US'), 'Invalid Date');
});

test('a picture that does not move is known by its first bytes', () => {
  const still = (b) => load('app-appearance.js')._pictureBytesAreStill(new Uint8Array(b));
  const s = (t) => [...Buffer.from(t, 'latin1')];
  const chunk = (kind, size) => [0, 0, 0, size, ...s(kind), ...Array(size).fill(0), 0, 0, 0, 0];
  const png = [0x89, ...s('PNG\r\n\x1a\n'), ...chunk('IHDR', 13)];
  assert.equal(still([...png, ...chunk('tEXt', 9), ...chunk('IDAT', 20)]), true);
  assert.equal(still([...png, ...chunk('acTL', 8), ...chunk('IDAT', 20)]), false, 'an animated PNG');
  assert.equal(still(png), false, 'cut off before it says: counts as moving');
  const webp = (kind, flags) => [...s('RIFF'), 0, 0, 0, 0, ...s('WEBP'), ...s(kind), 10, 0, 0, 0, flags, 0, 0, 0];
  assert.equal(still(webp('VP8 ', 0)), true);
  assert.equal(still(webp('VP8X', 0x10)), true, 'only see-through');
  assert.equal(still(webp('VP8X', 0x12)), false, 'an animated WebP');
  assert.equal(still(s('GIF89a')), false);
});

test('only its own still pictures are looked at', async () => {
  const asked = [];
  const app = load('app-appearance.js', { window: { location: { href: 'https://haven.example/app', origin: 'https://haven.example' } },
    fetch: async (u, o) => { asked.push([u, o.headers.Range]); return { ok: false }; } });
  assert.equal(await app._pictureIsStill('https://cdn.example/a.png'), false);
  assert.equal(await app._pictureIsStill('/uploads/a.gif'), false);
  assert.deepEqual(asked, []);
  assert.equal(await app._pictureIsStill('/uploads/a.webp'), false, 'not found');
  assert.deepEqual(asked, [['https://haven.example/uploads/a.webp', 'bytes=0-4095']]);
});

function toolbarPage() {
  const heard = {};
  const app = Object.assign(Object.create(load('app-messages.js', { document: { addEventListener: (type, fn, o) => { heard[type] = { fn, o }; } } })), {
    _toolbarHtml: (msg, dm) => JSON.stringify([msg, dm]),
  });
  const message = (empty, dataset) => {
    const bar = { dataset: { ...(empty ? { empty } : {}) }, innerHTML: empty ? '' : 'drawn before' };
    const el = { dataset, bar, querySelector: (q) => (q === '.msg-toolbar' ? bar : null) };
    el.closest = () => el;
    return el;
  };
  return { app, heard, message };
}

test('the buttons are drawn when someone reaches for the message, as it is by then', () => {
  const { app, heard, message } = toolbarPage();
  app._setupMessageToolbars();
  for (const type of ['pointerover', 'mouseover', 'touchstart', 'focusin', 'click', 'contextmenu']) {
    assert.equal(heard[type].o.capture, true, `${type}: before anything else looks for the buttons`);
    const m = message('1', { userId: '7' });
    m.dataset.pinned = '1'; // pinned after it was drawn
    heard[type].fn({ target: m });
    assert.deepEqual(JSON.parse(m.bar.innerHTML), [{ user_id: 7, pinned: true, is_archived: false, nsfw: false }, false], type);
    assert.equal(m.bar.dataset.empty, undefined);
  }
  const dm = message('dm', { userId: '7' });
  app._fillToolbar(dm);
  assert.equal(JSON.parse(dm.bar.innerHTML)[1], true, 'a DM has no thread button');
  const again = message(null, { userId: '7' });
  app._fillToolbar(again);
  assert.equal(again.bar.innerHTML, 'drawn before', 'once is enough');
  heard.click.fn({ target: { closest: () => null } }); // a click elsewhere
  heard.click.fn({ target: {} });
});

test('messages are drawn without their buttons', () => {
  const src = read('public/js/modules/app-messages.js');
  assert.match(src, /const toolbarHtml = `<div class="msg-toolbar" data-empty="\$\{isDmContext \? 'dm' : '1'\}"><\/div>`;/);
  assert.match(read('public/js/app.js'), /this\._setupMessageToolbars\(\);/);
});

test('members are asked for before messages, so the first channel is drawn once', () => {
  for (const f of ['app-channels.js', 'app-socket.js', 'app-socket-channels.js']) {
    const src = read(`public/js/modules/${f}`);
    assert.doesNotMatch(src, /emit\('get-messages',[^\n]*\n\s*this\.socket\.emit\('get-channel-members'/, f);
  }
  const ch = read('public/js/modules/app-channels.js');
  const at = (s) => { const i = ch.indexOf(s); assert.ok(i > 0, s); return i; };
  assert.ok(at("emit('get-channel-members', { code })") < at("emit('get-messages', this._getMessagesParams"));
  assert.ok(at("emit('get-messages', this._getMessagesParams") < at("emit('mark-read', { code, messageId: channel.latestMessageId })"), '#5432');
});

test('a step of scrolling asks for as many messages as the list keeps', () => {
  const src = read('public/js/modules/app-socket-channels.js');
  assert.match(src, /const HISTORY_PAGE = 50;/);
  const pages = read('public/js/modules/app-bazaar-history-pages.js');
  assert.match(pages, /const PAGE = 50;/);
  assert.match(pages, /before: this\._oldestMsgId, limit: PAGE/);
  assert.match(pages, /after: this\._newestMsgId, limit: PAGE/);
  assert.equal(src.match(/data\.messages\.length < HISTORY_PAGE/g).length, 2, 'a short page is the end of the history');
});
