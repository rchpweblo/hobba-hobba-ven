'use strict';

// Bizarre Bazaar fork: a message that mentions you is lit up as a whole in the
// theme accent (public/js/modules/app-bazaar-mention-highlight.js).
//
//   node --test test/bazaarMentionHighlightClient.test.js

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

function load() {
  const added = [];
  const document = {
    getElementById: (id) => added.find((s) => s.id === id) || null,
    createElement: () => ({ dataset: {} }),
    head: { appendChild: (s) => added.push(s) },
  };
  const handlers = {};
  const context = vm.createContext({ module: { exports: {} }, document, setTimeout: (fn) => fn() });
  const src = read('public/js/modules/app-bazaar-mention-highlight.js')
    .replace(/^export function /m, 'function ')
    .replace(/^export default/m, 'module.exports.methods =');
  vm.runInContext(`${src}\nmodule.exports.css = mentionHighlightCss;`, context);
  const app = Object.assign(Object.create(null), context.module.exports.methods);
  app.socket = { on: (ev, fn) => { handlers[ev] = fn; } };
  return { app, added, handlers, css: context.module.exports.css };
}

test('lights messages that mention you, a role you hold, @everyone or reply to you, never your own', () => {
  const { css } = load();
  const out = css(7);
  for (const row of ['.message', '.message-compact', '.thread-message']) {
    assert.ok(out.includes(`${row}:not([data-user-id="7"]):has(.mention-self, .mention-everyone, .reply-banner[data-reply-user="7"])`), row);
  }
  assert.match(out, /background: color-mix\(in srgb, var\(--accent\) 10%, transparent\);\s*box-shadow: inset 3px 0 0 var\(--accent\);/);
  assert.match(out, /\.mention\.mention-self \{\s*background: color-mix\(in srgb, var\(--accent\) 30%, transparent\);/, 'the @you chip follows the theme too');
});

test('before the account is known only the @ chips count', () => {
  const { css } = load();
  const out = css(null);
  assert.ok(out.includes('.message:has(.mention-self, .mention-everyone)'));
  assert.ok(!out.includes('data-reply-user'));
  assert.ok(!out.includes(':not('));
  assert.ok(!css('7"] *{}').includes('*{}'), 'only a number gets into the CSS');
});

test('one style element, rewritten when the account changes', () => {
  const { app, added, handlers } = load();
  app.user = { id: 3 };
  app._bazaarSetupMentionHighlight();
  app._bazaarMentionHighlightSync();
  assert.equal(added.length, 1);
  assert.match(added[0].textContent, /data-user-id="3"/);
  app.user = { id: 9 };
  handlers['session-info']();
  assert.equal(added.length, 1);
  assert.match(added[0].textContent, /data-user-id="9"/);
  assert.doesNotMatch(added[0].textContent, /data-user-id="3"/);
});

test('the reply line names the person replied to, and the module is wired in', () => {
  assert.match(read('public/js/modules/app-message-content.js'),
    /class="reply-banner" data-reply-msg-id="\$\{replyCtx\.id\}" data-reply-user="\$\{Number\(replyCtx\.user_id\) \|\| ''\}"/);
  const app = read('public/js/app.js');
  assert.match(app, /import BazaarMentionHighlightMethods from '\.\/modules\/app-bazaar-mention-highlight\.js\?v=bazaar-\d+';/);
  assert.match(app, /this\._bazaarSetupMentionHighlight\(\);/);
  assert.match(app, /^\s+BazaarMentionHighlightMethods,$/m);
});
