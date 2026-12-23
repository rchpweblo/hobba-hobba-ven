'use strict';

/**
 * Bizarre Bazaar fork: a link written as <https://…> is a plain link with
 * no preview card or inline picture, as in Discord.
 *
 *   node --test test/bazaarNoEmbedLinks.test.js
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const MODULES = ['app-utilities.js', 'app-message-content.js', 'app-context.js'].map(name => ({
  name,
  source: fs.readFileSync(path.join(ROOT, 'public/js/modules', name), 'utf8'),
}));

function fakeElement() {
  let text = '';
  return {
    set textContent(v) { text = String(v); },
    get textContent() { return text; },
    get innerHTML() { return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); },
  };
}

function loadApp() {
  const sandbox = {
    document: { documentElement: { lang: 'en-US' }, querySelectorAll: () => [], createElement: () => fakeElement() },
    navigator: { languages: ['en-US'] },
    location: { href: 'https://haven.example/app', origin: 'https://haven.example' },
    setInterval: () => 0, clearInterval: () => {},
    Intl, Date, Number, Math, JSON, String, Array, Object, RegExp, Error, URL,
    t: (key) => key,
    console,
  };
  const methods = {};
  for (const mod of MODULES) {
    const context = vm.createContext({ module: { exports: {} }, exports: {}, ...sandbox });
    vm.runInContext(mod.source.replace(/^export default/m, 'module.exports ='), context, { filename: mod.name });
    Object.assign(methods, context.module.exports);
  }
  const app = Object.create(methods);
  app.user = { id: 1, username: 'tester' };
  app.channels = [];
  app.channelMembers = [];
  app._nicknames = {};
  return app;
}


test('<https://…> shows the link alone, brackets gone, marked for no preview', () => {
  const app = loadApp();
  const html = app._formatContent('see <https://example.com/a?b=1&c=2> and https://example.org/x');
  assert.match(html, /see <a href="https:\/\/example\.com\/a\?b=1&amp;c=2"[^>]*data-no-embed="true">https:\/\/example\.com\/a\?b=1&amp;c=2<\/a> and /);
  assert.doesNotMatch(html, /&lt;|&gt;/, 'no brackets left');
  const plain = html.match(/<a href="https:\/\/example\.org\/x"[^>]*>/)[0];
  assert.doesNotMatch(plain, /data-no-embed/, 'a bare link still gets its preview');
});

test('a picture link in brackets stays a link instead of a picture', () => {
  const app = loadApp();
  for (const text of ['<https://cdn.example.com/cat.png>', 'look <https://cdn.example.com/cat.png?x=1>']) {
    const html = app._formatContent(text);
    assert.doesNotMatch(html, /<img/, text);
    assert.match(html, /data-no-embed="true">https:\/\/cdn\.example\.com\/cat\.png/, text);
  }
  app._lazySrcAttr = (attr) => attr; // from app-lazy-media.js
  assert.match(app._formatContent('https://cdn.example.com/cat.png'), /<img/, 'bare picture links still show');
});

test('brackets inside code stay as typed; other angle brackets are left alone', () => {
  const app = loadApp();
  assert.match(app._formatContent('`<https://example.com>`'), /&lt;https:\/\/example\.com&gt;/);
  assert.doesNotMatch(app._formatContent('`<https://example.com>`'), /<a /);
  const html = app._formatContent('a <b> tag and <not a link>');
  assert.match(html, /&lt;b&gt; tag and &lt;not a link&gt;/);
  assert.doesNotMatch(app._formatContent('<javascript:alert(1)>'), /<a /);
});

test('previews and search skip links marked no-embed', () => {
  const read = (f) => fs.readFileSync(path.join(ROOT, 'public/js/modules', f), 'utf8');
  assert.match(read('app-link-previews.js'), /if \(link\.dataset\.embedDeferred\) return;[\s\S]{0,120}if \(link\.dataset\.noEmbed\) return;/);
  assert.match(read('app-search.js'), /if \(link\.dataset\.noEmbed\) return;/);
  const app = fs.readFileSync(path.join(ROOT, 'public/js/app.js'), 'utf8');
  assert.match(app, /app-message-content\.js\?v=[^']*bazaar-\d+'/);
  assert.match(app, /app-link-previews\.js\?v=[^']*bazaar-\d+'/);
});
