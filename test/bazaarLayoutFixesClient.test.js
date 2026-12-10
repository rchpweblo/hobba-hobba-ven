'use strict';

// Bizarre Bazaar fork: fixes for the layout plugins
// (public/js/modules/app-bazaar-layout-fixes.js).
//
//   node --test test/bazaarLayoutFixesClient.test.js

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

test('Chrome Layout: the Channels heading is positioned, so the + menu opens under it', () => {
  const added = [];
  const document = {
    getElementById: (id) => added.find((s) => s.id === id) || null,
    createElement: () => ({}),
    head: { appendChild: (s) => added.push(s) },
  };
  const context = vm.createContext({ module: { exports: {} }, document });
  vm.runInContext(read('public/js/modules/app-bazaar-layout-fixes.js').replace(/^export default/m, 'module.exports ='), context);
  const app = Object.assign(Object.create(null), context.module.exports);
  app._bazaarSetupLayoutFixes();
  app._bazaarSetupLayoutFixes();
  assert.equal(added.length, 1, 'one style element');
  assert.match(added[0].textContent, /html\[data-chrome-layout="1"\] #channels-toggle \{ position: relative; \}/);

  // The bug this fixes: the plugin hangs the menu off the heading with
  // position:absolute; top:100% and appends it there. If upstream ever
  // positions the heading itself, this fix can go.
  const plugin = read('plugins/ChromeLayout.plugin.js');
  assert.match(plugin, /\.channel-actions-menu \{\s*position: absolute;[^}]*top: calc\(100% \+ 0\.25rem\)/);
  assert.match(plugin, /channelsToggle\.appendChild\(menu\)/);
});

test('the module is wired into the app', () => {
  const app = read('public/js/app.js');
  assert.match(app, /import BazaarLayoutFixMethods from '\.\/modules\/app-bazaar-layout-fixes\.js\?v=bazaar-\d+'/);
  assert.match(app, /this\._bazaarSetupLayoutFixes\(\);/);
});

test('thread panel: the thread name sits on top in bold, the starter under it in plain text', () => {
  const src = read('public/js/modules/app-bazaar-layout-fixes.js');
  assert.match(src, /#thread-panel \.thread-panel-header \{ display: flex; flex-direction: column; \}/);
  assert.match(src, /> \.thread-parent-preview \{\s*order: 1;[^}]*font-weight: 600;/);
  assert.match(src, /> \.thread-parent-meta \{ order: 2;/);
  assert.match(src, /#thread-panel \.thread-parent-name \{ font-weight: 400;/);
  // The Threads list rows: the name first, the starter plain.
  assert.match(src, /\.thread-list-row > \.thread-list-preview \{ order: -1; font-weight: 600;/);
  assert.match(src, /\.thread-list-row \.thread-list-author \{ font-weight: 400;/);
  assert.match(read('public/js/modules/app-media-gallery.js'), /<div class="thread-list-row"[^>]*>\s*<span class="thread-list-row-top">[\s\S]*?<span class="thread-list-preview">/);
  // The elements this reorders are still direct children of the header.
  const html = read('public/app.html');
  const header = html.slice(html.indexOf('<div class="thread-panel-header">'), html.indexOf('<div class="thread-messages"'));
  assert.match(header, /<div class="thread-parent-meta" id="thread-parent-meta">/);
  assert.match(header, /<div class="thread-parent-preview" id="thread-parent-preview"><\/div>\s*<\/div>\s*$/);
});
