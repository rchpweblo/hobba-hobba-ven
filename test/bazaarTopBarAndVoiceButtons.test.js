'use strict';

// Bizarre Bazaar fork: the server banner in the top bar, sub-channels folded
// until opened, wide Mute and Deafen buttons, a way out of a fullscreen
// player, and banner messages on the regular background (release 69).
//
//   node --test test/bazaarTopBarAndVoiceButtons.test.js

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8').replace(/\r\n/g, '\n');
const load = (p, globals) => {
  const context = vm.createContext({ module: { exports: {} }, console, ...globals });
  vm.runInContext(read(p).replace(/^import .*$/gm, '').replace(/^export default/m, 'module.exports ='), context);
  return context.module.exports;
};
const app = read('public/app.html');

test('the server banner is inside the top bar, and Mute and Deafen in the voice controls', () => {
  const header = app.slice(app.indexOf('<header class="channel-header"'), app.indexOf('</header>'));
  assert.match(header, /id="server-banner-display"/);
  const panel = app.slice(app.indexOf('<div id="voice-panel"'), app.indexOf('id="voice-cam-btn"'));
  assert.match(panel, /id="voice-mute-btn-header" class="bz-voice-main-btn"[\s\S]*id="voice-deafen-btn-header" class="bz-voice-main-btn"/);
  for (const id of ['server-banner-display', 'voice-mute-btn-header', 'voice-deafen-btn-header']) {
    assert.equal(app.split(`id="${id}"`).length, 2, `${id} once`);
  }
});

test('the wide buttons say what they do, the small ones stay icons', () => {
  const voice = load('public/js/modules/app-voice.js', { t: (k) => k });
  const btn = (wide) => ({ classList: { contains: (c) => wide && c === 'bz-voice-main-btn' }, textContent: '', innerHTML: '' });
  const wide = btn(true); const small = btn(false);
  voice._bazaarVoiceBtn(wide, '🎙️', 'voice.unmute');
  voice._bazaarVoiceBtn(small, '🎙️', 'voice.unmute');
  assert.match(wide.innerHTML, /🎙️.*voice\.unmute/);
  assert.equal(small.textContent, '🎙️');
});

