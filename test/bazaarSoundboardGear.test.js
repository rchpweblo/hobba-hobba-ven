'use strict';

// Bizarre Bazaar fork: a gear at the right of the soundboard sidebar's
// header opens the Sound Manager, which sidebar mode otherwise leaves out
// of reach (the soundboard buttons only show and hide the sidebar).
//
//   node --test test/bazaarSoundboardGear.test.js

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { pathToFileURL } = require('node:url');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const file = path.join(ROOT, 'public', 'js', 'modules', 'app-sounds.js');
let M;
test.before(async () => { M = (await import(pathToFileURL(file).href)).default; });

function fakeDom() {
  const el = (extra = {}) => ({
    style: {}, classList: { add() {}, remove() {} }, textContent: '', title: '',
    querySelector: () => null, querySelectorAll: () => [], ...extra,
  });
  const modal = el();
  const byId = { 'sound-modal': modal };
  global.document = { getElementById: (id) => byId[id] || null };
  global.t = (k) => k;
  return modal;
}

test('in sidebar mode the gear opens the Sound Manager; the other buttons still toggle the sidebar', () => {
  const modal = fakeDom();
  let toggled = 0;
  const app = Object.assign({}, M, {
    _soundboardSidebarMode: true, user: { is_admin: false }, _hasPerm: () => false,
    _toggleSoundboardSidebar() { toggled++; }, _renderSoundboard() {}, _renderAssignTab() {},
  });
  app._openSoundModal('soundboard');
  assert.equal(toggled, 1);
  assert.notEqual(modal.style.display, 'flex');
  app._openSoundModal('soundboard', { fromSidebar: true });
  assert.equal(toggled, 1, 'the gear does not toggle the sidebar');
  assert.equal(modal.style.display, 'flex');
  delete global.document; delete global.t;
});

test('the gear sits at the right of the header, after the title, and is wired and worded', () => {
  const html = read('public/app.html');
  assert.match(html, /<div class="sb-sidebar-header"><span class="sb-sidebar-title">&#x1F3B5; <span data-i18n="voice\.panel\.soundboard">Soundboard<\/span><\/span>[\s\S]{0,200}<button type="button" id="sb-sidebar-settings-btn"[^>]*>&#x2699;&#xFE0F;<\/button><\/div>/);
  const css = read('public/css/style-streams-markdown.css');
  assert.match(css, /\.sb-sidebar-header \{[^}]*display: flex;[^}]*\}/);
  assert.match(css, /\.sb-sidebar-title \{ flex: 1;/);
  assert.match(read('public/js/modules/app-sounds.js'), /getElementById\('sb-sidebar-settings-btn'\)\?\.addEventListener\('click', \(\) => \{\s*this\._openSoundModal\('soundboard', \{ fromSidebar: true \}\);/);
  assert.equal(JSON.parse(read('public/locales/en.json')).settings.soundboard_section.open_settings, 'Soundboard settings');
  assert.match(read('public/css/style.css'), /style-streams-markdown\.css\?v=4\.27\.56-bazaar-\d+/);
  assert.match(html, /style\.css\?v=4\.29\.63-bazaar-\d+/);
  assert.match(read('public/js/app.js'), /app-sounds\.js\?v=4\.25\.21-bazaar-\d+'/);
});
