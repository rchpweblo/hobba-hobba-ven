'use strict';

// Bizarre Bazaar fork: the button bar in threads and forum posts
// (public/js/modules/app-bazaar-thread-bar.js).
//
//   node --test test/bazaarThreadBar.test.js

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function load(file, globals = {}) {
  const source = fs.readFileSync(path.join(__dirname, '..', 'public/js/modules', file), 'utf8');
  const context = vm.createContext({ module: { exports: {} }, console, t: (k) => k, Event: class { constructor(type) { this.type = type; } }, ...globals });
  vm.runInContext(source.replace(/^export default/m, 'module.exports ='), context);
  return context.module.exports;
}

test('a voice reply answers the picked message, also when its thread is closed', async () => {
  const sent = [];
  const app = {
    ...load('app-bazaar-thread-bar.js'),
    _activeThreadParent: 7, _threadPending: ['later.txt'], _threadReplyingTo: { id: 9 },
    _mediaUploadLine: async (file) => ({ line: `[${file}]` }),
    _clearThreadReply() { this._threadReplyingTo = null; },
    socket: { emit: (name, data) => sent.push(JSON.stringify(data)) },
  };
  const reply = app._bazaarThreadReplyFields(7);
  await app._bazaarSendThreadVoice('voice', { thread: 7, reply });
  assert.equal(app._threadReplyingTo, null);
  // Another thread is open by now, with a reply of its own picked.
  app._activeThreadParent = 5;
  app._threadReplyingTo = { id: 6 };
  await app._bazaarSendThreadVoice('voice', { thread: 7, reply });
  assert.deepEqual(sent, Array(2).fill('{"parentId":7,"content":"[voice]","replyTo":9}'));
  assert.equal(app._threadReplyingTo.id, 6);
  assert.equal(app._threadPending.join(), 'later.txt');
});

test('a timestamp goes to the box it was asked from', () => {
  const box = () => ({ value: 'at ', selectionStart: 3, selectionEnd: 3, style: {}, dispatchEvent() {}, focus() {}, setSelectionRange() {} });
  const els = { 'message-input': box(), 'thread-input': box(), 'time-modal': { style: {} } };
  const app = { ...load('app-composer.js', { document: { getElementById: (id) => els[id] || null } }), _tsmBuildDate: () => new Date(1000) };
  app._bzTimeTarget = 'thread-input';
  app._tsmInsert('R');
  assert.equal(els['thread-input'].value, 'at <t:1:R>');
  assert.equal(els['message-input'].value, 'at ');
  app._bzTimeTarget = undefined;
  app._tsmInsert('R');
  assert.equal(els['message-input'].value, 'at <t:1:R>');
});