test('every reader of the fold setting treats an untouched channel as folded', () => {
  for (const f of ['app-channels.js', 'app-channel-unread.js', 'app-bazaar-unread-marks.js', 'app-bazaar-top-bar.js']) {
    const reads = read(`public/js/modules/${f}`).match(/getItem\(`haven_subs_collapsed_[^)]*\) [!=]== '\w+'/g);
    assert.ok(reads?.length, f);
    for (const r of reads) assert.match(r, /'false'$/, `${f}: ${r}`);
  }
});

test('the sub-channel you are in shows while its channel is folded, then hides again', () => {
  const rows = { p: { style: {}, dataset: {} }, s1: { style: { display: 'none' }, dataset: { parentId: '1' } }, s2: { style: { display: 'none' }, dataset: { parentId: '1' } } };
  const store = {};
  const bar = load('public/js/modules/app-bazaar-top-bar.js', {
    localStorage: { getItem: (k) => store[k] ?? null },
    document: {
      querySelectorAll: () => Object.values(rows).filter((r) => r.dataset.bzShown),
      querySelector: (sel) => rows[/data-code="(\w+)"/.exec(sel)[1]] || null,
    },
  });
  const a = Object.assign({}, bar, { channels: [{ id: 1, code: 'p' }, { id: 2, code: 's1', parent_channel_id: 1 }, { id: 3, code: 's2', parent_channel_id: 1 }], currentChannel: 's1' });
  const shown = () => ['s1', 's2'].filter((c) => rows[c].style.display !== 'none');
  a._bazaarShowActiveSub();
  assert.deepEqual(shown(), ['s1']);
  a.currentChannel = 's2';
  a._bazaarShowActiveSub();
  assert.deepEqual(shown(), ['s2']);
  a.currentChannel = 'p';
  a._bazaarShowActiveSub();
  assert.deepEqual(shown(), []);
  rows.p.style.display = 'none'; // its category is folded
  a.currentChannel = 's1';
  a._bazaarShowActiveSub();
  assert.deepEqual(shown(), []);
});

test('the banner starts where the last visible thing on the left ends', () => {
  const el = (id, left, width, extra = {}) => ({ id, className: id, style: {}, classList: { contains: (c) => c === id }, getBoundingClientRect: () => ({ left, right: left + width, width }), ...extra });
  let left = null;
  const banner = el('server-banner-display', 0, 0, { style: { display: '', setProperty: (_, v) => { left = v; } } });
  const update = el('update-banner', 0, 0);
  const header = { getBoundingClientRect: () => ({ left: 100, right: 1100, width: 1000 }),
    children: [banner, el('channel-info', 120, 100), el('header-actions-box', 230, 170), update,
      { ...el('', 400, 500), style: { flex: '1 1 0%' } }, el('voice-controls', 950, 140)] };
  const a = load('public/js/modules/app-bazaar-top-bar.js', { document: { querySelector: () => header, getElementById: () => banner } });
  a._bazaarFitTopBanner();
  assert.equal(left, '308px', 'the header buttons');
  update.getBoundingClientRect = () => ({ left: 410, right: 560, width: 150 });
  a._bazaarFitTopBanner();
  assert.equal(left, '468px', 'the update notice');
});

test('the pop-out DM window has the banner in its top bar, after the name', () => {
  const props = {};
  const banner = { style: { display: '', setProperty: (k, v) => { props[k] = v; } } };
  let width = 700;
  const box = (left, w) => ({ getBoundingClientRect: () => ({ left, right: left + w, width: w }) });
  const header = { classList: { contains: (c) => c === 'dm-pip-header' }, getBoundingClientRect: () => ({ left: 50, right: 50 + width, width }),
    querySelectorAll: () => [box(60, 28), box(96, 74)] };
  const asked = [];
  const a = load('public/js/modules/app-bazaar-top-bar.js', { document: { querySelector: (q) => { asked.push(q); return header; }, getElementById: (id) => { asked.push(id); return banner; } } });
  a._bazaarFitDmBanner();
  assert.deepEqual(asked, ['.dm-pip-header', 'dm-pip-banner']);
  assert.equal(props['--bz-banner-left'], '128px');
  assert.equal(banner.style.visibility, '');
  width = 200;
  a._bazaarFitDmBanner();
  assert.equal(banner.style.visibility, 'hidden', 'no room for it');
  assert.match(app, /<div class="dm-pip-header">\s*(<!--.*?-->\s*)?<div id="dm-pip-banner"/);
});

test('any fullscreen embedded player gets an exit button, other things do not', () => {
  const on = {};
  let open = false; let left = 0;
  const btn = { style: {}, setAttribute() {}, addEventListener: (_, fn) => { btn.click = fn; }, matches: () => open, showPopover: () => { open = true; }, hidePopover: () => { open = false; } };
  const document = { getElementById: () => null, createElement: (tag) => (tag === 'button' ? btn : {}), head: { appendChild() {} }, body: { appendChild() {} },
    addEventListener: (ev, fn) => { on[ev] = fn; }, fullscreenElement: null, exitFullscreen: () => { left += 1; return Promise.resolve(); } };
  load('public/js/modules/app-bazaar-fullscreen-exit.js', { document, t: (k) => k })._bazaarSetupFullscreenExit();
  document.fullscreenElement = { tagName: 'IFRAME' }; on.fullscreenchange();
  assert.equal(open, true);
  btn.click();
  assert.equal(left, 1);
  document.fullscreenElement = null; on.fullscreenchange();
  assert.equal(open, false);
  document.fullscreenElement = { tagName: 'VIDEO' }; on.fullscreenchange();
  assert.equal(open, false, 'a video has its own controls');
});

test('banner messages use the regular background', () => {
  assert.match(read('public/js/modules/app-bazaar-banners.js'), /\.bz-banner \{[^}]*background: var\(--bg-primary\)/);
});
