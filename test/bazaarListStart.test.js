'use strict';
// Bizarre Bazaar fork: a numbered list starts at the number that was typed, 0 included.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const MODULES = ['app-utilities.js', 'app-message-content.js', 'app-context.js', 'app-message-actions.js'];

function loadApp() {
  const element = () => {
    let text = '';
    return {
      set textContent(v) { text = String(v); },
      get textContent() { return text; },
      get innerHTML() { return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); },
    };
  };
  const methods = {};
  for (const name of MODULES) {
    const source = fs.readFileSync(path.join(__dirname, '..', 'public/js/modules', name), 'utf8');
    const context = vm.createContext({
      module: { exports: {} }, exports: {}, console, t: (key) => key,
      document: { documentElement: { lang: 'en-US' }, querySelectorAll: () => [], createElement: element, addEventListener() {} },
      window: { addEventListener() {} },
      navigator: { languages: ['en-US'] },
      requestAnimationFrame: () => 1, setInterval: () => 0, clearInterval() {}, setTimeout: () => 1, clearTimeout() {},
    });
    vm.runInContext(source.replace(/^export default/m, 'module.exports ='), context, { filename: name });
    Object.assign(methods, context.module.exports);
  }
  return Object.assign(Object.create(methods), { user: { id: 1, username: 'tester' }, channels: [], channelMembers: [], _nicknames: {} });
}

const starts = (text) => [...loadApp()._formatContent(text).matchAll(/<ol class="chat-list" start="([^"]*)">/g)].map(m => m[1]);

test('a list that starts at 0 stays at 0', () => {
  assert.match(loadApp()._formatContent('0. no exceptions\n1. be kind'),
    /<ol class="chat-list" start="0"><li>no exceptions<\/li><li>be kind<\/li><\/ol>$/);
});

test('0 also holds in a nested list and right after bullets', () => {
  assert.deepEqual(starts('1. outer\n  0. inner'), ['1', '0']);
  assert.deepEqual(starts('- bullet\n0. numbered'), ['0']);
});

test('other numbers start where they were typed', () => {
  assert.deepEqual(starts('1. one\n2. two'), ['1']);
  assert.deepEqual(starts('7. seven'), ['7']);
});
