'use strict';

// Bizarre Bazaar fork: an open forum post leaves the streams, cameras and music
// in view, or the header with the buttons that bring them back.
//
//   node --test test/bazaarTopicMedia.test.js

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

// boxes: id -> [top, bottom] of what is on screen; anything else is hidden.
function page(boxes, innerHeight = 1000) {
  const classes = new Set();
  const document = {
    body: { classList: { toggle: (c, on) => { if (on) classes.add(c); else classes.delete(c); return on; } } },
    getElementById: (id) => ({ getBoundingClientRect: () => {
      const [top, bottom] = boxes[id] || [0, 0];
      return { top, bottom, height: bottom - top, width: boxes[id] ? 800 : 0 };
    } }),
  };
  const ctx = vm.createContext({ module: { exports: {} }, document, window: { innerHeight }, Math });
  vm.runInContext(read('public/js/modules/app-bazaar-topic-media.js').replace(/^export default/m, 'module.exports ='), ctx);
  return { app: ctx.module.exports, classes };
}
const area = { 'message-area': [56, 930] };

test('nothing playing: the post covers the whole column, as before', () => {
  const p = page(area);
  assert.equal(p.app._bzTopicTop(), 0);
  assert.equal(p.classes.has('bz-topic-media'), false);
});

test('the post starts below the lowest of cameras, streams and music', () => {
  assert.equal(page({ ...area, 'screen-share-container': [56, 556] }).app._bzTopicTop(), 556);
  const p = page({ ...area, 'webcam-container': [56, 200], 'screen-share-container': [200, 500], 'music-panel': [500, 580] });
  assert.equal(p.app._bzTopicTop(), 580);
  assert.equal(p.classes.has('bz-topic-media'), true);
});

test('minimised: the post starts below the header with the button', () => {
  for (const id of ['screen-share-indicator', 'hidden-streams-bar', 'webcam-indicator', 'music-indicator']) {
    const p = page({ ...area, [id]: [10, 40] });
    assert.equal(p.app._bzTopicTop(), 56, id);
    assert.equal(p.classes.has('bz-topic-media'), false, id);
  }
});

test('a stream as high as the window still leaves the post some room', () => {
  assert.equal(page({ ...area, 'screen-share-container': [56, 990] }).app._bzTopicTop(), 776);
});

test('watching someone brings a minimised stream window back', () => {
  const { app } = page(area);
  const calls = [];
  const me = { ...app, _screenShareMinimized: true, _removeScreenShareIndicator: () => calls.push('button'), _updateScreenShareVisibility() { calls.push(`shown ${this._screenShareMinimized}`); } };
  me._bzUnminimizeStreams();
  me._bzUnminimizeStreams();
  assert.deepEqual(calls, ['button', 'shown false'], 'once, and only when it was minimised');
  assert.match(read('public/js/modules/app-users.js'), /^_watchStream\(userId\) \{\r?\n {2}this\._bzUnminimizeStreams\?\.\(\);/m);
});

test('the open post uses the measured top, a popped-out one does not', () => {
  const css = read('public/css/style-emoji-reactions-threads.css');
  assert.match(css, /^\.thread-panel\.thread-panel-forum:not\(\.pip\) \{\s*top: var\(--thread-forum-top, 0px\);/m);
  const forum = read('public/js/modules/app-forum.js');
  assert.match(forum, /setProperty\('--thread-forum-top', top \+ 'px'\)/);
  assert.match(forum, /_bzWatchTopicMedia\?\.\(sync\)/);
});
